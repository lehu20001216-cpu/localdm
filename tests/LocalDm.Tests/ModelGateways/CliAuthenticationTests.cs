using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Magpie;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class CliAuthenticationTests
{
    [Fact]
    public async Task I003_LoginDetectionRequiresExactStatusAndResolvesWindowsExecutables()
    {
        var r = new FakeCliRunner();
        r.Enqueue(CliFixtures.ClaudeAuth(), CliFixtures.Exit(1));
        r.Enqueue(CliFixtures.ClaudeAuth(), CliFixtures.Exit());
        r.Enqueue(CliFixtures.CodexAuth(), CliFixtures.Exit());
        var claude = new ClaudeCliGateway(r, CliFixtures.Resolver);
        var codex = new CodexCliGateway(r, CliFixtures.Resolver);
        Assert.False(await claude.IsLoggedInAsync(CancellationToken.None));
        Assert.True(await claude.IsLoggedInAsync(CancellationToken.None));
        Assert.True(await codex.IsLoggedInAsync(CancellationToken.None));
        Assert.Equal(["auth","status"], r.Requests[0].Arguments);
        Assert.Equal(["login","status"], r.Requests[2].Arguments);
    }
}
