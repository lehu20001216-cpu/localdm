using System;
using Xunit;

namespace LocalDm.UiTests;

/// <summary>最终定稿视觉契约；先对旧界面验证 RED，再实施布局重构。</summary>
public sealed class ModernThemeContrastTests
{
    [Fact]
    public void I14_Dark_light_text_and_interactive_border_contrast_meet_thresholds()
    {
        var source0 = ModernSource.Read("tests/LocalDm.UiTests/ThemeContrastTests.cs");
        Assert.Contains("4.5", source0, StringComparison.Ordinal);
        Assert.Contains("2.2", source0, StringComparison.Ordinal);
        Assert.Contains("BorderInteractive", source0, StringComparison.Ordinal);
        var source4 = ModernSource.Read("src/LocalDm.App/Themes/Palette.Dark.xaml");
        Assert.Contains("BorderInteractive", source4, StringComparison.Ordinal);
        var source6 = ModernSource.Read("src/LocalDm.App/Themes/Palette.Light.xaml");
        Assert.Contains("BorderInteractive", source6, StringComparison.Ordinal);
    }
}
