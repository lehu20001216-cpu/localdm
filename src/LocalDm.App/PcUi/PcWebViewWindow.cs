using System.IO;
using System.Text.Json;
using System.Windows;
using System.Windows.Controls;
using System.Windows.Input;
using System.Windows.Media;
using System.Windows.Shell;
using LocalDm.App.ViewModels;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.Wpf;

namespace LocalDm.App.PcUi;

/// <summary>Actual local WebView2 window. Currently hosts the read-only migration slice;
/// not yet registered as the application's default startup window.</summary>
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
        Closed += (_, _) => { _closed = true; _ready.TrySetCanceled(); Browser.Dispose(); };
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
            var epoch = Guid.NewGuid();
            _endpoint = new PcLibraryEndpoint(epoch, _catalog);
            var initial = JsonSerializer.Serialize(new { epoch, revision = _revision() });
            await core.AddScriptToExecuteOnDocumentCreatedAsync(
                "if(window===window.top&&location.href==='https://paletale.local/index.html'){Object.defineProperty(window,'__paletaleContext',{value:Object.freeze(" + initial + "),writable:false,configurable:false});}");
            core.WebMessageReceived += (_, e) =>
            {
                if (_closed || !_documentLoaded || _endpoint is null) return;
                var response = _endpoint.Handle(e.Source, core.Source, _revision(), e.WebMessageAsJson);
                if (response is not null && !_closed && core.Source == PcIpcGuard.DocumentUri)
                    core.PostWebMessageAsJson(response);
            };
            core.NavigationCompleted += (_, e) =>
            {
                if (_closed) return;
                if (e.IsSuccess && core.Source == PcIpcGuard.DocumentUri)
                { _documentLoaded = true; _ready.TrySetResult(); }
                else
                { ShowFailure(); _ready.TrySetException(new InvalidOperationException("PC 页面加载失败。")); }
            };
            core.ProcessFailed += (_, _) => { _documentLoaded = false; ShowFailure(); };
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
        _diagnostic.Text = "无法启动 PC 界面。请确认 Microsoft Edge WebView2 Evergreen Runtime 已安装，并重新安装或构建 PC 前端资源。不会回退到模拟界面。";
        _diagnostic.Visibility = Visibility.Visible;
    }
}
