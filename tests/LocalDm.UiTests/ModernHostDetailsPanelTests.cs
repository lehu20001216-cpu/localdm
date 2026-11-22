using System;
using Xunit;

namespace LocalDm.UiTests;

/// <summary>最终定稿视觉契约；先对旧界面验证 RED，再实施布局重构。</summary>
public sealed class ModernHostDetailsPanelTests
{
    [Fact]
    public void I03_Host_stage_and_collapsible_details_match_approved_layout()
    {
        var source0 = ModernSource.Read("src/LocalDm.App/MainWindow.xaml");
        Assert.Contains("x:Name=\"PhasePanel\"", source0, StringComparison.Ordinal);
        Assert.Contains("Width=\"296\"", source0, StringComparison.Ordinal);
        Assert.Contains("x:Name=\"PhaseHint\"", source0, StringComparison.Ordinal);
        Assert.Contains("Tablet.Status", source0, StringComparison.Ordinal);
    }
}
