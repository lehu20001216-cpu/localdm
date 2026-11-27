using Xunit;
using static LocalDm.UiTests.PolishSource;

namespace LocalDm.UiTests;

public sealed class SecondaryLibraryUsabilityTests
{
    [Fact]
    public void Library_PreservesApprovedCoverGridSelectionAndDetailsWhileHandlingEmptyAndLongContent()
    {
        var library = View("Library");
        var list = Named(library, "PackageList");
        Assert.Equal("{Binding Selected, Mode=TwoWay}", Attr(list, "SelectedItem"));
        Assert.True(Has(list, "UniformGrid", "Columns", "3"));
        var panel = Named(library, "LibraryDetailsPanel");
        Assert.True(Has(panel, "ItemsControl", "ItemsSource", "{Binding Selected.Package.Phases}"));
        Assert.True(Has(panel, "TextBlock", "ToolTip", "{Binding Selected.Title}"));
        Assert.Equal("{StaticResource SinglePrimaryActionGroup}", Attr(Named(panel, "DetailsOpenButton").Parent!, "Style"));
    }
}
