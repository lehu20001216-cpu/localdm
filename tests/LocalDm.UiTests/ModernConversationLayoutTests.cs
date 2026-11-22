using System;
using Xunit;

namespace LocalDm.UiTests;

/// <summary>最终定稿视觉契约；先对旧界面验证 RED，再实施布局重构。</summary>
public sealed class ModernConversationLayoutTests
{
    [Fact]
    public void I04_Host_document_stream_player_bubbles_events_and_width_modes_match_design()
    {
        var source0 = ModernSource.Read("src/LocalDm.App/Views/HostView.xaml");
        Assert.Contains("HostProse", source0, StringComparison.Ordinal);
        Assert.Contains("Bubble", source0, StringComparison.Ordinal);
        Assert.Contains("ActivityRow", source0, StringComparison.Ordinal);
        var source4 = ModernSource.Read("src/LocalDm.App/ViewModels/HostViewModel.cs");
        Assert.Contains("ChatMaxWidth", source4, StringComparison.Ordinal);
        var source6 = ModernSource.Read("src/LocalDm.App/UiWidth.cs");
        Assert.Contains("ChatMaxWidth", source6, StringComparison.Ordinal);
    }
}
