using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Magpie;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class CompositeFallbackTests
{
    [Fact]
    public async Task I014_CodexQuotaRequiresExplicitProviderSelectionWithoutChangingSavedSelection()
    {
        var runner = new FakeCliRunner();
        runner.Enqueue(new CliProcessEvent(StdoutLine: """{"type":"error","message":"You've hit your usage limit"}"""), CliFixtures.Exit(1));
        var gateway = new CompositeModelGateway(new FakeMagpie(),
            new ClaudeCliGateway(runner, CliFixtures.Resolver),
            new CodexCliGateway(runner, CliFixtures.Resolver));
        var error = await Assert.ThrowsAsync<DomainRuleException>(() => gateway.CompleteAsync(CliFixtures.Request("codex-cli/o3"), CancellationToken.None));
        Assert.Equal(DomainErrorCode.MODEL_FAILED, error.Code);
        Assert.Contains("额度已用完", error.PublicReason);
        Assert.Contains("o3", Assert.Single(runner.Requests).Arguments);
    }

    [Fact]
    public async Task I012_StreamingAndCompletionUseSameRoutingWithoutFallback()
    {
        var runner = new FakeCliRunner();
        runner.Enqueue(CliFixtures.CodexResult(),
            new CliProcessEvent(StdoutLine: """{"type":"turn.completed"}"""), CliFixtures.Exit());
        runner.Enqueue(CliFixtures.CodexResult(),
            new CliProcessEvent(StdoutLine: """{"type":"turn.completed"}"""), CliFixtures.Exit());
        var gateway = new CompositeModelGateway(new FakeMagpie(),
            new ClaudeCliGateway(runner, CliFixtures.Resolver),
            new CodexCliGateway(runner, CliFixtures.Resolver));
        var request = CliFixtures.Request("codex/gpt-6.2-sol");
        var completed = await gateway.CompleteAsync(request, CancellationToken.None);
        var streamed = "";
        await foreach (var chunk in gateway.StreamAsync(request, CancellationToken.None))
            streamed += chunk.Delta;
        Assert.Equal(completed, streamed);
        Assert.Equal(2, runner.Requests.Count);
        Assert.All(runner.Requests, r => Assert.Contains("gpt-6.2-sol", r.Arguments));
    }
}
