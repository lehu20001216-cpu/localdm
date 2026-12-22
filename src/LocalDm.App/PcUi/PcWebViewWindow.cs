using System.Collections.Specialized;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Documents;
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
    private readonly Func<string, PcAudioPayload?>? _audio;
    private PcLibraryEndpoint? _endpoint;
    /// <summary>设计终稿 .bt0.no 的 WPF 等效失败页：左对齐、标题 56、正文 22/1.9、命令等宽，补充原生重试入口。</summary>
    private readonly Grid _failureView = new();
    private readonly StackPanel _failureBody = new();
    private Button? _retryButton;
    private TextBlock? _failureStatus;
    private const double FailureWidePadding = 96;
    private const double FailureNarrowPadding = 40;
    private TaskCompletionSource _ready = CreateReadySource();
    private long _readyGeneration;
    private long _activeNavigationGeneration;
    private ulong? _activeNavigationId;
    private Task? _initialization;
    private Func<Task>? _beforeFirstSnapshot;
    internal Func<Func<Task>?, Task>? InitializeCoreOverrideForTest { get; set; }
    internal long CurrentReadyGenerationForTest => _readyGeneration;
    internal Visibility FailureViewVisibilityForTest => _failureView.Visibility;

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
        _fallbackChrome = new DockPanel { Background = ThemeBrush("Paper"), LastChildFill = true, Visibility = Visibility.Collapsed, Height = 32 };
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
            Foreground = ThemeBrush("Ink"),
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
            Foreground = ThemeBrush("InkSoft"),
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
        ShowFailure();
        _ready.TrySetException(new InvalidOperationException("PC 页面加载失败。"));
    }

    internal void SimulateProcessFailedForTest(long? expectedGeneration = null)
    {
        if (expectedGeneration is { } gen && gen != _readyGeneration) return;
        _documentLoaded = false;
        _coreReady = false;
        _coreEventsWired = false;
        _contextScriptId = null;
        ShowFailure();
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
        SetRetryUiState(busy: true, statusText: "正在重新初始化 PC 界面…");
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
                SetRetryUiState(busy: false, statusText: "重试未成功，请确认 WebView2 与前端资源后重试。");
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
                ShowFailure();
                SetRetryUiState(busy: false, statusText: "重试未成功，请确认 WebView2 与前端资源后重试。");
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
            _endpoint = new PcLibraryEndpoint(_epoch, _catalog, _router is null ? null : _router.Dispatch, _lastPlayedLookup, _devOrigin);
#else
            _endpoint = new PcLibraryEndpoint(_epoch, _catalog, _router is null ? null : _router.Dispatch, _lastPlayedLookup);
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
                            _endpoint = new PcLibraryEndpoint(_epoch, _catalog, _router is null ? null : _router.Dispatch, _lastPlayedLookup, _devOrigin);
#else
                            _endpoint = new PcLibraryEndpoint(_epoch, _catalog, _router is null ? null : _router.Dispatch, _lastPlayedLookup);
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
                        ShowFailure();
                        currentReady.TrySetException(new InvalidOperationException("PC 页面加载失败。"));
                    }
                };
                core.ProcessFailed += (_, _) =>
                {
                    if (_closed) return;
                    _documentLoaded = false;
                    _coreReady = false;
                    _coreEventsWired = false;
                    _contextScriptId = null;
                    _activeNavigationId = null;
                    ShowFailure();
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
                ShowFailure();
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
    /// 设计终稿（第二版-电脑全部.html:453 boot() 失败分支 + :221-222 .bt0.no 规则）的等效实现：
    /// 左上对齐、左右 96px、段间距 22px；标题 56/600、正文 22/1.9 且最宽 900px、命令 20px 等宽。
    /// 终稿无 letter-spacing 的 WPF 对应物、TextBlock 无文本选择，故命令另以 HelpText 暴露给读屏与复制。
    /// </summary>
    private FrameworkElement CreateFailureView()
    {
        var song = new FontFamily("Noto Serif SC, Source Han Serif SC, Songti SC, STSong, SimSun");
        var mono = new FontFamily("Cascadia Code, Consolas, Courier New");

        var title = new TextBlock
        {
            Text = "无法启动 PC 界面",
            FontFamily = song,
            FontSize = 56,
            FontWeight = FontWeights.SemiBold,
            Foreground = ThemeBrush("Ink"),
            TextWrapping = TextWrapping.Wrap,
            Margin = new Thickness(0, 0, 0, 22),
        };
        AutomationProperties.SetHeadingLevel(title, AutomationHeadingLevel.Level1);

        var first = new TextBlock
        {
            FontFamily = song,
            FontSize = 22,
            LineHeight = 22 * 1.9,
            Foreground = ThemeBrush("InkSoft"),
            TextWrapping = TextWrapping.Wrap,
            MaxWidth = 900,
            Text = "请确认 Microsoft Edge WebView2 Evergreen Runtime 已安装，并重新安装或构建 PC 前端资源。不会回退到模拟界面。",
            Margin = new Thickness(0, 0, 0, 22),
        };

        var second = new TextBlock
        {
            FontFamily = song,
            FontSize = 22,
            LineHeight = 22 * 1.9,
            Foreground = ThemeBrush("InkSoft"),
            TextWrapping = TextWrapping.Wrap,
            MaxWidth = 900,
        };
        second.Inlines.Add(new Run("需要恢复旧版界面时，关闭本窗口并用 "));
        second.Inlines.Add(new Run("LocalDm.exe --legacy-wpf")
        {
            FontFamily = mono,
            FontSize = 20,
            Foreground = ThemeBrush("Ink"),
        });
        second.Inlines.Add(new Run(" 重新启动。"));
        AutomationProperties.SetHelpText(second, "LocalDm.exe --legacy-wpf");

        _retryButton = new Button
        {
            Content = "重试启动",
            FontFamily = song,
            FontSize = 18,
            FontWeight = FontWeights.SemiBold,
            Foreground = ThemeBrush("Ink"),
            Background = Brushes.Transparent,
            BorderBrush = ThemeBrush("InkSoft"),
            BorderThickness = new Thickness(1),
            Padding = new Thickness(28, 10, 28, 10),
            HorizontalAlignment = HorizontalAlignment.Left,
            Margin = new Thickness(0, 28, 0, 0),
            Cursor = Cursors.Hand,
        };
        AutomationProperties.SetName(_retryButton, "重试启动");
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

        _failureStatus = new TextBlock
        {
            FontFamily = song,
            FontSize = 18,
            Foreground = ThemeBrush("InkSoft"),
            TextWrapping = TextWrapping.Wrap,
            MaxWidth = 900,
            Margin = new Thickness(0, 14, 0, 0),
            Visibility = Visibility.Collapsed,
        };
        AutomationProperties.SetLiveSetting(_failureStatus, AutomationLiveSetting.Polite);

        _failureBody.Orientation = Orientation.Vertical;
        _failureBody.HorizontalAlignment = HorizontalAlignment.Left;
        _failureBody.Margin = new Thickness(FailureWidePadding, 0, FailureWidePadding, 0);
        _failureBody.Children.Add(title);
        _failureBody.Children.Add(first);
        _failureBody.Children.Add(second);
        _failureBody.Children.Add(_retryButton);
        _failureBody.Children.Add(_failureStatus);

        // 原稿 :17–19 的两层静态环境光。未选本遵循 V5，宿主主题缺失时仍有完整的夜间底色。
        var day = ThemeBrush("Paper") is SolidColorBrush paper
            && paper.Color.R + paper.Color.G + paper.Color.B > 3 * 127;
        var palette = day ? AtmosphereTokens.Light : AtmosphereTokens.Dark;
        var glow = (Color)ColorConverter.ConvertFromString(palette.High);
        var strength = day ? .15 : .72;
        _failureView.Background = new SolidColorBrush((Color)ColorConverter.ConvertFromString(palette.Bg));
        _failureView.Children.Add(FailureLight(glow, new Point(.04, 1), .40, .60, strength * .42));
        _failureView.Children.Add(FailureLight(glow, new Point(.62, .34), .58, .78, strength));

        // 终稿 .bt0.no 是 place-items:start + align-content:center：整块水平靠左、垂直居中。
        _failureBody.VerticalAlignment = VerticalAlignment.Center;
        _failureView.Children.Add(_failureBody);
        _failureView.Focusable = true;

        AutomationProperties.SetName(_failureView, "无法启动 PC 界面");
        AutomationProperties.SetLiveSetting(_failureView, AutomationLiveSetting.Assertive);
        _failureView.SizeChanged += (_, _) => ApplyFailurePadding();
        ApplyFailurePadding();
        return _failureView;
    }

    private static Border FailureLight(Color glow, Point center, double rx, double ry, double strength)
    {
        var edge = glow;
        edge.A = 0;
        var light = new RadialGradientBrush(glow, edge)
        {
            Center = center,
            GradientOrigin = center,
            RadiusX = rx,
            RadiusY = ry,
            Opacity = strength,
        };
        light.Freeze();
        return new Border { Background = light, Focusable = false, IsHitTestVisible = false };
    }

    /// <summary>终稿是 1600 宽画布定值 96px；窄窗按同一视觉尺度降到 40px，避免正文被挤成一列两三个字。</summary>
    private void ApplyFailurePadding() => ApplyFailurePadding(_failureView.ActualWidth);

    internal void ApplyFailurePadding(double width)
    {
        var pad = width is > 0 and < 1100 ? FailureNarrowPadding : FailureWidePadding;
        _failureBody.Margin = new Thickness(pad, 24, pad, 24);
    }

    /// <summary>优先用宿主主题；词典缺失时回退到设计终稿色值，保证失败页始终可读。</summary>
    private Brush ThemeBrush(string key) =>
        TryFindResource(key) as Brush ?? key switch
        {
            "Ink" => new SolidColorBrush(Color.FromRgb(0xF4, 0xEC, 0xE1)),
            "InkSoft" => new SolidColorBrush(Color.FromRgb(0xBD, 0xB0, 0xA5)),
            _ => new SolidColorBrush(Color.FromRgb(0x09, 0x0C, 0x0B)),
        };

    private void SetRetryUiState(bool busy, string? statusText)
    {
        if (_retryButton is not null)
        {
            _retryButton.IsEnabled = !busy;
            _retryButton.Content = busy ? "正在重试…" : "重试启动";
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

    private void ShowFailure()
    {
        HasInitializationError = true;
        _fallbackChrome.Visibility = Visibility.Visible;
        Browser.Visibility = Visibility.Collapsed;
        _failureView.Visibility = Visibility.Visible;
        _failureView.Focus();
    }
}
