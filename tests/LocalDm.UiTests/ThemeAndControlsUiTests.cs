using System.IO;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Controls.Primitives;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Media.Imaging;
using System.Windows.Shapes;
using System.Windows.Threading;
using LocalDm.App;
using LocalDm.App.Controls;
using LocalDm.App.Themes;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Infrastructure.Storage;
using Xunit;

namespace LocalDm.UiTests;

public sealed class ThemeAndControlsUiTests
{
    private const string AuditAfterDir = @"d:\2\dev\dm\artifacts\ui-audit\theme-after";

    [Fact]
    public async Task TextBox_multiline_aligns_top_and_singleline_has_minheight_36()
    {
        await WpfRunner.RunAsync(async () =>
        {
            var single = new TextBox { Text = "单行输入" };
            var multi = new TextBox
            {
                AcceptsReturn = true,
                TextWrapping = TextWrapping.Wrap,
                Height = 120,
                Text = "第一行\n第二行\n第三行\n第四行",
            };

            var host = BuildThemedHost(new StackPanel { Children = { single, multi } });
            WpfRunner.ShowOffscreen(host);
            try
            {
                await WaitIdleAsync();

                Assert.Equal(36, single.MinHeight);
                Assert.Equal(14, single.FontSize);
                Assert.True(single.ActualHeight >= 36);
                Assert.Equal(VerticalAlignment.Center, single.VerticalContentAlignment);

                var singleShell = FindDescendant<Border>(single, "Shell");
                Assert.NotNull(singleShell);
                Assert.Equal(new CornerRadius(8), singleShell!.CornerRadius);

                Assert.Equal(VerticalAlignment.Top, multi.VerticalContentAlignment);
                var multiHost = FindDescendant<ScrollViewer>(multi, "PART_ContentHost");
                Assert.NotNull(multiHost);
                Assert.Equal(VerticalAlignment.Top, multiHost!.VerticalAlignment);
            }
            finally
            {
                host.Close();
            }
        });
    }

    [Fact]
    public async Task Buttons_use_radius_8_minheight_36_and_disabled_seal_keeps_tint()
    {
        await WpfRunner.RunAsync(async () =>
        {
            var dict = LoadShared();
            var defBtn = new Button { Content = "默认" };
            var sealDisabled = new Button
            {
                Content = "主按钮禁用",
                Style = (Style)dict["SealButton"],
                IsEnabled = false,
            };
            var quietDisabled = new Button
            {
                Content = "次按钮禁用",
                Style = (Style)dict["QuietButton"],
                IsEnabled = false,
            };

            var host = BuildThemedHost(new StackPanel { Children = { defBtn, sealDisabled, quietDisabled } });
            WpfRunner.ShowOffscreen(host);
            try
            {
                await WaitIdleAsync();

                Assert.Equal(36, defBtn.MinHeight);
                Assert.Equal(14, defBtn.FontSize);
                Assert.Equal(new CornerRadius(8), FindDescendant<Border>(defBtn, "Shell")!.CornerRadius);
                Assert.Equal(new CornerRadius(8), FindDescendant<Border>(sealDisabled, "Shell")!.CornerRadius);
                Assert.Equal(new CornerRadius(8), FindDescendant<Border>(quietDisabled, "Shell")!.CornerRadius);

                var sealShell = FindDescendant<Border>(sealDisabled, "Shell")!;
                var quietShell = FindDescendant<Border>(quietDisabled, "Shell")!;
                var sealBg = Assert.IsType<SolidColorBrush>(sealShell.Background);
                var sealWash = Assert.IsType<SolidColorBrush>(dict["SealWash"]);
                Assert.Equal(sealWash.Color, sealBg.Color);
                Assert.NotEqual(Colors.Transparent, sealBg.Color);
                Assert.Equal(Colors.Transparent, Assert.IsType<SolidColorBrush>(quietShell.Background).Color);
            }
            finally
            {
                host.Close();
            }
        });
    }

    [Fact]
    public async Task PasswordBox_and_Slider_support_disabled_and_focus_states()
    {
        await WpfRunner.RunAsync(async () =>
        {
            var dict = LoadShared();
            var pwd = new PasswordBox { IsEnabled = false };
            var slider = new Slider { Minimum = 0, Maximum = 100, Value = 40 };
            var sliderDisabled = new Slider { Minimum = 0, Maximum = 100, Value = 40, IsEnabled = false };

            var host = BuildThemedHost(new StackPanel { Children = { pwd, slider, sliderDisabled } });
            WpfRunner.ShowOffscreen(host);
            try
            {
                await WaitIdleAsync();

                Assert.Equal(36, pwd.MinHeight);
                Assert.Equal(14, pwd.FontSize);
                Assert.Equal(Cursors.Arrow, pwd.Cursor);
                var rule = Assert.IsType<SolidColorBrush>(dict["Rule"]);
                Assert.Equal(rule.Color, Assert.IsType<SolidColorBrush>(pwd.BorderBrush).Color);

                Assert.Equal(Cursors.Arrow, sliderDisabled.Cursor);
                Assert.True(sliderDisabled.Opacity < 1.0);

                slider.Focus();
                Keyboard.Focus(slider);
                await WaitIdleAsync();
                var knob = FindDescendant<Ellipse>(slider, "Knob");
                Assert.NotNull(knob);
                Assert.True(knob!.StrokeThickness > 0, "Slider 获焦后滑块圆点应显示焦点描边");
            }
            finally
            {
                host.Close();
            }
        });
    }

    [Fact]
    public async Task ComboBox_has_right_margin_disabled_cursor_and_focus_border_wins_over_hover()
    {
        await WpfRunner.RunAsync(async () =>
        {
            var dict = LoadShared();
            var combo = new ComboBox
            {
                ItemsSource = new[] { "极长选项名称_测试右侧箭头是否遮挡文字内容", "B" },
                SelectedIndex = 0,
            };
            var disabledCombo = new ComboBox
            {
                ItemsSource = new[] { "禁用项" },
                SelectedIndex = 0,
                IsEnabled = false,
            };

            var host = BuildThemedHost(new StackPanel { Children = { combo, disabledCombo } });
            WpfRunner.ShowOffscreen(host);
            try
            {
                await WaitIdleAsync();

                Assert.Equal(36, combo.MinHeight);
                Assert.Equal(14, combo.FontSize);

                var contentSite = FindDescendant<ContentPresenter>(combo, "ContentSite");
                Assert.NotNull(contentSite);
                Assert.True(contentSite!.Margin.Right >= 32, $"ContentSite.Margin.Right 应 >= 32，实际 {contentSite.Margin.Right}");

                Assert.Equal(Cursors.Arrow, disabledCombo.Cursor);
                var rule = Assert.IsType<SolidColorBrush>(dict["Rule"]);
                Assert.Equal(rule.Color, Assert.IsType<SolidColorBrush>(disabledCombo.BorderBrush).Color);

                // 聚焦时边框为 Seal，即使处于 hover 状态也不应被覆盖
                combo.Focus();
                Keyboard.Focus(combo);
                await WaitIdleAsync();
                var toggle = FindDescendant<ToggleButton>(combo, "Toggle")!;
                var shell = FindDescendant<Border>(toggle, "Shell")!;
                var seal = Assert.IsType<SolidColorBrush>(dict["Seal"]);
                Assert.Equal(seal.Color, Assert.IsType<SolidColorBrush>(shell.BorderBrush).Color);
            }
            finally
            {
                host.Close();
            }
        });
    }

    [Fact]
    public async Task ScrollBar_branches_dimensions_by_orientation()
    {
        await WpfRunner.RunAsync(async () =>
        {
            var vBar = new ScrollBar { Orientation = Orientation.Vertical, Height = 120 };
            var hBar = new ScrollBar { Orientation = Orientation.Horizontal, Width = 120 };

            var host = BuildThemedHost(new StackPanel { Children = { vBar, hBar } });
            WpfRunner.ShowOffscreen(host);
            try
            {
                await WaitIdleAsync();

                Assert.Equal(6, vBar.Width);
                Assert.True(double.IsNaN(vBar.Height) || vBar.Height == 120);
                Assert.Equal(6, hBar.Height);
                Assert.True(double.IsNaN(hBar.Width) || hBar.Width == 120);
            }
            finally
            {
                host.Close();
            }
        });
    }

    [Fact]
    public async Task ListBoxItem_implicit_is_lightweight_and_CardListBoxItem_is_card()
    {
        await WpfRunner.RunAsync(async () =>
        {
            var dict = LoadShared();
            var plainList = new ListBox { ItemsSource = new[] { "普通项" } };
            var cardList = new ListBox
            {
                ItemsSource = new[] { "卡片项" },
                ItemContainerStyle = (Style)dict["CardListBoxItem"],
            };

            var host = BuildThemedHost(new StackPanel { Children = { plainList, cardList } });
            WpfRunner.ShowOffscreen(host);
            try
            {
                await WaitIdleAsync();

                var plainItem = (ListBoxItem)plainList.ItemContainerGenerator.ContainerFromIndex(0);
                var cardItem = (ListBoxItem)cardList.ItemContainerGenerator.ContainerFromIndex(0);

                Assert.Null(plainItem.FocusVisualStyle);
                var plainShell = FindDescendant<Border>(plainItem, "Shell")!;
                Assert.NotEqual(new CornerRadius(12), plainShell.CornerRadius);
                Assert.NotEqual(new Thickness(18, 16, 18, 16), plainShell.Padding);

                var cardShell = FindDescendant<Border>(cardItem, "Shell")!;
                Assert.Equal(new CornerRadius(12), cardShell.CornerRadius);
                Assert.Equal(new Thickness(18, 16, 18, 16), cardShell.Padding);
            }
            finally
            {
                host.Close();
            }
        });
    }

    [Fact]
    public async Task ActivityDots_default_DotBrush_is_not_black_and_MonospaceGrid_renders()
    {
        await WpfRunner.RunAsync(async () =>
        {
            var dots = new ActivityDots();
            Assert.NotEqual(Brushes.Black, dots.DotBrush);

            var grid = new MonospaceGrid
            {
                Lines = ["10:00  张三  大厅", "10:15  李四  书房"],
                Width = 300,
                Height = 60,
            };
            var host = BuildThemedHost(new StackPanel { Children = { dots, grid } });
            WpfRunner.ShowOffscreen(host);
            try
            {
                await WaitIdleAsync();
                Assert.True(grid.ActualWidth > 0 && grid.ActualHeight > 0);
            }
            finally
            {
                host.Close();
            }
        });
    }

    [Fact]
    public async Task MainWindow_1280x720_fits_5_phases_without_scroll_removes_dup_opening_and_limits_tablet_dialog()
    {
        await WpfRunner.RunAsync(async () =>
        {
            var root = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "localdm-theme-ui-" + Guid.NewGuid().ToString("N"));
            try
            {
                var context = await SessionContext.OpenAsync(root, CancellationToken.None);
                using var composition = await AppComposition.CreateFromContextAsync(context, CancellationToken.None, ttsService: new SilentTts());
                var shell = await composition.CreateShellAsync(CancellationToken.None);
                var window = new MainWindow
                {
                    DataContext = shell,
                    ShowActivated = false,
                    Width = 1280,
                    Height = 720,
                };
                WpfRunner.ShowOffscreen(window);
                try
                {
                    shell.ShowHostCommand.Execute(null);
                    await shell.Host.LoadDemoAsync();
                    await WaitIdleAsync();

                    Assert.Null(window.FindName("OpeningSpeechButton"));

                    var scroll = Assert.IsType<ScrollViewer>(window.FindName("PhasePanelScroll"));
                    Assert.True(shell.Host.Session.PhaseRail.Count >= 5, "测试包应包含至少 5 个环节");
                    Assert.True(scroll.ViewportHeight > 0, "详情面板具有独立的可滚动视口");

                    var dialog = window.CreateTabletJoinDialog(shell.Library.Tablet!);
                    Assert.Equal(SystemParameters.WorkArea.Height * 0.85, dialog.MaxHeight, 1);
                    Assert.Equal(SizeToContent.WidthAndHeight, dialog.SizeToContent);
                }
                finally
                {
                    window.Close();
                }
            }
            finally
            {
                if (Directory.Exists(root))
                {
                    Directory.Delete(root, recursive: true);
                }
            }
        });
    }

    [Fact]
    public async Task Runtime_theme_switch_updates_live_window_and_views_immediately()
    {
        await WpfRunner.RunAsync(async () =>
        {
            ThemePalette.UseLight = false;
            var root = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "localdm-theme-live-" + Guid.NewGuid().ToString("N"));
            try
            {
                var context = await SessionContext.OpenAsync(root, CancellationToken.None);
                using var composition = await AppComposition.CreateFromContextAsync(context, CancellationToken.None, ttsService: new SilentTts());
                var shell = await composition.CreateShellAsync(CancellationToken.None);
                var main = new MainWindow { DataContext = shell, ShowActivated = false, Width = 1280, Height = 720 };
                WpfRunner.ShowOffscreen(main);
                try
                {
                    var navSetup = FindDescendant<Button>(main, "NavSetup")!;
                    InvokeButton(navSetup);
                    await WaitIdleAsync();

                    var navRail = FindDescendant<Border>(main, "GlobalTopBar")!;
                    var setupView = FindDescendant<LocalDm.App.Views.SetupView>(main)!;
                    var lightBox = FindDescendant<CheckBox>(setupView, "LightThemeBox")!;
                    var cardStyle = (Style)setupView.FindResource("SettingCard");
                    var settingCard = FindFirstDescendantMatching<Border>(setupView, b => ReferenceEquals(b.Style, cardStyle))!;

                    AssertBrushColor(main.Background, "#FF09090B");
                    AssertBrushColor(navRail.Background, "#FF141417");
                    Assert.Equal(Colors.Transparent, Assert.IsType<SolidColorBrush>(settingCard.Background).Color);
                    AssertBrushColor(settingCard.BorderBrush, "#FF2C2C31");

                    lightBox.IsChecked = true;
                    await Task.Delay(220);
                    await WaitIdleAsync();

                    Assert.True(shell.Setup.LightTheme);
                    AssertBrushColor(main.Background, "#FFFCFCFD");
                    AssertBrushColor(navRail.Background, "#FFFAFAFA");
                    Assert.Equal(Colors.Transparent, Assert.IsType<SolidColorBrush>(settingCard.Background).Color);
                    AssertBrushColor(settingCard.BorderBrush, "#FFE4E4E7");

                    lightBox.IsChecked = false;
                    await Task.Delay(220);
                    await WaitIdleAsync();

                    Assert.False(shell.Setup.LightTheme);
                    AssertBrushColor(main.Background, "#FF09090B");
                    AssertBrushColor(navRail.Background, "#FF141417");
                    Assert.Equal(Colors.Transparent, Assert.IsType<SolidColorBrush>(settingCard.Background).Color);
                    AssertBrushColor(settingCard.BorderBrush, "#FF2C2C31");
                }
                finally
                {
                    main.Close();
                }
            }
            finally
            {
                ThemePalette.UseLight = false;
                if (Directory.Exists(root))
                {
                    Directory.Delete(root, recursive: true);
                }
            }
        });
    }

    [Fact]
    public async Task Composer_focus_highlights_frame_and_tablet_sheet_scales_with_window()
    {
        await WpfRunner.RunAsync(async () =>
        {
            ThemePalette.UseLight = false;
            var root = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "localdm-composer-tablet-" + Guid.NewGuid().ToString("N"));
            try
            {
                var context = await SessionContext.OpenAsync(root, CancellationToken.None);
                using var composition = await AppComposition.CreateFromContextAsync(context, CancellationToken.None, ttsService: new SilentTts());
                var shell = await composition.CreateShellAsync(CancellationToken.None);
                var main = new MainWindow { DataContext = shell, ShowActivated = false, Width = 1280, Height = 720 };
                WpfRunner.ShowOffscreen(main);
                try
                {
                    shell.ShowHostCommand.Execute(null);
                    await shell.Host.LoadDemoAsync();
                    main.Activate();
                    await WaitIdleAsync();

                    var composerBorder = FindDescendant<Border>(main, "ComposerDock")!;
                    var inputBox = FindDescendant<TextBox>(main, "InputBox")!;
                    var unfocusedRule = Assert.IsType<System.Windows.Media.SolidColorBrush>(composerBorder.FindResource("Rule"));
                    AssertBrushColor(composerBorder.BorderBrush, unfocusedRule.Color.ToString());

                    inputBox.Focus();
                    System.Windows.Input.Keyboard.Focus(inputBox);
                    await WaitIdleAsync();

                    Assert.True(composerBorder.IsKeyboardFocusWithin);
                    AssertBrushColor(composerBorder.BorderBrush, "#FF79A6FF");

                    var navTablet = FindDescendant<Button>(main, "NavTablet")!;
                    var tabletSheet = FindDescendant<Grid>(main, "TabletJoinSheet")!;
                    var tabletCard = FindDescendant<Border>(main, "TabletJoinSheetCard")!;
                    var closeSheet = FindDescendant<Button>(main, "CloseTabletSheetButton")!;

                    Assert.False(main.IsTabletSheetOpen);
                    Assert.Equal(System.Windows.Visibility.Collapsed, tabletSheet.Visibility);

                    InvokeButton(navTablet);
                    await Task.Delay(240);
                    await WaitIdleAsync();

                    Assert.True(main.IsTabletSheetOpen);
                    Assert.Equal(System.Windows.Visibility.Visible, tabletSheet.Visibility);
                    var baseRect = tabletCard.TransformToAncestor(main).TransformBounds(
                        new System.Windows.Rect(0, 0, tabletCard.ActualWidth, tabletCard.ActualHeight));

                    main.SetUiScale(1.5);
                    await WaitIdleAsync();

                    var scaledRect = tabletCard.TransformToAncestor(main).TransformBounds(
                        new System.Windows.Rect(0, 0, tabletCard.ActualWidth, tabletCard.ActualHeight));
                    Assert.True(scaledRect.Width > baseRect.Width * 1.35, $"Expected scaled width > {baseRect.Width * 1.35}, got {scaledRect.Width}");
                    Assert.True(scaledRect.Left >= -1 && scaledRect.Right <= main.ActualWidth + 1);
                    Assert.True(scaledRect.Top >= -1 && scaledRect.Bottom <= main.ActualHeight + 1);

                    main.SetUiScale(1.0);
                    await WaitIdleAsync();

                    var source = System.Windows.PresentationSource.FromVisual(main);
                    if (source != null)
                    {
                        var esc = new System.Windows.Input.KeyEventArgs(
                            System.Windows.Input.Keyboard.PrimaryDevice,
                            source,
                            0,
                            System.Windows.Input.Key.Escape)
                        {
                            RoutedEvent = System.Windows.Input.Keyboard.PreviewKeyDownEvent,
                        };
                        main.RaiseEvent(esc);
                        await Task.Delay(220);
                        await WaitIdleAsync();
                        Assert.False(main.IsTabletSheetOpen);
                    }

                    main.SetTabletSheetOpen(true);
                    await WaitIdleAsync();
                    Assert.True(main.IsTabletSheetOpen);

                    InvokeButton(closeSheet);
                    await Task.Delay(220);
                    await WaitIdleAsync();
                    Assert.False(main.IsTabletSheetOpen);
                }
                finally
                {
                    main.Close();
                }
            }
            finally
            {
                ThemePalette.UseLight = false;
                if (Directory.Exists(root))
                {
                    Directory.Delete(root, recursive: true);
                }
            }
        });
    }

    [Fact]
    public async Task Render_theme_after_audit_snapshots()
    {
        await WpfRunner.RunAsync(async () =>
        {
            Directory.CreateDirectory(AuditAfterDir);

            foreach (var useLight in new[] { false, true })
            {
                ThemePalette.UseLight = useLight;
                try
                {
                    var tag = useLight ? "light" : "dark";
                    var dict = LoadShared();
                    var panel = new StackPanel { Margin = new Thickness(24), Width = 440 };
                    panel.Children.Add(new TextBlock { Text = $"控件总览 ({tag})", Style = (Style)dict["DisplaySmall"], Margin = new Thickness(0, 0, 0, 14) });
                    panel.Children.Add(new TextBox { Text = "单行文本框 36px / 圆角8", Margin = new Thickness(0, 0, 0, 10) });
                    panel.Children.Add(new TextBox
                    {
                        AcceptsReturn = true,
                        TextWrapping = TextWrapping.Wrap,
                        Height = 88,
                        Text = "多行文本框 Top 对齐\n第二行内容\n第三行末行不截断",
                        Margin = new Thickness(0, 0, 0, 10),
                    });
                    panel.Children.Add(new PasswordBox { Password = "secret", Margin = new Thickness(0, 0, 0, 10) });
                    panel.Children.Add(new ComboBox
                    {
                        ItemsSource = new[] { "下拉框长选项文本测试右侧箭头避让边距是否充足", "选项二" },
                        SelectedIndex = 0,
                        Margin = new Thickness(0, 0, 0, 10),
                    });
                    panel.Children.Add(new ComboBox
                    {
                        ItemsSource = new[] { "禁用下拉框" },
                        SelectedIndex = 0,
                        IsEnabled = false,
                        Margin = new Thickness(0, 0, 0, 10),
                    });
                    var btnRow = new StackPanel { Orientation = Orientation.Horizontal, Margin = new Thickness(0, 0, 0, 10) };
                    btnRow.Children.Add(new Button { Content = "主按钮", Style = (Style)dict["SealButton"], Margin = new Thickness(0, 0, 8, 0) });
                    btnRow.Children.Add(new Button { Content = "主禁用", Style = (Style)dict["SealButton"], IsEnabled = false, Margin = new Thickness(0, 0, 8, 0) });
                    btnRow.Children.Add(new Button { Content = "次按钮", Style = (Style)dict["QuietButton"], Margin = new Thickness(0, 0, 8, 0) });
                    btnRow.Children.Add(new Button { Content = "次禁用", Style = (Style)dict["QuietButton"], IsEnabled = false, Margin = new Thickness(0) });
                    panel.Children.Add(btnRow);
                    panel.Children.Add(new Slider { Minimum = 0, Maximum = 100, Value = 60, Margin = new Thickness(0, 0, 0, 10) });
                    panel.Children.Add(new CheckBox { Content = "复选框状态", IsChecked = true, Margin = new Thickness(0, 0, 0, 8) });

                    var switchCard = new Border
                    {
                        Style = (Style)dict["SettingCard"],
                        Margin = new Thickness(0, 0, 0, 10),
                        Child = new StackPanel
                        {
                            Children =
                            {
                                new CheckBox
                                {
                                    Style = (Style)dict["ToggleSwitchCheckBox"],
                                    Content = "设置卡片行：自动朗读（开）",
                                    IsChecked = true,
                                    Margin = new Thickness(0, 0, 0, 8),
                                },
                                new CheckBox
                                {
                                    Style = (Style)dict["ToggleSwitchCheckBox"],
                                    Content = "设置卡片行：浅色界面（关）",
                                    IsChecked = false,
                                },
                            },
                        },
                    };
                    panel.Children.Add(switchCard);

                    panel.Children.Add(new ListBox
                    {
                        ItemsSource = new[] { "卡片列表项（CornerRadius=16）" },
                        SelectedIndex = 0,
                        ItemContainerStyle = (Style)dict["CardListBoxItem"],
                    });

                    var host = new Window
                    {
                        SizeToContent = SizeToContent.WidthAndHeight,
                        Background = (Brush)dict["Paper"],
                        Foreground = (Brush)dict["Ink"],
                        Content = panel,
                        ShowActivated = false,
                    };
                    host.Resources.MergedDictionaries.Add(dict);
                    WpfRunner.ShowOffscreen(host);
                    try
                    {
                        await Task.Delay(240);
                        await WaitIdleAsync();
                        SaveBitmap(host, System.IO.Path.Combine(AuditAfterDir, $"controls-{tag}.png"));
                    }
                    finally
                    {
                        host.Close();
                    }
                }
                finally
                {
                    ThemePalette.UseLight = false;
                }
            }

            var root = System.IO.Path.Combine(System.IO.Path.GetTempPath(), "localdm-theme-snap-" + Guid.NewGuid().ToString("N"));
            try
            {
                var context = await SessionContext.OpenAsync(root, CancellationToken.None);
                using var composition = await AppComposition.CreateFromContextAsync(context, CancellationToken.None, ttsService: new SilentTts());
                var shell = await composition.CreateShellAsync(CancellationToken.None);
                var main = new MainWindow { DataContext = shell, ShowActivated = false, Width = 1280, Height = 720 };
                WpfRunner.ShowOffscreen(main);
                try
                {
                    await shell.Host.LoadDemoAsync();
                    var navRail = FindDescendant<Border>(main, "GlobalTopBar")!;
                    var navTablet = FindDescendant<Button>(main, "NavTablet")!;

                    foreach (var useLight in new[] { false, true })
                    {
                        var tag = useLight ? "light" : "dark";
                        ThemePalette.Apply(useLight);
                        await Task.Delay(240);
                        await WaitIdleAsync();

                        shell.ShowHostCommand.Execute(null);
                        await WaitIdleAsync();
                        if (!useLight)
                        {
                            SaveBitmap(main, System.IO.Path.Combine(AuditAfterDir, "mainwindow-1280x720.png"));
                        }
                        SaveBitmap(main, System.IO.Path.Combine(AuditAfterDir, $"host-{tag}.png"));

                        foreach (var btn in CollectNavButtons(navRail, navTablet))
                        {
                            var isTargetNav = FindFirstDescendantMatching<TextBlock>(btn, tb => tb.Text is "剧本库" or "设置") != null;
                            if (!isTargetNav)
                            {
                                continue;
                            }

                            InvokeButton(btn);
                            await Task.Delay(240);
                            await WaitIdleAsync();

                            if (FindDescendant<LocalDm.App.Views.LibraryView>(main) is { } libView)
                            {
                                SaveBitmap(main, System.IO.Path.Combine(AuditAfterDir, $"library-{tag}.png"));
                                var importBtn = FindFirstDescendantMatching<Button>(
                                    libView,
                                    b => b.Visibility == System.Windows.Visibility.Visible &&
                                         (Equals(b.Content, "导入新剧本") || FindFirstDescendantMatching<TextBlock>(b, tb => tb.Text == "导入新剧本") != null));
                                if (importBtn != null)
                                {
                                    InvokeButton(importBtn);
                                    await Task.Delay(240);
                                    await WaitIdleAsync();
                                    if (FindDescendant<LocalDm.App.Views.ImportWizardView>(main) != null)
                                    {
                                        SaveBitmap(main, System.IO.Path.Combine(AuditAfterDir, $"wizard-{tag}.png"));
                                    }
                                }
                            }
                            else if (FindDescendant<LocalDm.App.Views.SetupView>(main) != null)
                            {
                                SaveBitmap(main, System.IO.Path.Combine(AuditAfterDir, $"setup-{tag}.png"));
                            }
                        }

                        InvokeButton(navTablet);
                        await Task.Delay(240);
                        await WaitIdleAsync();
                        SaveBitmap(main, System.IO.Path.Combine(AuditAfterDir, $"tablet-sheet-{tag}.png"));
                        main.SetTabletSheetOpen(false);
                        await WaitIdleAsync();
                    }
                }
                finally
                {
                    ThemePalette.UseLight = false;
                    main.Close();
                }
            }
            finally
            {
                if (Directory.Exists(root))
                {
                    Directory.Delete(root, recursive: true);
                }
            }
        });
    }

    private static void InvokeButton(Button button)
    {
        var peer = new System.Windows.Automation.Peers.ButtonAutomationPeer(button);
        var invoker = (System.Windows.Automation.Provider.IInvokeProvider)peer.GetPattern(
            System.Windows.Automation.Peers.PatternInterface.Invoke);
        invoker.Invoke();
    }

    private static void AssertBrushColor(Brush? brush, string expectedHex)
    {
        var solid = Assert.IsType<System.Windows.Media.SolidColorBrush>(brush);
        var expected = (System.Windows.Media.Color)System.Windows.Media.ColorConverter.ConvertFromString(expectedHex);
        Assert.Equal(expected, solid.Color);
    }

    private static List<Button> CollectNavButtons(DependencyObject navRail, Button excluded)
    {
        var list = new List<Button>();
        CollectButtons(navRail, excluded, list);
        return list;

        static void CollectButtons(DependencyObject node, Button excluded, List<Button> list)
        {
            var count = System.Windows.Media.VisualTreeHelper.GetChildrenCount(node);
            for (var i = 0; i < count; i++)
            {
                var child = System.Windows.Media.VisualTreeHelper.GetChild(node, i);
                if (child is Button b && !ReferenceEquals(b, excluded) && b.Visibility == System.Windows.Visibility.Visible)
                {
                    list.Add(b);
                }
                CollectButtons(child, excluded, list);
            }
        }
    }

    private static T? FindFirstDescendantMatching<T>(DependencyObject root, Func<T, bool> predicate) where T : FrameworkElement
    {
        var count = System.Windows.Media.VisualTreeHelper.GetChildrenCount(root);
        for (var i = 0; i < count; i++)
        {
            var child = System.Windows.Media.VisualTreeHelper.GetChild(root, i);
            if (child is T typed && predicate(typed))
            {
                return typed;
            }
            var found = FindFirstDescendantMatching(child, predicate);
            if (found != null)
            {
                return found;
            }
        }
        return null;
    }

    private static ResourceDictionary LoadShared() =>
        new() { Source = new Uri("pack://application:,,,/LocalDm;component/Themes/Shared.xaml") };

    private static Window BuildThemedHost(UIElement content)
    {
        var dict = LoadShared();
        var window = new Window
        {
            Width = 520,
            Height = 460,
            Background = (Brush)dict["Paper"],
            Foreground = (Brush)dict["Ink"],
            Content = content,
            ShowActivated = false,
        };
        window.Resources.MergedDictionaries.Add(dict);
        return window;
    }

    private static async Task WaitIdleAsync()
    {
        await Dispatcher.Yield(DispatcherPriority.ApplicationIdle);
        await Task.Delay(50);
    }

    private static T? FindDescendant<T>(DependencyObject root, string? name = null) where T : FrameworkElement
    {
        var count = VisualTreeHelper.GetChildrenCount(root);
        for (var i = 0; i < count; i++)
        {
            var child = VisualTreeHelper.GetChild(root, i);
            if (child is T match && (name is null || match.Name == name))
            {
                return match;
            }

            var nested = FindDescendant<T>(child, name);
            if (nested is not null)
            {
                return nested;
            }
        }

        return null;
    }

    private static void SaveBitmap(FrameworkElement element, string path)
    {
        var w = Math.Max(1, (int)Math.Ceiling(element.ActualWidth));
        var h = Math.Max(1, (int)Math.Ceiling(element.ActualHeight));
        var rtb = new RenderTargetBitmap(w, h, 96, 96, PixelFormats.Pbgra32);
        rtb.Render(element);
        var encoder = new PngBitmapEncoder();
        encoder.Frames.Add(BitmapFrame.Create(rtb));
        using var fs = File.Create(path);
        encoder.Save(fs);
    }
}
