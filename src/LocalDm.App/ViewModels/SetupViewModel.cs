using System.Collections.ObjectModel;
using System.Windows;
using LocalDm.Core.Domain;
using LocalDm.Core.Hosting;
using LocalDm.Core.Import;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Storage;
using LocalDm.Infrastructure.NativeCli;
using LocalDm.Infrastructure.Voice;

namespace LocalDm.App.ViewModels;

/// <summary>云端语音模型档位；<see cref="Value"/> 为空串表示不启用云端音色。</summary>
public sealed record CloudVoiceModelOption(string Value, string DisplayName)
{
    public static CloudVoiceModelOption Disabled { get; } = new(string.Empty, "不启用（离线语音或字幕）");
}

/// <summary>
/// 设置页：真实连接诊断、model ID 列表、音色试听、外部工具状态与错误。
/// 仅展示两个 CLI 模型通道的发现状态；不读取登录凭据。
/// </summary>
public sealed partial class SetupViewModel : ObservableObject
{
    private readonly SettingsStore _settingsStore;
    private readonly IMagpieGateway _gateway;
    internal IMagpieGateway Gateway => _gateway;
    private readonly ITtsService _tts;
    private readonly HostDirector _director;
    private readonly IDictationService? _dictation;
    private ToolSettings _settings = ToolSettings.Default;

    public const string DefaultMicrophoneOption = "系统默认";

    /// <summary>载入时设置页里的音色。用来判断「用户是否真的在设置页改过音色」。</summary>
    private string _loadedVoiceId = string.Empty;
    private string _status = string.Empty;
    private string _modelId = string.Empty;
    private string _voiceId = string.Empty;
    private string _mineruExecutable = string.Empty;
    private string _ocrPythonPath = string.Empty;
    private bool _autoRead = true;
    private int _contextWindowTokens = ToolSettings.DefaultContextWindowTokens;
    private double _uiScale = ToolSettings.DefaultUiScale;
    private ChatWidthMode _chatWidthMode = ChatWidthMode.Standard;
    private bool _lightTheme;
    private bool _motion = true;
    private DictationMode _dictationMode = DictationMode.Vad;
    private int _dictationVadSilenceMs = ToolSettings.DefaultDictationVadSilenceMs;
    private string _selectedMicrophone = DefaultMicrophoneOption;
    private double _micTestLevel;
    private bool _isTestingMic;
    private IDisposable? _micMonitor;
    private bool _busy;
    private bool _discovering;
    private string? _modelProvider;
    private long _discoveryVersion;
    private ModelEntry? _selectedNativeModel;
    private CloudVoiceModelOption _selectedCloudVoiceModel = CloudVoiceModelOption.Disabled;
    private string _cloudVoiceId = string.Empty;
    private string _cloudVoiceApiKey = string.Empty;

    public SetupViewModel(
        SettingsStore settingsStore,
        IMagpieGateway gateway,
        ITtsService tts,
        HostDirector director,
        IDictationService? dictation = null)
    {
        _settingsStore = settingsStore;
        _gateway = gateway;
        _tts = tts;
        _director = director;
        _dictation = dictation;

        CheckConnectionCommand = new RelayCommand(CheckConnectionAsync, () => !Busy);
        CheckVoicesCommand = new RelayCommand(() => { RefreshVoices(); return Task.CompletedTask; }, () => !Busy);
        PreviewVoiceCommand = new RelayCommand(() => PreviewVoiceAsync(null), () => !Busy && AvailableVoices.Count > 0);
        RefreshMicrophonesCommand = new RelayCommand(() => { RefreshMicrophones(); return Task.CompletedTask; }, () => !Busy);
        ToggleMicTestCommand = new RelayCommand(() => { ToggleMicTest(); return Task.CompletedTask; }, () => !Busy && _dictation is not null);
        SaveCommand = new RelayCommand(SaveAsync, () => !Busy);
        ExportLogsCommand = new RelayCommand(ExportLogsAsync, () => Store is not null);
    }

    public ObservableCollection<string> AvailableModels { get; } = [];
    public ObservableCollection<ModelEntry> ModelEntries { get; } = [];
    public ObservableCollection<ModelEntry> NativeModels { get; } = [];
    public ObservableCollection<ModelGroup> ModelGroups { get; } =
    [
        new(ModelProvider.ClaudeNative, "Claude CLI"),
        new(ModelProvider.CodexNative, "Codex CLI"),
    ];

    public bool Discovering
    {
        get => _discovering;
        private set => SetProperty(ref _discovering, value);
    }

    public ModelEntry? SelectedNativeModel
    {
        get => _selectedNativeModel;
        set
        {
            if (SetProperty(ref _selectedNativeModel, value) && value is not null &&
                !string.IsNullOrEmpty(value.ModelId))
            {
                ModelId = value.ModelId;
                _modelProvider = value.Provider.ToString();
            }
        }
    }

    public ObservableCollection<VoiceOption> AvailableVoices { get; } = [];

    /// <summary>
    /// 云端语音档位。空值档表示不启用：下拉框里就只剩本机离线音色。
    /// 密钥不在这里：它只从环境变量或数据目录下的 DPAPI 密文读。
    /// </summary>
    public ObservableCollection<CloudVoiceModelOption> AvailableCloudVoiceModels { get; } =
    [
        CloudVoiceModelOption.Disabled,
        new("cosyvoice-v3-flash", "v3-flash（预置真人音色，最快）"),
        new("cosyvoice-v3-plus", "v3-plus（预置真人音色，音质更高）"),
        new("cosyvoice-v3.5-flash", "v3.5-flash（只能用自定义复刻音色）"),
        new("cosyvoice-v3.5-plus", "v3.5-plus（只能用自定义复刻音色，音质更高）"),
    ];

    public CloudVoiceModelOption SelectedCloudVoiceModel
    {
        get => _selectedCloudVoiceModel;
        set
        {
            if (value is not null)
            {
                SetProperty(ref _selectedCloudVoiceModel, value);
            }
        }
    }

    public string CloudVoiceId
    {
        get => _cloudVoiceId;
        set => SetProperty(ref _cloudVoiceId, value);
    }

    /// <summary>只用于写入：存盘或保存后立即清空，界面不长期展示明文密钥。</summary>
    public string CloudVoiceApiKey
    {
        get => _cloudVoiceApiKey;
        set => SetProperty(ref _cloudVoiceApiKey, value);
    }

    /// <summary>云端通道当前状态：未配密钥、配置不完整、已降级都会在这里说清楚。</summary>
    public string CloudVoiceNote => _tts is TtsService tts
        ? tts.CloudVoiceNote ?? "云端音色已启用，失败时改用离线语音或大屏字幕。"
        : string.Empty;

    public ObservableCollection<string> AvailableMicrophones { get; } = [DefaultMicrophoneOption];

    public bool HasDictation => _dictation is not null;

    public string SelectedMicrophone
    {
        get => _selectedMicrophone;
        set
        {
            if (SetProperty(ref _selectedMicrophone, string.IsNullOrWhiteSpace(value) ? DefaultMicrophoneOption : value) && IsTestingMic)
            {
                StopMicTest();
                StartMicTest();
            }
        }
    }

    public DictationMode DictationMode
    {
        get => _dictationMode;
        set
        {
            if (SetProperty(ref _dictationMode, value))
            {
                OnPropertyChanged(nameof(IsDictationVadMode));
                OnPropertyChanged(nameof(IsDictationPushToTalkMode));
            }
        }
    }

    public bool IsDictationVadMode
    {
        get => DictationMode == DictationMode.Vad;
        set
        {
            if (value)
            {
                DictationMode = DictationMode.Vad;
            }
        }
    }

    public bool IsDictationPushToTalkMode
    {
        get => DictationMode == DictationMode.PushToTalk;
        set
        {
            if (value)
            {
                DictationMode = DictationMode.PushToTalk;
            }
        }
    }

    public int DictationVadSilenceMs
    {
        get => _dictationVadSilenceMs;
        set => SetProperty(ref _dictationVadSilenceMs, value);
    }

    public double MicTestLevel
    {
        get => _micTestLevel;
        private set => SetProperty(ref _micTestLevel, value);
    }

    public bool IsTestingMic
    {
        get => _isTestingMic;
        private set
        {
            if (SetProperty(ref _isTestingMic, value))
            {
                OnPropertyChanged(nameof(MicTestLabel));
            }
        }
    }

    public string MicTestLabel => IsTestingMic ? "停止测试" : "测试麦克风";

    public RelayCommand RefreshMicrophonesCommand { get; }

    public RelayCommand ToggleMicTestCommand { get; }

    public string? LastSelectedPackageId => _lastSelectedPackageId;

    private string? _lastSelectedPackageId;

    /// <summary>静默记住上次选中的剧本包 ID 并写回设置文件，不触发整页快照刷新。</summary>
    public void RememberSelectedPackage(string? packageId)
    {
        var normalized = string.IsNullOrWhiteSpace(packageId) ? null : packageId.Trim();
        if (string.Equals(_lastSelectedPackageId, normalized, StringComparison.Ordinal))
        {
            return;
        }

        _lastSelectedPackageId = normalized;
        try
        {
            var current = _settingsStore.Load();
            if (!string.Equals(current.LastSelectedPackageId, normalized, StringComparison.Ordinal))
            {
                var updated = current with { LastSelectedPackageId = normalized };
                _settingsStore.Save(updated);
                _settings = updated;
            }
        }
        catch (Exception)
        {
            // 记住上次选中的剧本属于界面偏好，写盘失败不影响主流程。
        }
    }

    public TabletJoinViewModel? Tablet { get; set; }

    /// <summary>存档：用于写入运行日志，并在用户选择时导出指定局的原文。</summary>
    public SessionStore? Store { get; set; }

    public Func<string?>? ActiveSessionIdProvider { get; set; }

    public RelayCommand ExportLogsCommand { get; }

    /// <summary>先说明导出范围；默认只含运行日志，附加当前局原文需用户明确选择。</summary>
    private async Task ExportLogsAsync()
    {
        if (Store is not { } store)
        {
            return;
        }

        var path = System.IO.Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
            $"LocalDm-日志-{DateTime.Now:yyyyMMdd-HHmmss}.zip");
        try
        {
            var sessionId = ActiveSessionIdProvider?.Invoke();
            string? includeSessionId = null;
            if (sessionId is not null)
            {
                var choice = MessageBox.Show(
                    "默认范围：仅运行日志，不含设置、剧本原文或对局记录。\n\n是否附加当前这局的对话原文和公开时间线？其中可能含剧情，只在确实相关时选择“是”。",
                    "确认诊断包范围",
                    MessageBoxButton.YesNoCancel,
                    MessageBoxImage.Information,
                    MessageBoxResult.No);
                if (choice == MessageBoxResult.Cancel)
                {
                    return;
                }
                if (choice == MessageBoxResult.Yes)
                {
                    includeSessionId = sessionId;
                }
            }
            else if (MessageBox.Show(
                "将只导出运行日志，不含设置、剧本原文或对局记录。当前没有可供选择的活动局原文。是否继续？",
                "确认诊断包范围",
                MessageBoxButton.OKCancel,
                MessageBoxImage.Information,
                MessageBoxResult.Cancel) != MessageBoxResult.OK)
            {
                return;
            }

            await DiagnosticsBundle.CreateAsync(store, path, CancellationToken.None, includeSessionId);
            Status = includeSessionId is null
                ? $"日志已导出到桌面：{System.IO.Path.GetFileName(path)}。仅含运行日志，没有设置或对局原文。"
                : $"日志已导出到桌面：{System.IO.Path.GetFileName(path)}。包含当前局对话原文（含剧情），只发给帮助查问题的人。";
            System.Diagnostics.Process.Start("explorer.exe", $"/select,\"{path}\"");
        }
        catch (Exception ex)
        {
            LocalDm.Core.Diagnostics.RunLog.Write("Setup", "导出日志失败：" + ex.GetType().Name);
            Status = $"导出日志失败（{ex.GetType().Name}），请检查桌面是否可写。";
        }
    }

    public string Status
    {
        get => _status;
        private set => SetProperty(ref _status, value);
    }

    public string ModelId
    {
        get => _modelId;
        set
        {
            if (SetProperty(ref _modelId, value))
            {
                _modelProvider = ModelCatalog.ProviderFor(value)?.ToString();
            }
        }
    }

    public string VoiceId
    {
        get => _voiceId;
        set => SetProperty(ref _voiceId, value);
    }

    /// <summary>界面用浅色配色，切换后立即生效，保存后记住。</summary>
    public bool LightTheme
    {
        get => _lightTheme;
        set
        {
            if (SetProperty(ref _lightTheme, value))
            {
                Themes.ThemePalette.Apply(value);
            }
        }
    }

    /// <summary>是否启用界面动效，默认开启。</summary>
    public bool Motion
    {
        get => _motion;
        set => SetProperty(ref _motion, value);
    }

    /// <summary>
    /// 回复生成后是否自动朗读。关闭后只显示文字，仍可在每条回复旁单独重播。
    /// </summary>
    public bool AutoRead
    {
        get => _autoRead;
        set => SetProperty(ref _autoRead, value);
    }

    /// <summary>
    /// 所用模型的上下文窗口长度（tokens）。主持台按它判断上下文占用，
    /// 快满时自动把较早的对话整理成备忘。
    /// </summary>
    public int ContextWindowTokens
    {
        get => _contextWindowTokens;
        set => SetProperty(ref _contextWindowTokens, value);
    }

    /// <summary>
    /// 界面缩放倍数。与窗口上的 Ctrl+加号 / Ctrl+滚轮改的是同一个值：
    /// 在这里改会立即作用到窗口，窗口上改也会立刻反映到这个滑块。
    /// </summary>
    public double UiScale
    {
        get => _uiScale;
        set
        {
            var clamped = Math.Clamp(Math.Round(value, 2), ToolSettings.MinUiScale, ToolSettings.MaxUiScale);
            if (SetProperty(ref _uiScale, clamped))
            {
                OnPropertyChanged(nameof(UiScaleHint));
            }
        }
    }

    /// <summary>滑块旁边那行说明：写出当前倍数与快捷键。</summary>
    public string UiScaleHint =>
        $"当前 {UiScale:P0}；Ctrl+加号、Ctrl+减号、Ctrl+0 恢复，Ctrl+滚轮同样生效。";

    /// <summary>对话宽度档位：标准 / 宽 / 满宽。</summary>
    public ChatWidthMode ChatWidthMode
    {
        get => _chatWidthMode;
        set
        {
            if (SetProperty(ref _chatWidthMode, value))
            {
                OnPropertyChanged(nameof(IsChatWidthStandard));
                OnPropertyChanged(nameof(IsChatWidthWide));
                OnPropertyChanged(nameof(IsChatWidthFull));
            }
        }
    }

    public bool IsChatWidthStandard
    {
        get => ChatWidthMode == ChatWidthMode.Standard;
        set
        {
            if (value)
            {
                ChatWidthMode = ChatWidthMode.Standard;
            }
        }
    }

    public bool IsChatWidthWide
    {
        get => ChatWidthMode == ChatWidthMode.Wide;
        set
        {
            if (value)
            {
                ChatWidthMode = ChatWidthMode.Wide;
            }
        }
    }

    public bool IsChatWidthFull
    {
        get => ChatWidthMode == ChatWidthMode.Full;
        set
        {
            if (value)
            {
                ChatWidthMode = ChatWidthMode.Full;
            }
        }
    }

    public string MineruExecutable
    {
        get => _mineruExecutable;
        set => SetProperty(ref _mineruExecutable, value);
    }

    /// <summary>备用 OCR 的 Python 解释器；留空则依次退回环境变量与 python。</summary>
    public string OcrPythonPath
    {
        get => _ocrPythonPath;
        set => SetProperty(ref _ocrPythonPath, value);
    }

    /// <summary>只读展示：发给主持模型的固定规则。</summary>
    public string HostPromptText => HostNarration.FixedPromptTemplate;

    /// <summary>只读展示：导入剧本时起草流程用的提示词。</summary>
    public string FlowDraftPromptText => FlowDrafter.Prompt;

    public bool Busy
    {
        get => _busy;
        private set
        {
            if (SetProperty(ref _busy, value))
            {
                CheckConnectionCommand.RaiseCanExecuteChanged();
                CheckVoicesCommand.RaiseCanExecuteChanged();
                PreviewVoiceCommand.RaiseCanExecuteChanged();
                SaveCommand.RaiseCanExecuteChanged();
            }
        }
    }

    public RelayCommand CheckConnectionCommand { get; }

    public RelayCommand CheckVoicesCommand { get; }

    public RelayCommand PreviewVoiceCommand { get; }

    public RelayCommand SaveCommand { get; }

    public ToolSettings CurrentSettings => _settings;

    /// <summary>设置保存成功后触发；宿主据此让主持台立刻用上新配置，不必重启。</summary>
    public event EventHandler<ToolSettings>? SettingsSaved;

    public async Task LoadAsync(CancellationToken cancellationToken)
    {
        _settings = ModelSettingsMigration.Normalize(await _settingsStore.LoadAsync(cancellationToken));
        ModelId = _settings.ModelId ?? string.Empty;
        _modelProvider = _settings.ModelProvider;
        if (!string.IsNullOrWhiteSpace(ModelId) && !AvailableModels.Contains(ModelId))
        {
            AvailableModels.Add(ModelId);
        }
        VoiceId = _settings.VoiceId ?? string.Empty;
        CloudVoiceId = _settings.CloudVoiceId ?? string.Empty;
        SelectedCloudVoiceModel = AvailableCloudVoiceModels.FirstOrDefault(option =>
            string.Equals(option.Value, _settings.CloudVoiceModel, StringComparison.OrdinalIgnoreCase))
            ?? CloudVoiceModelOption.Disabled;
        CloudVoiceApiKey = string.Empty;
        ReadReceipt();
        ApplyCloudVoice(_settings);
        AutoRead = _settings.AutoRead;
        ContextWindowTokens = _settings.ContextWindowTokens;
        UiScale = _settings.UiScale;
        ChatWidthMode = _settings.ChatWidthMode;
        if (_lightTheme != _settings.LightTheme)
        {
            _lightTheme = _settings.LightTheme;
            OnPropertyChanged(nameof(LightTheme));
        }
        Motion = _settings.Motion;
        _loadedVoiceId = VoiceId;
        MineruExecutable = _settings.MineruExecutable ?? string.Empty;
        OcrPythonPath = _settings.OcrPythonPath ?? string.Empty;
        RefreshVoices();

        // 空设置跟随产品默认音色；RefreshVoices 选出的可用项只是界面回退，
        // 不能当成主持人明确选择并写回设置。
        if (string.IsNullOrWhiteSpace(_settings.VoiceId))
        {
            _loadedVoiceId = VoiceId;
        }

        DictationMode = _settings.DictationMode;
        DictationVadSilenceMs = _settings.DictationVadSilenceMs;
        _lastSelectedPackageId = _settings.LastSelectedPackageId;
        RefreshMicrophones();
        var savedMic = _settings.DictationDeviceName;
        if (!string.IsNullOrWhiteSpace(savedMic))
        {
            if (!AvailableMicrophones.Contains(savedMic))
            {
                AvailableMicrophones.Add(savedMic);
            }
            SelectedMicrophone = savedMic;
        }
        else
        {
            SelectedMicrophone = DefaultMicrophoneOption;
        }

        // 启动时恢复设置后立即发现；不阻塞加载页面。
        _ = RefreshModelsAsync(cancellationToken);
    }

    /// <summary>刷新结果按代次更新，避免旧结果覆盖新的用户操作。</summary>
    public async Task RefreshModelsAsync(CancellationToken cancellationToken)
    {
        var version = Interlocked.Increment(ref _discoveryVersion);
        Discovering = true;
        IReadOnlyList<ModelEntry> discovered;
        try
        {
            discovered = _gateway is CompositeModelGateway composite
                ? await composite.DiscoverModelsWithCapabilitiesAsync(cancellationToken)
                : (await _gateway.ListModelsAsync(cancellationToken))
                    .Where(id => ModelCatalog.TryResolveSelection(id, null, out _))
                    .Select(id => new ModelEntry(id, ModelCatalog.ProviderFor(id)!.Value,
                        ModelAvailability.Unverified, id + "（未验证）", "候选模型"))
                    .ToArray();
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            if (version == Interlocked.Read(ref _discoveryVersion)) Discovering = false;
            return;
        }
        catch (Exception)
        {
            discovered = [];
        }

        if (version != Interlocked.Read(ref _discoveryVersion)) return;
        void ApplyCurrent()
        {
            if (version != Interlocked.Read(ref _discoveryVersion)) return;
            ApplyDiscovered(discovered);
            Discovering = false;
        }
        var dispatcher = Application.Current?.Dispatcher;
        if (dispatcher is not null && !dispatcher.CheckAccess())
            await dispatcher.InvokeAsync(ApplyCurrent);
        else ApplyCurrent();
    }

    private void ApplyDiscovered(IReadOnlyList<ModelEntry> discovered)
    {
        var entries = discovered.ToList();
        if (ModelCatalog.TryResolveSelection(ModelId, _modelProvider, out var source) &&
            !entries.Any(e => e.ModelId == ModelId && e.Provider.ToString() == _modelProvider))
        {
            entries.Add(new ModelEntry(ModelId, source, ModelAvailability.Cached,
                ModelId + "（当前选择，未验证）", "已保存设置"));
        }
        foreach (var cached in ModelEntries.Where(e =>
            !string.IsNullOrWhiteSpace(e.ModelId) &&
            !entries.Any(x => x.ModelId == e.ModelId && x.Provider == e.Provider)))
            entries.Add(cached with { Availability = ModelAvailability.Cached,
                DisplayName = cached.ModelId + "（上次发现，未验证）", DiscoveryMethod = "缓存" });

        var selectedId = ModelId;
        var selectedProvider = _modelProvider;
        ModelEntries.Clear();
        NativeModels.Clear();
        AvailableModels.Clear();
        foreach (var entry in entries.DistinctBy(e => (e.Provider, e.ModelId)))
        {
            ModelEntries.Add(entry);
            NativeModels.Add(entry);
            if (!string.IsNullOrWhiteSpace(entry.ModelId) && !AvailableModels.Contains(entry.ModelId)) AvailableModels.Add(entry.ModelId);
        }
        ModelId = selectedId;
        _modelProvider = selectedProvider;
        SyncSelectedGroup();
        OnPropertyChanged(nameof(AvailableModels));
        Status = $"发现 {entries.Count(e => !string.IsNullOrWhiteSpace(e.ModelId))} 个候选；登录不等于模型可用。" +
            (string.IsNullOrWhiteSpace(ModelId) ? " 请明确选择 Claude CLI 或 Codex CLI 模型。" : " 当前选择尚需实际调用验证。");
    }

    private void SyncSelectedGroup()
    {
        var current = ModelEntries.FirstOrDefault(e =>
            e.ModelId == ModelId && e.Provider.ToString() == _modelProvider);
        _selectedNativeModel = current?.Provider is ModelProvider.ClaudeNative or ModelProvider.CodexNative
            ? current : null;
        OnPropertyChanged(nameof(SelectedNativeModel));
    }

    private async Task CheckConnectionAsync()
    {
        Busy = true;
        try { await RefreshModelsAsync(CancellationToken.None); }
        finally { Busy = false; }
    }

    internal void RefreshVoices()
    {
        AvailableVoices.Clear();
        foreach (var voice in _tts.GetChineseVoices())
        {
            AvailableVoices.Add(new VoiceOption(voice));
        }

        if (AvailableVoices.Count == 0 && _tts is TtsService { SupportsCaptionFallback: true })
        {
            AvailableVoices.Add(new VoiceOption(new TtsVoice { Name = "local-captions", Culture = "zh-CN" }));
            VoiceId = "local-captions";
            Status = "未检测到可用音色，自动朗读时改用高亮字幕。";
            return;
        }
        if (AvailableVoices.Count > 0 && !AvailableVoices.Any(v => v.Name == VoiceId))
        {
            var preferred = DashScopeVoiceCatalog.ForVoice(DashScopeCosyVoiceOptions.DefaultVoice);
            VoiceId = AvailableVoices.FirstOrDefault(v => v.Name == preferred)?.Name ?? AvailableVoices[0].Name;
        }

        Status = AvailableVoices.Count == 0
            ? "本机没有可用的中文声音：文字仍会显示，只有播音不可用。"
            : $"检测到 {AvailableVoices.Count} 个中文声音。";
    }

    public async Task PreviewVoiceAsync(string? voiceIdOverride = null)
    {
        if (Busy || AvailableVoices.Count == 0)
        {
            return;
        }
        var targetVoice = string.IsNullOrWhiteSpace(voiceIdOverride) ? VoiceId : voiceIdOverride;
        Busy = true;
        try
        {
            var item = new SpeechItem
            {
                SpeechId = Guid.NewGuid().ToString("N"),
                RequestId = "setup-preview",
                GenerationId = "setup-preview",
                SafeText = "这是音色试听，只读出这一句。",
            };
            await _tts.SpeakAsync(item, string.IsNullOrWhiteSpace(targetVoice) ? null : targetVoice, CancellationToken.None);
            Status = "试听完成。";
        }
        catch (DomainRuleException ex)
        {
            Status = ex.PublicReason;
        }
        finally
        {
            Busy = false;
        }
    }

    /// <summary>
    /// 这次要写盘的音色。
    /// 用户确实在设置页改过 → 用这里的；否则沿用磁盘上的当前值
    /// （主持台也可能改过音色，设置页拿启动时的旧快照覆盖回去就把它弄丢了）。
    /// </summary>
    private string? ResolveVoiceId()
    {
        if (VoiceId != _loadedVoiceId)
        {
            return string.IsNullOrWhiteSpace(VoiceId) ? null : VoiceId.Trim();
        }

        return _settingsStore.Load().VoiceId;
    }

    public void RefreshMicrophones()
    {
        var current = SelectedMicrophone;
        AvailableMicrophones.Clear();
        AvailableMicrophones.Add(DefaultMicrophoneOption);
        if (_dictation is not null)
        {
            try
            {
                foreach (var dev in _dictation.ListInputDevices())
                {
                    if (!string.IsNullOrWhiteSpace(dev) && !AvailableMicrophones.Contains(dev))
                    {
                        AvailableMicrophones.Add(dev);
                    }
                }
            }
            catch
            {
            }
        }

        SelectedMicrophone = AvailableMicrophones.Contains(current) ? current : DefaultMicrophoneOption;
    }

    private void ToggleMicTest()
    {
        if (IsTestingMic)
        {
            StopMicTest();
        }
        else
        {
            StartMicTest();
        }
    }

    private void StartMicTest()
    {
        if (_dictation is null)
        {
            return;
        }

        StopMicTest();
        var device = SelectedMicrophone == DefaultMicrophoneOption ? null : SelectedMicrophone;
        var monitor = _dictation.StartInputMonitor(device, level =>
        {
            var pct = Math.Round(Math.Clamp(level, 0.0, 1.0) * 100.0, 1);
            var dispatcher = Application.Current?.Dispatcher;
            if (dispatcher is not null && !dispatcher.CheckAccess())
            {
                dispatcher.BeginInvoke(() => MicTestLevel = pct);
            }
            else
            {
                MicTestLevel = pct;
            }
        });

        if (monitor is null)
        {
            Status = "没有找到可用的麦克风，或系统未授权录音权限。";
            IsTestingMic = false;
            MicTestLevel = 0;
            return;
        }

        _micMonitor = monitor;
        IsTestingMic = true;
    }

    public void StopMicTest()
    {
        _micMonitor?.Dispose();
        _micMonitor = null;
        IsTestingMic = false;
        MicTestLevel = 0;
    }

    private async Task SaveAsync()
    {
        StopMicTest();
        var requested = ModelId.Trim();
        ModelProvider? provider = null;
        if (!string.IsNullOrEmpty(requested))
        {
            if (!ModelCatalog.TryResolveSelection(requested, _modelProvider, out var selected))
            {
                Status = "模型 ID 无效，请明确选择 Claude CLI 或 Codex CLI 模型。";
                return;
            }
            provider = selected;
        }

        try
        {
            // 主持台也能改音色。只有「用户确实在设置页动过音色」时才用这里的值；
            // 否则沿用磁盘上的当前值 —— 否则设置页会拿启动时的旧值把主持台的选择悄悄退回去。
            var voiceId = ResolveVoiceId();
            var persisted = _settingsStore.Load();

            _settings = new ToolSettings
            {
                Experience = persisted.Experience,
                BeforeExperience = persisted.BeforeExperience,
                ListeningFeedback = persisted.ListeningFeedback,
                MagpieBaseUri = ToolSettings.DefaultMagpieUri,
                ModelId = provider is null ? null : ModelCatalog.Canonicalize(requested),
                ModelProvider = provider?.ToString(),
                MineruExecutable = string.IsNullOrWhiteSpace(MineruExecutable) ? null : MineruExecutable.Trim(),
                OcrPythonPath = string.IsNullOrWhiteSpace(OcrPythonPath) ? null : OcrPythonPath.Trim(),
                VoiceId = voiceId,
                CloudVoiceModel = string.IsNullOrWhiteSpace(SelectedCloudVoiceModel.Value)
                    ? null
                    : SelectedCloudVoiceModel.Value,
                CloudVoiceId = string.IsNullOrWhiteSpace(CloudVoiceId) ? null : CloudVoiceId.Trim(),
                AutoRead = AutoRead,
                InputHint = _settings.InputHint,
                ContextWindowTokens = ContextWindowTokens,
                UiScale = UiScale,
                ChatWidthMode = ChatWidthMode,
                LightTheme = LightTheme,
                Motion = Motion,
                DictationMode = DictationMode,
                DictationVadSilenceMs = DictationVadSilenceMs,
                DictationDeviceName = SelectedMicrophone == DefaultMicrophoneOption ? null : SelectedMicrophone,
                LastSelectedPackageId = _lastSelectedPackageId ?? persisted.LastSelectedPackageId,
                // 这几项在主持台改，设置页只负责原样带回。
                HostAutonomyMode = persisted.HostAutonomyMode,
                ProactiveSpeechEnabled = persisted.ProactiveSpeechEnabled,
                TabletMentionOnly = persisted.TabletMentionOnly,
                SpeechSpeed = persisted.SpeechSpeed,
            };
            _settings.Validate();
            await _settingsStore.SaveAsync(_settings, CancellationToken.None);
            SaveCloudVoiceApiKey();
            ApplyCloudVoice(_settings);
            RefreshVoices();
            ModelId = _settings.ModelId ?? string.Empty;
            Themes.ThemePalette.Apply(_settings.LightTheme);
            // 只在确实写盘成功后才推进「用户已改过音色」的标记：
            // 否则校验或写盘失败时，下一次保存会走「没改过」分支把本次选择丢掉。
            _loadedVoiceId = VoiceId;
            Status = "设置已保存。";
            OnPropertyChanged(nameof(CurrentSettings));
            SettingsSaved?.Invoke(this, _settings);
        }
        catch (DomainRuleException ex)
        {
            Status = ex.PublicReason;
        }
    }

    /// <summary>数据根目录（settings.json 所在目录的同级）；百炼密钥以 DPAPI 密文存在它下面。</summary>
    internal string DataRootPath => System.IO.Path.GetDirectoryName(_settingsStore.SettingsPath) ?? string.Empty;

    private void ApplyCloudVoice(ToolSettings settings)
    {
        if (_tts is TtsService concrete)
        {
            CloudVoiceConfigurator.Apply(concrete, settings, DataRootPath);
        }

        OnPropertyChanged(nameof(CloudVoiceNote));
    }

    /// <summary>只写不读：界面输入框保留明文的时间越短越好，存完立刻清空。</summary>
    private void SaveCloudVoiceApiKey()
    {
        if (string.IsNullOrWhiteSpace(CloudVoiceApiKey))
        {
            return;
        }

        try
        {
            DashScopeApiKeyStore.Save(DataRootPath, CloudVoiceApiKey);
        }
        finally
        {
            CloudVoiceApiKey = string.Empty;
        }
    }
}
