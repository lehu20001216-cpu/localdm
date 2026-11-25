using System;
using System.Linq;
using System.Xml.Linq;
using Xunit;
using static LocalDm.UiTests.PolishSource;

namespace LocalDm.UiTests;

public sealed class ModernHostVisualContractTests
{
    [Fact]
    public void ModernHost_MessageContentPrecedesAttribution_AndStageEventsUseNeutralSurfaces()
    {
        var host = View("Host");
        var prose = Named(host,"HostProse");
        Assert.Same(prose, prose.Parent!.Elements().First());
        var attribution = Named(host,"HostAttribution");
        Assert.Same(prose.Parent, attribution.Parent);
        Assert.False(attribution.Descendants().Any(e => e.Name.LocalName == "Border" && Attr(e,"CornerRadius") == "11"));
        var stage = Named(host,"StageEventRow");
        Assert.Equal("{DynamicResource PaperDim}",Attr(stage,"Background"));
        Assert.True(Has(stage,"TextBlock","Foreground","{DynamicResource InkSoft}"));
        Assert.False(Has(stage,"Ellipse","Fill","{DynamicResource Seal}"));
    }

    [Fact]
    public void ModernHost_DetailRailIs296Dip_WithThreeOrderedSectionsAndAlignedKeyValueRows()
    {
        var rail = Named(Read("MainWindow.xaml"),"PhasePanel");
        Assert.Equal("296",Attr(rail,"Width"));
        var cards = new[] { "CurrentGuideCard", "ReleasedMaterialsCard", "TabletStatusCard" }.Select(n => Named(rail,n)).ToArray();
        Assert.All(cards, e => Assert.Equal("1",Attr(e,"BorderThickness")));
        Assert.Same(cards[0].Parent,cards[1].Parent);
        Assert.Same(cards[1].Parent,cards[2].Parent);
        Assert.Equal(cards, cards[0].Parent!.Elements().Where(e => cards.Contains(e)).ToArray());
        Assert.True(Has(cards[1],"ItemsControl","ItemsSource","{Binding Session.ReleasedMaterials}"));
    }

    [Fact]
    public void ModernHost_ComposerHasTwoTierLayout_OrderedToolsAndSinglePrimarySendAction()
    {
        var host = View("Host");
        var input = Named(host,"InputBox");
        Assert.Equal("True",Attr(input,"AcceptsReturn"));
        Assert.True(Named(host,"ComposerBorder").Descendants().Contains(input));
        var suggestion = Named(host,"SuggestionBar");
        Assert.True(suggestion.Descendants().Contains(Named(host,"ComposerToolDivider")));
        var footer = Named(host,"ComposerFooter");
        var send = Named(host,"SendButton");
        Assert.True(footer.Descendants().Contains(send));
        Assert.True(footer.Descendants().Contains(Named(host,"DictationButton")));
        Assert.True(footer.Descendants().Contains(Named(host,"StopButton")));
        Assert.Equal("{StaticResource SendButton}",Attr(send,"Style"));
    }
}
