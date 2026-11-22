using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Magpie;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class CliSandboxTests
{
    [Fact]
    public async Task I006_EveryProcessStartsInFreshIsolatedSandbox()
    {
        var r = new FakeCliRunner();
        r.Enqueue(CliFixtures.ClaudeResult(),CliFixtures.Exit());
        await new ClaudeCliGateway(r,CliFixtures.Resolver).CompleteAsync(CliFixtures.Request(),CancellationToken.None);
        var folder=Assert.Single(r.Requests).WorkingDirectory;
        Assert.Contains("LocalDm-CliSandbox",folder,StringComparison.OrdinalIgnoreCase);
        Assert.False(System.IO.Directory.Exists(folder));
    }
}
