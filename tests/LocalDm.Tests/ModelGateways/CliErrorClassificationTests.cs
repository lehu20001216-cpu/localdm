using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Magpie;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class CliErrorClassificationTests
{
    [Fact]
    public async Task I013_QuotaErrorsAreRecognizedAndDistinguishedFromOtherFailures()
    {
        var r=new FakeCliRunner();
        r.Enqueue(new CliProcessEvent(StdoutLine:"{\"type\":\"result\",\"is_error\":true,\"api_error_status\":429,\"api_error\":\"usage_limit_reached\"}"),CliFixtures.Exit(1));
        var exception=await Assert.ThrowsAsync<DomainRuleException>(()=>new ClaudeCliGateway(r,CliFixtures.Resolver).CompleteAsync(CliFixtures.Request(),CancellationToken.None));
        Assert.Equal(DomainErrorCode.MODEL_FAILED,exception.Code);
        Assert.Contains("额度",exception.PublicReason);
    }
}
