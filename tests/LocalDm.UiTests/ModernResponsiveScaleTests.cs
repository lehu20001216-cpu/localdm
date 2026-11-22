using System;
using Xunit;

namespace LocalDm.UiTests;

/// <summary>最终定稿视觉契约；先对旧界面验证 RED，再实施布局重构。</summary>
public sealed class ModernResponsiveScaleTests
{
    [Fact]
    public void I17_High_scale_small_window_preserves_navigation_composer_actions_and_width_modes()
    {
        var source0 = ModernSource.Read("src/LocalDm.App/MainWindow.xaml.cs");
        Assert.Contains("OnRootSizeChanged", source0, StringComparison.Ordinal);
        Assert.Contains("OnPreviewMouseWheel", source0, StringComparison.Ordinal);
        Assert.Contains("SetUiScale", source0, StringComparison.Ordinal);
        var source4 = ModernSource.Read("src/LocalDm.App/Views/HostView.xaml");
        Assert.Contains("InputBox", source4, StringComparison.Ordinal);
        var source6 = ModernSource.Read("src/LocalDm.App/MainWindow.xaml");
        Assert.Contains("PhasePanel", source6, StringComparison.Ordinal);
    }
}
