using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Magpie;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class NativeCliRegressionTests
{
    [Fact]
    public void I020_PrivacyConstraintsAndExistingModelWorkflowsRemainIntact()
    {
        ToolSettings.Default.Validate();
        var invalid=ToolSettings.Default with{MagpieBaseUri=new Uri("http://example.org:3425")};
        Assert.Throws<DomainRuleException>(()=>invalid.Validate());
        Assert.Equal(4,typeof(IMagpieGateway).GetMethods().Length);
    }
}
