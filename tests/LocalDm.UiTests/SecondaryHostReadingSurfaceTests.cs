using System.Linq;
using Xunit;
using static LocalDm.UiTests.PolishSource;

namespace LocalDm.UiTests;

public sealed class SecondaryHostReadingSurfaceTests
{
    [Fact]
    public void Host_AllNonConversationReadingSurfacesShareLayoutAndPreserveVisibilityAndNarration()
    {
        var host = View("Host");
        var handbook = Named(host, "PublicHandbookScroll");
        var materials = Named(host, "PublicMaterialsScroll");
        Assert.Equal("{StaticResource ReadingSurface}", Attr(handbook, "Style"));
        Assert.Equal(Attr(handbook, "Style"), Attr(materials, "Style"));
        Assert.Equal("{Binding ShowPublicHandbook, Converter={StaticResource BoolToVisibility}}", Attr(handbook, "Visibility"));
        Assert.Equal("{Binding ShowMaterials, Converter={StaticResource BoolToVisibility}}", Attr(materials, "Visibility"));
        Assert.True(Has(handbook, "ItemsControl", "ItemsSource", "{Binding PublicHandbookSections}"));
        Assert.True(Has(materials, "ItemsControl", "ItemsSource", "{Binding Session.ReleasedMaterials}"));
        Assert.True(Has(materials, "ItemsControl", "ItemsSource", "{Binding Session.TruthBlocks}"));
        Assert.True(Has(materials, "StackPanel", "Visibility", "{Binding Session.HasTruthBlocks, Converter={StaticResource BoolToVisibility}}"));
        Assert.True(Has(materials, "DataTrigger", "Binding", "{Binding IsReading}"));
        Assert.DoesNotContain(handbook.Descendants(), e => Attr(e, "CornerRadius") is not null);
    }
}
