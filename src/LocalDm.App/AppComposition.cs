using System.IO;
using System.Windows;
using LocalDm.App.Demo;
using LocalDm.App.Input;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Hosting;
using LocalDm.Core.Import;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Import;
using LocalDm.Infrastructure.NativeCli;
using LocalDm.Infrastructure.Storage;
using LocalDm.Infrastructure.Voice;
using LocalDm.Infrastructure.Voice.Dictation;

namespace LocalDm.App;

/// <summary>
/// 组合根：唯一装配外部适配器与视图模型的地方。
/// 不把原包、工具 stderr 或私有剧本对象绑定到界面；界面只拿到脱敏状态与公开投影。
/// </summary>
public sealed class AppComposition : IDisposable
{
    private readonly SessionContext _context;
    private readonly Task _ttsWarmup;
    private readonly bool _enableHostWarmup;
    private IDictationService? _dictation;
    private HostViewModel? _host;
    private TabletJoinViewModel? _tablet;
    private LibraryViewModel? _library;

    private AppComposition(
        SessionContext context,
        CompositeModelGateway modelGateway,
        ITtsService tts,
        HostDirector director,
        ShowControlCueBus showControlBus,
        HostInputController input,
        Task ttsWarmup,
        bool enableHostWarmup)
    {
        _context = context;
        _ttsWarmup = ttsWarmup;
        _enableHostWarmup = enableHostWarmup;
        ModelGateway = modelGateway;
        Tts = tts;
        Director = director;
        ShowControlBus = showControlBus;
        Input = input;
    }

    public CompositeModelGateway ModelGateway { get; }

    public ITtsService Tts { get; }

    public HostDirector Director { get; }
    public ShowControlCueBus ShowControlBus { get; }

    public HostInputController Input { get; }

    public SettingsStore Settings => _context.Settings;

    /// <summary>
    /// 界面缩放与对话宽度变了：窗口据此改 LayoutTransform 与宽度绑定。
    /// 组合根不认识窗口，由宿主（App）挂上来。
    /// </summary>
    public Action<ToolSettings>? ApplyUiSettings { get; set; }

    public string DataRoot => _context.DataRoot;

    public ISessionStore Store => _context.Store;

    public static async Task<AppComposition> CreateAsync(CancellationToken cancellationToken)
    {
        var context = await SessionContext.OpenAsync(dataRoot: null, cancellationToken);
        return await CreateFromContextAsync(context, cancellationToken, enableHostWarmup: true);
    }

    /// <summary>供自动化测试注入独立的临时数据根目录；默认关闭进入主持台外部进程预热。</summary>
    public static async Task<AppComposition> CreateFromContextAsync(
        SessionContext context,
        CancellationToken cancellationToken,
        bool enableHostWarmup = false,
        ITtsService? ttsService = null)
    {
        await context.Settings.RetireLegacyModelSettingsAsync(cancellationToken);

        var modelGateway = CompositeModelGateway.CreateDefault();
        // 测试进程设了 LOCALDM_TEST_SILENT：漏传静音 TTS 就当场失败，免得测试从音箱出声。
        if (ttsService is null && Environment.GetEnvironmentVariable("LOCALDM_TEST_SILENT") == "1")
            throw new InvalidOperationException("测试必须给 AppComposition 注入静音 TTS（SilentTts）。");
        var tts = ttsService ?? new TtsService(context.DataRoot);
        // 云端真人音色：有密钥（环境变量或 DPAPI 密文）才开通道，否则下拉框里不出现。
        var initialSettings = context.Settings.Load();
        if (tts is TtsService concreteTts)
        {
            CloudVoiceConfigurator.Apply(concreteTts, initialSettings, context.DataRoot);
            if (initialSettings.Experience is { } pack) concreteTts.SetVolume(pack.Soundscapes.Volume);
        }
        var showControlBus = new ShowControlCueBus();
        var director = new HostDirector(modelGateway, tts, showControlBus);
        var input = new HostInputController(new HostIntentRouter());

        var warmup = Task.CompletedTask;

        return new AppComposition(context, modelGateway, tts, director, showControlBus, input, warmup, enableHostWarmup);
    }

    public async Task<ShellViewModel> CreateShellAsync(CancellationToken cancellationToken)
    {
        var settings = await Settings.LoadAsync(cancellationToken);

        // 探测最长 5 秒：有界等待，超时先放行。
        // 别把主窗口的出现推迟到探测结束 —— 那正是我们要解决的「点了没反应」。
        await Task.WhenAny(_ttsWarmup, Task.Delay(TimeSpan.FromSeconds(1)));

        _dictation = OnlineDictationService.IsProvisioned(_context.DataRoot)
            ? new OnlineDictationService(_context.DataRoot)
            : new DictationService(new DictationModelStore(_context.DataRoot));
        _dictation.Configure(ToDictationOptions(settings));
        var setup = new SetupViewModel(Settings, ModelGateway, Tts, Director, _dictation);
        var dispatcher = new LocalDm.Core.Game.CommandDispatcher(_context.Store);
        var host = new HostViewModel(
            Director,
            // 每次都从磁盘读当前设置：设置页刚保存的 model ID 立刻生效
            () => Settings.Load(),
            Input.Router,
            dispatcher,
            _context.Store,
            Tts,
            // 主持台切换音色：读改写当前设置，不覆盖其它字段。
            // 写失败要把原因带回界面，不能静默丢掉这次选择。
            voiceId =>
            {
                try
                {
                    var current = Settings.Load();
                    Settings.Save(current with { VoiceId = voiceId });
                    return null;
                }
                catch (Exception ex)
                {
                    LocalDm.Core.Diagnostics.RunLog.Write("Settings", "保存音色失败：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(Convert.ToString(ex.Message)));
                    return "设置文件写入失败";
                }
            },
            _dictation,
            ShowControlBus,
            ProactiveOptions.Default,
            autonomyMode =>
            {
                try
                {
                    var current = Settings.Load();
                    Settings.Save(current with { HostAutonomyMode = autonomyMode });
                }
                catch (Exception ex)
                {
                    LocalDm.Core.Diagnostics.RunLog.Write("Settings", "保存自主模式失败：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(Convert.ToString(ex.Message)));
                }
            },
            proactiveSpeechEnabled =>
            {
                try
                {
                    var current = Settings.Load();
                    Settings.Save(current with { ProactiveSpeechEnabled = proactiveSpeechEnabled });
                }
                catch (Exception ex)
                {
                    LocalDm.Core.Diagnostics.RunLog.Write("Settings", "保存主动说话开关失败：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(Convert.ToString(ex.Message)));
                }
            },
            tabletMentionOnly =>
            {
                try
                {
                    var current = Settings.Load();
                    Settings.Save(current with { TabletMentionOnly = tabletMentionOnly });
                }
                catch (Exception ex)
                {
                    LocalDm.Core.Diagnostics.RunLog.Write("Settings", "保存平板 @主持人 开关失败：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(Convert.ToString(ex.Message)));
                }
            });
        var library = new LibraryViewModel(Path.Combine(_context.DataRoot, "packages"));
        _host = host;
        var feedSource = new CurrentSessionPublicFeedSource(
            (LocalDm.Core.Ports.IPublicMessageFeed)_context.Store,
            host.Session,
            System.Windows.Application.Current.Dispatcher);
        var tablet = new TabletJoinViewModel(
            feedSource,
            speech: new TabletSpeechBridge(host, System.Windows.Application.Current.Dispatcher, () => setup.SpeechSpeed),
            ui: new CurrentSessionTabletUiSource(feedSource, host.Session, System.Windows.Application.Current.Dispatcher)
            {
                Host = host,
                PublicPalette = package => library.PublicCoverFor(package)?.Palette,
                HostModelId = () => setup.CurrentSettings.ModelId,
                Palette = () => setup.CurrentSettings.Experience?.Themes is { } slots
                    ? new LocalDm.Core.Tablet.TabletPalettePair(slots.Dark, slots.Light) : null,
            },
            flow: new TabletFlowBridge(host.Session, System.Windows.Application.Current.Dispatcher),
            grantStorePath: Path.Combine(_context.DataRoot, "tablet-card-grants.json"),
            whisper: new TabletWhisperBridge(host, System.Windows.Application.Current.Dispatcher),
            readingProgressStore: _context.Store as LocalDm.Core.Ports.IReadingProgressStore,
            sharedBoardStore: _context.Store as LocalDm.Core.Ports.ISharedBoardStore,
            modelGateway: ModelGateway,
            modelConfig: () => (setup.CurrentSettings.ModelId, setup.CurrentSettings.ModelProvider));
        host.Session.SetSeatStartGuard(() => tablet.CanStartWithSeats);
        host.AdminRoleNames = () => tablet.CurrentSeatState?.ConnectedDevices()
            .Where(d => d.IsAdmin && d.RoleId is not null)
            .Select(d => d.RoleName).Distinct(StringComparer.Ordinal).ToArray() ?? [];
        tablet.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName == nameof(TabletJoinViewModel.ConnectedDevices) && host.Session.IsStartVisible)
                host.Session.NotifySeatStartChanged();
        };
        host.TabletContent = tablet.TabletContent;
        host.HasCardGrant = tablet.HasCardGrant;
        host.SetPrivateWhisperPusherSource(() => tablet.WhisperPusher);
        host.SetPrivateAudioReceiptSource(tablet.PlayedRoles);
        tablet.PrivateAudioPlayedAsync = (sessionId, phaseId, cueId, roleId, ct) =>
            host.RecordPrivateAudioPlayedAsync(sessionId, cueId, roleId, phaseId, ct);
        host.SetTabletRecordingSource(() => tablet.IsTabletRecording, tablet.TryRunIfNoTabletRecording);
        host.Session.Committed += (_, _) =>
        {
            tablet.NotifyTabletEvent("state");
            var sessionSnapshot = host.Session.ReadSnapshot().Session;
            if (sessionSnapshot is not null
                && sessionSnapshot.State is SessionState.Playing or SessionState.Paused or SessionState.Revealed)
            {
                tablet.PrewarmMaterials(
                    sessionSnapshot.ReleasedMaterialIds,
                    includeAllAvailableWhenEmpty: true);
            }
        };
        host.PublicMessageCommitted += (_, message) => tablet.NotifyPublicMessage(message);
        host.PublicStreamUpdated += (_, update) => tablet.NotifyPublicStream(update.SessionId, update.MessageId, update.Text, update.Done);
        host.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName is nameof(HostViewModel.IsBusy)
                or nameof(HostViewModel.IsSpeaking)
                or nameof(HostViewModel.HasPendingCorrection)
                or nameof(HostViewModel.PendingCorrectionId)
                or nameof(HostViewModel.HostAutonomyMode)
                or nameof(HostViewModel.CuePlaybackCursor)
                or nameof(HostViewModel.CountdownSnapshot)
                or nameof(HostViewModel.HintTopics)
                or nameof(HostViewModel.HintTopicStates)
                or nameof(HostViewModel.ShowOpeningSpeech)
                or nameof(HostViewModel.ShowSuggestions)
                or nameof(HostViewModel.CanReplay)
                or nameof(HostViewModel.CanReplayPhaseScript))
            {
                tablet.NotifyTabletEvent("state");
            }
            else if (e.PropertyName is nameof(HostViewModel.CurrentSpeechSentenceIndex))
            {
                tablet.NotifyTabletEvent("speech");
            }
        };
        setup.PropertyChanged += (_, e) =>
        {
            if (e.PropertyName is nameof(SetupViewModel.SpeechSpeed))
            {
                tablet.NotifyTabletEvent("state");
            }
        };
        setup.Tablet = tablet;
        setup.Store = _context.Store as SessionStore;
        setup.ActiveSessionIdProvider = () => host.Session.Session?.SessionId;
        _tablet = tablet;
        library.Tablet = tablet;
        _library = library;

        async Task LoadCurrentPackageAsync(ScriptPackage package)
        {
            // 先关旧局的网页，再换桌面会话，避免旧卡目录读到新局的消息。
            var row = library.AllPackages.FirstOrDefault(p => p.PackageId == package.PackageId);
            await tablet.SetPackageAsync(package, row?.FilePath, async () =>
            {
                await host.LoadPackageAsync(package);
                if (!ReferenceEquals(host.Session.Package, package))
                {
                    throw new DomainRuleException(
                        DomainErrorCode.PACKAGE_MISMATCH,
                        string.IsNullOrWhiteSpace(host.Status)
                            ? "桌面剧本未装载完成，平板服务保持关闭。"
                            : host.Status);
                }
            });
        }

        host.Session.RestartWithOptionsRequested += async (_, args) =>
        {
            try
            {
                // 和换剧本走同一把锁：先归档再复位平板（支持保留座位重玩或完全重置）。
                var row = library.AllPackages.FirstOrDefault(p => p.PackageId == args.Package.PackageId);
                await tablet.SetPackageAsync(args.Package, row?.FilePath, () => host.RestartPackageAsync(args.Package), restart: true, keepSeats: args.KeepSeats);
            }
            catch (Exception ex)
            {
                LocalDm.Core.Diagnostics.RunLog.Write("App", "重新开始失败：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(Convert.ToString(ex)));
                host.ReportProblem("重新开始失败，原来的进度没有动。");
            }
        };

        // 导入向导：识别与建包走同一份服务，起草流程用同一个模型。
        // 服务每次现造：设置页刚改的 MinerU / OCR 路径立刻生效。
        var wizard = new ImportWizardViewModel(
            _context.DataRoot,
            Path.Combine(_context.DataRoot, "packages"),
            () =>
            {
                var current = Settings.Load();
                return new ScriptImportService(new ScriptImportOptions
                {
                    DataRoot = _context.DataRoot,
                    MineruExecutable = current.MineruExecutable,
                    OcrPythonPath = current.OcrPythonPath,
                });
            },
            new FlowDrafter(ModelGateway),
            () => Settings.Load().ModelId,
            () => Settings.Load().ModelProvider,
            new PublicIntroExtractor(ModelGateway));

        // 保存设置后音色及界面设置立即生效；模型调用使用每次读取的显式选择。
        setup.SettingsSaved += (_, saved) =>
        {
            if (Tts is TtsService concrete)
            {
                CloudVoiceConfigurator.Apply(concrete, saved, _context.DataRoot);
            }

            host.RefreshVoices();
            host.ApplySettingsVoice(saved.VoiceId);
            host.ApplySettingsProactiveSpeechEnabled(saved.ProactiveSpeechEnabled);
            host.ApplySettingsTabletMentionOnly(saved.TabletMentionOnly);
            _dictation?.Configure(ToDictationOptions(saved));
            ApplyUiSettings?.Invoke(saved);
            tablet.NotifyTabletEvent("state");
        };

        // 启动时先把上次的缩放与对话宽度交给窗口。
        ApplyUiSettings?.Invoke(settings);

        // 先建立壳，再让首页的开局动作装入剧本（切页由 ShellViewModel 负责）
        Func<Task>? onHostEntered = _enableHostWarmup
            ? () =>
            {
                var current = Settings.Load();
                return ModelGateway.WarmUpCodexAsync(current.ModelId, current.ModelProvider, CancellationToken.None);
            }
            : null;
        var shell = new ShellViewModel(library, setup, host, wizard, onHostEntered);
        tablet.Administration = new TabletAdministrationBridge(library, host.Session, System.Windows.Application.Current.Dispatcher,
            async package => { await LoadCurrentPackageAsync(package); shell.ShowHostCommand.Execute(null); },
            async package =>
            {
                var row = library.AllPackages.FirstOrDefault(p => p.PackageId == package.PackageId);
                await tablet.SetPackageAsync(package, row?.FilePath, () => host.RestartPackageAsync(package), restart: true);
            })
        {
            Host = host,
            EndSession = async () =>
            {
                await tablet.SetPackageAsync(null, null, host.EndSessionAsync, endedSessionId: host.Session.Session?.SessionId);
                shell.ShowLibraryCommand.Execute(null);
            }
        };

        // 导入建好一本：刷新剧本库。平板主控模式下切回书架并广播状态供平板选本，不从 PC 抢占切本；离线模式保持原行为。
        shell.ImportCompleted += async (_, package) =>
        {
            try
            {
                await library.LoadAsync(CancellationToken.None);
                if (tablet.IsRunning)
                {
                    tablet.NotifyTabletEvent("state");
                    library.SetStatus($"已导入「{package.Title}」，请在平板端选本开局。");
                    shell.ShowLibraryCommand.Execute(null);
                    return;
                }
                await LoadCurrentPackageAsync(package);
                shell.ShowHostCommand.Execute(null);
            }
            catch (Exception ex)
            {
                LocalDm.Core.Diagnostics.RunLog.Write("App", "导入后装载剧本失败：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(Convert.ToString(ex)));
                host.ReportProblem("导入完成，但装载失败，请从剧本库重新打开。");
            }
        };
        library.PackageOpened += async (_, package) =>
        {
            if (tablet.IsRunning)
            {
                library.SetStatus("当前处于平板主控模式，请在平板端选本开局。");
                return;
            }
            try
            {
                await LoadCurrentPackageAsync(package);
            }
            catch (DomainRuleException ex)
            {
                LocalDm.Core.Diagnostics.RunLog.Write("App", "装载剧本被拒绝：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(Convert.ToString(ex)));
                host.ReportProblem(ex.PublicReason);
            }
            catch (Exception ex)
            {
                // 事件处理器是 async void：异常必须在这里吃掉，
                // 否则会变成未处理异常把整个应用带走。
                LocalDm.Core.Diagnostics.RunLog.Write("App", "装载剧本失败：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(Convert.ToString(ex)));
                host.ReportProblem("装载剧本失败，请重试或换一个剧本。");
            }
        };

        await shell.InitializeAsync(cancellationToken);

        return shell;
    }

    /// <summary>软件启动后调一次：起平板服务，并在后台给已有剧本包补平板材料（读旁路文件，没有才准备）。</summary>
    public async Task StartTabletAsync()
    {
        if (_tablet is null) { return; }
        await _tablet.StartAsync();
        var rows = _library?.AllPackages.ToArray() ?? [];
        _ = Task.Run(async () =>
        {
            var currentSettings = Settings.Load();
            foreach (var row in rows.Where(r => r.Package.Tablet is null && !string.IsNullOrEmpty(r.FilePath)))
            {
                try
                {
                    await LocalDm.Infrastructure.Import.TabletMaterials.EnsureAsync(
                        row.Package,
                        row.FilePath,
                        ModelGateway,
                        currentSettings.ModelId,
                        currentSettings.ModelProvider);
                }
                catch (Exception ex) { LocalDm.Core.Diagnostics.RunLog.Write("Tablet", "后台补材料失败：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(Convert.ToString(ex.GetType().Name))); }
            }
        });
    }

    public Task StopTabletAsync() => _tablet?.DisposeAsync().AsTask() ?? Task.CompletedTask;

    public Task StopTtsAsync()
    {
        if (Tts is IAsyncDisposable asyncDisposable)
            return asyncDisposable.DisposeAsync().AsTask();
        Tts.Stop();
        return Task.CompletedTask;
    }

    private static DictationOptions ToDictationOptions(ToolSettings settings) => new()
    {
        Mode = settings.DictationMode,
        VadSilenceMs = settings.DictationVadSilenceMs,
        DeviceName = settings.DictationDeviceName,
    };

    public void Dispose()
    {
        if (_tablet is not null)
        {
            var disposeTask = Task.Run(async () => await _tablet.DisposeAsync());
            if (!disposeTask.IsCompleted
                && System.Windows.Application.Current?.Dispatcher is { } dispatcher
                && dispatcher.CheckAccess())
            {
                var frame = new System.Windows.Threading.DispatcherFrame();
                _ = disposeTask.ContinueWith(
                    _ => dispatcher.BeginInvoke(System.Windows.Threading.DispatcherPriority.Send, () => frame.Continue = false),
                    TaskScheduler.Default);
                if (!disposeTask.IsCompleted)
                {
                    System.Windows.Threading.Dispatcher.PushFrame(frame);
                }
            }
#pragma warning disable VSTHRD002 // UI 线程上已用 PushFrame 抽消息直到任务完成，这里只取结果
            disposeTask.GetAwaiter().GetResult();
#pragma warning restore VSTHRD002
        }
        _host?.Dispose();
        ShowControlBus.Dispose();
        _dictation?.Dispose();
        if (Tts is IDisposable disposable) disposable.Dispose();
        else Tts.Stop();
        ModelGateway.Dispose();
        _context.Dispose();
    }}
