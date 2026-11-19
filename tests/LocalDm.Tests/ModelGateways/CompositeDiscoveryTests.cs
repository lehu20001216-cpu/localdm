using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Magpie;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class CompositeDiscoveryTests
{
    [Fact]
    public async Task I004_ModelDiscoverySurvivesOfflineProvidersAndDeduplicates()
    {
        var claudeRunner = new FakeCliRunner();
        var codexRunner = new FakeCliRunner();
        claudeRunner.Enqueue(CliFixtures.ClaudeAuth(), CliFixtures.Exit());
        codexRunner.Enqueue(new CliProcessEvent(StdoutLine:"not logged in"), CliFixtures.Exit(1));
        var gateway = new CompositeModelGateway(new FakeMagpie{Offline=true},new ClaudeCliGateway(claudeRunner,CliFixtures.Resolver),new CodexCliGateway(codexRunner,CliFixtures.Resolver));
        var models = await gateway.ListModelsAsync(CancellationToken.None);
        Assert.Contains("claude/sonnet-5.5",models);
        Assert.DoesNotContain("codex/gpt-6.2-sol",models);
        Assert.Equal(models.Distinct(StringComparer.Ordinal).Count(), models.Count);
    }
}
