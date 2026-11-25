using LocalDm.Core.Domain;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class PcRebuildCliEffortTests
{
    [Fact]
    public async Task ExplicitEffortUsesNativeFlagsWithoutChangingIsolation()
    {
        var claude = new FakeCliRunner();
        claude.Enqueue(CliFixtures.ClaudeResult(), CliFixtures.Exit());
        await new ClaudeCliGateway(claude, CliFixtures.Resolver).CompleteAsync(
            CliFixtures.Request("claude/sonnet-5.5") with { ReasoningEffort = "low" }, CancellationToken.None);
        var c = Assert.Single(claude.Requests).Arguments.ToArray();
        Assert.Equal("low", c[Array.IndexOf(c, "--effort") + 1]);
        Assert.Contains("--no-session-persistence", c);
        Assert.Contains("--strict-mcp-config", c);
        var codex = new FakeCliRunner();
        codex.Enqueue(CliFixtures.CodexResult(), new CliProcessEvent(StdoutLine: """{"type":"turn.completed"}"""), CliFixtures.Exit());
        await new CodexCliGateway(codex, CliFixtures.Resolver).CompleteAsync(
            CliFixtures.Request("codex/gpt-6.2-sol") with { ReasoningEffort = "high" }, CancellationToken.None);
        var d = Assert.Single(codex.Requests).Arguments.ToArray();
        Assert.Equal("model_reasoning_effort=\"high\"", d[Array.IndexOf(d, "-c") + 1]);
        Assert.Contains("--ephemeral", d);
        Assert.Equal("-", d[^1]);
    }

    [Theory]
    [InlineData("claude/sonnet-5.5", "xhigh")]
    [InlineData("codex/gpt-6.2-sol", "low;synthetic")]
    [InlineData("codex/gpt-6-luna", "xhigh")]
    public async Task InvalidEffortDoesNotLaunchEitherCli(string model, string effort)
    {
        var c = new FakeCliRunner();
        var d = new FakeCliRunner();
        var gateway = new CompositeModelGateway(new ClaudeCliGateway(c, CliFixtures.Resolver), new CodexCliGateway(d, CliFixtures.Resolver));
        var ex = await Assert.ThrowsAsync<DomainRuleException>(() => gateway.CompleteAsync(
            CliFixtures.Request(model) with { ReasoningEffort = effort }, CancellationToken.None));
        Assert.Equal(DomainErrorCode.INVALID_INPUT, ex.Code);
        Assert.Empty(c.Requests);
        Assert.Empty(d.Requests);
    }
}
