using System;
using Xunit;

namespace LocalDm.UiTests;

/// <summary>最终定稿视觉契约；先对旧界面验证 RED，再实施布局重构。</summary>
public sealed class ModernAccessibilityMotionTests
{
    [Fact]
    public void I16_Shadow_layer_motion_focus_and_automation_contract_are_preserved()
    {
        var source0 = ModernSource.Read("src/LocalDm.App/Themes/Shared.xaml");
        Assert.Contains("SheetShadowLayer", source0, StringComparison.Ordinal);
        var source2 = ModernSource.Read("src/LocalDm.App/MainWindow.xaml");
        Assert.Contains("RiseIn", source2, StringComparison.Ordinal);
        Assert.Contains("AutomationProperties.Name", source2, StringComparison.Ordinal);
        Assert.Contains("SheetShadowLayer", source2, StringComparison.Ordinal);
    }
}
