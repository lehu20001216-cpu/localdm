using System;
using Xunit;

namespace LocalDm.UiTests;

/// <summary>最终定稿视觉契约；先对旧界面验证 RED，再实施布局重构。</summary>
public sealed class ModernPhaseStepperTests
{
    [Fact]
    public void I02_Horizontal_phase_stepper_tracks_actual_phases_and_handles_overflow()
    {
        var source0 = ModernSource.Read("src/LocalDm.App/MainWindow.xaml");
        Assert.Contains("PhaseStepper", source0, StringComparison.Ordinal);
        Assert.Contains("Host.Session.PhaseRail", source0, StringComparison.Ordinal);
        Assert.Contains("Height=\"38\"", source0, StringComparison.Ordinal);
        Assert.Contains("HorizontalScrollBarVisibility=\"Auto\"", source0, StringComparison.Ordinal);
    }
}
