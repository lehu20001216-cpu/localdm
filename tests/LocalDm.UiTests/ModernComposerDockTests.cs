using System;
using Xunit;

namespace LocalDm.UiTests;

/// <summary>最终定稿视觉契约；先对旧界面验证 RED，再实施布局重构。</summary>
public sealed class ModernComposerDockTests
{
    [Fact]
    public void I06_Floating_composer_dock_preserves_input_quick_actions_usage_and_send_stop()
    {
        var source0 = ModernSource.Read("src/LocalDm.App/Views/HostView.xaml");
        Assert.DoesNotContain("DockReleaseButton", source0, StringComparison.Ordinal);
        Assert.Contains("DockAdvanceButton", source0, StringComparison.Ordinal);
        Assert.Contains("ComposerBorder", source0, StringComparison.Ordinal);
        Assert.Contains("InputBox", source0, StringComparison.Ordinal);
        Assert.Contains("DictationButton", source0, StringComparison.Ordinal);
        Assert.Contains("SendButton", source0, StringComparison.Ordinal);
        Assert.Contains("StopButton", source0, StringComparison.Ordinal);
        Assert.Contains("CompactButton", source0, StringComparison.Ordinal);
    }
}
