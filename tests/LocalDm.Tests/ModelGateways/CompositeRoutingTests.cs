using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Magpie;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class CompositeRoutingTests
{
    [Fact]
    public async Task I002_ModelPrefixesRouteExclusivelyAndRejectInvalidIdentifiers()
    {
        var magpie = new FakeMagpie();
        var runner = new FakeCliRunner();
        runner.Enqueue(CliFixtures.ClaudeResult("原生"), CliFixtures.Exit());
        var gateway = new CompositeModelGateway(magpie, new ClaudeCliGateway(runner, CliFixtures.Resolver), new CodexCliGateway(runner, CliFixtures.Resolver));
        await gateway.CompleteAsync(CliFixtures.Request("magpie/test"), CancellationToken.None);
        Assert.Equal("magpie/test", magpie.LastModel);
        Assert.Equal("原生", await gateway.CompleteAsync(CliFixtures.Request("claude-cli/sonnet"), CancellationToken.None));
        Assert.Contains(runner.Requests, r => r.Arguments.Contains("--model"));
        await Assert.ThrowsAsync<DomainRuleException>(() => gateway.CompleteAsync(CliFixtures.Request("claude-cli/invalid"), CancellationToken.None));
    }
}
