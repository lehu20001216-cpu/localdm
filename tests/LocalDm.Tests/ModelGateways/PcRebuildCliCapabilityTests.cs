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
        Assert.Contains("low", result.AdvertisedEfforts ?? []);
        Assert.DoesNotContain("xhigh", result.AdvertisedEfforts ?? []);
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
        Assert.True(result.SupportsEffortFlag is null);
        Assert.True(result.AdvertisedEfforts is null);
        Assert.False(result.ModelEntitlementsVerified);
    }

    [Fact]
    public async Task CodexExecHelpRemoteOverrideShapeUsesTheModelEffortContract()
    {
        var runner = new FakeCliRunner();
        runner.Enqueue(new CliProcessEvent(StdoutLine: "codex-cli 0.175.0"), CliFixtures.Exit());
        runner.Enqueue(new CliProcessEvent(StdoutLine: """
            Options:
              -c, --config <key=value>
                  Deprecated. Override a legacy configuration key.
              --remote <ADDR>
                  Connect to an existing app server. Explicit --model and -c model_reasoning_effort
                  overrides update the remote thread for this turn and subsequent turns.
            """), CliFixtures.Exit());

        var result = await new CodexCliGateway(runner, CliFixtures.Resolver).DiscoverCapabilitiesAsync(CancellationToken.None);
        var efforts = ModelCatalog.IntersectAdvertisedEfforts("codex/gpt-6.2-sol", result);

        Assert.True(result.SupportsEffortFlag);
        Assert.Null(result.AdvertisedEfforts);
        Assert.Equal(new[] { "low", "medium", "high", "xhigh" }, efforts);
        Assert.DoesNotContain("xhigh", ModelCatalog.IntersectAdvertisedEfforts("codex/gpt-6.1-sol", result) ?? []);
    }

    [Fact]
    public void AdvertisedFlagsAreIntersectedWithModelSpecificAllowlist()
    {
        var report = new CliCapabilityReport("1.0.0", true, ["low", "high", "xhigh", "max"], false);
        Assert.Equal(new[] { "low", "high" }, ModelCatalog.IntersectAdvertisedEfforts("claude/sonnet-5.5", report));
        Assert.Equal(new[] { "low", "high", "xhigh" }, ModelCatalog.IntersectAdvertisedEfforts("codex/gpt-6.2-sol", report));
        Assert.Empty(ModelCatalog.IntersectAdvertisedEfforts("codex/gpt-6-luna", report with { SupportsEffortFlag = false }) ?? []);
    }

}
