using System;
using Xunit;
using System.Linq;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Threading.Tasks;
using LocalDm.Core.Domain;

namespace LocalDm.UiTests;

/// <summary>最终定稿视觉契约；先对旧界面验证 RED，再实施布局重构。</summary>
public sealed class ModernResponsiveScaleTests
{
    [Fact]
    public void I17_High_scale_small_window_preserves_navigation_composer_actions_and_width_modes()
    {
        var source0 = ModernSource.Read("src/LocalDm.App/MainWindow.xaml.cs");
        Assert.Contains("OnRootSizeChanged", source0, StringComparison.Ordinal);
        Assert.Contains("OnPreviewMouseWheel", source0, StringComparison.Ordinal);
        Assert.Contains("SetUiScale", source0, StringComparison.Ordinal);
        var source4 = ModernSource.Read("src/LocalDm.App/Views/HostView.xaml");
        Assert.Contains("InputBox", source4, StringComparison.Ordinal);
        var source6 = ModernSource.Read("src/LocalDm.App/MainWindow.xaml");
        Assert.Contains("PhasePanel", source6, StringComparison.Ordinal);
    }
    [Fact]
    public Task I10_Host_1280x720At200PercentKeeps140DipVisibleChatScrollAndEssentialActions() =>
        UiScaleVisualTests.WithHostWindowAsync(async (window, shell) =>
        {
            var root = window.UiRoot;
            var dpi = VisualTreeHelper.GetDpi(window);
            var scale = Assert.IsType<ScaleTransform>(root.LayoutTransform).ScaleX;
            Assert.InRange(window.ActualWidth * dpi.DpiScaleX, 1279, 1281);
            Assert.InRange(window.ActualHeight * dpi.DpiScaleY, 719, 721);
            Assert.InRange(scale * dpi.DpiScaleX, 1.99, 2.01);
            Console.WriteLine($"物理窗口 1280×720；DPI={dpi.DpiScaleX}; 应用缩放={scale}; 可用 DIP={root.ActualWidth}×{root.ActualHeight}");
            var elements = UiScaleVisualTests.Visuals<FrameworkElement>(root).ToArray();
            var chat = Assert.IsType<ScrollViewer>(Assert.Single(elements, e => e.Name == "ChatScroll"));
            var bounds = UiScaleVisualTests.EffectiveBounds(chat, root);
            Assert.False(bounds.IsEmpty);
            Assert.True(bounds.Height >= 140, $"实际可见 ChatScroll 高度={bounds.Height}");
            foreach (var name in new[] { "InputBox", "SendButton", "PhaseStepper", "PhaseDial", "NavSetup" })
            {
                var element = Assert.Single(elements, e => e.Name == name);
                var visible = UiScaleVisualTests.EffectiveBounds(element, root);
                Assert.True(!visible.IsEmpty && visible.Width > 0 && visible.Height > 0, name + " 不可访问");
            }
            Assert.Equal(ScrollBarVisibility.Auto, chat.VerticalScrollBarVisibility);
            await shell.Host.Session.ExecuteAsync(GameCommandType.Pause, null, null);
            await UiScaleVisualTests.WaitForRenderAsync();
            Assert.True(shell.Host.Session.IsPausedNow);
            Assert.True(UiScaleVisualTests.EffectiveBounds(chat, root).Height >= 140,
                "暂停提示不得挤占最低对话可视区");
        }, physical200: true);
}
