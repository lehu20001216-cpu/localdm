using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Magpie;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class CompositeFallbackTests
{
    [Fact]
    public async Task I014_CodexQuotaFallsBackOnceWithoutChangingSavedSelection()
    {
        var runner = new FakeCliRunner();
        runner.Enqueue(new CliProcessEvent(StdoutLine: """{"type":"error","message":"You've hit your usage limit"}"""), CliFixtures.Exit(1));
        runner.Enqueue(CliFixtures.ClaudeAuth(), CliFixtures.Exit());
        runner.Enqueue(CliFixtures.ClaudeResult("Claude 接管"), CliFixtures.Exit());
        var gateway = new CompositeModelGateway(new FakeMagpie(),
            new ClaudeCliGateway(runner, CliFixtures.Resolver),
            new CodexCliGateway(runner, CliFixtures.Resolver));
        var result = await gateway.CompleteAsync(CliFixtures.Request("codex-cli/o3"), CancellationToken.None);
        Assert.Equal("Claude 接管", result);
        Assert.Equal(3, runner.Requests.Count);
    }

    [Fact]
    public async Task I012_StreamingAndCompletionUseSameRoutingAndFallbackAtMostOnce()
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
