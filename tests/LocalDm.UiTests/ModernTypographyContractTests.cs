using System;
using System.Linq;
using System.Xml.Linq;
using Xunit;
using static LocalDm.UiTests.PolishSource;

namespace LocalDm.UiTests;

public sealed class ModernTypographyContractTests
{
    [Fact]
    public void ModernTypography_UsesExactlyThreeBodyFontSizeTiers_WithExplicitPageTitleExceptions()
    {
        var shared = Read("Themes/Shared.xaml");
        Assert.Equal("12", Key(shared,"TypeCaption").Value);
        Assert.Equal("14", Key(shared,"TypeBody").Value);
        Assert.Equal("16", Key(shared,"TypeEmphasis").Value);
        foreach (var name in new[] { "Host", "Setup", "Library", "ImportWizard" })
        {
            var view = View(name);
            var values = view.DescendantsAndSelf().SelectMany(e => e.Attributes())
                .Where(a => a.Name.LocalName == "FontSize" || (a.Name.LocalName == "Value" && Attr(a.Parent!, "Property") == "FontSize"));
            Assert.All(values, a => Assert.Contains(a.Value, new[] { "{StaticResource TypeCaption}", "{StaticResource TypeBody}", "{StaticResource TypeEmphasis}", "{StaticResource TypeTitle}", "{TemplateBinding FontSize}" }));
        }
    }

    [Fact]
    public void ModernTypography_UsesSharedFontFallbackAndRenderingSettings_WithoutMixedScriptClipping()
    {
        var shared = Read("Themes/Shared.xaml");
        Assert.Contains("Microsoft YaHei UI", Key(shared,"BodyFace").Value);
        Assert.Contains("Microsoft YaHei UI", Key(shared,"DisplayFace").Value);
        var body = Key(shared,"ChatBody");
        Assert.Equal("{StaticResource TypeBody}", Setter(body,"FontSize"));
        Assert.Equal("Display", Setter(body,"TextOptions.TextFormattingMode"));
        Assert.True(double.Parse(Setter(body,"LineHeight")!, System.Globalization.CultureInfo.InvariantCulture) >= 22);
    }
}
