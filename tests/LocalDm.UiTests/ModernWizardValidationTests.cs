using System;
using Xunit;

namespace LocalDm.UiTests;

/// <summary>最终定稿视觉契约；先对旧界面验证 RED，再实施布局重构。</summary>
public sealed class ModernWizardValidationTests
{
    [Fact]
    public void I11_Wizard_step_rail_editor_and_validation_panel_reflect_real_state()
    {
        var source0 = ModernSource.Read("src/LocalDm.App/Views/ImportWizardView.xaml");
        Assert.Contains("WizardStepRail", source0, StringComparison.Ordinal);
        Assert.Contains("WizardValidationPanel", source0, StringComparison.Ordinal);
        Assert.Contains("FlowStepList", source0, StringComparison.Ordinal);
        Assert.Contains("FlowNotice", source0, StringComparison.Ordinal);
    }
}
