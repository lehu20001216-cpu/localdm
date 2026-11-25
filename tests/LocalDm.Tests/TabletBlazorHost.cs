using System.Diagnostics;
using System.IO;

namespace LocalDm.Tests;

/// <summary>
/// 探针应用的宿主：按测试隔离发布目录，只构建一次、只启动一次。
///
/// 早期版本用 <c>Directory.Exists</c> 检查一个 DLL 文件（永假），
/// 又固定共享临时目录，导致并发测试互相覆盖、重复 publish。
/// 现在每次调用都生成新的 GUID 目录，进程完整回收。
/// </summary>
internal sealed class TabletBlazorHost : IDisposable
{
    private static readonly object PublishGate = new();
    private readonly Process _process;
    private readonly string _directory;
    private readonly int _port;
    private int _disposed;

    private TabletBlazorHost(Process process, string directory, int port)
    {
        _process = process;
        _directory = directory;
        _port = port;
    }

    /// <summary>应用监听的端口。</summary>
    public int Port => _port;

    /// <summary>发布并启动探针应用，返回就绪的宿主。</summary>
    public static TabletBlazorHost Start(string projectPath, IReadOnlyDictionary<string, string>? environment = null)
    {
        var directory = Path.Combine(Path.GetTempPath(), "localdm-tablet-host-" + Guid.NewGuid().ToString("N"));
        Publish(projectPath, directory);

        var startInfo = new ProcessStartInfo("dotnet")
        {
            WorkingDirectory = directory,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
        };
        startInfo.ArgumentList.Add(Path.Combine(directory, "LocalDm.Tablet.dll"));
        startInfo.ArgumentList.Add("--urls");
        startInfo.ArgumentList.Add(TabletTestEndpoint.ListenUrl);
        startInfo.ArgumentList.Add("--Logging:LogLevel:Microsoft.Hosting.Lifetime");
        startInfo.ArgumentList.Add("Information");
        startInfo.ArgumentList.Add("--Logging:Console:FormatterName");
        startInfo.ArgumentList.Add("simple");

        // 服务可以按环境变量切到真实剧本包模式。
        foreach (var (key, value) in environment ?? new Dictionary<string, string>())
        {
            startInfo.Environment[key] = value;
        }

        var process = new Process { StartInfo = startInfo };
        var listening = new TaskCompletionSource<int>(TaskCreationOptions.RunContinuationsAsynchronously);
        process.OutputDataReceived += (_, e) =>
        {
            // 只相信该子进程自己报告的实际绑定地址，不能把其他监听器误判为已就绪。
            const string prefix = "Now listening on:";
            var line = e.Data?.Trim();
            if (line is not null && line.StartsWith(prefix, StringComparison.Ordinal)
                && Uri.TryCreate(line[prefix.Length..].Trim(), UriKind.Absolute, out var address)
                && address.Scheme == Uri.UriSchemeHttp && address.Host == "127.0.0.1" && address.Port > 0)
            {
                listening.TrySetResult(address.Port);
            }
        };
        // 两条输出管道都异步排空，避免子进程因日志缓冲区塞满而挂起。
        process.ErrorDataReceived += (_, _) => { };
        var started = false;
        try
        {
            started = process.Start();
            if (!started) throw new InvalidOperationException("探针应用未能启动。");
            process.BeginOutputReadLine();
            process.BeginErrorReadLine();

            var deadline = DateTime.UtcNow.AddSeconds(180);
            while (DateTime.UtcNow < deadline)
            {
                if (process.HasExited)
                    throw new InvalidOperationException($"探针应用提前退出（启动失败，退出码 {process.ExitCode}）。");
                if (listening.Task.IsCompletedSuccessfully)
                    return new TabletBlazorHost(process, directory, listening.Task.GetAwaiter().GetResult());
                Thread.Sleep(50);
            }
            throw new TimeoutException("探针应用在 180 秒内没有报告实际监听端口。");
        }
        catch
        {
            if (started)
            {
                if (!process.HasExited) process.Kill(entireProcessTree: true);
                process.WaitForExit();
            }
            process.Dispose();
            try { Directory.Delete(directory, recursive: true); }
            catch (IOException) { }
            catch (UnauthorizedAccessException) { }
            throw;
        }
    }

    private static void Publish(string projectPath, string directory)
    {
        // 不同发布目录仍共用工程的 obj/bin，只串行构建，运行中的服务仍然独立。
        lock (PublishGate)
        {
            PublishCore(projectPath, directory);
        }
    }

    private static void PublishCore(string projectPath, string directory)
    {
        var publish = new ProcessStartInfo("dotnet")
        {
            WorkingDirectory = Path.GetDirectoryName(projectPath)!,
            RedirectStandardOutput = true,
            RedirectStandardError = true,
            UseShellExecute = false,
        };
        publish.ArgumentList.Add("publish");
        publish.ArgumentList.Add(projectPath);
        publish.ArgumentList.Add("-c");
        publish.ArgumentList.Add("Release");
        publish.ArgumentList.Add("-o");
        publish.ArgumentList.Add(directory);

        using var process = new Process { StartInfo = publish };
        process.Start();
        var output = process.StandardOutput.ReadToEndAsync();
        var error = process.StandardError.ReadToEndAsync();
        if (!process.WaitForExit(180_000))
        {
            process.Kill(entireProcessTree: true);
            process.WaitForExit();
            throw new TimeoutException("publish 探针应用超时。");
        }

        if (process.ExitCode != 0)
        {
            throw new InvalidOperationException(
                $"publish 探针应用失败（{process.ExitCode}）：\n{output.GetAwaiter().GetResult()}\n{error.GetAwaiter().GetResult()}");
        }
    }

    public void Dispose()
    {
        // 停止服务专项测试显式释放后，using 再次释放也必须安全。
        if (Interlocked.Exchange(ref _disposed, 1) != 0) return;
        try
        {
            if (!_process.HasExited)
            {
                _process.Kill(entireProcessTree: true);
            }
            _process.WaitForExit();
        }
        catch (InvalidOperationException)
        {
        }
        finally
        {
            _process.Dispose();
            try
            {
                Directory.Delete(_directory, recursive: true);
            }
            catch (IOException)
            {
                // 发布目录删不掉不影响断言结论。
            }
            catch (UnauthorizedAccessException)
            {
            }
        }
    }
}
