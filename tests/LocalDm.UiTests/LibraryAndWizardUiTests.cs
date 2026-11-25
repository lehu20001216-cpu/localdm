using System.Windows.Controls.Primitives;
using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using LocalDm.App;
using LocalDm.App.Demo;
using LocalDm.App.ViewModels;
using LocalDm.App.Views;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Import;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Import;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.UiTests;

/// <summary>
/// 剧本库与导入向导的布局、缩放自适应、卡片等高、折叠与中文状态映射验收测试。
/// </summary>
public sealed partial class LibraryAndWizardUiTests
{
    private const string AuditDir = @"d:\2\dev\dm\artifacts\ui-audit\library-after";

    [Fact]
    public async Task LibraryView_has_three_row_layout_and_fixed_bottom_actions_at_1280x720_200_percent()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            using var shell = await TestShell.OpenAsync(root.Path, packageCount: 4);

            var window = NewWindow(shell.Shell, 1280, 720, uiScale: 2.0);
            WpfRunner.ShowOffscreen(window);
            try
            {
                shell.Shell.ShowLibraryCommand.Execute(null);
                await WaitForRenderAsync();

                var content = (FrameworkElement)window.Content;
                var view = FindVisual<LibraryView>(content);
                Assert.NotNull(view);

                var rootGrid = Assert.IsType<Grid>(view!.Content);
                Assert.Equal(3, rootGrid.RowDefinitions.Count);
                Assert.True(rootGrid.RowDefinitions[0].Height.IsAuto, "顶栏行高应为 Auto");
                Assert.True(rootGrid.RowDefinitions[1].Height.IsStar, "中间滚动区行高应为 *");
                Assert.True(rootGrid.RowDefinitions[2].Height.IsAuto, "吸底操作栏行高应为 Auto");
                Assert.NotNull(FindVisual<ScrollViewer>(rootGrid));

                var openBtn = Assert.IsType<Button>(view.FindName("OpenButton"));
                Assert.Equal(Visibility.Visible, openBtn.Visibility);
                var openBounds = BoundsIn(content, openBtn);
                Assert.True(openBounds.Bottom <= content.ActualHeight + 1,
                    $"「翻开这本，开始这一局」被裁掉：底部 {openBounds.Bottom:0} > {content.ActualHeight:0}");
                Assert.True(openBounds.Right <= content.ActualWidth + 1,
                    $"「翻开这本，开始这一局」超出右边界：{openBounds.Right:0} > {content.ActualWidth:0}");


                SaveAudit(window, "library-1280x720-200pct.png");
            }
            finally
            {
                window.Close();
            }
        });
    }

    [Fact]
    public async Task LibraryView_cards_have_uniform_min_height_selected_badge_and_quiet_refine_button()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            using var shell = await TestShell.OpenAsync(root.Path, packageCount: 3, includeLongTitle: true);

            var window = NewWindow(shell.Shell, 1920, 1080, uiScale: 1.0);
            WpfRunner.ShowOffscreen(window);
            try
            {
                shell.Shell.ShowLibraryCommand.Execute(null);
                await WaitForRenderAsync();

                var content = (FrameworkElement)window.Content;
                var view = FindVisual<LibraryView>(content);
                Assert.NotNull(view);

                var list = Assert.IsType<ListBox>(view!.FindName("PackageList"));
                Assert.Equal(Visibility.Visible, list.Visibility);

                // 现采用左侧自适应三列网格，标准桌面应保留实际网格空间。
                var libraryGrid = Assert.IsType<Grid>(view.Content);
                Assert.True(libraryGrid.ActualWidth > 0);
                Assert.NotNull(FindVisual<UniformGrid>(list));

                var containers = new List<ListBoxItem>();
                for (var i = 0; i < list.Items.Count; i++)
                {
                    if (list.ItemContainerGenerator.ContainerFromIndex(i) is ListBoxItem item)
                    {
                        containers.Add(item);
                    }
                }
                Assert.True(containers.Count >= 2);

                // 一行一本：每行等高（长标题截断不撑高），且留得下标题加一行摘要
                foreach (var item in containers)
                {
                    Assert.True(item.ActualHeight >= 60, $"行高 {item.ActualHeight:0} 应 >= 60");
                    Assert.True(Math.Abs(item.ActualHeight - containers[0].ActualHeight) < 1.5,
                        $"行高不一致：{item.ActualHeight:0.0} vs {containers[0].ActualHeight:0.0}");
                }

                // 选中卡片描一圈强调色（ADR 0014 用描边代替「当前选中」徽章），未选中卡片不描
                var selectedItem = containers.First(c => c.IsSelected);
                var unselectedItem = containers.First(c => !c.IsSelected);
                var seal = ((SolidColorBrush)view.FindResource("Seal")).Color;
                var selectedRing = FindVisual<Border>(selectedItem, b => b.Name == "Ring");
                Assert.NotNull(selectedRing);
                Assert.Equal(seal, Assert.IsType<SolidColorBrush>(selectedRing!.BorderBrush).Color);

                var unselectedRing = FindVisual<Border>(unselectedItem, b => b.Name == "Ring");
                Assert.NotNull(unselectedRing);
                Assert.Equal(Colors.Transparent, Assert.IsType<SolidColorBrush>(unselectedRing!.BorderBrush).Color);

                // 「重新整理流程」升级为轻量次级按钮（有边框）
                var refineBtn = FindVisual<Button>(selectedItem, b => b.Name == "RefineFlow");
                Assert.NotNull(refineBtn);
                Assert.NotEqual(0, refineBtn!.BorderThickness.Left);
                Assert.Equal("整理流程", System.Windows.Automation.AutomationProperties.GetName(refineBtn));

                SaveAudit(window, "library-1920x1080.png");
            }
            finally
            {
                window.Close();
            }
        });
    }

    [Fact]
    public async Task LibraryView_empty_state_collapses_package_list_and_hides_duplicate_status()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            using var shell = await TestShell.OpenAsync(root.Path, packageCount: 0);

            var window = NewWindow(shell.Shell, 1280, 720, uiScale: 1.0);
            WpfRunner.ShowOffscreen(window);
            try
            {
                shell.Shell.ShowLibraryCommand.Execute(null);
                await WaitForRenderAsync();

                var content = (FrameworkElement)window.Content;
                var view = FindVisual<LibraryView>(content);
                Assert.NotNull(view);

                var list = Assert.IsType<ListBox>(view!.FindName("PackageList"));
                Assert.Equal(Visibility.Collapsed, list.Visibility);

                var emptyCard = Assert.IsType<Border>(view.FindName("EmptyGuideCard"));
                Assert.Equal(Visibility.Visible, emptyCard.Visibility);
                var emptyImportBtn = FindVisual<Button>(emptyCard, b => Equals(b.Content, "导入剧本"));
                Assert.NotNull(emptyImportBtn);
                Assert.True(emptyImportBtn!.IsVisible);

                var statusLabel = Assert.IsType<TextBlock>(view.FindName("LibraryStatusLabel"));
                Assert.NotEqual(Visibility.Visible, statusLabel.Visibility);

                SaveAudit(window, "library-empty-1280x720.png");
            }
            finally
            {
                window.Close();
            }
        });
    }

    [Fact]
    public async Task ImportWizardView_three_row_layout_step_buttons_collapsing_and_chinese_readiness()
    {
        await WpfRunner.RunAsync(async () =>
        {
            using var root = new TempRoot();
            var wizard = NewWizard(root.Path);
            var view = new ImportWizardView { DataContext = wizard };
            var shellRoot = new TestWizardHostWindow(view, 1280, 720, uiScale: 2.0);
            WpfRunner.ShowOffscreen(shellRoot);
            try
            {
                // ① 选文件夹
                var story = NewStory(root.Path);
                wizard.SetFolder(story);
                await WaitForRenderAsync();

                var rootGrid = Assert.IsType<Grid>(view.Content);
                Assert.Equal(3, rootGrid.RowDefinitions.Count);
                Assert.True(rootGrid.RowDefinitions[0].Height.IsAuto);
                Assert.True(rootGrid.RowDefinitions[1].Height.IsStar);
                Assert.True(rootGrid.RowDefinitions[2].Height.IsAuto);

                var backBtn = Assert.IsType<Button>(view.FindName("BackButton"));
                var nextBtn = Assert.IsType<Button>(view.FindName("NextButton"));
                var closeBtn = Assert.IsType<Button>(view.FindName("CloseWizardButton"));
                var statusLabel = Assert.IsType<TextBlock>(view.FindName("StatusLabel"));
                var folderBox = Assert.IsType<TextBox>(view.FindName("FolderBox"));

                Assert.Equal(Visibility.Collapsed, backBtn.Visibility);
                Assert.Equal(Visibility.Visible, nextBtn.Visibility);
                Assert.Equal(Visibility.Visible, closeBtn.Visibility);
                Assert.Equal(story, folderBox.ToolTip);

                var hostContent = (FrameworkElement)shellRoot.Content;
                foreach (var el in new FrameworkElement[] { nextBtn, closeBtn, statusLabel })
                {
                    var b = BoundsIn(hostContent, el);
                    Assert.True(b.Bottom <= hostContent.ActualHeight + 1,
                        $"{el.Name} 被裁掉：底部 {b.Bottom:0} > {hostContent.ActualHeight:0}");
                }

                SaveAudit(shellRoot, "wizard-step1-1280x720-200pct.png");

                // 恢复 100% 缩放检查第 ②、③、④、⑤ 步
                shellRoot.SetScale(1.0);
                await wizard.ScanAsync();
                await WaitForRenderAsync();
                Assert.True(wizard.IsGroupsStep);
                Assert.Equal(Visibility.Visible, backBtn.Visibility);
                Assert.Equal(Visibility.Visible, nextBtn.Visibility);
                SaveAudit(shellRoot, "wizard-step2-1280x720.png");

                // ③ 识别中（直接检查空提示折叠）
                await wizard.ExtractAndDraftAsync();
                await WaitForRenderAsync();
                Assert.True(wizard.IsFlowStep);
                Assert.Equal(Visibility.Visible, backBtn.Visibility);
                Assert.Equal(Visibility.Visible, nextBtn.Visibility);

                var layeringNotice = Assert.IsType<TextBlock>(view.FindName("LayeringNoticeLabel"));
                var extractionIssue = Assert.IsType<TextBlock>(view.FindName("ExtractionIssueLabel"));
                if (string.IsNullOrWhiteSpace(wizard.LayeringNotice))
                {
                    Assert.Equal(Visibility.Collapsed, layeringNotice.Visibility);
                }
                if (string.IsNullOrWhiteSpace(wizard.ExtractionIssueText))
                {
                    Assert.Equal(Visibility.Collapsed, extractionIssue.Visibility);
                }

                var flowList = Assert.IsType<ListBox>(view.FindName("FlowStepList"));
                Assert.Same(wizard.FlowSteps, flowList.ItemsSource);
                Assert.Equal(SelectionMode.Single, flowList.SelectionMode);
                Assert.NotNull(FindVisual<TextBlock>(flowList, t => t.Text == "环节名称"));
                Assert.NotNull(FindVisual<TextBlock>(flowList, t => t.Text == "进入条件（每行一条）"));
                // 新的可选择环节卡必须保留真实条目绑定，并显示所选卡片的主题描边。
                Assert.NotEmpty(flowList.Items);
                flowList.SelectedIndex = 0;
                await WaitForRenderAsync();
                var selectedFlowItem = Assert.IsType<ListBoxItem>(flowList.ItemContainerGenerator.ContainerFromIndex(0));
                Assert.True(selectedFlowItem.IsSelected);
                var selectedFlowBorder = FindVisual<Border>(selectedFlowItem, b => b.Padding == new Thickness(12, 10, 12, 10));
                Assert.NotNull(selectedFlowBorder);
                Assert.Equal(
                    Assert.IsType<SolidColorBrush>(view.FindResource("Seal")).Color,
                    Assert.IsType<SolidColorBrush>(selectedFlowBorder!.BorderBrush).Color);
                SaveAudit(shellRoot, "wizard-step4-1280x720.png");

                // ⑤ 完成：技术码映射中文 & 隐藏上一步/下一步
                await wizard.BuildAsync();
                await WaitForRenderAsync();
                Assert.True(wizard.IsDoneStep);
                Assert.Equal(Visibility.Collapsed, backBtn.Visibility);
                Assert.Equal(Visibility.Collapsed, nextBtn.Visibility);

                // 模拟含 FLOW_STEP_NEEDS_REVIEW 的 ReadinessText
                var prop = typeof(ImportWizardViewModel).GetProperty(nameof(ImportWizardViewModel.ReadinessText))!;
                prop.SetValue(wizard, "这本还不能开局，需要复核：FLOW_STEP_NEEDS_REVIEW");
                await WaitForRenderAsync();

                var readinessLabel = Assert.IsType<TextBlock>(view.FindName("ReadinessLabel"));
                Assert.DoesNotContain("FLOW_STEP_NEEDS_REVIEW", readinessLabel.Text, StringComparison.Ordinal);
                Assert.Contains("复核", readinessLabel.Text, StringComparison.Ordinal);
                SaveAudit(shellRoot, "wizard-step5-done-1280x720.png");
            }
            finally
            {
                shellRoot.Close();
            }
        });
    }

    private static MainWindow NewWindow(ShellViewModel shell, double width, double height, double uiScale)
    {
        var window = new MainWindow
        {
            DataContext = shell,
            ShowActivated = false,
            Width = width,
            Height = height,
        };
        window.SetUiScale(uiScale);
        return window;
    }

    private sealed class TestWizardHostWindow : Window
    {
        private readonly Grid _scaleRoot;

        public TestWizardHostWindow(ImportWizardView view, double width, double height, double uiScale)
        {
            Width = width;
            Height = height;
            ShowActivated = false;
            var paper = (Brush)view.FindResource("Paper");
            Background = paper;
            _scaleRoot = new Grid
            {
                Background = paper,
                LayoutTransform = new ScaleTransform(uiScale, uiScale),
            };
            _scaleRoot.Children.Add(view);
            Content = _scaleRoot;
        }

        public void SetScale(double uiScale)
        {
            _scaleRoot.LayoutTransform = new ScaleTransform(uiScale, uiScale);
        }
    }

    private static void SaveAudit(Window window, string fileName)
    {
        var target = Path.Combine(AuditDir, fileName);
        Directory.CreateDirectory(Path.GetDirectoryName(target)!);
        var root = (FrameworkElement)window.Content;
        var scaleX = root.LayoutTransform is ScaleTransform st ? st.ScaleX : 1.0;
        var scaleY = root.LayoutTransform is ScaleTransform stY ? stY.ScaleY : 1.0;
        var width = Math.Max(1, (int)Math.Ceiling(root.ActualWidth * scaleX));
        var height = Math.Max(1, (int)Math.Ceiling(root.ActualHeight * scaleY));

        var dv = new DrawingVisual();
        using (var dc = dv.RenderOpen())
        {
            dc.DrawRectangle(new VisualBrush(root), null, new Rect(0, 0, width, height));
        }

        var rtb = new RenderTargetBitmap(width, height, 96, 96, PixelFormats.Pbgra32);
        rtb.Render(dv);
        var encoder = new PngBitmapEncoder();
        encoder.Frames.Add(BitmapFrame.Create(rtb));
        using var fs = File.Create(target);
        encoder.Save(fs);
    }

    private static async Task WaitForRenderAsync()
    {
        await Task.Delay(120);
        await System.Windows.Threading.Dispatcher.CurrentDispatcher.InvokeAsync(
            () => { }, System.Windows.Threading.DispatcherPriority.ContextIdle);
    }

    private static Rect BoundsIn(Visual root, FrameworkElement element)
    {
        var topLeft = element.TransformToAncestor(root).Transform(new Point(0, 0));
        return new Rect(topLeft, new Size(element.ActualWidth, element.ActualHeight));
    }

    private static T? FindVisual<T>(DependencyObject root, Func<T, bool>? predicate = null) where T : DependencyObject
    {
        if (root is T match && (predicate is null || predicate(match)))
        {
            return match;
        }

        var count = VisualTreeHelper.GetChildrenCount(root);
        for (var i = 0; i < count; i++)
        {
            var found = FindVisual(VisualTreeHelper.GetChild(root, i), predicate);
            if (found is not null)
            {
                return found;
            }
        }

        return null;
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

        public static async Task<TestShell> OpenAsync(string root, int packageCount, bool includeLongTitle = false)
        {
            var context = await SessionContext.OpenAsync(root, CancellationToken.None);
            await context.Settings.SaveAsync(
                ToolSettings.Default with { ModelId = "ui-test-model", AutoRead = false, UiScale = 1.0 },
                CancellationToken.None);

            var packagesDir = Path.Combine(root, "packages");
            Directory.CreateDirectory(packagesDir);
            for (var i = 0; i < packageCount; i++)
            {
                var basePkg = DemoPackage.Create();
                var title = includeLongTitle && i == 0
                    ? "这是一个非常非常长长长长长长长长长长长长长长长长长长的剧本标题用来测试两行截断与悬停提示"
                    : $"测试剧本 {i + 1}";
                var pkg = basePkg with
                {
                    PackageId = $"pkg-{i + 1}",
                    Title = title,
                };
                File.WriteAllText(
                    Path.Combine(packagesDir, $"{pkg.PackageId}.json"),
                    JsonSerializer.Serialize(pkg));
            }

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
            var library = new LibraryViewModel(packagesDir);
            var shell = new ShellViewModel(library, setup, host);
            await shell.InitializeAsync(CancellationToken.None);
            return new TestShell(context, shell);
        }

        public void Dispose()
        {
            Shell.Host.Dispose();
            _context.Dispose();
        }
    }

    private static ImportWizardViewModel NewWizard(string root)
    {
        var dataRoot = Path.Combine(root, "data");
        Directory.CreateDirectory(dataRoot);
        var packagesDir = Path.Combine(dataRoot, "packages");
        Directory.CreateDirectory(packagesDir);

        return new ImportWizardViewModel(
            dataRoot,
            packagesDir,
            () => new ScriptImportService(new ScriptImportOptions
            {
                DataRoot = dataRoot,
                Extractor = new FakeExtractor(),
            }),
            new FlowDrafter(new FakeGateway()),
            () => "ui-test-model");
    }

    private static string NewStory(string root)
    {
        var story = Path.Combine(root, "剧本-" + Guid.NewGuid().ToString("N")[..6]);
        var onePixelPng = Convert.FromBase64String(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=");
        foreach (var (relative, index) in new[]
                 {
                     ("组织/1.jpg", 1), ("组织/2.jpg", 2), ("角色本/张三/1.jpg", 3), ("线索卡牌/书房/1.jpg", 4),
                 })
        {
            var path = Path.Combine(story, relative);
            Directory.CreateDirectory(Path.GetDirectoryName(path)!);
            File.WriteAllBytes(path, [.. onePixelPng, .. BitConverter.GetBytes(index)]);
        }

        return story;
    }

    private sealed class FakeExtractor : IPageExtractor
    {
        public Task<ToolIdentity> GetIdentityAsync(CancellationToken cancellationToken) =>
            Task.FromResult(new ToolIdentity { Tool = "fake-mineru", Version = "1.0", AppOwnedHome = "fake-home" });

        public Task<ImportFileResult> ExtractAsync(
            string fileId,
            string absolutePath,
            DataConsent consent,
            CancellationToken cancellationToken)
        {
            var source = SourceIndex.BuildSourceFile(
                fileId,
                absolutePath,
                DocumentKind.Image,
                pdfPageCount: null,
                SourceOrder.ManifestOrder,
                "fake-mineru 1.0");
            var text = $"测试文本内容：{fileId}。";
            var span = new SourceSpan
            {
                SpanId = fileId + "-b0",
                FileId = fileId,
                PageNumber = 1,
                BlockNumber = 0,
                ToolLocator = $"doc:{fileId}/tier:flash/page:1/block:0",
                TextHash = SourceIndex.ComputeTextHash(text),
                OriginalText = text,
            };
            return Task.FromResult(new ImportFileResult(
                fileId,
                ImportFileState.Complete,
                ToolComplete: true,
                source,
                [span],
                [],
                ErrorCode: null,
                PublicReason: null));
        }
    }

    private sealed class FakeGateway : IMagpieGateway
    {
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["ui-test-model"]);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            Task.FromResult(
                """
                {
                  "layering": { "truthPages": [2], "ignoredPages": [] },
                  "steps": [
                    { "stepId": "read", "title": "第一幕：阅本", "kind": "Read",
                      "hint": "拿到角色本，读到写着先不要翻页的地方为止。",
                      "conditions": ["全员读完"], "sourceRef": "组织者手册第 1 页", "offersOpeningSpeech": true },
                    { "stepId": "reveal", "title": "第二幕：揭秘", "kind": "Reveal",
                      "hint": "公开真相。", "conditions": [], "sourceRef": "组织者手册第 2 页" }
                  ]
                }
                """);
    }

    private sealed class EchoGateway : IMagpieGateway
    {
        public Task<IReadOnlyList<string>> ListModelsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<string>>(["ui-test-model"]);

        public Task<string> CompleteAsync(MagpieCompletionRequest request, CancellationToken cancellationToken) =>
            Task.FromResult("测试回复。");
    }

    private sealed class SilentTts : ITtsService
    {
        public bool IsSpeaking => false;

        public IReadOnlyList<TtsVoice> GetChineseVoices() =>
            [new TtsVoice { Name = "测试音色", Culture = "zh-CN" }];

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
            Path = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "localdm-ui-" + Guid.NewGuid().ToString("N")[..8]);
            Directory.CreateDirectory(Path);
        }

        public string Path { get; }

        public void Dispose()
        {
            try
            {
                if (Directory.Exists(Path))
                {
                    Directory.Delete(Path, recursive: true);
                }
            }
            catch
            {
                // 临时目录清理失败不影响测试结果
            }
        }
    }
}
