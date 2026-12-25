using System.Collections.ObjectModel;
using System.IO;
using System.Text.RegularExpressions;
using System.Windows.Threading;
using LocalDm.App.Demo;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Hosting;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;
using LocalDm.Infrastructure.NativeCli;
using LocalDm.Tablet;

namespace LocalDm.App.ViewModels;

/// <summary>
/// 主持台：一条连续对话 + 一个底边固定输入区。
///
/// 玩家输入、主持回复与阶段事件按时间顺序排在同一个 <see cref="Messages"/> 里；
/// 生成、朗读、停止、失败都在对应消息上就地显示，不再另设常驻状态栏。
/// 只绑定公开投影与公开文字，不持有完整剧本或真相对象。
/// </summary>
public sealed class HostViewModel : ObservableObject, IDisposable
{
    private const int PublicHistoryPageSize = 500;

    private readonly HostDirector _director;
    private readonly Func<ToolSettings> _settingsProvider;
    private readonly HostIntentRouter _router;
    private (string BaseModelId, string? BaseProvider, string FallbackModelId, string FallbackProvider)? _quotaFallback;

    /// <summary>额度用完自动切换到另一家后当前正在使用的模型 ID；未发生切换或已被用户手动切走时为 null。</summary>
    public string? ActiveFallbackModelId => _quotaFallback?.FallbackModelId;

    /// <summary>清除本局额度自动回退状态（如用户在设置页显式保存模型后调用）。</summary>
    public void ClearQuotaFallback() => SetQuotaFallback(null);

    private void SetQuotaFallback((string BaseModelId, string? BaseProvider, string FallbackModelId, string FallbackProvider)? value)
    {
        if (Nullable.Equals(_quotaFallback, value))
        {
            return;
        }

        _quotaFallback = value;
        OnPropertyChanged(nameof(ActiveFallbackModelId));
    }

    /// <summary>
    /// 本局的 DM 对话记忆：发给模型的历史、备忘与真实 token 用量。
    /// 屏幕上的聊天记录不受它影响：这里只决定发给模型什么。
    /// </summary>
    private DmConversation _conversation = new();

    private string? _conversationSessionId;
    private readonly CommandDispatcher? _dispatcher;
    private readonly ISessionStore? _store;
    private readonly SessionViewModel _session;
    private readonly ITtsService? _tts;
    private readonly IShowControlBus? _showControlBus;
    private readonly IShowControlCuePlayer? _showControlCuePlayer;
    private CancellationTokenSource? _phaseAudioCts;
    private bool _isPhaseAudioPlaying;
    private string? _phaseAudioSessionId;
    private string? _phaseAudioPhaseId;
    private int _phaseAudioCueIndex;
    private readonly IBackgroundMusicControl? _backgroundMusicControl;
    private readonly PhaseBgmController? _phaseBgmController;
    private readonly ScriptedCueRunner _scriptedCueRunner = new();
    private readonly Dictionary<int, ChatMessage> _scriptedStepMessages = new();
    private readonly IDisposable? _showControlSubscription;
    private readonly SemaphoreSlim _conversationSaveGate = new(1, 1);
    private IReadOnlyList<string> _hintTopics = [];
    private IReadOnlyList<HintTopicState> _hintTopicStates = [];
    private IReadOnlyList<HostCheckpointItem> _checkpointItems = [];
    private (string SessionId, string? PhaseId, string Role, string Text, IReadOnlyList<ClueCardRef>? Cards)? _lastUnaddressedChat;
    private readonly ProactiveDirector? _proactiveDirector;
    private readonly ProactiveOptions? _proactiveOptions;
    private readonly ThoughtReservoir _thoughtReservoir = new();
    private readonly object _proactiveGate = new();
    private readonly System.Threading.Timer? _proactiveTimer;
    private CancellationTokenSource? _proactiveRunCts;
    private DateTimeOffset? _proactiveRetryAfter;
    private IPrivateWhisperPusher? _privateWhisperPusher;
    private Func<IPrivateWhisperPusher?>? _privateWhisperPusherSource;
    private Func<string, IReadOnlyList<string>>? _privateAudioPlayedRoles;

    /// <summary>本局已分发过的本幕专属音频（sessionId|phaseId|cueId|roleId），重复点不重发。</summary>
    private readonly HashSet<string> _dispatchedPrivateAudio = new(StringComparer.Ordinal);
    /// <summary>本局已私发过的线索卡（sessionId|phaseId|cardId|roleId），与 SQLite 同步。</summary>
    private readonly HashSet<string> _dispatchedPrivateClues = new(StringComparer.Ordinal);
    private readonly List<PrivateClueReceipt> _privateClueReceipts = [];
    /// <summary>从存档恢复或实时收到的私密音频已听完回执（sessionId|cueId|roleId）。</summary>
    private readonly HashSet<string> _persistedPrivateAudioPlayed = new(StringComparer.Ordinal);
    private readonly object _privateAudioGate = new();
    private Func<bool>? _tabletRecordingSource;
    private Func<Action, bool>? _tabletRecordingPublicationGate;
    private bool _proactiveSpeaking;
    private int _revealSubmissionInFlight;

    /// <summary>
    /// 音色变更回调：把选择落盘。返回 null 表示成功，返回文案表示失败原因。
    /// 落盘失败必须由调用方展示给主持人，不能静默吞掉。
    /// </summary>
    private readonly Func<string, string?>? _onVoiceChanged;
    private readonly Action<HostAutonomyMode>? _onAutonomyModeChanged;
    private readonly Action<bool>? _onProactiveSpeechEnabledChanged;
    private readonly Action<bool>? _onTabletMentionOnlyChanged;
    private HostAutonomyMode _hostAutonomyMode = HostAutonomyMode.Assisted;
    private int _hostAutonomyModeInt = (int)HostAutonomyMode.Assisted;
    private bool _proactiveSpeechEnabled;
    private bool _tabletMentionOnly;
    private volatile CuePlaybackCursor? _cueCursorSnapshot;
    private readonly IDictationService? _dictation;
    private bool _dictationBusy;
    private DispatcherTimer? _dictationTimer;
    private bool _isListening;
    private string _dictationHint = "";
    private readonly List<string> _dictationPartials = [];
    private string _dictationWrittenText = "";

    private string? _selectedVoiceId;

    /// <summary>初始化或外部同步时抑制「已切换音色」提示与落盘回调。</summary>
    private bool _suppressVoiceFeedback;
    private string _inputText = string.Empty;
    private string _status = "等待开始。玩家可以随时提问，主持台会在合适的停顿时补充提示。";
    private SpeechState _speechState = SpeechState.Idle;
    private bool _isGenerating;
    private bool _isSpeaking;
    private bool _showMaterials;
    private HostProposal? _pendingProposal;
    private int _pendingRevision;
    private readonly RoundCountdownTimer _roundCountdown = new();
    private readonly Dictionary<string, string> _messagePhaseTitles = new(StringComparer.Ordinal);
    private DispatcherTimer? _countdownTimer;
    private string _countdownStatus = string.Empty;
    private bool _countdownPausedBySession;
    private string? _countdownSessionId;
    private string? _countdownPhaseId;
    private SessionState? _countdownSessionState;
    private string? _lastCountdownTransitionKey;
    internal Func<DateTimeOffset> CountdownClock { get; set; } = static () => DateTimeOffset.UtcNow;

    public string? PendingCorrectionId { get; private set; }
    public ITabletContent? TabletContent { get; set; }
    public Func<string, string, bool>? HasCardGrant { get; set; }
    public bool HasPendingCorrection => _pendingProposal is not null;
    public string PendingCorrectionText => _pendingProposal switch
    {
        { Kind: HostProposalKind.RevertPhase } => $"DM 提议：回到上一环节「{_session.PreviousPhaseTitle}」。",
        { Kind: HostProposalKind.AdvancePhase } when _session.CheckpointGateBlocked => "DM 提议：推进到下一环节。本环节还有必过卡点没完成，确认后会直接跳过。",
        { Kind: HostProposalKind.AdvancePhase } => "DM 提议：推进到下一环节。",
        { Kind: HostProposalKind.StartCountdown, Minutes: { } minutes } => $"DM 提议：开始 {minutes} 分钟倒计时。",
        { Kind: HostProposalKind.PlaySpoilerCue, CueId: { } cueId } => $"DM 提议：播放「{ProposalCueName(cueId)}」。",
        { Kind: HostProposalKind.SendPrivateCue, CueId: { } privateCue, RoleId: { } cueRole } => $"DM 提议：把专属音频私发给{cueRole}。",
        { Kind: HostProposalKind.SendPrivateClue, CardId: { } clueCard, RoleId: { } clueRole } => $"DM 提议：把线索「{ProposalCardName(clueCard)}」私发给{clueRole}。",
        _ => string.Empty,
    };

    // 提议会上大屏和平板，编号换成人看得懂的名字；含剧透的音频不报文件名。
    private string ProposalCueName(string cueId)
    {
        var phase = _session.Package?.Phases.FirstOrDefault(p => p.PhaseId == _session.Session?.CurrentPhaseId);
        var cue = phase?.AudioCues?.FirstOrDefault(c => string.Equals(c.CueId, cueId, StringComparison.Ordinal));
        return cue is null || cue.IsSpoilerCue ? "这一环的音频" : FormatBgmDisplayName(cue, phase!.Title);
    }

    private ActionCardChatBlock ProposalCard(HostProposal proposal)
    {
        var card = HostReplyProtocol.ToActionCardBlock(proposal);
        return proposal switch
        {
            { Kind: HostProposalKind.PlaySpoilerCue, CueId: { } cueId } => card with { Label = $"播放「{ProposalCueName(cueId)}」" },
            { Kind: HostProposalKind.SendPrivateCue, RoleId: { } cueRole } => card with { Label = $"把专属音频私发给{cueRole}" },
            { Kind: HostProposalKind.SendPrivateClue, CardId: { } cardId, RoleId: { } clueRole } => card with { Label = $"把线索「{ProposalCardName(cardId)}」私发给{clueRole}" },
            _ => card,
        };
    }

    private string ProposalCardName(string cardId) =>
        _session.Package is { } package
        && EffectiveTabletContent(package)?.Cards.FirstOrDefault(c => string.Equals(c.CardId, cardId, StringComparison.Ordinal)) is { } card
            ? AuthoritativeCardLabel(card)
            : cardId;

    public string CountdownStatus
    {
        get => _countdownStatus;
        private set => SetProperty(ref _countdownStatus, value);
    }
    public RoundCountdownSnapshot? CountdownSnapshot => _roundCountdown.GetSnapshot(CountdownClock());
    public bool IsCountdownActive => CountdownSnapshot is { Status: RoundCountdownStatus.Running or RoundCountdownStatus.Paused };
    public bool IsCountdownPaused => CountdownSnapshot is { Status: RoundCountdownStatus.Paused };
    public RoundCountdownSnapshot? ReadCountdownSnapshot() => _roundCountdown.GetSnapshot(CountdownClock());
    public long ReadPhaseElapsedSeconds()
    {
        var session = _session.ReadSnapshot().Session;
        if (session is null || session.State == SessionState.Prepared)
        {
            return 0;
        }

        var anchor = _phaseClockAnchor;
        if (!string.Equals(anchor.SessionId, session.SessionId, StringComparison.Ordinal)
            || !string.Equals(anchor.PhaseId, session.CurrentPhaseId, StringComparison.Ordinal))
        {
            return 0;
        }

        var total = SessionClock.ElapsedSeconds(session, DateTimeOffset.UtcNow);
        return Math.Max(0, total - anchor.BaseElapsedSeconds);
    }
    public RelayCommand ConfirmCorrectionCommand { get; }
    public RelayCommand DismissCorrectionCommand { get; }

    /// <summary>
    /// 当前这一轮请求的序号。停止时自增，让已经在飞的请求认输出局：
    /// 晚到的文字既不上屏，也不朗读 —— 否则「停止」会变成「暂停一下然后接着说」。
    /// </summary>
    private int _generation;
    private long _whisperSessionGeneration;

    /// <summary>正在朗读的那条消息；停止时要把它的就地状态改成「已停止」。</summary>
    private sealed record PhaseClockAnchor(string? SessionId, string? PhaseId, long BaseElapsedSeconds);

    private ChatMessage? _speakingMessage;
    private SentencePlaybackProgress? _currentSpeechSentence;
    private volatile PhaseClockAnchor _phaseClockAnchor = new(null, null, 0);
    private CancellationTokenSource? _scriptedSequenceCts;
    private bool _isScriptedPerformanceActive;
    private string? _currentBgmId;
    private string? _currentBgmName;

    public HostViewModel(
        HostDirector director,
        Func<ToolSettings> settingsProvider,
        HostIntentRouter router,
        CommandDispatcher? dispatcher = null,
        ISessionStore? store = null,
        ITtsService? tts = null,
        Func<string, string?>? onVoiceChanged = null,
        IDictationService? dictation = null,
        IShowControlBus? showControlBus = null,
        ProactiveOptions? proactiveOptions = null,
        Action<HostAutonomyMode>? onAutonomyModeChanged = null,
        Action<bool>? onProactiveSpeechEnabledChanged = null,
        Action<bool>? onTabletMentionOnlyChanged = null)
    {
        _director = director;
        _settingsProvider = settingsProvider;
        _router = router;
        _dispatcher = dispatcher;
        _store = store;
        _tts = tts;
        _showControlBus = showControlBus;
        _showControlCuePlayer = tts as IShowControlCuePlayer;
        _backgroundMusicControl = tts as IBackgroundMusicControl;
        _phaseBgmController = showControlBus is null ? null : new PhaseBgmController(showControlBus);
        _onVoiceChanged = onVoiceChanged;
        _onAutonomyModeChanged = onAutonomyModeChanged;
        _onProactiveSpeechEnabledChanged = onProactiveSpeechEnabledChanged;
        _onTabletMentionOnlyChanged = onTabletMentionOnlyChanged;
        var initialSettings = settingsProvider();
        var initialAutonomy = initialSettings?.HostAutonomyMode ?? HostAutonomyMode.Assisted;
        _hostAutonomyMode = initialAutonomy;
        Volatile.Write(ref _hostAutonomyModeInt, (int)initialAutonomy);
        _proactiveSpeechEnabled = initialSettings?.ProactiveSpeechEnabled ?? false;
        _tabletMentionOnly = initialSettings?.TabletMentionOnly ?? false;
        _cueCursorSnapshot = _scriptedCueRunner.Cursor;
        _dictation = dictation;
        if (showControlBus is not null && tts is IShowControlCueConsumer cueConsumer)
        {
            _showControlSubscription = showControlBus.Subscribe(cueConsumer.HandleShowControlCue);
        }

        _proactiveOptions = proactiveOptions;
        if (proactiveOptions is not null)
        {
            _proactiveDirector = new ProactiveDirector(proactiveOptions);
        }

        if (_dictation is not null)
        {
            _dictation.Progress += text => DispatchToUi(() => DictationHint = text);
            _dictation.PartialResult += OnDictationPartial;
        }

        // 枚举音色可能因为语音组件异常而失败：不能让整个主持台构造不出来。
        try
        {
            foreach (var v in tts?.GetChineseVoices() ?? [])
            {
                AvailableVoices.Add(new VoiceOption(v));
            }
        }
        catch (Exception ex)
        {
            LocalDm.Core.Diagnostics.RunLog.Write("Host", "枚举音色失败：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(Convert.ToString(ex.Message)));
        }

        var savedVoice = settingsProvider()?.VoiceId;
        _suppressVoiceFeedback = true;
        try
        {
            _selectedVoiceId = !string.IsNullOrEmpty(savedVoice) && AvailableVoices.Any(v => v.Name == savedVoice)
                ? savedVoice
                : AvailableVoices.FirstOrDefault()?.Name;
        }
        finally
        {
            _suppressVoiceFeedback = false;
        }

        _session = dispatcher is null ? new SessionViewModel(new CommandDispatcher(new UnwiredSessionStore())) : new SessionViewModel(dispatcher);
        _session.AutonomyModeProvider = () => HostAutonomyMode;
        _session.InterruptNarrationForResume = InterruptNarrationForResume;
        _session.PropertyChanged += OnSessionPropertyChanged;
        if (_store is ISecretSubmissionStore submissionStore)
        {
            submissionStore.SecretSubmissionsChanged += OnSecretSubmissionsChanged;
        }
        SyncIdleActivity();

        // 每次状态提交成功后，按对应意图请模型生成播报措辞。
        // 状态已由程序裁决，这里只是「把刚发生的事说出来」。
        _session.Committed += async (_, type) =>
        {
            if (type == GameCommandType.Start)
            {
                for (var i = Messages.Count - 1; i >= 0; i--)
                {
                    if (!Messages[i].IsModelReply && Messages[i].Text.Contains("全员就位后，点「开始这一局」", StringComparison.Ordinal))
                    {
                        Messages.RemoveAt(i);
                    }
                }
            }

            // 阶段事件先落进对话：即使随后模型失败，玩家也看得见流程确实走了一步。
            AppendEvent(_session.Status);

            // 播报期间也占住忙碌闸：否则主持人可以在上一段还没念完时再点一次提交，
            // 于是模型请求与播音各跑一路，状态与日志互相覆盖。
            _session.SetNarrationBusy(true);
            try
            {
                var phase = HandlePhaseEntry(type);
                var sequence = phase is null ? [] : PerformanceStepsFor(phase);
                if (phase is not null && sequence.Count > 0)
                {
                    await PlayPhaseSequenceAsync(phase, sequence, replay: false);
                }
                else
                {
                    await NarrateAfterCommandAsync(type);
                }
            }
            catch (Exception ex)
            {
                // 公共屏只显示固定文案：异常里可能带本机路径与模型细节。
                LocalDm.Core.Diagnostics.RunLog.Write("Host", "播报异常：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(Convert.ToString(ex)));
                Status = "播报未完成，文字已保留。";
            }
            finally
            {
                // 被停掉的旧播报可能晚回来：这时新的一轮正在跑，锁归它解，这里不能抢先放开。
                if (!IsBusy)
                {
                    _session.SetNarrationBusy(false);
                }
            }
        };

        // Stop clears IsBusy before a gateway that ignores cancellation returns; generation checks protect the newer turn.
        SendCommand = new RelayCommand(SendAsync, () => !IsBusy || CanInterruptNarration, allowReentry: true);
        StopCommand = new RelayCommand(StopAsync, () => IsBusy, allowReentry: true);
        OpeningSpeechCommand = new RelayCommand(
            OpeningSpeechAsync,
            () => !IsBusy && ShowOpeningSpeech,
            allowReentry: true);
        ReplayPhaseScriptCommand = new RelayCommand(
            ReplayCurrentPhaseScriptAsync,
            () => CanReplayPhaseScript,
            allowReentry: true);
        SkipPhaseScriptCommand = new RelayCommand(
            SkipCurrentPhaseScriptAsync,
            () => IsScriptedPerformanceActive,
            allowReentry: true);
        ResumePhaseScriptCommand = new RelayCommand(
            ResumeScriptedPerformanceAsync,
            () => CanResumeScript,
            allowReentry: true);
        SkipOneScriptStepCommand = new RelayCommand(
            SkipOneScriptedStepAsync,
            () => CanSkipOneScriptStep,
            allowReentry: true);
        PausePhaseScriptCommand = new RelayCommand(
            () => { PauseScriptedPerformance(); return Task.CompletedTask; },
            () => CanPauseScript,
            allowReentry: true);
        AskStatusCommand = new RelayCommand(
            () => AskAsync("现在这个环节需要做什么？"),
            () => !IsBusy && ShowSuggestions,
            allowReentry: true);
        AskRulesCommand = new RelayCommand(
            () => AskAsync("请再说明一次当前环节的规则。"),
            () => !IsBusy && ShowSuggestions,
            allowReentry: true);
        RequestHintCommand = new RelayCommand(
            RequestProgressiveHintAsync,
            () => !IsBusy && CanRequestHint,
            allowReentry: true);
        ShowMaterialsCommand = new RelayCommand(() => { ShowPublicHandbook = false; ShowMaterials = true; return Task.CompletedTask; });
        ShowPublicHandbookCommand = new RelayCommand(() => { ShowMaterials = false; ShowPublicHandbook = true; return Task.CompletedTask; });
        ShowConversationCommand = new RelayCommand(() => { ShowMaterials = false; ShowPublicHandbook = false; return Task.CompletedTask; });
        CompactCommand = new RelayCommand(() => ManualCompactAsync(), () => CanCompact, allowReentry: true);
        ConfirmCorrectionCommand = new RelayCommand(ConfirmCorrectionAsync, CanConfirmProposal);
        DismissCorrectionCommand = new RelayCommand(() => { SetPendingProposal(null); return Task.CompletedTask; });

        // 公开消息：桌上每落一条消息就往存档写一条，平板按序号取。
        // 存储不支持公开消息时（比如未接线）就完全不接这条线，不影响主持。
        if (store is IPublicMessageFeed feed)
        {
            _publicFeed = new PublicMessagePublisher(feed);
            _publicFeed.Failed += OnPublicFeedFailed;
            _publicFeed.Recovered += OnPublicFeedRecovered;
            _publicFeed.Committed += OnPublicFeedCommitted;
        }

        RetryPublicSyncCommand = new RelayCommand(
            () =>
            {
                _publicFeed?.Retry();
                return Task.CompletedTask;
            },
            () => HasPublicSyncError);

        LoadEarlierMessagesCommand = new RelayCommand(
            LoadEarlierPublicMessagesAsync,
            () => CanLoadEarlierMessages,
            allowReentry: true);

        ToggleDictationCommand = new RelayCommand(
            ToggleDictationAsync,
            () => _dictation is not null,
            allowReentry: true);

        PropertyChanged += (_, _) => RefreshTabletHostActionsSnapshot();
        _session.PropertyChanged += (_, _) => RefreshTabletHostActionsSnapshot();
        Messages.CollectionChanged += OnMessagesCollectionChangedForTabletActions;
        RefreshTabletHostActionsSnapshot();

        if (proactiveOptions is not null)
        {
            var interval = proactiveOptions.CheckInterval > TimeSpan.Zero
                ? proactiveOptions.CheckInterval
                : TimeSpan.FromSeconds(1);
            _proactiveTimer = new System.Threading.Timer(
                _ => DispatchToUi(() => _ = RunProactiveCheckAsync()),
                null,
                interval,
                interval);
        }
    }

    private volatile TabletHostActions _tabletHostActionsSnapshot = new(false, false, false, false, false, false, null, null);

    /// <summary>供平板投影线程无锁读取的主持操作快照，避免心跳排队等待 WPF UI 线程。</summary>
    public TabletHostActions ReadTabletHostActionsSnapshot() => _tabletHostActionsSnapshot;

    /// <summary>当前是否存在可向平板公开重播的主持消息。</summary>
    public bool CanReplay => _tabletHostActionsSnapshot.Replay;

    private void RefreshTabletHostActionsSnapshot()
    {
        var previous = _tabletHostActionsSnapshot;
        var next = TabletAdministrationBridge.ReadHostActions(this);
        _tabletHostActionsSnapshot = next;
        if (previous.Replay != next.Replay)
        {
            OnPropertyChanged(nameof(CanReplay));
        }
    }

    private void OnMessagePropertyChangedForTabletActions(object? sender, System.ComponentModel.PropertyChangedEventArgs e)
    {
        if (string.IsNullOrEmpty(e.PropertyName) || e.PropertyName == nameof(ChatMessage.CanReplay))
        {
            RefreshTabletHostActionsSnapshot();
        }
    }

    private void OnMessagesCollectionChangedForTabletActions(object? sender, System.Collections.Specialized.NotifyCollectionChangedEventArgs e)
    {
        if (e.OldItems is not null)
        {
            foreach (var item in e.OldItems)
            {
                if (item is ChatMessage oldMessage)
                {
                    oldMessage.PropertyChanged -= OnMessagePropertyChangedForTabletActions;
                }
            }
        }

        if (e.NewItems is not null)
        {
            foreach (var item in e.NewItems)
            {
                if (item is ChatMessage newMessage)
                {
                    newMessage.PropertyChanged += OnMessagePropertyChangedForTabletActions;
                }
            }
        }

        RefreshTabletHostActionsSnapshot();
    }

    public ObservableCollection<VoiceOption> AvailableVoices { get; } = [];

    /// <summary>本局对话：玩家、主持与阶段事件按时间顺序在同一条线上。</summary>
    public ObservableCollection<ChatMessage> Messages { get; } = [];

    private long? _oldestPublicMessageSequence;
    private bool _hasEarlierMessages;
    private bool _isLoadingEarlierMessages;

    public bool HasEarlierMessages
    {
        get => _hasEarlierMessages;
        private set
        {
            if (SetProperty(ref _hasEarlierMessages, value))
            {
                OnPropertyChanged(nameof(CanLoadEarlierMessages));
                LoadEarlierMessagesCommand.RaiseCanExecuteChanged();
            }
        }
    }

    public bool IsLoadingEarlierMessages
    {
        get => _isLoadingEarlierMessages;
        private set
        {
            if (SetProperty(ref _isLoadingEarlierMessages, value))
            {
                OnPropertyChanged(nameof(CanLoadEarlierMessages));
                LoadEarlierMessagesCommand.RaiseCanExecuteChanged();
            }
        }
    }

    public bool CanLoadEarlierMessages => HasEarlierMessages && !IsLoadingEarlierMessages;

    /// <summary>
    /// 正在进行的这件事：现在在做什么、走到第几步、已经等了多久。
    /// 只在「正在做」和「失败」时显示，空闲不占屏。
    /// </summary>
    public HostActivity Activity { get; } = new();

    public SessionViewModel Session => _session;

    /// <summary>
    /// 本局的 DM 对话记忆：备忘、发给模型的历史与最近一次真实 token 用量。
    /// 只读：屏幕上的聊天记录不受它影响，这里只决定发给模型什么。
    /// </summary>
    public DmConversation Conversation => _conversation;

    public string? SelectedVoiceId
    {
        get => _selectedVoiceId;
        set
        {
            if (SetProperty(ref _selectedVoiceId, value))
            {
                OnVoiceChanged(value);
            }
        }
    }

    private long _pendingAsr;
    private long TakeDictationTime(string text) =>
        string.Equals(InputText.Trim(), text.Trim(), StringComparison.Ordinal) ? Interlocked.Exchange(ref _pendingAsr, 0) : 0;

    public string InputText
    {
        get => _inputText;
        set
        {
            if (SetProperty(ref _inputText, value))
            {
                _pendingAsr = 0;
                OnPropertyChanged(nameof(CanSend));
            }
        }
    }

    public string Status
    {
        get => _status;
        private set => SetProperty(ref _status, value);
    }

    public SpeechState SpeechState
    {
        get => _speechState;
        private set => SetProperty(ref _speechState, value);
    }

    /// <summary>正在等模型返回文字。</summary>
    public bool IsGenerating
    {
        get => _isGenerating;
        private set
        {
            if (SetProperty(ref _isGenerating, value))
            {
                RaiseBusyChanged();
            }
        }
    }

    /// <summary>正在朗读。生成与朗读分开报，就地反馈才说得准。</summary>
    public bool IsSpeaking
    {
        get => _isSpeaking;
        private set
        {
            if (SetProperty(ref _isSpeaking, value))
            {
                RaiseBusyChanged();
            }
        }
    }

    public bool IsBusy => IsGenerating || IsSpeaking;
    public bool IsSpeechPaused => _tts?.IsSpeechPaused ?? false;
    public string? SpeakingMessageId => IsSpeaking ? _speakingMessage?.Id : null;
    public long PhaseElapsedSeconds
    {
        get
        {
            var session = _session.Session;
            var now = DateTimeOffset.UtcNow;
            var anchor = SyncPhaseClockAnchor(session, now);
            if (session is null || session.State == SessionState.Prepared)
            {
                return 0;
            }

            var total = SessionClock.ElapsedSeconds(session, now);
            return Math.Max(0, total - anchor.BaseElapsedSeconds);
        }
    }

    internal (long SessionBaseElapsedSeconds, bool ClockRunning, DateTimeOffset? ActiveSinceUtc, long PhaseBaseElapsedSeconds, long StablePhaseElapsedSeconds) GetSessionClockAnchor()
    {
        var session = _session.Session;
        var anchor = SyncPhaseClockAnchor(session, DateTimeOffset.UtcNow);
        if (session is null || session.State == SessionState.Prepared)
        {
            return (0, false, null, 0, 0);
        }

        var sessionBase = Math.Max(0, session.ElapsedActiveSeconds);
        var phaseBase = Math.Max(0, anchor.BaseElapsedSeconds);
        var running = session.ActiveSinceUtc is not null;
        var stablePhaseElapsed = Math.Max(0, sessionBase - phaseBase);
        return (sessionBase, running, session.ActiveSinceUtc, phaseBase, stablePhaseElapsed);
    }

    private PhaseClockAnchor SyncPhaseClockAnchor(Session? session, DateTimeOffset now)
    {
        var current = _phaseClockAnchor;
        if (session is null || session.State == SessionState.Prepared)
        {
            if (!string.Equals(current.SessionId, session?.SessionId, StringComparison.Ordinal)
                || !string.Equals(current.PhaseId, session?.CurrentPhaseId, StringComparison.Ordinal)
                || current.BaseElapsedSeconds != 0)
            {
                current = new PhaseClockAnchor(session?.SessionId, session?.CurrentPhaseId, 0);
                _phaseClockAnchor = current;
            }

            return current;
        }

        if (!string.Equals(current.SessionId, session.SessionId, StringComparison.Ordinal)
            || !string.Equals(current.PhaseId, session.CurrentPhaseId, StringComparison.Ordinal))
        {
            current = new PhaseClockAnchor(session.SessionId, session.CurrentPhaseId, SessionClock.ElapsedSeconds(session, now));
            _phaseClockAnchor = current;
        }

        return current;
    }

    private void SetSpeakingMessage(ChatMessage? message)
    {
        if (!ReferenceEquals(_speakingMessage, message))
        {
            _speakingMessage = message;
            OnPropertyChanged(nameof(SpeakingMessageId));
        }
    }
    public int? CurrentSpeechSentenceIndex => _currentSpeechSentence?.Index;
    public string? CurrentSpeechSentenceText => _currentSpeechSentence?.Text;
    public int? CurrentSpeechSentenceStart => _currentSpeechSentence?.StartOffset;
    private SentencePlaybackProgress? CurrentSpeechSentence
    {
        get => _currentSpeechSentence;
        set
        {
            if (SetProperty(ref _currentSpeechSentence, value))
            {
                OnPropertyChanged(nameof(CurrentSpeechSentenceIndex));
                OnPropertyChanged(nameof(CurrentSpeechSentenceText));
                OnPropertyChanged(nameof(CurrentSpeechSentenceStart));
            }
        }
    }

    /// <summary>停止只在忙碌时出现：没在生成也没在念，就没有可停的东西。</summary>
    public bool ShowStop => IsBusy;

    public bool CanSendWithModel => (!IsBusy || CanInterruptNarration) && !IsListening && !_dictationBusy && _session.Session is not null;

    public bool CanSend => (!IsBusy || CanInterruptNarration) && !string.IsNullOrWhiteSpace(InputText);

    private bool CanInterruptNarration => IsSpeaking && !IsGenerating && !IsScriptedPerformanceActive;

    public bool DictationAvailable => _dictation is not null;
    public string DictationPartial => (_dictation as LocalDm.Infrastructure.Voice.Dictation.OnlineDictationService)?.Latest.Text ?? "";
    public double DictationLevel => (_dictation as LocalDm.Infrastructure.Voice.Dictation.OnlineDictationService)?.Latest.Level ?? 0;
    public bool DictationProcessing => _dictationBusy && !IsListening;

    // ===== 刚录好那一段原声：让人在发送前自己听一遍 =====
    private byte[]? _dictationClipWav;
    private string? _dictationClipId;
    private int _dictationClipSerial;

    /// <summary>输入栏上方那段可试听原声的编号；没有时为 null。</summary>
    public string? DictationClipId => _dictationClipId;

    /// <summary>这段原声的时长（秒），时长未知时为 0。</summary>
    public double DictationClipSeconds =>
        _dictationClipWav is null ? 0 : LocalDm.Core.Domain.Pcm16Wav.DurationSeconds(_dictationClipWav.Length - 44);

    public bool HasDictationClip => _dictationClipWav is not null && _dictationClipId is not null;

    /// <summary>按编号取刚录好的原声字节（给电脑端同源音频接口用，不外泄其它片段）。</summary>
    public bool TryReadDictationClip(string? id, out byte[] wav)
    {
        wav = [];
        if (_dictationClipWav is null || string.IsNullOrEmpty(id) || !string.Equals(id, _dictationClipId, StringComparison.Ordinal))
        {
            return false;
        }

        wav = _dictationClipWav;
        return true;
    }

    /// <summary>
    /// 丢掉这段原声（已经发出去 / 人点了 × / 本次开局作废）。
    /// 只影响试听，不影响已经填进输入框的文字。
    /// </summary>
    public void DiscardDictationClip()
    {
        _pendingAsr = 0;
        if (_dictationClipWav is null && _dictationClipId is null) return;
        _dictationClipWav = null;
        _dictationClipId = null;
        NotifyDictationClipChanged();
    }

    private void RememberDictationClip()
    {
        var wav = _dictation?.LastUtteranceWav;
        if (wav is null || wav.Length <= 44)
        {
            return;
        }

        _dictationClipWav = wav;
        _dictationClipId = $"clip-{++_dictationClipSerial}-{Guid.NewGuid().ToString("N")[..8]}";
        NotifyDictationClipChanged();
    }

    private void NotifyDictationClipChanged()
    {
        OnPropertyChanged(nameof(DictationClipId));
        OnPropertyChanged(nameof(DictationClipSeconds));
        OnPropertyChanged(nameof(HasDictationClip));
    }
    private long _dictationGeneration;
    public bool StopReadingOnly()
    {
        if (_tts is null || (!IsSpeaking && !_tts.IsSpeaking && !IsGenerating)) return false;
        if (IsScriptedPerformanceActive)
        {
            _ = SkipCurrentPhaseScriptAsync();
            return true;
        }
        _tts.Stop();
        IsSpeaking = false;
        return true;
    }

    public bool IsListening
    {
        get => _isListening;
        private set => SetProperty(ref _isListening, value);
    }

    public string DictationHint
    {
        get => _dictationHint;
        private set
        {
            if (SetProperty(ref _dictationHint, value))
            {
                OnPropertyChanged(nameof(HasDictationHint));
            }
        }
    }

    public bool HasDictationHint => DictationHint.Length > 0;

    public TimeSpan DictationLimit { get; set; } = TimeSpan.FromSeconds(60);

    public RelayCommand ToggleDictationCommand { get; }

    /// <summary>回复生成后是否自动朗读；读的是设置页那一份，改了立刻生效。</summary>
    public bool AutoRead => _settingsProvider()?.AutoRead ?? true;

    /// <summary>输入区上方那行提示：现在会不会自动朗读、能不能点停止。</summary>
    public string ComposerHint => IsBusy
        ? "正在回应，点右侧方形按钮可停止。"
        : AutoRead
            ? "回复后自动朗读。"
            : "仅显示文字，可在消息旁逐条重播。";

    /// <summary>
    /// 本环节是否提供「请主持人开场」。
    /// 由剧本包的流程声明决定，不按「是不是第 1 个环节」推断 ——
    /// 序章本身可能就是第一步，固定序号会让这个按钮在不该出现的地方消失。
    /// </summary>
    public bool ShowOpeningSpeech =>
        _session.SessionStateText == nameof(SessionState.Playing)
        && _session.Projection?.CurrentPhase.CanOpenSession == true;

    public bool HasPhaseAudioCue => GetCurrentPublicSpoilerCues().Length > 0;

    public bool IsPhaseAudioPlaying => _isPhaseAudioPlaying;

    public bool TogglePhaseAudio()
    {
        if (_isPhaseAudioPlaying)
        {
            StopPhaseAudio();
            Status = "已停止本幕音频。";
            return true;
        }

        var cues = GetCurrentPublicSpoilerCues();
        if (cues.Length == 0)
        {
            return false;
        }

        var session = _session.Session;
        SyncPhaseAudioScope(session?.SessionId, session?.CurrentPhaseId, session?.State);
        var index = _phaseAudioCueIndex % cues.Length;
        var cue = cues[index];
        _phaseAudioCueIndex = (index + 1) % cues.Length;
        return StartPhaseAudioPlayback(cue);
    }

    private PhaseAudioCue[] GetCurrentPublicSpoilerCues()
    {
        var session = _session.Session;
        if (session is null || session.State is not (SessionState.Playing or SessionState.Paused or SessionState.Revealed or SessionState.Completed))
        {
            return [];
        }

        var currentPhase = _session.Package?.Phases.FirstOrDefault(p => p.PhaseId == session.CurrentPhaseId);
        return currentPhase?.AudioCues?
            .Where(cue => cue.IsSpoilerCue && !cue.IsPrivateCue && !string.IsNullOrWhiteSpace(cue.RelativePath))
            .ToArray() ?? [];
    }

    private bool StartPhaseAudioPlayback(PhaseAudioCue cue)
    {
        if (_showControlCuePlayer is null)
        {
            Status = "当前音频通道未就绪，未能播放本幕音频。";
            return false;
        }

        StopReadingOnly();
        StopPhaseAudio();

        var cts = new CancellationTokenSource();
        _phaseAudioCts = cts;
        _isPhaseAudioPlaying = true;
        OnPropertyChanged(nameof(IsPhaseAudioPlaying));
        Status = "正在播放本幕音频。";
        _ = RunPhaseAudioPlaybackAsync(cue, cts);
        return true;
    }

    private async Task RunPhaseAudioPlaybackAsync(PhaseAudioCue cue, CancellationTokenSource cts)
    {
        try
        {
            await _showControlCuePlayer!.PlayCueAsync(cue, cts.Token).ConfigureAwait(false);
            DispatchToUi(() => CleanupPhaseAudioCts(cts));
        }
        catch (OperationCanceledException)
        {
            DispatchToUi(() => CleanupPhaseAudioCts(cts));
        }
        catch (DomainRuleException)
        {
            DispatchToUi(() =>
            {
                if (ReferenceEquals(_phaseAudioCts, cts))
                {
                    CleanupPhaseAudioCts(cts);
                    Status = "本幕音频没有找到。";
                }
            });
        }
        catch (Exception ex)
        {
            LocalDm.Core.Diagnostics.RunLog.Write("ShowControl", $"本幕音频播放异常：{ex.GetType().Name}");
            DispatchToUi(() =>
            {
                if (ReferenceEquals(_phaseAudioCts, cts))
                {
                    CleanupPhaseAudioCts(cts);
                    Status = "本幕音频没有找到。";
                }
            });
        }
    }

    private void StopPhaseAudio()
    {
        var cts = _phaseAudioCts;
        _phaseAudioCts = null;
        if (cts is not null)
        {
            try
            {
                cts.Cancel();
            }
            catch (ObjectDisposedException)
            {
            }

            cts.Dispose();
        }

        if (_isPhaseAudioPlaying)
        {
            _isPhaseAudioPlaying = false;
            OnPropertyChanged(nameof(IsPhaseAudioPlaying));
        }
    }

    private void CleanupPhaseAudioCts(CancellationTokenSource cts)
    {
        if (!ReferenceEquals(_phaseAudioCts, cts))
        {
            return;
        }

        _phaseAudioCts = null;
        cts.Dispose();
        if (_isPhaseAudioPlaying)
        {
            _isPhaseAudioPlaying = false;
            OnPropertyChanged(nameof(IsPhaseAudioPlaying));
        }
    }

    private void SyncPhaseAudioScope(string? sessionId, string? phaseId, SessionState? state)
    {
        if (state is null or SessionState.Prepared
            || !string.Equals(_phaseAudioSessionId, sessionId, StringComparison.Ordinal)
            || !string.Equals(_phaseAudioPhaseId, phaseId, StringComparison.Ordinal))
        {
            StopPhaseAudio();
            _phaseAudioCueIndex = 0;
            _phaseAudioSessionId = sessionId;
            _phaseAudioPhaseId = phaseId;
        }

        OnPropertyChanged(nameof(HasPhaseAudioCue));
    }

    public sealed record BgmTrackOption(string Id, string Title, string PhaseTitle, PhaseAudioCue Cue);

    public string? CurrentBgmId => _currentBgmId;

    public string? CurrentBgmName => _currentBgmName;

    public bool IsBgmMuted => _backgroundMusicControl?.IsMuted ?? false;

    public bool IsBgmPaused => _backgroundMusicControl?.IsPaused ?? false;

    public int BgmVolume => _backgroundMusicControl?.Volume ?? 100;

    public IReadOnlyList<BgmTrackOption> BgmTracks
    {
        get
        {
            var package = _session.Package;
            if (package is null)
            {
                return [];
            }

            var list = new List<BgmTrackOption>();
            var seenPaths = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (var phase in package.Phases)
            {
                if (phase.AudioCues is null)
                {
                    continue;
                }

                foreach (var cue in phase.AudioCues)
                {
                    if (!string.Equals(cue.Kind, "bgm", StringComparison.OrdinalIgnoreCase)
                        || cue.IsSpoilerCue
                        || cue.IsPrivateCue
                        || string.IsNullOrWhiteSpace(cue.RelativePath))
                    {
                        continue;
                    }

                    if (!seenPaths.Add(cue.RelativePath.Trim()))
                    {
                        continue;
                    }

                    list.Add(new BgmTrackOption(
                        cue.CueId,
                        FormatBgmDisplayName(cue, phase.Title),
                        phase.Title,
                        cue));
                }
            }

            return list;
        }
    }

    public bool CanToggleBgmMute =>
        _backgroundMusicControl is not null
        && (!string.IsNullOrWhiteSpace(CurrentBgmName) || BgmTracks.Count > 0);

    public bool IsScriptedPerformanceActive => _isScriptedPerformanceActive;

    public bool HasCurrentPhaseScript =>
        _session.SessionStateText == nameof(SessionState.Playing)
        && _session.Package?.Phases.FirstOrDefault(phase => phase.PhaseId == _session.Session?.CurrentPhaseId) is { } phase
        && PerformanceStepsFor(phase).Count > 0;

    public bool CanReplayPhaseScript => HasCurrentPhaseScript && !IsBusy;

    public bool CanPauseScript => IsScriptedPerformanceActive;

    public bool CanResumeScript =>
        HasCurrentPhaseScript
        && !IsBusy
        && _scriptedCueRunner.Cursor is { PlayheadStatus: CuePlayheadStatus.Paused or CuePlayheadStatus.Faulted } cursor
        && CurrentPhase() is { } phase
        && cursor.CurrentIndex < PerformanceStepsFor(phase).Count;

    public bool CanSkipOneScriptStep =>
        HasCurrentPhaseScript
        && !IsBusy
        && CurrentPhase() is { } phase
        && _scriptedCueRunner.Cursor.CurrentIndex < PerformanceStepsFor(phase).Count;

    public HostAutonomyMode HostAutonomyMode
    {
        get => _hostAutonomyMode;
        set => SetHostAutonomyMode(value, persist: true);
    }

    public HostAutonomyMode ReadTabletAutonomyMode() => (HostAutonomyMode)Volatile.Read(ref _hostAutonomyModeInt);

    public CuePlaybackCursor? ReadTabletCuePlaybackCursor() => _cueCursorSnapshot;

    public void ApplySettingsAutonomyMode(HostAutonomyMode mode) =>
        SetHostAutonomyMode(mode, persist: false);

    private void SetHostAutonomyMode(HostAutonomyMode mode, bool persist)
    {
        if (!Enum.IsDefined(mode) || _hostAutonomyMode == mode)
        {
            return;
        }

        _hostAutonomyMode = mode;
        Volatile.Write(ref _hostAutonomyModeInt, (int)mode);
        OnPropertyChanged(nameof(HostAutonomyMode));
        if (persist)
        {
            _onAutonomyModeChanged?.Invoke(mode);
        }
    }

    public bool ProactiveSpeechEnabled
    {
        get => _proactiveSpeechEnabled;
        set => SetProactiveSpeechEnabled(value, persist: true);
    }

    public void ApplySettingsProactiveSpeechEnabled(bool enabled) =>
        SetProactiveSpeechEnabled(enabled, persist: false);

    private void SetProactiveSpeechEnabled(bool enabled, bool persist)
    {
        if (_proactiveSpeechEnabled == enabled)
        {
            return;
        }

        _proactiveSpeechEnabled = enabled;
        if (!enabled)
        {
            CancelProactiveAndYield();
        }

        OnPropertyChanged(nameof(ProactiveSpeechEnabled));
        if (persist)
        {
            _onProactiveSpeechEnabledChanged?.Invoke(enabled);
        }
    }

    public bool TabletMentionOnly
    {
        get => _tabletMentionOnly;
        set => SetTabletMentionOnly(value, persist: true);
    }

    public void ApplySettingsTabletMentionOnly(bool enabled) =>
        SetTabletMentionOnly(enabled, persist: false);

    private void SetTabletMentionOnly(bool enabled, bool persist)
    {
        if (_tabletMentionOnly == enabled)
        {
            return;
        }

        _tabletMentionOnly = enabled;
        OnPropertyChanged(nameof(TabletMentionOnly));
        if (persist)
        {
            _onTabletMentionOnlyChanged?.Invoke(enabled);
        }
    }

    private void ResetBackgroundMusic()
    {
        _phaseBgmController?.Reset();
        _backgroundMusicControl?.Stop();
        SetCurrentBgm(null);
        OnPropertyChanged(nameof(BgmTracks));
        OnPropertyChanged(nameof(CanToggleBgmMute));
        OnPropertyChanged(nameof(IsBgmPaused));
    }

    public bool ToggleBgmMute()
    {
        if (!CanToggleBgmMute || _backgroundMusicControl is null)
        {
            return false;
        }

        _backgroundMusicControl.SetMuted(!_backgroundMusicControl.IsMuted);
        OnPropertyChanged(nameof(IsBgmMuted));
        return true;
    }

    public bool ToggleBgmPlayPause()
    {
        if (_backgroundMusicControl is null)
        {
            return false;
        }

        if (string.IsNullOrWhiteSpace(CurrentBgmId))
        {
            var first = BgmTracks.FirstOrDefault();
            return first is not null && SelectBgmTrack(first.Id);
        }

        _backgroundMusicControl.SetPaused(!_backgroundMusicControl.IsPaused);
        OnPropertyChanged(nameof(IsBgmPaused));
        return true;
    }

    public bool SelectBgmTrack(string? trackId)
    {
        if (string.IsNullOrWhiteSpace(trackId))
        {
            return false;
        }

        var tracks = BgmTracks;
        var match = tracks.FirstOrDefault(t =>
            string.Equals(t.Id, trackId, StringComparison.Ordinal)
            || string.Equals(t.Cue.RelativePath, trackId, StringComparison.OrdinalIgnoreCase));
        if (match is null)
        {
            return false;
        }

        if (_phaseBgmController is not null)
        {
            var switched = _phaseBgmController.SwitchTo(match.Cue);
            var alreadySelected = string.Equals(_phaseBgmController.CurrentRelativePath, match.Cue.RelativePath, StringComparison.OrdinalIgnoreCase);
            if (!switched && !alreadySelected)
            {
                return false;
            }
        }
        else if (_showControlBus is null
                 || !_showControlBus.TryPublish(new ShowControlCue(ShowControlCueKind.Bgm, match.Cue.RelativePath)))
        {
            return false;
        }

        _backgroundMusicControl?.SetPaused(false);
        SetCurrentBgm(match.Cue, match.Title);
        OnPropertyChanged(nameof(IsBgmPaused));
        return true;
    }

    public bool SetBgmVolume(int volume)
    {
        if (_backgroundMusicControl is null)
        {
            return false;
        }

        var clamped = Math.Clamp(volume, 0, 100);
        _backgroundMusicControl.SetVolume(clamped);
        OnPropertyChanged(nameof(BgmVolume));
        return true;
    }

    /// <summary>快捷意图只在对话里用得上：待开局和忙碌时不摆。</summary>
    public bool ShowSuggestions =>
        !IsBusy
        && _session.Projection is not null
        && _session.SessionStateText != nameof(SessionState.Prepared);

    /// <summary>是否处于可要提示的对局中（不限忙碌状态，供按钮显隐使用）。</summary>
    public bool CanRequestHint =>
        _session.Projection is not null
        && _session.SessionStateText != nameof(SessionState.Prepared);

    /// <summary>当前环节可选的公开提示议题名（不包含节点编号、Goal 或提示原文）。</summary>
    public IReadOnlyList<string> HintTopics => _hintTopics;

    /// <summary>当前环节各公开提示议题的渐进档位与耗尽状态（不包含节点编号、Goal 或提示原文）。</summary>
    public IReadOnlyList<HintTopicState> HintTopicStates => _hintTopicStates;

    /// <summary>当前环节的推理进度条目（不包含节点编号、Goal 或提示原文）。</summary>
    public IReadOnlyList<HostCheckpointItem> CheckpointItems => _checkpointItems;

    private bool _showPublicHandbook;

    /// <summary>主区当前显示哪一屏：对话、公开材料/复盘或公开流程手册。</summary>
    public bool ShowMaterials
    {
        get => _showMaterials;
        set
        {
            if (SetProperty(ref _showMaterials, value))
            {
                if (value)
                {
                    _showPublicHandbook = false;
                    OnPropertyChanged(nameof(ShowPublicHandbook));
                }
                OnPropertyChanged(nameof(ShowConversation));
                OnPropertyChanged(nameof(ShowBackToChat));
                OnPropertyChanged(nameof(ShellTitle));
                OnShellTitleChanged();
            }
        }
    }

    public bool ShowPublicHandbook
    {
        get => _showPublicHandbook;
        set
        {
            if (SetProperty(ref _showPublicHandbook, value))
            {
                if (value)
                {
                    _showMaterials = false;
                    OnPropertyChanged(nameof(ShowMaterials));
                }
                OnPropertyChanged(nameof(ShowConversation));
                OnPropertyChanged(nameof(ShowBackToChat));
                OnPropertyChanged(nameof(ShellTitle));
                OnShellTitleChanged();
            }
        }
    }

    public bool ShowConversation => !ShowMaterials && !ShowPublicHandbook;

    public bool ShowBackToChat => ShowMaterials || ShowPublicHandbook;

    // 材料页的标题只在顶栏出现一次，正文不再重复
    public string ShellTitle => ShowPublicHandbook ? "公开流程手册" : ShowMaterials ? MaterialsTitle : "本局对话";

    public string MaterialsTitle => _session.HasRevealedText ? "公开材料与复盘" : "已公开材料";

    /// <summary>顶栏的材料入口在有材料或真相时随时可打开。</summary>
    public bool HasMaterialsTab => _session.ReleasedMaterials.Count > 0 || _session.HasRevealedText || _session.HasTruthBlocks;

    /// <summary>经审核为公共流程的组织者手册页（绝不含真相页或主持人私有页）。</summary>
    public IReadOnlyList<PublicHandbookSection> PublicHandbookSections =>
        _session.Package?.Segments
            .Where(s => s.Visibility == SegmentVisibility.Public)
            .Select((s, index) => new PublicHandbookSection($"公开流程 {index + 1}", s.OriginalText))
            .ToArray() ?? [];

    public bool HasPublicHandbook => PublicHandbookSections.Count > 0;

    /// <summary>对话为空时给一句开场提示，而不是一片空白。</summary>
    public bool HasConversation => Messages.Count > 0;

    public RelayCommand SendCommand { get; }

    public RelayCommand StopCommand { get; }

    public RelayCommand OpeningSpeechCommand { get; }

    public RelayCommand ReplayPhaseScriptCommand { get; }

    public RelayCommand SkipPhaseScriptCommand { get; }

    public RelayCommand ResumePhaseScriptCommand { get; }

    public RelayCommand SkipOneScriptStepCommand { get; }

    public RelayCommand PausePhaseScriptCommand { get; }

    public RelayCommand AskStatusCommand { get; }

    public RelayCommand AskRulesCommand { get; }

    public RelayCommand RequestHintCommand { get; }

    public RelayCommand ShowMaterialsCommand { get; }

    public RelayCommand ShowPublicHandbookCommand { get; }

    public RelayCommand ShowConversationCommand { get; }

    /// <summary>手动整理上下文：把较早的对话整理成备忘，保留最近 2 轮原话。</summary>
    public RelayCommand CompactCommand { get; }

    /// <summary>
    /// 能不能整理上下文：忙着的时候不行；保留最近 2 轮之后前面还剩至少一条消息才行。
    /// 否则没有可整理的内容，模型只会凭空生成一份备忘。
    /// </summary>
    public bool CanCompact => !IsBusy && ContextBudget.CanCompact(_conversation);

    /// <summary>
    /// 本局备忘的正文。只给测试与诊断用，不绑定到任何界面：
    /// 备忘里可能夹带还没发出去的卡面细节，上公共屏等于提前给玩家看卡。
    /// </summary>
    public string? Memo => _conversation.Memo;

    /// <summary>整理过没有：没整理过就不显示次数。</summary>
    public bool HasMemo => !string.IsNullOrWhiteSpace(_conversation.Memo);

    /// <summary>已整理几次，例如「已整理 2 次」。</summary>
    public string CompactionCountText => $"已整理 {_conversation.CompactionCount} 次";

    /// <summary>
    /// 对话列表与底部输入区的最大宽度（DIP）。满宽档是无穷大，即只留两端边距。
    /// 由窗口在读到设置时写入，界面直接绑定，换档不必重建页面。
    /// </summary>
    public double ChatMaxWidth
    {
        get => _chatMaxWidth;
        set => SetProperty(ref _chatMaxWidth, value);
    }

    private double _chatMaxWidth = 980;

    /// <summary>玩家消息气泡的最大宽度：跟着对话宽度同比放宽。</summary>
    public double BubbleMaxWidth
    {
        get => _bubbleMaxWidth;
        set => SetProperty(ref _bubbleMaxWidth, value);
    }

    private double _bubbleMaxWidth = 620;

    /// <summary>
    /// 上下文占用：百分比与估算的 token 数，例如「上下文 42% · 约 27k / 65k」。
    /// 到 80% 会变提醒色：再聊下去就要自动整理了。
    /// </summary>
    public string ContextUsageText
    {
        get
        {
            var (tokens, window) = CurrentContextUsage();
            var percent = (int)Math.Round(tokens / (double)Math.Max(1, window) * 100);
            return $"上下文 {percent}% · 约 {tokens / 1000}k / {window / 1000}k";
        }
    }

    /// <summary>占用已经到自动整理的门槛：文字要变提醒色。</summary>
    public bool ContextUsageHigh
    {
        get
        {
            var (tokens, window) = CurrentContextUsage();
            return tokens >= (double)Math.Max(1, window) * ContextBudget.AutoCompactRatio;
        }
    }

    private void RaiseBusyChanged()
    {
        OnPropertyChanged(nameof(IsBusy));
        OnPropertyChanged(nameof(IsSpeechPaused));
        OnPropertyChanged(nameof(ShowStop));
        OnPropertyChanged(nameof(SpeakingMessageId));
        OnPropertyChanged(nameof(CanSend));
        OnPropertyChanged(nameof(ComposerHint));
        OnPropertyChanged(nameof(ShowSuggestions));
        OnPropertyChanged(nameof(CanReplayPhaseScript));
        OnPropertyChanged(nameof(CanResumeScript));
        OnPropertyChanged(nameof(CanSkipOneScriptStep));
        OnPropertyChanged(nameof(CanPauseScript));
        SendCommand.RaiseCanExecuteChanged();
        StopCommand.RaiseCanExecuteChanged();
        OpeningSpeechCommand.RaiseCanExecuteChanged();
        ReplayPhaseScriptCommand.RaiseCanExecuteChanged();
        SkipPhaseScriptCommand.RaiseCanExecuteChanged();
        ResumePhaseScriptCommand.RaiseCanExecuteChanged();
        SkipOneScriptStepCommand.RaiseCanExecuteChanged();
        PausePhaseScriptCommand.RaiseCanExecuteChanged();
        AskStatusCommand.RaiseCanExecuteChanged();
        AskRulesCommand.RaiseCanExecuteChanged();
        RequestHintCommand.RaiseCanExecuteChanged();
        CompactCommand.RaiseCanExecuteChanged();
        foreach (var message in Messages)
        {
            message.ReplayCommand?.RaiseCanExecuteChanged();
        }
    }

    /// <summary>
    /// 当前的上下文占用：这一局已有的内容（提示词 + 备忘 + 历史）加上下一轮要发的消息。
    /// 第二个数是扣掉回复预留之后真正能放东西的窗口。
    /// </summary>
    private (int Tokens, int Window) CurrentContextUsage()
    {
        var window = _settingsProvider()?.ContextWindowTokens ?? ToolSettings.DefaultContextWindowTokens;
        var usable = ContextBudget.UsableTokens(window);
        var package = _session.Package;
        var session = _session.Session;
        if (package is null || session is null)
        {
            return (0, usable);
        }

        var system = HostNarration.BuildSystemPrompt(package);
        var next = HostNarration.BuildAskUserMessage(WithTabletGroupNames(package), WithAdmins(session), string.Empty, _conversation.Memo);
        return (ContextBudget.EstimateNextPromptTokens(_conversation, system, next), usable);
    }

    /// <summary>占用变了就刷新界面上的那行字。</summary>
    private void RefreshContextUsage()
    {
        OnPropertyChanged(nameof(ContextUsageText));
        OnPropertyChanged(nameof(ContextUsageHigh));
    }

    /// <summary>音色变更。落盘失败时给主持人一句能看懂的提示，不把异常抛到绑定层。</summary>
    private void OnVoiceChanged(string? voiceId)
    {
        if (voiceId is null)
        {
            return;
        }

        if (_suppressVoiceFeedback)
        {
            return;
        }

        var failure = _onVoiceChanged?.Invoke(voiceId);
        var voice = AvailableVoices.FirstOrDefault(v => v.Name == voiceId);
        Status = failure is null
            ? $"已切换主持音色为「{voice?.DisplayName ?? voiceId}」。"
            : $"音色已切换为「{voice?.DisplayName ?? voiceId}」，但没有保存成功：{failure}";
    }

    /// <summary>
    /// 朗读用的音色。设置页与主持台写的是同一份设置（<see cref="ApplySettingsVoice"/> 保持同步），
    /// 所以下拉框优先；本机一个音色都没有时才退回设置里的值。
    /// </summary>
    private string? EffectiveVoice(ToolSettings settings) => SelectedVoiceId ?? settings.VoiceId;

    /// <summary>
    /// 重新枚举音色。更改云端配置后可即时刷新。
    /// </summary>
    public void RefreshVoices()
    {
        if (_tts is null)
        {
            return;
        }

        try
        {
            var voices = _tts.GetChineseVoices();
            var names = voices.Select(v => v.Name).ToArray();
            if (names.SequenceEqual(AvailableVoices.Select(v => v.Name)))
            {
                return;
            }

            var selected = SelectedVoiceId;
            AvailableVoices.Clear();
            foreach (var v in voices)
            {
                AvailableVoices.Add(new VoiceOption(v));
            }

            if (selected is not null && AvailableVoices.All(v => v.Name != selected))
            {
                // 原来选的音色没了：换一个，并把它落盘，
                // 否则下拉框显示的和实际朗读的不是同一个音色。
                var fallback = AvailableVoices.FirstOrDefault()?.Name;
                _suppressVoiceFeedback = true;
                try
                {
                    SelectedVoiceId = fallback;
                }
                finally
                {
                    _suppressVoiceFeedback = false;
                }

                if (fallback is not null)
                {
                    _onVoiceChanged?.Invoke(fallback);
                    Status = $"原来的音色不可用，已切换为「{TtsVoiceDisplay.For(fallback)}」。";
                }
            }
        }
        catch (Exception ex)
        {
            LocalDm.Core.Diagnostics.RunLog.Write("Host", "刷新音色列表失败：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(Convert.ToString(ex.Message)));
        }
    }

    /// <summary>
    /// 设置页保存后同步主持台的音色与朗读选项。
    /// 否则主持台还在用启动时的旧音色朗读，而设置页已经换了。
    /// </summary>
    public void ApplySettingsVoice(string? voiceId)
    {
        if (!string.IsNullOrEmpty(voiceId)
            && voiceId != _selectedVoiceId
            && AvailableVoices.Any(v => v.Name == voiceId))
        {
            _suppressVoiceFeedback = true;
            try
            {
                SelectedVoiceId = voiceId;
            }
            finally
            {
                _suppressVoiceFeedback = false;
            }
        }

        // 自动朗读是设置项，改完要立刻反映到输入区提示上。
        OnPropertyChanged(nameof(AutoRead));
        OnPropertyChanged(nameof(ComposerHint));
    }

    /// <summary>默认不启动任何模型请求。</summary>
    public Task LoadAsync(CancellationToken cancellationToken)
    {
        AppendHost("欢迎回来。正在从剧本库读入剧本，读好后这一页就是你们的一局。", fromModel: false);
        return Task.CompletedTask;
    }

    private sealed record SessionLoadOptions(
        string SessionId,
        string DisplayName,
        string LoadedStatus,
        string LoadedPublic,
        bool RunRecovery,
        bool IncrementWhisperGeneration,
        bool RestorePublicHistory);

    /// <summary>
    /// 装载一个已冻结的剧本包（来自剧本库）。不自动开始、不自动播音。
    /// 同一包若已有存档则接着用，不覆盖进度。
    /// </summary>
    public async Task LoadPackageAsync(ScriptPackage package)
    {
        if (_dispatcher is null || _store is null)
        {
            Status = "当前没有可用存档。";
            return;
        }

        if (package.Validation != PackageValidationState.Ready)
        {
            Status = "这个剧本包还不是 Ready，不能开局。";
            return;
        }

        await LoadSessionCoreAsync(
            package,
            new SessionLoadOptions(
                SessionIds.For(package),
                package.Title,
                string.Empty,
                $"已装载「{package.Title}」。全员就位后，点「开始这一局」。",
                RunRecovery: true,
                IncrementWhisperGeneration: true,
                RestorePublicHistory: true));
    }

    private async Task LoadSessionCoreAsync(ScriptPackage package, SessionLoadOptions options)
    {
        if (options.IncrementWhisperGeneration)
        {
            Interlocked.Increment(ref _whisperSessionGeneration);
        }

        try
        {
            var existing = await _store!.LoadSessionAsync(options.SessionId, CancellationToken.None);
            var isNew = existing is null;
            Session session;
            if (existing is not null)
            {
                if (options.RunRecovery)
                {
                    var recovery = new SessionRecovery(_store);
                    var result = await recovery.RecoverAsync(package, options.SessionId, CancellationToken.None);
                    if (!result.Recovered || result.Session is null)
                    {
                        // 剧本改动或重建后旧局作废，直接开新局，不弹旧存档提示（用户 11-21 定）。
                        if (result.ErrorCode == DomainErrorCode.PACKAGE_MISMATCH && _store is SessionStore stale)
                        {
                            LocalDm.Core.Diagnostics.RunLog.Write("App", "剧本文件已改动，旧局作废并开新局");
                            await stale.DeleteSessionAsync(options.SessionId, CancellationToken.None);
                            await LoadSessionCoreAsync(package, options with { IncrementWhisperGeneration = false });
                            return;
                        }
                        Status = result.PublicReason ?? "无法恢复这一局。";
                        return;
                    }

                    session = result.Session;
                    if (session.State == SessionState.Playing && session.ActiveSinceUtc is null)
                    {
                        session = session with { ActiveSinceUtc = DateTimeOffset.UtcNow };
                        await _store.SaveSessionAsync(session, CancellationToken.None);
                    }
                }
                else
                {
                    session = existing;
                }
            }
            else
            {
                session = new Session
                {
                    SessionId = options.SessionId,
                    PackageId = package.PackageId,
                    PackageVersion = package.Version,
                    ManifestHash = package.ManifestHash,
                    State = SessionState.Prepared,
                    CurrentPhaseId = package.Phases[0].PhaseId,
                    Revision = 0,
                    ReleasedMaterialIds = [],
                };
            }
            if (isNew)
            {
                await _store.SaveSessionAsync(session, CancellationToken.None);
            }
            if (_store is SessionStore concrete)
            {
                await concrete.RegisterPackageAsync(package, CancellationToken.None);
            }

            _scriptedStepMessages.Clear();
            ClearPrivateDispatchMemory();
            if (_store is IPrivateAssetDispatchStore dispatchStore)
            {
                var savedDispatches = await dispatchStore.ReadPrivateAssetDispatchesAsync(session.SessionId, CancellationToken.None);
                RestorePrivateDispatches(package, savedDispatches);
            }
            if (_store is not null && !string.IsNullOrWhiteSpace(session.CurrentPhaseId))
            {
                var savedCursor = await _store.ReadCuePlaybackCursorAsync(
                    session.SessionId,
                    session.CurrentPhaseId,
                    CancellationToken.None);
                if (savedCursor is not null)
                {
                    _scriptedCueRunner.LoadCursor(savedCursor);
                }
                else
                {
                    _scriptedCueRunner.Reset(session.CurrentPhaseId);
                }
                NotifyCueCursorChanged(_scriptedCueRunner.Cursor);
            }

            IReadOnlyList<PublicMessage> savedPublic = [];
            PublicMessageHistoryPage? savedHistory = null;
            if (options.RestorePublicHistory && session.State != SessionState.Prepared)
            {
                try
                {
                    if (_store is IPublicMessageHistory history)
                    {
                        savedHistory = await history.ReadLatestPublicMessagesAsync(
                            session.SessionId,
                            PublicHistoryPageSize,
                            CancellationToken.None);
                        savedPublic = savedHistory.Messages;
                    }
                    else if (_store is IPublicMessageFeed feed)
                    {
                        savedPublic = await feed.ReadPublicMessagesAsync(
                            session.SessionId,
                            0,
                            PublicHistoryPageSize,
                            CancellationToken.None);
                    }
                }
                catch (Exception)
                {
                    savedPublic = [];
                }
            }

            _activePendingPackage = package;
            StopCountdown();
            ResetBackgroundMusic();
            _session.Attach(package, session);
            SyncPhaseClockAnchor(session, DateTimeOffset.UtcNow);
            _countdownSessionId = session.SessionId;
            _countdownPhaseId = session.CurrentPhaseId;
            _countdownSessionState = session.State;
            OnPropertyChanged(nameof(BgmTracks));
            OnPropertyChanged(nameof(CanToggleBgmMute));
            OnPropertyChanged(nameof(IsBgmPaused));
            _dictation?.SetHotwords(ScriptHotwordsExtractor.Extract(package));
            OnPropertyChanged(nameof(SessionSummary));
            OnPropertyChanged(nameof(PhaseElapsedSeconds));

            AnnounceLoadedSession(
                package,
                session,
                options.DisplayName,
                options.LoadedStatus,
                options.LoadedPublic,
                suppressFallbackHostNotice: options.RestorePublicHistory && savedPublic.Any(m => m.Kind == PublicMessageKind.HostReply));

            if (options.RestorePublicHistory)
            {
                _oldestPublicMessageSequence = savedPublic.Count > 0 ? savedPublic[0].Sequence : null;
                HasEarlierMessages = savedHistory?.HasEarlierMessages == true;

                if (savedPublic.Count > 0)
                {
                    RestorePublicMessages(savedPublic);
                }
            }

            await LoadConversationAsync(session.SessionId);
        }
        catch (DomainRuleException ex)
        {
            Status = ex.PublicReason;
        }
    }

    public async Task LoadEarlierPublicMessagesAsync()
    {
        if (!CanLoadEarlierMessages || _store is not IPublicMessageHistory history ||
            _oldestPublicMessageSequence is not { } beforeSequence || _session.Session is not { } session)
        {
            return;
        }

        var sessionId = session.SessionId;
        IsLoadingEarlierMessages = true;
        try
        {
            var page = await history.ReadEarlierPublicMessagesAsync(
                sessionId,
                beforeSequence,
                PublicHistoryPageSize,
                CancellationToken.None);
            if (_session.Session?.SessionId != sessionId)
            {
                return;
            }

            for (var index = page.Messages.Count - 1; index >= 0; index--)
            {
                var message = CreateRestoredPublicMessage(page.Messages[index]);
                Messages.Insert(0, message);
                MessageAppended?.Invoke(this, message);
            }

            if (page.Messages.Count > 0)
            {
                _oldestPublicMessageSequence = page.Messages[0].Sequence;
            }
            HasEarlierMessages = page.HasEarlierMessages;
            OnPropertyChanged(nameof(HasConversation));
            OnPropertyChanged(nameof(ShowSuggestions));
        }
        catch (Exception ex)
        {
            LocalDm.Core.Diagnostics.RunLog.Write(
                "Host",
                "读取较早公开消息失败：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(ex.GetType().Name));
            Status = "更早的本局记录暂时无法读取，请稍后重试。";
        }
        finally
        {
            IsLoadingEarlierMessages = false;
        }
    }

    /// <summary>
    /// 重新开始：删掉这一局的存档、事件、对话与公开消息，再按新局装载（回到「开始这一局」之前）。
    /// 只在主持人确认后调用；平板复位由调用方包在外面。
    /// </summary>
    public async Task EndSessionAsync()
    {
        if (_store is not SessionStore store || _session.Package is not { } package ||
            _session.Session is not { } current || _session.Busy || IsBusy || IsListening || _dictationBusy)
            throw new InvalidOperationException("当前不能结束本局。");
        Interlocked.Increment(ref _whisperSessionGeneration);
        _session.SetNarrationBusy(true);
        try
        {
            await SessionExport.ArchiveAsync(store, current.SessionId, package.Title, CancellationToken.None);
            if (_publicFeed is not null) await _publicFeed.DiscardAsync();
            _generation++;
            await _conversationSaveGate.WaitAsync();
            try
            {
                await store.DeleteSessionAsync(current.SessionId, CancellationToken.None);
                StopCountdown();
                _conversationSessionId = null;
                _conversation = new DmConversation();
            }
            finally { _conversationSaveGate.Release(); }
            _director.ResetToIdle();
            SpeechState = SpeechState.Idle;
            SetPendingProposal(null);
            _activePendingPackage = null;
            _session.Detach();
            ResetBackgroundMusic();
            ClearPrivateDispatchMemory();
            SetQuotaFallback(null);
            Messages.Clear();
            ResetPublicHistory();
            InputText = string.Empty;
            ShowPublicHandbook = false;
            ShowMaterials = false;
            RefreshContextUsage();
            Status = "本局已归档，等待选择下一本剧本。";
        }
        finally { _session.SetNarrationBusy(false); }
    }

    public async Task RestartPackageAsync(ScriptPackage package)
    {
        SetPendingProposal(null);
        if (_store is not SessionStore store)
        {
            Status = "当前没有可用存档。";
            return;
        }

        Interlocked.Increment(ref _whisperSessionGeneration);
        if (IsBusy)
        {
            StopCommand.Execute(null);
        }

        _session.SetNarrationBusy(true);
        try
        {
            _director.ResetToIdle();
            SpeechState = SpeechState.Idle;
            // 删之前先归档：同一本剧本只有一份存档，不归档上一局就没了。归档失败抛出，调用方提示且不删。
            var archived = await SessionExport.ArchiveAsync(store, SessionIds.For(package), package.Title, CancellationToken.None);
            if (archived is not null)
            {
                LocalDm.Core.Diagnostics.RunLog.Write("Host", $"重新开始《{package.Title}》，上一局已归档：{System.IO.Path.GetFileName(archived)}");
            }

            if (_publicFeed is not null)
            {
                await _publicFeed.DiscardAsync();
            }

            _generation++;
            await _conversationSaveGate.WaitAsync();
            try
            {
                await store.DeleteSessionAsync(SessionIds.For(package), CancellationToken.None);
                _conversationSessionId = null; // 删除成功后再清空：同本新局会复用存档 id。
                _conversation = new DmConversation();
                StopCountdown();
            }
            finally
            {
                _conversationSaveGate.Release();
            }

            ClearPrivateDispatchMemory();
            SetQuotaFallback(null);
            await LoadPackageAsync(package);
        }
        finally
        {
            _session.SetNarrationBusy(false);
        }
    }

    /// <summary>当前装载的真实剧本包；用于「继续一局」时校验指纹。</summary>
    private ScriptPackage? _activePendingPackage;

    /// <summary>
    /// 装载完成后的统一收尾：新局与恢复局只差文案，
    /// 阶段标题兜底与大屏视图的复位必须两处一致，不能各写一份。
    /// </summary>
    private void AnnounceLoadedSession(
        ScriptPackage package,
        Session session,
        string displayName,
        string loadedStatus,
        string loadedPublic,
        bool suppressFallbackHostNotice = false)
    {
        SetPendingProposal(null);
        BindConversationSession(session.SessionId);

        if (session.State == SessionState.Prepared)
        {
            Status = loadedStatus;
            AppendHost(loadedPublic, fromModel: false);
        }
        else
        {
            var currentPhase = package.Phases.FirstOrDefault(p => p.PhaseId == session.CurrentPhaseId);
            var phaseTitle = currentPhase?.Title ?? "当前环节";
            Status = $"已恢复「{displayName}」进度至「{phaseTitle}」。";
            if (!suppressFallbackHostNotice)
            {
                AppendHost($"上一局停在「{phaseTitle}」，进度已经接上。安静开始，不会自动朗读。", fromModel: false);
            }
        }

        // 装载或恢复一局时先停在对话页；材料/真相区随时可从顶栏打开。
        ShowPublicHandbook = false;
        ShowMaterials = false;
        _hadRevealedText = _session.HasRevealedText;
        OnPropertyChanged(nameof(MaterialsTitle));
        OnPropertyChanged(nameof(ShellTitle));
        OnPropertyChanged(nameof(HasMaterialsTab));
        OnPropertyChanged(nameof(PublicHandbookSections));
        OnPropertyChanged(nameof(HasPublicHandbook));
        OnPropertyChanged(nameof(ShowOpeningSpeech));
        OnPropertyChanged(nameof(ShowSuggestions));
        OnPropertyChanged(nameof(CanRequestHint));
        RequestHintCommand.RaiseCanExecuteChanged();
        OnPropertyChanged(nameof(HasConversation));
    }

    /// <summary>
    /// 把对话记忆绑定到某一局。
    ///
    /// 记忆必须跟着「这一局」走：换局就把上一局的记忆和屏幕记录清掉，
    /// 否则会被写进别的存档，恢复时也会串局。
    /// 没有绑定任何局时（还没装载剧本、还没恢复任何一局），
    /// 存档那一步会直接跳过 —— 对话不会被丢进无名的存档里。
    /// </summary>
    private void BindConversationSession(string sessionId)
    {
        if (_conversationSessionId == sessionId)
        {
            return;
        }

        CancelProactiveAndYield();
        _proactiveDirector?.Reset();
        StopPhaseAudio();
        _phaseAudioCueIndex = 0;

        if (IsBusy)
        {
            StopCommand.Execute(null);
        }

        Messages.Clear();
        ResetPublicHistory();
        SetQuotaFallback(null);
        _conversation = new DmConversation();
        _conversationSessionId = sessionId;
    }

    private void ResetPublicHistory()
    {
        _messagePhaseTitles.Clear();
        ClearPendingHintTopic();
        UpdateHintTopics(CurrentPhase(), null);
        _oldestPublicMessageSequence = null;
        HasEarlierMessages = false;
        IsLoadingEarlierMessages = false;
    }

    /// <summary>装载演示剧本并建立/恢复一局；不自动开始、不自动播音。</summary>
    public async Task LoadDemoAsync()
    {
        if (_dispatcher is null || _store is null)
        {
            Status = "当前没有可用存档。";
            return;
        }

        var package = DemoPackage.Create();
        await LoadSessionCoreAsync(
            package,
            new SessionLoadOptions(
                DemoPackage.SessionId,
                "演示剧本",
                "演示剧本已装载。这是合成数据，用来熟悉操作。",
                "演示剧本已就绪。全员就位后，点「开始这一局」。",
                RunRecovery: false,
                IncrementWhisperGeneration: false,
                RestorePublicHistory: false));
    }

    /// <summary>继续一局：检查包指纹并恢复；恢复后不自动播音。</summary>
    public async Task ResumeAsync()
    {
        if (_store is null)
        {
            Status = "当前没有可用存档。";
            return;
        }

        // 优先用当前装载的真实剧本；没有装载时退回演示剧本
        var package = _activePendingPackage ?? DemoPackage.Create();
        var sessionId = SessionIds.For(package);
        var recovery = new SessionRecovery(_store);
        var result = await recovery.RecoverAsync(package, sessionId, CancellationToken.None);
        if (!result.Recovered || result.Session is null)
        {
            Status = result.PublicReason ?? "无法恢复这一局。";
            return;
        }

        _director.ResetToIdle();
        SpeechState = SpeechState.Idle;
        StopCountdown();
        _session.Attach(package, result.Session);
        OnPropertyChanged(nameof(SessionSummary));
        // 恢复的这一局就是「这一局」：对话记忆必须绑上去，否则后面聊的天不会存档。
        BindConversationSession(result.Session.SessionId);
        Status = "已恢复上一次的进度。不会自动重播。";
        await LoadConversationAsync(result.Session.SessionId);
    }

    // ===== 一次提问：玩家说 → 主持回 =====

    private void InterruptNarrationForFollowup()
    {
        if (CanInterruptNarration)
        {
            _generation++;
            _director.Stop();
            _speakingMessage?.SetSpeech(ChatSpeechState.Stopped, "已停止朗读");
            SetSpeakingMessage(null);
            IsSpeaking = false;
            CurrentSpeechSentence = null;
            SpeechState = SpeechState.Cancelled;
            _session.SetNarrationBusy(false);
            Activity.Reset("就绪", PhaseDetail());
        }
    }

    public async Task SendAsync()
    {
        if (IsBusy && !CanInterruptNarration)
        {
            return;
        }

        var text = InputText.Trim();
        if (text.Length == 0)
        {
            return;
        }

        CancelProactiveAndYield();
        InterruptNarrationForFollowup();

        // 整句输入「压缩上下文」等同点那个按钮：这句话不进对话记忆，也不发给模型。
        if (_router.Route(text).Kind == HostIntentKind.Compact)
        {
            InputText = string.Empty;
            await ManualCompactAsync();
            return;
        }

        var asrEnd = TakeDictationTime(text);
        InputText = string.Empty;
        DiscardDictationClip();
        await SubmitPublicTextAsync(text, text, asrEnd: asrEnd);
    }

    /// <summary>Explicit selection for one desktop request; never changes saved defaults.
    /// The same immutable settings and effort are used for prompt budgeting, compaction and reply.</summary>
    public async Task SendWithModelAsync(string text, string modelId, string? effort)
    {
        if (string.IsNullOrWhiteSpace(text)) return;
        CancelProactiveAndYield();
        if (IsGenerating || IsListening || _dictationBusy || _session.Session is null) return;
        if (IsBusy && !CanInterruptNarration) return;
        if (!ModelCatalog.TryResolveSelection(modelId, null, out var provider))
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "所选模型无效。");
        ModelCatalog.ValidateReasoningEffort(modelId, effort);
        InterruptNarrationForFollowup();
        var canonicalModelId = ModelCatalog.Canonicalize(modelId);
        // 主持人从菜单显式选回原模型或换了别的模型：立刻解除自动回退，尊重本次选择。
        if (_quotaFallback is { } activeFb
            && !string.Equals(activeFb.FallbackModelId, canonicalModelId, StringComparison.Ordinal))
        {
            SetQuotaFallback(null);
        }

        var settings = _settingsProvider() with { ModelId = canonicalModelId, ModelProvider = provider.ToString() };
        text = text.Trim();
        var asrEnd = TakeDictationTime(text);
        InputText = string.Empty;
        if (_router.Route(text).Kind == HostIntentKind.Compact)
        {
            await ManualCompactAsync(settings, effort);
            return;
        }
        DiscardDictationClip();
        await SubmitPublicTextAsync(text, text, settings, effort, asrEnd: asrEnd);
    }

    public async Task RevealSecretSubmissionAsync(string submissionId, bool allowPartial = false)
    {
        if (IsBusy || _session.Busy || Interlocked.CompareExchange(ref _revealSubmissionInFlight, 1, 0) != 0)
        {
            Status = "主持正在忙，请稍后再揭晓。";
            return;
        }

        try
        {
            if (_store is not ISecretSubmissionStore store
                || _session.ReadSnapshot() is not { Package: { } package, Session: { } session }
                || session.CurrentPhaseId is not { Length: > 0 } phaseId)
            {
                Status = "当前没有可揭晓的私密提交。";
                return;
            }

            var phase = package.Phases.FirstOrDefault(item => item.PhaseId == phaseId);
            var prompt = phase?.Submissions?.FirstOrDefault(item => item.SubmissionId == submissionId);
            if (phase is null || prompt is null)
            {
                Status = "当前环节没有这个提交项。";
                return;
            }

            var requiredCount = prompt.RequiredCount ?? package.PlayerCount;
            IReadOnlyList<SecretSubmissionRecord> records;
            try
            {
                records = await store.ReadSecretSubmissionsAsync(session.SessionId, phaseId, CancellationToken.None);
            }
            catch (Exception ex)
            {
                LocalDm.Core.Diagnostics.RunLog.Write(
                    "Host",
                    "私密提交进度读取失败：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(ex.GetType().Name));
                return;
            }
            var submissionRecords = records.Where(record => record.SubmissionId == submissionId).ToArray();
            var submittedCount = submissionRecords.Select(record => record.RoleId).Distinct(StringComparer.Ordinal).Count();
            if (requiredCount < 1 || requiredCount > package.PlayerCount || submittedCount < 1)
            {
                Status = $"「{prompt.Title}」还没有人提交，暂时不能揭晓。";
                return;
            }
            var isPartial = submittedCount < requiredCount;
            if (isPartial && !allowPartial)
            {
                Status = $"「{prompt.Title}」还没收齐：已提交 {submittedCount}/{requiredCount} 人。";
                return;
            }

            var settings = ResolveEffectiveSettings(_settingsProvider());
            if (string.IsNullOrWhiteSpace(settings.ModelId))
            {
                Status = isPartial
                    ? $"还没有选择主持模型；已收集 {submittedCount}/{requiredCount} 份提交，请先到设置页选择模型。"
                    : "还没有选择主持模型；提交结果已收齐，请先到设置页选择模型。";
                return;
            }

            bool IsCurrent()
            {
                var current = _session.ReadSnapshot();
                return ReferenceEquals(current.Package, package)
                    && current.Session is { } currentSession
                    && currentSession.SessionId == session.SessionId
                    && currentSession.Revision == session.Revision
                    && currentSession.CurrentPhaseId == phaseId;
            }

            var revealed = await store.TryRevealSecretSubmissionsAsync(
                session.SessionId,
                phaseId,
                submissionId,
                session.Revision,
                IsCurrent,
                (isCurrent, commit) =>
                {
                    if (!isCurrent()) return false;
                    commit();
                    return true;
                },
                CancellationToken.None);
            if (!revealed)
            {
                Status = "对局状态已变化，请同步后重试揭晓。";
                return;
            }

            var narrationPrompt = isPartial
                ? $"请向全桌自然播报当前环节已收集到的部分私密提交结果（已提交 {submittedCount}/{requiredCount} 人，未提交的角色请如实说明未作答，不要声称全员已收齐），按主持上下文里的角色提交逐项概括。不要提及服务端的密码标准答案；不要披露任何角色的专属材料。"
                : "请向全桌自然播报当前环节已收齐的私密提交结果，按主持上下文里的角色提交逐项概括。不要提及服务端的密码标准答案；不要披露任何角色的专属材料。";
            await SendWithModelAsync(
                narrationPrompt,
                settings.ModelId,
                null);
        }
        finally
        {
            Volatile.Write(ref _revealSubmissionInFlight, 0);
        }
    }

    private async Task AskCoreAsync(
        string text,
        ToolSettings? selectedSettings = null,
        string? reasoningEffort = null,
        IReadOnlyList<ClueCardRef>? attachedCards = null,
        string? modelText = null, long asrEnd = 0)
    {
        var playerBlocks = BuildPlayerMessageBlocks(text, attachedCards);
        AppendPlayer(text, playerBlocks);
        _proactiveDirector?.RecordHumanTurn(DateTimeOffset.UtcNow);

        var (settings, effectiveEffort, usedFallback) = ResolveTurnSettings(selectedSettings, reasoningEffort);
        if (string.IsNullOrWhiteSpace(settings.ModelId))
        {
            AppendHost("还没有选择主持模型。请先到设置页读取模型列表。", fromModel: false);
            Status = "未选择 model ID。";
            return;
        }

        var package = _session.Package;
        var session = _session.Session;
        if (package is null || session is null)
        {
            AppendHost("还没有装载剧本。请先从剧本库选一本。", fromModel: false);
            Status = "还没有装载剧本。";
            return;
        }

        // 当前问题已上屏，但请求里只加入一次；更早的真实对话由本局记忆提供。
        var promptText = modelText ?? text;
        var token = ++_generation;
        IsGenerating = true;
        _session.SetNarrationBusy(true);
        IReadOnlyList<MagpieMessage>? messages;
        try
        {
            messages = await PrepareTurnAsync(package, session, promptText, null, token, settings, effectiveEffort, attachedCards);
        }
        catch
        {
            if (token == _generation)
            {
                IsGenerating = false;
                _session.SetNarrationBusy(false);
            }
            throw;
        }

        if (token != _generation || messages is null)
        {
            if (token == _generation)
            {
                IsGenerating = false;
                _session.SetNarrationBusy(false);
            }
            return;
        }

        var memoryUserText = FormatUserMemoryText(promptText, attachedCards);
        await RunTurnAsync(messages, "正在请本机模型回答…", AskPipeline, memoryUserText, token, settings, effectiveEffort, asrEnd: asrEnd, alreadyFallback: usedFallback);
    }

    /// <summary>判断一条平板发言是否需要主持介入（供 TabletSpeechService 在提交前决定忙闸与限频）。</summary>
    public bool NeedsHostReplyForTablet(string text)
    {
        if (!TabletMentionOnly)
        {
            return true;
        }

        var trimmed = text?.Trim() ?? string.Empty;
        if (trimmed.Length == 0)
        {
            return false;
        }

        if (TabletMentions.AddressesHost(trimmed))
        {
            return true;
        }

        if (IsBusy)
        {
            return false;
        }

        return _router.Route(trimmed).Kind == HostIntentKind.ProposeCommand;
    }

    private bool TryVerifyTabletCards(IReadOnlyList<ClueCardRef>? attachedCards, out IReadOnlyList<ClueCardRef>? verifiedCards)
    {
        verifiedCards = null;
        if (attachedCards is not { Count: > 0 })
        {
            return true;
        }

        var content = EffectiveTabletContent(_session.Package);
        if (content is null)
        {
            return false;
        }

        var validation = ChatBlockSanitizer.ValidatePlayerAttachments(
            attachedCards.Select(c => c.CardId).ToArray(),
            new ChatBlockSanitizationContext
            {
                Content = content,
                Package = _session.Package,
                Session = _session.Session,
                IsPrivate = false,
                HasCardGrant = HasCardGrant,
            });
        if (!validation.Ok)
        {
            return false;
        }

        verifiedCards = validation.Cards;
        return true;
    }

    /// <summary>
    /// 平板发言：同步接单，不等整轮结束。必须在 UI 线程调用。
    /// </summary>
    public TabletSpeechAck SubmitTabletSpeech(string roleName, string text) =>
        SubmitTabletSpeech(roleName, text, attachedCards: null, audio: null);

    public TabletSpeechAck SubmitTabletSpeech(string roleName, string text, IReadOnlyList<ClueCardRef>? attachedCards) =>
        SubmitTabletSpeech(roleName, text, attachedCards, audio: null);

    /// <summary>
    /// 平板发言（可带本机原声）。<paramref name="audio"/> 是服务端本局临时缓存的引用，
    /// 原声会作为消息顶部的音频块进入公屏与本局记录，正文照旧。
    /// </summary>
    public TabletSpeechAck SubmitTabletSpeech(string roleName, string text, IReadOnlyList<ClueCardRef>? attachedCards,
        PlayerAudioClip? audio)
    {
        var trimmed = text?.Trim() ?? string.Empty;
        if (trimmed.Length == 0)
        {
            return TabletSpeechAck.Rejected(TabletSpeechOutcome.Empty);
        }

        var hasMention = TabletMentions.AddressesHost(trimmed);
        var stripped = hasMention ? TabletMentions.StripHost(trimmed) : trimmed;
        // A bare mention answers the previous unsent-to-host turn from the same speaker,
        // without displaying the question twice or treating quoted commands as actions.
        var pending = _lastUnaddressedChat;
        var resume = hasMention && stripped.Length == 0 && pending?.Role == roleName;
        var routeText = resume ? pending!.Value.Text : hasMention && stripped.Length == 0 ? trimmed : stripped;
        if (resume) attachedCards ??= pending!.Value.Cards;
        var route = _router.Route(routeText);
        var isProposal = !resume && route.Kind == HostIntentKind.ProposeCommand;
        var needsHost = !TabletMentionOnly
            || hasMention
            || (!IsBusy && isProposal);

        if (!needsHost)
        {
            if (_session.Package is null || _session.Session is null)
            {
                return TabletSpeechAck.Rejected(TabletSpeechOutcome.NoSession);
            }

            if (!TryVerifyTabletCards(attachedCards, out var chatCards))
            {
                return TabletSpeechAck.Rejected(TabletSpeechOutcome.StaleSession);
            }

            var chatSigned = $"【{roleName}】{trimmed}";
            AppendPlayer(chatSigned, BuildPlayerMessageBlocks(chatSigned, chatCards, audio));
            _proactiveDirector?.RecordHumanTurn(DateTimeOffset.UtcNow);
            _conversation.AppendTableChat(FormatUserMemoryText(chatSigned, chatCards));
            _lastUnaddressedChat = (_session.Session.SessionId, _session.Session.CurrentPhaseId, roleName, trimmed, chatCards);
            _ = SaveConversationAsync(_generation);
            return new TabletSpeechAck(TabletSpeechOutcome.Posted, Task.CompletedTask);
        }

        CancelProactiveAndYield();

        if (IsBusy)
        {
            return TabletSpeechAck.Rejected(TabletSpeechOutcome.Busy);
        }

        var settings = _settingsProvider();
        if (string.IsNullOrWhiteSpace(settings.ModelId))
        {
            return TabletSpeechAck.Rejected(TabletSpeechOutcome.NoModel);
        }

        if (_session.Package is null || _session.Session is null)
        {
            return TabletSpeechAck.Rejected(TabletSpeechOutcome.NoSession);
        }

        if (!TryVerifyTabletCards(attachedCards, out var verifiedCards))
        {
            return TabletSpeechAck.Rejected(TabletSpeechOutcome.StaleSession);
        }

        _lastUnaddressedChat = null;
        var signed = $"【{roleName}】{trimmed}";
        if (isProposal)
        {
            AppendPlayer(signed, BuildPlayerMessageBlocks(signed, verifiedCards, audio));
            var hint = route.ProposedAction switch
            {
                PublicAction.Advance => $"{roleName} 提议：进入下一环节。请在电脑上确认后再推进。",
                PublicAction.Reveal => $"{roleName} 提议：揭秘。请在电脑上确认后再操作。",
                _ => $"{roleName} 提议：操作。请在电脑上确认后再推进。",
            };
            AppendLocalHint(hint);
            return new TabletSpeechAck(TabletSpeechOutcome.Proposed, Task.CompletedTask);
        }

        var modelSigned = hasMention && routeText.Length > 0 ? $"【{roleName}】{routeText}" : null;
        return new TabletSpeechAck(
            TabletSpeechOutcome.Accepted,
            SubmitPublicTextAsync(routeText, signed, attachedCards: verifiedCards, audio: audio, modelText: modelSigned));
    }

    /// <summary>平板玩家请求一条渐进提示：同步接单并占住忙碌闸，不等整轮生成结束。</summary>
    public TabletSpeechAck SubmitTabletHint(string roleName) => SubmitTabletHint(roleName, topicLabel: null);

    /// <summary>平板玩家按可选议题名请求一条渐进提示：同步接单并占住忙碌闸，不等整轮生成结束。</summary>
    public TabletSpeechAck SubmitTabletHint(string roleName, string? topicLabel)
    {
        CancelProactiveAndYield();

        if (IsBusy)
        {
            return TabletSpeechAck.Rejected(TabletSpeechOutcome.Busy);
        }

        if (_session.Package is null || _session.Session is null || _session.SessionStateText == nameof(SessionState.Prepared))
        {
            return TabletSpeechAck.Rejected(TabletSpeechOutcome.NoSession);
        }

        var settings = _settingsProvider();
        if (string.IsNullOrWhiteSpace(settings.ModelId))
        {
            return TabletSpeechAck.Rejected(TabletSpeechOutcome.NoModel);
        }

        return new TabletSpeechAck(TabletSpeechOutcome.Accepted, RequestProgressiveHintAsync(topicLabel));
    }

    /// <summary>
    /// 显式「要一条提示」：从当前阶段暗表按必过优先、轻→中→重逐档选 1 条提示；
    /// 没有预写提示时按本轮证据生成；只有成功回复后才持久化该节点 HintLevelGiven。
    /// </summary>
    public Task RequestProgressiveHintAsync() => RequestProgressiveHintAsync(topicLabel: null);

    /// <summary>显式「要一条提示」（可选指定议题名）。</summary>
    public Task RequestProgressiveHintAsync(string? topicLabel)
    {
        ClearPendingHintTopic();
        return RequestProgressiveHintCoreAsync(
            topicLabel,
            playerMemoryText: null,
            selectedSettings: null,
            reasoningEffort: null,
            alreadyAppendedPlayer: false,
            attachedCards: null);
    }

    private async Task SubmitPublicTextAsync(
        string rawText,
        string displayText,
        ToolSettings? selectedSettings = null,
        string? reasoningEffort = null,
        IReadOnlyList<ClueCardRef>? attachedCards = null,
        PlayerAudioClip? audio = null,
        string? modelText = null, long asrEnd = 0)
    {
        var package = _session.Package;
        var session = _session.Session;
        var currentPhase = package is not null && session is not null
            ? package.Phases.FirstOrDefault(p => p.PhaseId == session.CurrentPhaseId)
            : null;
        _lastUnaddressedChat = null;
        var isHintRequest = _router.Route(rawText).Kind == HostIntentKind.HintRequest;
        var settings = selectedSettings ?? _settingsProvider();
        if (!isHintRequest
            || package is null || session is null || currentPhase is null
            || string.IsNullOrWhiteSpace(settings.ModelId))
        {
            await AskCoreAsync(displayText, selectedSettings, reasoningEffort, attachedCards, modelText, audio?.AsrEnd ?? asrEnd);
            return;
        }

        if (_session.SessionStateText == nameof(SessionState.Prepared))
        {
            AppendPlayer(displayText, BuildPlayerMessageBlocks(displayText, attachedCards, audio));
            _proactiveDirector?.RecordHumanTurn(DateTimeOffset.UtcNow);
            AppendLocalHint("请先开始这一局，再要提示。");
            return;
        }

        AppendPlayer(displayText, BuildPlayerMessageBlocks(displayText, attachedCards, audio));
        _proactiveDirector?.RecordHumanTurn(DateTimeOffset.UtcNow);
        await RequestProgressiveHintCoreAsync(
            null, modelText ?? displayText, selectedSettings, reasoningEffort,
            alreadyAppendedPlayer: true, attachedCards: attachedCards, asrEnd: audio?.AsrEnd ?? asrEnd);
    }

    private async Task RequestProgressiveHintCoreAsync(
        string? topicLabel,
        string? playerMemoryText,
        ToolSettings? selectedSettings,
        string? reasoningEffort,
        bool alreadyAppendedPlayer,
        IReadOnlyList<ClueCardRef>? attachedCards, long asrEnd = 0)
    {
        if (!alreadyAppendedPlayer)
        {
            CancelProactiveAndYield();

            if (IsBusy)
            {
                Status = "上一段播报还没结束，暂时不能要提示。";
                AppendLocalHint("上一段播报还没结束，这一轮要提示跳过了；文字与进度都已保留。");
                return;
            }
        }

        var package = _session.Package;
        var session = _session.Session;
        if (package is null || session is null)
        {
            AppendHost("还没有装载剧本。请先从剧本库选一本。", fromModel: false);
            Status = "还没有装载剧本。";
            return;
        }

        if (!alreadyAppendedPlayer && _session.SessionStateText == nameof(SessionState.Prepared))
        {
            AppendLocalHint("请先开始这一局，再要提示。");
            return;
        }

        var currentPhase = package.Phases.FirstOrDefault(p => p.PhaseId == session.CurrentPhaseId);
        if (currentPhase is null)
        {
            Status = "当前环节暂时没有更多提示";
            AppendHost("当前环节暂时没有更多提示", fromModel: false);
            return;
        }

        var token = ++_generation;
        IsGenerating = true;
        _session.SetNarrationBusy(true);
        var enteredTurn = false;
        try
        {
            var progressMap = await ReadCheckpointProgressMapAsync(session.SessionId, currentPhase.PhaseId, CancellationToken.None);
            var secretSubmissions = await ReadSubmissionRecordsAsync(session);
            if (token != _generation)
            {
                return;
            }

            UpdateHintTopics(currentPhase, progressMap);
            var selection = PhaseHintSelector.SelectForConversation(
                package, currentPhase, progressMap, topicLabel, playerMemoryText, _conversation);

            var (settings, effectiveEffort, usedFallback) = ResolveTurnSettings(selectedSettings, reasoningEffort);
            if (string.IsNullOrWhiteSpace(settings.ModelId))
            {
                AppendHost("还没有选择主持模型。请先到设置页读取模型列表。", fromModel: false);
                Status = "未选择 model ID。";
                return;
            }

            var system = HostNarration.BuildSystemPrompt(package);
            var messages = HostNarration.BuildHintMessages(WithTabletGroupNames(package), WithAdmins(session), selection, _conversation, settings.ModelId,
                progressMap, secretSubmissions, playerMemoryText, attachedCards);
            if (ContextBudget.UsageRatio(_conversation, system, messages[^1].Content, settings.ContextWindowTokens) >= ContextBudget.AutoCompactRatio)
            {
                if (!await CompactAsync(package, system, messages[^1].Content, settings.ContextWindowTokens, manual: false, token: token, selectedSettings: settings))
                {
                    return;
                }

                session = _session.Session ?? session;
                currentPhase = package.Phases.FirstOrDefault(p => p.PhaseId == session.CurrentPhaseId) ?? currentPhase;
                secretSubmissions = await ReadSubmissionRecordsAsync(session);
                messages = HostNarration.BuildHintMessages(WithTabletGroupNames(package), WithAdmins(session), selection, _conversation, settings.ModelId,
                    progressMap, secretSubmissions, playerMemoryText, attachedCards);
                IsGenerating = true;
                _session.SetNarrationBusy(true);
            }

            if (token != _generation)
            {
                return;
            }

            enteredTurn = true;
            await RunTurnAsync(
                messages,
                "正在请本机模型组织提示…",
                AskPipeline,
                FormatUserMemoryText(playerMemoryText ?? $"【要一条提示】环节「{currentPhase.Title}」", attachedCards),
                token,
                settings,
                effectiveEffort,
                onReplyPersisted: () => PersistCheckpointHintLevelAsync(session.SessionId, selection), asrEnd: asrEnd,
                alreadyFallback: usedFallback);
        }
        finally
        {
            if (!enteredTurn && token == _generation)
            {
                IsGenerating = false;
                _session.SetNarrationBusy(false);
            }
        }
    }

    private void ClearPendingHintTopic() => _lastUnaddressedChat = null;

    public Func<IReadOnlyList<string>>? AdminRoleNames { get; set; }
    private Session WithAdmins(Session session) =>
        session with { AdminRoleNames = AdminRoleNames?.Invoke() ?? [] };

    private void UpdateHintTopics(ScriptPhase? phase, IReadOnlyDictionary<string, CheckpointProgress>? progress)
    {
        _session.SetCheckpointProgress(phase, progress);
        var next = phase is null ? [] : PhaseHintSelector.AvailableHintTopics(phase, progress);
        if (!_hintTopics.SequenceEqual(next, StringComparer.Ordinal))
        {
            _hintTopics = next;
            OnPropertyChanged(nameof(HintTopics));
        }

        var nextStates = phase is null ? [] : PhaseHintSelector.HintTopicStates(phase, progress);
        if (!_hintTopicStates.SequenceEqual(nextStates))
        {
            _hintTopicStates = nextStates;
            OnPropertyChanged(nameof(HintTopicStates));
        }

        IReadOnlyList<HostCheckpointItem> nextItems = phase?.Checkpoints is { Count: > 0 } checkpoints
            ? checkpoints
                .Select((cp, index) =>
                {
                    var label = string.IsNullOrWhiteSpace(cp.TopicLabel)
                        ? $"第 {index + 1} 项"
                        : cp.TopicLabel.Trim();
                    var solved = progress is not null
                        && progress.TryGetValue(cp.CheckpointId, out var row)
                        && row.Status == CheckpointStatus.Solved;
                    return new HostCheckpointItem(index, label, solved);
                })
                .ToArray()
            : [];
        if (!_checkpointItems.SequenceEqual(nextItems))
        {
            _checkpointItems = nextItems;
            OnPropertyChanged(nameof(CheckpointItems));
        }
    }

    private async Task RefreshHintTopicsAsync()
    {
        var package = _session.Package;
        var session = _session.Session;
        var phase = package is not null && session is not null
            ? package.Phases.FirstOrDefault(p => p.PhaseId == session.CurrentPhaseId)
            : null;
        if (session is null || phase is null)
        {
            DispatchToUi(() => UpdateHintTopics(null, null));
            return;
        }

        var progressMap = await ReadCheckpointProgressMapAsync(session.SessionId, phase.PhaseId, CancellationToken.None);
        DispatchToUi(() =>
        {
            if (_session.Session?.SessionId == session.SessionId
                && _session.Session?.CurrentPhaseId == phase.PhaseId)
            {
                UpdateHintTopics(phase, progressMap);
            }
        });
    }

    /// <summary>读取指定角色自己的私聊历史，不接触公屏消息与备忘。</summary>
    public async Task<IReadOnlyList<PrivateMessage>> ReadWhispersAsync(
        string sessionId,
        string roleId,
        CancellationToken cancellationToken)
    {
        var (_, session) = RequireWhisperSession(sessionId, roleId);
        if (_store is not IPrivateMessageStore privateStore)
        {
            throw new DomainRuleException(DomainErrorCode.STORAGE_FAILED, "本局存档不支持私聊记录。");
        }

        return await privateStore.ReadPrivateMessagesAsync(session.SessionId, roleId, cancellationToken)
            .ConfigureAwait(false);
    }

    /// <summary>生成并保存一个角色的私聊往返，不进入主持台消息、备忘、忙碌状态或 TTS。</summary>
    public async Task<PrivateMessage> ReplyWhisperAsync(
        string sessionId,
        string roleId,
        string userText,
        CancellationToken cancellationToken,
        IReadOnlyList<ClueCardRef>? attachedCards = null)
    {
        return await ReplyWhisperCoreAsync(
            sessionId,
            roleId,
            userText,
            attachedCards,
                    static append => append(
                        static () => true,
                        static (isCurrent, commit) =>
                        {
                            if (!isCurrent()) return false;
                            commit();
                            return true;
                        }),
                    onStreamText: null,
                    cancellationToken)
            ?? throw new DomainRuleException(DomainErrorCode.PACKAGE_MISMATCH, "对局已变化，请重新同步后再私聊。");
    }

    public Task<PrivateMessage?> ReplyWhisperForTabletAsync(
        string sessionId,
        string roleId,
        string userText,
        ConditionalWhisperCommit commitIfCurrent,
        CancellationToken cancellationToken) =>
        ReplyWhisperCoreAsync(sessionId, roleId, userText, null, commitIfCurrent, onStreamText: null, cancellationToken);

    public Task<PrivateMessage?> ReplyWhisperForTabletAsync(
        string sessionId,
        string roleId,
        string userText,
        IReadOnlyList<ClueCardRef>? attachedCards,
        ConditionalWhisperCommit commitIfCurrent,
        CancellationToken cancellationToken) =>
        ReplyWhisperCoreAsync(sessionId, roleId, userText, attachedCards, commitIfCurrent, onStreamText: null, cancellationToken);

    public Task<PrivateMessage?> ReplyWhisperForTabletAsync(
        string sessionId,
        string roleId,
        string userText,
        IReadOnlyList<ClueCardRef>? attachedCards,
        ConditionalWhisperCommit commitIfCurrent,
        Action<string>? onStreamText,
        CancellationToken cancellationToken) =>
        ReplyWhisperCoreAsync(sessionId, roleId, userText, attachedCards, commitIfCurrent, onStreamText, cancellationToken);

    /// <summary>玩家向同局另一位角色私聊出示线索卡：校验发送方权限后写入目标与发送方私聊记录，绝不触发 AI 主持人回复。</summary>
    public async Task<TabletShareCardMessages?> ShareCardWhisperForTabletAsync(
        string sessionId,
        string senderRoleId,
        string senderRoleName,
        string targetRoleId,
        string targetRoleName,
        ClueCardRef card,
        ConditionalShareCardCommit commitIfCurrent,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(card);
        if (string.Equals(senderRoleId, targetRoleId, StringComparison.Ordinal))
        {
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "不能把线索卡私聊出示给自己。");
        }

        var whisperSessionGeneration = Volatile.Read(ref _whisperSessionGeneration);
        var (package, session) = RequireWhisperSession(sessionId, senderRoleId);
        var targetRole = package.Roles.FirstOrDefault(role => string.Equals(role.RoleId, targetRoleId, StringComparison.Ordinal));
        if (targetRole is null)
        {
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "目标角色不存在。");
        }

        if (_store is not IPrivateMessageStore privateStore)
        {
            throw new DomainRuleException(DomainErrorCode.STORAGE_FAILED, "本局存档不支持私聊记录。");
        }

        var tabletContent = EffectiveTabletContent(package);
        if (tabletContent is null)
        {
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "当前无法校验附带线索卡。");
        }

        var validation = ChatBlockSanitizer.ValidatePlayerAttachments(
            [card.CardId],
            new ChatBlockSanitizationContext
            {
                Content = tabletContent,
                Package = package,
                Session = session,
                IsPrivate = true,
                RoleId = senderRoleId,
                HasCardGrant = HasCardGrant,
            });
        if (!validation.Ok || validation.Cards.Count == 0)
        {
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, validation.Message);
        }

        var verifiedCard = validation.Cards[0];
        var resolvedSenderName = string.IsNullOrWhiteSpace(senderRoleName)
            ? senderRoleId
            : senderRoleName.Trim();
        var resolvedTargetName = string.IsNullOrWhiteSpace(targetRoleName)
            ? targetRole.RoleId
            : targetRoleName.Trim();
        var cardLabel = string.IsNullOrWhiteSpace(verifiedCard.Label) ? verifiedCard.CardId : verifiedCard.Label.Trim();

        var targetText = $"{resolvedSenderName}给你看了一条线索「{cardLabel}」";
        var senderText = $"我给 {resolvedTargetName} 看了线索「{cardLabel}」";
        var targetBlocks = BuildPlayerMessageBlocks(targetText, [verifiedCard]);
        var senderBlocks = BuildPlayerMessageBlocks(senderText, [verifiedCard]);

        return await commitIfCurrent((isCurrent, commit) => privateStore.TryAppendPrivateCardShareAsync(
            session.SessionId,
            senderRoleId,
            senderText,
            senderBlocks,
            targetRoleId,
            targetText,
            targetBlocks,
            () => whisperSessionGeneration == Volatile.Read(ref _whisperSessionGeneration) && isCurrent(),
            commit,
            cancellationToken)).ConfigureAwait(false);
    }

    private async Task<PrivateMessage?> ReplyWhisperCoreAsync(
        string sessionId,
        string roleId,
        string userText,
        IReadOnlyList<ClueCardRef>? attachedCards,
        ConditionalWhisperCommit commitIfCurrent,
        Action<string>? onStreamText,
        CancellationToken cancellationToken)
    {
        var whisperSessionGeneration = Volatile.Read(ref _whisperSessionGeneration);
        var (package, session) = RequireWhisperSession(sessionId, roleId);
        var settings = _settingsProvider();
        if (string.IsNullOrWhiteSpace(settings.ModelId))
        {
            throw new DomainRuleException(DomainErrorCode.NOT_READY, "电脑还没有选好主持模型。");
        }

        if (_store is not IPrivateMessageStore privateStore)
        {
            throw new DomainRuleException(DomainErrorCode.STORAGE_FAILED, "本局存档不支持私聊记录。");
        }

        var tabletContent = EffectiveTabletContent(package);
        IReadOnlyList<ClueCardRef>? verifiedCards = null;
        if (attachedCards is { Count: > 0 })
        {
            if (tabletContent is null)
            {
                throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "当前无法校验附带线索卡。");
            }

            var validation = ChatBlockSanitizer.ValidatePlayerAttachments(
                attachedCards.Select(c => c.CardId).ToArray(),
                new ChatBlockSanitizationContext
                {
                    Content = tabletContent,
                    Package = package,
                    Session = session,
                    IsPrivate = true,
                    RoleId = roleId,
                    HasCardGrant = HasCardGrant,
                });
            if (!validation.Ok)
            {
                throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, validation.Message);
            }

            verifiedCards = validation.Cards;
        }

        var trimmedUserText = userText.Trim();
        var userBlocks = BuildPlayerMessageBlocks(trimmedUserText, verifiedCards);

        var history = await privateStore.ReadPrivateMessagesAsync(session.SessionId, roleId, cancellationToken)
            .ConfigureAwait(false);
        var turns = DmConversation.FromPrivateHistory(history.Select(message => new MagpieMessage
        {
            Role = message.Role == PrivateMessageRole.User ? "user" : "assistant",
            Content = FormatPrivateHistoryContent(message),
        }));
        var messages = HostNarration.BuildPrivateWhisperMessages(
            WithTabletGroupNames(package),
            WithAdmins(session),
            roleId,
            turns.Turns,
            userText,
            settings.ModelId,
            verifiedCards,
            HasCardGrant);
        MagpieCompletion completion;
        if (onStreamText is not null)
        {
            long lastStreamPushTick = 0;
            string? lastPreview = null;
            completion = await _director.StreamWhisperOnlyAsync(
                settings.ModelId,
                messages,
                rawSoFar =>
                {
                    var preview = StreamingSentenceSplitter.StripControlTags(HostReplyProtocol.ExtractPreview(rawSoFar));
                    if (string.IsNullOrWhiteSpace(preview) || string.Equals(preview, lastPreview, StringComparison.Ordinal))
                    {
                        return;
                    }

                    var nowTick = Environment.TickCount64;
                    if (lastStreamPushTick != 0 && nowTick - lastStreamPushTick < 100)
                    {
                        return;
                    }

                    lastStreamPushTick = nowTick;
                    lastPreview = preview;
                    onStreamText(preview);
                },
                cancellationToken,
                settings.ModelProvider).ConfigureAwait(false);
        }
        else
        {
            completion = await _director.GenerateWhisperOnlyAsync(
                settings.ModelId,
                messages,
                cancellationToken,
                settings.ModelProvider).ConfigureAwait(false);
        }

        var extraction = HostReplyProtocol.Extract(completion.Content);
        var cleanText = extraction.Text;
        var rawBlocks = new List<ChatMessageBlock>(extraction.Blocks);
        var guardedBlocks = new List<ChatMessageBlock>();
        List<(string CardId, string Label, string RoleId)>? pendingClueDispatches = null;
        List<PhaseAudioCue>? pendingAudioDispatches = null;

        if (extraction.Proposal is { } proposal)
        {
            var decision = PrivateDispatchGuard.Evaluate(
                package,
                session,
                HostAutonomyMode,
                proposal,
                whisperRoleId: roleId,
                tabletContent?.Cards,
                tabletContent is null ? null : tabletContent.GetCardRecipientRoleId,
                HasCardGrant);
            if (decision.Allowed)
            {
                if (proposal.Kind == HostProposalKind.SendPrivateClue && decision.Card is { } verifiedCard)
                {
                    var cardRef = new ClueCardRef
                    {
                        CardId = verifiedCard.CardId,
                        Label = AuthoritativeCardLabel(verifiedCard),
                        HasBack = verifiedCard.HasBack,
                    };
                    AppendUniqueCardBlock(rawBlocks, cardRef);
                    AppendUniqueCardBlock(guardedBlocks, cardRef);
                    (pendingClueDispatches ??= []).Add((verifiedCard.CardId, cardRef.Label, roleId));
                }
                else if (proposal.Kind == HostProposalKind.SendPrivateClue && !string.IsNullOrWhiteSpace(proposal.CardId))
                {
                    var cardRef = new ClueCardRef { CardId = proposal.CardId, Label = proposal.CardId };
                    AppendUniqueCardBlock(rawBlocks, cardRef);
                    AppendUniqueCardBlock(guardedBlocks, cardRef);
                    (pendingClueDispatches ??= []).Add((proposal.CardId, proposal.CardId, roleId));
                }
                else if (proposal.Kind == HostProposalKind.SendPrivateCue && decision.Cue is { } cue)
                {
                    var audioBlock = BuildAudioClipBlock(cue);
                    rawBlocks.Add(audioBlock);
                    guardedBlocks.Add(audioBlock);
                    (pendingAudioDispatches ??= []).Add(cue);
                }
            }
            else
            {
                if (!string.IsNullOrWhiteSpace(proposal.CardId))
                {
                    RemoveCardFromBlocks(rawBlocks, proposal.CardId);
                }

                cleanText = PrivateDispatchGuard.SanitizeBlockedReply(cleanText, decision);
            }
        }

        var sanitizedBlocks = tabletContent is null
            ? null
            : ChatBlockSanitizer.BuildMessageBlocks(
                cleanText,
                rawBlocks,
                new ChatBlockSanitizationContext
                {
                    Content = tabletContent,
                    Package = package,
                    Session = session,
                    IsPrivate = true,
                    RoleId = roleId,
                    HasCardGrant = HasCardGrant,
                });
        var assistantBlocks = MergeGuardedWhisperBlocks(cleanText, sanitizedBlocks, guardedBlocks);
        var cleanReply = string.IsNullOrWhiteSpace(cleanText)
            ? (assistantBlocks is not null ? "请查看以下线索。" : "好的。")
            : cleanText;

        var committed = await commitIfCurrent((isCurrent, commit) => privateStore.TryAppendPrivateTurnAsync(
            session.SessionId,
            roleId,
            trimmedUserText,
            cleanReply,
            userBlocks,
            assistantBlocks,
            () => whisperSessionGeneration == Volatile.Read(ref _whisperSessionGeneration) && isCurrent(),
            commit,
            cancellationToken)).ConfigureAwait(false);

        if (committed is null)
        {
            return null;
        }

        if (pendingClueDispatches is { Count: > 0 })
        {
            foreach (var clue in pendingClueDispatches)
            {
                await RecordPrivateClueDispatchAsync(session, clue.CardId, clue.Label, clue.RoleId, committed.Sequence, cancellationToken)
                    .ConfigureAwait(false);
            }
        }

        if (pendingAudioDispatches is { Count: > 0 })
        {
            foreach (var cue in pendingAudioDispatches)
            {
                await RecordPrivateAudioDispatchAsync(session, cue, committed.Sequence, cancellationToken)
                    .ConfigureAwait(false);
            }
        }

        return committed;
    }

    private (ScriptPackage Package, Session Session) RequireWhisperSession(string sessionId, string roleId)
    {
        var snapshot = _session.ReadSnapshot();
        var package = snapshot.Package;
        var session = snapshot.Session;
        if (package is null || session is null)
        {
            throw new DomainRuleException(DomainErrorCode.NOT_READY, "电脑还没有开始本局。");
        }

        if (!string.Equals(session.SessionId, sessionId, StringComparison.Ordinal))
        {
            throw new DomainRuleException(DomainErrorCode.PACKAGE_MISMATCH, "对局已变化，请重新同步后再私聊。");
        }

        if (!package.Roles.Any(role => string.Equals(role.RoleId, roleId, StringComparison.Ordinal)))
        {
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "私聊角色不存在。");
        }

        return (package, session);
    }

    /// <summary>
    /// DM 主动私发：把一条消息（可带音频块/线索卡块）只送进指定角色的私聊。
    ///
    /// 不进公屏字幕、不进电脑 TTS、不污染其他角色的私聊与备忘；
    /// 认领该角色的平板在线时通过定向 SSE 立即收到，不在线则重连后从 /tablet/whisper 拉回。
    /// </summary>
    public async Task<PrivateMessage> SendPrivateWhisperAsync(
        string roleId,
        string text,
        IReadOnlyList<ChatMessageBlock>? blocks,
        CancellationToken cancellationToken)
    {
        var package = _session.Package;
        var session = _session.Session;
        if (package is null || session is null)
        {
            throw new DomainRuleException(DomainErrorCode.NOT_READY, "电脑还没有开始本局。");
        }

        var (_, validated) = RequireWhisperSession(session.SessionId, roleId);
        if (_store is not IPrivateMessageStore privateStore)
        {
            throw new DomainRuleException(DomainErrorCode.STORAGE_FAILED, "本局存档不支持私聊记录。");
        }

        var message = await privateStore.AppendPrivateHostMessageAsync(validated.SessionId, roleId, text, blocks, cancellationToken)
            .ConfigureAwait(false);
        PrivateWhisperPusher?.Publish(validated.SessionId, roleId, message);
        return message;
    }

    /// <summary>把本环节一段专属音频私发给它绑定的那个角色（不进电脑公放）。</summary>
    public async Task<PrivateMessage> SendPrivateAudioCueAsync(string cueId, CancellationToken cancellationToken)
    {
        var package = _session.Package;
        var session = _session.Session;
        if (package is null || session is null)
        {
            throw new DomainRuleException(DomainErrorCode.NOT_READY, "电脑还没有开始本局。");
        }

        var cue = FindPhaseCue(package, session, cueId)
            ?? throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, $"当前环节未找到音频「{cueId}」。");
        if (!cue.IsPrivateCue)
        {
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, $"音频「{cueId}」不是某个角色的专属音频。");
        }

        var message = await SendPrivateWhisperAsync(cue.TargetRoleId!, AudioCueBlockText(cue), [BuildAudioClipBlock(cue)], cancellationToken)
            .ConfigureAwait(false);
        await RecordPrivateAudioDispatchAsync(session, cue, message.Sequence, cancellationToken).ConfigureAwait(false);
        return message;
    }

    /// <summary>把一张线索卡推送进指定角色的私聊（线索页本身仍对所有人开放，这里只是递到眼前）。</summary>
    public async Task<PrivateMessage> SendPrivateClueAsync(string roleId, string cardId, CancellationToken cancellationToken)
    {
        var (package, session) = RequireWhisperSession(
            _session.Session?.SessionId ?? string.Empty,
            roleId);
        if (string.IsNullOrWhiteSpace(cardId))
        {
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "请选择要私发的线索卡。");
        }

        var label = cardId;
        bool? hasBack = null;
        var tabletContent = EffectiveTabletContent(package);
        var hasCatalog = tabletContent is not null && (tabletContent.Cards.Count > 0 || package.Tablet is not null);
        if (hasCatalog)
        {
            var card = tabletContent!.Cards.FirstOrDefault(c => string.Equals(c.CardId, cardId, StringComparison.Ordinal));
            if (card is null || !card.IsAvailable)
            {
                throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, $"线索卡「{cardId}」不存在或尚未准备好。");
            }

            var recipientRoleId = tabletContent.GetCardRecipientRoleId(card.CardId);
            if (!string.IsNullOrEmpty(recipientRoleId) && !string.Equals(recipientRoleId, roleId, StringComparison.Ordinal))
            {
                throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, $"线索卡「{card.DisplayName}」属于「{recipientRoleId}」专属，不能私发给「{roleId}」。");
            }

            label = AuthoritativeCardLabel(card);
            hasBack = card.HasBack;
        }

        var message = await SendPrivateWhisperAsync(
            roleId,
            $"给你一张线索卡：{label}",
            [new ClueCardChatBlock { Cards = [new ClueCardRef { CardId = cardId, Label = label, HasBack = hasBack }] }],
            cancellationToken).ConfigureAwait(false);
        await RecordPrivateClueDispatchAsync(session, cardId, label, roleId, message.Sequence, cancellationToken).ConfigureAwait(false);
        return message;
    }

    /// <summary>
    /// 把本环节「带 TargetRoleId」的专属音频按角色分发到各自私聊；
    /// 传入 targetRoleId 时只发给该角色尚未发出的专属音频。
    ///
    /// 幂等：同一局同一环节同一段音频对同一角色只发一次，重复点不会刷屏。
    /// 返回本轮实际新发出的条数。
    /// </summary>
    public async Task<int> DispatchPhasePrivateAudioAsync(CancellationToken cancellationToken, string? targetRoleId = null)
    {
        var package = _session.Package;
        var session = _session.Session;
        if (package is null || session is null) return 0;

        var phase = package.Phases.FirstOrDefault(p => string.Equals(p.PhaseId, session.CurrentPhaseId, StringComparison.Ordinal));
        var cues = phase?.AudioCues?.Where(cue => cue.IsPrivateCue
            && (string.IsNullOrWhiteSpace(targetRoleId)
                || string.Equals(cue.TargetRoleId, targetRoleId, StringComparison.Ordinal))).ToArray() ?? [];
        var sent = 0;
        foreach (var cue in cues)
        {
            var key = $"{session.SessionId}|{phase!.PhaseId}|{cue.CueId}|{cue.TargetRoleId}";
            lock (_privateAudioGate)
            {
                if (!_dispatchedPrivateAudio.Add(key)) continue;
            }

            try
            {
                await SendPrivateAudioCueAsync(cue.CueId, cancellationToken).ConfigureAwait(false);
                sent++;
            }
            catch (DomainRuleException)
            {
                // 发送不成立（角色已变、音频缺失）时把占位撤掉，下次还能重试。
                lock (_privateAudioGate) _dispatchedPrivateAudio.Remove(key);
                throw;
            }
        }

        if (sent > 0)
        {
            NotifyPrivateAudioChanged();
        }

        return sent;
    }

    /// <summary>记录并持久化平板侧上报的专属音频已听完回执。</summary>
    public async Task RecordPrivateAudioPlayedAsync(
        string sessionId,
        string cueId,
        string roleId,
        string? phaseId = null,
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(sessionId)
            || string.IsNullOrWhiteSpace(cueId)
            || string.IsNullOrWhiteSpace(roleId))
        {
            return;
        }

        var current = _session.ReadSnapshot().Session;
        if (current is null || !string.Equals(current.SessionId, sessionId, StringComparison.Ordinal))
        {
            return;
        }

        var resolvedPhaseId = !string.IsNullOrWhiteSpace(phaseId)
            ? phaseId
            : current.CurrentPhaseId ?? string.Empty;

        if (_store is IPrivateAssetDispatchStore dispatchStore)
        {
            await dispatchStore.MarkPrivateAudioPlayedAsync(
                sessionId,
                resolvedPhaseId,
                cueId,
                roleId,
                DateTimeOffset.UtcNow,
                cancellationToken).ConfigureAwait(false);
        }

        lock (_privateAudioGate)
        {
            _persistedPrivateAudioPlayed.Add($"{sessionId}|{cueId}|{roleId}");
        }

        if (System.Windows.Application.Current?.Dispatcher is { } dispatcher && !dispatcher.CheckAccess())
        {
            _ = dispatcher.BeginInvoke(NotifyPrivateAudioChanged);
        }
        else
        {
            NotifyPrivateAudioChanged();
        }
    }

    public IReadOnlyList<PrivateClueReceipt> PrivateClueReceipts
    {
        get
        {
            lock (_privateAudioGate)
            {
                return _privateClueReceipts.ToArray();
            }
        }
    }

    public IReadOnlyList<PrivateClueOption> AvailablePrivateClueOptions
    {
        get
        {
            var package = _session.Package;
            var session = _session.Session;
            if (package is null || session is null)
            {
                return [];
            }

            var content = EffectiveTabletContent(package);
            if (content is null || content.Cards.Count == 0)
            {
                return [];
            }

            var currentPhase = package.Phases.FirstOrDefault(p => string.Equals(p.PhaseId, session.CurrentPhaseId, StringComparison.Ordinal));
            var released = session.ReleasedMaterialIds.ToHashSet(StringComparer.Ordinal);
            var currentMaterials = currentPhase?.MaterialIds.ToHashSet(StringComparer.Ordinal)
                ?? new HashSet<string>(StringComparer.Ordinal);
            if (released.Count == 0 && currentMaterials.Count == 0)
            {
                return [];
            }

            return content.Cards
                .Where(card => card.IsAvailable)
                .Where(card => released.Contains(card.GroupName)
                               || released.Contains(card.CardId)
                               || currentMaterials.Contains(card.GroupName)
                               || currentMaterials.Contains(card.CardId))
                .OrderBy(card => card.GroupName, StringComparer.Ordinal)
                .ThenBy(card => card.SourceOrder)
                .ThenBy(card => card.CardId, StringComparer.Ordinal)
                .Select(card => new PrivateClueOption(
                    card.CardId,
                    AuthoritativeCardLabel(card),
                    card.GroupName,
                    content.GetCardRecipientRoleId(card.CardId),
                    CardRatio(card)))
                .ToArray();
        }
    }

    // 卡面宽高比：只在包里记录了真实像素宽高时给值，前端据此排扇形卡墙（设计稿 GR 同源）。
    private static double? CardRatio(TabletCatalogItem card) =>
        card.FrontWidth is > 0 and int width && card.FrontHeight is > 0 and int height
            ? Math.Round((double)width / height, 4)
            : null;

    public IReadOnlyList<string> AvailableRoleIds =>
        _session.Package?.Roles.Select(r => r.RoleId).ToArray() ?? [];

    /// <summary>
    /// 公屏已经放出去、可以当众展示的那几张卡。
    /// 与 <see cref="AvailablePrivateClueOptions"/> 不同：这里只认会话里真正已公开的材料编号，
    /// 本环还没公开的、只在私发里可见的卡一律不算，避免把私发内容泄露到公屏。
    /// </summary>
    public IReadOnlyList<PrivateClueOption> PublishedClueCards
    {
        get
        {
            var package = _session.Package;
            var session = _session.Session;
            if (package is null || session is null) return [];

            var released = session.ReleasedMaterialIds.ToHashSet(StringComparer.Ordinal);
            if (released.Count == 0) return [];

            var content = EffectiveTabletContent(package);
            if (content is null || content.Cards.Count == 0) return [];

            return content.Cards
                .Where(card => card.IsAvailable)
                .Where(card => released.Contains(card.GroupName) || released.Contains(card.CardId))
                .OrderBy(card => card.GroupName, StringComparer.Ordinal)
                .ThenBy(card => card.SourceOrder)
                .ThenBy(card => card.CardId, StringComparer.Ordinal)
                .Select(card => new PrivateClueOption(
                    card.CardId,
                    AuthoritativeCardLabel(card),
                    card.GroupName,
                    content.GetCardRecipientRoleId(card.CardId),
                    CardRatio(card)))
                .ToArray();
        }
    }

    /// <summary>本环节是否还有未分发的专属音频（供界面决定按钮可用与文案）。</summary>
    public bool HasUndispatchedPrivateAudio
    {
        get
        {
            var package = _session.Package;
            var session = _session.Session;
            if (package is null || session is null) return false;
            var phase = package.Phases.FirstOrDefault(p => string.Equals(p.PhaseId, session.CurrentPhaseId, StringComparison.Ordinal));
            return phase?.AudioCues?.Any(cue => cue.IsPrivateCue
                && !IsPrivateAudioDispatched(session.SessionId, phase.PhaseId, cue)) == true;
        }
    }

    /// <summary>本环节指定角色是否还有未分发的专属音频。</summary>
    public bool HasUndispatchedPrivateAudioForRole(string roleId)
    {
        if (string.IsNullOrWhiteSpace(roleId)) return false;
        var package = _session.Package;
        var session = _session.Session;
        if (package is null || session is null) return false;
        var phase = package.Phases.FirstOrDefault(p => string.Equals(p.PhaseId, session.CurrentPhaseId, StringComparison.Ordinal));
        return phase?.AudioCues?.Any(cue => cue.IsPrivateCue
            && string.Equals(cue.TargetRoleId, roleId, StringComparison.Ordinal)
            && !IsPrivateAudioDispatched(session.SessionId, phase.PhaseId, cue)) == true;
    }

    private bool IsPrivateAudioDispatched(string sessionId, string phaseId, PhaseAudioCue cue)
    {
        var key = $"{sessionId}|{phaseId}|{cue.CueId}|{cue.TargetRoleId}";
        lock (_privateAudioGate) return _dispatchedPrivateAudio.Contains(key);
    }

    private void ClearPrivateDispatchMemory()
    {
        lock (_privateAudioGate)
        {
            _dispatchedPrivateAudio.Clear();
            _dispatchedPrivateClues.Clear();
            _privateClueReceipts.Clear();
            _persistedPrivateAudioPlayed.Clear();
        }
        NotifyPrivateAudioChanged();
        OnPropertyChanged(nameof(PrivateClueReceipts));
    }

    private void RestorePrivateDispatches(ScriptPackage package, IReadOnlyList<PrivateAssetDispatchRecord> records)
    {
        var cards = package.Tablet?.Cards;
        lock (_privateAudioGate)
        {
            foreach (var rec in records)
            {
                if (string.Equals(rec.AssetKind, PrivateAssetDispatchKind.Audio, StringComparison.Ordinal))
                {
                    _dispatchedPrivateAudio.Add($"{rec.SessionId}|{rec.PhaseId}|{rec.AssetId}|{rec.RoleId}");
                    if (rec.PlayedAt is not null)
                    {
                        _persistedPrivateAudioPlayed.Add($"{rec.SessionId}|{rec.AssetId}|{rec.RoleId}");
                    }
                }
                else if (string.Equals(rec.AssetKind, PrivateAssetDispatchKind.Clue, StringComparison.Ordinal))
                {
                    var key = $"{rec.SessionId}|{rec.PhaseId}|{rec.AssetId}|{rec.RoleId}";
                    if (_dispatchedPrivateClues.Add(key))
                    {
                        var label = cards is not null && cards.TryGetValue(rec.AssetId, out var card) && !string.IsNullOrWhiteSpace(card.DisplayName)
                            ? card.DisplayName
                            : rec.AssetId;
                        _privateClueReceipts.Add(new PrivateClueReceipt(rec.RoleId, rec.AssetId, label, rec.PhaseId));
                    }
                }
            }
        }

        NotifyPrivateAudioChanged();
        OnPropertyChanged(nameof(PrivateClueReceipts));
    }

    internal System.Windows.Threading.Dispatcher? UiDispatcherOverride { get; set; }

    private void DispatchPrivateNotificationToUi(Action action)
    {
        if ((UiDispatcherOverride ?? System.Windows.Application.Current?.Dispatcher) is { } dispatcher
            && !dispatcher.CheckAccess())
        {
            _ = dispatcher.BeginInvoke(action);
        }
        else
        {
            action();
        }
    }

    private async Task RecordPrivateAudioDispatchAsync(
        Session session,
        PhaseAudioCue cue,
        long deliverySeq,
        CancellationToken cancellationToken)
    {
        var phaseId = session.CurrentPhaseId ?? string.Empty;
        var key = $"{session.SessionId}|{phaseId}|{cue.CueId}|{cue.TargetRoleId}";
        lock (_privateAudioGate)
        {
            _dispatchedPrivateAudio.Add(key);
        }

        if (_store is IPrivateAssetDispatchStore dispatchStore && !string.IsNullOrWhiteSpace(cue.TargetRoleId))
        {
            await dispatchStore.TryRecordPrivateAssetDispatchAsync(
                new PrivateAssetDispatchRecord(
                    session.SessionId,
                    phaseId,
                    PrivateAssetDispatchKind.Audio,
                    cue.CueId,
                    cue.TargetRoleId,
                    deliverySeq,
                    DateTimeOffset.UtcNow),
                cancellationToken).ConfigureAwait(false);
        }

        DispatchPrivateNotificationToUi(NotifyPrivateAudioChanged);
    }

    private async Task RecordPrivateClueDispatchAsync(
        Session session,
        string cardId,
        string label,
        string roleId,
        long deliverySeq,
        CancellationToken cancellationToken)
    {
        var phaseId = session.CurrentPhaseId ?? string.Empty;
        var key = $"{session.SessionId}|{phaseId}|{cardId}|{roleId}";
        lock (_privateAudioGate)
        {
            if (_dispatchedPrivateClues.Add(key))
            {
                _privateClueReceipts.Add(new PrivateClueReceipt(roleId, cardId, label, phaseId));
            }
        }

        if (_store is IPrivateAssetDispatchStore dispatchStore)
        {
            await dispatchStore.TryRecordPrivateAssetDispatchAsync(
                new PrivateAssetDispatchRecord(
                    session.SessionId,
                    phaseId,
                    PrivateAssetDispatchKind.Clue,
                    cardId,
                    roleId,
                    deliverySeq,
                    DateTimeOffset.UtcNow),
                cancellationToken).ConfigureAwait(false);
        }

        DispatchPrivateNotificationToUi(() => OnPropertyChanged(nameof(PrivateClueReceipts)));
    }

    private void NotifyPrivateAudioChanged()
    {
        OnPropertyChanged(nameof(HasUndispatchedPrivateAudio));
        OnPropertyChanged(nameof(PrivateAudioProgressText));
    }

    private static string AuthoritativeCardLabel(TabletCatalogItem card) =>
        string.IsNullOrWhiteSpace(card.Label) ? card.DisplayName : card.Label;

    private static void AppendUniqueCardBlock(List<ChatMessageBlock> blocks, ClueCardRef cardRef)
    {
        var alreadyExists = blocks
            .OfType<ClueCardChatBlock>()
            .SelectMany(b => b.Cards)
            .Any(c => string.Equals(c.CardId, cardRef.CardId, StringComparison.Ordinal));
        if (!alreadyExists)
        {
            blocks.Add(new ClueCardChatBlock { Cards = [cardRef] });
        }
    }

    private static void RemoveCardFromBlocks(List<ChatMessageBlock> blocks, string cardId)
    {
        for (var i = blocks.Count - 1; i >= 0; i--)
        {
            if (blocks[i] is not ClueCardChatBlock clueBlock)
            {
                continue;
            }

            var kept = clueBlock.Cards
                .Where(c => !string.Equals(c.CardId, cardId, StringComparison.Ordinal))
                .ToArray();
            if (kept.Length == 0)
            {
                blocks.RemoveAt(i);
            }
            else if (kept.Length != clueBlock.Cards.Count)
            {
                blocks[i] = new ClueCardChatBlock { Cards = kept };
            }
        }
    }

    private static IReadOnlyList<ChatMessageBlock>? MergeGuardedWhisperBlocks(
        string cleanText,
        IReadOnlyList<ChatMessageBlock>? sanitized,
        IReadOnlyList<ChatMessageBlock> guardedBlocks)
    {
        if (guardedBlocks.Count == 0)
        {
            return sanitized;
        }

        var merged = sanitized is { Count: > 0 }
            ? new List<ChatMessageBlock>(sanitized)
            : new List<ChatMessageBlock>();
        var existingCardIds = merged
            .OfType<ClueCardChatBlock>()
            .SelectMany(b => b.Cards)
            .Select(c => c.CardId)
            .ToHashSet(StringComparer.Ordinal);
        var existingCueIds = merged
            .OfType<AudioClipChatBlock>()
            .Select(a => a.CueId)
            .ToHashSet(StringComparer.Ordinal);

        foreach (var block in guardedBlocks)
        {
            if (block is ClueCardChatBlock clueBlock)
            {
                var missingCards = clueBlock.Cards
                    .Where(c => existingCardIds.Add(c.CardId))
                    .ToArray();
                if (missingCards.Length > 0)
                {
                    merged.Add(new ClueCardChatBlock { Cards = missingCards });
                }
            }
            else if (block is AudioClipChatBlock audio && existingCueIds.Add(audio.CueId))
            {
                merged.Add(audio);
            }
        }

        if (merged.Count == 0)
        {
            return null;
        }

        if (!string.IsNullOrWhiteSpace(cleanText) && merged[0] is not TextChatBlock)
        {
            merged.Insert(0, new TextChatBlock { Text = cleanText });
        }

        return merged;
    }

    private static PhaseAudioCue? FindPhaseCue(ScriptPackage package, Session session, string cueId)
    {
        var phase = package.Phases.FirstOrDefault(p => string.Equals(p.PhaseId, session.CurrentPhaseId, StringComparison.Ordinal));
        return phase?.AudioCues?.FirstOrDefault(cue => string.Equals(cue.CueId, cueId, StringComparison.Ordinal));
    }

    /// <summary>私聊里显示的音频卡：只带相对路径，平板带自己的设备会话去取。</summary>
    private static AudioClipChatBlock BuildAudioClipBlock(PhaseAudioCue cue) => new()
    {
        CueId = cue.CueId,
        Label = string.IsNullOrWhiteSpace(cue.TriggerNote) ? cue.CueId : cue.TriggerNote,
        Url = $"/tablet/audio/{Uri.EscapeDataString(cue.CueId)}",
        TargetRoleId = cue.TargetRoleId,
    };

    private static string AudioCueBlockText(PhaseAudioCue cue) =>
        $"给你一段只有你能听到的音频：{(string.IsNullOrWhiteSpace(cue.TriggerNote) ? cue.CueId : cue.TriggerNote)}";


    /// <summary>接上平板私聊实时推送；未接上时只落库，私聊历史照旧可拉。</summary>
    public void SetPrivateWhisperPusher(IPrivateWhisperPusher pusher) => _privateWhisperPusher = pusher;

    /// <summary>延迟取推送出口：平板服务晚于主持台启动时也能马上用。</summary>
    public void SetPrivateWhisperPusherSource(Func<IPrivateWhisperPusher?> source) => _privateWhisperPusherSource = source;

    private IPrivateWhisperPusher? PrivateWhisperPusher => _privateWhisperPusherSource?.Invoke() ?? _privateWhisperPusher;

    /// <summary>接上平板收听回执：传 cueId，返回已听完它的角色。</summary>
    public void SetPrivateAudioReceiptSource(Func<string, IReadOnlyList<string>> source) => _privateAudioPlayedRoles = source;

    /// <summary>
    /// 本幕专属音频的收听进度（例：“只给 r2 的录音：已听完 0/1”）。
    ///
    /// 只统计带 TargetRoleId 的私有音频；没有任何专属音频时为空串，界面不显示这一行。
    /// </summary>
    public string PrivateAudioProgressText
    {
        get
        {
            var package = _session.Package;
            var session = _session.Session;
            if (package is null || session is null) return string.Empty;
            var phase = package.Phases.FirstOrDefault(p => string.Equals(p.PhaseId, session.CurrentPhaseId, StringComparison.Ordinal));
            var cues = phase?.AudioCues?.Where(cue => cue.IsPrivateCue).ToArray() ?? [];
            if (cues.Length == 0) return string.Empty;

            return string.Join("；", cues.Select(cue =>
            {
                var baseLabel = string.IsNullOrWhiteSpace(cue.TriggerNote) ? cue.CueId : cue.TriggerNote;
                var label = !string.IsNullOrWhiteSpace(cue.TargetRoleId)
                    && !baseLabel.Contains(cue.TargetRoleId, StringComparison.Ordinal)
                    ? $"{cue.TargetRoleId}（{baseLabel}）"
                    : baseLabel;
                var played = _privateAudioPlayedRoles?.Invoke(cue.CueId) ?? [];
                var liveDone = played.Any(role => string.Equals(role, cue.TargetRoleId, StringComparison.Ordinal));
                bool persistedDone;
                lock (_privateAudioGate)
                {
                    persistedDone = _persistedPrivateAudioPlayed.Contains($"{session.SessionId}|{cue.CueId}|{cue.TargetRoleId}");
                }
                var done = liveDone || persistedDone;
                var delivered = IsPrivateAudioDispatched(session.SessionId, phase?.PhaseId ?? string.Empty, cue);
                return $"{label}：{(delivered ? "已送达" : "待发送")} · 已听完 {(done ? 1 : 0)}/1";
            }));
        }
    }

    public void SetTabletRecordingSource(Func<bool> source, Func<Action, bool> publicationGate)
    {
        _tabletRecordingSource = source;
        _tabletRecordingPublicationGate = publicationGate;
    }

    private bool IsTabletRecording => _tabletRecordingSource?.Invoke() == true;

    private bool RunIfTabletIdle(Action action)
    {
        if (_tabletRecordingPublicationGate is { } gate) return gate(action);
        if (IsTabletRecording) return false;
        action();
        return true;
    }

    internal Task RunProactiveCheckAsync()
    {
        if (IsTabletRecording)
        {
            return Task.CompletedTask;
        }

        return RunProactiveTurnAsync();
    }

    private async Task RunProactiveTurnAsync()
    {
        var proactiveDirector = _proactiveDirector;
        var package = _session.Package;
        var session = _session.Session;
        if (proactiveDirector is null || package is null || session is null
            || !ProactiveSpeechEnabled
            || IsTabletRecording || _session.Busy || IsBusy || IsListening || _dictationBusy || HasPendingCorrection
            || !proactiveDirector.CanForecast(DateTimeOffset.UtcNow))
        {
            return;
        }

        var settings = _settingsProvider();
        if (string.IsNullOrWhiteSpace(settings.ModelId))
        {
            lock (_proactiveGate) _proactiveRetryAfter = DateTimeOffset.UtcNow + ForecastRetryDelay;
            return;
        }

        CancellationTokenSource run;
        lock (_proactiveGate)
        {
            if (IsTabletRecording
                || (_proactiveRetryAfter is { } retryAfter && DateTimeOffset.UtcNow < retryAfter)
                || _proactiveRunCts is not null)
            {
                return;
            }

            run = new CancellationTokenSource();
            _proactiveRunCts = run;
        }

        var revision = session.Revision;
        var released = false;
        const string prompt = "【主动控场预判】结合完整主持资料、当前环节和本局对话，判断是否适合轻轻带节奏。适合时只写一句不超过60字的自然提示；无需插话时只输出「无需提示」。不要推进环节、判断玩家对错或提议修正。";
        MagpieCompletion? completion = null;
        try
        {
            var currentPhase = package.Phases.FirstOrDefault(p => p.PhaseId == session.CurrentPhaseId);
            var progressMap = currentPhase?.Checkpoints is { Count: > 0 }
                ? await ReadCheckpointProgressMapAsync(session.SessionId, session.CurrentPhaseId, run.Token)
                : null;
            var secretSubmissions = await ReadSubmissionRecordsAsync(session);
            if (run.IsCancellationRequested)
            {
                return;
            }

            var messages = HostNarration.BuildAskMessages(WithTabletGroupNames(package), WithAdmins(session), prompt, _conversation, settings.ModelId,
                checkpointProgress: progressMap, secretSubmissions: secretSubmissions);
            completion = await _thoughtReservoir.ForecastAsync(
                token => _director.GenerateProactiveAsync(
                    settings.ModelId,
                    messages,
                    token,
                    settings.ModelProvider,
                    "low"),
                run.Token);
            if (completion is null || run.IsCancellationRequested)
            {
                return;
            }

            if (string.Equals(completion.Content.Trim(), "无需提示", StringComparison.Ordinal))
            {
                return;
            }

            var (candidate, correction) = CorrectionProposal.Extract(completion.Content);
            if (correction is not null)
            {
                return;
            }

            var releaseText = string.Empty;
            ChatMessage? message = null;
            lock (_proactiveGate)
            {
                var currentSession = _session.Session;
                if (!ReferenceEquals(_proactiveRunCts, run) || run.IsCancellationRequested
                    || !ReferenceEquals(package, _session.Package) || currentSession is null
                    || session.SessionId != currentSession.SessionId || currentSession.Revision != revision
                    || IsTabletRecording
                    || _session.Busy || IsBusy || IsListening || _dictationBusy
                    || HasPendingCorrection || !string.IsNullOrWhiteSpace(InputText))
                {
                    return;
                }

                RunIfTabletIdle(() =>
                {
                    var release = proactiveDirector.TryRelease(
                        candidate,
                        DateTimeOffset.UtcNow);
                    if (!release.Allowed || string.IsNullOrWhiteSpace(release.Text)) return;

                    releaseText = release.Text;
                    _conversation.AppendAssistant(releaseText, completion.Usage);
                    message = AppendHost(releaseText, turnModelId: settings.ModelId);
                    released = true;
                });
                if (message is null) return;
            }

            _thoughtReservoir.ClearDraft(completion);
            RefreshContextUsage();
            await SaveConversationAsync(_generation);

            if (settings.AutoRead && _tts is not null)
            {
                var speechId = Guid.NewGuid().ToString("N");
                var item = new SpeechItem
                {
                    SpeechId = speechId,
                    RequestId = "proactive-" + speechId,
                    GenerationId = "proactive-" + speechId,
                    SafeText = releaseText,
                };
                var maySpeak = false;
                lock (_proactiveGate)
                {
                    RunIfTabletIdle(() =>
                    {
                        if (!ReferenceEquals(_proactiveRunCts, run) || run.IsCancellationRequested) return;
                        _proactiveSpeaking = true;
                        maySpeak = true;
                    });
                }
                if (!maySpeak) return;

                message.SetSpeech(ChatSpeechState.Speaking, "正在朗读主动提示…");
                try
                {
                    await _tts.SpeakAsync(item, EffectiveVoice(settings), run.Token);
                    if (!run.IsCancellationRequested)
                    {
                        message.SetSpeech(ChatSpeechState.Spoken, "已朗读");
                    }
                }
                catch (OperationCanceledException) when (run.IsCancellationRequested)
                {
                    message.SetSpeech(ChatSpeechState.Stopped, "已让位给玩家发言");
                }
                catch (DomainRuleException ex)
                {
                    message.SetSpeech(ChatSpeechState.Failed, ex.PublicReason);
                }
                finally
                {
                    lock (_proactiveGate)
                    {
                        if (ReferenceEquals(_proactiveRunCts, run))
                        {
                            _proactiveSpeaking = false;
                        }
                    }
                }
            }
        }
        catch (OperationCanceledException) when (run.IsCancellationRequested)
        {
        }
        catch (Exception ex)
        {
            LocalDm.Core.Diagnostics.RunLog.Write(
                "Host",
                "主动控场预判失败：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(Convert.ToString(ex.Message)));
        }
        finally
        {
            lock (_proactiveGate)
            {
                if (ReferenceEquals(_proactiveRunCts, run))
                {
                    _proactiveRunCts = null;
                    _proactiveSpeaking = false;
                }

                if (!released && !run.IsCancellationRequested)
                {
                    _proactiveRetryAfter = DateTimeOffset.UtcNow + ForecastRetryDelay;
                }
            }

            if (completion is not null)
            {
                _thoughtReservoir.ClearDraft(completion);
            }
            run.Dispose();
        }
    }

    private void CancelProactiveAndYield()
    {
        CancellationTokenSource? run;
        bool stopSpeech;
        lock (_proactiveGate)
        {
            run = _proactiveRunCts;
            _proactiveRunCts = null;
            stopSpeech = _proactiveSpeaking;
            _proactiveSpeaking = false;
            _proactiveRetryAfter = null;
        }

        _thoughtReservoir.Cancel();
        if (run is not null)
        {
            _ = run.CancelAsync();
        }

        if (stopSpeech)
        {
            _tts?.Stop();
        }
    }

    public void CancelProactiveForTabletSpeech() => CancelProactiveAndYield();

    // Trigger only on an explicit, authenticated recording edge, never on a
    // level change or a partial transcript. Echo cannot retrigger this path.
    public void InterruptForRecording()
    {
        CancelProactiveAndYield();
        // Yield without consuming the remaining scripted steps. The stop
        // button intentionally has different, explicit skip semantics.
        if (IsScriptedPerformanceActive) PauseScriptedPerformance();
        else if (!StopReadingOnly()) _tts?.Stop();
    }

    private TimeSpan ForecastRetryDelay
    {
        get
        {
            var delay = _proactiveOptions?.ForecastRetryDelay ?? TimeSpan.Zero;
            return delay > TimeSpan.Zero ? delay : TimeSpan.FromSeconds(15);
        }
    }

    /// <summary>
    /// 平板打断朗读：正在朗读时打断并返回 true；生成阶段不打断并返回 false。
    /// </summary>
    public bool StopSpeakingForTablet()
    {
        if (IsSpeaking)
        {
            StopCommand.Execute(null);
            return true;
        }

        return false;
    }

    /// <summary>
    /// 平板暂停朗读：固定演出和常规朗读都停在当前采样位置。固定演出不走 PauseScriptedPerformance，
    /// 否则朗读状态会归零，平板上的「继续」随之消失。
    /// </summary>
    public bool PauseSpeakingForTablet()
    {
        _tts?.PauseSpeech();
        if (_tts is not { IsSpeechPaused: true })
        {
            return false;
        }

        _speakingMessage?.SetSpeech(ChatSpeechState.Speaking, "已暂停朗读");
        Status = "朗读已暂停。";
        RaiseBusyChanged();
        return true;
    }

    /// <summary>
    /// 平板继续被暂停的朗读。
    /// </summary>
    public bool ResumeSpeakingForTablet()
    {
        if (_tts is { IsSpeechPaused: true })
        {
            _tts.ResumeSpeech();
            _speakingMessage?.SetSpeech(ChatSpeechState.Speaking, "正在朗读…");
            Status = "正在朗读…";
            RaiseBusyChanged();
            return true;
        }

        return false;
    }

    /// <summary>
    /// 按 messageId 重播一条主持公开消息；所有判定在 UI 线程串行边界内完成，不等播完即返回。
    /// </summary>
    public TabletSpeechAck ReplayTabletMessage(string messageId, Func<string?, bool> isCurrent)
    {
        if (!isCurrent(_session.Session?.SessionId))
        {
            return TabletSpeechAck.Rejected(TabletSpeechOutcome.StaleSession);
        }

        if (_session.Session is null)
        {
            return TabletSpeechAck.Rejected(TabletSpeechOutcome.NotReplayable);
        }

        if (IsBusy || IsScriptedPerformanceActive || (_tts?.IsSpeaking ?? false))
        {
            return TabletSpeechAck.Rejected(TabletSpeechOutcome.Busy);
        }

        if (string.IsNullOrWhiteSpace(messageId))
        {
            return TabletSpeechAck.Rejected(TabletSpeechOutcome.NotReplayable);
        }

        var target = Messages.FirstOrDefault(m => string.Equals(m.Id, messageId, StringComparison.Ordinal));
        if (target is null
            || !target.IsHost
            || target.IsLocalOnly
            || !target.CanReplay
            || string.IsNullOrWhiteSpace(target.Text))
        {
            return TabletSpeechAck.Rejected(TabletSpeechOutcome.NotReplayable);
        }

        var completion = ReplayMessageAsync(target, target.ReplayVoiceId);
        return new TabletSpeechAck(TabletSpeechOutcome.Accepted, completion);
    }

    /// <summary>快捷意图：替玩家把这句话打进输入框再发出去，走的还是同一条链路。</summary>
    private Task AskAsync(string text)
    {
        InputText = text;
        return SendAsync();
    }

    private Task OpeningSpeechAsync()
    {
        var phase = CurrentPhase();
        var sequence = phase is null ? [] : PerformanceStepsFor(phase);
        return phase is not null && sequence.Count > 0
            ? PlayPhaseSequenceAsync(phase, sequence, replay: true)
            : NarrateIntentAsync(HostNarrationIntent.OpenSession);
    }

    public CuePlaybackCursor CuePlaybackCursor => _scriptedCueRunner.Cursor;

    public void PauseScriptedPerformance()
    {
        var phase = CurrentPhase();
        var sessionId = _session.Session?.SessionId;
        var cursor = _scriptedCueRunner.Pause(updated => PersistAndNotifyCueCursor(sessionId, updated));
        NotifyCueCursorChanged(cursor);
        if (phase is not null && _isScriptedPerformanceActive)
        {
            _generation++;
            _director.Stop();
            IsSpeaking = false;
            SpeechState = SpeechState.Cancelled;
            SetScriptedPerformanceActive(false);
            _session.SetNarrationBusy(false);
            Status = $"固定演出已暂停（停在第 {cursor.CurrentIndex + 1} 步）。";
        }
    }

    public Task ResumeScriptedPerformanceAsync()
    {
        var phase = CurrentPhase();
        var sequence = phase is null ? [] : PerformanceStepsFor(phase);
        return phase is null || sequence.Count == 0
            ? Task.CompletedTask
            : PlayPhaseSequenceAsync(phase, sequence, replay: false);
    }

    public async Task SkipOneScriptedStepAsync()
    {
        var phase = CurrentPhase();
        var sequence = phase is null ? [] : PerformanceStepsFor(phase);
        if (phase is null || sequence.Count == 0)
        {
            return;
        }

        var sessionId = _session.Session?.SessionId;
        var cursor = _scriptedCueRunner.SkipOne(sequence.Count, updated => PersistAndNotifyCueCursor(sessionId, updated));
        NotifyCueCursorChanged(cursor);
        if (cursor.CurrentIndex < sequence.Count)
        {
            await PlayPhaseSequenceAsync(phase, sequence, replay: false);
        }
        else
        {
            SetScriptedPerformanceActive(false);
            _session.SetNarrationBusy(false);
            Status = "本幕固定演出已结束。";
        }
    }

    private Task ReplayCurrentPhaseScriptAsync()
    {
        var phase = CurrentPhase();
        var sequence = phase is null ? [] : PerformanceStepsFor(phase);
        return phase is null || sequence.Count == 0
            ? Task.CompletedTask
            : PlayPhaseSequenceAsync(phase, sequence, replay: true);
    }

    private Task SkipCurrentPhaseScriptAsync()
    {
        if (!IsScriptedPerformanceActive)
        {
            return Task.CompletedTask;
        }

        var phase = CurrentPhase();
        var sequence = phase is null ? [] : PerformanceStepsFor(phase);
        var sessionId = _session.Session?.SessionId;
        var skipped = _scriptedCueRunner.SkipAll(sequence.Count, updated => PersistAndNotifyCueCursor(sessionId, updated));
        NotifyCueCursorChanged(skipped);
        _generation++;
        CancelScriptedSequence();
        StopPhaseAudio();
        _director.Stop();
        CurrentSpeechSentence = null;
        _speakingMessage?.SetSpeech(ChatSpeechState.Stopped, "已跳过本幕直读");
        SetSpeakingMessage(null);
        IsGenerating = false;
        IsSpeaking = false;
        SpeechState = SpeechState.Cancelled;
        _session.SetNarrationBusy(false);
        Activity.Reset("就绪", PhaseDetail());
        Status = "已跳过本幕固定台词。";
        return Task.CompletedTask;
    }

    private ScriptPhase? HandlePhaseEntry(GameCommandType type)
    {
        if (type == GameCommandType.Pause && _isScriptedPerformanceActive)
        {
            PauseScriptedPerformance();
            return null;
        }

        if (type is not (GameCommandType.Start or GameCommandType.Advance or GameCommandType.RevertPhase))
        {
            return null;
        }

        CancelScriptedSequence();
        _generation++;
        _director.Stop();
        CurrentSpeechSentence = null;
        _speakingMessage?.SetSpeech(ChatSpeechState.Stopped, "已切换环节");
        SetSpeakingMessage(null);
        IsGenerating = false;
        IsSpeaking = false;
        SpeechState = SpeechState.Idle;

        var phase = CurrentPhase();
        if (phase is null)
        {
            return null;
        }

        _scriptedStepMessages.Clear();
        _scriptedCueRunner.Reset(phase.PhaseId);
        NotifyCueCursorChanged(_scriptedCueRunner.Cursor);
        _phaseBgmController?.EnterPhase(phase);
        SetCurrentBgm(_phaseBgmController?.CurrentCue, phase.Title);
        return phase;
    }

    private ScriptPhase? CurrentPhase()
    {
        var package = _session.Package;
        var session = _session.Session;
        return package?.Phases.FirstOrDefault(phase => phase.PhaseId == session?.CurrentPhaseId);
    }

    private static IReadOnlyList<PerformanceStep> PerformanceStepsFor(ScriptPhase phase)
    {
        if (phase.ScriptedSequence is { Count: > 0 } sequence)
        {
            return sequence;
        }

        return string.IsNullOrWhiteSpace(phase.VerbatimSpeech)
            ? []
            : [new SpeakPerformanceStep { Text = phase.VerbatimSpeech }];
    }

    private async Task PlayPhaseSequenceAsync(
        ScriptPhase phase,
        IReadOnlyList<PerformanceStep> sequence,
        bool replay)
    {
        if (sequence.Count == 0 || IsBusy)
        {
            return;
        }

        CancelScriptedSequence();
        var generation = ++_generation;
        var cancellation = new CancellationTokenSource();
        _scriptedSequenceCts = cancellation;
        _session.SetNarrationBusy(true);
        IsGenerating = false;
        IsSpeaking = true;
        SpeechState = SpeechState.Speaking;
        SetScriptedPerformanceActive(true);
        Activity.Begin(ActivityKind.Speaking, "正在按原文顺序演出…", ["固定台词", "音频", "停顿"], $"当前环节：{phase.Title}");
        var sentenceIndex = 0;
        var sessionId = _session.Session?.SessionId;

        string? ResolveVoice(string? voiceRole)
        {
            var settings = _settingsProvider();
            var hostVoice = EffectiveVoice(settings);
            var voiceIds = AvailableVoices.Select(voice => voice.Name).ToArray();
            return PerformanceVoiceResolver.Resolve(voiceRole, hostVoice, voiceIds);
        }

        async Task CommitSpeechStepAsync(int stepIndex, SpeakPerformanceStep speech)
        {
            var voiceId = ResolveVoice(speech.VoiceRole);
            var message = AppendScriptedHost(speech.Text, voiceId);
            _scriptedStepMessages[stepIndex] = message;
            _conversation.AppendAssistant(speech.Text, usage: null);
            RefreshContextUsage();
            await SaveConversationAsync(generation);
        }

        async Task SpeakStepAsync(int stepIndex, SpeakPerformanceStep speech, bool alreadyCommitted, CancellationToken token)
        {
            token.ThrowIfCancellationRequested();
            if (generation != _generation)
            {
                throw new OperationCanceledException(token);
            }

            var voiceId = ResolveVoice(speech.VoiceRole);
            _scriptedStepMessages.TryGetValue(stepIndex, out var message);
            if (message is not null)
            {
                SetSpeakingMessage(message);
                message.SetSpeech(ChatSpeechState.Speaking, alreadyCommitted ? "正在按原文重播…" : "正在按原文朗读…");
            }

            CurrentSpeechSentence = new SentencePlaybackProgress(sentenceIndex++, speech.Text, 0);
            var result = await _director.SpeakVerbatimAsync(speech.Text, voiceId, token);
            if (generation != _generation)
            {
                throw new OperationCanceledException(token);
            }

            if (result.Item is not null && result.State == SpeechState.Idle)
            {
                message?.SetSpeech(ChatSpeechState.Spoken, replay || alreadyCommitted ? "已按原文重播" : "已按原文朗读");
                SetSpeakingMessage(null);
                return;
            }

            if (token.IsCancellationRequested || result.State == SpeechState.Cancelled)
            {
                throw new OperationCanceledException(token);
            }

            var reason = result.PublicReason ?? "固定台词朗读未完成。";
            message?.SetSpeech(ChatSpeechState.Failed, reason);
            throw new DomainRuleException(DomainErrorCode.TTS_UNAVAILABLE, reason);
        }

        try
        {
            var finalCursor = replay
                ? await _scriptedCueRunner.ReplayAllAsync(
                    phase.PhaseId,
                    sequence,
                    CommitSpeechStepAsync,
                    SpeakStepAsync,
                    (_, cueStep, token) => PlayScriptedCueAsync(phase, cueStep.CueId, token),
                    updated => PersistAndNotifyCueCursor(sessionId, updated),
                    cancellation.Token)
                : await _scriptedCueRunner.PlayFromCursorAsync(
                    phase.PhaseId,
                    sequence,
                    CommitSpeechStepAsync,
                    SpeakStepAsync,
                    (_, cueStep, token) => PlayScriptedCueAsync(phase, cueStep.CueId, token),
                    updated => PersistAndNotifyCueCursor(sessionId, updated),
                    cancellation.Token);
            NotifyCueCursorChanged(finalCursor);

            if (generation == _generation)
            {
                switch (finalCursor.PlayheadStatus)
                {
                    case CuePlayheadStatus.Completed:
                        Status = replay ? "本幕演出已按原文重播。" : "本幕固定台词已按原文演出。";
                        SpeechState = SpeechState.Idle;
                        Activity.Complete(replay ? "本幕演出已重播" : "本幕固定台词已演出");
                        break;
                    case CuePlayheadStatus.Paused:
                    case CuePlayheadStatus.Skipped:
                        SpeechState = SpeechState.Cancelled;
                        Status = finalCursor.PlayheadStatus == CuePlayheadStatus.Skipped
                            ? "已跳过本幕固定台词。"
                            : $"固定演出已暂停（停在第 {finalCursor.CurrentIndex + 1}/{sequence.Count} 步）。";
                        Activity.Reset("就绪", PhaseDetail());
                        break;
                    case CuePlayheadStatus.Faulted:
                        SpeechState = SpeechState.Error;
                        Status = "本幕演出未完整完成：" + (finalCursor.LastError ?? "固定台词朗读未完成。");
                        Activity.Fail("本幕演出未完成", finalCursor.LastError ?? Status);
                        break;
                }
            }
        }
        catch (OperationCanceledException)
        {
            if (generation == _generation)
            {
                SpeechState = SpeechState.Cancelled;
                Status = replay ? "已停止本幕重播。" : "已停止本幕直读。";
                Activity.Reset("就绪", PhaseDetail());
            }
        }
        catch (DomainRuleException ex)
        {
            if (generation == _generation)
            {
                SpeechState = SpeechState.Error;
                Status = "本幕演出未完整完成：" + ex.PublicReason;
                Activity.Fail("本幕演出未完成", ex.PublicReason);
            }
        }
        catch (Exception ex)
        {
            if (generation == _generation)
            {
                LocalDm.Core.Diagnostics.RunLog.Write("Host", "固定台词演出异常：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(Convert.ToString(ex)));
                SpeechState = SpeechState.Error;
                Status = "本幕演出未完成，已显示的文字仍保留。";
                Activity.Fail("本幕演出未完成", Status);
            }
        }
        finally
        {
            if (ReferenceEquals(_scriptedSequenceCts, cancellation))
            {
                _scriptedSequenceCts = null;
            }

            cancellation.Dispose();
            if (generation == _generation)
            {
                CurrentSpeechSentence = null;
                SetSpeakingMessage(null);
                _session.SetNarrationBusy(false);
                IsGenerating = false;
                IsSpeaking = false;
                SetScriptedPerformanceActive(false);
                if (Activity.IsActive)
                {
                    Activity.Reset("就绪", PhaseDetail());
                }
            }
        }
    }

    private async Task PlayScriptedCueAsync(ScriptPhase phase, string cueId, CancellationToken cancellationToken)
    {
        var cue = phase.AudioCues?.FirstOrDefault(candidate =>
            string.Equals(candidate.CueId, cueId, StringComparison.Ordinal));
        if (cue is null)
        {
            throw new DomainRuleException(DomainErrorCode.TTS_UNAVAILABLE, $"当前环节未找到音频「{cueId}」。");
        }

        if (string.Equals(cue.Kind, "bgm", StringComparison.OrdinalIgnoreCase))
        {
            if (_phaseBgmController is null)
            {
                throw new DomainRuleException(DomainErrorCode.TTS_UNAVAILABLE, "当前背景音乐通道未就绪。");
            }

            var switched = _phaseBgmController.SwitchTo(cue);
            var selected = string.Equals(_phaseBgmController.CurrentCueId, cue.CueId, StringComparison.Ordinal)
                           && string.Equals(_phaseBgmController.CurrentRelativePath, cue.RelativePath, StringComparison.OrdinalIgnoreCase);
            if (!switched && !selected)
            {
                throw new DomainRuleException(DomainErrorCode.TTS_UNAVAILABLE, "当前背景音乐通道未就绪。");
            }

            SetCurrentBgm(_phaseBgmController.CurrentCue ?? cue, phase.Title);
            return;
        }

        if (_showControlCuePlayer is null)
        {
            throw new DomainRuleException(DomainErrorCode.TTS_UNAVAILABLE, "当前环节音频通道未就绪。");
        }

        await _showControlCuePlayer.PlayCueAsync(cue, cancellationToken);
    }

    private ChatMessage AppendScriptedHost(string text, string? voiceId)
    {
        var message = new ChatMessage(ChatAuthor.Host, text) { IsScriptedSpeech = true, ReplayVoiceId = voiceId };
        message.SetSpeech(ChatSpeechState.Ready, "尚未朗读");
        message.ReplayCommand = new RelayCommand(
            () => ReplayMessageAsync(message, voiceId),
            () => !IsBusy && message.CanReplay,
            allowReentry: true);
        AddMessage(message);
        return message;
    }

    private void CancelScriptedSequence()
    {
        var cancellation = _scriptedSequenceCts;
        _scriptedSequenceCts = null;
        if (cancellation is null)
        {
            return;
        }

        cancellation.Cancel();
        SetScriptedPerformanceActive(false);
    }

    private void PersistAndNotifyCueCursor(string? sessionId, CuePlaybackCursor cursor)
    {
        NotifyCueCursorChanged(cursor);
        PersistCueCursorFireAndForget(sessionId, cursor);
    }

    private void NotifyCueCursorChanged(CuePlaybackCursor cursor)
    {
        _cueCursorSnapshot = cursor;
        DispatchToUi(() =>
        {
            OnPropertyChanged(nameof(CuePlaybackCursor));
            OnPropertyChanged(nameof(CanResumeScript));
            OnPropertyChanged(nameof(CanSkipOneScriptStep));
            OnPropertyChanged(nameof(CanPauseScript));
            ResumePhaseScriptCommand.RaiseCanExecuteChanged();
            SkipOneScriptStepCommand.RaiseCanExecuteChanged();
            PausePhaseScriptCommand.RaiseCanExecuteChanged();
        });
    }

    private void PersistCueCursorFireAndForget(string? sessionId, CuePlaybackCursor cursor)
    {
        if (_store is null || string.IsNullOrWhiteSpace(sessionId) || string.IsNullOrWhiteSpace(cursor.PhaseId))
        {
            return;
        }

        _ = PersistCueCursorSafeAsync(sessionId, cursor);
    }

    private async Task PersistCueCursorSafeAsync(string sessionId, CuePlaybackCursor cursor)
    {
        try
        {
            await _store!.UpsertCuePlaybackCursorAsync(sessionId, cursor, CancellationToken.None);
        }
        catch
        {
            // 游标落盘失败不中断演出的安全停顿与重试；状态已保留在内存中。
        }
    }

    private void SetScriptedPerformanceActive(bool active)
    {
        if (_isScriptedPerformanceActive == active)
        {
            return;
        }

        _isScriptedPerformanceActive = active;
        OnPropertyChanged(nameof(IsScriptedPerformanceActive));
        OnPropertyChanged(nameof(CanReplayPhaseScript));
        OnPropertyChanged(nameof(CanResumeScript));
        OnPropertyChanged(nameof(CanSkipOneScriptStep));
        OnPropertyChanged(nameof(CanPauseScript));
        ReplayPhaseScriptCommand.RaiseCanExecuteChanged();
        SkipPhaseScriptCommand.RaiseCanExecuteChanged();
        ResumePhaseScriptCommand.RaiseCanExecuteChanged();
        SkipOneScriptStepCommand.RaiseCanExecuteChanged();
        PausePhaseScriptCommand.RaiseCanExecuteChanged();
    }

    private void SetCurrentBgm(PhaseAudioCue? cue, string? phaseTitle = null)
    {
        var nextId = cue?.CueId;
        var nextName = cue is null ? null : FormatBgmDisplayName(cue, phaseTitle);
        var idChanged = !string.Equals(_currentBgmId, nextId, StringComparison.Ordinal);
        var nameChanged = !string.Equals(_currentBgmName, nextName, StringComparison.Ordinal);
        if (idChanged)
        {
            _currentBgmId = nextId;
            OnPropertyChanged(nameof(CurrentBgmId));
        }

        if (nameChanged)
        {
            _currentBgmName = nextName;
            OnPropertyChanged(nameof(CurrentBgmName));
        }

        if (idChanged || nameChanged)
        {
            OnPropertyChanged(nameof(CanToggleBgmMute));
        }
    }

    public static string FormatBgmDisplayName(PhaseAudioCue cue, string? phaseTitle = null)
    {
        var relative = (cue.RelativePath ?? string.Empty).Replace('\\', '/').Trim();
        var fileName = Path.GetFileNameWithoutExtension(relative).Trim();
        var stripped = Regex.Replace(fileName, @"^(?:bgm[-_\s]*\d*[-_\s]+|\d{1,3}[-_.\s]+)", string.Empty, RegexOptions.IgnoreCase);
        var candidate = string.IsNullOrWhiteSpace(stripped) ? fileName : stripped;
        candidate = Regex.Replace(candidate, @"[_\s]+", " ").Trim(' ', '-', '·');
        var looksLikeInternalId =
            string.Equals(candidate, "continue", StringComparison.OrdinalIgnoreCase)
            || candidate.StartsWith("bgm-", StringComparison.OrdinalIgnoreCase)
            || (string.Equals(fileName, cue.CueId, StringComparison.OrdinalIgnoreCase)
                && cue.CueId.StartsWith("bgm-", StringComparison.OrdinalIgnoreCase));

        if (!string.IsNullOrWhiteSpace(candidate) && !looksLikeInternalId)
        {
            return candidate;
        }

        if (!string.IsNullOrWhiteSpace(cue.TriggerNote)
            && !string.Equals(cue.TriggerNote.Trim(), cue.CueId, StringComparison.OrdinalIgnoreCase))
        {
            return cue.TriggerNote.Trim();
        }

        if (!string.IsNullOrWhiteSpace(candidate)
            && !string.Equals(candidate, "continue", StringComparison.OrdinalIgnoreCase)
            && !candidate.StartsWith("bgm-", StringComparison.OrdinalIgnoreCase))
        {
            return candidate;
        }

        return string.IsNullOrWhiteSpace(phaseTitle) ? "环境配乐" : $"{phaseTitle} · 配乐";
    }

    /// <summary>公共开场：把“开场”这个意图交给模型，由模型组织措辞。</summary>
    public Task SpeakAsync() => NarrateIntentAsync(HostNarrationIntent.OpenSession);

    /// <summary>
    /// 一次状态提交后的播报。没配置模型就静默跳过，不覆盖「已提交」的状态提示。
    /// </summary>
    private async Task NarrateAfterCommandAsync(GameCommandType type)
    {
        // 揭秘读的是权威真相原文，不允许模型重写、摘要或补充。
        if (type == GameCommandType.Reveal)
        {
            await SpeakTruthBlocksAsync();
            return;
        }

        if (type == GameCommandType.Complete)
        {
            return;
        }

        var settings = _settingsProvider();
        if (string.IsNullOrWhiteSpace(settings.ModelId))
        {
            return;
        }

        var intent = type switch
        {
            GameCommandType.Start => HostNarrationIntent.AnnouncePhase,
            GameCommandType.Advance => HostNarrationIntent.AnnouncePhase,
            GameCommandType.RevertPhase => HostNarrationIntent.AnnouncePhase,
            GameCommandType.Pause => HostNarrationIntent.PauseSession,
            GameCommandType.Resume => HostNarrationIntent.AnnouncePhase,
            _ => HostNarrationIntent.AnnouncePhase,
        };

        try
        {
            await NarrateIntentAsync(intent);
        }
        catch (DomainRuleException ex)
        {
            // 播报失败不改变已提交的进度
            Status = "播报未完成：" + ex.PublicReason;
        }
    }

    /// <summary>按真相文档的原有块顺序朗读。</summary>
    private async Task SpeakTruthBlocksAsync()
    {
        var current = _session.Session;
        if (current is null)
        {
            return;
        }

        var blocks = _session.TruthBlocks.ToArray();
        if (blocks.Length == 0 || IsBusy)
        {
            return;
        }

        var token = ++_generation;
        var voice = EffectiveVoice(_settingsProvider());
        IsSpeaking = true;
        SpeechState = SpeechState.Speaking;
        _session.SetNarrationBusy(true);
        Activity.Begin(ActivityKind.Speaking, "正在逐段朗读真相原文…", ["按原文朗读"], PhaseDetail());

        try
        {
            for (var index = 0; index < blocks.Length; index++)
            {
                if (token != _generation)
                {
                    return;
                }

                var original = TruthDocument.SpokenText(blocks[index]);
                if (string.IsNullOrWhiteSpace(original))
                {
                    continue;
                }

                _session.SetTruthReadingIndex(index);
                var item = new SpeechItem
                {
                    SpeechId = Guid.NewGuid().ToString("N"),
                    RequestId = $"truth-{token}-{index}",
                    GenerationId = $"truth-{token}",
                    SafeText = original,
                };
                var result = await _director.ReplayItemAsync(item, voice, CancellationToken.None);
                if (token != _generation)
                {
                    return;
                }

                if (result.Item is null || result.State != SpeechState.Idle)
                {
                    Status = result.PublicReason ?? "原文朗读未完成，可在复盘页继续阅读。";
                    Activity.Fail("原文朗读中断", Status);
                    SpeechState = result.State;
                    return;
                }
            }

            if (token == _generation)
            {
                Status = "已按原文朗读完毕；可切回对话继续答疑。";
                SpeechState = SpeechState.Idle;
                Activity.Complete("真相原文已朗读");
            }
        }
        catch (OperationCanceledException) when (token != _generation)
        {
            // 点击停止后，已失效的朗读绝不继续下一块。
        }
        finally
        {
            if (token == _generation)
            {
                _session.SetTruthReadingIndex(-1);
                IsSpeaking = false;
                _session.SetNarrationBusy(false);
                if (Activity.IsActive)
                {
                    Activity.Reset("就绪", PhaseDetail());
                }
            }
        }
    }

    /// <summary>
    /// 按主持意图请求模型措辞，经公开政策核对后朗读。
    /// 按钮给的是「现在要做什么」，措辞由模型生成，程序只核对能否回指公开原文。
    /// </summary>
    public async Task NarrateAsync(HostNarrationIntent intent) => await NarrateIntentAsync(intent);

    private async Task NarrateIntentAsync(HostNarrationIntent intent)
    {
        if (IsBusy)
        {
            // 不静默吞掉：主持人得知道这一段没有播，而且进度与文字都还在。
            Status = "上一段播报还没结束，这一段没有播。";
            AppendLocalHint("上一段播报还没结束，这一段的播报跳过了；文字与进度都已保留。");
            return;
        }

        var (settings, effectiveEffort, usedFallback) = ResolveTurnSettings(null, null);
        if (string.IsNullOrWhiteSpace(settings.ModelId))
        {
            AppendHost("还没有选择主持模型；流程操作仍然可用。", fromModel: false);
            Status = "未选择 model ID。";
            return;
        }

        var package = _session.Package;
        var session = _session.Session;
        if (package is null || session is null)
        {
            AppendHost("还没有装载剧本。请先从剧本库选一本。", fromModel: false);
            Status = "还没有装载剧本。";
            return;
        }

        var token = ++_generation;
        IsGenerating = true;
        _session.SetNarrationBusy(true);
        IReadOnlyList<MagpieMessage>? messages;
        try
        {
            messages = await PrepareTurnAsync(package, session, null, intent, token, settings, effectiveEffort);
        }
        catch
        {
            if (token == _generation)
            {
                IsGenerating = false;
                _session.SetNarrationBusy(false);
            }
            throw;
        }

        if (token != _generation || messages is null)
        {
            if (token == _generation)
            {
                IsGenerating = false;
                _session.SetNarrationBusy(false);
            }
            return;
        }

        var currentSession = _session.Session ?? session;
        var phase = package.Phases.FirstOrDefault(p => p.PhaseId == currentSession.CurrentPhaseId);
        await RunTurnAsync(
            messages,
            "正在请本机模型写主持词…",
            SpeakPipeline,
            $"【主持台操作】{HostNarration.IntentLine(intent, phase?.Title ?? "开场")}",
            token, settings, effectiveEffort, alreadyFallback: usedFallback);
    }

    /// <summary>提问这条流水线的两步：先问模型，再朗读。</summary>
    private static readonly string[] AskPipeline = ["请模型回答", "朗读"];

    /// <summary>口播这条流水线的两步：先请模型写词，再朗读。</summary>
    private static readonly string[] SpeakPipeline = ["请模型写词", "朗读"];

    /// <summary>
    /// 发这一轮之前先按窗口计量上下文：快满了就把较早的对话整理成备忘，再发这一轮。
    /// 返回 null 表示这一轮被取消（操作者按了停止）。
    /// </summary>
    private async Task<IReadOnlyList<MagpieMessage>?> PrepareTurnAsync(
        ScriptPackage package,
        Session session,
        string? userText,
        HostNarrationIntent? intent,
        int token,
        ToolSettings? selectedSettings = null,
        string? reasoningEffort = null,
        IReadOnlyList<ClueCardRef>? attachedCards = null)
    {
        var settings = selectedSettings ?? _settingsProvider();
        var window = settings.ContextWindowTokens;
        var system = HostNarration.BuildSystemPrompt(package);
        var progressMap = await ReadCheckpointProgressMapAsync(session.SessionId, session.CurrentPhaseId, CancellationToken.None);
        var secretSubmissions = await ReadSubmissionRecordsAsync(session);
        if (token != _generation)
        {
            return null;
        }

        string NextUserMessage(
            Session currentSession,
            IReadOnlyDictionary<string, CheckpointProgress>? currentProgress,
            IReadOnlyList<SecretSubmissionRecord> currentSubmissions) => intent is { } asked
            ? HostNarration.BuildIntentUserMessage(WithTabletGroupNames(package), WithAdmins(currentSession), asked, _conversation.Memo,
                settings.ModelId, currentProgress, currentSubmissions)
            : HostNarration.BuildAskUserMessage(WithTabletGroupNames(package), WithAdmins(currentSession), userText!, _conversation.Memo,
                settings.ModelId, attachedCards, currentProgress, currentSubmissions);

        if (ContextBudget.UsageRatio(_conversation, system, NextUserMessage(session, progressMap, secretSubmissions), window) >= ContextBudget.AutoCompactRatio)
        {
            if (!await CompactAsync(package, system, NextUserMessage(session, progressMap, secretSubmissions), window, manual: false, token: token, selectedSettings: settings, reasoningEffort: reasoningEffort))
            {
                return null;
            }

            session = _session.Session ?? session;
            progressMap = await ReadCheckpointProgressMapAsync(session.SessionId, session.CurrentPhaseId, CancellationToken.None);
            secretSubmissions = await ReadSubmissionRecordsAsync(session);
            if (token != _generation)
            {
                return null;
            }
        }

        return intent is { } asked
            ? HostNarration.BuildMessages(WithTabletGroupNames(package), WithAdmins(session), asked, _conversation, settings.ModelId, progressMap, secretSubmissions)
            : HostNarration.BuildAskMessages(WithTabletGroupNames(package), WithAdmins(session), userText!, _conversation, settings.ModelId,
                attachedCards, progressMap, secretSubmissions);
    }

    /// <summary>
    /// 手动整理：保留最近 2 轮原话，其余全部整理成备忘。
    /// </summary>
    private async Task ManualCompactAsync(ToolSettings? selectedSettings = null, string? reasoningEffort = null)
    {
        var package = _session.Package;
        var session = _session.Session;
        if (package is null || session is null)
        {
            Status = "还没有装载剧本。";
            return;
        }

        if (IsBusy)
        {
            Status = "现在正忙着，整理上下文要等这一轮结束。";
            return;
        }

        var settings = selectedSettings ?? _settingsProvider();
        var system = HostNarration.BuildSystemPrompt(package);
        var next = HostNarration.BuildAskUserMessage(WithTabletGroupNames(package), WithAdmins(session), string.Empty, _conversation.Memo);
        var token = ++_generation;
        await CompactAsync(package, system, next, settings.ContextWindowTokens, manual: true, token: token, selectedSettings: settings, reasoningEffort: reasoningEffort);
    }

    /// <summary>
    /// 把较早的对话整理成一份本局备忘。返回 false 表示这一轮被取消。
    ///
    /// 整理失败时不动记忆：这一轮照常发。真的发不出去（占用超过 100%）时，
    /// 才退而求其次丢掉最早的轮次，并把丢了几轮说给主持人听。
    /// </summary>
    private async Task<bool> CompactAsync(
        ScriptPackage package,
        string system,
        string nextUserMessage,
        int contextWindowTokens,
        bool manual,
        int token, ToolSettings? selectedSettings = null, string? reasoningEffort = null)
    {
        var settings = selectedSettings ?? _settingsProvider();
        var keepFromIndex = manual
            ? ContextBudget.ManualKeepFromIndex(_conversation)
            : ContextBudget.KeepFromIndex(_conversation, contextWindowTokens);

        if (keepFromIndex == 0)
        {
            // 前面没有可整理的内容：不发请求，免得模型凭空生成一份备忘。
            // 从没整理过的局是「对话还太短」；整理过的局才是「再之前都整理过了」。
            if (manual)
            {
                Status = _conversation.CompactionCount == 0
                    ? "对话还太短，暂时没有需要整理的内容。"
                    : "最近 2 轮之前的对话都整理过了，这次没有需要整理的内容。";
                return true;
            }

            // 整段对话都在预算内，却已经占满窗口：压缩帮不上忙，只能提示换更大的窗口。
            if (ContextBudget.UsageRatio(_conversation, system, nextUserMessage, contextWindowTokens) >= 1.0)
            {
                AppendLocalHint("主持资料和最近的对话已经占满上下文窗口，压缩帮不上忙。请在设置里调大模型上下文长度，或换一个上下文更长的模型。");
            }

            // 这一轮照常发送，不丢任何轮次。
            return true;
        }

        IsGenerating = true;
        _session.SetNarrationBusy(true);
        Activity.Begin(ActivityKind.Thinking, "正在整理较早的对话…", ["整理记忆"], PhaseDetail());
        var continueTurn = false;
        try
        {
            var (memo, reason, late) = await _director.GenerateOnlyAsync(
                settings.ModelId!,
                HostNarration.BuildCompactionMessages(
                    WithTabletGroupNames(package),
                    _conversation,
                    keepFromIndex,
                    truthUnlocked: _session.Session is { } liveSession && TruthAccess.IsUnlocked(liveSession)),
                CancellationToken.None, modelProvider: settings.ModelProvider, reasoningEffort: reasoningEffort);

            if (token != _generation || late)
            {
                // 操作者按了停止：记忆保持原样。
                return false;
            }

            if (string.IsNullOrWhiteSpace(memo))
            {
                var dropped = DropOldestUntilSendable(system, nextUserMessage, contextWindowTokens);
                if (dropped > 0)
                {
                    AppendLocalHint($"整理失败，已丢弃最早的 {dropped} 轮对话以继续主持。");
                }
                else
                {
                    AppendLocalHint("整理较早的对话失败，这一轮照常发送。");
                }

                continueTurn = !manual;
                return true;
            }

            // 人工验收发现模型会把还没读到的卡面细节写进备忘：备忘里只要有一句照着卡面原文写了
            // 桌上没人念过的一段，就当作这次整理没成功，整份不采用，这一轮照常发送。
            var unsupported = DmMemoCheck.UnsupportedTerms(memo, DmMemoCheck.BuildSupportingText(_conversation, keepFromIndex), package);
            if (unsupported.Count > 0)
            {
                AppendLocalHint($"整理较早的对话失败：整理结果里有 {unsupported.Count} 处对话中没出现过的内容，这份备忘没有采用，这一轮照常发送。");
                continueTurn = !manual;
                return true;
            }

            if (token != _generation)
            {
                return false;
            }

            _conversation.ApplyCompaction(memo, keepFromIndex);
            var kept = _conversation.CountRounds();
            AppendLocalHint($"已整理较早的对话（第 {_conversation.CompactionCount} 次），保留了最近 {kept} 轮原话。");
            OnPropertyChanged(nameof(Memo));
            OnPropertyChanged(nameof(HasMemo));
            OnPropertyChanged(nameof(CompactionCountText));
            RefreshContextUsage();
            await SaveConversationAsync(token);
            continueTurn = !manual && token == _generation;
            return token == _generation;
        }
        finally
        {
            if (token == _generation && (manual || !continueTurn))
            {
                IsGenerating = false;
                _session.SetNarrationBusy(false);
            }
        }
    }

    /// <summary>
    /// 占用已经超过窗口时，丢弃最早的轮次直到能发出去。返回丢了几轮。
    ///
    /// 这是唯一会丢内容的路径，所以只在真的发不出去（占用超过 100%）时才走：
    /// 整理失败但还发得出去时，这一轮照常发，不丢任何内容。
    /// </summary>
    private int DropOldestUntilSendable(string system, string nextUserMessage, int contextWindowTokens)
    {
        double Ratio() => ContextBudget.UsageRatio(_conversation, system, nextUserMessage, contextWindowTokens);
        if (Ratio() < 1.0)
        {
            return 0;
        }

        var dropped = 0;
        while (_conversation.Turns.Count > 0 && Ratio() >= ContextBudget.DropTargetRatio)
        {
            dropped += _conversation.DropOldestRounds(1);
        }

        return dropped;
    }

    private (ToolSettings Settings, string? ReasoningEffort, bool UsedFallback) ResolveTurnSettings(
        ToolSettings? selectedSettings,
        string? reasoningEffort)
    {
        if (selectedSettings is not null)
        {
            if (_quotaFallback is { } activeFb
                && string.Equals(activeFb.FallbackModelId, selectedSettings.ModelId, StringComparison.Ordinal)
                && string.Equals(activeFb.FallbackProvider, selectedSettings.ModelProvider, StringComparison.Ordinal))
            {
                return (selectedSettings, null, true);
            }

            return (selectedSettings, reasoningEffort, false);
        }

        var raw = _settingsProvider();
        if (_quotaFallback is { } fb)
        {
            if (string.Equals(fb.BaseModelId, raw.ModelId, StringComparison.Ordinal)
                && string.Equals(fb.BaseProvider, raw.ModelProvider, StringComparison.Ordinal))
            {
                return (
                    raw with { ModelId = fb.FallbackModelId, ModelProvider = fb.FallbackProvider },
                    null,
                    true);
            }

            // 主持人自己换过默认模型：以后听他的，换回原来那个也不再顶替。
            SetQuotaFallback(null);
        }

        return (raw, reasoningEffort, false);
    }

    private ToolSettings ResolveEffectiveSettings(ToolSettings settings)
    {
        if (_quotaFallback is not { } fb) return settings;
        if (string.Equals(fb.BaseModelId, settings.ModelId, StringComparison.Ordinal)
            && string.Equals(fb.BaseProvider, settings.ModelProvider, StringComparison.Ordinal))
        {
            return settings with { ModelId = fb.FallbackModelId, ModelProvider = fb.FallbackProvider };
        }

        SetQuotaFallback(null);
        return settings;
    }

    private static bool IsQuotaExceededReason(string? reason) =>
        reason is not null && reason.Contains("额度", StringComparison.Ordinal);

    private static bool TryGetQuotaFallback(
        ToolSettings settings,
        out (string ModelId, string Provider, string FromLabel, string ToLabel) fallback)
    {
        if (ModelCatalog.TryResolveSelection(settings.ModelId, settings.ModelProvider, out var current))
        {
            fallback = current == ModelProvider.CodexNative
                ? (ModelCatalog.ClaudeModels[0], nameof(ModelProvider.ClaudeNative), "Codex", "Claude")
                : (ModelCatalog.CodexModels[0], nameof(ModelProvider.CodexNative), "Claude", "Codex");
            return true;
        }

        fallback = default;
        return false;
    }

    /// <summary>
    /// 一轮完整的「生成 → 朗读」。生成与朗读各自就地报状态；
    /// 任一步被停止或失败，都只在这条消息上留痕，不影响已经提交的游戏状态。
    /// </summary>
    private async Task RunTurnAsync(
        IReadOnlyList<MagpieMessage> messages,
        string thinkingTitle,
        string[] pipeline,
        string memoryUserText,
        int token, ToolSettings? selectedSettings = null, string? reasoningEffort = null,
        Func<Task>? onReplyPersisted = null, long asrEnd = 0, bool? alreadyFallback = null)
    {
        ToolSettings activeSettings;
        string? activeEffort;
        bool triedFallback;
        if (alreadyFallback is { } resolvedFallback && selectedSettings is not null)
        {
            activeSettings = selectedSettings;
            activeEffort = reasoningEffort;
            triedFallback = resolvedFallback;
        }
        else
        {
            (activeSettings, activeEffort, triedFallback) = ResolveTurnSettings(selectedSettings, reasoningEffort);
        }
        string? pendingSwitchNotice = null;
        (string BaseModelId, string? BaseProvider, string FallbackModelId, string FallbackProvider)? pendingQuotaFallback = null;
        (string FromLabel, string ToLabel)? fallbackLabels = null;
        var hasVisibleOutput = false;
        if (activeSettings.Experience is { } pack && messages.Count > 0 && messages[0].Role == "system")
        {
            var first = messages[0] with { Content = messages[0].Content + "\n" + pack.Personas.Guidance() };
            messages = [first, .. messages.Skip(1)];
        }

        IsGenerating = true;
        CurrentSpeechSentence = null;
        Activity.Begin(ActivityKind.Thinking, thinkingTitle, pipeline, PhaseDetail());
        _session.SetNarrationBusy(true);
        ChatMessage? streamingMessage = null;
        long lastStreamPushTick = 0;
        var uiDispatcher = System.Windows.Application.Current?.Dispatcher;
        try
        {
            var voiceId = EffectiveVoice(activeSettings);
            void AnnounceSwitchIfPending()
            {
                if (pendingSwitchNotice is not { } notice)
                {
                    return;
                }

                pendingSwitchNotice = null;
                AppendEvent(notice);
            }

            void OnAccumulated(string rawSoFar)
            {
                if (token != _generation)
                {
                    return;
                }

                var preview = StreamingSentenceSplitter.StripControlTags(HostReplyProtocol.ExtractPreview(rawSoFar));
                if (string.IsNullOrWhiteSpace(preview))
                {
                    return;
                }

                Volatile.Write(ref hasVisibleOutput, true);

                void Apply()
                {
                    if (token != _generation)
                    {
                        return;
                    }

                    AnnounceSwitchIfPending();

                    if (streamingMessage is null)
                    {
                        streamingMessage = new ChatMessage(ChatAuthor.Host, preview) { IsModelReply = true };
                        streamingMessage.SetSpeech(
                            activeSettings.AutoRead ? ChatSpeechState.Speaking : ChatSpeechState.Ready,
                            activeSettings.AutoRead ? "正在生成并朗读…" : "正在生成…");
                        RecordMessagePhaseTitle(streamingMessage);
                        Messages.Add(streamingMessage);
                        OnPropertyChanged(nameof(HasConversation));
                        OnPropertyChanged(nameof(ShowSuggestions));
                        SetSpeakingMessage(activeSettings.AutoRead ? streamingMessage : null);
                        if (activeSettings.AutoRead)
                        {
                            IsSpeaking = true;
                            SpeechState = SpeechState.Speaking;
                        }
                        lastStreamPushTick = Environment.TickCount64;
                        EmitPublicStream(streamingMessage.Id, preview, done: false);
                    }
                    else
                    {
                        streamingMessage.UpdateStreamingText(preview);
                        var nowTick = Environment.TickCount64;
                        if (nowTick - lastStreamPushTick >= 120)
                        {
                            lastStreamPushTick = nowTick;
                            EmitPublicStream(streamingMessage.Id, preview, done: false);
                        }
                    }
                }

                if (uiDispatcher is null || uiDispatcher.CheckAccess())
                {
                    Apply();
                }
                else
                {
                    uiDispatcher.InvokeAsync(Apply);
                }
            }

            void OnSentencePlaybackStarted(SentencePlaybackProgress progress)
            {
                if (token != _generation)
                {
                    return;
                }
                Volatile.Write(ref hasVisibleOutput, true);
                DispatchToUi(() =>
                {
                    if (token == _generation)
                    {
                        CurrentSpeechSentence = progress;
                    }
                });
            }
            ChatMessage? committed = null;
            async Task CommitReplyAsync(string fullText)
            {
                if (token != _generation) return;
                var extraction = HostReplyProtocol.Extract(fullText);
                if (extraction.ProgressUpdates.Count > 0
                    && _session.Package is { } activePackage
                    && _session.Session is { } activeSession)
                {
                    await PersistCheckpointProgressUpdatesAsync(activePackage, activeSession, extraction.ProgressUpdates);
                    if (token != _generation)
                    {
                        return;
                    }
                }

                var shown = StreamingSentenceSplitter.StripControlTags(extraction.Text, final: true);
                var proposal = extraction.Proposal;
                var hadProposalLine = extraction.HadProposalLine;
                if (string.IsNullOrWhiteSpace(shown) && proposal is null && extraction.Blocks.Count == 0 && extraction.HadProtocolLine)
                {
                    OfferProposal(null, hadProposalLine);
                    if (streamingMessage is not null)
                    {
                        EmitPublicStream(streamingMessage.Id, string.Empty, done: true);
                        Messages.Remove(streamingMessage);
                    }
                    return;
                }

                var reply = string.IsNullOrWhiteSpace(shown)
                    ? (proposal is not null ? "好的，请在电脑上确认。" : "请查看以下线索。")
                    : shown;
                var tabletContent = EffectiveTabletContent(_session.Package);
                var proposalAccepted = false;
                if (proposal is { Kind: HostProposalKind.SendPrivateCue or HostProposalKind.SendPrivateClue }
                    && _session.Package is { } propPackage
                    && _session.Session is { } propSession)
                {
                    var decision = PrivateDispatchGuard.Evaluate(
                        propPackage,
                        propSession,
                        HostAutonomyMode,
                        proposal,
                        whisperRoleId: null,
                        tabletContent?.Cards,
                        tabletContent is null ? null : tabletContent.GetCardRecipientRoleId,
                        HasCardGrant);
                    if (decision.Allowed)
                    {
                        if (proposal.Kind == HostProposalKind.SendPrivateCue && proposal.CueId is { } autoCueId)
                        {
                            _ = SendPrivateAudioCueSafeAsync(autoCueId);
                        }
                        else if (proposal.Kind == HostProposalKind.SendPrivateClue
                            && proposal.CardId is { } autoCardId
                            && proposal.RoleId is { } autoRoleId)
                        {
                            _ = SendPrivateClueSafeAsync(autoRoleId, autoCardId);
                        }

                        OfferProposal(null, hadProposalLine);
                    }
                    else
                    {
                        OfferProposal(null, hadProposalLine);
                    }
                }
                else
                {
                    proposalAccepted = OfferProposal(proposal, hadProposalLine);
                }

                var rawRichBlocks = new List<ChatMessageBlock>(extraction.Blocks);
                if (proposal is not null && proposalAccepted)
                {
                    rawRichBlocks.Add(ProposalCard(proposal));
                }

                var blocks = tabletContent is null
                    ? null
                    : ChatBlockSanitizer.BuildMessageBlocks(
                        reply,
                        rawRichBlocks,
                        new ChatBlockSanitizationContext
                        {
                            Content = tabletContent,
                            Package = _session.Package,
                            Session = _session.Session,
                            IsPrivate = false,
                            HasCardGrant = HasCardGrant,
                        });

                AnnounceSwitchIfPending();

                ChatMessage message;
                if (streamingMessage is not null)
                {
                    streamingMessage.UpdateStreamingText(reply);
                    streamingMessage.Blocks = blocks;
                    streamingMessage.ReplayCommand = new RelayCommand(
                        () => ReplayMessageAsync(streamingMessage),
                        () => !IsBusy && streamingMessage.CanReplay,
                        allowReentry: true);
                    RefreshTabletHostActionsSnapshot();
                    PublishPublicMessage(streamingMessage, activeSettings.ModelId);
                    MessageAppended?.Invoke(this, streamingMessage);
                    message = streamingMessage;
                }
                else
                {
                    message = AppendHost(reply, blocks: blocks, turnModelId: activeSettings.ModelId);
                }

                committed = message;
                _conversation.AppendUser(memoryUserText);
                _conversation.AppendAssistant(reply, _director.LastUsage);
                RefreshContextUsage();
                await SaveConversationAsync(token);

                if (token != _generation)
                {
                    return;
                }

                if (onReplyPersisted is not null)
                {
                    await onReplyPersisted();
                    if (token != _generation)
                    {
                        return;
                    }
                }

                // 只有完整回合已经保存，才可打断剩余播音。
                if (IsSpeaking) IsGenerating = false;
            }

            HostDirector.HostStreamResult streamResult;
            while (true)
            {
                streamResult = await _director.StreamGenerateAndSpeakAsync(
                    activeSettings.ModelId!,
                    messages,
                    activeSettings.AutoRead,
                    voiceId,
                    OnAccumulated,
                    CancellationToken.None, modelProvider: activeSettings.ModelProvider, reasoningEffort: activeEffort,
                    onSentencePlaybackStarted: OnSentencePlaybackStarted,
                    onTextCompleted: CommitReplyAsync, asrEnd: asrEnd);

                if (token != _generation || streamResult.Late || streamResult.FullText is not null)
                {
                    break;
                }

                if (!triedFallback
                    && !Volatile.Read(ref hasVisibleOutput)
                    && IsQuotaExceededReason(streamResult.PublicReason)
                    && TryGetQuotaFallback(activeSettings, out var fallback))
                {
                    triedFallback = true;
                    pendingQuotaFallback = (activeSettings.ModelId!, activeSettings.ModelProvider, fallback.ModelId, fallback.Provider);
                    fallbackLabels = (fallback.FromLabel, fallback.ToLabel);
                    pendingSwitchNotice = $"{fallback.FromLabel} 额度已用完，已自动切换为 {fallback.ToLabel} 继续主持。";
                    activeSettings = activeSettings with { ModelId = fallback.ModelId, ModelProvider = fallback.Provider };
                    activeEffort = null;
                    continue;
                }

                break;
            }

            // 已经被停止：晚到的回复不上屏，也不朗读，移除未提交的流式气泡。
            if (token != _generation || streamResult.Late)
            {
                if (committed is null && streamingMessage is not null)
                {
                    EmitPublicStream(streamingMessage.Id, string.Empty, done: true);
                    Messages.Remove(streamingMessage);
                }
                return;
            }

            if (streamResult.FullText is null)
            {
                if (committed is null && streamingMessage is not null)
                {
                    EmitPublicStream(streamingMessage.Id, string.Empty, done: true);
                    Messages.Remove(streamingMessage);
                }
                // 顶替的那家也用完了：下一句从原来选的那个重新试，它的额度可能已经恢复。
                if (IsQuotaExceededReason(streamResult.PublicReason)) SetQuotaFallback(null);
                var reason = fallbackLabels is { } pair && IsQuotaExceededReason(streamResult.PublicReason)
                    ? $"{pair.FromLabel} 与 {pair.ToLabel} 额度均已用完，已暂停回复，请等待额度恢复后再试。"
                    : streamResult.PublicReason;
                LocalDm.Core.Diagnostics.RunLog.Write("Host", "模型没有给出可用内容：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(reason ?? "（没有原因）"));
                SpeechState = SpeechState.Error;
                AppendHostError(reason ?? "模型这次没有给出可用内容，请检查本机模型服务。");
                Activity.Fail("模型没有给出可用内容", reason ?? "请检查本机模型服务。");
                return;
            }

            if (pendingQuotaFallback is { } committedFallback)
            {
                SetQuotaFallback(committedFallback);
            }

            if (committed is null) return;
            if (!activeSettings.AutoRead)
            {
                committed.SetSpeech(ChatSpeechState.Ready, "自动朗读已关闭，可点重播。");
                SpeechState = SpeechState.Idle;
                Activity.Complete("文字已生成");
                return;
            }

            IsGenerating = false;
            if (streamResult.Spoken)
            {
                committed.SetSpeech(ChatSpeechState.Spoken, "已朗读");
                SpeechState = SpeechState.Idle;
                Activity.Complete("已朗读");
            }
            else
            {
                committed.SetSpeech(ChatSpeechState.Failed, streamResult.SpeechFailureReason ?? "朗读失败，文字已保留。");
                SpeechState = SpeechState.Error;
                Activity.Fail("朗读没有完成", streamResult.SpeechFailureReason ?? "文字已保留，可稍后重播。");
            }
        }
        catch (DomainRuleException ex)
        {
            if (token != _generation)
            {
                return;
            }

            AppendHostError(ex.PublicReason);
            Activity.Fail("这一步没有完成", ex.PublicReason);
        }
        finally
        {
            if (token == _generation)
            {
                IsGenerating = false;
                IsSpeaking = false;
                SetSpeakingMessage(null);
                CurrentSpeechSentence = null;
                _session.SetNarrationBusy(false);
                if (Activity.IsActive)
                {
                    Activity.Reset("就绪", PhaseDetail());
                }
            }
        }
    }

    private bool OfferProposal(HostProposal? proposal, bool hadProtocolLine)
    {
        if (proposal is null)
        {
            if (hadProtocolLine)
            {
                SetPendingProposal(null);
            }

            return false;
        }

        // The reply itself holds the busy gate. Record a valid suggestion now;
        // confirmation still requires an idle session. Unmet checkpoints are named in the
        // proposal text, and the human confirming it skips them.
        if (!CanOfferProposal(proposal))
        {
            SetPendingProposal(null);
            return false;
        }

        _pendingRevision = _session.Revision;
        SetPendingProposal(proposal);
        return true;
    }

    private bool CanConfirmProposal() =>
        _pendingProposal is { } proposal && !_session.Busy
        && (proposal.Kind != HostProposalKind.AdvancePhase || _session.IsAdvanceVisible);

    private bool CanOfferProposal(HostProposal proposal) => proposal.Kind switch
    {
        HostProposalKind.RevertPhase => _session.SessionStateText == "Playing" && _session.PreviousPhaseTitle is not null,
        HostProposalKind.AdvancePhase => _session.IsAdvanceVisible,
        HostProposalKind.StartCountdown => proposal.Minutes is >= 1 and <= 120,
        HostProposalKind.PlaySpoilerCue => _session.Session is not null
            && !string.IsNullOrWhiteSpace(proposal.CueId),
        HostProposalKind.SendPrivateCue => _session.Session is not null
            && !string.IsNullOrWhiteSpace(proposal.CueId)
            && !string.IsNullOrWhiteSpace(proposal.RoleId)
            && _session.Package?.Phases.FirstOrDefault(p => p.PhaseId == _session.Session?.CurrentPhaseId)
                ?.AudioCues?.Any(cue => string.Equals(cue.CueId, proposal.CueId, StringComparison.Ordinal)
                    && cue.IsPrivateCue
                    && string.Equals(cue.TargetRoleId, proposal.RoleId, StringComparison.Ordinal)) == true,
        HostProposalKind.SendPrivateClue => _session.Session is not null
            && !string.IsNullOrWhiteSpace(proposal.CardId)
            && !string.IsNullOrWhiteSpace(proposal.RoleId)
            && _session.Package?.Roles.Any(role => string.Equals(role.RoleId, proposal.RoleId, StringComparison.Ordinal)) == true,
        _ => false,
    };

    private async Task ConfirmCorrectionAsync()
    {
        if (_pendingProposal is null || !CanConfirmProposal())
        {
            return;
        }

        if (_session.Revision != _pendingRevision)
        {
            SetPendingProposal(null);
            AppendLocalHint("DM 提议的改正现在不能做，请直接在左侧操作。");
            return;
        }

        var proposal = _pendingProposal;
        SetPendingProposal(null);
        if (!CanOfferProposal(proposal))
        {
            return;
        }

        switch (proposal.Kind)
        {
            case HostProposalKind.RevertPhase:
                await _session.RevertPhaseAsync();
                break;
            case HostProposalKind.AdvancePhase:
                await (_session.CheckpointGateBlocked ? _session.AdvanceWithOverrideAsync() : _session.AdvanceAsync());
                break;
            case HostProposalKind.StartCountdown when proposal.Minutes is { } minutes:
                StartCountdown(minutes);
                Status = "本机倒计时已启动；主持流程可继续。";
                break;
            case HostProposalKind.PlaySpoilerCue when proposal.CueId is { } cueId:
                PlaySpoilerCue(cueId);
                break;
            case HostProposalKind.SendPrivateCue when proposal.CueId is { } privateCueId:
                _ = SendPrivateAudioCueSafeAsync(privateCueId);
                break;
            case HostProposalKind.SendPrivateClue when proposal.CardId is { } cardId && proposal.RoleId is { } clueRoleId:
                _ = SendPrivateClueSafeAsync(clueRoleId, cardId);
                break;
        }
    }

    private void PlaySpoilerCue(string cueId)
    {
        var currentPhase = _session.Package?.Phases.FirstOrDefault(p => p.PhaseId == _session.Session?.CurrentPhaseId);
        var cue = currentPhase?.AudioCues?.FirstOrDefault(c => string.Equals(c.CueId, cueId, StringComparison.Ordinal));
        if (cue is null || string.IsNullOrWhiteSpace(cue.RelativePath))
        {
            Status = $"当前环节未找到音频「{cueId}」。";
            AppendLocalHint($"当前环节未找到可播放的音频「{cueId}」。");
            return;
        }

        // 带 TargetRoleId 的是某个角色的专属音频：只能私聊定向推送，
        // 绝不经过 ShowControlBus（那是电脑音箱的公放通道）。
        if (cue.IsPrivateCue)
        {
            Status = $"本幕专属音频「{cue.CueId}」只发给该角色平板，不进电脑公放。";
            _ = SendPrivateAudioCueSafeAsync(cue.CueId);
            return;
        }

        if (_showControlCuePlayer is not null)
        {
            StartPhaseAudioPlayback(cue);
            return;
        }

        if (_showControlBus is null)
        {
            Status = $"当前音频通道未就绪，未能播放「{cueId}」。";
            AppendLocalHint($"当前音频通道未就绪，未能播放「{cueId}」。");
            return;
        }

        var kind = string.Equals(cue.Kind, "bgm", StringComparison.OrdinalIgnoreCase)
            ? ShowControlCueKind.Bgm
            : ShowControlCueKind.Sfx;
        if (_showControlBus.TryPublish(new ShowControlCue(kind, cue.RelativePath)))
        {
            Status = $"已触发播放音频「{cueId}」。";
        }
        else
        {
            Status = $"当前音频队列已关闭，未能播放「{cueId}」。";
            AppendLocalHint(Status);
        }
    }

    /// <summary>私发专属音频的后台执行：失败只回到主持台状态，不影响主持流程。</summary>
    private async Task SendPrivateAudioCueSafeAsync(string cueId)
    {
        try
        {
            var message = await SendPrivateAudioCueAsync(cueId, CancellationToken.None).ConfigureAwait(false);
            DispatchToUi(() => Status = $"音频「{cueId}」已私发到该角色平板（不进电脑公放）。");
            _ = message;
        }
        catch (DomainRuleException ex)
        {
            DispatchToUi(() =>
            {
                Status = ex.PublicReason;
                AppendLocalHint(ex.PublicReason);
            });
        }
    }

    /// <summary>私发线索卡的后台执行。</summary>
    private async Task SendPrivateClueSafeAsync(string roleId, string cardId)
    {
        try
        {
            await SendPrivateClueAsync(roleId, cardId, CancellationToken.None).ConfigureAwait(false);
            DispatchToUi(() => Status = $"线索「{cardId}」已私发给 {roleId}。");
        }
        catch (DomainRuleException ex)
        {
            DispatchToUi(() =>
            {
                Status = ex.PublicReason;
                AppendLocalHint(ex.PublicReason);
            });
        }
    }

    private void SetPendingProposal(HostProposal? proposal)
    {
        _pendingProposal = proposal;
        PendingCorrectionId = proposal is null ? null : Guid.NewGuid().ToString("N");
        OnPropertyChanged(nameof(PendingCorrectionId));
        OnPropertyChanged(nameof(HasPendingCorrection));
        OnPropertyChanged(nameof(PendingCorrectionText));
        ConfirmCorrectionCommand.RaiseCanExecuteChanged();
    }

    public bool StartCountdown(int minutes)
    {
        var session = _session.Session;
        if (session is null || session.State is SessionState.Prepared or SessionState.Completed)
        {
            return false;
        }

        var startPaused = session.State == SessionState.Paused;
        if (!_roundCountdown.Start(minutes, CountdownClock(), startPaused))
        {
            return false;
        }

        _countdownPausedBySession = startPaused;
        _countdownSessionId = session.SessionId;
        _countdownPhaseId = session.CurrentPhaseId;
        _countdownSessionState = session.State;
        EnsureCountdownTickTimer(!startPaused);
        SyncCountdownProperties(notifyExpiredStatus: false);
        return true;
    }

    public bool PauseCountdown()
    {
        var now = CountdownClock();
        if (!_roundCountdown.Pause(now))
        {
            if (_roundCountdown.GetSnapshot(now)?.Status == RoundCountdownStatus.Expired)
            {
                StopCountdownTickTimer();
                SyncCountdownProperties(notifyExpiredStatus: true);
            }

            return false;
        }

        _countdownPausedBySession = false;
        StopCountdownTickTimer();
        SyncCountdownProperties(notifyExpiredStatus: false);
        return true;
    }

    public bool ResumeCountdown()
    {
        if (_session.Session?.State == SessionState.Paused)
        {
            return false;
        }

        if (!_roundCountdown.Resume(CountdownClock()))
        {
            return false;
        }

        _countdownPausedBySession = false;
        EnsureCountdownTickTimer(running: true);
        SyncCountdownProperties(notifyExpiredStatus: false);
        return true;
    }

    public bool ExtendCountdown(int minutes)
    {
        var sessionPaused = _session.Session?.State == SessionState.Paused;
        var now = CountdownClock();
        var wasExpired = _roundCountdown.GetSnapshot(now)?.Status == RoundCountdownStatus.Expired;
        if (!_roundCountdown.Extend(minutes, now, keepPausedIfSessionPaused: sessionPaused))
        {
            return false;
        }

        if (sessionPaused && wasExpired)
        {
            _countdownPausedBySession = true;
        }

        var snap = _roundCountdown.GetSnapshot(now);
        EnsureCountdownTickTimer(snap is { Status: RoundCountdownStatus.Running });
        SyncCountdownProperties(notifyExpiredStatus: false);
        return true;
    }

    public bool ReduceCountdown(int minutes)
    {
        var now = CountdownClock();
        if (!_roundCountdown.Reduce(minutes, now))
        {
            return false;
        }

        var snap = _roundCountdown.GetSnapshot(now);
        EnsureCountdownTickTimer(snap is { Status: RoundCountdownStatus.Running });
        SyncCountdownProperties(notifyExpiredStatus: false);
        return true;
    }

    public bool CancelCountdown()
    {
        var cancelled = _roundCountdown.Cancel();
        if (!cancelled && _countdownTimer is null && string.IsNullOrEmpty(CountdownStatus))
        {
            return false;
        }

        _countdownPausedBySession = false;
        StopCountdownTickTimer();
        CountdownStatus = string.Empty;
        _lastCountdownTransitionKey = null;
        OnPropertyChanged(nameof(CountdownSnapshot));
        OnPropertyChanged(nameof(IsCountdownActive));
        OnPropertyChanged(nameof(IsCountdownPaused));
        return true;
    }

    internal void TickCountdown() => UpdateCountdown();

    private void StopCountdown()
    {
        _ = CancelCountdown();
    }

    private void EnsureCountdownTickTimer(bool running)
    {
        if (!running)
        {
            StopCountdownTickTimer();
            return;
        }

        if (_countdownTimer is null)
        {
            _countdownTimer = new DispatcherTimer { Interval = TimeSpan.FromSeconds(1) };
            _countdownTimer.Tick += (_, _) => UpdateCountdown();
        }

        if (!_countdownTimer.IsEnabled)
        {
            _countdownTimer.Start();
        }
    }

    private void StopCountdownTickTimer()
    {
        if (_countdownTimer is not null)
        {
            _countdownTimer.Stop();
            _countdownTimer = null;
        }
    }

    private void UpdateCountdown()
    {
        var now = CountdownClock();
        var justExpired = _roundCountdown.CheckExpiration(now);
        SyncCountdownProperties(notifyExpiredStatus: justExpired);
    }

    private void SyncCountdownProperties(bool notifyExpiredStatus)
    {
        var snap = _roundCountdown.GetSnapshot(CountdownClock());
        if (snap is null)
        {
            StopCountdownTickTimer();
            CountdownStatus = string.Empty;
        }
        else if (snap.Status == RoundCountdownStatus.Expired)
        {
            StopCountdownTickTimer();
            CountdownStatus = "倒计时结束。";
            if (notifyExpiredStatus)
            {
                Status = "倒计时结束。";
            }
        }
        else if (snap.Status == RoundCountdownStatus.Paused)
        {
            StopCountdownTickTimer();
            CountdownStatus = $"倒计时 {snap.RemainingSeconds / 60:00}:{snap.RemainingSeconds % 60:00}（已暂停）";
        }
        else
        {
            CountdownStatus = $"倒计时 {snap.RemainingSeconds / 60:00}:{snap.RemainingSeconds % 60:00}";
        }

        var transitionKey = snap?.TransitionKey();
        if (!string.Equals(_lastCountdownTransitionKey, transitionKey, StringComparison.Ordinal))
        {
            _lastCountdownTransitionKey = transitionKey;
            OnPropertyChanged(nameof(CountdownSnapshot));
            OnPropertyChanged(nameof(IsCountdownActive));
            OnPropertyChanged(nameof(IsCountdownPaused));
        }
    }

    private void SyncCountdownWithSessionState(Session? session)
    {
        var nextSessionId = session?.SessionId;
        var nextPhaseId = session?.CurrentPhaseId;
        var nextState = session?.State;

        var sessionChanged = !string.Equals(_countdownSessionId, nextSessionId, StringComparison.Ordinal);
        var phaseChanged = !string.Equals(_countdownPhaseId, nextPhaseId, StringComparison.Ordinal);
        var prevState = _countdownSessionState;

        _countdownSessionId = nextSessionId;
        _countdownPhaseId = nextPhaseId;
        _countdownSessionState = nextState;

        if (session is null || sessionChanged || phaseChanged || nextState is SessionState.Prepared or SessionState.Completed)
        {
            StopCountdown();
            return;
        }

        if (nextState == SessionState.Paused && prevState != SessionState.Paused)
        {
            var now = CountdownClock();
            if (_roundCountdown.Pause(now))
            {
                _countdownPausedBySession = true;
                StopCountdownTickTimer();
                SyncCountdownProperties(notifyExpiredStatus: false);
            }
            else if (_roundCountdown.GetSnapshot(now)?.Status == RoundCountdownStatus.Expired)
            {
                StopCountdownTickTimer();
                SyncCountdownProperties(notifyExpiredStatus: true);
            }
        }
        else if (nextState is SessionState.Playing or SessionState.Revealed && prevState == SessionState.Paused && _countdownPausedBySession)
        {
            _countdownPausedBySession = false;
            if (_roundCountdown.Resume(CountdownClock()))
            {
                EnsureCountdownTickTimer(running: true);
                SyncCountdownProperties(notifyExpiredStatus: false);
            }
        }
    }
    /// <summary>
    /// 停止：取消模型请求与播音，晚到的结果一律丢弃。
    /// 不回滚已经提交的游戏状态，也不删已经生成好的文字。
    /// </summary>
    /// <summary>恢复本局时掐掉还没念完的暂停播报；晚回来的旧回复按 _generation 丢弃。</summary>
    private void InterruptNarrationForResume()
    {
        _generation++;
        CurrentSpeechSentence = null;
        _director.Stop();
        _speakingMessage?.SetSpeech(ChatSpeechState.Stopped, "已恢复本局");
        SetSpeakingMessage(null);
        IsGenerating = false;
        IsSpeaking = false;
        SpeechState = SpeechState.Cancelled;
        _session.SetNarrationBusy(false);
    }

    private Task StopAsync()
    {
        _generation++;
        CancelScriptedSequence();
        CurrentSpeechSentence = null;
        _director.Stop();
        _session.SetTruthReadingIndex(-1);

        _speakingMessage?.SetSpeech(ChatSpeechState.Stopped, "已停止朗读");
        SetSpeakingMessage(null);


        IsGenerating = false;
        IsSpeaking = false;
        _session.SetNarrationBusy(false);
        SpeechState = SpeechState.Cancelled;
        Activity.Reset("就绪", PhaseDetail());
        Status = "已停止本次回应。本局进度没有变化。";
        AppendLocalHint("已停止本次回应。本局进度没有变化。");
        return Task.CompletedTask;
    }

    /// <summary>
    /// 重播某一条主持回复：只用它已经存下来的文字，不再请求模型，也不重复提交状态。
    ///
    /// 重播期间同样占住会话的播报忙碌闸：否则旧音频还在播放时点「进入下一环节」，
    /// 阶段会真的推进，而紧接着那段播报因为宿主忙碌被直接丢弃 —— 主持人听不到新阶段。
    /// </summary>
    private async Task ReplayMessageAsync(ChatMessage message, string? voiceId = null)
    {
        if (IsBusy || !message.CanReplay)
        {
            return;
        }

        var settings = _settingsProvider();
        var item = new SpeechItem
        {
            SpeechId = Guid.NewGuid().ToString("N"),
            RequestId = "replay-" + message.Id,
            GenerationId = "replay-" + message.Id,
            SafeText = message.Text,
        };

        var token = ++_generation;
        CurrentSpeechSentence = null;
        SetSpeakingMessage(message);
        IsSpeaking = true;
        _session.SetNarrationBusy(true);
        message.SetSpeech(ChatSpeechState.Speaking, "正在重播…");
        Activity.Begin(ActivityKind.Speaking, "正在重播…", ["朗读"], PhaseDetail());
        try
        {
            var result = await _director.ReplayItemAsync(item, voiceId ?? EffectiveVoice(settings), CancellationToken.None);
            if (token != _generation)
            {
                return;
            }

            // 只有真的念出来才算成功：失败时 director 不给 Item。
            if (result.Item is not null && result.State == SpeechState.Idle)
            {
                message.SetSpeech(ChatSpeechState.Spoken, "已重播（未请求模型）");
                Activity.Complete("已重播");
            }
            else if (result.State == SpeechState.Cancelled)
            {
                message.SetSpeech(ChatSpeechState.Stopped, "已停止朗读");
                Activity.Reset("就绪", PhaseDetail());
            }
            else
            {
                message.SetSpeech(
                    ChatSpeechState.Failed,
                    "重播失败：" + (result.PublicReason ?? "文字已保留，可稍后再试。"));
                Activity.Fail("重播没有完成", result.PublicReason ?? "文字已保留，可稍后再试。");
            }
        }
        catch (DomainRuleException ex)
        {
            if (token != _generation)
            {
                return;
            }

            message.SetSpeech(ChatSpeechState.Failed, ex.PublicReason);
            Activity.Fail("重播没有完成", ex.PublicReason);
        }
        finally
        {
            if (token == _generation)
            {
                CurrentSpeechSentence = null;
                SetSpeakingMessage(null);
                _session.SetNarrationBusy(false);
                IsSpeaking = false;
                if (Activity.IsActive)
                {
                    Activity.Reset("就绪", PhaseDetail());
                }
            }
        }
    }

    /// <summary>
    /// 装载一局时把这一局的对话记忆读回来。
    ///
    /// 读到的记忆只影响发给模型的内容：不回放到屏幕上，也不朗读（恢复不自动重播）。
    /// </summary>
    private async Task LoadConversationAsync(string sessionId)
    {
        _conversation = new DmConversation();
        if (_store is not null)
        {
            try
            {
                var snapshot = await _store.LoadDmConversationAsync(sessionId, CancellationToken.None);
                _conversation = DmConversation.FromSnapshot(snapshot);
            }
            catch (Exception ex)
            {
                // 记忆读不出来不该让这一局开不了：这一局从空记忆继续。
                LocalDm.Core.Diagnostics.RunLog.Write("Host", "读取对话记忆失败：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(Convert.ToString(ex.Message)));
            }
        }

        OnPropertyChanged(nameof(Memo));
        OnPropertyChanged(nameof(HasMemo));
        OnPropertyChanged(nameof(CompactionCountText));
        _proactiveDirector?.RestoreHumanTurns(
            _conversation.Turns.Count(turn => turn.Role == "user"),
            DateTimeOffset.UtcNow);
        RefreshContextUsage();
        CompactCommand.RaiseCanExecuteChanged();
    }

    /// <summary>
    /// 把本局对话记忆存档。存失败只在状态栏提示，不影响主持。
    /// </summary>
    private async Task SaveConversationAsync(int generation)
    {
        var store = _store;
        var sessionId = _conversationSessionId;
        var conversation = _conversation;
        if (store is null || sessionId is null)
        {
            return;
        }

        await _conversationSaveGate.WaitAsync();
        try
        {
            if (generation != _generation
                || !string.Equals(sessionId, _conversationSessionId, StringComparison.Ordinal)
                || !ReferenceEquals(conversation, _conversation))
            {
                return;
            }

            await store.SaveDmConversationAsync(
                sessionId,
                conversation.ToSnapshot(),
                CancellationToken.None);
        }
        catch (Exception ex)
        {
            LocalDm.Core.Diagnostics.RunLog.Write("Host", "保存对话记忆失败：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(Convert.ToString(ex.Message)));
            if (generation == _generation
                && sessionId == _conversationSessionId
                && ReferenceEquals(conversation, _conversation))
            {
                Status = "对话记忆没有存下来；这一局照常主持。";
            }
        }
        finally
        {
            _conversationSaveGate.Release();
        }
    }

    /// <summary>当前环节的一行说明，放在状态行里帮助主持人定位。</summary>
    private string PhaseDetail()
    {
        var phase = _session.PhaseTitle;
        return string.IsNullOrEmpty(phase) || phase == "（未开始）" ? string.Empty : $"当前环节：{phase}";
    }

    /// <summary>空闲时状态行显示什么：就绪 + 当前环节。阶段变化时同步。</summary>
    private void SyncIdleActivity()
    {
        Activity.SetIdleState("就绪", PhaseDetail());
    }

    // ===== 消息维护 =====

    private ChatMessage AppendHost(string text, bool fromModel = true, IReadOnlyList<ChatMessageBlock>? blocks = null, string? turnModelId = null)
    {
        var message = new ChatMessage(ChatAuthor.Host, text) { IsModelReply = fromModel, Blocks = blocks };
        if (fromModel)
        {
            message.SetSpeech(ChatSpeechState.Ready, "尚未朗读");
            message.ReplayCommand = new RelayCommand(
                () => ReplayMessageAsync(message),
                () => !IsBusy && message.CanReplay,
                allowReentry: true);
        }
        else
        {
            message.SetSpeech(ChatSpeechState.NotApplicable, "本机提示，未调用模型");
        }

        AddMessage(message, turnModelId);
        return message;
    }

    private void AppendPlayer(string text, IReadOnlyList<ChatMessageBlock>? blocks = null) =>
        AddMessage(new ChatMessage(ChatAuthor.Player, text) { Blocks = blocks });

    private void AppendEvent(string text) => AddMessage(new ChatMessage(ChatAuthor.Event, text));

    /// <summary>
    /// 本机提示：出现在电脑的聊天区，但不进公开消息记录。
    /// 上下文满了、整理失败、已停止、装载失败这类话是给操作者看的，
    /// 平板那边只该看到桌上说过的话。
    /// </summary>
    private void AppendLocalHint(string text) =>
        AddMessage(new ChatMessage(ChatAuthor.Event, text) { IsLocalOnly = true });

    /// <summary>模型报错：平板玩家也要看到。上次模型答话之后的同一句报错，电脑上只留最新一条。</summary>
    private void AppendHostError(string text)
    {
        for (var i = Messages.Count - 1; i >= 0 && !Messages[i].IsModelReply; i--)
        {
            if (Messages[i].IsError && string.Equals(Messages[i].Text, text, StringComparison.Ordinal))
            {
                Messages.RemoveAt(i);
                break;
            }
        }

        AddMessage(new ChatMessage(ChatAuthor.Event, text) { IsError = true });
    }

    public string? TryGetMessagePhaseTitle(string messageId)
        => !string.IsNullOrEmpty(messageId) && _messagePhaseTitles.TryGetValue(messageId, out var phaseTitle)
            ? phaseTitle
            : null;

    public string BuildExportLogText(DateTimeOffset? exportedAt = null)
    {
        var sb = new System.Text.StringBuilder();
        var title = string.IsNullOrWhiteSpace(_session.PublicTitle) ? "本局记录" : _session.PublicTitle.Trim();
        var timestamp = (exportedAt ?? DateTimeOffset.Now).ToString("yyyy-MM-dd HH:mm:ss", System.Globalization.CultureInfo.InvariantCulture);
        sb.AppendLine($"{title} — 本局记录（导出时间：{timestamp}）");
        sb.AppendLine();
        foreach (var msg in Messages)
        {
            if (string.IsNullOrWhiteSpace(msg.Text))
            {
                continue;
            }

            var phaseTitle = TryGetMessagePhaseTitle(msg.Id);
            if (!string.IsNullOrWhiteSpace(phaseTitle))
            {
                sb.Append('[').Append(phaseTitle).Append("] ");
            }

            sb.Append(msg.AuthorName).Append('：').AppendLine(msg.Text.Trim());
        }

        return sb.ToString();
    }

    private void RecordMessagePhaseTitle(ChatMessage message)
    {
        var phaseTitle = _session.Projection?.CurrentPhase.Title;
        if (!string.IsNullOrWhiteSpace(phaseTitle))
        {
            _messagePhaseTitles[message.Id] = phaseTitle.Trim();
        }
    }

    private void AddMessage(ChatMessage message, string? turnModelId = null)
    {
        RecordMessagePhaseTitle(message);
        Messages.Add(message);
        OnPropertyChanged(nameof(HasConversation));
        OnPropertyChanged(nameof(ShowSuggestions));
        // 先落成公开消息，再通知外面：网页要看到的是已经存下来的那条。
        PublishPublicMessage(message, turnModelId);
        MessageAppended?.Invoke(this, message);
    }

    private void RestorePublicMessages(IReadOnlyList<PublicMessage> saved)
    {
        foreach (var item in saved)
        {
            var message = CreateRestoredPublicMessage(item);
            Messages.Add(message);
            MessageAppended?.Invoke(this, message);
        }

        OnPropertyChanged(nameof(HasConversation));
        OnPropertyChanged(nameof(ShowSuggestions));
    }

    private ChatMessage CreateRestoredPublicMessage(PublicMessage item) => item.Kind switch
    {
        PublicMessageKind.PlayerSpeech => new ChatMessage(ChatAuthor.Player, item.Text, id: item.MessageId) { Blocks = item.Blocks },
        PublicMessageKind.FlowEvent => new ChatMessage(ChatAuthor.Event, item.Text, id: item.MessageId) { Blocks = item.Blocks },
        _ => CreateRestoredHostMessage(item.Text, item.Blocks, item.MessageId),
    };

    private ChatMessage CreateRestoredHostMessage(string text, IReadOnlyList<ChatMessageBlock>? blocks = null, string? messageId = null)
    {
        var message = new ChatMessage(ChatAuthor.Host, text, id: messageId) { IsModelReply = true, Blocks = blocks };
        message.SetSpeech(ChatSpeechState.Ready, "尚未朗读");
        message.ReplayCommand = new RelayCommand(
            () => ReplayMessageAsync(message),
            () => !IsBusy && message.CanReplay,
            allowReentry: true);
        return message;
    }

    private (ScriptPackage Source, IReadOnlyList<TabletCatalogItem> Catalog, ScriptPackage Named)? _named;
    private readonly object _namedGate = new();

    /// <summary>主持提示词、电脑和环节提示里的线索组名，跟平板线索目录同一份；后台整理换了名字也跟着换。</summary>
    internal ScriptPackage WithTabletGroupNames(ScriptPackage package)
    {
        if (TabletContent is null || TabletContent is SwitchableTabletContent { Snapshot.State: not TabletStoryState.Ready }) return package;
        var catalog = TabletContent.Cards;
        lock (_namedGate)
        {
            if (_named is not { } hit || !ReferenceEquals(hit.Source, package) || !ReferenceEquals(hit.Catalog, catalog))
                _named = hit = (package, catalog, TabletQueries.WithCatalogGroupNames(package, catalog));
            return hit.Named;
        }
    }

    private ITabletContent? EffectiveTabletContent(ScriptPackage? package)
    {
        if (TabletContent is { } configured
            && (configured is not SwitchableTabletContent switchable || switchable.Snapshot.State == TabletStoryState.Ready))
        {
            return configured;
        }

        return package is null ? null : new ManifestMetadataTabletContent(package);
    }

    private static IReadOnlyList<ChatMessageBlock>? BuildPlayerMessageBlocks(
        string text,
        IReadOnlyList<ClueCardRef>? attachedCards,
        PlayerAudioClip? audio = null) =>
        PlayerMessageBlocks.Build(text, attachedCards, audio);

    private static string FormatUserMemoryText(string text, IReadOnlyList<ClueCardRef>? attachedCards)
    {
        if (attachedCards is null || attachedCards.Count == 0)
        {
            return text;
        }

        var summary = string.Join("、", attachedCards.Select(card => $"{card.Label}（id={card.CardId}）"));
        return $"{text}\n【附带线索卡】{summary}";
    }

    private static string FormatPrivateHistoryContent(PrivateMessage message)
    {
        if (message.Blocks is null || message.Blocks.Count == 0)
        {
            return message.Content;
        }

        var cards = message.Blocks
            .OfType<ClueCardChatBlock>()
            .SelectMany(block => block.Cards)
            .ToArray();
        if (cards.Length == 0)
        {
            return message.Content;
        }

        var summary = string.Join("、", cards.Select(card => $"{card.Label}（id={card.CardId}）"));
        return $"{message.Content}\n【附带线索卡】{summary}";
    }

    /// <summary>
    /// 把桌上的一条消息变成公开消息，排进写入队列。
    ///
    /// 只同步「桌上公开说过的话」：玩家发言、主持回复、公开流程事件。
    /// 本机提示（不调用模型的那些引导语）不进公开消息 ——
    /// 那是给操作者看的本机诊断，不是桌上说的话。
    /// </summary>
    private void PublishPublicMessage(ChatMessage message, string? turnModelId = null)
    {
        var publisher = _publicFeed;
        var sessionId = _conversationSessionId;
        if (publisher is null || string.IsNullOrEmpty(sessionId))
        {
            // 还没绑定到任何一局：没有「本局」可写，也就没有公开消息。
            return;
        }

        if (message.IsLocalOnly)
        {
            // 本机提示：给操作者看的，不进公开消息记录。
            return;
        }

        PublicMessageKind kind;
        PublicMessageAuthor author;
        if (message.IsPlayer)
        {
            kind = PublicMessageKind.PlayerSpeech;
            author = PublicMessageAuthor.Player;
        }
        else if (message.IsEvent)
        {
            kind = PublicMessageKind.FlowEvent;
            author = PublicMessageAuthor.System;
        }
        else if (message.IsModelReply || message.IsScriptedSpeech)
        {
            kind = PublicMessageKind.HostReply;
            author = PublicMessageAuthor.Host;
        }
        else
        {
            // 本机提示（不调用模型的那些引导语）：不是桌上说的话，不同步。
            return;
        }

        publisher.Publish(new PublicMessage
        {
            SessionId = sessionId,
            MessageId = message.Id,
            Author = author,
            Text = message.Text,
            CreatedAt = DateTimeOffset.UtcNow,
            Kind = kind,
            HostModelLabel = message.IsModelReply ? ModelCatalog.Canonicalize(turnModelId) : null,
            Blocks = message.Blocks,
        });
    }

    /// <summary>公开消息写入队列：桌上每落一条消息就往这里排一条。</summary>
    private readonly PublicMessagePublisher? _publicFeed;

    /// <summary>同步断了没有：断了就不能对外说「已同步」。</summary>
    public bool HasPublicSyncError => _publicSyncError is not null;

    /// <summary>同步异常的原因，直接展示给主持人。</summary>
    public string PublicSyncErrorText =>
        _publicSyncError is null ? string.Empty : "同步异常：" + _publicSyncError;

    private string? _publicSyncError;

    /// <summary>重试把没写成功的公开消息写回去。</summary>
    public RelayCommand RetryPublicSyncCommand { get; }

    public RelayCommand LoadEarlierMessagesCommand { get; }

    /// <summary>一条公开消息真的落盘之后触发：网页据此通知平板刷新。</summary>
    public event EventHandler<PublicMessage>? PublicMessageCommitted;

    /// <summary>主持回复流式出字期间触发：平板据此实时同步预览文字。</summary>
    public event EventHandler<PublicStreamUpdate>? PublicStreamUpdated;

    public sealed record PublicStreamUpdate(string SessionId, string MessageId, string Text, bool Done);

    private void EmitPublicStream(string messageId, string text, bool done)
    {
        var sessionId = _conversationSessionId;
        if (string.IsNullOrEmpty(sessionId) || string.IsNullOrEmpty(messageId))
        {
            return;
        }
        PublicStreamUpdated?.Invoke(this, new PublicStreamUpdate(sessionId, messageId, text, done));
    }

    private void OnPublicFeedFailed(object? sender, string reason)
    {
        // 同步异常只报在本机状态行与横幅上，不进公共聊天区：
        // 报到聊天区会再触发一次写入，形成自己喊自己。
        _publicSyncError = reason;
        OnPropertyChanged(nameof(HasPublicSyncError));
        OnPropertyChanged(nameof(PublicSyncErrorText));
        RetryPublicSyncCommand.RaiseCanExecuteChanged();
        Status = "同步异常：" + reason;
    }

    private void OnPublicFeedRecovered(object? sender, EventArgs e)
    {
        _publicSyncError = null;
        OnPropertyChanged(nameof(HasPublicSyncError));
        OnPropertyChanged(nameof(PublicSyncErrorText));
        RetryPublicSyncCommand.RaiseCanExecuteChanged();
        Status = "公开消息已经补齐，平板可以继续同步。";
    }

    private void OnPublicFeedCommitted(object? sender, PublicMessage message)
    {
        PublicMessageCommitted?.Invoke(this, message);
    }

    /// <summary>有新消息落地；视图据此把对话滚到底。</summary>
    public event EventHandler<ChatMessage>? MessageAppended;

    /// <summary>当前装载的公开文字，供视图在材料页里显示。</summary>
    public string? RevealedText => _session.RevealedText;

    /// <summary>头部摘要只包含阶段与状态，不含任何私有内容，也不报内部 revision。</summary>
    public string SessionSummary =>
        _session.Projection is null
            ? "当前没有装载一局。"
            : $"{_session.PhaseTitle} · {_session.SessionStateLabel}";

    /// <summary>会话状态变化时把权威状态同步到主持台头部，避免显示装载时的旧值。</summary>
    private void OnSessionPropertyChanged(object? sender, System.ComponentModel.PropertyChangedEventArgs e)
    {
        if (e.PropertyName is nameof(SessionViewModel.Projection)
            or nameof(SessionViewModel.Package)
            or nameof(SessionViewModel.Revision))
        {
            _ = RefreshSubmissionProgressAsync();
        }

        if (e.PropertyName is nameof(SessionViewModel.SessionStateText)
            or nameof(SessionViewModel.Revision)
            or nameof(SessionViewModel.PhaseTitle))
        {
            OnPropertyChanged(nameof(SessionSummary));
            OnPropertyChanged(nameof(PhaseElapsedSeconds));
            OnPropertyChanged(nameof(ShowOpeningSpeech));
            OnPropertyChanged(nameof(ShowSuggestions));
            OnPropertyChanged(nameof(CanRequestHint));
            OnPropertyChanged(nameof(HasCurrentPhaseScript));
            OnPropertyChanged(nameof(CanReplayPhaseScript));
            OnPropertyChanged(nameof(CanResumeScript));
            OnPropertyChanged(nameof(CanSkipOneScriptStep));
            OnPropertyChanged(nameof(CanPauseScript));
            OpeningSpeechCommand.RaiseCanExecuteChanged();
            ReplayPhaseScriptCommand.RaiseCanExecuteChanged();
            ResumePhaseScriptCommand.RaiseCanExecuteChanged();
            SkipOneScriptStepCommand.RaiseCanExecuteChanged();
            PausePhaseScriptCommand.RaiseCanExecuteChanged();
            AskStatusCommand.RaiseCanExecuteChanged();
            AskRulesCommand.RaiseCanExecuteChanged();
            RequestHintCommand.RaiseCanExecuteChanged();
            if (_lastUnaddressedChat is { } pending
                && (pending.SessionId != _session.Session?.SessionId || pending.PhaseId != _session.Session?.CurrentPhaseId))
            {
                ClearPendingHintTopic();
            }
            SyncPhaseClockAnchor(_session.Session, DateTimeOffset.UtcNow);
            SyncPhaseAudioScope(_session.Session?.SessionId, _session.Session?.CurrentPhaseId, _session.Session?.State);
            SyncCountdownWithSessionState(_session.Session);
            _ = RefreshHintTopicsAsync();
            CompactCommand.RaiseCanExecuteChanged();
            OnPropertyChanged(nameof(CanCompact));
            SyncIdleActivity();
        }

        // 只在「还没有揭秘内容 → 有揭秘内容」的那一刻自动切到材料/复盘页。
        // 注意只能在 HasRevealedText 事件里更新 _hadRevealedText：
        // RefreshView 会先发 PhaseTitle 等事件，那时投影已经是新值，
        // 若在每个事件里都同步，跃迁会被提前吃掉，自动切换就再也不会发生。
        if (e.PropertyName == nameof(SessionViewModel.HasRevealedText))
        {
            var hasRevealed = _session.HasRevealedText;
            if (hasRevealed && !_hadRevealedText)
            {
                ShowMaterials = true;
            }

            _hadRevealedText = hasRevealed;
            OnPropertyChanged(nameof(MaterialsTitle));
            OnPropertyChanged(nameof(ShellTitle));
            OnPropertyChanged(nameof(HasMaterialsTab));
            OnPropertyChanged(nameof(RevealedText));
        }
        if (e.PropertyName is nameof(SessionViewModel.Busy) or nameof(SessionViewModel.CanAdvance))
        {
            ConfirmCorrectionCommand.RaiseCanExecuteChanged();
            OnPropertyChanged(nameof(PendingCorrectionText));
        }
        if (e.PropertyName == nameof(SessionViewModel.Revision) && _pendingProposal is not null && _session.Revision != _pendingRevision)
        {
            SetPendingProposal(null); // 手动推进、改票等让状态变了：旧提议不能再作用到新环节
        }
    }

    private void OnSecretSubmissionsChanged(SecretSubmissionsChanged change)
    {
        if (_session.ReadSnapshot().Session?.SessionId == change.SessionId)
        {
            _ = RefreshSubmissionProgressAsync();
        }
    }

    private async Task RefreshSubmissionProgressAsync()
    {
        var snapshot = _session.ReadSnapshot();
        if (_store is not ISecretSubmissionStore store
            || snapshot.Package is not { } package
            || snapshot.Session is not { CurrentPhaseId: { } phaseId } session)
        {
            DispatchToUi(() => _session.SetSubmissionProgress([]));
            return;
        }

        var records = await store.ReadSecretSubmissionsAsync(session.SessionId, phaseId, CancellationToken.None);
        var phase = package.Phases.FirstOrDefault(item => item.PhaseId == phaseId);
        var progress = phase?.Submissions?.Select(prompt =>
            PhaseSubmissionProgress.FromRecords(prompt, records, package.PlayerCount, package.Roles)).ToArray() ?? [];

        DispatchToUi(() =>
        {
            var current = _session.ReadSnapshot();
            if (ReferenceEquals(current.Package, package)
                && current.Session?.SessionId == session.SessionId
                && current.Session.CurrentPhaseId == phaseId
                && current.Session.Revision == session.Revision)
            {
                _session.SetSubmissionProgress(progress);
            }
        });
    }

    private Task<IReadOnlyList<SecretSubmissionRecord>> ReadSubmissionRecordsAsync(Session session) =>
        _store is ISecretSubmissionStore store && session.CurrentPhaseId is { Length: > 0 } phaseId
            ? store.ReadSecretSubmissionsAsync(session.SessionId, phaseId, CancellationToken.None)
            : Task.FromResult<IReadOnlyList<SecretSubmissionRecord>>([]);

    /// <summary>上一次刷新时是否已有揭秘内容；用来识别 false → true 的跃迁。</summary>
    private bool _hadRevealedText;

    /// <summary>主区标题变化（对话 / 公开材料）。</summary>
    public event EventHandler? TitleChanged;

    private void OnShellTitleChanged() => TitleChanged?.Invoke(this, EventArgs.Empty);

    /// <summary>
    /// 报告一个主持人需要知道的问题（装载失败、继续失败等）。
    /// 对外只给固定文案，细节写诊断日志。
    /// </summary>
    public void ReportProblem(string message)
    {
        Status = message;
        AppendLocalHint(message);
    }

    public void CancelDictation()
    {
        _dictationGeneration++;
        _dictationBusy = false;
        _dictationTimer?.Stop();
        _dictationTimer = null;
        _dictation?.Cancel();
        _dictationPartials.Clear();
        _dictationWrittenText = "";
        IsListening = false;
        DictationHint = "";
        InputText = string.Empty;
    }

    private static void DispatchToUi(Action action)
    {
        var dispatcher = System.Windows.Application.Current?.Dispatcher;
        if (dispatcher is not null && !dispatcher.CheckAccess())
        {
            dispatcher.BeginInvoke(action);
            return;
        }
        action();
    }

    private void OnDictationPartial(string segment)
    {
        if (string.IsNullOrWhiteSpace(segment))
        {
            return;
        }

        DispatchToUi(() =>
        {
            if (!IsListening)
            {
                return;
            }

            _dictationPartials.Add(segment.Trim());
            var combined = Infrastructure.Voice.Dictation.DictationService.JoinSegments(_dictationPartials);
            ApplyDictationText(combined);
        });
    }

    private void ApplyDictationText(string speechText)
    {
        if (string.IsNullOrWhiteSpace(speechText))
        {
            return;
        }

        var current = InputText;
        if (!string.IsNullOrEmpty(_dictationWrittenText) && current.EndsWith(_dictationWrittenText, StringComparison.Ordinal))
        {
            current = current[..^_dictationWrittenText.Length].TrimEnd();
        }

        InputText = string.IsNullOrWhiteSpace(current)
            ? speechText
            : current.TrimEnd() + " " + speechText;
        _dictationWrittenText = speechText;
    }

    private async Task ToggleDictationAsync()
    {
        if (_dictation is null || _dictationBusy)
        {
            return;
        }

        if (!IsListening)
        {
            InterruptForRecording();
            _pendingAsr = 0;
            DictationHint = "";
            _dictationPartials.Clear();
            _dictationWrittenText = "";
            _dictationBusy = true;
            var generation = ++_dictationGeneration;
            await Task.Delay(80); // Let the already-submitted output buffer drain before capture.
            if (generation != _dictationGeneration) return;
            var problem = await _dictation.StartAsync(CancellationToken.None);
            if (generation != _dictationGeneration) return;
            _dictationBusy = false;
            if (problem is not null)
            {
                DictationHint = problem;
                return;
            }

            IsListening = true;
            DictationHint = "正在听…";
            var mode = _settingsProvider()?.DictationMode ?? DictationMode.Vad;
            var interval = mode == DictationMode.Vad && DictationLimit == TimeSpan.FromSeconds(60)
                ? TimeSpan.FromMinutes(30)
                : DictationLimit;
            _dictationTimer = new DispatcherTimer { Interval = interval };
            _dictationTimer.Tick += (_, _) => _ = StopDictationAsync();
            _dictationTimer.Start();
        }
        else
        {
            await StopDictationAsync();
        }
    }

    private async Task StopDictationAsync()
    {
        if (!IsListening)
        {
            return;
        }

        _dictationTimer?.Stop();
        _dictationTimer = null;
        IsListening = false;
        _dictationBusy = true;
        DictationHint = "正在识别…";
        var generation = _dictationGeneration;
        var result = await _dictation!.StopAsync(CancellationToken.None);
        if (generation != _dictationGeneration) return;
        _dictationBusy = false;
        if (!string.IsNullOrEmpty(result.Text))
        {
            var asrEnd = System.Diagnostics.Stopwatch.GetTimestamp();
            ApplyDictationText(result.Text);
            _pendingAsr = asrEnd;
            DictationHint = "";
            // 刚说出口的这段原声留在输入栏上方，发送前可以先听一遍。
            RememberDictationClip();
        }
        else if (!string.IsNullOrEmpty(_dictationWrittenText))
        {
            DictationHint = "";
        }
        else
        {
            DictationHint = result.Problem ?? "";
        }
        _dictationPartials.Clear();
        _dictationWrittenText = "";
    }

    // ===== 暗表进度读写（绝不在状态锁或 UI 锁内做 SQLite 写入） =====

    private async Task<IReadOnlyDictionary<string, CheckpointProgress>?> ReadCheckpointProgressMapAsync(
        string sessionId,
        string? phaseId,
        CancellationToken cancellationToken)
    {
        if (_store is null || string.IsNullOrWhiteSpace(sessionId) || string.IsNullOrWhiteSpace(phaseId))
        {
            return null;
        }

        var rows = await _store.ReadCheckpointProgressAsync(sessionId, cancellationToken);
        if (rows.Count == 0)
        {
            return null;
        }

        var map = new Dictionary<string, CheckpointProgress>(StringComparer.Ordinal);
        foreach (var row in rows)
        {
            if (string.Equals(row.PhaseId, phaseId, StringComparison.Ordinal))
            {
                map[row.CheckpointId] = row;
            }
        }

        return map.Count == 0 ? null : map;
    }

    private async Task PersistCheckpointProgressUpdatesAsync(
        ScriptPackage package,
        Session session,
        IReadOnlyList<CheckpointProgressUpdate> updates)
    {
        if (_store is null || updates.Count == 0 || string.IsNullOrWhiteSpace(session.CurrentPhaseId))
        {
            return;
        }

        var phaseId = session.CurrentPhaseId;
        var phase = package.Phases.FirstOrDefault(p => p.PhaseId == phaseId);
        if (phase?.Checkpoints is not { Count: > 0 } checkpoints)
        {
            return;
        }

        var validIds = new HashSet<string>(
            checkpoints.Select(c => c.CheckpointId).Where(id => !string.IsNullOrWhiteSpace(id)),
            StringComparer.Ordinal);
        if (validIds.Count == 0)
        {
            return;
        }

        try
        {
            var existingMap = await ReadCheckpointProgressMapAsync(session.SessionId, phaseId, CancellationToken.None);
            var now = DateTimeOffset.UtcNow;
            foreach (var update in updates)
            {
                if (!validIds.Contains(update.CheckpointId))
                {
                    continue;
                }

                var hintLevel = existingMap is not null && existingMap.TryGetValue(update.CheckpointId, out var existing)
                    ? existing.HintLevelGiven
                    : 0;
                await _store.UpsertCheckpointProgressAsync(
                    session.SessionId,
                    new CheckpointProgress(
                        phaseId,
                        update.CheckpointId,
                        update.Status,
                        hintLevel,
                        now),
                    CancellationToken.None);
            }

            var refreshed = await ReadCheckpointProgressMapAsync(session.SessionId, phaseId, CancellationToken.None);
            DispatchToUi(() =>
            {
                if (_session.Session?.SessionId == session.SessionId
                    && _session.Session?.CurrentPhaseId == phaseId)
                {
                    UpdateHintTopics(phase, refreshed);
                }
            });
        }
        catch (Exception ex)
        {
            LocalDm.Core.Diagnostics.RunLog.Write(
                "Host",
                "暗表进度静默落盘失败：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(ex.GetType().Name));
        }
    }

    private async Task PersistCheckpointHintLevelAsync(string sessionId, CheckpointHintSelection selection)
    {
        if (_store is null)
        {
            return;
        }

        try
        {
            var existingMap = await ReadCheckpointProgressMapAsync(sessionId, selection.PhaseId, CancellationToken.None);
            var existing = existingMap is not null && existingMap.TryGetValue(selection.CheckpointId, out var found)
                ? found
                : null;
            var status = existing?.Status ?? selection.Status;
            var nextLevel = Math.Max((existing?.HintLevelGiven ?? 0) + 1, selection.HintLevel);
            await _store.UpsertCheckpointProgressAsync(
                sessionId,
                new CheckpointProgress(
                    selection.PhaseId,
                    selection.CheckpointId,
                    status,
                    Math.Min(3, nextLevel),
                    DateTimeOffset.UtcNow),
                CancellationToken.None);

            var refreshed = await ReadCheckpointProgressMapAsync(sessionId, selection.PhaseId, CancellationToken.None);
            DispatchToUi(() =>
            {
                var current = _session.Package?.Phases.FirstOrDefault(p => p.PhaseId == selection.PhaseId);
                if (_session.Session?.SessionId == sessionId
                    && _session.Session?.CurrentPhaseId == selection.PhaseId)
                {
                    UpdateHintTopics(current, refreshed);
                }
            });
        }
        catch (Exception ex)
        {
            LocalDm.Core.Diagnostics.RunLog.Write(
                "Host",
                "提示档位持久化失败：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(ex.GetType().Name));
        }
    }

    public bool CanSetCheckpoint(int index, string topic)
    {
        if (_store is null || index < 0 || string.IsNullOrWhiteSpace(topic))
        {
            return false;
        }

        var session = _session.Session;
        var package = _session.Package;
        if (session is null
            || package is null
            || session.State is not (SessionState.Playing or SessionState.Paused or SessionState.Revealed))
        {
            return false;
        }

        var phase = package.Phases.FirstOrDefault(p => p.PhaseId == session.CurrentPhaseId);
        if (phase?.Checkpoints is not { Count: > 0 } checkpoints || index >= checkpoints.Count)
        {
            return false;
        }

        var checkpoint = checkpoints[index];
        var label = string.IsNullOrWhiteSpace(checkpoint.TopicLabel)
            ? $"第 {index + 1} 项"
            : checkpoint.TopicLabel.Trim();
        return string.Equals(label, topic, StringComparison.Ordinal);
    }

    public async Task SetCheckpointSolvedAsync(int index, string topic, bool solved)
    {
        if (!CanSetCheckpoint(index, topic) || _store is null)
        {
            return;
        }

        var session = _session.Session;
        var package = _session.Package;
        var phase = session is not null && package is not null
            ? package.Phases.FirstOrDefault(p => p.PhaseId == session.CurrentPhaseId)
            : null;
        if (session is null || phase?.Checkpoints is not { Count: > 0 } checkpoints || index >= checkpoints.Count)
        {
            return;
        }

        var checkpoint = checkpoints[index];
        try
        {
            var existingMap = await ReadCheckpointProgressMapAsync(session.SessionId, phase.PhaseId, CancellationToken.None);
            var hintLevel = existingMap is not null && existingMap.TryGetValue(checkpoint.CheckpointId, out var existing)
                ? existing.HintLevelGiven
                : 0;
            await _store.UpsertCheckpointProgressAsync(
                session.SessionId,
                new CheckpointProgress(
                    phase.PhaseId,
                    checkpoint.CheckpointId,
                    solved ? CheckpointStatus.Solved : CheckpointStatus.Untouched,
                    hintLevel,
                    DateTimeOffset.UtcNow),
                CancellationToken.None);

            var refreshed = await ReadCheckpointProgressMapAsync(session.SessionId, phase.PhaseId, CancellationToken.None);
            DispatchToUi(() =>
            {
                if (_session.Session?.SessionId == session.SessionId
                    && _session.Session?.CurrentPhaseId == phase.PhaseId)
                {
                    UpdateHintTopics(phase, refreshed);
                }
            });
        }
        catch (Exception ex)
        {
            LocalDm.Core.Diagnostics.RunLog.Write(
                "Host",
                "手动更新暗表进度失败：" + LocalDm.Infrastructure.Diagnostics.RedactedLog.Redact(ex.GetType().Name));
            DispatchToUi(() => Status = "进度没有保存成功。");
        }
    }

    /// <summary>
    /// 释放状态条的计时器。
    /// </summary>
    public void Dispose()
    {
        _generation++;
        CancelScriptedSequence();
        StopPhaseAudio();
        _director.Stop();
        _session.PropertyChanged -= OnSessionPropertyChanged;
        if (_store is ISecretSubmissionStore submissionStore)
        {
            submissionStore.SecretSubmissionsChanged -= OnSecretSubmissionsChanged;
        }
        _proactiveTimer?.Dispose();
        CancelProactiveAndYield();
        _thoughtReservoir.Dispose();
        _dictationTimer?.Stop();
        _dictationTimer = null;
        StopCountdown();
        _showControlSubscription?.Dispose();
        Activity.Dispose();
    }

    /// <summary>未接线的存储：任何提交都显式失败，避免误以为已经写入。</summary>
    private sealed class UnwiredSessionStore : ISessionStore
    {
        public Task InitializeAsync(CancellationToken cancellationToken) => Task.CompletedTask;

        public Task<Session?> LoadSessionAsync(string sessionId, CancellationToken cancellationToken) =>
            Task.FromResult<Session?>(null);

        public Task<OperationReceipt?> FindReceiptAsync(string sessionId, string operationId, CancellationToken cancellationToken) =>
            Task.FromResult<OperationReceipt?>(null);

        public Task CommitAsync(
            Session current,
            Session next,
            GameCommand command,
            GameEvent gameEvent,
            OperationReceipt receipt,
            CancellationToken cancellationToken) =>
            throw new InvalidOperationException("未接线的会话存储不能提交命令。");

        public Task<IReadOnlyList<GameEvent>> ReadEventsAsync(string sessionId, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<GameEvent>>([]);

        public Task<IReadOnlyList<StoredSessionRef>> ListSessionsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<StoredSessionRef>>([]);

        public Task SaveSessionAsync(Session session, CancellationToken cancellationToken) =>
            throw new InvalidOperationException("未接线的会话存储不能保存。");

        public Task<DmConversationSnapshot?> LoadDmConversationAsync(string sessionId, CancellationToken cancellationToken) =>
            Task.FromResult<DmConversationSnapshot?>(null);

        public Task SaveDmConversationAsync(string sessionId, DmConversationSnapshot snapshot, CancellationToken cancellationToken) =>
            throw new InvalidOperationException("未接线的会话存储不能保存对话记忆。");
    }
}

public sealed record PublicHandbookSection(string Title, string Text);

public sealed record PrivateClueReceipt(string RoleId, string CardId, string Label, string PhaseId);

public sealed record PrivateClueOption(string CardId, string Label, string GroupName, string? RecipientRoleId, double? Ratio = null);

public sealed record HostCheckpointItem(int Index, string Label, bool Solved);
