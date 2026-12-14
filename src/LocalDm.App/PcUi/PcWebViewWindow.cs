using System.Collections.Specialized;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Interop;
using System.Windows.Media;
using System.Windows.Shell;
using System.Windows.Threading;
using LocalDm.App.ViewModels;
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
    private readonly TextBlock _diagnostic = new() { TextWrapping = TextWrapping.Wrap, Margin = new Thickness(24) };
    private readonly TaskCompletionSource _ready = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private Task? _initialization;
    private bool _closed;
    private bool _navigationStarted;
    private bool _documentLoaded;
    private bool _motion = true;
    private bool _coreReady;
    private PcShellCommandRouter? _router;
    private PcSnapshotCoalescer? _coalescer;
    private readonly DispatcherTimer _updates = new() { Interval = TimeSpan.FromMilliseconds(500) };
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
        _fallbackChrome = new DockPanel { Background = Brushes.WhiteSmoke, LastChildFill = true, Visibility = Visibility.Collapsed, Height = 32 };
        var controls = new StackPanel { Orientation = Orientation.Horizontal };
        DockPanel.SetDock(controls, Dock.Right);
        AddChromeButton(controls, "—", "最小化", () => WindowState = WindowState.Minimized);
        AddChromeButton(controls, "□", "最大化或还原", ToggleMaximize);
        AddChromeButton(controls, "×", "关闭", Close);
        _fallbackChrome.Children.Add(controls);
        var menu = new Button { Content = "绘合 Paletale", Padding = new Thickness(12, 0, 12, 0), HorizontalAlignment = HorizontalAlignment.Left };
        WindowChrome.SetIsHitTestVisibleInChrome(menu, true);
        menu.Click += (_, _) => SystemCommands.ShowSystemMenu(this, menu.PointToScreen(new Point(0, menu.ActualHeight)));
        _fallbackChrome.Children.Add(menu);
        root.Children.Add(_fallbackChrome);
        var body = new Grid();
        body.Children.Add(Browser);
        body.Children.Add(_diagnostic);
        _diagnostic.Visibility = Visibility.Collapsed;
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
            _updates.Stop();
            _coalescer?.Dispose();
            _coalescer = null;
            _ready.TrySetCanceled();
            Browser.Dispose();
        };
        _updates.Tick += (_, _) => _coalescer?.ScheduleThrottled();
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

    // 无边框窗口最大化默认铺满整块屏幕并盖到任务栏下面；改成所在显示器的工作区。
    private static IntPtr ClampMaximizeToWorkArea(IntPtr hwnd, int msg, IntPtr wParam, IntPtr lParam, ref bool handled)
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

            var mmi = Marshal.PtrToStructure<NativeMonitor.MinMaxInfo>(lParam);
            mmi.MaxPosition = new NativeMonitor.Pt { X = info.Work.Left - info.Monitor.Left, Y = info.Work.Top - info.Monitor.Top };
            mmi.MaxSize = new NativeMonitor.Pt { X = workWidth, Y = workHeight };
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

    private static void AddChromeButton(Panel parent, string text, string name, Action action)
    {
        var button = new Button { Content = text, Width = 46, Height = 32, ToolTip = name };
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
        PropertyChangedEventHandler onChange = (_, e) => _coalescer?.NotifyChange(e.PropertyName);
        NotifyCollectionChangedEventHandler onMessagesChanged = (_, _) => _coalescer?.NotifyChange("Messages");
        shell.PropertyChanged += onChange;
        shell.Host.PropertyChanged += onChange;
        shell.Host.Messages.CollectionChanged += onMessagesChanged;
        shell.Host.Session.PropertyChanged += onChange;
        shell.Setup.PropertyChanged += onChange;
        shell.Library.PropertyChanged += onChange;
        if (shell.Library.Tablet is INotifyPropertyChanged tablet) tablet.PropertyChanged += onChange;
        PropertyChangedEventHandler onShellImportChanged = (_, e) =>
        {
            if (e.PropertyName == nameof(ShellViewModel.Import) && shell.Import is INotifyPropertyChanged imp)
                imp.PropertyChanged += onChange;
        };
        shell.PropertyChanged += onShellImportChanged;
        Closed += (_, _) =>
        {
            shell.PropertyChanged -= onChange;
            shell.PropertyChanged -= onShellImportChanged;
            shell.Host.PropertyChanged -= onChange;
            shell.Host.Messages.CollectionChanged -= onMessagesChanged;
            shell.Host.Session.PropertyChanged -= onChange;
            shell.Setup.PropertyChanged -= onChange;
            shell.Library.PropertyChanged -= onChange;
            if (shell.Library.Tablet is INotifyPropertyChanged t) t.PropertyChanged -= onChange;
        };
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

    public Task InitializeBrowserAsync() => _initialization ??= InitializeCoreAsync();

    private async Task InitializeCoreAsync()
    {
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
            core.NavigationStarting += (_, e) =>
            {
#if DEBUG
                if (_devUri is not null)
                {
                    if (!IsAllowedDocumentSource(e.Uri)) { e.Cancel = true; return; }
                    _navigationStarted = true;
                    return;
                }
#endif
                // Only one top-level load for this endpoint lifetime; reload requires a fresh window/epoch.
                if (_navigationStarted || !string.Equals(e.Uri, PcIpcGuard.DocumentUri, StringComparison.Ordinal)) { e.Cancel = true; return; }
                _navigationStarted = true;
            };
            core.FrameNavigationStarting += (_, e) => e.Cancel = true;
            core.NewWindowRequested += (_, e) => e.Handled = true;
            core.PermissionRequested += (_, e) => e.State = CoreWebView2PermissionState.Deny;
            core.DownloadStarting += (_, e) => { e.Cancel = true; e.Handled = true; };
            core.AddWebResourceRequestedFilter("*", CoreWebView2WebResourceContext.All, CoreWebView2WebResourceRequestSourceKinds.All);
            core.WebResourceRequested += (_, e) =>
            {
                if (!Uri.TryCreate(e.Request.Uri, UriKind.Absolute, out var uri))
                {
                    Forbid(e, environment);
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
                if (PcStaticAsset.Resolve(_assets, uri.AbsolutePath) is { } asset)
                {
                    e.Response = environment.CreateWebResourceResponse(
                        new MemoryStream(File.ReadAllBytes(asset.FilePath), writable: false), 200, "OK",
                        "Content-Type: " + asset.ContentType);
                    return;
                }

                // 本局玩家原声 / 刚录好的听写片段：同源、按需切片，不经过快照 JSON。
                if (uri.AbsolutePath.StartsWith(PcAudioResource.Root, StringComparison.Ordinal))
                {
                    ServeAudio(e, environment, uri.AbsolutePath);
                    return;
                }

                Forbid(e, environment);
            };
            _epoch = Guid.NewGuid();
#if DEBUG
            _endpoint = new PcLibraryEndpoint(_epoch, _catalog, _router is null ? null : _router.Dispatch, _lastPlayedLookup, _devOrigin);
#else
            _endpoint = new PcLibraryEndpoint(_epoch, _catalog, _router is null ? null : _router.Dispatch, _lastPlayedLookup);
#endif
            var initial = JsonSerializer.Serialize(new { epoch = _epoch, revision = RefreshRevision() });
#if DEBUG
            var contextCondition = _devOrigin is not null
                ? $"location.origin==={JsonSerializer.Serialize(_devOrigin)}"
                : "location.href==='https://paletale.local/index.html'";
#else
            const string contextCondition = "location.href==='https://paletale.local/index.html'";
#endif
            await core.AddScriptToExecuteOnDocumentCreatedAsync(
                $"if(window===window.top&&{contextCondition}){{Object.defineProperty(window,'__paletaleContext',{{value:Object.freeze({initial}),writable:false,configurable:false}});Object.defineProperty(window,'__paletaleMode',{{value:'{(_router is null ? "library" : "shell")}',writable:false,configurable:false}});}}");
            core.ContentLoading += (_, _) => { if (!_closed) _documentLoaded = true; };
            core.WebMessageReceived += (_, e) =>
            {
                if (_closed || !_documentLoaded || _endpoint is null) return;
                var response = _endpoint.Handle(e.Source, core.Source, RefreshRevision(), e.WebMessageAsJson);
                if (response is not null && !_closed && IsAllowedDocumentSource(core.Source))
                    core.PostWebMessageAsJson(response);
                // 先发送已执行请求的响应，再切换代次。旧信封永远不能在新 guard 中重放。
                if (!_closed && IsAllowedDocumentSource(core.Source) && _endpoint.NeedsEpochRotation)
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
            };
            core.NavigationCompleted += (_, e) =>
            {
                if (_closed) return;
                if (e.IsSuccess && IsAllowedDocumentSource(core.Source))
                { _documentLoaded = true; _ready.TrySetResult(); PublishSnapshot(force: true); if (_router is not null) _updates.Start(); }
                else
                { ShowFailure(); _ready.TrySetException(new InvalidOperationException("PC 页面加载失败。")); }
            };
            core.ProcessFailed += (_, _) => { _documentLoaded = false; _updates.Stop(); ShowFailure(); _ready.TrySetException(new InvalidOperationException("PC 浏览器进程失败。")); };
            _coreReady = true;
            await ApplyEmulatedMotionAsync(core, _motion);
            core.Navigate(ActiveDocumentUri);
        }
        catch
        {
            if (!_closed) ShowFailure();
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

    private void ShowFailure()
    {
        HasInitializationError = true;
        _fallbackChrome.Visibility = Visibility.Visible;
        Browser.Visibility = Visibility.Collapsed;
        _diagnostic.Text = "无法启动 PC 界面。请确认 Microsoft Edge WebView2 Evergreen Runtime 已安装，并重新安装或构建 PC 前端资源。不会回退到模拟界面。需要恢复旧版界面时，关闭本窗口并用 LocalDm.exe --legacy-wpf 重新启动。";
        _diagnostic.Visibility = Visibility.Visible;
    }
}
