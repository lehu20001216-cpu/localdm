using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Magpie;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.Tests.ModelGateways;

public sealed class CompositeCompositionTests
{
    [Fact]
    public void I001_CompositionPreservesPublicMagpieAndInjectsSharedComposite()
    {
        Assert.Equal(typeof(MagpieGateway), typeof(LocalDm.App.AppComposition).GetProperty("Magpie")!.PropertyType);
        Assert.Equal(typeof(CompositeModelGateway), typeof(LocalDm.App.AppComposition).GetProperty("ModelGateway")!.PropertyType);
        Assert.Equal(4, typeof(IMagpieGateway).GetMethods().Length);
    }
}
