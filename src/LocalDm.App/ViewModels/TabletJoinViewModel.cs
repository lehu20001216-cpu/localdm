using System.Collections.ObjectModel;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using System.Windows;
using System.Windows.Media.Imaging;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Core.Storage;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Import;
using LocalDm.Infrastructure.Voice.Dictation;
using LocalDm.Tablet;
using Microsoft.AspNetCore.Builder;
using Microsoft.Extensions.DependencyInjection;
using QRCoder;

namespace LocalDm.App.ViewModels;

/// <summary>
/// 平板入口：服务随软件常驻、网址固定；剧本后装，换剧本时平板自动跟随。
/// 没打开剧本时平板看到等待页，不会用演示材料冒充。
/// </summary>
public sealed class TabletJoinViewModel : ObservableObject, IAsyncDisposable
{
    public const int PreferredPort = 5188;
    public const int FallbackPortStart = 5188;
    public const int FallbackPortEnd = 5197;

    internal static IReadOnlyList<int> BuildCandidatePorts(int preferredPort)
    {
        var ports = new List<int> { preferredPort };
        for (var port = FallbackPortStart; port <= FallbackPortEnd; port++)
        {
            if (port != preferredPort)
            {
                ports.Add(port);
            }
        }
        ports.Add(0);
        return ports;
    }

    private static int ResolvePreferredPort() =>
        int.TryParse(Environment.GetEnvironmentVariable("LOCALDM_TABLET_PORT"), out var port)
        && port is >= 1024 and <= 65535
            ? port
            : PreferredPort;

    // 平板要从局域网连进来，正式软件监听全部网卡；测试设成 127.0.0.1，免得每个 worktree 的测试程序都触发防火墙弹窗
    private static string BindAddress => Environment.GetEnvironmentVariable("LOCALDM_TABLET_BIND") is { Length: > 0 } bind ? bind : "0.0.0.0";

    private readonly IPublicFeedSource _feed;
    private readonly string _webRoot;
    private readonly ITabletSpeech? _speech;
    private readonly ITabletWhisper? _whisper;
    private readonly ITabletUiSource? _ui;
    private readonly ITabletFlow? _flow;
    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly SwitchableTabletContent _content = new();
    private ScriptPackage? _package;
    private volatile WebApplication? _server;
    private string _status = "平板入口还没有启动。";
    private string _headline = "平板服务没有启动";
    private string? _errorText;
    private string _joinedSummary = string.Empty;
    private string _privateGrantStatus = string.Empty;
    private bool _hasPrivateCards;
    private int _adminCount;
    private IReadOnlyList<JoinedRole> _joinedRoles = [];
    private IReadOnlyList<JoinedDevice> _connectedDevices = [];
    private string? _selectedAddress;
    private BitmapImage? _qrCode;
    private string? _qrCodeDataUrl;
    private volatile bool _disposed;
    private readonly string? _grantStorePath;
    private readonly string _hostId;
    private readonly ITabletImageScaler _imageScaler;
    private readonly LocalDm.Core.Ports.IReadingProgressStore? _readingProgressStore;
    private readonly LocalDm.Core.Ports.ISharedBoardStore? _sharedBoardStore;
    private readonly object _dictationGate = new();
    private DictationRecognizer? _dictationRecognizer;
    private TabletRecordingGate? _recordingGate;
    private readonly ITabletAudioLibrary _audioLibrary;

    /// <summary>本局临时语音缓存：玩家原声留存与回放。散局 / 换本时清空。</summary>
    private readonly TabletRecordingCache _recordingCache = new();
    private TabletAudioReceipts? _audioReceipts;
    private IPrivateWhisperPusher? _whisperPusher;
    private readonly ILanFirewallService _firewallService;
    private readonly Func<int, IReadOnlyList<LanAddressInfo>> _lanAddressResolver;
    private readonly Action<Action> _uiDispatcher;
    private readonly TimeProvider _timeProvider;
    private readonly LanAddressMonitor _lanAddressMonitor;
    private readonly AdminTakeoverPinController _takeoverPinController;
    private readonly object _takeoverTimerGate = new();
    private ITimer? _takeoverPinTimer;
    private CancellationTokenSource? _firewallCts;
    private int _activePort;
    private FirewallCheckState _firewallState = FirewallCheckState.Unknown;
    private string _firewallStatusText = string.Empty;
    private string _firewallHintText = string.Empty;
    private string _firewallCommandText = string.Empty;
    private bool _isFirewallBusy;
    private string _activeTakeoverPin = string.Empty;
    private string _takeoverPinCountdown = string.Empty;
    private string _takeoverPinStatusText = AdminTakeoverPinController.IdleSnapshot.StatusText;
    private int _takeoverPinRemainingAttempts = TabletSpikeState.MaxAdminTakeoverPinFailures;
    private bool _isTakeoverPinActive;
    private bool _isTakeoverPinLockedOut;

    private readonly object _enrichmentGate = new();
    private CancellationTokenSource? _enrichmentCts;
    private readonly LocalDm.Core.Ports.IMagpieGateway? _modelGateway;
    private readonly Func<(string? ModelId, string? ModelProvider)>? _modelConfig;

    internal Func<ScriptPackage, string, string?, string, LocalDm.Core.Ports.IMagpieGateway, string, string?, CancellationToken, Task<PackageTabletContent>> BackgroundAiEnricher { get; set; } =
        static (ready, assetRoot, gameId, packagePath, gateway, modelId, modelProvider, ct) =>
            PackageTabletContent.CreateAsync(
                ready,
                assetRoot,
                gameId,
                PublicIntroService.SeatThumbnail,
                packagePath,
                gateway,
                modelId,
                modelProvider,
                ct);

    public TabletJoinViewModel(
        IPublicFeedSource feed,
        string? contentRoot = null,
        ITabletSpeech? speech = null,
        ITabletUiSource? ui = null,
        ITabletFlow? flow = null,
        string? grantStorePath = null,
        ITabletImageScaler? imageScaler = null,
        ITabletWhisper? whisper = null,
        LocalDm.Core.Ports.IReadingProgressStore? readingProgressStore = null,
        LocalDm.Core.Ports.IMagpieGateway? modelGateway = null,
        Func<(string? ModelId, string? ModelProvider)>? modelConfig = null,
        Action<Action>? dispatchToUi = null,
        ILanFirewallService? firewallService = null,
        INetworkAddressChangeSource? networkAddressChangeSource = null,
        Func<int, IReadOnlyList<LanAddressInfo>>? lanAddressResolver = null,
        Action<Action>? uiDispatcher = null,
        TimeProvider? timeProvider = null,
        LocalDm.Core.Ports.ISharedBoardStore? sharedBoardStore = null)
    {
        _feed = feed;
        _grantStorePath = grantStorePath;
        _readingProgressStore = readingProgressStore;
        _sharedBoardStore = sharedBoardStore ?? readingProgressStore as LocalDm.Core.Ports.ISharedBoardStore;
        _modelGateway = modelGateway;
        _modelConfig = modelConfig;
        _hostId = TabletHostIdentity.LoadOrCreate(string.IsNullOrEmpty(grantStorePath) ? null : Path.GetDirectoryName(grantStorePath));
        _imageScaler = imageScaler ?? new WicTabletImageScaler();
        _webRoot = contentRoot ?? AppContext.BaseDirectory;
        _speech = speech;
        _whisper = whisper;
        _ui = ui;
        _flow = flow;
        _firewallService = firewallService ?? new WindowsLanFirewallService();
        _lanAddressResolver = lanAddressResolver ?? LanAddressCandidates;
        _uiDispatcher = uiDispatcher ?? dispatchToUi ?? DispatchToWpfUi;
        _timeProvider = timeProvider ?? TimeProvider.System;
        _takeoverPinController = new AdminTakeoverPinController(_timeProvider);
        _lanAddressMonitor = new LanAddressMonitor(OnNetworkAddressesChanged, networkAddressChangeSource, timeProvider: _timeProvider);
        _audioLibrary = new CurrentPackageAudioLibrary(
            () => _package,
            string.IsNullOrEmpty(grantStorePath) ? null : Path.GetDirectoryName(grantStorePath));
        ToggleCommand = new RelayCommand(() => IsRunning ? StopAsync() : StartAsync());
        OpenCommand = new RelayCommand(() =>
        {
            Process.Start(new ProcessStartInfo(LocalUrl) { UseShellExecute = true });
            return Task.CompletedTask;
        }, () => IsRunning);
        CopyCommand = new RelayCommand(() =>
        {
            Clipboard.SetText(SelectedAddress ?? LocalUrl);
            return Task.CompletedTask;
        }, () => IsRunning);
        ClearAdminsCommand = new RelayCommand(() =>
        {
            if (_server is { } server)
            {
                server.Services.GetRequiredService<TabletSpikeState>().ClearAdmins();
            }
            return Task.CompletedTask;
        }, () => IsRunning && AdminCount > 0);
        GenerateTakeoverPinCommand = new RelayCommand(() =>
        {
            GenerateAdminTakeoverPin();
            return Task.CompletedTask;
        }, () => IsRunning);
        RevokeTakeoverPinCommand = new RelayCommand(() =>
        {
            RevokeAdminTakeoverPin();
            return Task.CompletedTask;
        }, () => IsRunning && (IsTakeoverPinActive || IsTakeoverPinLockedOut));
        CheckFirewallCommand = new RelayCommand(() => CheckFirewallAsync(), () => IsRunning && !IsFirewallBusy);
        ConfigureFirewallCommand = new RelayCommand(() => ConfigureFirewallAsync(), () => IsRunning && !IsFirewallBusy && CanConfigureFirewall);
        CopyFirewallCommand = new RelayCommand(() =>
        {
            if (!string.IsNullOrWhiteSpace(FirewallCommandText))
            {
                Clipboard.SetText(FirewallCommandText);
            }
            return Task.CompletedTask;
        }, () => IsRunning && !string.IsNullOrWhiteSpace(FirewallCommandText));
        OpenFirewallSettingsCommand = new RelayCommand(() =>
        {
            _firewallService.TryOpenFirewallSettings();
            return Task.CompletedTask;
        }, () => IsRunning);
        TabletSessions.Changed += OnTabletSessionsChanged;
    }

    private static void DispatchToWpfUi(Action action)
    {
        var dispatcher = Application.Current?.Dispatcher;
        if (dispatcher is null || dispatcher.CheckAccess())
        {
            action();
            return;
        }

        if (dispatcher.HasShutdownStarted || dispatcher.HasShutdownFinished)
        {
            return;
        }

        _ = dispatcher.BeginInvoke(action);
    }

    public string HostId => _hostId;
    public RelayCommand ToggleCommand { get; }
    public RelayCommand ClearAdminsCommand { get; }
    public RelayCommand GenerateTakeoverPinCommand { get; }
    public RelayCommand RevokeTakeoverPinCommand { get; }
    public RelayCommand CheckFirewallCommand { get; }
    public RelayCommand ConfigureFirewallCommand { get; }
    public RelayCommand CopyFirewallCommand { get; }
    public RelayCommand OpenFirewallSettingsCommand { get; }
    public ITabletAdministration? Administration { get; set; }
    public event Action<string, string, string>? PrivateAudioPlayed;
    public Func<string, string, string, string, CancellationToken, Task>? PrivateAudioPlayedAsync { get; set; }
    public string ToggleLabel => IsRunning ? "关闭平板连接" : "开启平板连接";
    public RelayCommand OpenCommand { get; }
    public RelayCommand CopyCommand { get; }
    public ObservableCollection<string> Addresses { get; } = [];
    public IReadOnlyList<LanAddressInfo> AddressItems { get; private set; } = [];
    public bool IsRunning => _server is not null;
    public bool IsTabletRecording => _server is not null && _recordingGate?.IsTabletRecording(
        _server.Services.GetRequiredService<TabletSpikeState>().ContentGeneration) == true;
    public bool TryRunIfNoTabletRecording(Action action)
    {
        if (_server is not { } server)
        {
            action();
            return true;
        }
        var recordingGate = server.Services.GetRequiredService<TabletRecordingGate>();
        return recordingGate.TryRunIfNoTabletRecording(server.Services.GetRequiredService<TabletSpikeState>().ContentGeneration, action);
    }
    public string LocalUrl { get; private set; } = string.Empty;
    public string StoryTitle => _package?.Title ?? "尚未打开剧本";

    internal ITabletContent TabletContent => _content;
    internal TabletSpikeState? CurrentSeatState => _server?.Services.GetRequiredService<TabletSpikeState>();
    internal byte[]? SeatImage(string key) => (_content.Snapshot.Inner as PackageTabletContent)?.GetSeatImage(key);

    internal bool HasCardGrant(string cardId, string roleId) =>
        _server?.Services.GetRequiredService<TabletSpikeState>().HasCardGrant(cardId, roleId) ?? false;

    /// <summary>当 PC 端确认公开简介或角色介绍后，如果当前平板正装载着同一包，立即刷新内存中的内容。</summary>
    public void RefreshIfActivePackage(ScriptPackage updatedPackage, string packagePath) =>
        _ = ObserveRefreshIfActivePackageAsync(updatedPackage, packagePath);

    /// <summary>可等待的活动剧本包刷新入口：在过渡窗口内更新平板内容并等待状态重置完成。</summary>
    public async Task RefreshIfActivePackageAsync(ScriptPackage updatedPackage, string packagePath)
    {
        await _gate.WaitAsync();
        try
        {
            if (_disposed || _package is null || !string.Equals(_package.PackageId, updatedPackage.PackageId, StringComparison.Ordinal))
            {
                return;
            }

            var replaced = false;
            _content.BeginSessionTransition();
            try
            {
                _package = updatedPackage;
                var (modelId, modelProvider) = _modelConfig?.Invoke() ?? (null, null);
                var ensured = await TabletMaterials.EnsureAsync(updatedPackage, packagePath, _modelGateway, modelId, modelProvider);
                if (ensured.Tablet is not null)
                {
                    var assetsRoot = TabletAssetRoot.Resolve(packagePath, ensured.Tablet);
                    var nextContent = await PackageTabletContent.CreateAsync(
                        ensured, assetsRoot, _content.GameId, PublicIntroService.SeatThumbnail, packagePath,
                        _modelGateway, modelId, modelProvider);
                    CancelEnrichmentCts();
                    _content.ReplaceContentInPlace(nextContent);
                    replaced = true;
                }
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                // 平板刷新失败不打断 PC 确认保存，下次开局仍会读取磁盘最新包。
                LocalDm.Core.Diagnostics.RunLog.Write("Tablet", "刷新活动包平板内容失败：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(Convert.ToString(ex.GetType().Name)));
            }
            finally { _content.EndSessionTransition(); }

            if (replaced)
            {
                SyncReadyState();
            }
        }
        finally { _gate.Release(); }
    }

    private async Task ObserveRefreshIfActivePackageAsync(ScriptPackage updatedPackage, string packagePath)
    {
        try
        {
            await RefreshIfActivePackageAsync(updatedPackage, packagePath);
        }
        catch (Exception ex)
        {
            LocalDm.Core.Diagnostics.RunLog.Write("Tablet", "刷新活动包平板内容异常：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(Convert.ToString(ex.GetType().Name)));
        }
    }
    public string Headline { get => _headline; private set => SetProperty(ref _headline, value); }
    public string Status { get => _status; private set => SetProperty(ref _status, value); }
    public string? ErrorText
    {
        get => _errorText;
        private set
        {
            if (SetProperty(ref _errorText, value))
            {
                OnPropertyChanged(nameof(HasError));
            }
        }
    }

    public bool HasError => _errorText is not null;
    public string JoinedSummary { get => _joinedSummary; private set => SetProperty(ref _joinedSummary, value); }

    /// <summary>是否有已准备好、需要按角色授权的专属卡。</summary>
    public bool HasPrivateCards { get => _hasPrivateCards; private set => SetProperty(ref _hasPrivateCards, value); }

    /// <summary>已在本机保存凭据摘要的管理员平板数量（不依赖当前是否认领角色）。</summary>
    public int AdminCount
    {
        get => _adminCount;
        private set
        {
            if (SetProperty(ref _adminCount, value))
            {
                OnPropertyChanged(nameof(HasSavedAdmins));
                ClearAdminsCommand.RaiseCanExecuteChanged();
            }
        }
    }

    public bool HasSavedAdmins => AdminCount > 0;

    /// <summary>只显示权限操作状态，不显示卡片内容。</summary>
    public string PrivateGrantStatus { get => _privateGrantStatus; private set => SetProperty(ref _privateGrantStatus, value); }

    /// <summary>已认领的角色，每个带「释放」：平板丢了 Cookie 认不回角色时，在电脑上放开它重新认领。</summary>
    public IReadOnlyList<JoinedRole> JoinedRoles { get => _joinedRoles; private set => SetProperty(ref _joinedRoles, value); }

    /// <summary>所有已连过（含离线）平板设备列表，用于在电脑端按设备设/撤管理员。</summary>
    public IReadOnlyList<JoinedDevice> ConnectedDevices { get => _connectedDevices; private set => SetProperty(ref _connectedDevices, value); }

    public bool CanStartWithSeats => _server is not { } server ||
        server.Services.GetRequiredService<TabletSpikeState>().CanStartWithSeats;

    public bool SetDeviceAdmin(string deviceId, bool isAdmin)
    {
        if (_server is not { } server) return false;
        return server.Services.GetRequiredService<TabletSpikeState>().SetDeviceAdmin(deviceId, isAdmin);
    }

    public TabletSpikeState.AdminTakeoverPinInfo? GenerateAdminTakeoverPin(TimeSpan? lifetime = null)
    {
        if (_server is not { } server) return null;
        var state = server.Services.GetRequiredService<TabletSpikeState>();
        var snapshot = _takeoverPinController.Generate(state, lifetime);
        ApplyTakeoverPinSnapshot(snapshot);
        StartTakeoverPinTimer();
        var status = state.GetAdminTakeoverPinStatus();
        return new TabletSpikeState.AdminTakeoverPinInfo(
            snapshot.ActivePin,
            _timeProvider.GetUtcNow(),
            status.ExpiresAtUtc ?? _timeProvider.GetUtcNow(),
            snapshot.RemainingAttempts);
    }

    public void RevokeAdminTakeoverPin()
    {
        if (_server is not { } server) return;
        StopTakeoverPinTimer();
        var state = server.Services.GetRequiredService<TabletSpikeState>();
        ApplyTakeoverPinSnapshot(_takeoverPinController.Revoke(state));
    }

    public string ActiveTakeoverPin { get => _activeTakeoverPin; private set => SetProperty(ref _activeTakeoverPin, value); }
    public string TakeoverPinCountdown { get => _takeoverPinCountdown; private set => SetProperty(ref _takeoverPinCountdown, value); }
    public string TakeoverPinStatusText { get => _takeoverPinStatusText; private set => SetProperty(ref _takeoverPinStatusText, value); }
    public int TakeoverPinRemainingAttempts { get => _takeoverPinRemainingAttempts; private set => SetProperty(ref _takeoverPinRemainingAttempts, value); }
    public bool IsTakeoverPinActive
    {
        get => _isTakeoverPinActive;
        private set
        {
            if (SetProperty(ref _isTakeoverPinActive, value))
            {
                RevokeTakeoverPinCommand.RaiseCanExecuteChanged();
            }
        }
    }
    public bool IsTakeoverPinLockedOut
    {
        get => _isTakeoverPinLockedOut;
        private set
        {
            if (SetProperty(ref _isTakeoverPinLockedOut, value))
            {
                RevokeTakeoverPinCommand.RaiseCanExecuteChanged();
            }
        }
    }

    public FirewallCheckState FirewallState
    {
        get => _firewallState;
        private set
        {
            if (SetProperty(ref _firewallState, value))
            {
                OnPropertyChanged(nameof(IsFirewallWarning));
                OnPropertyChanged(nameof(CanConfigureFirewall));
                ConfigureFirewallCommand.RaiseCanExecuteChanged();
            }
        }
    }
    public string FirewallStatusText { get => _firewallStatusText; private set => SetProperty(ref _firewallStatusText, value); }
    public string FirewallHintText { get => _firewallHintText; private set => SetProperty(ref _firewallHintText, value); }
    public string FirewallCommandText
    {
        get => _firewallCommandText;
        private set
        {
            if (SetProperty(ref _firewallCommandText, value))
            {
                OnPropertyChanged(nameof(HasFirewallCommand));
                CopyFirewallCommand.RaiseCanExecuteChanged();
            }
        }
    }
    public bool HasFirewallCommand => !string.IsNullOrWhiteSpace(_firewallCommandText);
    public bool IsFirewallWarning => _firewallState is FirewallCheckState.BlockedOrMissing or FirewallCheckState.Error;
    public bool CanConfigureFirewall => _firewallState is FirewallCheckState.BlockedOrMissing or FirewallCheckState.Error;
    public bool IsFirewallBusy
    {
        get => _isFirewallBusy;
        private set
        {
            if (SetProperty(ref _isFirewallBusy, value))
            {
                CheckFirewallCommand.RaiseCanExecuteChanged();
                ConfigureFirewallCommand.RaiseCanExecuteChanged();
            }
        }
    }

    public async Task CheckFirewallAsync()
    {
        var port = _activePort;
        if (_disposed || !IsRunning || port <= 0)
        {
            return;
        }

        var cts = ReplaceFirewallCts();
        var command = _firewallService.BuildNetshAddRuleCommand(port);
        _uiDispatcher(() =>
        {
            if (_disposed || cts.IsCancellationRequested)
            {
                return;
            }

            IsFirewallBusy = true;
            FirewallState = FirewallCheckState.Checking;
            FirewallStatusText = $"正在检测端口 {port} 的 Windows 防火墙规则...";
            FirewallCommandText = command;
        });
        try
        {
            var result = await _firewallService.CheckInboundRuleAsync(port, cts.Token).ConfigureAwait(false);
            _uiDispatcher(() =>
            {
                if (!cts.IsCancellationRequested && !_disposed && IsRunning && _activePort == port)
                {
                    ApplyFirewallResult(result);
                }
            });
        }
        catch (OperationCanceledException) when (cts.IsCancellationRequested)
        {
        }
        catch (Exception)
        {
            _uiDispatcher(() =>
            {
                if (!cts.IsCancellationRequested && !_disposed && IsRunning && _activePort == port)
                {
                    ApplyFirewallResult(new FirewallCheckResult(
                        FirewallCheckState.Error,
                        port,
                        "没查出有没有放行",
                        "平板连不上时点「一键放行」。还不行，就复制下面这条命令，用管理员身份打开终端运行。",
                        command,
                        CanConfigure: true));
                }
            });
        }
        finally
        {
            _uiDispatcher(() =>
            {
                if (!cts.IsCancellationRequested && !_disposed)
                {
                    IsFirewallBusy = false;
                }
            });
        }
    }

    public async Task ConfigureFirewallAsync()
    {
        var port = _activePort;
        if (_disposed || !IsRunning || port <= 0)
        {
            return;
        }

        var cts = ReplaceFirewallCts();
        var command = _firewallService.BuildNetshAddRuleCommand(port);
        _uiDispatcher(() =>
        {
            if (_disposed || cts.IsCancellationRequested)
            {
                return;
            }

            IsFirewallBusy = true;
            FirewallStatusText = $"正在请求放行端口 {port} 的防火墙入站规则...";
        });
        try
        {
            var result = await _firewallService.TryAddInboundRuleAsync(port, cts.Token).ConfigureAwait(false);
            _uiDispatcher(() =>
            {
                if (!cts.IsCancellationRequested && !_disposed && IsRunning && _activePort == port)
                {
                    ApplyFirewallResult(result);
                }
            });
        }
        catch (OperationCanceledException) when (cts.IsCancellationRequested)
        {
        }
        catch (Exception)
        {
            _uiDispatcher(() =>
            {
                if (!cts.IsCancellationRequested && !_disposed && IsRunning && _activePort == port)
                {
                    ApplyFirewallResult(new FirewallCheckResult(
                        FirewallCheckState.Error,
                        port,
                        $"自动配置防火墙失败（端口 {port}）",
                        "请复制下方命令，在管理员终端中手动执行，或点击「打开防火墙设置」。",
                        command,
                        CanConfigure: true));
                }
            });
        }
        finally
        {
            _uiDispatcher(() =>
            {
                if (!cts.IsCancellationRequested && !_disposed)
                {
                    IsFirewallBusy = false;
                }
            });
        }
    }
    public BitmapImage? QrCode { get => _qrCode; private set => SetProperty(ref _qrCode, value); }
    public string? QrCodeDataUrl { get => _qrCodeDataUrl; private set => SetProperty(ref _qrCodeDataUrl, value); }
    public string? SelectedAddress
    {
        get => _selectedAddress;
        set
        {
            if (SetProperty(ref _selectedAddress, value))
            {
                if (value is null)
                {
                    QrCode = null;
                    QrCodeDataUrl = null;
                }
                else
                {
                    var bytes = PngByteQRCodeHelper.GetQRCode(value, QRCodeGenerator.ECCLevel.M, 8);
                    QrCode = DecodeQrBitmap(bytes);
                    QrCodeDataUrl = "data:image/png;base64," + Convert.ToBase64String(bytes);
                }
            }
        }
    }

    /// <summary>
    /// 换剧本：先让平板离开旧剧本，再切桌面会话，最后给平板装新剧本的材料。
    /// 平板材料由 <see cref="TabletMaterials.Ensure"/> 保证（读旁路文件，没有才准备）。
    /// </summary>
    public async Task SetPackageAsync(ScriptPackage? package, string? packagePath, Func<Task>? loadDesktop = null,
        string? endedSessionId = null, bool restart = false, bool keepSeats = false)
    {
        await _gate.WaitAsync();
        try
        {
            if (_disposed) { return; }
            CancelEnrichmentCts();
            _content.BeginSessionTransition();
            try
            {
                // 先完成桌面切局/归档，再让平板离开旧剧本：若归档失败中止重启，平板仍留在原局。
                if (loadDesktop is not null) { await loadDesktop(); }
                if (keepSeats && restart && package is not null && !string.IsNullOrEmpty(packagePath)
                    && !(package.Tablet is null && package.PackageId == LocalDm.App.Demo.DemoPackage.PackageId))
                {
                    _package = package;
                    PrivateGrantStatus = string.Empty;
                    OnPropertyChanged(nameof(StoryTitle));
                    try
                    {
                        var (modelId, modelProvider) = _modelConfig?.Invoke() ?? (null, null);
                        var ready = await TabletMaterials.EnsureAsync(package, packagePath, _modelGateway, modelId, modelProvider);
                        var gameId = ReaderGameId(PackageTabletContent.ReaderStoryId(ready), restart: true);
                        var assetRoot = TabletAssetRoot.Resolve(packagePath, ready.Tablet!);
                        var nextContent = await PackageTabletContent.CreateAsync(ready,
                            assetRoot, gameId, PublicIntroService.SeatThumbnail, packagePath);
                        await ResetStateAsync(state => _content.SetKeepingSeatsAsync(state, nextContent));
                        ScheduleBackgroundAiEnrichment(ready, assetRoot, gameId, packagePath, modelId, modelProvider, nextContent);
                        SetReady($"已保留原座位重新开局，当前剧本：《{package.Title}》。");
                        return;
                    }
                    catch (Exception ex) when (ex is not OperationCanceledException)
                    {
                        LocalDm.Core.Diagnostics.RunLog.Write("Tablet", "保留座位重开备材料失败：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(Convert.ToString(ex.GetType().Name)));
                        CancelEnrichmentCts();
                        await ResetStateAsync(state => _content.SetNoneAsync(state));
                        SetReady("这本剧本的平板材料没有备好，这一局请用纸质材料。电脑端主持不受影响。");
                        return;
                    }
                }
                if (endedSessionId is not null && _package is not null)
                    ReaderGameId(PackageTabletContent.ReaderStoryId(_package), restart: true);
                _package = null;
                // 归档失败时上面的委托抛出，绝不发送清理标记。普通卸载不等于结束。
                await ResetStateAsync(state => _content.SetNoneAsync(state, package is null ? endedSessionId : null));
                _package = package;
                PrivateGrantStatus = string.Empty;
                OnPropertyChanged(nameof(StoryTitle));
                if (package is null || string.IsNullOrEmpty(packagePath))
                {
                    SetReady("电脑上还没有打开真实剧本，平板会先看到等待页。");
                    return;
                }

                if (package.Tablet is null && package.PackageId == LocalDm.App.Demo.DemoPackage.PackageId)
                {
                    SetReady("演示剧本没有平板材料，也不会用演示材料冒充。请先从剧本库打开一本真实剧本。");
                    return;
                }

                _content.SetPreparing(package.Title, TabletCoverPackageKey.From(package));
                NotifyStateChanged();
                Headline = IsRunning ? "正在准备平板材料" : "平板服务没有启动";
                Status = $"正在准备《{package.Title}》的平板材料（首次需要几秒，只在本机处理）。";
                try
                {
                    var (modelId, modelProvider) = _modelConfig?.Invoke() ?? (null, null);
                    var ready = await TabletMaterials.EnsureAsync(package, packagePath, _modelGateway, modelId, modelProvider);
                    var gameId = ReaderGameId(PackageTabletContent.ReaderStoryId(ready), restart);
                    var assetRoot = TabletAssetRoot.Resolve(packagePath, ready.Tablet!);
                    var nextContent = await PackageTabletContent.CreateAsync(ready,
                        assetRoot, gameId, PublicIntroService.SeatThumbnail, packagePath);
                    _content.Set(nextContent);
                    SyncReadyState();
                    ScheduleBackgroundAiEnrichment(ready, assetRoot, gameId, packagePath, modelId, modelProvider, nextContent);
                    SetReady($"平板扫码后选角色，当前剧本：《{package.Title}》。");
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    LocalDm.Core.Diagnostics.RunLog.Write("Tablet", "备材料失败：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(Convert.ToString(ex.GetType().Name)));
                    CancelEnrichmentCts();
                    _content.SetNone();
                    NotifyStateChanged();
                    SetReady("这本剧本的平板材料没有备好，这一局请用纸质材料。电脑端主持不受影响。");
                }
            }
            finally { _content.EndSessionTransition(); }
        }
        finally { _gate.Release(); }
    }

    private void ScheduleBackgroundAiEnrichment(
        ScriptPackage ready,
        string assetRoot,
        string? gameId,
        string packagePath,
        string? modelId,
        string? modelProvider,
        PackageTabletContent initialContent)
    {
        var gateway = _modelGateway;
        if (gateway is null || string.IsNullOrWhiteSpace(modelId))
        {
            CancelEnrichmentCts();
            return;
        }

        var cts = ReplaceEnrichmentCts();
        var ct = cts.Token;
        var enricher = BackgroundAiEnricher;
        _ = Task.Run(async () =>
        {
            try
            {
                ct.ThrowIfCancellationRequested();
                var enriched = await enricher(
                    ready,
                    assetRoot,
                    gameId,
                    packagePath,
                    gateway,
                    modelId,
                    modelProvider,
                    ct).ConfigureAwait(false);
                var applied = false;
                lock (_enrichmentGate)
                {
                    if (!ct.IsCancellationRequested && !_disposed && ReferenceEquals(_content.Snapshot.Inner, initialContent))
                    {
                        _content.ReplaceContentInPlace(enriched, CurrentSeatState);
                        applied = true;
                    }
                }
                if (applied)
                {
                    LocalDm.Core.Diagnostics.RunLog.Write("Tablet", $"后台 AI 线索分组与停读点分析完成：《{ready.Title}》");
                }
            }
            catch (OperationCanceledException)
            {
            }
            catch (Exception ex)
            {
                LocalDm.Core.Diagnostics.RunLog.Write("Tablet", "后台 AI 增强失败（不影响开局）：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(ex.GetType().Name));
            }
        });
    }

    private CancellationTokenSource ReplaceEnrichmentCts()
    {
        var next = new CancellationTokenSource();
        CancellationTokenSource? previous;
        lock (_enrichmentGate)
        {
            previous = _enrichmentCts;
            _enrichmentCts = next;
        }
        CancelAndDisposeCts(previous);
        return next;
    }

    private void CancelEnrichmentCts()
    {
        CancellationTokenSource? previous;
        lock (_enrichmentGate)
        {
            previous = _enrichmentCts;
            _enrichmentCts = null;
        }
        CancelAndDisposeCts(previous);
    }

    private static void CancelAndDisposeCts(CancellationTokenSource? cts)
    {
        if (cts is null) return;
        try { cts.Cancel(); } catch (ObjectDisposedException) { }
        cts.Dispose();
    }

    private async Task ResetStateAsync(Func<TabletSpikeState?, Task> resetAction)
    {
        try
        {
            await resetAction(CurrentSeatState);
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            LocalDm.Core.Diagnostics.RunLog.Write("Tablet", "平板状态重置失败：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(Convert.ToString(ex.GetType().Name)));
        }
    }

    private void NotifyStateChanged()
    {
        if (CurrentSeatState is not { } state) return;
        try
        {
            state.RaiseChanged();
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            LocalDm.Core.Diagnostics.RunLog.Write("Tablet", "平板状态广播失败：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(Convert.ToString(ex.GetType().Name)));
        }
    }

    private void SyncReadyState()
    {
        if (CurrentSeatState is not { } state) return;
        try
        {
            state.SyncReadyContent();
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            LocalDm.Core.Diagnostics.RunLog.Write("Tablet", "平板就绪状态同步失败：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(Convert.ToString(ex.GetType().Name)));
        }
    }

    // 同本重开复用存档 id；独立轮次只影响 PDF，不能改变各页缓存键。
    private string ReaderGameId(string? storyId, bool restart)
    {
        var next = Guid.NewGuid().ToString("N");
        if (storyId is null || string.IsNullOrEmpty(_grantStorePath)) return next;
        try
        {
            var file = Path.Combine(Path.GetDirectoryName(_grantStorePath)!, $"reader-game-{storyId}.txt");
            if (!restart && File.Exists(file) && Guid.TryParseExact(File.ReadAllText(file), "N", out var saved))
                return saved.ToString("N");
            AtomicFileWriter.WriteAllText(file, next);
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            // 目录不可写时宁可下次重做 PDF，不复用未知轮次的文件。
        }
        return next;
    }

    /// <summary>软件启动时调一次：起服务，端口优先 5188。</summary>
    public async Task StartAsync()
    {
        await _gate.WaitAsync();
        try
        {
            if (_disposed || _server is not null) { return; }
            ErrorText = null;
            WebApplication? started = null;
            var fellBack = false;
            var preferredPort = ResolvePreferredPort();
            foreach (var port in BuildCandidatePorts(preferredPort))
            {
                WebApplication? server = null;
                try
                {
                    server = TabletWebHost.Create(_content, _feed, ["--urls", $"http://{BindAddress}:{port}"], _webRoot, _speech, time: _timeProvider, ui: _ui, flow: _flow, grantStorePath: _grantStorePath,
                        transcribe: TranscribeAudio, administration: Administration, imageScaler: _imageScaler, whisper: _whisper,
                        audioLibrary: _audioLibrary, recordingCache: _recordingCache,
                        hostId: _hostId,
                        readingProgressStore: _readingProgressStore,
                        sharedBoardStore: _sharedBoardStore,
                        persistPrivateAudioPlayed: (sessionId, phaseId, cueId, roleId, ct) =>
                            PrivateAudioPlayedAsync is { } handler
                                ? handler(sessionId, phaseId, cueId, roleId, ct)
                                : Task.CompletedTask);
                    await server.StartAsync();
                    started = server;
                    fellBack = port != preferredPort;
                    break;
                }
                catch (Exception ex)
                {
                    if (server is not null) { await server.DisposeAsync(); }
                    if (port == 0)
                    {
                        LocalDm.Core.Diagnostics.RunLog.Write("Tablet", "" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(Convert.ToString(ex.GetType().Name)));
                        ErrorText = $"平板服务没有启动：{ex.GetType().Name}。请检查防火墙与网络，或重启软件。";
                    }
                }
            }

            if (started is null)
            {
                Headline = "平板服务没有启动";
                Status = "平板服务没有启动。电脑端主持不受影响。";
                return;
            }

            _server = started;
            _audioReceipts = started.Services.GetRequiredService<TabletAudioReceipts>();
            _audioReceipts.AudioPlayed += OnPrivateAudioPlayed;
            var audioState = started.Services.GetRequiredService<TabletSpikeState>();
            _whisperPusher = new TabletPrivateWhisperPusher(audioState, started.Services.GetRequiredService<TabletEventStream>());
            _recordingGate = started.Services.GetRequiredService<TabletRecordingGate>();
            var actualPort = new Uri(started.Urls.First()).Port;
            _activePort = actualPort;
            LocalUrl = $"http://127.0.0.1:{actualPort}/";
            ApplyLanAddressCandidates(_lanAddressResolver(actualPort), resetExisting: true);
            _lanAddressMonitor.Start();
            ApplyTakeoverPinSnapshot(_takeoverPinController.Reset());
            if (actualPort != preferredPort)
            {
                LocalDm.Core.Diagnostics.RunLog.Write("Tablet", $"端口 {preferredPort} 被占用，已改用 {actualPort}");
            }
            if (fellBack)
            {
                ErrorText = $"端口 {preferredPort} 被别的程序占用，已改用 {actualPort}。网址变了：平板需要重新扫码一次。";
            }

            SetReady(_package is null ? "电脑上还没有打开真实剧本，平板会先看到等待页。" : $"平板扫码后选角色，当前剧本：《{_package.Title}》。");
            NotifyRunning();
            _ = ObserveFirewallCheckAsync();
        }
        finally { _gate.Release(); }
    }

    public ITabletAudioLibrary AudioLibrary => _audioLibrary;

    /// <summary>本局临时语音缓存：平板回放与电脑「本局记录」共用这一份。</summary>
    public TabletRecordingCache RecordingCache => _recordingCache;

    /// <summary>电脑本机回放也按服务端当前局次与内容代次核验原声引用。</summary>
    public bool TryFindCurrentRecording(string? sessionId, string? recordingId, out TabletRecording recording)
    {
        recording = null!;
        if (_server is null || string.IsNullOrEmpty(sessionId)) return false;
        var state = _server.Services.GetRequiredService<TabletSpikeState>();
        var identity = state.CaptureCurrentTaskIdentity();
        return string.Equals(identity.SessionId, sessionId, StringComparison.Ordinal)
            && _recordingCache.TryFind(identity.Generation, identity.SessionId, recordingId, out recording);
    }

    /// <summary>DM 主动私发的推送出口；服务未启动时为 null（只落库，不实时推送）。</summary>
    public IPrivateWhisperPusher? WhisperPusher => _whisperPusher;

    /// <summary>向所有已连接的 SSE 平板广播实时事件（阶段切换、补发、主机播控状态、公屏消息等）。</summary>
    public void NotifyTabletEvent(string eventType = "state")
    {
        if (_server is not { } server) return;
        try
        {
            server.Services.GetRequiredService<TabletEventStream>().PublishEvent(eventType);
        }
        catch (ObjectDisposedException)
        {
        }
    }

    /// <summary>PC 端公屏消息落盘后立即向所有 SSE 平板直推增量消息包（&lt;150ms 上屏）。</summary>
    public void NotifyPublicMessage(PublicMessage message)
    {
        ArgumentNullException.ThrowIfNull(message);
        if (_server is not { } server) return;
        try
        {
            server.Services.GetRequiredService<TabletEventStream>().PublishPublicMessage(message);
        }
        catch (ObjectDisposedException)
        {
        }
    }

    /// <summary>PC 端流式出字期间按节流向所有 SSE 平板同步当前草稿文本。</summary>
    public void NotifyPublicStream(string sessionId, string messageId, string text, bool done = false)
    {
        if (_server is not { } server) return;
        try
        {
            server.Services.GetRequiredService<TabletEventStream>().PublishPublicStream(sessionId, messageId, text, done);
        }
        catch (ObjectDisposedException)
        {
        }
    }

    /// <summary>开局/发牌/补发后后台静默预热对应线索卡的平板缩图（不阻塞主流程）。</summary>
    public void PrewarmMaterials(IReadOnlyList<string>? materialIds = null, bool includeAllAvailableWhenEmpty = false)
    {
        if (_server is not { } server) return;
        try
        {
            var pipeline = server.Services.GetRequiredService<TabletImagePipeline>();
            var state = server.Services.GetRequiredService<TabletSpikeState>();
            pipeline.EnqueuePrewarm(_content, state.ContentGeneration, materialIds, includeAllAvailableWhenEmpty);
        }
        catch (ObjectDisposedException)
        {
        }
    }

    /// <summary>某段音频已经听完的角色（未启动服务时为空）。</summary>
    public IReadOnlyList<string> PlayedRoles(string cueId)
    {
        if (_audioReceipts is null || _server is null) return [];
        var identity = _server.Services.GetRequiredService<TabletSpikeState>().CaptureCurrentTaskIdentity();
        return _audioReceipts.PlayedRoles(identity.Generation, identity.SessionId, cueId);
    }

    public async Task StopAsync()
    {
        await _gate.WaitAsync();
        try
        {
            await StopCoreAsync();
            Headline = "平板服务没有启动";
            Status = "平板连接已关闭。电脑端主持不受影响。";
        }
        finally { _gate.Release(); }
    }

    private void SetReady(string status)
    {
        Headline = IsRunning ? "平板可以加入" : "平板服务没有启动";
        Status = status;
        RefreshJoined();
    }

    private void OnTabletSessionsChanged()
    {
        if (_disposed) return;
        RefreshJoined();
    }

    private void RefreshJoined()
    {
        if (_disposed) return;
        _uiDispatcher(RefreshJoinedCore);
    }

    private void RefreshJoinedCore()
    {
        if (_disposed) return;
        var server = _server;
        if (server is null)
        {
            JoinedSummary = string.Empty;
            JoinedRoles = [];
            ConnectedDevices = [];
            HasPrivateCards = false;
            AdminCount = 0;
            PrivateGrantStatus = string.Empty;
            return;
        }

        TabletSpikeState state;
        try
        {
            state = server.Services.GetRequiredService<TabletSpikeState>();
        }
        catch (ObjectDisposedException)
        {
            return;
        }

        if (_disposed || !ReferenceEquals(_server, server))
        {
            return;
        }

        RefreshTakeoverPinState(state);
        AdminCount = state.AdminCount;
        ConnectedDevices = state.ConnectedDevices()
            .Select(d => new JoinedDevice(d.Id, d.Label, d.RoleName, d.IsAdmin, d.Online))
            .ToArray();
        var privateCards = _content.Cards
            .Where(card => card.IsAvailable && _content.RequiresCardGrant(card.CardId))
            .Select(card => (card.CardId, Label: card.Label, RecipientRoleId: _content.GetCardRecipientRoleId(card.CardId)))
            .ToArray();
        HasPrivateCards = privateCards.Length > 0;
        var claimed = state.ClaimedRoles;
        var admins = state.AdminRoles.ToHashSet(StringComparer.Ordinal);
        var joined = _content.Roles.Where(r => claimed.Contains(r.RoleId, StringComparer.Ordinal)).ToArray();
        JoinedSummary = joined.Length == 0
            ? string.Empty
            : $"已加入 {joined.Length} / {_content.Roles.Count}：{string.Join("、", joined.Select(r => admins.Contains(r.RoleId) ? $"{r.DisplayName}(管)" : r.DisplayName))}";
        JoinedRoles = joined
            .Select((r, roleIndex) =>
            {
                var isAdmin = admins.Contains(r.RoleId);
                return new JoinedRole(
                    r.DisplayName,
                    $"TabletCardGrantRole{roleIndex + 1}",
                    isAdmin,
                    new RelayCommand(async () =>
                    {
                        await state.ReleaseRoleAsync(r.RoleId);
                        state.RaiseChanged();
                    }),
                    new RelayCommand(() =>
                    {
                        state.SetRoleAdmin(r.RoleId, !isAdmin);
                        return Task.CompletedTask;
                    }),
                    privateCards
                        .Where(card => card.RecipientRoleId is null
                            || string.Equals(card.RecipientRoleId, r.RoleId, StringComparison.Ordinal))
                        .Select((card, cardIndex) => new JoinedPrivateCard(
                            card.Label,
                            state.HasCardGrant(card.CardId, r.RoleId),
                            $"TabletCardGrant{roleIndex + 1}-{cardIndex + 1}",
                            new RelayCommand(() =>
                            {
                                var granted = !state.HasCardGrant(card.CardId, r.RoleId);
                                if (state.SetCardGrant(card.CardId, r.RoleId, granted))
                                {
                                    PrivateGrantStatus = "已更新专属材料授权。";
                                    RefreshJoined();
                                }
                                else
                                {
                                    PrivateGrantStatus = "未能更新专属材料授权（可能是电脑磁盘写入失败），请重试。";
                                }

                                return Task.CompletedTask;
                            }))).ToArray());
            })
            .ToArray();
    }

    private void OnPrivateAudioPlayed(string sessionId, string cueId, string roleId) =>
        PrivateAudioPlayed?.Invoke(sessionId, cueId, roleId);

    private string TranscribeAudio(float[] samples)
    {
        var dataRoot = _grantStorePath is null ? null : Path.GetDirectoryName(_grantStorePath);
        if (string.IsNullOrEmpty(dataRoot))
        {
            throw new InvalidOperationException("电脑尚未准备离线语音模型。");
        }

        lock (_dictationGate)
        {
            var store = new DictationModelStore(dataRoot);
            if (!store.IsReady)
            {
                throw new InvalidOperationException("电脑尚未准备离线语音模型。");
            }

            _dictationRecognizer ??= new DictationRecognizer(store.Destination);
            return _dictationRecognizer.Transcribe(samples);
        }
    }

    private void DisposeDictationRecognizer()
    {
        lock (_dictationGate)
        {
            _dictationRecognizer?.Dispose();
            _dictationRecognizer = null;
        }
    }

    private async Task StopCoreAsync()
    {
        _lanAddressMonitor.Stop();
        StopTakeoverPinTimer();
        CancelFirewallCts();
        CancelEnrichmentCts();
        _activePort = 0;
        _recordingGate = null;
        DisposeDictationRecognizer();
        if (_audioReceipts is not null)
        {
            _audioReceipts.AudioPlayed -= OnPrivateAudioPlayed;
            _audioReceipts = null;
        }
        if (_server is { } server)
        {
            _server = null;
            _whisperPusher = null;
            // 这一局的声音随服务一起作废：再开一局不能听到上一局的原声。
            _recordingCache.Clear();
            using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
            try { await server.StopAsync(timeout.Token); }
            finally { await server.DisposeAsync(); }
        }
        SelectedAddress = null;
        Addresses.Clear();
        AddressItems = [];
        OnPropertyChanged(nameof(AddressItems));
        LocalUrl = string.Empty;
        JoinedSummary = string.Empty;
        JoinedRoles = [];
        ConnectedDevices = [];
        AdminCount = 0;
        FirewallState = FirewallCheckState.Unknown;
        FirewallStatusText = string.Empty;
        FirewallHintText = string.Empty;
        FirewallCommandText = string.Empty;
        IsFirewallBusy = false;
        ApplyTakeoverPinSnapshot(_takeoverPinController.Reset());
        NotifyRunning();
    }

    private void NotifyRunning()
    {
        OnPropertyChanged(nameof(IsRunning));
        OnPropertyChanged(nameof(ToggleLabel));
        OnPropertyChanged(nameof(LocalUrl));
        ToggleCommand.RaiseCanExecuteChanged();
        OpenCommand.RaiseCanExecuteChanged();
        CopyCommand.RaiseCanExecuteChanged();
        ClearAdminsCommand.RaiseCanExecuteChanged();
        GenerateTakeoverPinCommand.RaiseCanExecuteChanged();
        RevokeTakeoverPinCommand.RaiseCanExecuteChanged();
        CheckFirewallCommand.RaiseCanExecuteChanged();
        ConfigureFirewallCommand.RaiseCanExecuteChanged();
        CopyFirewallCommand.RaiseCanExecuteChanged();
        OpenFirewallSettingsCommand.RaiseCanExecuteChanged();
    }

    private void OnNetworkAddressesChanged()
    {
        if (_disposed)
        {
            return;
        }

        _uiDispatcher(() =>
        {
            if (_disposed || !IsRunning || _activePort <= 0)
            {
                return;
            }

            try
            {
                ApplyLanAddressCandidates(_lanAddressResolver(_activePort), resetExisting: false);
            }
            catch (Exception ex)
            {
                LocalDm.Core.Diagnostics.RunLog.Write("Tablet", "刷新局域网地址失败：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(ex.GetType().Name));
            }
        });
    }

    private void ApplyLanAddressCandidates(IReadOnlyList<LanAddressInfo> rawCandidates, bool resetExisting)
    {
        var previousCandidates = resetExisting ? [] : AddressItems;
        var previousSelected = resetExisting ? null : SelectedAddress;
        var reconciled = LanAddressSelectionHelper.Reconcile(previousCandidates, previousSelected, rawCandidates, LocalUrl);

        if (resetExisting || reconciled.ListChanged)
        {
            AddressItems = reconciled.Candidates;
            Addresses.Clear();
            foreach (var item in reconciled.Candidates)
            {
                Addresses.Add(item.Url);
            }
            OnPropertyChanged(nameof(AddressItems));
        }

        if (resetExisting || reconciled.SelectionChanged || !string.Equals(SelectedAddress, reconciled.SelectedUrl, StringComparison.Ordinal))
        {
            SelectedAddress = reconciled.SelectedUrl;
        }
    }

    private void RefreshTakeoverPinState(TabletSpikeState? state = null)
    {
        var targetState = state ?? CurrentSeatState;
        var snapshot = _takeoverPinController.Refresh(targetState);
        if (!snapshot.IsActive)
        {
            StopTakeoverPinTimer();
        }
        ApplyTakeoverPinSnapshot(snapshot);
    }

    private void ApplyTakeoverPinSnapshot(AdminTakeoverPinSnapshot snapshot)
    {
        ActiveTakeoverPin = snapshot.ActivePin;
        TakeoverPinCountdown = snapshot.CountdownText;
        TakeoverPinStatusText = snapshot.StatusText;
        TakeoverPinRemainingAttempts = snapshot.RemainingAttempts;
        IsTakeoverPinActive = snapshot.IsActive;
        IsTakeoverPinLockedOut = snapshot.IsLockedOut;
    }

    private void StartTakeoverPinTimer()
    {
        ITimer? oldTimer;
        lock (_takeoverTimerGate)
        {
            if (_disposed)
            {
                return;
            }

            oldTimer = _takeoverPinTimer;
            _takeoverPinTimer = _timeProvider.CreateTimer(
                _ => _uiDispatcher(() =>
                {
                    if (!_disposed && IsRunning)
                    {
                        RefreshTakeoverPinState();
                    }
                }),
                null,
                TimeSpan.FromSeconds(1),
                TimeSpan.FromSeconds(1));
        }

        oldTimer?.Dispose();
    }

    private void StopTakeoverPinTimer()
    {
        ITimer? timer;
        lock (_takeoverTimerGate)
        {
            timer = _takeoverPinTimer;
            _takeoverPinTimer = null;
        }

        timer?.Dispose();
    }

    private CancellationTokenSource ReplaceFirewallCts()
    {
        var next = new CancellationTokenSource();
        var previous = Interlocked.Exchange(ref _firewallCts, next);
        if (previous is not null)
        {
            try { previous.Cancel(); } catch { }
            previous.Dispose();
        }
        return next;
    }

    private void CancelFirewallCts()
    {
        var previous = Interlocked.Exchange(ref _firewallCts, null);
        if (previous is not null)
        {
            try { previous.Cancel(); } catch { }
            previous.Dispose();
        }
    }

    private async Task ObserveFirewallCheckAsync()
    {
        try
        {
            await CheckFirewallAsync();
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            LocalDm.Core.Diagnostics.RunLog.Write("Tablet", "防火墙检测异常：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(ex.GetType().Name));
        }
    }

    private void ApplyFirewallResult(FirewallCheckResult result)
    {
        FirewallState = result.State;
        FirewallStatusText = result.StatusText;
        FirewallHintText = result.HintText;
        FirewallCommandText = result.NetshCommand;
    }

    private static IReadOnlyList<LanAddressInfo> LanAddressCandidates(int port)
    {
        var samples = new List<LanAddressSample>();
        foreach (var nic in NetworkInterface.GetAllNetworkInterfaces())
        {
            if (nic.OperationalStatus != OperationalStatus.Up
                || nic.NetworkInterfaceType is not (NetworkInterfaceType.Wireless80211
                    or NetworkInterfaceType.Ethernet
                    or NetworkInterfaceType.GigabitEthernet
                    or NetworkInterfaceType.FastEthernetT
                    or NetworkInterfaceType.FastEthernetFx
                    or NetworkInterfaceType.Tunnel))
            {
                continue;
            }

            var props = nic.GetIPProperties();
            var hasGateway = props.GatewayAddresses.Any(g =>
                g.Address.AddressFamily == AddressFamily.InterNetwork && !g.Address.Equals(IPAddress.Any));

            foreach (var unicast in props.UnicastAddresses)
            {
                samples.Add(new LanAddressSample(
                    unicast.Address,
                    nic.NetworkInterfaceType,
                    nic.Name,
                    nic.Description,
                    hasGateway));
            }
        }

        return LanAddressClassifier.BuildCandidates(samples, port);
    }

    public static BitmapImage CreateQrCode(string url) =>
        DecodeQrBitmap(PngByteQRCodeHelper.GetQRCode(url, QRCodeGenerator.ECCLevel.M, 8));

    public static string CreateQrCodeDataUrl(string url) =>
        "data:image/png;base64," + Convert.ToBase64String(PngByteQRCodeHelper.GetQRCode(url, QRCodeGenerator.ECCLevel.M, 8));

    private static BitmapImage DecodeQrBitmap(byte[] bytes)
    {
        using var stream = new MemoryStream(bytes);
        var image = new BitmapImage();
        image.BeginInit();
        image.CacheOption = BitmapCacheOption.OnLoad;
        image.StreamSource = stream;
        image.EndInit();
        image.Freeze();
        return image;
    }

    public async ValueTask DisposeAsync()
    {
        _disposed = true;
        _lanAddressMonitor.Dispose();
        StopTakeoverPinTimer();
        CancelFirewallCts();
        CancelEnrichmentCts();
        TabletSessions.Changed -= OnTabletSessionsChanged;
        _recordingGate = null;
        DisposeDictationRecognizer();
        // 关闭应用时只释放宿主，不从退出线程修改仍绑定到 WPF 的集合。
        await _gate.WaitAsync().ConfigureAwait(false);
        try
        {
            if (_server is { } server)
            {
                _server = null;
                using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
                try { await server.StopAsync(timeout.Token).ConfigureAwait(false); }
                finally { await server.DisposeAsync().ConfigureAwait(false); }
            }
        }
        finally { _gate.Release(); }
    }
}

/// <summary>电脑上显示的一项按角色控制的专属材料权限。</summary>
public sealed record JoinedPrivateCard(
    string Label,
    bool IsGranted,
    string AutomationId,
    RelayCommand ToggleGrantCommand)
{
    public string GrantStatus => IsGranted ? "已授权" : "未授权";
    public string GrantActionLabel => IsGranted ? "撤销" : "授权";
}

/// <summary>电脑上显示的一个已认领角色，带释放、管理员与专属材料授权操作。</summary>
public sealed record JoinedRole(
    string DisplayName,
    string AutomationId,
    bool IsAdmin,
    RelayCommand ReleaseCommand,
    RelayCommand ToggleAdminCommand,
    IReadOnlyList<JoinedPrivateCard> PrivateCards)
{
    public string AdminLabel => IsAdmin ? "取消管理员" : "设为管理员";
}

/// <summary>电脑端显示的单个平板连接及管理员状态。</summary>
public sealed record JoinedDevice(
    string Id,
    string Label,
    string RoleName,
    bool IsAdmin,
    bool Online);
