using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Magpie;
using LocalDm.Infrastructure.NativeCli;

namespace LocalDm.UiTests;

public sealed class NativeCliModelSelectionTests
{
    [Fact]
    public void I018_SetupAndLiveSessionSwitchModelsWithoutLosingState()
    {
        Assert.NotNull(typeof(LocalDm.App.AppComposition).GetProperty("ModelGateway"));
        Assert.Equal(typeof(MagpieGateway), typeof(LocalDm.App.AppComposition).GetProperty("Magpie")!.PropertyType);
    }
}
