using System;
using Xunit;

namespace LocalDm.UiTests;

/// <summary>最终定稿视觉契约；先对旧界面验证 RED，再实施布局重构。</summary>
public sealed class ModernHostStateProjectionTests
{
    [Fact]
    public void I05_Host_activity_material_speech_and_error_states_reflect_real_viewmodels()
    {
        var source0 = ModernSource.Read("src/LocalDm.App/Views/HostView.xaml");
        Assert.Contains("PublicSyncErrorBanner", source0, StringComparison.Ordinal);
        Assert.Contains("ActivityRow", source0, StringComparison.Ordinal);
        Assert.Contains("IsSpeaking", source0, StringComparison.Ordinal);
        Assert.Contains("Session.IsPausedNow", source0, StringComparison.Ordinal);
    }
}
