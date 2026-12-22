using System.IO;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using LocalDm.App.PcUi;
using LocalDm.App.ViewModels;

namespace LocalDm.UiTests;

/// <summary>
/// 设计终稿（第二版-电脑全部.html:453 boot() 失败分支、:107-108 .bt0.no）的 WPF 等效失败页。
/// 这些断言锁住稿面里的关键量：标题 56/600、正文 22 且行高 1.9、正文最宽 900、命令等宽 20、
/// 段间距 22、左右 96（窄窗 40），以及 role="alert" 对应的读屏即时播报与标题层级。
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
                        var title = texts.Single(t => t.Text == "无法启动 PC 界面");
                        Assert.Equal(56, title.FontSize);
                        Assert.Equal(FontWeights.SemiBold, title.FontWeight);
                        Assert.Equal(22, title.Margin.Bottom);
                        Assert.Equal(AutomationHeadingLevel.Level1, AutomationProperties.GetHeadingLevel(title));

                        var paragraphs = texts.Where(t => t.FontSize == 22).ToArray();
                        Assert.Equal(2, paragraphs.Length);
                        Assert.All(paragraphs, p =>
                        {
                            Assert.Equal(22 * 1.9, p.LineHeight, 3);
                            Assert.Equal(900, p.MaxWidth);
                            Assert.Equal(TextWrapping.Wrap, p.TextWrapping);
                        });

                        var code = paragraphs[1].Inlines.OfType<Run>()
                            .Single(r => r.Text.Contains("--legacy-wpf", StringComparison.Ordinal));
                        Assert.Equal(20, code.FontSize);
                        Assert.Contains("Cascadia", code.FontFamily.Source, StringComparison.Ordinal);

                        var targetWidth = wide ? 1600d : 1040d;
                        // 在 1024x768 虚拟桌面（如 GitHub Actions Windows runner）上，Win32 WM_GETMINMAXINFO
                        // 会把超过桌面宽度的 Window.ActualWidth 钳制到 ~1044px；此时仍按目标视口宽度验证响应断点。
                        if (Math.Abs(window.ActualWidth - targetWidth) > 1)
                        {
                            window.ApplyFailurePadding(targetWidth);
                        }

                        var host = Descendants<StackPanel>(window).Single(p => p.Children.Contains(title));
                        var expected = wide ? 96 : 40;
                        Assert.Equal(expected, host.Margin.Left);
                        Assert.Equal(expected, host.Margin.Right);
                        Assert.Equal(22, ((TextBlock)host.Children[0]).Margin.Bottom);

                        var alert = Descendants<Grid>(window)
                            .Single(g => AutomationProperties.GetLiveSetting(g) == AutomationLiveSetting.Assertive);
                        Assert.Equal(Visibility.Visible, alert.Visibility);
                        Assert.Equal("无法启动 PC 界面", AutomationProperties.GetName(alert));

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
                        .Single(b => AutomationProperties.GetName(b) == "重试启动");
                    Assert.True(retryButton.IsEnabled);
                    Assert.Equal("重试启动", retryButton.Content);

                    // 缺失资源时重试应返回 false，按钮恢复可点击并展示明确提示
                    var ok = await window.RetryInitializeAsync();
                    Assert.False(ok);
                    Assert.True(window.HasInitializationError);
                    Assert.True(retryButton.IsEnabled);
                    Assert.Equal("重试启动", retryButton.Content);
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
