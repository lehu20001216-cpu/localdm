using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Magpie;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class CliToolIsolationTests
{
    [Fact]
    public async Task I019_CliExecutionRejectsUnexpectedToolActivity()
    {
        var r=new FakeCliRunner();
        r.Enqueue(new CliProcessEvent(StdoutLine:"{\"type\":\"item.started\",\"item\":{\"id\":\"cmd\",\"type\":\"command_execution\",\"command\":\"dir\"}}"),CliFixtures.Exit());
        var error=await Assert.ThrowsAsync<DomainRuleException>(()=>new CodexCliGateway(r,CliFixtures.Resolver).CompleteAsync(CliFixtures.Request("codex-cli/o3"),CancellationToken.None));
        Assert.Equal(DomainErrorCode.MODEL_FAILED,error.Code);
    }
}
