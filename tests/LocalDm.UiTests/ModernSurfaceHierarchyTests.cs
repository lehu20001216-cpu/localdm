using System;
using System.Linq;
using System.Xml.Linq;
using Xunit;
using static LocalDm.UiTests.PolishSource;

namespace LocalDm.UiTests;

public sealed class ModernSurfaceHierarchyTests
{
    [Fact]
    public void ModernViews_DoNotContainNestedDecorativeCardContainers()
    {
        var setup = View("Setup");
        Assert.All(setup.Descendants().Where(e=>Attr(e,"Style")=="{StaticResource SettingCard}"), group =>
            Assert.DoesNotContain(group.Descendants(), e=>Attr(e,"Style")=="{StaticResource SettingCard}"));
        var rail = Named(Read("MainWindow.xaml"),"PhasePanel");
        foreach(var name in new[] {"CurrentGuideCard","ReleasedMaterialsCard","TabletStatusCard"})
        {
            var card=Named(rail,name);
            Assert.DoesNotContain(card.Descendants(), e=>e.Name.LocalName=="Border" && Attr(e,"BorderThickness")=="1" && Attr(e,"CornerRadius") is not null);
        }
        Assert.Equal("0,0,0,1",Setter(Key(Read("Themes/Shared.xaml"),"SettingCard"),"BorderThickness"));
    }
}
