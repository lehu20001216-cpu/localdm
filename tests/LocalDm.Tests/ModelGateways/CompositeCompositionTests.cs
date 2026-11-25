using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class CompositeCompositionTests
{
    [Fact]
    public void I001_CompositionRetiresPublicMagpieAndInjectsSharedComposite()
    {
        Assert.Null(typeof(LocalDm.App.AppComposition).GetProperty("Magpie"));
        Assert.Equal(typeof(CompositeModelGateway), typeof(LocalDm.App.AppComposition).GetProperty("ModelGateway")!.PropertyType);
        Assert.Equal(4, typeof(IMagpieGateway).GetMethods().Length);
    }
}
