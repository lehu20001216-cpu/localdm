using System;
using Xunit;

namespace LocalDm.UiTests;

/// <summary>最终定稿视觉契约；先对旧界面验证 RED，再实施布局重构。</summary>
public sealed class ModernTabletJoinTests
{
    [Fact]
    public void I18_Tablet_join_overlay_preserves_qr_addresses_connection_errors_and_close()
    {
        var source0 = ModernSource.Read("src/LocalDm.App/Views/TabletJoinPanel.xaml");
        Assert.Contains("TabletJoinQr", source0, StringComparison.Ordinal);
        Assert.Contains("TabletJoinAddress", source0, StringComparison.Ordinal);
        Assert.Contains("TabletJoinError", source0, StringComparison.Ordinal);
        Assert.Contains("TabletJoinScroll", source0, StringComparison.Ordinal);
        var source5 = ModernSource.Read("src/LocalDm.App/MainWindow.xaml");
        Assert.Contains("CloseTabletSheetButton", source5, StringComparison.Ordinal);
    }
}
