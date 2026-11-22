using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Magpie;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class CliTemporaryFileTests
{
    [Fact]
    public async Task I017_TemporaryPromptsAreDeletedOnEveryExitPath()
    {
        var r=new FakeCliRunner();
        r.Enqueue(new CliProcessEvent(StdoutLine:"{\"type\":\"result\",\"is_error\":true,\"api_error_status\":429}"),CliFixtures.Exit(1));
        await Assert.ThrowsAsync<DomainRuleException>(()=>new ClaudeCliGateway(r,CliFixtures.Resolver).CompleteAsync(CliFixtures.Request(),CancellationToken.None));
        Assert.False(System.IO.Directory.Exists(Assert.Single(r.Requests).WorkingDirectory));
    }
}
