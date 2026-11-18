using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Magpie;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class CliCredentialIsolationTests
{
    [Fact]
    public async Task I005_CliAuthenticationNeverAccessesCredentialsOrSwitchesToApiKey()
    {
        var r = new FakeCliRunner();
        r.Enqueue(CliFixtures.ClaudeResult(),CliFixtures.Exit());
        await new ClaudeCliGateway(r,CliFixtures.Resolver).CompleteAsync(CliFixtures.Request(),CancellationToken.None);
        var spec = Assert.Single(r.Requests);
        Assert.DoesNotContain(".credentials.json",string.Join(" ",spec.Arguments),StringComparison.Ordinal);
        Assert.DoesNotContain("--bare",spec.Arguments);
        Assert.True(spec.EnvironmentOverrides?.ContainsKey("ANTHROPIC_API_KEY"));
        Assert.Null(spec.EnvironmentOverrides!["ANTHROPIC_API_KEY"]);
    }
}
