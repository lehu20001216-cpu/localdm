using System.IO;
using System.Runtime.InteropServices;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Media.Animation;
using LocalDm.App.Themes;
using LocalDm.App.ViewModels;
using LocalDm.App.Views;
using LocalDm.Core.Domain;
using LocalDm.Core.Windowing;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.App;

/// <summary>
/// 整窗缩放：Ctrl+加号 / Ctrl+减号 / Ctrl+0 / Ctrl+滚轮。
///
/// 缩放放在主窗口内容根的 LayoutTransform 上（见 MainWindow.xaml 的 UiScale），
/// 用 LayoutTransform 而不是 RenderTransform：放大的同时布局也跟着重排，
/// 否则 200% 下右上角的按钮会被推出窗口、左栏也量不到真实可用宽度。
/// 改完立即写进设置文件，下次启动保持上次的倍数。
/// </summary>
public partial class MainWindow
{
    private SettingsStore? _settingsStore;

    /// <summary>环节面板宽度与自动收起的门槛（采用新的右侧详情栏，按缩放前的布局宽度算）。</summary>
    private const double PhasePanelWidth = 296, NarrowWidth = 1000;

    private bool? _wasNarrow;

    /// <summary>当前界面的缩放内容根：MainWindow.xaml 里带 LayoutTransform 的那个元素。</summary>
    public FrameworkElement UiRoot => UiScaleRoot;

    public MainWindow()
    {
        InitializeComponent();
        ApplyWorkAreaBounds(SystemParameters.WorkArea);
        PreviewKeyDown += OnPreviewKeyDown;
        PreviewMouseWheel += OnPreviewMouseWheel;
    }

    internal void ApplyWorkAreaBounds(Rect workArea)
    {
        var clamped = WindowBoundsClamp.ClampToWorkArea(
            Width,
            Height,
            MinWidth,
            MinHeight,
            Left,
            Top,
            new WorkAreaRect(workArea.Left, workArea.Top, workArea.Width, workArea.Height));
        MinWidth = clamped.MinWidth;
        MinHeight = clamped.MinHeight;
        Width = clamped.Width;
        Height = clamped.Height;
        WindowStartupLocation = WindowStartupLocation.Manual;
        Left = clamped.Left;
        Top = clamped.Top;
    }

    /// <summary>环节面板当前是否展开（窄窗口自动收起，点表盘切换）。</summary>
    public bool IsPhasePanelOpen { get; private set; } = true;

    protected override void OnSourceInitialized(EventArgs e)
    {
        base.OnSourceInitialized(e);
        UseThemedTitleBar(this);
    }

    /// <summary>深浅界面配对应色系的原生标题栏与边框，运行中切换时也会刷新。</summary>
    internal static void UseThemedTitleBar(Window window)
    {
        var hwnd = new WindowInteropHelper(window).Handle;
        if (hwnd == IntPtr.Zero)
        {
            return;
        }

        var dark = ThemePalette.UseLight ? 0 : 1;
        // DWMWA_USE_IMMERSIVE_DARK_MODE = 20（Win10 2004 起）；更老的系统调用失败，标题栏保持原样。
        _ = DwmSetWindowAttribute(hwnd, 20, ref dark, sizeof(int));

        if (OperatingSystem.IsWindowsVersionAtLeast(10, 0, 22000))
        {
            // COLORREF 格式为 0x00BBGGRR：对应 PaperDeep (#1A1714 / #F4F0E9) 与 Rule (#3E3931 / #D3CCC0)。
            var captionColor = ThemePalette.UseLight ? 0x00E9F0F4 : 0x0014171A;
            var borderColor = ThemePalette.UseLight ? 0x00C0CCD3 : 0x0031393E;
            _ = DwmSetWindowAttribute(hwnd, 35, ref captionColor, sizeof(int));
            _ = DwmSetWindowAttribute(hwnd, 34, ref borderColor, sizeof(int));
        }
    }

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

    /// <summary>展开或收起环节面板：宽度 240ms 过渡，正文跟着平滑变宽。</summary>
    public void SetPhasePanelOpen(bool open, bool animate = true)
    {
        IsPhasePanelOpen = open;
        var to = open ? PhasePanelWidth : 0;
        if (!animate)
        {
            PhasePanel.BeginAnimation(WidthProperty, null);
            PhasePanel.Width = to;
            return;
        }

        PhasePanel.BeginAnimation(WidthProperty, new DoubleAnimation(to, TimeSpan.FromMilliseconds(240))
        {
            EasingFunction = new CubicEase { EasingMode = EasingMode.EaseOut },
        });
    }

    /// <summary>平板窗内浮层当前是否打开。</summary>
    public bool IsTabletSheetOpen => TabletJoinSheet.Visibility == Visibility.Visible;

    /// <summary>打开或关闭主窗口内的平板加入浮层。</summary>
    public void SetTabletSheetOpen(bool open) =>
        TabletJoinSheet.Visibility = open ? Visibility.Visible : Visibility.Collapsed;

    private void OnDialClick(object sender, RoutedEventArgs e) => SetPhasePanelOpen(!IsPhasePanelOpen);

    private void OnRootSizeChanged(object sender, SizeChangedEventArgs e)
    {
        // 只在跨过门槛时自动开合；用户自己点表盘的选择在同一档宽度内保留。
        var narrow = UiScaleRoot.ActualWidth < NarrowWidth;
        GlobalModelStatus.Visibility = narrow ? Visibility.Collapsed : Visibility.Visible;
        GlobalSessionTitleContainer.Visibility = narrow ? Visibility.Collapsed : Visibility.Visible;
        GlobalBrand.Margin = narrow ? new Thickness(2, 0, 6, 0) : new Thickness(2, 0, 22, 0);
        if (narrow != _wasNarrow)
        {
            _wasNarrow = narrow;
            SetPhasePanelOpen(!narrow, animate: false);
        }
    }

    private void OnScrimClick(object sender, MouseButtonEventArgs e)
    {
        if (DataContext is ShellViewModel shell)
        {
            shell.Host.Session.CancelRestartCommand.Execute(null);
        }
    }

    private void OnTabletScrimClick(object sender, MouseButtonEventArgs e) => SetTabletSheetOpen(false);

    private void OnCloseTabletSheetClick(object sender, RoutedEventArgs e) => SetTabletSheetOpen(false);

    /// <summary>从设置文件读缩放，并记下同一个存储，改完立即写回。</summary>
    public void ApplyUiSettings(SettingsStore settingsStore, ToolSettings settings)
    {
        _settingsStore = settingsStore;
        UiScale.ScaleX = settings.UiScale;
        UiScale.ScaleY = settings.UiScale;
    }

    /// <summary>把缩放调到指定倍数（超出范围就夹到范围里），并立即保存。</summary>
    public void SetUiScale(double scale)
    {
        var clamped = Math.Clamp(scale, ToolSettings.MinUiScale, ToolSettings.MaxUiScale);
        var rounded = Math.Round(clamped, 2);
        if (Math.Abs(UiScale.ScaleX - rounded) < 0.001)
        {
            return;
        }

        UiScale.ScaleX = rounded;
        UiScale.ScaleY = rounded;
        SaveUiSettings();
    }

    /// <summary>Ctrl+0：回到 1.0 倍。</summary>
    public void ResetUiScale() => SetUiScale(ToolSettings.DefaultUiScale);

    /// <summary>加上或减去一格。</summary>
    public void StepUiScale(int direction) =>
        SetUiScale(UiScale.ScaleX + direction * ToolSettings.UiScaleStep);

    private void SaveUiSettings()
    {
        if (_settingsStore is null)
        {
            return;
        }

        try
        {
            _settingsStore.Save(_settingsStore.Load() with { UiScale = UiScale.ScaleX });
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // 写不进去不能把界面卡住：这一次缩放仍然生效，只是下次启动回到旧倍数。
            LocalDm.Core.Diagnostics.RunLog.Write("Settings", "保存界面缩放失败：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(Convert.ToString(ex.Message)));
        }
    }

    private void OnPreviewKeyDown(object sender, KeyEventArgs e)
    {
        if (e.Key == Key.Escape && Keyboard.Modifiers == ModifierKeys.None)
        {
            if (IsTabletSheetOpen)
            {
                SetTabletSheetOpen(false);
                e.Handled = true;
                return;
            }

            if (DataContext is ShellViewModel { Host.Session.IsRestartConfirming: true } shell)
            {
                shell.Host.Session.CancelRestartCommand.Execute(null);
                e.Handled = true;
                return;
            }
        }

        if ((Keyboard.Modifiers & ModifierKeys.Control) == 0)
        {
            return;
        }

        // OemPlus / Add 都是「加号」键：主键盘与小键盘各发一个。
        switch (e.Key)
        {
            case Key.OemPlus when (Keyboard.Modifiers & ModifierKeys.Shift) != 0:
            case Key.Add:
                StepUiScale(1);
                e.Handled = true;
                break;
            case Key.OemMinus:
            case Key.Subtract:
                StepUiScale(-1);
                e.Handled = true;
                break;
            case Key.D0:
            case Key.NumPad0:
                ResetUiScale();
                e.Handled = true;
                break;
        }
    }

    private void OnPreviewMouseWheel(object sender, MouseWheelEventArgs e)
    {
        if ((Keyboard.Modifiers & ModifierKeys.Control) == 0 || e.Delta == 0)
        {
            return;
        }

        StepUiScale(e.Delta > 0 ? 1 : -1);
        e.Handled = true;
    }

    private void OnTabletEntryClick(object sender, RoutedEventArgs e)
    {
        if (DataContext is not ShellViewModel { Library.Tablet: not null })
        {
            return;
        }

        SetTabletSheetOpen(!IsTabletSheetOpen);
    }

    public Window CreateTabletJoinDialog(TabletJoinViewModel tablet)
    {
        var dialog = new Window
        {
            Title = "平板入口",
            Owner = this,
            Content = new ScrollViewer
            {
                VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
                HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled,
                Content = new TabletJoinPanel { DataContext = tablet },
            },
            MaxHeight = SystemParameters.WorkArea.Height * 0.85,
            SizeToContent = SizeToContent.WidthAndHeight,
            ResizeMode = ResizeMode.NoResize,
            WindowStartupLocation = WindowStartupLocation.CenterOwner,
            FontFamily = (FontFamily)FindResource("BodyFace"),
        };
        dialog.SetResourceReference(BackgroundProperty, "Paper");
        dialog.SetResourceReference(ForegroundProperty, "Ink");
        dialog.SourceInitialized += (_, _) => UseThemedTitleBar(dialog);
        return dialog;
    }
}
