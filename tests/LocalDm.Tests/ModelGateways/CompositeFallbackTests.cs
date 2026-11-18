using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Magpie;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class CompositeFallbackTests
{
    [Fact]
    public async Task I014_CodexQuotaFallsBackOnceWithoutChangingSavedSelection()
    {
        var r=new FakeCliRunner();
        r.Enqueue(new CliProcessEvent(StdoutLine:"{\"type\":\"error\",\"message\":\"You've hit your usage limit\"}"),CliFixtures.Exit(1));
        r.Enqueue(CliFixtures.ClaudeAuth(),CliFixtures.Exit());
        r.Enqueue(CliFixtures.ClaudeResult("Claude 接管"),CliFixtures.Exit());
        var gateway=new CompositeModelGateway(new FakeMagpie(),new ClaudeCliGateway(r,CliFixtures.Resolver),new CodexCliGateway(r,CliFixtures.Resolver));
        var result=await gateway.CompleteAsync(CliFixtures.Request("codex-cli/o3"),CancellationToken.None);
        Assert.Equal("Claude 接管",result);
        Assert.Equal(3,r.Requests.Count);
    }
}
