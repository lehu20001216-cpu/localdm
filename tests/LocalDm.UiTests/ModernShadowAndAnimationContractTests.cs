using System;
using System.Linq;
using System.Xml.Linq;
using Xunit;
using static LocalDm.UiTests.PolishSource;

namespace LocalDm.UiTests;

public sealed class ModernShadowAndAnimationContractTests
{
    [Fact]
    public void ModernSheets_OnlyTextFreeShadowLayersHaveEffects_AndTransitionsUseTranslationWithoutOpacity()
    {
        var shared = Read("Themes/Shared.xaml");
        var effectSetters = shared.Descendants().Where(e=>Attr(e,"Property")=="Effect").ToArray();
        Assert.NotEmpty(effectSetters);
        Assert.All(effectSetters,e=>Assert.Equal("SheetShadowLayer",(string?)e.Parent!.Attribute(X+"Key")));
        var shell = Read("MainWindow.xaml");
        var layers = shell.Descendants().Where(e=>Attr(e,"Style")=="{StaticResource SheetShadowLayer}").ToArray();
        Assert.NotEmpty(layers);
        Assert.All(layers,e=>Assert.Empty(e.Elements()));
        var animations = shell.Descendants().Where(e=>e.Name.LocalName=="DoubleAnimation").ToArray();
        Assert.NotEmpty(animations);
        Assert.All(animations,e=>Assert.Contains("TranslateTransform",Attr(e,"Storyboard.TargetProperty")!));
    }
}
