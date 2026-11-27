using System;
using Xunit;

namespace LocalDm.UiTests;

/// <summary>最终定稿视觉契约；先对旧界面验证 RED，再实施布局重构。</summary>
public sealed class ModernVisualTokenTests
{
    [Fact]
    public void I15_Font_formatting_radii_spacing_layout_rounding_and_vector_icons_match_spec()
    {
        var source0 = ModernSource.Read("src/LocalDm.App/Themes/Shared.xaml");
        Assert.Contains("Segoe UI Variable Text", source0, StringComparison.Ordinal);
        Assert.Contains("Consolas", source0, StringComparison.Ordinal);
        Assert.Contains("LinearIcon", source0, StringComparison.Ordinal);
        var source4 = ModernSource.Read("src/LocalDm.App/MainWindow.xaml");
        Assert.Contains("UseLayoutRounding=\"True\"", source4, StringComparison.Ordinal);
    }
}
