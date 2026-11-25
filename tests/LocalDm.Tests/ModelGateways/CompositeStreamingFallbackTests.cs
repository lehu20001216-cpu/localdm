using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class CompositeStreamingFallbackTests
{
    [Fact]
    public async Task I015_PartialStreamingOutputPreventsFallbackReplay()
    {
        var r=new FakeCliRunner();
        var claude=new FakeCliRunner();
        r.Enqueue(CliFixtures.CodexResult("半句"), new CliProcessEvent(StdoutLine: """{"type":"error","message":"usage limit"}"""), CliFixtures.Exit(1));
        var gateway=new CompositeModelGateway(new ClaudeCliGateway(claude,CliFixtures.Resolver),new CodexCliGateway(r,CliFixtures.Resolver));
        var output="";
        await Assert.ThrowsAsync<DomainRuleException>(async ()=>{
            await foreach(var chunk in gateway.StreamAsync(CliFixtures.Request("codex/gpt-6.2-sol"),CancellationToken.None)) output+=chunk.Delta;
        });
        Assert.Equal("半句",output);
        Assert.Single(r.Requests);
        Assert.Empty(claude.Requests);
    }
}
