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
        var r = new FakeCliRunner();
        r.Enqueue(CliFixtures.ClaudeAuth(), CliFixtures.Exit());
        r.Enqueue(new CliProcessEvent(StdoutLine:"not logged in"), CliFixtures.Exit(1));
        var gateway = new CompositeModelGateway(new FakeMagpie{Offline=true},new ClaudeCliGateway(r,CliFixtures.Resolver),new CodexCliGateway(r,CliFixtures.Resolver));
        var models = await gateway.ListModelsAsync(CancellationToken.None);
        Assert.Contains("claude-cli/sonnet",models);
        Assert.DoesNotContain("codex-cli/gpt-5.4",models);
        Assert.Equal(models.Distinct(StringComparer.Ordinal).Count(), models.Count);
    }
}
