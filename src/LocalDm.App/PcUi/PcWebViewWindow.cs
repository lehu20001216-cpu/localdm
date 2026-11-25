using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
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
    private PcLibraryEndpoint? _endpoint;
    private readonly TextBlock _diagnostic = new() { TextWrapping = TextWrapping.Wrap, Margin = new Thickness(24) };
    private readonly TaskCompletionSource _ready = new(TaskCreationOptions.RunContinuationsAsynchronously);
    private Task? _initialization;
    private bool _closed;
    private bool _navigationStarted;
    private bool _documentLoaded;
    private PcShellCommandRouter? _router;
    private readonly DispatcherTimer _updates = new() { Interval = TimeSpan.FromMilliseconds(250) };
    private readonly JsonSerializerOptions _wireJson = new(JsonSerializerDefaults.Web);
    private Guid _epoch;
    private long _snapshotRevision;
    private string? _lastSnapshot;
    private DateTime _lastPublished;
    private Action<double>? _persistZoom;

    public WebView2 Browser { get; } = new();
    public bool HasInitializationError { get; private set; }
    public Task DocumentReady => _ready.Task;

    public PcWebViewWindow(string assets, string profile, Func<IReadOnlyList<LibraryPackageRow>> catalog, Func<long> revision)
    {
        _assets = Path.GetFullPath(assets);
        _profile = Path.GetFullPath(profile);
        _catalog = catalog;
        _revision = revision;
        Title = "绘合 Paletale";
        Width = 1200; Height = 800; MinWidth = 320; MinHeight = 220;
        WindowStyle = WindowStyle.None;
        ResizeMode = ResizeMode.CanResize;
        Background = Brushes.White;
        WindowChrome.SetWindowChrome(this, new WindowChrome
        {
            CaptionHeight = 32, ResizeBorderThickness = new Thickness(6),
            GlassFrameThickness = new Thickness(0), CornerRadius = new CornerRadius(0)
        });
        var root = new Grid();
        root.RowDefinitions.Add(new RowDefinition { Height = new GridLength(32) });
        root.RowDefinitions.Add(new RowDefinition());
        var chrome = new DockPanel { Background = Brushes.WhiteSmoke, LastChildFill = true };
        var controls = new StackPanel { Orientation = Orientation.Horizontal };
        DockPanel.SetDock(controls, Dock.Right);
        AddChromeButton(controls, "—", "最小化", () => WindowState = WindowState.Minimized);
        AddChromeButton(controls, "□", "最大化或还原", ToggleMaximize);
        AddChromeButton(controls, "×", "关闭", Close);
        chrome.Children.Add(controls);
        var menu = new Button { Content = "绘合 Paletale", Padding = new Thickness(12, 0, 12, 0), HorizontalAlignment = HorizontalAlignment.Left };
        WindowChrome.SetIsHitTestVisibleInChrome(menu, true);
        menu.Click += (_, _) => SystemCommands.ShowSystemMenu(this, menu.PointToScreen(new Point(0, menu.ActualHeight)));
        chrome.Children.Add(menu);
        root.Children.Add(chrome);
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
        Closed += (_, _) => { _closed = true; _updates.Stop(); _ready.TrySetCanceled(); Browser.Dispose(); };
        _updates.Tick += (_, _) => PublishSnapshot();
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

    public void AttachShell(ShellViewModel shell, Action<double>? persistZoom = null)
    {
        if (_initialization is not null || _router is not null) throw new InvalidOperationException("必须在加载前接入宿主。");
        _persistZoom = persistZoom;
        _router = new PcShellCommandRouter(shell, this, HandleWindowCommand);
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
            default: return false;
        }
    }
    private long RefreshRevision()
    {
        if (_router is null) return _revision();
        var json = JsonSerializer.Serialize(_router.Snapshot(), _wireJson);
        if (!string.Equals(_lastSnapshot, json, StringComparison.Ordinal))
        {
            _lastSnapshot = json; _snapshotRevision++;
        }
        return _snapshotRevision;
    }
    private void PublishSnapshot(bool force = false)
    {
        if (_router is null || !_documentLoaded || _closed || Browser.CoreWebView2 is not { } core ||
            core.Source != PcIpcGuard.DocumentUri) return;
        var before = _snapshotRevision;
        var revision = RefreshRevision();
        if (!force && revision == before && DateTime.UtcNow - _lastPublished < TimeSpan.FromSeconds(1)) return;
        using var data = JsonDocument.Parse(_lastSnapshot!);
        core.PostWebMessageAsJson(JsonSerializer.Serialize(new { kind = "snapshot", version = 1,
            epoch = _epoch, revision, data = data.RootElement }, _wireJson));
        _lastPublished = DateTime.UtcNow;
    }

    public Task InitializeBrowserAsync() => _initialization ??= InitializeCoreAsync();

    private async Task InitializeCoreAsync()
    {
        try
        {
            if (!File.Exists(Path.Combine(_assets, "index.html")))
                throw new FileNotFoundException("缺少 PC 前端构建资源，请重新构建或安装程序。");
            var environment = await CoreWebView2Environment.CreateAsync(null, _profile);
            if (_closed) throw new OperationCanceledException();
            await Browser.EnsureCoreWebView2Async(environment);
            if (_closed) throw new OperationCanceledException();
            var core = Browser.CoreWebView2!;
            core.Settings.AreHostObjectsAllowed = false;
            core.Settings.AreDevToolsEnabled = false;
            core.Settings.AreDefaultContextMenusEnabled = false;
            core.Settings.AreBrowserAcceleratorKeysEnabled = false;
            core.Settings.IsStatusBarEnabled = false;
            core.Settings.IsWebMessageEnabled = true;
            core.SetVirtualHostNameToFolderMapping("paletale.local", _assets, CoreWebView2HostResourceAccessKind.Deny);
            core.NavigationStarting += (_, e) =>
            {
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
                if (!Uri.TryCreate(e.Request.Uri, UriKind.Absolute, out var uri) ||
                    uri.Scheme != "https" || uri.Host != "paletale.local" || !uri.IsDefaultPort ||
                    uri.UserInfo.Length != 0 || uri.Query.Length != 0 ||
                    !(uri.AbsolutePath == "/index.html" || uri.AbsolutePath.StartsWith("/assets/", StringComparison.Ordinal)))
                    e.Response = environment.CreateWebResourceResponse(null, 403, "Forbidden", "Content-Type: text/plain");
            };
            _epoch = Guid.NewGuid();
            _endpoint = new PcLibraryEndpoint(_epoch, _catalog, _router is null ? null : _router.Dispatch);
            var initial = JsonSerializer.Serialize(new { epoch = _epoch, revision = RefreshRevision() });
            await core.AddScriptToExecuteOnDocumentCreatedAsync(
                "if(window===window.top&&location.href==='https://paletale.local/index.html'){Object.defineProperty(window,'__paletaleContext',{value:Object.freeze(" + initial + "),writable:false,configurable:false});Object.defineProperty(window,'__paletaleMode',{value:'" + (_router is null ? "library" : "shell") + "',writable:false,configurable:false});}");
            core.ContentLoading += (_, _) => { if (!_closed) _documentLoaded = true; };
            core.WebMessageReceived += (_, e) =>
            {
                if (_closed || !_documentLoaded || _endpoint is null) return;
                var response = _endpoint.Handle(e.Source, core.Source, RefreshRevision(), e.WebMessageAsJson);
                if (response is not null && !_closed && core.Source == PcIpcGuard.DocumentUri)
                    core.PostWebMessageAsJson(response);
                PublishSnapshot(force: true);
            };
            core.NavigationCompleted += (_, e) =>
            {
                if (_closed) return;
                if (e.IsSuccess && core.Source == PcIpcGuard.DocumentUri)
                { _documentLoaded = true; _ready.TrySetResult(); PublishSnapshot(force: true); if (_router is not null) _updates.Start(); }
                else
                { ShowFailure(); _ready.TrySetException(new InvalidOperationException("PC 页面加载失败。")); }
            };
            core.ProcessFailed += (_, _) => { _documentLoaded = false; _updates.Stop(); ShowFailure(); _ready.TrySetException(new InvalidOperationException("PC 浏览器进程失败。")); };
            core.Navigate(PcIpcGuard.DocumentUri);
        }
        catch
        {
            if (!_closed) ShowFailure();
            throw;
        }
    }

    private void ShowFailure()
    {
        HasInitializationError = true;
        Browser.Visibility = Visibility.Collapsed;
        _diagnostic.Text = "无法启动 PC 界面。请确认 Microsoft Edge WebView2 Evergreen Runtime 已安装，并重新安装或构建 PC 前端资源。不会回退到模拟界面。需要恢复旧版界面时，关闭本窗口并用 LocalDm.exe --legacy-wpf 重新启动。";
        _diagnostic.Visibility = Visibility.Visible;
    }
}
