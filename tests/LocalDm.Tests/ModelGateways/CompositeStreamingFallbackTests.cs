using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Magpie;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class CompositeStreamingFallbackTests
{
    [Fact]
    public async Task I015_PartialStreamingOutputPreventsFallbackReplay()
    {
        var r=new FakeCliRunner();
        var gateway=new CompositeModelGateway(new FakeMagpie{Quota=true,Partial=true},new ClaudeCliGateway(r,CliFixtures.Resolver),new CodexCliGateway(r,CliFixtures.Resolver));
        var output="";
        await Assert.ThrowsAsync<DomainRuleException>(async ()=>{
            await foreach(var chunk in gateway.StreamAsync(CliFixtures.Request("codex/test") with { ModelProvider = "Magpie" },CancellationToken.None)) output+=chunk.Delta;
        });
        Assert.Equal("半句",output);
        Assert.Empty(r.Requests);
    }
}
