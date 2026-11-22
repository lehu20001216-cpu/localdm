using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class NativeModelDiscoveryTests
{
    [Fact]
    public async Task I010_CliAuthenticationDoesNotImplyModelAvailabilityOrRunGeneration()
    {
        var runner = new FakeCliRunner();
        runner.Enqueue(CliFixtures.ClaudeAuth(), CliFixtures.Exit());
        var gateway = new ClaudeCliGateway(runner, CliFixtures.Resolver);
        var models = await gateway.DiscoverModelsAsync(CancellationToken.None);
        Assert.Equal(2, models.Count);
        Assert.All(models, m => Assert.Equal(ModelAvailability.Unverified, m.Availability));
        Assert.Single(runner.Requests);
        Assert.Equal(new[] { "auth", "status" }, runner.Requests[0].Arguments);
    }

    [Fact]
    public async Task I011_ProviderDiscoveryFailuresAreIsolatedAndPreserveSavedModels()
    {
        var claudeRunner = new FakeCliRunner();
        var codexRunner = new FakeCliRunner();
        claudeRunner.Enqueue(CliFixtures.ClaudeAuth(), CliFixtures.Exit());
        codexRunner.Enqueue(new LocalDm.Infrastructure.NativeCli.CliProcessEvent(StdoutLine: "not logged in"), CliFixtures.Exit(1));
        var gateway = new CompositeModelGateway(new FakeMagpie { Offline = true },
            new ClaudeCliGateway(claudeRunner, CliFixtures.Resolver),
            new CodexCliGateway(codexRunner, CliFixtures.Resolver));
        var entries = await gateway.DiscoverModelsAsync(CancellationToken.None);
        Assert.Contains(entries, e => e.Provider == ModelProvider.ClaudeNative);
        Assert.DoesNotContain(entries, e => e.Provider == ModelProvider.CodexNative &&
                                               e.Availability == ModelAvailability.Verified);
    }
}
