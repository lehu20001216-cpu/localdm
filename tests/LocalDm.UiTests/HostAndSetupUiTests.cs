using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using LocalDm.App;
using LocalDm.App.Themes;
using LocalDm.App.ViewModels;
using LocalDm.App.Views;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Storage;
using LocalDm.Tablet;

namespace LocalDm.UiTests;

public sealed partial class HostAndSetupUiTests
{
    private static readonly string AuditDir = Path.Combine(
        Environment.GetEnvironmentVariable("LOCALDM_AUDITS_DIR") ?? AppContext.BaseDirectory,
        "ui-audit", "host-after");

    [Fact]
    public async Task HostView_uses_wrap_panels_compact_heights_and_keeps_chat_readable_at_200_percent()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            using var shell = await TestShell.OpenAsync(root.Path);
            var store = new SettingsStore(
                Path.Combine(root.Path, "settings.json"),
                Path.Combine(root.Path, "secrets"));

            var window = new MainWindow { DataContext = shell.Shell, ShowActivated = false, Width = 1280, Height = 720 };
            window.ApplyUiSettings(store, store.Load() with { UiScale = 2.0 });
            WpfRunner.ShowOffscreen(window);
            try
            {
                await shell.WalkToChatAsync();
                await WaitForRenderAsync();

                var content = (FrameworkElement)window.Content;
                var hostView = FindVisualChild<HostView>(content);
                Assert.NotNull(hostView);

                var topBar = FindByName<Grid>(hostView!, "TopBarGrid");
                Assert.NotNull(topBar);
                Assert.True(topBar!.ActualHeight <= 52.5, $"顶栏应紧凑（<=52px），实际：{topBar.ActualHeight:0.0}");

                var suggestionBar = FindByName<WrapPanel>(hostView!, "SuggestionBar");
                Assert.NotNull(suggestionBar);

                var footerBar = FindByName<WrapPanel>(hostView!, "ComposerFooter");
                Assert.NotNull(footerBar);

                var input = FindByName<TextBox>(hostView!, "InputBox");
                Assert.NotNull(input);
                Assert.True(input!.MinHeight <= 36, $"InputBox.MinHeight 应 <= 36，实际：{input.MinHeight}");

                var chatScroll = FindByName<ScrollViewer>(hostView!, "ChatScroll");
                Assert.NotNull(chatScroll);
                var dock = FindByName<Border>(hostView!, "ComposerDock");
                Assert.NotNull(dock);
                Assert.True(chatScroll!.ActualHeight >= 140,
                    $"1280x720 + 200% 缩放下对话消息区逻辑高度应 >= 140px，实际：{chatScroll.ActualHeight:0.0}；控制坞：{dock!.ActualHeight:0.0}；快捷区：{suggestionBar!.ActualHeight:0.0}；操作区：{footerBar!.ActualHeight:0.0}");
                Assert.Equal(2, Grid.GetColumnSpan(suggestionBar!));
                Assert.Equal(2, Grid.GetColumnSpan(footerBar!));
                Assert.Equal(1, Grid.GetRow(footerBar!));
                Assert.True(input.AcceptsReturn);
                Assert.True(input.FontSize >= 12);

                foreach (var name in new[] { "AskStatusButton", "AskRulesButton", "DockReleaseButton", "DockAdvanceButton", "DockOpeningSpeechButton", "CompactButton", "DictationButton", "StopButton", "InputBox", "SendButton" })
                {
                    var el = FindByName<FrameworkElement>(hostView!, name);
                    Assert.NotNull(el);
                    if (!el!.IsVisible)
                    {
                        continue;
                    }

                    var bounds = BoundsIn(content, el);
                    Assert.True(bounds.Right <= content.ActualWidth + 1, $"{name} 超出右边界：{bounds.Right:0} > {content.ActualWidth:0}");
                    Assert.True(bounds.Bottom <= content.ActualHeight + 1, $"{name} 超出下边界：{bounds.Bottom:0} > {content.ActualHeight:0}");
                }

                window.SetUiScale(1.0);
                await WaitForRenderAsync();
                Assert.Equal(1, Grid.GetColumnSpan(suggestionBar!));
                Assert.Equal(1, Grid.GetColumnSpan(footerBar!));
                Assert.Equal(0, Grid.GetRow(footerBar!));
                Assert.Equal(36d, input.MinHeight);
                Assert.Equal(120d, input.MaxHeight);
            }
            finally
            {
                window.Close();
            }
        });
    }

    [Fact]
    public async Task SetupView_uniform_heights_tooltip_pinned_status_and_expander_cards()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            using var shell = await TestShell.OpenAsync(root.Path);
            var store = new SettingsStore(
                Path.Combine(root.Path, "settings.json"),
                Path.Combine(root.Path, "secrets"));

            var window = new MainWindow { DataContext = shell.Shell, ShowActivated = false, Width = 1280, Height = 720 };
            window.ApplyUiSettings(store, store.Load() with { UiScale = 1.0 });
            WpfRunner.ShowOffscreen(window);
            try
            {
                shell.Shell.ShowSetupCommand.Execute(null);
                await WaitForRenderAsync();

                var content = (FrameworkElement)window.Content;
                var setupView = FindVisualChild<SetupView>(content);
                Assert.NotNull(setupView);

                var controlNames = new[]
                {
                    "ModelSelector",
                    "ListModelsButton",
                    "ContextWindowBox",
                    "VoiceSelector",
                    "PreviewVoiceButton",
                    "CheckVoicesButton",
                    "TabletConnectionToggle",
                    "SaveButton"
                };

                var heights = new List<(string Name, double Height)>();
                foreach (var name in controlNames)
                {
                    var ctrl = FindByName<Control>(setupView!, name);
                    Assert.NotNull(ctrl);
                    Assert.True(ctrl!.MinHeight >= 36, $"{name} MinHeight 应 >= 36，实际：{ctrl.MinHeight}");
                    heights.Add((name, ctrl.ActualHeight));
                }

                var minH = heights.Min(h => h.Height);
                var maxH = heights.Max(h => h.Height);
                Assert.True(maxH - minH <= 2.0,
                    $"同屏输入/下拉/按钮高度差应 <= 2px，实际：min={minH:0.0}, max={maxH:0.0} ({string.Join(", ", heights.Select(h => $"{h.Name}={h.Height:0.0}"))})");

                var modelSelector = FindByName<ComboBox>(setupView!, "ModelSelector");
                Assert.NotNull(modelSelector);
                shell.Shell.Setup.ModelId = "custom-model-id-tooltip";
                await WaitForRenderAsync();
                Assert.Equal("custom-model-id-tooltip", modelSelector!.ToolTip?.ToString());

                shell.Shell.Setup.ModelId = "invalid-model-id";
                shell.Shell.Setup.SaveCommand.Execute(null);
                await WaitForRenderAsync();

                var statusText = FindByName<TextBlock>(setupView!, "StatusText");
                Assert.NotNull(statusText);
                Assert.False(string.IsNullOrWhiteSpace(statusText!.Text));

                var scroll = FindVisualChild<ScrollViewer>(setupView!);
                Assert.NotNull(scroll);
                Assert.False(IsDescendantOf(statusText, scroll!), "StatusText 应固定吸底在 ScrollViewer 之外，不能埋在滚动区最末。");

                var statusBounds = BoundsIn(content, statusText);
                Assert.True(statusBounds.Top >= 0 && statusBounds.Bottom <= content.ActualHeight + 1,
                    $"1280x720 首屏报错时 StatusText 应立即可见：Top={statusBounds.Top:0}, Bottom={statusBounds.Bottom:0}, Height={content.ActualHeight:0}");

                var expanders = FindVisualChildren<Expander>(setupView!).ToList();
                Assert.Equal(4, expanders.Count);
                var rule = (Brush)setupView!.FindResource("Rule");
                foreach (var exp in expanders)
                {
                    var card = FindVisualAncestor<Border>(exp);
                    Assert.NotNull(card);
                    Assert.Equal(new CornerRadius(0), card!.CornerRadius);
                    Assert.Equal(new Thickness(0, 0, 0, 1), card.BorderThickness);
                    Assert.Equal(rule, card.BorderBrush);
                    Assert.Equal(Colors.Transparent, Assert.IsType<SolidColorBrush>(card.Background).Color);
                }
            }
            finally
            {
                window.Close();
            }
        });
    }

    [Fact]
    public async Task TabletJoinPanel_has_scrollviewer_ink_foreground_and_hides_qr_when_stopped()
    {
        await WpfRunner.RunAsync(async () =>
        {
            await using var join = new TabletJoinViewModel(new EmptyPublicFeedSource());
            var view = new TabletJoinPanel { DataContext = join };
            var window = new Window
            {
                Content = view,
                Width = 420,
                Height = 360,
                Background = (Brush)view.FindResource("Paper"),
                ShowActivated = false
            };
            WpfRunner.ShowOffscreen(window);
            try
            {
                await WaitForRenderAsync();

                var scroll = FindByName<ScrollViewer>(view, "TabletJoinScroll");
                Assert.NotNull(scroll);
                Assert.Equal(ScrollBarVisibility.Auto, scroll!.VerticalScrollBarVisibility);

                var ink = (Brush)view.FindResource("Ink");
                Assert.Equal(ink, view.Foreground);
                var headline = Assert.IsType<TextBlock>(view.FindName("TabletJoinHeadline"));
                Assert.Equal(ink, headline.Foreground);

                var qr = Assert.IsType<Image>(view.FindName("TabletJoinQr"));
                var addr = Assert.IsType<ComboBox>(view.FindName("TabletJoinAddress"));
                var stoppedCard = FindByName<Border>(view, "TabletStoppedCard");
                Assert.NotNull(stoppedCard);

                Assert.False(qr.IsVisible, "未开启服务时应隐藏 280x280 二维码框。");
                Assert.False(addr.IsVisible, "未开启服务时应隐藏空地址 ComboBox。");
                Assert.True(stoppedCard!.IsVisible, "未开启服务时应显示简洁的状态引导卡片。");

                await join.StartAsync();
                await WaitForRenderAsync();

                Assert.True(qr.IsVisible, "开启服务后应显示二维码。");
                Assert.True(addr.IsVisible, "开启服务后应显示地址下拉框。");
                Assert.False(stoppedCard.IsVisible, "开启服务后应隐藏未开启引导卡片。");

                Assert.True(scroll.ScrollableHeight > 0, "在受限高度下应可滚动查看底部内容。");
                scroll.ScrollToEnd();
                await WaitForRenderAsync();

                var helpExpander = FindVisualChildren<Expander>(view).FirstOrDefault();
                Assert.NotNull(helpExpander);
                var expBounds = BoundsIn(view, helpExpander!);
                Assert.True(expBounds.Bottom <= view.ActualHeight + 1,
                    $"滚动到底后「连不上怎么办」不应被裁切：{expBounds.Bottom:0} > {view.ActualHeight:0}");
            }
            finally
            {
                window.Close();
            }
        });
    }

    [Fact]
    public async Task Render_host_after_screenshots()
    {
        Directory.CreateDirectory(AuditDir);

        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            using var shell = await TestShell.OpenAsync(root.Path);
            var store = new SettingsStore(
                Path.Combine(root.Path, "settings.json"),
                Path.Combine(root.Path, "secrets"));

            var window = new MainWindow { DataContext = shell.Shell, ShowActivated = false, Width = 1280, Height = 720 };
            window.ApplyUiSettings(store, store.Load() with { UiScale = 2.0 });
            WpfRunner.ShowOffscreen(window);
            try
            {
                await shell.WalkToChatAsync();
                await WaitForRenderAsync();
                Save(window, Path.Combine(AuditDir, "host-1280x720-200pct.png"));

                window.SetUiScale(1.0);
                await WaitForRenderAsync();
                Save(window, Path.Combine(AuditDir, "host-1280x720-100pct.png"));

                shell.Shell.ShowSetupCommand.Execute(null);
                shell.Shell.Setup.ModelId = "invalid-model-id";
                shell.Shell.Setup.SaveCommand.Execute(null);
                await WaitForRenderAsync();
                Save(window, Path.Combine(AuditDir, "setup-1280x720-error.png"));

                window.SetUiScale(2.0);
                await WaitForRenderAsync();
                Save(window, Path.Combine(AuditDir, "setup-1280x720-200pct.png"));
            }
            finally
            {
                window.Close();
            }

            await using var join = new TabletJoinViewModel(new EmptyPublicFeedSource());
            var tabletView = new TabletJoinPanel { DataContext = join };
            var tabletWindow = new Window
            {
                Content = tabletView,
                SizeToContent = SizeToContent.WidthAndHeight,
                Background = (Brush)tabletView.FindResource("Paper"),
                ShowActivated = false
            };
            WpfRunner.ShowOffscreen(tabletWindow);
            try
            {
                await WaitForRenderAsync();
                Save(tabletWindow, Path.Combine(AuditDir, "tablet-stopped.png"));

                await join.StartAsync();
                await WaitForRenderAsync();
                Save(tabletWindow, Path.Combine(AuditDir, "tablet-running.png"));
            }
            finally
            {
                tabletWindow.Close();
            }
        });
    }

    private static void Save(Window window, string path)
    {
        var dpi = VisualTreeHelper.GetDpi(window);
        var width = (int)Math.Ceiling(window.ActualWidth * dpi.DpiScaleX);
        var height = (int)Math.Ceiling(window.ActualHeight * dpi.DpiScaleY);
        var bitmap = new RenderTargetBitmap(
            Math.Max(1, width),
            Math.Max(1, height),
            dpi.PixelsPerInchX,
            dpi.PixelsPerInchY,
            PixelFormats.Pbgra32);
        bitmap.Render(window);

        var encoder = new PngBitmapEncoder();
        encoder.Frames.Add(BitmapFrame.Create(bitmap));
        using var stream = File.Create(path);
        encoder.Save(stream);
    }

    private static Rect BoundsIn(Visual root, FrameworkElement element)
    {
        var topLeft = element.TransformToAncestor(root).Transform(new Point(0, 0));
        var bottomRight = element.TransformToAncestor(root).Transform(new Point(element.ActualWidth, element.ActualHeight));
        return new Rect(topLeft, bottomRight);
    }

    private static T? FindByName<T>(DependencyObject root, string name) where T : FrameworkElement
    {
        if (root is T match && match.Name == name)
        {
            return match;
        }

        var count = VisualTreeHelper.GetChildrenCount(root);
        for (var i = 0; i < count; i++)
        {
            var found = FindByName<T>(VisualTreeHelper.GetChild(root, i), name);
            if (found is not null)
            {
                return found;
            }
        }

        return null;
    }

    private static T? FindVisualChild<T>(DependencyObject root) where T : DependencyObject
    {
        var count = VisualTreeHelper.GetChildrenCount(root);
        for (var i = 0; i < count; i++)
        {
            var child = VisualTreeHelper.GetChild(root, i);
            if (child is T typed)
            {
                return typed;
            }

            var nested = FindVisualChild<T>(child);
            if (nested is not null)
            {
                return nested;
            }
        }

        return null;
    }

    private static IEnumerable<T> FindVisualChildren<T>(DependencyObject root) where T : DependencyObject
    {
        var count = VisualTreeHelper.GetChildrenCount(root);
        for (var i = 0; i < count; i++)
        {
            var child = VisualTreeHelper.GetChild(root, i);
            if (child is T typed)
            {
                yield return typed;
            }

            foreach (var nested in FindVisualChildren<T>(child))
            {
                yield return nested;
            }
        }
    }

    private static T? FindVisualAncestor<T>(DependencyObject child) where T : DependencyObject
    {
        var current = VisualTreeHelper.GetParent(child);
        while (current is not null)
        {
            if (current is T typed)
            {
                return typed;
            }

            current = VisualTreeHelper.GetParent(current);
        }

        return null;
    }

    private static bool IsDescendantOf(DependencyObject child, DependencyObject ancestor)
    {
        var current = VisualTreeHelper.GetParent(child);
        while (current is not null)
        {
            if (ReferenceEquals(current, ancestor))
            {
                return true;
            }

            current = VisualTreeHelper.GetParent(current);
        }

        return false;
    }

    private static async Task WaitForRenderAsync()
    {
        await Task.Delay(150);
        await System.Windows.Threading.Dispatcher.CurrentDispatcher.InvokeAsync(
            () => { }, System.Windows.Threading.DispatcherPriority.ContextIdle);
        await Task.Delay(80);
    }

    private sealed class TestShell : IDisposable
    {
        private readonly SessionContext _context;

        private TestShell(SessionContext context, ShellViewModel shell)
        {
            _context = context;
            Shell = shell;
        }

        public ShellViewModel Shell { get; }

        public static async Task<TestShell> OpenAsync(string root)
        {
            var context = await SessionContext.OpenAsync(root, CancellationToken.None);
            await context.Settings.SaveAsync(
                ToolSettings.Default with { ModelId = "ui-test-model", AutoRead = false, UiScale = 1.0 },
                CancellationToken.None);

            var tts = new SilentTts();
            var gateway = new EchoGateway();
            var director = new HostDirector(gateway, tts);
            var setup = new SetupViewModel(context.Settings, gateway, tts, director);
            var dispatcher = new CommandDispatcher(context.Store);
            var host = new HostViewModel(
                director,
                () => context.Settings.Load(),
                new HostIntentRouter(),
                dispatcher,
                context.Store,
                tts);
            var library = new LibraryViewModel(Path.Combine(root, "packages"));
            var shell = new ShellViewModel(library, setup, host);
            await shell.InitializeAsync(CancellationToken.None);
            return new TestShell(context, shell);
        }

        public async Task WalkToChatAsync()
        {
            Shell.ShowHostCommand.Execute(null);
            await Shell.Host.LoadDemoAsync();
            await Shell.Host.Session.ExecuteAsync(GameCommandType.Start, null, null);
            await WaitUntilAsync(() => !Shell.Host.IsBusy);

            Shell.Host.InputText = "大家都拿到角色本了，接下来做什么？";
            await Shell.Host.SendAsync();
            await WaitUntilAsync(() => !Shell.Host.IsBusy);
        }

        public void Dispose()
        {
            Shell.Host.Dispose();
            _context.Dispose();
        }
    }

    private static async Task WaitUntilAsync(Func<bool> condition)
    {
        for (var i = 0; i < 120 && !condition(); i++)
        {
            await Task.Delay(20);
        }
    }

    private sealed class EchoGateway : IMagpieGateway
    {
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["ui-test-model"]);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            Task.FromResult("这是界面验收用的合成主持文字，不含任何真实剧情。");
    }

    private sealed class SilentTts : ITtsService
    {
        public bool IsSpeaking => false;

        public IReadOnlyList<TtsVoice> GetChineseVoices() =>
            [new TtsVoice { Name = "ui-test-voice", Culture = "zh-CN" }];

        public Task SpeakAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) =>
            Task.CompletedTask;

        public Task ReplayAsync(SpeechItem item, string? voiceId, CancellationToken cancellationToken) =>
            Task.CompletedTask;

        public void Stop()
        {
        }
    }

    private sealed class TempRoot : IDisposable
    {
        public TempRoot()
        {
            Path = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "localdm-host-setup-ui-" + Guid.NewGuid().ToString("N"));
            Directory.CreateDirectory(Path);
        }

        public string Path { get; }

        public void Dispose()
        {
            Microsoft.Data.Sqlite.SqliteConnection.ClearAllPools();
            try
            {
                if (Directory.Exists(Path))
                {
                    Directory.Delete(Path, recursive: true);
                }
            }
            catch (IOException)
            {
            }
        }
    }
}
