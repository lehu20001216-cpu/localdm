using System;
using Xunit;

namespace LocalDm.UiTests;

/// <summary>最终定稿视觉契约；先对旧界面验证 RED，再实施布局重构。</summary>
public sealed class ModernTopNavigationTests
{
    [Fact]
    public void I01_Integrated_top_navigation_has_correct_height_selection_and_no_legacy_double_rail()
    {
        var source0 = ModernSource.Read("src/LocalDm.App/MainWindow.xaml");
        Assert.Contains("GlobalTopBar", source0, StringComparison.Ordinal);
        Assert.Contains("Height=\"44\"", source0, StringComparison.Ordinal);
        Assert.Contains("NavLibrary", source0, StringComparison.Ordinal);
        Assert.Contains("NavSession", source0, StringComparison.Ordinal);
        Assert.Contains("NavSetup", source0, StringComparison.Ordinal);
        var source6 = ModernSource.Read("src/LocalDm.App/MainWindow.xaml");
        Assert.DoesNotContain("NavRailBorder", source6, StringComparison.Ordinal);
    }
}
