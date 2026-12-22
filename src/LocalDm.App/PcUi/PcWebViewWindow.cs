using System.Collections.Specialized;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Shell;
using System.Windows.Threading;
using LocalDm.App.ViewModels;
using LocalDm.Core.Windowing;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace LocalDm.App.PcUi;

/// <summary>Local WebView2 candidate with native window controls and explicit host routing.</summary>
public sealed class PcWebViewWindow : Window
{
    private readonly string _assets;
    private readonly string _profile;
    private readonly Func<long> _revision;
    private readonly Func<IReadOnlyList<LibraryPackageRow>> _catalog;
    private readonly Func<IReadOnlyDictionary<string, long>>? _lastPlayedLookup;
    private Func<IReadOnlyList<QuarantinedPackageEntry>>? _quarantinedLookup;
    private readonly Func<string, PcAudioPayload?>? _audio;
    private PcLibraryEndpoint? _endpoint;
    /// <summary>第三版 p02「打不开」的 WPF 原生兜底失败页：浅色纸面、左下对齐、真实原因与三个操作按钮。</summary>
    private readonly Grid _failureView = new();
    private readonly StackPanel _failureBody = new();
    private TextBlock? _failureMessage;
    private Button? _retryButton;
    private Button? _openLogsButton;
    private Button? _copyErrorButton;
    private TextBlock? _failureStatus;
    private string _lastFailureText = DefaultFailureText;
    private const string DefaultFailureText = "主持服务启动失败，请重试。已存进度不受影响。";
    private const double FailureWidePadding = 96;
    private const double FailureNarrowPadding = 36;
    private const double FailureWideBottomPadding = 96;
    private const double FailureNarrowBottomPadding = 60;
    private static readonly SolidColorBrush FailureBgBrush = CreateFrozenBrush(Color.FromRgb(0xDF, 0xE4, 0xDD));
    private static readonly SolidColorBrush FailureFgBrush = CreateFrozenBrush(Color.FromRgb(0x17, 0x20, 0x1C));
    private static readonly SolidColorBrush FailureFg2Brush = CreateFrozenBrush(Color.FromRgb(0x4A, 0x57, 0x51));
    private static readonly SolidColorBrush FailureBtnFgBrush = CreateFrozenBrush(Color.FromRgb(0xF3, 0xF5, 0xEF));
    private TaskCompletionSource _ready = CreateReadySource();
    private long _readyGeneration;
    private long _activeNavigationGeneration;
    private ulong? _activeNavigationId;
    private Task? _initialization;
    private Func<Task>? _beforeFirstSnapshot;
    internal Func<Func<Task>?, Task>? InitializeCoreOverrideForTest { get; set; }
    internal Action<string>? OpenLogsFolderOverrideForTest { get; set; }
    internal Action<string>? ClipboardWriterOverrideForTest { get; set; }
    internal long CurrentReadyGenerationForTest => _readyGeneration;
    internal Visibility FailureViewVisibilityForTest => _failureView.Visibility;

    private static SolidColorBrush CreateFrozenBrush(Color color)
    {
        var brush = new SolidColorBrush(color);
        brush.Freeze();
        return brush;
    }

    private static TaskCompletionSource CreateReadySource()
    {
        var tcs = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        _ = tcs.Task.ContinueWith(
            static t => _ = t.Exception,
            CancellationToken.None,
            TaskContinuationOptions.OnlyOnFaulted | TaskContinuationOptions.ExecuteSynchronously,
            TaskScheduler.Default);
        return tcs;
    }
    private bool _retrying;
    private bool _coreEventsWired;
    private string? _contextScriptId;
    private bool _closed;
    private bool _navigationStarted;
    private bool _documentLoaded;
    private bool _motion = true;
    private bool _coreReady;
    private PcShellCommandRouter? _router;
    private PcSnapshotCoalescer? _coalescer;
    private PcShellSubscription? _shellSubscription;
    private readonly JsonSerializerOptions _wireJson = new(JsonSerializerDefaults.Web);
    private Guid _epoch;
    private Action<double>? _persistZoom;
    private readonly DockPanel _fallbackChrome;
    private HwndSource? _hwndSource;
    private HwndSourceHook? _maximizeHook;
#if DEBUG
    private readonly Uri? _devUri;
    private readonly string? _devOrigin;
#endif

    [DllImport("user32.dll")]
    private static extern bool ReleaseCapture();
    [DllImport("user32.dll")]
    private static extern IntPtr SendMessage(IntPtr hWnd, int msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll")]
    private static extern bool GetCursorPos(out NativeMonitor.Pt lpPoint);

    public WebView2 Browser { get; } = new();
    public bool HasInitializationError { get; private set; }
    public Task DocumentReady => _ready.Task;

    public PcWebViewWindow(string assets, string profile, Func<IReadOnlyList<LibraryPackageRow>> catalog, Func<long> revision,
        Func<IReadOnlyDictionary<string, long>>? lastPlayedLookup = null,
        Func<string, PcAudioPayload?>? audio = null
#if DEBUG
        , string? devUrl = null
#endif
        )
    {
        _assets = Path.GetFullPath(assets);
        _profile = Path.GetFullPath(profile);
        _catalog = catalog;
        _revision = revision;
        _lastPlayedLookup = lastPlayedLookup;
        _audio = audio;
#if DEBUG
        _devUri = ResolveValidatedDevUrl(devUrl ?? Environment.GetEnvironmentVariable("LOCALDM_PC_DEV_URL"));
        _devOrigin = _devUri?.GetLeftPart(UriPartial.Authority);
#endif
        Title = "绘合 Paletale";
        Width = 1200; Height = 800; MinWidth = 320; MinHeight = 220;
        ApplyWorkAreaBounds(SystemParameters.WorkArea);
        WindowStyle = WindowStyle.None;
        ResizeMode = ResizeMode.CanResize;
        Background = Brushes.White;
        WindowChrome.SetWindowChrome(this, new WindowChrome
        {
            CaptionHeight = 0, ResizeBorderThickness = new Thickness(6),
            GlassFrameThickness = new Thickness(0), CornerRadius = new CornerRadius(0)
        });
        var root = new Grid();
        root.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        root.RowDefinitions.Add(new RowDefinition());
        _fallbackChrome = new DockPanel { Background = FailureBgBrush, LastChildFill = true, Visibility = Visibility.Collapsed, Height = 32 };
        var controls = new StackPanel { Orientation = Orientation.Horizontal };
        DockPanel.SetDock(controls, Dock.Right);
        AddChromeButton(controls, "—", "最小化", () => WindowState = WindowState.Minimized);
        AddChromeButton(controls, "□", "最大化或还原", ToggleMaximize);
        AddChromeButton(controls, "×", "关闭", Close);
        _fallbackChrome.Children.Add(controls);
        var menu = new Button
        {
            Content = "绘合 Paletale",
            Padding = new Thickness(12, 0, 12, 0),
            HorizontalAlignment = HorizontalAlignment.Left,
            Foreground = FailureFgBrush,
            Background = Brushes.Transparent,
            BorderThickness = new Thickness(0),
        };
        WindowChrome.SetIsHitTestVisibleInChrome(menu, true);
        menu.Click += (_, _) => SystemCommands.ShowSystemMenu(this, menu.PointToScreen(new Point(0, menu.ActualHeight)));
        _fallbackChrome.Children.Add(menu);
        root.Children.Add(_fallbackChrome);
        var body = new Grid();
        body.Children.Add(Browser);
        body.Children.Add(CreateFailureView());
        _failureView.Visibility = Visibility.Collapsed;
        Grid.SetRow(body, 1); root.Children.Add(body); Content = root;
        PreviewKeyDown += (_, e) =>
        {
            if (e.Key == Key.System && e.SystemKey == Key.Space)
            {
                SystemCommands.ShowSystemMenu(this, PointToScreen(new Point(0, 32)));
                e.Handled = true;
            }
        };
        Closed += (_, _) =>
        {
            if (_hwndSource is not null && _maximizeHook is not null)
            {
                _hwndSource.RemoveHook(_maximizeHook);
            }
            _maximizeHook = null;
            _hwndSource = null;
            _closed = true;
            _shellSubscription?.Dispose();
            _shellSubscription = null;
            _coalescer?.Dispose();
            _coalescer = null;
            _ready.TrySetCanceled();
            Browser.Dispose();
        };
        SourceInitialized += (_, _) =>
        {
            if (_closed) return;
            var handle = new WindowInteropHelper(this).Handle;
            if (handle == IntPtr.Zero) return;
            _hwndSource = HwndSource.FromHwnd(handle);
            if (_hwndSource is not null)
            {
                _maximizeHook ??= ClampMaximizeToWorkArea;
                _hwndSource.AddHook(_maximizeHook);
            }
        };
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

    // 无边框窗口最大化默认铺满整块屏幕并盖到任务栏下面；改成所在显示器的工作区，并按 DPI 同步最小跟踪尺寸。
    private IntPtr ClampMaximizeToWorkArea(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
    {
        const int WM_GETMINMAXINFO = 0x0024;
        if (msg != WM_GETMINMAXINFO || hwnd == IntPtr.Zero || lParam == IntPtr.Zero)
        {
            return IntPtr.Zero;
        }

        try
        {
            var monitor = NativeMonitor.MonitorFromWindow(hwnd, 2 /* MONITOR_DEFAULTTONEAREST */);
            var info = new NativeMonitor.MonitorInfo { Size = Marshal.SizeOf<NativeMonitor.MonitorInfo>() };
            if (monitor == IntPtr.Zero || !NativeMonitor.GetMonitorInfo(monitor, ref info))
            {
                return IntPtr.Zero;
            }

            var workWidth = info.Work.Right - info.Work.Left;
            var workHeight = info.Work.Bottom - info.Work.Top;
            if (workWidth <= 0 || workHeight <= 0)
            {
                return IntPtr.Zero;
            }

            var dpi = VisualTreeHelper.GetDpi(this);
            var minTrack = WindowBoundsClamp.ComputeMinTrackSize(
                MinWidth,
                MinHeight,
                dpi.DpiScaleX,
                dpi.DpiScaleY,
                workWidth,
                workHeight);

            var mmi = Marshal.PtrToStructure<NativeMonitor.MinMaxInfo>(lParam);
            mmi.MaxPosition = new NativeMonitor.Pt { X = info.Work.Left - info.Monitor.Left, Y = info.Work.Top - info.Monitor.Top };
            mmi.MaxSize = new NativeMonitor.Pt { X = workWidth, Y = workHeight };
            if (minTrack.WidthPx > 0 || minTrack.HeightPx > 0)
            {
                mmi.MinTrackSize = new NativeMonitor.Pt
                {
                    X = minTrack.WidthPx > 0 ? minTrack.WidthPx : mmi.MinTrackSize.X,
                    Y = minTrack.HeightPx > 0 ? minTrack.HeightPx : mmi.MinTrackSize.Y,
                };
            }
            Marshal.StructureToPtr(mmi, lParam, false);
            handled = true;
        }
        catch (Exception)
        {
            return IntPtr.Zero;
        }

        return IntPtr.Zero;
    }

    private static class NativeMonitor
    {
        [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
        public struct Pt { public int X, Y; }
        [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
        public struct Rect { public int Left, Top, Right, Bottom; }
        [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
        public struct MinMaxInfo { public Pt Reserved, MaxSize, MaxPosition, MinTrackSize, MaxTrackSize; }
        [System.Runtime.InteropServices.StructLayout(System.Runtime.InteropServices.LayoutKind.Sequential)]
        public struct MonitorInfo { public int Size; public Rect Monitor, Work; public uint Flags; }
        [System.Runtime.InteropServices.DllImport("user32.dll")]
        public static extern IntPtr MonitorFromWindow(IntPtr hwnd, uint flags);
        [System.Runtime.InteropServices.DllImport("user32.dll")]
        public static extern bool GetMonitorInfo(IntPtr monitor, ref MonitorInfo info);
    }

    /// <summary>同源白名单以外的请求一律封掉，不返回任何内容。</summary>
    private static void Forbid(CoreWebView2WebResourceRequestedEventArgs e, CoreWebView2Environment environment) =>
        e.Response = environment.CreateWebResourceResponse(null, 403, "Forbidden", "Content-Type: text/plain");

    /// <summary>取播放器发来的 Range 头（拖动进度用）；没有就是整段。</summary>
    private static string? ReadRangeHeader(CoreWebView2WebResourceRequest request)
    {
        try
        {
            return request.Headers.Contains("Range") ? request.Headers.GetHeader("Range") : null;
        }
        catch (ArgumentException)
        {
            return null;
        }
    }

    private void AddChromeButton(Panel parent, string text, string name, Action action)
    {
        // 终稿顶栏是裸图标压在底色上（:121 .win .li 16px）：兜底窗口键同样去掉系统按钮底板。
        var button = new Button
        {
            Content = text,
            Width = 46,
            Height = 32,
            ToolTip = name,
            Background = Brushes.Transparent,
            BorderThickness = new Thickness(0),
            Foreground = FailureFg2Brush,
            FontFamily = new FontFamily("Segoe UI Symbol, Segoe UI"),
        };
        System.Windows.Automation.AutomationProperties.SetName(button, name);
        WindowChrome.SetIsHitTestVisibleInChrome(button, true);
        button.Click += (_, _) => action();
        parent.Children.Add(button);
    }

    public void ToggleMaximize() => WindowState = WindowState == WindowState.Maximized ? WindowState.Normal : WindowState.Maximized;
    public void ApplyZoom(double zoom) => Browser.ZoomFactor = double.IsFinite(zoom) ? Math.Clamp(zoom, 0.8, 2.0) : 1.0;

    /// <summary>
    /// 通过 DevTools 协议覆写 prefers-reduced-motion，让界面动效由软件设置自己决定，不受系统动画开关影响。
    /// </summary>
    public void ApplyMotion(bool motion)
    {
        _motion = motion;
        if (_coreReady && !_closed && Browser.CoreWebView2 is { } core)
        {
            _ = ApplyEmulatedMotionAsync(core, motion);
        }
    }

    private static async Task ApplyEmulatedMotionAsync(CoreWebView2 core, bool motion)
    {
        try
        {
            var payload = JsonSerializer.Serialize(new
            {
                features = new[] { new { name = "prefers-reduced-motion", value = motion ? "no-preference" : "reduce" } }
            });
            await core.CallDevToolsProtocolMethodAsync("Emulation.setEmulatedMedia", payload);
        }
        catch (Exception)
        {
            // 窗口关闭或内核正在释放时忽略。
        }
    }

    public void AttachShell(ShellViewModel shell, Action<double>? persistZoom = null)
    {
        _quarantinedLookup = () => shell.Library.QuarantinedPackages;
        if (_initialization is not null || _router is not null) throw new InvalidOperationException("必须在加载前接入宿主。");
        _persistZoom = persistZoom;
        _router = new PcShellCommandRouter(shell, this, HandleWindowCommand);
        _coalescer = new PcSnapshotCoalescer(
            captureSnapshot: _router.Snapshot,
            epochProvider: () => _epoch,
            canEmit: CanEmitSnapshot,
            emitEnvelope: envelope =>
            {
                if (Browser.CoreWebView2 is { } core && IsAllowedDocumentSource(core.Source))
                {
                    core.PostWebMessageAsJson(envelope);
                }
            },
            dispatchToUi: action =>
            {
                if (_closed) return;
                if (Dispatcher.CheckAccess())
                {
                    action();
                }
                else
                {
                    _ = Dispatcher.BeginInvoke(DispatcherPriority.Render, action);
                }
            });
        SubscribeShell(shell);
    }
    private bool CanEmitSnapshot() =>
        _router is not null && _documentLoaded && !_closed
        && Browser.CoreWebView2 is { } core && IsAllowedDocumentSource(core.Source);

    private void SubscribeShell(ShellViewModel shell)
    {
        if (_router is null) return;
        _shellSubscription?.Dispose();
        _shellSubscription = new PcShellSubscription(shell, _router, prop => _coalescer?.NotifyChange(prop));
    }
    private bool HandleWindowCommand(PcRequest request)
    {
        switch (request.Command)
        {
            case PcCommand.WindowZoom when request.Zoom is { } zoom:
                ApplyZoom(zoom); _persistZoom?.Invoke(zoom); return true;
            case PcCommand.WindowMinimize: WindowState = WindowState.Minimized; return true;
            case PcCommand.WindowMaximize: ToggleMaximize(); return true;
            case PcCommand.WindowClose: Dispatcher.BeginInvoke(new Action(Close)); return true;
            case PcCommand.WindowDrag:
                Dispatcher.BeginInvoke(new Action(() =>
                {
                    if (_closed) return;
                    var hwnd = new WindowInteropHelper(this).Handle;
                    if (hwnd != IntPtr.Zero)
                    {
                        var lParam = GetCursorPos(out var pt)
                            ? (IntPtr)((pt.Y << 16) | (pt.X & 0xFFFF))
                            : IntPtr.Zero;
                        ReleaseCapture();
                        SendMessage(hwnd, 0x00A1, (IntPtr)2, lParam);
                    }
                }));
                return true;
            default: return false;
        }
    }
    private long RefreshRevision() =>
        _coalescer is not null ? _coalescer.RefreshRevision() : _revision();

#if DEBUG
    /// <summary>仅 Debug 下解析并严格校验开发期热预览 URL（只接受本机回环 http://）。</summary>
    public static Uri? ResolveValidatedDevUrl(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return null;
        if (!Uri.TryCreate(raw.Trim(), UriKind.Absolute, out var uri)
            || uri.Scheme != Uri.UriSchemeHttp
            || !uri.IsLoopback
            || uri.UserInfo.Length != 0
            || uri.Fragment.Length != 0)
        {
            throw new InvalidOperationException("LOCALDM_PC_DEV_URL 仅允许本机回环 http:// 地址（如 http://127.0.0.1:4173/）。");
        }
        return uri;
    }

    private string ActiveDocumentUri => _devUri?.AbsoluteUri ?? PcIpcGuard.DocumentUri;

    private bool IsAllowedDocumentSource(string? source)
    {
        if (_devOrigin is null) return string.Equals(source, PcIpcGuard.DocumentUri, StringComparison.Ordinal);
        return Uri.TryCreate(source, UriKind.Absolute, out var uri)
            && uri.Scheme == Uri.UriSchemeHttp
            && uri.IsLoopback
            && uri.UserInfo.Length == 0
            && string.Equals(uri.GetLeftPart(UriPartial.Authority), _devOrigin, StringComparison.OrdinalIgnoreCase);
    }

    private bool IsAllowedDevResource(Uri uri) =>
        _devUri is not null
        && uri.UserInfo.Length == 0
        && (uri.Scheme is "http" or "ws")
        && uri.IsLoopback
        && string.Equals(uri.Host, _devUri.Host, StringComparison.OrdinalIgnoreCase)
        && uri.Port == _devUri.Port;
#else
    private static string ActiveDocumentUri => PcIpcGuard.DocumentUri;

    private static bool IsAllowedDocumentSource(string? source) =>
        string.Equals(source, PcIpcGuard.DocumentUri, StringComparison.Ordinal);
#endif

    private void PublishSnapshot(bool force = false) =>
        _coalescer?.PublishNow(force);

    public Task InitializeBrowserAsync(Func<Task>? beforeFirstSnapshot = null)
    {
        if (beforeFirstSnapshot is not null) _beforeFirstSnapshot = beforeFirstSnapshot;
        var initializer = InitializeCoreOverrideForTest ?? InitializeCoreAsync;
        return _initialization ??= initializer(_beforeFirstSnapshot);
    }

    internal void SimulateNavigationFailedForTest(long? expectedGeneration = null)
    {
        if (expectedGeneration is { } gen && gen != _readyGeneration) return;
        ShowFailure("页面加载失败，请重试。已存进度不受影响。");
        _ready.TrySetException(new InvalidOperationException("PC 页面加载失败。"));
    }

    internal void SimulateProcessFailedForTest(long? expectedGeneration = null)
    {
        if (expectedGeneration is { } gen && gen != _readyGeneration) return;
        _documentLoaded = false;
        _coreReady = false;
        _coreEventsWired = false;
        _contextScriptId = null;
        ShowFailure("浏览器进程意外退出，请重试。已存进度不受影响。");
        _ready.TrySetException(new InvalidOperationException("PC 浏览器进程失败。"));
    }

    internal void SimulateNavigationSucceededForTest(long? expectedGeneration = null)
    {
        if (expectedGeneration is { } gen && gen != _readyGeneration) return;
        _documentLoaded = true;
        HideFailure();
        _ready.TrySetResult();
    }

    /// <summary>从 WPF 原生启动失败页重试初始化 WebView2；已关闭或正在重试时忽略重入。</summary>
    public async Task<bool> RetryInitializeAsync()
    {
        if (_closed || _retrying) return false;
        _retrying = true;
        ResetCopyErrorButton();
        SetRetryUiState(busy: true, statusText: "正在重新启动主持界面…");
        var readyTcs = CreateReadySource();
        var attemptGeneration = ++_readyGeneration;
        _ready = readyTcs;
        _activeNavigationId = null;
        try
        {
            _initialization = null;
            _navigationStarted = false;
            _documentLoaded = false;
            HasInitializationError = false;
            await InitializeBrowserAsync(_beforeFirstSnapshot);
            if (_closed)
            {
                readyTcs.TrySetCanceled();
                return false;
            }
            if (HasInitializationError || readyTcs.Task.IsFaulted || _readyGeneration != attemptGeneration)
            {
                ShowFailure();
                SetRetryUiState(busy: false, statusText: "重试未成功，可以打开日志文件夹查看或复制错误信息。");
                return false;
            }
            HideFailure();
            SetRetryUiState(busy: false, statusText: null);
            return true;
        }
        catch (Exception ex)
        {
            if (_closed)
            {
                readyTcs.TrySetCanceled();
            }
            else
            {
                readyTcs.TrySetException(ex);
                ShowFailure(FormatFailureReason(ex));
                SetRetryUiState(busy: false, statusText: "重试未成功，可以打开日志文件夹查看或复制错误信息。");
            }
            return false;
        }
        finally
        {
            _retrying = false;
        }
    }

    private async Task InitializeCoreAsync(Func<Task>? beforeFirstSnapshot)
    {
        var startReady = _ready;
        try
        {
#if DEBUG
            if (_devUri is null && !File.Exists(Path.Combine(_assets, "index.html")))
                throw new FileNotFoundException("缺少 PC 前端构建资源，请重新构建或安装程序。");
#else
            if (!File.Exists(Path.Combine(_assets, "index.html")))
                throw new FileNotFoundException("缺少 PC 前端构建资源，请重新构建或安装程序。");
#endif
            var environment = await CoreWebView2Environment.CreateAsync(null, _profile);
            if (_closed) throw new OperationCanceledException();
            await Browser.EnsureCoreWebView2Async(environment);
            if (_closed) throw new OperationCanceledException();
            var core = Browser.CoreWebView2!;
            core.Settings.AreHostObjectsAllowed = false;
#if DEBUG
            core.Settings.AreDevToolsEnabled = _devUri is not null;
#else
            core.Settings.AreDevToolsEnabled = false;
#endif
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsWebMessageEnabled = true;
            core.Settings.IsNonClientRegionSupportEnabled = true;
            var thumbnailCacheDir = LocalDm.Infrastructure.Import.SourceThumbnailCache.ResolveCacheDirectory();
            Directory.CreateDirectory(thumbnailCacheDir);
            core.SetVirtualHostNameToFolderMapping(
                LocalDm.Infrastructure.Import.SourceThumbnailCache.VirtualHostName,
                thumbnailCacheDir,
                CoreWebView2HostResourceAccessKind.Allow);
            var needWireCore = !_coreEventsWired;
            if (needWireCore)
            {
                _coreEventsWired = true;
                core.NavigationStarting += (_, e) =>
                {
#if DEBUG
                    if (_devUri is not null)
                    {
                        if (!IsAllowedDocumentSource(e.Uri)) { e.Cancel = true; return; }
                        _navigationStarted = true;
                        _activeNavigationId = e.NavigationId;
                        _activeNavigationGeneration = _readyGeneration;
                        return;
                    }
#endif
                    // Only one top-level load for this endpoint lifetime; reload requires a fresh window/epoch.
                    if (_navigationStarted || !string.Equals(e.Uri, PcIpcGuard.DocumentUri, StringComparison.Ordinal)) { e.Cancel = true; return; }
                    _navigationStarted = true;
                    _activeNavigationId = e.NavigationId;
                    _activeNavigationGeneration = _readyGeneration;
                };
                core.FrameNavigationStarting += (_, e) => e.Cancel = true;
                core.NewWindowRequested += (_, e) => e.Handled = true;
                core.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
                core.DownloadStarting += (_, e) => { e.Cancel = true; e.Handled = true; };
                core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
                core.WebResourceRequested += (_, e) =>
                {
                    try
                    {
                        if (!Uri.TryCreate(e.Request.Uri, UriKind.Absolute, out var uri))
                        {
                            Forbid(e, environment);
                            return;
                        }

                        // 独立虚拟主机映射的原件缩略图缓存目录，由 WebView2 直接从磁盘伺服。
                        if (uri.Scheme == Uri.UriSchemeHttps &&
                            string.Equals(uri.Host, LocalDm.Infrastructure.Import.SourceThumbnailCache.VirtualHostName, StringComparison.OrdinalIgnoreCase) &&
                            uri.IsDefaultPort &&
                            uri.UserInfo.Length == 0 &&
                            uri.Query.Length == 0)
                        {
                            return;
                        }

#if DEBUG
                        if (_devUri is not null)
                        {
                            if (!IsAllowedDevResource(uri))
                            {
                                Forbid(e, environment);
                                return;
                            }
                            if (uri.Scheme == Uri.UriSchemeHttp && ServeBackdrop(e, environment, uri)) return;
                            if (uri.Scheme == Uri.UriSchemeHttp && ServeSeat(e, environment, uri.AbsolutePath)) return;
                            if (uri.Scheme == Uri.UriSchemeHttp && ServeCard(e, environment, uri.AbsolutePath)) return;
                            if (uri.Scheme == Uri.UriSchemeHttp && ServeWizardImage(e, environment, uri)) return;
                            if (uri.Scheme == Uri.UriSchemeHttp && uri.AbsolutePath.StartsWith(PcAudioResource.Root, StringComparison.Ordinal))
                            {
                                ServeAudio(e, environment, uri.AbsolutePath);
                            }
                            return;
                        }
#endif

                        if (uri.Scheme != "https" || uri.Host != "paletale.local" || !uri.IsDefaultPort ||
                            uri.UserInfo.Length != 0 || uri.Query.Length != 0)
                        {
                            Forbid(e, environment);
                            return;
                        }

                        if (ServeBackdrop(e, environment, uri)) return;
                        if (ServeSeat(e, environment, uri.AbsolutePath)) return;
                        if (ServeCard(e, environment, uri.AbsolutePath)) return;
                        if (ServeWizardImage(e, environment, uri)) return;
                        if (PcStaticAsset.Resolve(_assets, uri.AbsolutePath) is { } asset)
                        {
                            var readResult = PcStaticAsset.ReadAsset(asset);
                            e.Response = environment.CreateWebResourceResponse(
                                readResult.Body is null ? null : new MemoryStream(readResult.Body, writable: false),
                                readResult.StatusCode,
                                readResult.ReasonPhrase,
                                readResult.Headers);
                            return;
                        }

                        // 本局玩家原声 / 刚录好的听写片段：同源、按需切片，不经过快照 JSON。
                        if (uri.AbsolutePath.StartsWith(PcAudioResource.Root, StringComparison.Ordinal))
                        {
                            ServeAudio(e, environment, uri.AbsolutePath);
                            return;
                        }

                        Forbid(e, environment);
                    }
                    catch (Exception)
                    {
                        try
                        {
                            e.Response = environment.CreateWebResourceResponse(
                                null,
                                503,
                                "Service Unavailable",
                                "Content-Type: text/plain\r\nCache-Control: no-store");
                        }
                        catch (Exception)
                        {
                            // 窗口或 WebView2 内核释放期间忽略次生异常，防止未捕获异常逃出 COM 回调。
                        }
                    }
                };
            }
            _epoch = Guid.NewGuid();
#if DEBUG
            _endpoint = new PcLibraryEndpoint(_epoch, _catalog, _router is null ? null : _router.Dispatch, _lastPlayedLookup, _devOrigin, _quarantinedLookup);
#else
            _endpoint = new PcLibraryEndpoint(_epoch, _catalog, _router is null ? null : _router.Dispatch, _lastPlayedLookup, _quarantinedLookup);
#endif
            // 开机时平板服务会连续更新地址与状态。先稳定初始版本，再允许页面发书架请求。
            if (beforeFirstSnapshot is not null) await beforeFirstSnapshot();
            if (_closed) throw new OperationCanceledException();
            var initial = JsonSerializer.Serialize(new { epoch = _epoch, revision = RefreshRevision() });
#if DEBUG
            var contextCondition = _devOrigin is not null
                ? $"location.origin==={JsonSerializer.Serialize(_devOrigin)}"
                : "location.href==='https://paletale.local/index.html'";
#else
            const string contextCondition = "location.href==='https://paletale.local/index.html'";
#endif
            if (_contextScriptId is not null)
            {
                core.RemoveScriptToExecuteOnDocumentCreated(_contextScriptId);
                _contextScriptId = null;
            }
            _contextScriptId = await core.AddScriptToExecuteOnDocumentCreatedAsync(
                $"if(window===window.top&&{contextCondition}){{Object.defineProperty(window,'__paletaleContext',{{value:Object.freeze({initial}),writable:false,configurable:false}});Object.defineProperty(window,'__paletaleMode',{{value:'{(_router is null ? "library" : "shell")}',writable:false,configurable:false}});}}");
            if (needWireCore)
            {
                core.ContentLoading += (_, _) => { if (!_closed) _documentLoaded = true; };
                core.WebMessageReceived += async (_, e) =>
                {
                    if (_closed || !_documentLoaded || _endpoint is not { } endpoint) return;
                    var router = _router;
                    string? dropFolder = null;
                    if (router is not null && e.AdditionalObjects is { Count: > 0 } additionalObjects)
                    {
                        foreach (var obj in additionalObjects)
                        {
                            if (obj is CoreWebView2File file && !string.IsNullOrWhiteSpace(file.Path) && Directory.Exists(file.Path))
                            {
                                dropFolder = file.Path;
                                break;
                            }
                        }
                    }
                    try
                    {
                        string? response;
                        if (router is not null)
                        {
                            router.SetPendingHostDropFolder(dropFolder);
                            try
                            {
                                response = await endpoint.HandleAsync(e.Source, core.Source, RefreshRevision(), e.WebMessageAsJson);
                            }
                            finally
                            {
                                router.ClearPendingHostDropFolder();
                            }
                        }
                        else
                        {
                            response = await endpoint.HandleAsync(e.Source, core.Source, RefreshRevision(), e.WebMessageAsJson);
                        }
                        if (_closed || !_documentLoaded) return;
                        if (response is not null && IsAllowedDocumentSource(core.Source))
                            core.PostWebMessageAsJson(response);
                        // 先发送已执行请求的响应，再切换代次。旧信封永远不能在新 guard 中重放。
                        if (!_closed && IsAllowedDocumentSource(core.Source) && endpoint.NeedsEpochRotation && ReferenceEquals(_endpoint, endpoint))
                        {
                            var previousEpoch = _epoch;
                            _epoch = Guid.NewGuid();
#if DEBUG
                            _endpoint = new PcLibraryEndpoint(_epoch, _catalog, _router is null ? null : _router.Dispatch, _lastPlayedLookup, _devOrigin, _quarantinedLookup);
#else
                            _endpoint = new PcLibraryEndpoint(_epoch, _catalog, _router is null ? null : _router.Dispatch, _lastPlayedLookup, _quarantinedLookup);
#endif
                            core.PostWebMessageAsJson(JsonSerializer.Serialize(new { kind = "context-rotated", version = 1,
                                previousEpoch, epoch = _epoch, revision = RefreshRevision() }, _wireJson));
                        }
                        PublishSnapshot(force: true);
                    }
                    catch (Exception)
                    {
                        // 窗口关闭或内核释放期间忽略异步消息异常，防止未捕获异常逃出事件回调。
                    }
                };
                core.NavigationCompleted += (_, e) =>
                {
                    if (_closed) return;
                    if (_activeNavigationGeneration != _readyGeneration
                        || (_activeNavigationId is { } activeNavId && e.NavigationId != activeNavId))
                    {
                        return;
                    }
                    var currentReady = _ready;
                    if (e.IsSuccess && IsAllowedDocumentSource(core.Source))
                    {
                        _documentLoaded = true;
                        HideFailure();
                        currentReady.TrySetResult();
                        PublishSnapshot(force: true);
                    }
                    else
                    {
                        var reason = e.WebErrorStatus != CoreWebView2WebErrorStatus.Unknown
                            ? $"页面加载失败（{e.WebErrorStatus}）。已存进度不受影响。"
                            : "页面加载失败，请重试。已存进度不受影响。";
                        ShowFailure(reason);
                        currentReady.TrySetException(new InvalidOperationException("PC 页面加载失败。"));
                    }
                };
                core.ProcessFailed += (_, e) =>
                {
                    if (_closed) return;
                    _documentLoaded = false;
                    _coreReady = false;
                    _coreEventsWired = false;
                    _contextScriptId = null;
                    _activeNavigationId = null;
                    ShowFailure($"浏览器进程意外退出（{e.ProcessFailedKind}），请重试。已存进度不受影响。");
                    _ready.TrySetException(new InvalidOperationException("PC 浏览器进程失败。"));
                };
            }
            _coreReady = true;
            await ApplyEmulatedMotionAsync(core, _motion);
            core.Navigate(ActiveDocumentUri);
        }
        catch (Exception ex)
        {
            if (_closed)
            {
                startReady.TrySetCanceled();
            }
            else
            {
                startReady.TrySetException(ex);
                ShowFailure(FormatFailureReason(ex));
            }
            throw;
        }
    }

    private bool ServeBackdrop(CoreWebView2WebResourceRequestedEventArgs e, CoreWebView2Environment environment, Uri uri)
    {
        const string prefix = "/public-cover/";
        if (!uri.AbsolutePath.StartsWith(prefix, StringComparison.Ordinal)) return false;
        if (e.ResourceContext != CoreWebView2WebResourceContext.Image || e.Request.Method != "GET" ||
            uri.Query.Length != 0 || uri.Fragment.Length != 0)
        {
            Forbid(e, environment);
            return true;
        }

        var bytes = _router?.BackdropImage(uri.AbsolutePath[prefix.Length..]);
        e.Response = bytes is null
            ? environment.CreateWebResourceResponse(null, 404, "Not Found", "Content-Type: text/plain\r\nCache-Control: no-store")
            : environment.CreateWebResourceResponse(new MemoryStream(bytes, writable: false), 200, "OK",
                "Content-Type: image/jpeg\r\nX-Content-Type-Options: nosniff\r\nCache-Control: private, no-store");
        return true;
    }

    private bool ServeSeat(CoreWebView2WebResourceRequestedEventArgs e, CoreWebView2Environment environment, string path)
    {
        const string prefix = "/seat-image/";
        if (!path.StartsWith(prefix, StringComparison.Ordinal)) return false;
        var bytes = _router?.SeatImage(path[prefix.Length..]);
        e.Response = bytes is null
            ? environment.CreateWebResourceResponse(null, 404, "Not Found", "Content-Type: text/plain")
            : environment.CreateWebResourceResponse(new MemoryStream(bytes, writable: false), 200, "OK",
                "Content-Type: image/jpeg\r\nCache-Control: private, max-age=86400, immutable");
        return true;
    }

    // 私发窗里的卡面：只伺服当前可私发的那几张，同源、不可缓存太久（前进后卡片可能就不再可发了）。
    // 卡面：/card-image/ 只给当前可私发的那几张，/public-card-image/ 只给真正已公开的那几张。
    // 两者同源、都不允许跨会话缓存：卡片一旦不再可发/不再公开，下次请求就是 404，前端退回无图形态。
    private bool ServeCard(CoreWebView2WebResourceRequestedEventArgs e, CoreWebView2Environment environment, string path)
    {
        const string privatePrefix = "/card-image/";
        const string publicPrefix = "/public-card-image/";
        byte[]? bytes;
        if (path.StartsWith(privatePrefix, StringComparison.Ordinal))
        {
            bytes = _router?.CardImage(path[privatePrefix.Length..]);
        }
        else if (path.StartsWith(publicPrefix, StringComparison.Ordinal))
        {
            bytes = _router?.PublicCardImage(path[publicPrefix.Length..]);
        }
        else
        {
            return false;
        }
        if (bytes is null)
        {
            e.Response = environment.CreateWebResourceResponse(null, 404, "Not Found",
                "Content-Type: text/plain\r\nCache-Control: no-store");
            return true;
        }
        var type = bytes.Length > 2 && bytes[0] == 0xFF && bytes[1] == 0xD8 ? "image/jpeg"
            : bytes.Length > 8 && bytes[0] == 0x89 && bytes[1] == 0x50 ? "image/png"
            : "application/octet-stream";
        e.Response = environment.CreateWebResourceResponse(new MemoryStream(bytes, writable: false), 200, "OK",
            "Content-Type: " + type + "\r\nCache-Control: private, max-age=300, must-revalidate");
        return true;
    }

    // 导入向导只读预览图：分组首页、正在识别页、手册依据页、角色海报、卡片整版与单卡、刚建好的封面。
    // 只认 64 位十六进制令牌，不暴露本机磁盘路径。
    private bool ServeWizardImage(CoreWebView2WebResourceRequestedEventArgs e, CoreWebView2Environment environment, Uri uri)
    {
        const string prefix = "/wizard-image/";
        if (!uri.AbsolutePath.StartsWith(prefix, StringComparison.Ordinal)) return false;
        if (e.ResourceContext != CoreWebView2WebResourceContext.Image || e.Request.Method != "GET" ||
            uri.Query.Length != 0 || uri.Fragment.Length != 0)
        {
            Forbid(e, environment);
            return true;
        }

        var token = uri.AbsolutePath[prefix.Length..];
        if (_router is not { } router || token.Length != 64 || !token.All(c => c is (>= '0' and <= '9') or (>= 'a' and <= 'f')))
        {
            RespondWizardImage(e, environment, null);
        }
        else if (router.WizardImageIsSlow(token))
        {
            _ = ServeWizardFileAsync(e, environment, router, token);
        }
        else
        {
            RespondWizardImage(e, environment, router.WizardImage(token));
        }
        return true;
    }

    // PDF 一页要画几百毫秒，一次来七八张，放后台画，窗口不卡。
    private async Task ServeWizardFileAsync(CoreWebView2WebResourceRequestedEventArgs e, CoreWebView2Environment environment, PcShellCommandRouter router, string token)
    {
        using var deferral = e.GetDeferral();
        RespondWizardImage(e, environment, await Task.Run(() => router.WizardImage(token)));
    }

    private static void RespondWizardImage(CoreWebView2WebResourceRequestedEventArgs e, CoreWebView2Environment environment, byte[]? bytes)
    {
        e.Response = bytes is null
            ? environment.CreateWebResourceResponse(null, 404, "Not Found", "Content-Type: text/plain\r\nCache-Control: no-store")
            : environment.CreateWebResourceResponse(new MemoryStream(bytes, writable: false), 200, "OK",
                "Content-Type: image/jpeg\r\nX-Content-Type-Options: nosniff\r\nCache-Control: private, max-age=300, must-revalidate");
    }

    private void ServeAudio(CoreWebView2WebResourceRequestedEventArgs e, CoreWebView2Environment environment, string absolutePath)
    {
        var payload = _audio?.Invoke(absolutePath);
        if (payload is null)
        {
            e.Response = environment.CreateWebResourceResponse(null, 404, "Not Found", "Content-Type: text/plain");
            return;
        }

        var response = PcAudioResource.Build(payload, ReadRangeHeader(e.Request));
        var headers = new System.Text.StringBuilder();
        foreach (var (name, value) in response.Headers)
        {
            // Content-Length 交给 WebView2 按流长度自己算，免得两者对不上导致拖动失效。
            if (string.Equals(name, "Content-Length", StringComparison.OrdinalIgnoreCase)) continue;
            headers.Append(name).Append(": ").Append(value).Append("\r\n");
        }

        e.Response = environment.CreateWebResourceResponse(
            new MemoryStream(response.Body, writable: false),
            response.StatusCode, response.ReasonPhrase, headers.ToString());
    }

    /// <summary>
    /// 第三版设计稿 p02「打不开」的 WPF 原生兜底失败页：
    /// 浅色纸面底色（#dfe4dd）、左下对齐、标题「主持服务没起来」、真实失败原因说明，
    /// 以及「重试」「打开日志文件夹」「复制错误信息」三个操作按钮。
    /// </summary>
    private FrameworkElement CreateFailureView()
    {
        var song = new FontFamily("Noto Serif SC, Source Han Serif SC, Songti SC, STSong, SimSun");
        var hei = new FontFamily("Noto Sans SC, Microsoft YaHei, Segoe UI");

        var title = new TextBlock
        {
            Text = "主持服务没起来",
            FontFamily = song,
            FontSize = 54,
            FontWeight = FontWeights.Bold,
            Foreground = FailureFgBrush,
            TextWrapping = TextWrapping.Wrap,
            Margin = new Thickness(0, 0, 0, 20),
        };
        AutomationProperties.SetHeadingLevel(title, AutomationHeadingLevel.Level1);

        _failureMessage = new TextBlock
        {
            FontFamily = hei,
            FontSize = 19,
            LineHeight = 19 * 1.75,
            Foreground = FailureFg2Brush,
            TextWrapping = TextWrapping.Wrap,
            MaxWidth = 760,
            Text = _lastFailureText,
            Margin = new Thickness(0, 0, 0, 36),
        };

        _retryButton = new Button
        {
            Content = "重试",
            FontFamily = hei,
            FontSize = 17,
            FontWeight = FontWeights.SemiBold,
            Foreground = FailureBtnFgBrush,
            Background = FailureFgBrush,
            Padding = new Thickness(26, 14, 26, 14),
            Style = FailureButtonStyle(),
            Margin = new Thickness(0, 0, 18, 8),
            Cursor = Cursors.Hand,
        };
        AutomationProperties.SetName(_retryButton, "重试");
        _retryButton.Click += async (_, _) =>
        {
            try
            {
                await RetryInitializeAsync();
            }
            catch (Exception)
            {
                // 错误已在 RetryInitializeAsync 内转入失败页提示。
            }
        };

        _openLogsButton = new Button
        {
            Content = "打开日志文件夹",
            FontFamily = hei,
            FontSize = 16,
            FontWeight = FontWeights.Medium,
            Foreground = FailureFg2Brush,
            Background = Brushes.Transparent,
            Padding = new Thickness(4, 12, 4, 12),
            Style = FailureButtonStyle(),
            Margin = new Thickness(0, 0, 18, 8),
            Cursor = Cursors.Hand,
        };
        AutomationProperties.SetName(_openLogsButton, "打开日志文件夹");
        _openLogsButton.Click += (_, _) =>
        {
            PcShellCommandRouter.TryOpenLogsFolder(launcher: OpenLogsFolderOverrideForTest);
        };

        _copyErrorButton = new Button
        {
            Content = "复制错误信息",
            FontFamily = hei,
            FontSize = 16,
            FontWeight = FontWeights.Medium,
            Foreground = FailureFg2Brush,
            Background = Brushes.Transparent,
            Padding = new Thickness(4, 12, 4, 12),
            Style = FailureButtonStyle(),
            Margin = new Thickness(0, 0, 0, 8),
            Cursor = Cursors.Hand,
        };
        AutomationProperties.SetName(_copyErrorButton, "复制错误信息");
        _copyErrorButton.Click += (_, _) => TryCopyFailureError();

        var actions = new WrapPanel
        {
            Orientation = Orientation.Horizontal,
            HorizontalAlignment = HorizontalAlignment.Left,
        };
        actions.Children.Add(_retryButton);
        actions.Children.Add(_openLogsButton);
        actions.Children.Add(_copyErrorButton);

        _failureStatus = new TextBlock
        {
            FontFamily = hei,
            FontSize = 16,
            Foreground = FailureFg2Brush,
            TextWrapping = TextWrapping.Wrap,
            MaxWidth = 760,
            Margin = new Thickness(0, 14, 0, 0),
            Visibility = Visibility.Collapsed,
        };
        AutomationProperties.SetLiveSetting(_failureStatus, AutomationLiveSetting.Polite);

        _failureBody.Orientation = Orientation.Vertical;
        _failureBody.HorizontalAlignment = HorizontalAlignment.Left;
        _failureBody.VerticalAlignment = VerticalAlignment.Bottom;
        _failureBody.MaxWidth = 760;
        _failureBody.Children.Add(title);
        _failureBody.Children.Add(_failureMessage);
        _failureBody.Children.Add(actions);
        _failureBody.Children.Add(_failureStatus);

        _failureView.Background = FailureBgBrush;
        _failureView.Children.Add(_failureBody);
        _failureView.Focusable = true;

        AutomationProperties.SetName(_failureView, "主持服务没起来");
        AutomationProperties.SetLiveSetting(_failureView, AutomationLiveSetting.Assertive);
        _failureView.SizeChanged += (_, _) => ApplyFailurePadding();
        ApplyFailurePadding();
        return _failureView;
    }

    /// <summary>圆角、无边框；系统默认的悬停会换成浅蓝底，把「重试」的浅色字盖掉。</summary>
    private static Style FailureButtonStyle()
    {
        var face = new FrameworkElementFactory(typeof(Border));
        face.SetValue(Border.CornerRadiusProperty, new CornerRadius(14));
        face.SetValue(Border.BackgroundProperty, new TemplateBindingExtension(Control.BackgroundProperty));
        face.SetValue(Border.PaddingProperty, new TemplateBindingExtension(Control.PaddingProperty));
        face.AppendChild(new FrameworkElementFactory(typeof(ContentPresenter)));
        var style = new Style(typeof(Button));
        style.Setters.Add(new Setter(Control.TemplateProperty, new ControlTemplate(typeof(Button)) { VisualTree = face }));
        foreach (var (property, value, opacity) in new[] { (UIElement.IsMouseOverProperty, true, 0.8), (UIElement.IsEnabledProperty, false, 0.5) })
            style.Triggers.Add(new Trigger { Property = property, Value = value, Setters = { new Setter(UIElement.OpacityProperty, opacity) } });
        return style;
    }

    internal bool TryCopyFailureError()
    {
        try
        {
            var payload = string.IsNullOrWhiteSpace(_lastFailureText) ? DefaultFailureText : _lastFailureText;
            if (ClipboardWriterOverrideForTest is not null)
                ClipboardWriterOverrideForTest(payload);
            else
                Clipboard.SetText(payload);

            if (_copyErrorButton is not null)
            {
                _copyErrorButton.Content = "复制好了";
                AutomationProperties.SetName(_copyErrorButton, "复制好了");
            }
            return true;
        }
        catch (Exception)
        {
            return false;
        }
    }

    private void ResetCopyErrorButton()
    {
        if (_copyErrorButton is not null)
        {
            _copyErrorButton.Content = "复制错误信息";
            AutomationProperties.SetName(_copyErrorButton, "复制错误信息");
        }
    }

    private static string FormatFailureReason(Exception ex)
    {
        if (ex is WebView2RuntimeNotFoundException)
            return "这台电脑缺少 Microsoft Edge WebView2 Runtime，装好后再重试。已存进度不受影响。";
        var message = ex.Message?.Trim();
        if (string.IsNullOrWhiteSpace(message)) return DefaultFailureText;
        if (message.Contains("进度", StringComparison.Ordinal)) return message;
        var needsStop = message[^1] is not ('。' or '！' or '？' or '.' or '!' or '?');
        return $"{message}{(needsStop ? "。" : "")}已存进度不受影响。";
    }

    /// <summary>第三版 p02 宽窗左/底 96px，窄窗（&lt;1180px）左 36px、底 60px。</summary>
    private void ApplyFailurePadding() => ApplyFailurePadding(_failureView.ActualWidth);

    internal void ApplyFailurePadding(double width)
    {
        var narrow = width is > 0 and < 1180;
        var side = narrow ? FailureNarrowPadding : FailureWidePadding;
        var bottom = narrow ? FailureNarrowBottomPadding : FailureWideBottomPadding;
        _failureBody.Margin = new Thickness(side, 72, side, bottom);
    }

    private void SetRetryUiState(bool busy, string? statusText)
    {
        if (_retryButton is not null)
        {
            _retryButton.IsEnabled = !busy;
            _retryButton.Content = busy ? "正在重试…" : "重试";
        }
        if (_failureStatus is not null)
        {
            _failureStatus.Text = statusText ?? "";
            _failureStatus.Visibility = string.IsNullOrWhiteSpace(statusText) ? Visibility.Collapsed : Visibility.Visible;
        }
    }

    private void HideFailure()
    {
        HasInitializationError = false;
        _fallbackChrome.Visibility = Visibility.Collapsed;
        _failureView.Visibility = Visibility.Collapsed;
        Browser.Visibility = Visibility.Visible;
    }

    private void ShowFailure(string? reason = null)
    {
        if (!string.IsNullOrWhiteSpace(reason))
        {
            _lastFailureText = reason.Trim();
            if (_failureMessage is not null)
                _failureMessage.Text = _lastFailureText;
        }
        ResetCopyErrorButton();
        HasInitializationError = true;
        _fallbackChrome.Visibility = Visibility.Visible;
        Browser.Visibility = Visibility.Collapsed;
        _failureView.Visibility = Visibility.Visible;
        _failureView.Focus();
    }
}
