using System.ComponentModel;
using LocalDm.Tablet;

namespace LocalDm.Tests;

public sealed class LanFirewallServiceTests
{
    private sealed class FakeProcessRunner : IProcessCommandRunner
    {
        public Func<string, string, ProcessCommandOutput>? OnRun { get; set; }
        public Func<string, string, int>? OnRunElevated { get; set; }
        public List<string> OpenedTargets { get; } = [];

        public Task<ProcessCommandOutput> RunAsync(string fileName, string arguments, TimeSpan timeout, CancellationToken cancellationToken)
        {
            var output = OnRun?.Invoke(fileName, arguments) ?? new ProcessCommandOutput(0, string.Empty, string.Empty);
            return Task.FromResult(output);
        }

        public Task<int> RunElevatedAsync(string fileName, string arguments, TimeSpan timeout, CancellationToken cancellationToken)
        {
            var exitCode = OnRunElevated?.Invoke(fileName, arguments) ?? 0;
            return Task.FromResult(exitCode);
        }

        public bool TryOpenShellTarget(string target)
        {
            OpenedTargets.Add(target);
            return true;
        }
    }

    [Fact]
    public void BuildNetshAddRuleCommand_produces_exact_inbound_tcp_rule()
    {
        var service = new WindowsLanFirewallService(new FakeProcessRunner(), isWindows: () => true);
        var cmd = service.BuildNetshAddRuleCommand(5188);
        Assert.Equal(
            "netsh advfirewall firewall add rule name=\"LocalDm Tablet (TCP 5188)\" dir=in action=allow protocol=TCP localport=5188 profile=private,domain",
            cmd);
    }

    [Fact]
    public void Parses_english_and_chinese_netsh_rules_accurately()
    {
        const string englishAllowed = """
            Rule Name:                            LocalDm Tablet (TCP 5188)
            ----------------------------------------------------------------------
            Enabled:                              Yes
            Direction:                            In
            Profiles:                             Private,Domain
            Protocol:                             TCP
            LocalPort:                            5188
            Action:                               Allow
            """;
        Assert.True(WindowsLanFirewallService.HasEnabledInboundTcpAllowRuleForPort(englishAllowed, 5188));
        Assert.False(WindowsLanFirewallService.HasEnabledInboundTcpAllowRuleForPort(englishAllowed, 5189));

        const string chineseAllowedRange = """
            规则名称:                             LocalDm Tablet Range
            ----------------------------------------------------------------------
            已启用:                               是
            方向:                                 入
            配置文件:                             专用
            协议:                                 TCP
            本地端口:                             5188-5197
            操作:                                 允许
            """;
        Assert.True(WindowsLanFirewallService.HasEnabledInboundTcpAllowRuleForPort(chineseAllowedRange, 5190));

        const string disabledRule = """
            Rule Name:                            LocalDm Tablet (TCP 5188)
            Enabled:                              No
            Direction:                            In
            Profiles:                             Private
            Protocol:                             TCP
            LocalPort:                            5188
            Action:                               Allow
            """;
        Assert.False(WindowsLanFirewallService.HasEnabledInboundTcpAllowRuleForPort(disabledRule, 5188));
    }

    [Fact]
    public void Rejects_domain_or_public_only_profiles_and_accepts_private_or_any_profiles()
    {
        const string domainOnlyEnglish = """
            Rule Name:                            Domain Only Rule
            Enabled:                              Yes
            Direction:                            In
            Profiles:                             Domain
            Protocol:                             TCP
            LocalPort:                            5188
            Action:                               Allow
            """;
        Assert.False(WindowsLanFirewallService.HasEnabledInboundTcpAllowRuleForPort(domainOnlyEnglish, 5188));

        const string domainOnlyChinese = """
            规则名称:                             仅域规则
            已启用:                               是
            方向:                                 入
            配置文件:                             域
            协议:                                 TCP
            本地端口:                             5188
            操作:                                 允许
            """;
        Assert.False(WindowsLanFirewallService.HasEnabledInboundTcpAllowRuleForPort(domainOnlyChinese, 5188));

        const string publicOnlyEnglish = """
            Rule Name:                            Public Only Rule
            Enabled:                              Yes
            Direction:                            In
            Profiles:                             Public
            Protocol:                             TCP
            LocalPort:                            5188
            Action:                               Allow
            """;
        Assert.False(WindowsLanFirewallService.HasEnabledInboundTcpAllowRuleForPort(publicOnlyEnglish, 5188));

        const string anyEnglish = """
            Rule Name:                            Any Profile Rule
            Enabled:                              Yes
            Direction:                            In
            Profiles:                             Any
            Protocol:                             TCP
            LocalPort:                            5188
            Action:                               Allow
            """;
        Assert.True(WindowsLanFirewallService.HasEnabledInboundTcpAllowRuleForPort(anyEnglish, 5188));

        const string anyChinese = """
            规则名称:                             任意配置规则
            已启用:                               是
            方向:                                 入
            配置文件:                             任何
            协议:                                 TCP
            本地端口:                             5188
            操作:                                 允许
            """;
        Assert.True(WindowsLanFirewallService.HasEnabledInboundTcpAllowRuleForPort(anyChinese, 5188));
    }

    [Fact]
    public async Task Non_windows_platform_returns_unsupported_without_spawning_netsh()
    {
        var runner = new FakeProcessRunner
        {
            OnRun = (_, _) => throw new InvalidOperationException("netsh must not run on non-Windows"),
        };
        var service = new WindowsLanFirewallService(runner, isWindows: () => false);

        var check = await service.CheckInboundRuleAsync(5188, TestContext.Current.CancellationToken);
        Assert.Equal(FirewallCheckState.UnsupportedPlatform, check.State);
        Assert.False(check.CanConfigure);
        Assert.Contains("5188", check.NetshCommand, StringComparison.Ordinal);
        Assert.False(service.TryOpenFirewallSettings());
        Assert.Empty(runner.OpenedTargets);
    }

    [Fact]
    public async Task Transitions_from_missing_to_ready_after_elevated_rule_creation_and_handles_uac_cancel()
    {
        var ruleAdded = false;
        var runner = new FakeProcessRunner
        {
            OnRun = (_, _) => new ProcessCommandOutput(
                0,
                ruleAdded
                    ? "Rule Name: LocalDm Tablet (TCP 5188)\nEnabled: Yes\nDirection: In\nProfiles: Private,Domain\nProtocol: TCP\nLocalPort: 5188\nAction: Allow\n"
                    : "Rule Name: Other App\nEnabled: Yes\nDirection: In\nProfiles: Private\nProtocol: TCP\nLocalPort: 8080\nAction: Allow\n",
                string.Empty),
            OnRunElevated = (_, _) => throw new Win32Exception(1223),
        };
        var service = new WindowsLanFirewallService(runner, isWindows: () => true);

        var initial = await service.CheckInboundRuleAsync(5188, TestContext.Current.CancellationToken);
        Assert.Equal(FirewallCheckState.BlockedOrMissing, initial.State);
        Assert.True(initial.CanConfigure);

        // User cancels UAC prompt -> graceful BlockedOrMissing with clear Chinese hint.
        var canceled = await service.TryAddInboundRuleAsync(5188, TestContext.Current.CancellationToken);
        Assert.Equal(FirewallCheckState.BlockedOrMissing, canceled.State);
        Assert.Contains("点了「否」", canceled.StatusText, StringComparison.Ordinal);

        // User approves UAC prompt -> rule is added and re-check reports Ready.
        runner.OnRunElevated = (_, _) =>
        {
            ruleAdded = true;
            return 0;
        };
        var ready = await service.TryAddInboundRuleAsync(5188, TestContext.Current.CancellationToken);
        Assert.Equal(FirewallCheckState.Ready, ready.State);
        Assert.False(ready.CanConfigure);
    }

    [Fact]
    public async Task Internal_timeout_returns_error_state_and_caller_cancel_rethrows()
    {
        // Internal TimeoutException -> Error (never stuck in Checking), with Chinese timeout text & manual command.
        var timeoutRunner = new FakeProcessRunner
        {
            OnRun = (_, _) => throw new TimeoutException("netsh timed out"),
            OnRunElevated = (_, _) => throw new TimeoutException("elevated netsh timed out"),
        };
        var timeoutService = new WindowsLanFirewallService(timeoutRunner, isWindows: () => true);

        var checkTimeout = await timeoutService.CheckInboundRuleAsync(5188, TestContext.Current.CancellationToken);
        Assert.Equal(FirewallCheckState.Error, checkTimeout.State);
        Assert.Contains("没查出", checkTimeout.StatusText, StringComparison.Ordinal);
        Assert.Contains("netsh advfirewall", checkTimeout.NetshCommand, StringComparison.Ordinal);
        Assert.True(checkTimeout.CanConfigure);

        var addTimeout = await timeoutService.TryAddInboundRuleAsync(5188, TestContext.Current.CancellationToken);
        Assert.Equal(FirewallCheckState.Error, addTimeout.State);
        Assert.Contains("没放行成", addTimeout.StatusText, StringComparison.Ordinal);
        Assert.Contains("netsh advfirewall", addTimeout.NetshCommand, StringComparison.Ordinal);
        Assert.True(addTimeout.CanConfigure);

        // Unlinked OperationCanceledException (e.g. internal linked CTS timeout) -> Error, not swallowed cancellation.
        var internalCancelRunner = new FakeProcessRunner
        {
            OnRun = (_, _) => throw new OperationCanceledException(),
            OnRunElevated = (_, _) => throw new OperationCanceledException(),
        };
        var internalCancelService = new WindowsLanFirewallService(internalCancelRunner, isWindows: () => true);
        var checkInternalCancel = await internalCancelService.CheckInboundRuleAsync(5188, TestContext.Current.CancellationToken);
        Assert.Equal(FirewallCheckState.Error, checkInternalCancel.State);
        Assert.Contains("没查出", checkInternalCancel.StatusText, StringComparison.Ordinal);

        // Caller cancellation -> rethrows OperationCanceledException.
        using var callerCts = new CancellationTokenSource();
        callerCts.Cancel();
        await Assert.ThrowsAsync<OperationCanceledException>(
            () => internalCancelService.CheckInboundRuleAsync(5188, callerCts.Token));
        await Assert.ThrowsAsync<OperationCanceledException>(
            () => internalCancelService.TryAddInboundRuleAsync(5188, callerCts.Token));
    }
}
