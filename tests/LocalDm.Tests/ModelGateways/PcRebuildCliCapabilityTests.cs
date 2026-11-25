using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class PcRebuildCliCapabilityTests
{
    [Fact]
    public async Task InstalledCliFlagsAreProbedWithoutClaimsOfSubscriptionAvailability()
    {
        var runner = new FakeCliRunner();
        runner.Enqueue(new CliProcessEvent(StdoutLine: "Claude Code 2.1.0"), CliFixtures.Exit());
        runner.Enqueue(new CliProcessEvent(StdoutLine: "--effort <level>  Reasoning effort (low, medium, high, max)"), CliFixtures.Exit());
        var result = await new ClaudeCliGateway(runner, CliFixtures.Resolver).DiscoverCapabilitiesAsync(CancellationToken.None);
        Assert.Equal("2.1.0", result.Version);
        Assert.True(result.SupportsEffortFlag);
        Assert.Contains("low", result.AdvertisedEfforts);
        Assert.DoesNotContain("xhigh", result.AdvertisedEfforts);
        Assert.False(result.ModelEntitlementsVerified);
        Assert.Equal(new[] { "--version" }, runner.Requests[0].Arguments);
        Assert.Equal(new[] { "--help" }, runner.Requests[1].Arguments);
    }

    [Fact]
    public async Task MissingOrUnrecognizedFlagsFailClosed()
    {
        var runner = new FakeCliRunner();
        runner.Enqueue(new CliProcessEvent(StdoutLine: "codex-cli 0.100.0"), CliFixtures.Exit());
        runner.Enqueue(new CliProcessEvent(StdoutLine: "unrelated option"), CliFixtures.Exit());
        var result = await new CodexCliGateway(runner, CliFixtures.Resolver).DiscoverCapabilitiesAsync(CancellationToken.None);
        Assert.False(result.SupportsEffortFlag);
        Assert.Empty(result.AdvertisedEfforts);
        Assert.False(result.ModelEntitlementsVerified);
    }
}
