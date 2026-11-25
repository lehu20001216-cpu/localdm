using System;
using System.Linq;
using System.Xml.Linq;
using Xunit;
using static LocalDm.UiTests.PolishSource;

namespace LocalDm.UiTests;

public sealed class ModernSetupVisualContractTests
{
    [Fact]
    public void ModernSetup_CategoryNavigationUses16DipLineIcons_WithLeftAlignedContent()
    {
        var rail = Named(View("Setup"),"SettingsCategoryRail");
        var buttons = rail.Elements().Where(e => e.Name.LocalName == "Button").ToArray();
        Assert.Equal(4,buttons.Length);
        Assert.All(buttons,b =>
        {
            Assert.Equal("Left",Attr(b,"HorizontalContentAlignment"));
            Assert.True(Has(b,"Path","Style","{StaticResource LinearIcon}"));
        });
    }

    [Fact]
    public void ModernSetup_UsesFlatSettingsGroups_AlignedControlsAndSingleTopRightSaveAction()
    {
        var setup = View("Setup");
        var save = Assert.Single(setup.Descendants().Where(e => e.Name.LocalName == "Button" && Attr(e,"Command") == "{Binding SaveCommand}"));
        Assert.Equal("0",Attr(save.Parent!,"Grid.Row"));
        Assert.Equal("1",Attr(save,"Grid.Column"));
        Assert.Equal("Transparent",Setter(Key(Read("Themes/Shared.xaml"),"SettingCard"),"Background"));
        Assert.Equal("0,0,0,1",Setter(Key(Read("Themes/Shared.xaml"),"SettingCard"),"BorderThickness"));
        Assert.Equal("0",Setter(Key(Read("Themes/Shared.xaml"),"SettingCard"),"CornerRadius"));
    }
}
