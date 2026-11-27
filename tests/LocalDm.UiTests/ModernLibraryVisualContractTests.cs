using System;
using System.Linq;
using System.Xml.Linq;
using Xunit;
using static LocalDm.UiTests.PolishSource;

namespace LocalDm.UiTests;

public sealed class ModernLibraryVisualContractTests
{
    [Fact]
    public void ModernLibrary_UsesThreeEqualWidthCoverColumns_WithConsistentMetadataAlignment()
    {
        var list = Named(View("Library"),"PackageList");
        Assert.True(Has(list,"UniformGrid","Columns","3"));
        var cover = Named(list,"CoverThumbnail");
        Assert.Equal("0",Attr(cover,"Grid.Column"));
        Assert.Equal("78",Attr(cover,"Width"));
        Assert.Equal("108",Attr(cover,"Height"));
        Assert.True(Has(cover.Parent!,"TextBlock","TextTrimming","CharacterEllipsis"));
    }

    [Fact]
    public void ModernLibrary_DetailPanelHasThreeStatistics_StageListAndCorrectActionHierarchy()
    {
        var panel = Named(View("Library"),"LibraryDetailsPanel");
        Assert.True(Has(panel,"ItemsControl","ItemsSource","{Binding Selected.Package.Phases}"));
        Assert.Equal("{StaticResource PrimaryActionButton}",Attr(Named(panel,"DetailsOpenButton"),"Style"));
        Assert.Equal("{StaticResource QuietButton}",Attr(Named(panel,"DetailsRefineButton"),"Style"));
        Assert.Equal(3,Named(panel,"LibraryStatistics").Descendants().Count(e=>e.Name.LocalName=="ColumnDefinition"));
    }
}
