using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;

namespace LocalDm.Tablet;

public enum FirewallCheckState
{
    Unknown,
    Checking,
    Ready,
    BlockedOrMissing,
    UnsupportedPlatform,
    Error,
}

public sealed record FirewallCheckResult(
    FirewallCheckState State,
    int Port,
    string StatusText,
    string HintText,
    string NetshCommand,
    bool CanConfigure);

public sealed record ProcessCommandOutput(int ExitCode, string StandardOutput, string StandardError);

/// <summary>Injectable process runner so Windows Firewall netsh parsing and error paths are unit-testable cross-platform.</summary>
public interface IProcessCommandRunner
{
    Task<ProcessCommandOutput> RunAsync(string fileName, string arguments, TimeSpan timeout, CancellationToken cancellationToken);
    Task<int> RunElevatedAsync(string fileName, string arguments, TimeSpan timeout, CancellationToken cancellationToken);
    bool TryOpenShellTarget(string target);
}

public interface ILanFirewallService
{
    string BuildNetshAddRuleCommand(int port);
    Task<FirewallCheckResult> CheckInboundRuleAsync(int port, CancellationToken cancellationToken = default);
    Task<FirewallCheckResult> TryAddInboundRuleAsync(int port, CancellationToken cancellationToken = default);
    bool TryOpenFirewallSettings();
}

/// <summary>Checks and configures Windows Defender Firewall inbound TCP rules for the tablet LAN port.</summary>
public sealed class WindowsLanFirewallService : ILanFirewallService
{
    private static readonly TimeSpan DefaultCommandTimeout = TimeSpan.FromSeconds(5);
    private static readonly TimeSpan DefaultElevateTimeout = TimeSpan.FromSeconds(30);

    private readonly IProcessCommandRunner _runner;
    private readonly Func<bool> _isWindows;

    public WindowsLanFirewallService(IProcessCommandRunner? runner = null, Func<bool>? isWindows = null)
    {
        _runner = runner ?? SystemProcessCommandRunner.Instance;
        _isWindows = isWindows ?? OperatingSystem.IsWindows;
    }

    public static string RuleNameForPort(int port) => $"LocalDm Tablet (TCP {port})";

    public string BuildNetshAddRuleCommand(int port) =>
        $"netsh advfirewall firewall add rule name=\"{RuleNameForPort(port)}\" dir=in action=allow protocol=TCP localport={port} profile=private,domain";

    public async Task<FirewallCheckResult> CheckInboundRuleAsync(int port, CancellationToken cancellationToken = default)
    {
        var command = BuildNetshAddRuleCommand(port);
        if (port is <= 0 or > 65535)
        {
            return new FirewallCheckResult(
                FirewallCheckState.Error,
                port,
                "端口无效，无法检测防火墙。",
                "请先启动平板服务后再检测防火墙规则。",
                command,
                CanConfigure: false);
        }

        if (!_isWindows())
        {
            return new FirewallCheckResult(
                FirewallCheckState.UnsupportedPlatform,
                port,
                $"当前系统非 Windows（端口 {port}）",
                "仅 Windows 主机需要配置 Windows 防火墙入站规则；若平板无法连接，请确认两台设备在同一局域网。",
                command,
                CanConfigure: false);
        }

        try
        {
            var output = await _runner.RunAsync(
                "netsh",
                "advfirewall firewall show rule name=all dir=in",
                DefaultCommandTimeout,
                cancellationToken).ConfigureAwait(false);

            if (output.ExitCode != 0)
            {
                return new FirewallCheckResult(
                    FirewallCheckState.Error,
                    port,
                    $"未能读取 Windows 防火墙状态（端口 {port}）",
                    "可点击「一键放行端口」或复制下方管理员命令手动放行。",
                    command,
                    CanConfigure: true);
            }

            if (HasEnabledInboundTcpAllowRuleForPort(output.StandardOutput, port))
            {
                return new FirewallCheckResult(
                    FirewallCheckState.Ready,
                    port,
                    $"防火墙已放行端口 {port}",
                    "Windows 防火墙已存在该端口的入站允许规则；若平板仍连不上，请确认网络类型为「专用网络」。",
                    command,
                    CanConfigure: false);
            }

            return new FirewallCheckResult(
                FirewallCheckState.BlockedOrMissing,
                port,
                $"未检测到端口 {port} 的防火墙放行规则",
                "平板可能被 Windows 防火墙拦截。点击「一键放行端口」授予权限，或复制下方命令以管理员身份运行。",
                command,
                CanConfigure: true);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex) when (ex is TimeoutException or OperationCanceledException)
        {
            return new FirewallCheckResult(
                FirewallCheckState.Error,
                port,
                $"检测防火墙规则超时（端口 {port}）",
                "Windows 防火墙命令响应超时。可点击「检测防火墙」重试，或复制下方命令在管理员终端中手动执行。",
                command,
                CanConfigure: true);
        }
        catch (Exception)
        {
            return new FirewallCheckResult(
                FirewallCheckState.Error,
                port,
                $"检测防火墙规则失败（端口 {port}）",
                "可点击「一键放行端口」或复制下方命令以管理员身份运行。",
                command,
                CanConfigure: true);
        }
    }

    public async Task<FirewallCheckResult> TryAddInboundRuleAsync(int port, CancellationToken cancellationToken = default)
    {
        var command = BuildNetshAddRuleCommand(port);
        if (port is <= 0 or > 65535)
        {
            return new FirewallCheckResult(
                FirewallCheckState.Error,
                port,
                "端口无效，无法添加防火墙规则。",
                "请先启动平板服务后再重试。",
                command,
                CanConfigure: false);
        }

        if (!_isWindows())
        {
            return new FirewallCheckResult(
                FirewallCheckState.UnsupportedPlatform,
                port,
                $"当前系统非 Windows（端口 {port}）",
                "非 Windows 环境无需自动写入 Windows 防火墙规则。",
                command,
                CanConfigure: false);
        }

        try
        {
            var args = $"advfirewall firewall add rule name=\"{RuleNameForPort(port)}\" dir=in action=allow protocol=TCP localport={port} profile=private,domain";
            var exitCode = await _runner.RunElevatedAsync("netsh", args, DefaultElevateTimeout, cancellationToken).ConfigureAwait(false);
            if (exitCode != 0)
            {
                return new FirewallCheckResult(
                    FirewallCheckState.BlockedOrMissing,
                    port,
                    $"添加防火墙规则未完成（端口 {port}）",
                    "请复制下方命令，在管理员终端中手动执行，或在 Windows 防火墙设置中放行。",
                    command,
                    CanConfigure: true);
            }
        }
        catch (Win32Exception ex) when (ex.NativeErrorCode == 1223)
        {
            return new FirewallCheckResult(
                FirewallCheckState.BlockedOrMissing,
                port,
                $"已取消管理员授权（端口 {port}）",
                "需要管理员权限才能写入防火墙规则。可重试「一键放行端口」或复制下方命令手动执行。",
                command,
                CanConfigure: true);
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex) when (ex is TimeoutException or OperationCanceledException)
        {
            return new FirewallCheckResult(
                FirewallCheckState.Error,
                port,
                $"配置防火墙规则超时（端口 {port}）",
                "管理员授权或防火墙命令响应超时。请复制下方命令在管理员终端中手动执行，或点击「打开防火墙设置」。",
                command,
                CanConfigure: true);
        }
        catch (Exception)
        {
            return new FirewallCheckResult(
                FirewallCheckState.Error,
                port,
                $"自动配置防火墙失败（端口 {port}）",
                "请复制下方命令，在管理员终端中手动执行，或点击「打开防火墙设置」。",
                command,
                CanConfigure: true);
        }

        return await CheckInboundRuleAsync(port, cancellationToken).ConfigureAwait(false);
    }

    public bool TryOpenFirewallSettings()
    {
        if (!_isWindows())
        {
            return false;
        }

        return _runner.TryOpenShellTarget("wf.msc");
    }

    /// <summary>
    /// Parses localized (English or Simplified Chinese) `netsh advfirewall firewall show rule name=all dir=in`
    /// output to check whether an enabled inbound TCP Allow rule permits the target port.
    /// </summary>
    public static bool HasEnabledInboundTcpAllowRuleForPort(string? netshOutput, int port)
    {
        if (string.IsNullOrWhiteSpace(netshOutput) || port is <= 0 or > 65535)
        {
            return false;
        }

        var portText = port.ToString(CultureInfo.InvariantCulture);
        var blocks = SplitRuleBlocks(netshOutput);
        foreach (var block in blocks)
        {
            if (IsMatchingInboundTcpAllowBlock(block, port, portText))
            {
                return true;
            }
        }

        return false;
    }

    private static List<List<string>> SplitRuleBlocks(string text)
    {
        var blocks = new List<List<string>>();
        List<string>? current = null;

        using var reader = new StringReader(text);
        string? rawLine;
        while ((rawLine = reader.ReadLine()) is not null)
        {
            var line = rawLine.Trim();
            if (line.Length == 0)
            {
                if (current is { Count: > 0 })
                {
                    blocks.Add(current);
                    current = null;
                }

                continue;
            }

            if (IsRuleHeaderLine(line))
            {
                if (current is { Count: > 0 })
                {
                    blocks.Add(current);
                }

                current = [line];
                continue;
            }

            current ??= [];
            current.Add(line);
        }

        if (current is { Count: > 0 })
        {
            blocks.Add(current);
        }

        return blocks;
    }

    private static bool IsRuleHeaderLine(string line) =>
        line.StartsWith("Rule Name:", StringComparison.OrdinalIgnoreCase)
        || line.StartsWith("规则名称:", StringComparison.Ordinal)
        || line.StartsWith("规则名称：", StringComparison.Ordinal);

    private static bool IsMatchingInboundTcpAllowBlock(IReadOnlyList<string> lines, int port, string portText)
    {
        bool? enabled = null;
        bool? isInbound = null;
        bool? isAllow = null;
        bool? isTcp = null;
        bool? coversPrivateProfile = null;
        string? localPortValue = null;

        foreach (var line in lines)
        {
            var sepIndex = line.IndexOf(':');
            if (sepIndex < 0)
            {
                sepIndex = line.IndexOf('：');
            }

            if (sepIndex <= 0)
            {
                continue;
            }

            var key = line[..sepIndex].Trim();
            var value = line[(sepIndex + 1)..].Trim();

            if (key.Equals("Enabled", StringComparison.OrdinalIgnoreCase) || key.Equals("已启用", StringComparison.Ordinal))
            {
                enabled = value.Equals("Yes", StringComparison.OrdinalIgnoreCase) || value.Equals("是", StringComparison.Ordinal);
            }
            else if (key.Equals("Direction", StringComparison.OrdinalIgnoreCase) || key.Equals("方向", StringComparison.Ordinal))
            {
                isInbound = value.Equals("In", StringComparison.OrdinalIgnoreCase) || value.Equals("入", StringComparison.Ordinal);
            }
            else if (key.Equals("Profiles", StringComparison.OrdinalIgnoreCase) || key.Equals("配置文件", StringComparison.Ordinal))
            {
                coversPrivateProfile = ProfilesCoverPrivateLan(value);
            }
            else if (key.Equals("Action", StringComparison.OrdinalIgnoreCase) || key.Equals("操作", StringComparison.Ordinal))
            {
                isAllow = value.Equals("Allow", StringComparison.OrdinalIgnoreCase) || value.Equals("允许", StringComparison.Ordinal);
            }
            else if (key.Equals("Protocol", StringComparison.OrdinalIgnoreCase) || key.Equals("协议", StringComparison.Ordinal))
            {
                isTcp = value.Equals("TCP", StringComparison.OrdinalIgnoreCase);
            }
            else if (key.Equals("LocalPort", StringComparison.OrdinalIgnoreCase) || key.Equals("本地端口", StringComparison.Ordinal))
            {
                localPortValue = value;
            }
        }

        if (enabled != true || isInbound != true || isAllow != true || isTcp != true || coversPrivateProfile != true || string.IsNullOrWhiteSpace(localPortValue))
        {
            return false;
        }

        return PortSpecMatches(localPortValue, port, portText);
    }

    private static bool ProfilesCoverPrivateLan(string profileSpec)
    {
        var tokens = profileSpec.Split([',', '，'], StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        foreach (var token in tokens)
        {
            if (token.Equals("Private", StringComparison.OrdinalIgnoreCase)
                || token.Equals("Any", StringComparison.OrdinalIgnoreCase)
                || token.Equals("专用", StringComparison.Ordinal)
                || token.Equals("任何", StringComparison.Ordinal))
            {
                return true;
            }
        }

        return false;
    }

    private static bool PortSpecMatches(string portSpec, int port, string portText)
    {
        var tokens = portSpec.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        foreach (var token in tokens)
        {
            if (token.Equals(portText, StringComparison.Ordinal))
            {
                return true;
            }

            var dash = token.IndexOf('-');
            if (dash > 0 && dash < token.Length - 1
                && int.TryParse(token[..dash], NumberStyles.Integer, CultureInfo.InvariantCulture, out var start)
                && int.TryParse(token[(dash + 1)..], NumberStyles.Integer, CultureInfo.InvariantCulture, out var end)
                && port >= start && port <= end)
            {
                return true;
            }
        }

        return false;
    }

    private sealed class SystemProcessCommandRunner : IProcessCommandRunner
    {
        public static SystemProcessCommandRunner Instance { get; } = new();

        public async Task<ProcessCommandOutput> RunAsync(string fileName, string arguments, TimeSpan timeout, CancellationToken cancellationToken)
        {
            using var process = new Process
            {
                StartInfo = new ProcessStartInfo
                {
                    FileName = fileName,
                    Arguments = arguments,
                    UseShellExecute = false,
                    RedirectStandardOutput = true,
                    RedirectStandardError = true,
                    CreateNoWindow = true,
                },
            };

            if (!process.Start())
            {
                throw new InvalidOperationException($"Failed to start {fileName}");
            }

            using var linkedCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            linkedCts.CancelAfter(timeout);

            try
            {
                var stdoutTask = process.StandardOutput.ReadToEndAsync(linkedCts.Token);
                var stderrTask = process.StandardError.ReadToEndAsync(linkedCts.Token);
                await process.WaitForExitAsync(linkedCts.Token).ConfigureAwait(false);
                var stdout = await stdoutTask.ConfigureAwait(false);
                var stderr = await stderrTask.ConfigureAwait(false);
                return new ProcessCommandOutput(process.ExitCode, stdout, stderr);
            }
            catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
            {
                TryKillProcessTree(process);
                throw new TimeoutException($"Command '{fileName}' timed out after {timeout.TotalSeconds:F1}s.");
            }
            catch (OperationCanceledException)
            {
                TryKillProcessTree(process);
                throw;
            }
        }

        public async Task<int> RunElevatedAsync(string fileName, string arguments, TimeSpan timeout, CancellationToken cancellationToken)
        {
            using var process = Process.Start(new ProcessStartInfo
            {
                FileName = fileName,
                Arguments = arguments,
                UseShellExecute = true,
                Verb = "runas",
                WindowStyle = ProcessWindowStyle.Hidden,
            }) ?? throw new InvalidOperationException($"Failed to start elevated {fileName}");

            using var linkedCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            linkedCts.CancelAfter(timeout);
            try
            {
                await process.WaitForExitAsync(linkedCts.Token).ConfigureAwait(false);
                return process.ExitCode;
            }
            catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
            {
                TryKillProcessTree(process);
                throw new TimeoutException($"Elevated command '{fileName}' timed out after {timeout.TotalSeconds:F1}s.");
            }
            catch (OperationCanceledException)
            {
                TryKillProcessTree(process);
                throw;
            }
        }

        private static void TryKillProcessTree(Process process)
        {
            try
            {
                if (!process.HasExited)
                {
                    process.Kill(entireProcessTree: true);
                }
            }
            catch
            {
                // Ignore if process already exited or cannot be terminated.
            }
        }

        public bool TryOpenShellTarget(string target)
        {
            try
            {
                Process.Start(new ProcessStartInfo(target) { UseShellExecute = true });
                return true;
            }
            catch
            {
                return false;
            }
        }
    }
}
