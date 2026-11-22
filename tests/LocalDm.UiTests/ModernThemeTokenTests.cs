using System;
using Xunit;

namespace LocalDm.UiTests;

/// <summary>最终定稿视觉契约；先对旧界面验证 RED，再实施布局重构。</summary>
public sealed class ModernThemeTokenTests
{
    [Fact]
    public void I13_Zinc_theme_tokens_and_live_theme_switch_match_approved_design()
    {
        var source0 = ModernSource.Read("src/LocalDm.App/Themes/Palette.Dark.xaml");
        Assert.Contains("#FF09090B", source0, StringComparison.Ordinal);
        Assert.Contains("#FF141417", source0, StringComparison.Ordinal);
        Assert.Contains("#FF18181B", source0, StringComparison.Ordinal);
        var source4 = ModernSource.Read("src/LocalDm.App/Themes/Palette.Light.xaml");
        Assert.Contains("#FFFCFCFD", source4, StringComparison.Ordinal);
        Assert.Contains("#FFFAFAFA", source4, StringComparison.Ordinal);
        Assert.Contains("#FFFFFFFF", source4, StringComparison.Ordinal);
        var source8 = ModernSource.Read("src/LocalDm.App/Themes/ThemePalette.cs");
        Assert.Contains("Apply(bool useLight)", source8, StringComparison.Ordinal);
    }
}
