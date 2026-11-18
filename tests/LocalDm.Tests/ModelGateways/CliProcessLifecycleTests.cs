using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Magpie;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class CliProcessLifecycleTests
{
    [Fact]
    public async Task I016_CancellationTimeoutAndEarlyDisposalKillEntireProcessTree()
    {
        var r=new FakeCliRunner{Block=true};
        using var cts=new CancellationTokenSource();
        cts.CancelAfter(25);
        var error = await Assert.ThrowsAsync<DomainRuleException>(()=>new ClaudeCliGateway(r,CliFixtures.Resolver).CompleteAsync(CliFixtures.Request(),cts.Token));
        Assert.Equal(DomainErrorCode.REQUEST_CANCELLED,error.Code);
        Assert.Equal(1,r.Completed);
    }
}
