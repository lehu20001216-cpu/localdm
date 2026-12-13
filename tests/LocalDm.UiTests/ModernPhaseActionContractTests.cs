using System;
using Xunit;

namespace LocalDm.UiTests;

/// <summary>最终定稿视觉契约；先对旧界面验证 RED，再实施布局重构。</summary>
public sealed class ModernPhaseActionContractTests
{
    [Fact]
    public void I07_Phase_actions_preserve_original_commands_gates_warnings_and_confirmations()
    {
        var source0 = ModernSource.Read("src/LocalDm.App/MainWindow.xaml");
        Assert.Contains("Session.StartCommand", source0, StringComparison.Ordinal);
        Assert.DoesNotContain("Session.SubmitVoteCommand", source0, StringComparison.Ordinal);
        Assert.Contains("Session.RevealCommand", source0, StringComparison.Ordinal);
        Assert.Contains("Session.RestartCommand", source0, StringComparison.Ordinal);
        Assert.Contains("ConfirmRestartCommand", source0, StringComparison.Ordinal);
    }
}
