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
        codexRunner.Enqueue(new CliProcessEvent(StdoutLine: "not logged in"), CliFixtures.Exit(1));
        var gateway = new CompositeModelGateway(new FakeMagpie { Offline = true },
            new ClaudeCliGateway(claudeRunner, CliFixtures.Resolver),
            new CodexCliGateway(codexRunner, CliFixtures.Resolver));
        var models = await gateway.ListModelsAsync(CancellationToken.None);
        Assert.Contains("claude/sonnet-5.5", models);
        Assert.DoesNotContain("codex/gpt-6.2-sol", models);
        Assert.Equal(models.Distinct(StringComparer.Ordinal).Count(), models.Count);
    }

    [Fact]
    public async Task I011_ProviderDiscoveryFailuresAreIsolatedAndPreserveSavedModels()
    {
        var claude = new FakeCliRunner();
        var codex = new FakeCliRunner();
        claude.Enqueue(CliFixtures.ClaudeAuth(), CliFixtures.Exit());
        codex.Enqueue(new CliProcessEvent(StdoutLine: "not logged in"), CliFixtures.Exit(1));
        var gateway = new CompositeModelGateway(new FakeMagpie { Offline = true },
            new ClaudeCliGateway(claude, CliFixtures.Resolver),
            new CodexCliGateway(codex, CliFixtures.Resolver));
        var discovered = await gateway.DiscoverModelsAsync(CancellationToken.None);
        Assert.Contains(discovered, e => e.Provider == ModelProvider.ClaudeNative &&
                                        e.Availability == ModelAvailability.Unverified);
        Assert.Contains(discovered, e => e.Provider == ModelProvider.CodexNative &&
                                        e.Availability == ModelAvailability.Unavailable);
        Assert.Contains(discovered, e => e.Provider == ModelProvider.Magpie &&
                                        e.Availability == ModelAvailability.Unavailable);
    }
}
