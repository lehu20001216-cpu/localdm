using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.CompilerServices;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;

namespace LocalDm.Infrastructure.NativeCli;

public sealed record CliProcessRequest(
    string Executable,
    IReadOnlyList<string> Arguments,
    string WorkingDirectory,
    string? StandardInput = null,
    IReadOnlyDictionary<string, string?>? EnvironmentOverrides = null,
    LocalDm.Core.Diagnostics.TurnTimingRecorder? Timing = null);

public sealed record CliProcessEvent(string? StdoutLine = null, string? StderrLine = null, int? ExitCode = null);

/// <summary>进程按行产出，必须在取消及枚举 DisposeAsync 时杀死进程树。</summary>
public interface ICliProcessRunner
{
    IAsyncEnumerable<CliProcessEvent> RunAsync(CliProcessRequest request, CancellationToken cancellationToken);
}

public sealed class CliProcessRunner : ICliProcessRunner
{
    public async IAsyncEnumerable<CliProcessEvent> RunAsync(
        CliProcessRequest request,
        [EnumeratorCancellation] CancellationToken cancellationToken)
    {
        var start = new ProcessStartInfo
        {
            WorkingDirectory = request.WorkingDirectory,
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            RedirectStandardInput = true,
            CreateNoWindow = true,
            StandardOutputEncoding = Encoding.UTF8,
            StandardErrorEncoding = Encoding.UTF8,
            StandardInputEncoding = new UTF8Encoding(false),
        };
        if (request.Executable.EndsWith(".cmd", StringComparison.OrdinalIgnoreCase) ||
            request.Executable.EndsWith(".bat", StringComparison.OrdinalIgnoreCase))
        {
            // cmd is only needed for Windows batch shims. No prompt data passes via cmd.
            // Disallow shell metacharacters in the executable path and every argument.
            // An installation with an unsafe path must use its .exe binary instead.
            static bool Unsafe(string value) =>
                value.IndexOfAny(['&', '|', '<', '>', '^', '%', '!', '\r', '\n', '"']) >= 0;
            if (Unsafe(request.Executable) || request.Arguments.Any(Unsafe))
                throw new InvalidOperationException("CLI 的 Windows 批处理路径或参数包含不安全字符。");
            static string Quote(string value) => "\"" + value + "\"";
            start.FileName = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System), "cmd.exe");
            // cmd.exe uses different quote rules: ArgumentList escapes embedded quotes
            // for the CRT, but /s /c needs the quoted command line verbatim.
            start.Arguments = "/d /s /c \"\"" + request.Executable + "\" " +
                string.Join(" ", request.Arguments.Select(Quote)) + "\"";
        }
        else
        {
            start.FileName = request.Executable;
            foreach (var argument in request.Arguments) start.ArgumentList.Add(argument);
        }
        if (request.EnvironmentOverrides is not null)
            foreach (var (key, value) in request.EnvironmentOverrides)
            {
                if (value is null) start.Environment.Remove(key);
                else start.Environment[key] = value;
            }

        using var process = new Process { StartInfo = start };
        cancellationToken.ThrowIfCancellationRequested();
        if (!process.Start()) throw new InvalidOperationException("无法启动本机 CLI。");
        request.Timing?.MarkProcessStarted();

        // stdin and stderr must be processed concurrently with stdout to avoid pipe deadlocks.
        var stdinTask = Task.Run(async () =>
        {
            try
            {
                if (request.StandardInput is not null)
                    await process.StandardInput.WriteAsync(request.StandardInput.AsMemory(), cancellationToken);
                await process.StandardInput.FlushAsync(cancellationToken);
            }
            finally { process.StandardInput.Close(); }
        }, CancellationToken.None);
        var stderrTask = Task.Run(async () =>
        {
            var safe = new StringBuilder();
            string? line;
            while ((line = await process.StandardError.ReadLineAsync(cancellationToken)) is not null)
            {
                // Authentication status sometimes writes to stderr. Never log arbitrary raw text.
                if (safe.Length < 8192) safe.AppendLine(line[..Math.Min(line.Length, 8192 - safe.Length)]);
            }
            return safe.ToString();
        }, CancellationToken.None);

        try
        {
            string? line;
            while ((line = await process.StandardOutput.ReadLineAsync(cancellationToken)) is not null)
                yield return new CliProcessEvent(StdoutLine: line);
            await stdinTask;
            await process.WaitForExitAsync(cancellationToken);
            var stderr = await stderrTask;
            if (!string.IsNullOrEmpty(stderr)) yield return new CliProcessEvent(StderrLine: stderr);
            yield return new CliProcessEvent(ExitCode: process.ExitCode);
        }
        finally
        {
            try
            {
                if (!process.HasExited) process.Kill(entireProcessTree: true);
            }
            catch (InvalidOperationException) { }
            catch (System.ComponentModel.Win32Exception) { }
            try { await process.WaitForExitAsync(CancellationToken.None).WaitAsync(TimeSpan.FromSeconds(3)); }
            catch (Exception) { /* keep disposal bounded even if termination cannot be confirmed */ }
        }
    }
}

/// <summary>仅解析已安装的官方 CLI；不访问任何凭据文件。</summary>
public static class CliExecutableLocator
{
    public static string? Find(string command)
    {
        if (command is not ("claude" or "codex")) return null;
        var home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        var candidates = command == "claude"
            ? new[] { Path.Combine(home, ".local", "bin", "claude.exe") }
            : new[] { Path.Combine(home, "bin", "codex.exe"), Path.Combine(home, "bin", "codex.cmd") };
        // Prefer .exe to batch shims wherever available.
        foreach (var directory in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(Path.PathSeparator))
        {
            if (string.IsNullOrWhiteSpace(directory)) continue;
            foreach (var extension in new[] { ".exe", ".cmd" })
            {
                var candidate = Path.Combine(directory.Trim('"'), command + extension);
                if (File.Exists(candidate))
                {
                    return ResolveNativeVendorExecutable(command, candidate) ?? candidate;
                }
            }
        }
        return candidates.FirstOrDefault(File.Exists);
    }

    private static string? ResolveNativeVendorExecutable(string command, string candidate)
    {
        if (!string.Equals(command, "codex", StringComparison.OrdinalIgnoreCase) ||
            !candidate.EndsWith(".cmd", StringComparison.OrdinalIgnoreCase))
        {
            return null;
        }

        var dir = Path.GetDirectoryName(candidate);
        if (string.IsNullOrEmpty(dir))
        {
            return null;
        }

        // npm 全局安装的 codex.cmd 经 cmd.exe + node.exe 转发；若同目录存在对应平台原生 codex.exe 则直连，避免每轮双层包装启动。
        var vendorExe = Path.Combine(
            dir,
            "node_modules", "@openai", "codex",
            "node_modules", "@openai", "codex-win32-x64",
            "vendor", "x86_64-pc-windows-msvc", "bin", "codex.exe");
        return File.Exists(vendorExe) ? vendorExe : null;
    }
}
