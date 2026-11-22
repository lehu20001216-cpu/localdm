using System;
using Xunit;

namespace LocalDm.UiTests;

/// <summary>最终定稿视觉契约；先对旧界面验证 RED，再实施布局重构。</summary>
public sealed class ModernWizardStepContractTests
{
    [Fact]
    public void I12_Wizard_all_steps_review_gates_and_navigation_commands_are_preserved()
    {
        var source0 = ModernSource.Read("src/LocalDm.App/Views/ImportWizardView.xaml");
        Assert.Contains("FolderBox", source0, StringComparison.Ordinal);
        Assert.Contains("GroupList", source0, StringComparison.Ordinal);
        Assert.Contains("FailedPagesLabel", source0, StringComparison.Ordinal);
        Assert.Contains("ConfirmPublicLayerReviewBox", source0, StringComparison.Ordinal);
        Assert.Contains("SaveCardsButton", source0, StringComparison.Ordinal);
        Assert.Contains("NextButton", source0, StringComparison.Ordinal);
        Assert.Contains("BackButton", source0, StringComparison.Ordinal);
    }
}
