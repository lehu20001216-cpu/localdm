using System.Reflection;
using LocalDm.Core.Domain;
using LocalDm.Infrastructure.NativeCli;
using LocalDm.Infrastructure.Probe;
using LocalDm.Tests.ModelGateways;

namespace LocalDm.Tests;

public sealed class NativeCliChannelContractTests
{
    [Fact]
    public void I03_OnlyClaudeAndCodexCliRemainExecutableAcrossAppInfrastructureAndProbe()
    {
        Assert.Equal(new[] { "ClaudeNative", "CodexNative" }, Enum.GetNames<ModelProvider>());
        Assert.Null(typeof(CompositeModelGateway).Assembly.GetType("LocalDm.Infrastructure.Magpie.MagpieGateway"));
        Assert.Null(typeof(DmAcceptanceProbe).GetNestedType("TrackingMagpieGateway"));
        Assert.NotNull(typeof(DmAcceptanceProbe).GetNestedType("TrackingCliGateway"));
        Assert.False(ModelCatalog.TryResolveSelection("magpie/unsupported", null, out _));
        Assert.False(ModelCatalog.TryResolveSelection("claude/sonnet-5.5", "CodexNative", out _));
    }

    [Theory]
    [InlineData("claude/sonnet-5.5")]
    [InlineData("codex/gpt-6.2-sol")]
    public async Task I04_SelectedCliFailureNeverInvokesAnotherChannelIncludingProbe(string model)
    {
        var claude = new FakeCliRunner();
        var codex = new FakeCliRunner();
        var isClaude = model.StartsWith("claude/", StringComparison.Ordinal);
        var selected = isClaude ? claude : codex;
        var other = isClaude ? codex : claude;
        selected.Enqueue(CliFixtures.Exit(1));
        var gateway = new CompositeModelGateway(new ClaudeCliGateway(claude, CliFixtures.Resolver),
            new CodexCliGateway(codex, CliFixtures.Resolver));

        // 保持生产入口私有；测试同一调用路径，不另建模拟路由。
        var method = typeof(PlaytestProbe).GetMethod("InvokePlayerAsync",
            BindingFlags.Static | BindingFlags.NonPublic);
        Assert.NotNull(method);
        var task = Assert.IsAssignableFrom<Task<(string Reply, bool Ok)>>(
            method!.Invoke(null, new object[] { "合成测试", model, gateway }));
        var result = await task;
        Assert.False(result.Ok);
        Assert.Equal(string.Empty, result.Reply);
        Assert.NotEmpty(selected.Requests);
        Assert.Empty(other.Requests);
    }
    [Theory]
    [InlineData("claude/sonnet-5.5", "missing")]
    [InlineData("codex/gpt-6.2-sol", "missing")]
    [InlineData("claude/sonnet-5.5", "auth")]
    [InlineData("codex/gpt-6.2-sol", "auth")]
    [InlineData("claude/sonnet-5.5", "invalid-json")]
    [InlineData("codex/gpt-6.2-sol", "invalid-json")]
    [InlineData("claude/invalid", "unsupported")]
    [InlineData("codex/invalid", "unsupported")]
    public async Task Selected_channel_reports_failure_without_invoking_other_cli(string model, string fault)
    {
        var claude = new FakeCliRunner();
        var codex = new FakeCliRunner();
        var isClaude = model.StartsWith("claude/", StringComparison.Ordinal);
        var selected = isClaude ? claude : codex;
        var other = isClaude ? codex : claude;
        if (fault == "auth")
            selected.Enqueue(new CliProcessEvent(StderrLine: "not logged in"), CliFixtures.Exit(1));
        if (fault == "invalid-json")
            selected.Enqueue(new CliProcessEvent(StdoutLine: "{invalid"), CliFixtures.Exit());
        Func<string, string?> resolver = name => fault == "missing" &&
            name == (isClaude ? "claude" : "codex") ? null : "fake.exe";
        var gateway = new CompositeModelGateway(new ClaudeCliGateway(claude, resolver),
            new CodexCliGateway(codex, resolver));
        var error = await Assert.ThrowsAsync<DomainRuleException>(
            () => gateway.CompleteAsync(CliFixtures.Request(model), CancellationToken.None));
        Assert.Contains(isClaude ? "Claude" : "Codex", error.PublicReason, StringComparison.Ordinal);
        Assert.Equal(fault == "unsupported" ? DomainErrorCode.INVALID_INPUT : DomainErrorCode.MODEL_FAILED, error.Code);
        Assert.Empty(other.Requests);
        if (fault is "missing" or "unsupported") Assert.Empty(selected.Requests);
        else Assert.Single(selected.Requests);
    }

    [Theory]
    [InlineData("claude/sonnet-5.5")]
    [InlineData("codex/gpt-6.2-sol")]
    public async Task Selected_channel_timeout_exception_never_falls_back(string model)
    {
        var claude = new FakeCliRunner();
        var codex = new FakeCliRunner();
        var selected = model.StartsWith("claude/", StringComparison.Ordinal) ? claude : codex;
        var other = ReferenceEquals(selected, claude) ? codex : claude;
        selected.Failure = new OperationCanceledException("synthetic timeout");
        var gateway = new CompositeModelGateway(new ClaudeCliGateway(claude, CliFixtures.Resolver),
            new CodexCliGateway(codex, CliFixtures.Resolver));
        var error = await Assert.ThrowsAsync<DomainRuleException>(
            () => gateway.CompleteAsync(CliFixtures.Request(model), CancellationToken.None));
        Assert.Equal(DomainErrorCode.MODEL_FAILED, error.Code);
        Assert.Contains("超时", error.PublicReason);
        Assert.Contains(model.StartsWith("claude/", StringComparison.Ordinal) ? "Claude" : "Codex", error.PublicReason);
        Assert.Single(selected.Requests);
        Assert.Empty(other.Requests);
    }
}
