using System;
using Xunit;

namespace LocalDm.UiTests;

/// <summary>最终定稿视觉契约；先对旧界面验证 RED，再实施布局重构。</summary>
public sealed class ModernSettingsLayoutTests
{
    [Fact]
    public void I10_Settings_category_cards_controls_and_persistence_preserve_contract()
    {
        var source0 = ModernSource.Read("src/LocalDm.App/Views/SetupView.xaml");
        Assert.Contains("SettingsCategoryRail", source0, StringComparison.Ordinal);
        Assert.Contains("ModelSelector", source0, StringComparison.Ordinal);
        Assert.Contains("VoiceSelector", source0, StringComparison.Ordinal);
        Assert.Contains("LightThemeBox", source0, StringComparison.Ordinal);
        Assert.Contains("UiScaleSlider", source0, StringComparison.Ordinal);
        Assert.Contains("SaveButton", source0, StringComparison.Ordinal);
    }
}
