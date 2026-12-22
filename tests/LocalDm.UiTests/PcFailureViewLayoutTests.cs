using System.IO;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;

namespace LocalDm.UiTests;

/// <summary>
/// 第三版 p02「打不开」的 WPF 兜底页：浅色纸面、靠左下、标题 54、原因说明最宽 760，
/// 三个按钮，左右 96（窄窗 36），以及 role="alert" 对应的读屏即时播报与标题层级。
/// </summary>
public sealed class PcFailureViewLayoutTests
{
    [Fact]
    public Task I07_FailureViewMatchesDesignDraftMetricsAndAnnouncesAlert() =>
        WpfRunner.RunAsync(async () =>
        {
            var root = Path.Combine(Path.GetTempPath(), "Paletale-Failure-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(root);
            var shotDir = Environment.GetEnvironmentVariable("LOCALDM_FAILURE_SHOT_DIR");

            try
            {
                foreach (var wide in new[] { true, false })
                {
                    var window = new PcWebViewWindow(root, Path.Combine(root, "profile"),
                        () => Array.Empty<LibraryPackageRow>(), () => 0)
                    {
                        Width = wide ? 1600 : 1040,
                        Height = 860,
                    };
                    try
                    {
                        WpfRunner.ShowOffscreen(window);
                        // 缺 pc-ui 资源必须走失败页，不能悄悄退回模拟界面。
                        await Assert.ThrowsAsync<FileNotFoundException>(() => window.InitializeBrowserAsync());
                        Assert.True(window.HasInitializationError);
                        window.UpdateLayout();
                        await window.Dispatcher.InvokeAsync(() => { }, System.Windows.Threading.DispatcherPriority.ApplicationIdle);

                        var texts = Descendants<TextBlock>(window).ToArray();
                        var title = texts.Single(t => t.Text == "主持服务没起来");
                        Assert.Equal(54, title.FontSize);
                        Assert.Equal(FontWeights.Bold, title.FontWeight);
                        Assert.Equal(AutomationHeadingLevel.Level1, AutomationProperties.GetHeadingLevel(title));

                        var reason = texts.Single(t => t.Text.Contains("已存进度不受影响", StringComparison.Ordinal));
                        Assert.Equal(19, reason.FontSize);
                        Assert.Equal(760, reason.MaxWidth);
                        Assert.Equal(TextWrapping.Wrap, reason.TextWrapping);
                        foreach (var name in new[] { "重试", "打开日志文件夹", "复制错误信息" })
                            Assert.Single(Descendants<Button>(window), b => AutomationProperties.GetName(b) == name);

                        var targetWidth = wide ? 1600d : 1040d;
                        // 在 1024x768 虚拟桌面（如 GitHub Actions Windows runner）上，Win32 WM_GETMINMAXINFO
                        // 会把超过桌面宽度的 Window.ActualWidth 钳制到 ~1044px；此时仍按目标视口宽度验证响应断点。
                        if (Math.Abs(window.ActualWidth - targetWidth) > 1)
                        {
                            window.ApplyFailurePadding(targetWidth);
                        }

                        var host = Descendants<StackPanel>(window).Single(p => p.Children.Contains(title));
                        var expected = wide ? 96 : 36;
                        Assert.Equal(expected, host.Margin.Left);
                        Assert.Equal(expected, host.Margin.Right);
                        Assert.Equal(VerticalAlignment.Bottom, host.VerticalAlignment);

                        var alert = Descendants<Grid>(window)
                            .Single(g => AutomationProperties.GetLiveSetting(g) == AutomationLiveSetting.Assertive);
                        Assert.Equal(Visibility.Visible, alert.Visibility);
                        Assert.Equal("主持服务没起来", AutomationProperties.GetName(alert));

                        if (!string.IsNullOrWhiteSpace(shotDir))
                        {
                            Directory.CreateDirectory(shotDir);
                            Save(window, Path.Combine(shotDir, wide ? "wpf-failure-1600x860.png" : "wpf-failure-1040x860.png"));
                        }
                    }
                    finally
                    {
                        window.Close();
                    }
                }
            }
            finally
            {
                Directory.Delete(root, true);
            }
        });

    [Fact]
    public Task I08_FailureViewExposesRetryButtonAndReportsRetryFailure() =>
        WpfRunner.RunAsync(async () =>
        {
            var root = Path.Combine(Path.GetTempPath(), "Paletale-Failure-Retry-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(root);
            try
            {
                var window = new PcWebViewWindow(root, Path.Combine(root, "profile"),
                    () => Array.Empty<LibraryPackageRow>(), () => 0)
                {
                    Width = 1200,
                    Height = 800,
                };
                try
                {
                    WpfRunner.ShowOffscreen(window);
                    await Assert.ThrowsAsync<FileNotFoundException>(() => window.InitializeBrowserAsync());
                    window.UpdateLayout();

                    var retryButton = Descendants<Button>(window)
                        .Single(b => AutomationProperties.GetName(b) == "重试");
                    Assert.True(retryButton.IsEnabled);
                    Assert.Equal("重试", retryButton.Content);

                    // 缺失资源时重试应返回 false，按钮恢复可点击并展示明确提示
                    var ok = await window.RetryInitializeAsync();
                    Assert.False(ok);
                    Assert.True(window.HasInitializationError);
                    Assert.True(retryButton.IsEnabled);
                    Assert.Equal("重试", retryButton.Content);
                    Assert.Contains(Descendants<TextBlock>(window), t =>
                        t.Visibility == Visibility.Visible && t.Text.Contains("重试未成功", StringComparison.Ordinal));
                }
                finally
                {
                    window.Close();
                }
            }
            finally
            {
                Directory.Delete(root, true);
            }
        });

    private static IEnumerable<T> Descendants<T>(DependencyObject root) where T : DependencyObject
    {
        var queue = new Queue<DependencyObject>();
        queue.Enqueue(root);
        while (queue.Count > 0)
        {
            var current = queue.Dequeue();
            if (current is T match) yield return match;
            var children = current is Visual or System.Windows.Media.Media3D.Visual3D
                ? VisualTreeHelper.GetChildrenCount(current)
                : 0;
            for (var i = 0; i < children; i++) queue.Enqueue(VisualTreeHelper.GetChild(current, i));
        }
    }

    private static void Save(Window window, string path)
    {
        var width = (int)Math.Ceiling(window.ActualWidth);
        var height = (int)Math.Ceiling(window.ActualHeight);
        var bitmap = new RenderTargetBitmap(width, height, 96, 96, PixelFormats.Pbgra32);
        bitmap.Render(window);
        var encoder = new PngBitmapEncoder();
        encoder.Frames.Add(BitmapFrame.Create(bitmap));
        using var stream = File.Create(path);
        encoder.Save(stream);
    }
}
