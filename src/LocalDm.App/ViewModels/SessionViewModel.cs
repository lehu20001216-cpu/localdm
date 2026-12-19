using System.Collections.ObjectModel;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Tablet;

namespace LocalDm.App.ViewModels;

/// <summary>
/// 一局的公共视图：左侧进度轨道、当前流程提示、可用动作与材料编号。
///
/// 两条硬规则：
/// 1) 阶段数量、顺序、标题、提示、动作名与材料全部来自剧本包，不按固定序号或中文标题判断；
/// 2) 点击即确认 —— 界面上没有「大家准备好了」「已核对」这类勾选框，
///    真正拦人的只有机器能验证的条件（阶段、材料、版本），由规则核心裁决。
/// </summary>
public sealed class SessionViewModel : ObservableObject
{
    private const string StorageFailedMessage = "存档写入失败，操作未生效。";

    private readonly CommandDispatcher _dispatcher;
    private ScriptPackage? _package;
    private PublicSessionProjection? _projection;
    private string _status = string.Empty;
    private bool _statusIsSuccess;
    private IReadOnlyList<PhaseSubmissionProgress> _submissionProgress = [];
    private bool _busy;
    private bool _narrationBusy;
    private bool _checkpointGateBlocked;
    private EpistemicLedger _epistemicLedger = EpistemicLedger.Empty;
    private VoteSummary? _voteSummary;
    private string? _voteSummaryPhaseId;
    private IReadOnlyList<PhaseVoteRecord> _voteHistory = [];
    private volatile SessionReadSnapshot _readSnapshot = SessionReadSnapshot.Empty;

    /// <summary>由主持台注入当前自主模式；默认 Assisted 以兼容独立调用方。</summary>
    public Func<HostAutonomyMode>? AutonomyModeProvider { get; set; }

    /// <summary>供平板后台/HTTP 线程无锁读取的不可变对局快照，切局与推进时原子替换，绝不与 WPF Dispatcher 互相阻塞。</summary>
    public sealed record SessionReadSnapshot(
        ScriptPackage? Package,
        PublicSessionProjection? Projection,
        Session? Session,
        string PhaseTitle,
        EpistemicLedger EpistemicLedger)
    {
        public static readonly SessionReadSnapshot Empty = new(null, null, null, "（未开始）", EpistemicLedger.Empty);
    }

    public SessionReadSnapshot ReadSnapshot() => _readSnapshot;

    private void PublishReadSnapshot()
    {
        var package = _package;
        var projection = _projection;
        var ledger = _epistemicLedger;
        var session = BuildSession(package, projection, ledger, _voteSummary, _voteSummaryPhaseId, _voteHistory);
        _readSnapshot = new SessionReadSnapshot(
            package,
            projection,
            session,
            projection?.CurrentPhase.Title ?? "（未开始）",
            ledger);
    }

    public SessionViewModel(CommandDispatcher dispatcher)
    {
        _dispatcher = dispatcher;
        StartCommand = new RelayCommand(() => ExecuteAsync(GameCommandType.Start));
        AdvanceCommand = new RelayCommand(() => ExecuteAsync(GameCommandType.Advance));
        RevertCommand = new RelayCommand(RevertPhaseAsync);
        RevealCommand = new RelayCommand(() => ExecuteAsync(GameCommandType.Reveal));
        PauseResumeCommand = new RelayCommand(() => ExecuteAsync(IsPaused ? GameCommandType.Resume : GameCommandType.Pause));
        CompleteCommand = new RelayCommand(() => ExecuteAsync(GameCommandType.Complete));
        RestartCommand = new RelayCommand(() => { SetRestartConfirming(true); return Task.CompletedTask; });
        CancelRestartCommand = new RelayCommand(() => { SetRestartConfirming(false); return Task.CompletedTask; });
        ConfirmRestartCommand = new RelayCommand(() =>
        {
            ConfirmRestart(keepSeats: false);
            return Task.CompletedTask;
        });
    }

    // ===== 重新开始：丢掉这一局的进度与对话，回到「开始这一局」之前 =====

    /// <summary>确认后触发；参数是当前包。清存档、复位平板由外层做。</summary>
    public event EventHandler<ScriptPackage>? RestartRequested;

    /// <summary>带重开选项（是否保留平板座位）的确认事件。</summary>
    public event EventHandler<(ScriptPackage Package, bool KeepSeats)>? RestartWithOptionsRequested;

    public void ConfirmRestart(bool keepSeats = false)
    {
        SetRestartConfirming(false);
        if (_package is null) return;
        if (RestartWithOptionsRequested is { } handler)
        {
            handler.Invoke(this, (_package, keepSeats));
            return;
        }
        RestartRequested?.Invoke(this, _package);
    }

    public RelayCommand RestartCommand { get; }

    public RelayCommand ConfirmRestartCommand { get; }

    public RelayCommand CancelRestartCommand { get; }

    /// <summary>开过局就能重来（含玩完的局）；还没开局时没有可丢的进度。</summary>
    public bool IsRestartVisible => _projection is not null && !IsPrepared && !IsRestartConfirming;

    public bool CanRestart => !Busy;

    /// <summary>第一次点只展开确认行：这一步会清掉进度和对话，不可撤销。</summary>
    public bool IsRestartConfirming { get; private set; }

    public string RestartWarning => "会清掉这一局的进度、对话和平板上的角色认领，回到开局前。不能撤销。";

    private void SetRestartConfirming(bool value)
    {
        IsRestartConfirming = value;
        OnPropertyChanged(nameof(IsRestartConfirming));
        OnPropertyChanged(nameof(IsRestartVisible));
    }

    public ObservableCollection<string> PhaseConditions { get; } = [];

    public ObservableCollection<string> ReleasedMaterials { get; } = [];

    public bool CheckpointGateBlocked
    {
        get => _checkpointGateBlocked;
        private set => SetProperty(ref _checkpointGateBlocked, value);
    }

    /// <summary>阶段章标：整局的阶段顺序，标出已过与当前，供主持人一眼看清进度。</summary>
    public ObservableCollection<PhaseRailItem> PhaseRail { get; } = [];

    public string PhaseTitle => _projection?.CurrentPhase.Title ?? "（未开始）";

    /// <summary>进度读数，例如「2 / 7」。阶段总数来自剧本包，不是常量。</summary>
    public string PhaseProgress => _projection is null
        ? string.Empty
        : $"{_projection.CurrentPhase.Index} / {_projection.CurrentPhase.Count}";

    /// <summary>环节表盘的弧长：走到第几环占总数的比例（0–1）。</summary>
    public double PhaseFraction => _projection is null || _projection.CurrentPhase.Count == 0
        ? 0
        : (double)_projection.CurrentPhase.Index / _projection.CurrentPhase.Count;

    /// <summary>当前流程提示：剧本给的那一句，没给就退回按原本条件拼接。</summary>
    public string Hint
    {
        get
        {
            var phase = _projection?.CurrentPhase;
            if (phase is null)
            {
                return string.Empty;
            }

            if (!string.IsNullOrWhiteSpace(phase.Hint))
            {
                return phase.Hint;
            }

            return string.Join("；", PhaseConditions);
        }
    }

    /// <summary>契约状态原文（Prepared/Playing/...），供测试与存档对齐。</summary>
    public string SessionStateText => _projection?.State ?? "Prepared";

    /// <summary>界面上显示的中文状态；与契约值分开，避免显示层反向影响状态语义。</summary>
    public string SessionStateLabel => _projection?.State switch
    {
        nameof(SessionState.Prepared) => "待开局",
        nameof(SessionState.Playing) => "进行中",
        nameof(SessionState.Paused) => "已暂停",
        nameof(SessionState.Revealed) => "已揭秘",
        nameof(SessionState.Completed) => "已结束",
        _ => "　",
    };

    public int Revision => _projection?.Revision ?? 0;

    public string PublicTitle => _projection?.PublicTitle ?? string.Empty;

    public int PlayerCount => _projection?.PlayerCount ?? 0;

    public string Status
    {
        get => _status;
        private set
        {
            SetProperty(ref _status, value);
            StatusIsSuccess = false;
        }
    }

    /// <summary>状态行是操作成功的回执（不是拒绝原因）：界面用普通字色，不用警示红。</summary>
    public bool StatusIsSuccess
    {
        get => _statusIsSuccess;
        private set => SetProperty(ref _statusIsSuccess, value);
    }

    public PublicSessionProjection? Projection => _projection;

    /// <summary>当前环节的匿名私密提交进度，不含任何玩家答案。</summary>
    public IReadOnlyList<PhaseSubmissionProgress> SubmissionProgress => _submissionProgress;

    public void SetSubmissionProgress(IReadOnlyList<PhaseSubmissionProgress> progress)
    {
        _submissionProgress = progress;
        OnPropertyChanged(nameof(SubmissionProgress));
    }

    /// <summary>一次状态提交成功后被触发；参数是命令类型。供主持台接上对话与播报。</summary>
    public event EventHandler<GameCommandType>? Committed;

    /// <summary>当前装载的剧本包；未装载时为 null。仅供主持台构造提示词与公开依据。</summary>
    public ScriptPackage? Package => _package;

    /// <summary>
    /// 由公共投影还原出的会话视图，只用于构造提示词与核对依据。
    /// 不含真相与私有段，确保主持台拿不到未公开内容。
    /// </summary>
    public Session? Session => BuildSession(_package, _projection, _epistemicLedger, _voteSummary, _voteSummaryPhaseId, _voteHistory);

    private static Session? BuildSession(
        ScriptPackage? package,
        PublicSessionProjection? projection,
        EpistemicLedger epistemicLedger,
        VoteSummary? voteSummary,
        string? voteSummaryPhaseId,
        IReadOnlyList<PhaseVoteRecord> voteHistory) =>
        package is null || projection is null
            ? null
            : new Session
            {
                SessionId = projection.SessionId,
                PackageId = package.PackageId,
                PackageVersion = package.Version,
                ManifestHash = package.ManifestHash,
                State = Enum.TryParse<SessionState>(projection.State, out var state) ? state : SessionState.Prepared,
                CurrentPhaseId = projection.CurrentPhase.PhaseId,
                Revision = projection.Revision,
                ElapsedActiveSeconds = projection.ElapsedActiveSeconds,
                ActiveSinceUtc = projection.ActiveSinceUtc,
                ReleasedMaterialIds = projection.ReleasedMaterialIds,
                VoteSummary = voteSummary,
                VoteSummaryPhaseId = voteSummaryPhaseId,
                VoteHistory = voteHistory,
                EpistemicLedger = epistemicLedger,
                // 投影里没有 ResumeState，但「投影里有真相」就等价于「已解锁」。
                // 暂停态下必须把这件事带回去：否则真相会从提示词里消失，
                // 而屏幕上还明明白白显示着真相 —— 那是模型与界面各说各话。
                ResumeState = state == SessionState.Paused && projection.RevealedTexts is { Count: > 0 }
                    ? SessionState.Revealed
                    : null,
            };

    /// <summary>
    /// 忙碌闸：命令派发中或播报中都不接受新的阶段命令。
    /// 两者分开记，是因为命令派发结束得比播报早 —— 用同一个标志会被派发结束提前清掉。
    /// </summary>
    public bool Busy => _busy || _narrationBusy;

    private bool IsPrepared => _projection?.State == nameof(SessionState.Prepared);

    private bool IsPlaying => _projection?.State == nameof(SessionState.Playing);

    private bool IsPaused => _projection?.State == nameof(SessionState.Paused);

    private bool IsRevealed =>
        _projection?.State is nameof(SessionState.Revealed);

    private bool IsCompleted => _projection?.State is nameof(SessionState.Completed);

    private bool Allows(PublicAction action) =>
        _projection?.CurrentPhase.AllowedActions.Contains(action) == true;

    /// <summary>标记一次状态提交后的播报正在进行。</summary>
    public void SetNarrationBusy(bool value)
    {
        if (_narrationBusy == value)
        {
            return;
        }

        _narrationBusy = value;
        RaiseBusyChanged();
    }

    private void SetCommandBusy(bool value)
    {
        if (_busy == value)
        {
            return;
        }

        _busy = value;
        RaiseBusyChanged();
    }

    private void RaiseBusyChanged()
    {
        OnPropertyChanged(nameof(Busy));
        OnPropertyChanged(nameof(CanStart));
        OnPropertyChanged(nameof(CanAdvance));
        OnPropertyChanged(nameof(CanReveal));
        OnPropertyChanged(nameof(CanPauseResume));
        OnPropertyChanged(nameof(CanComplete));
        OnPropertyChanged(nameof(CanRestart));
    }

    // ===== 开局 =====

    /// <summary>只有 Prepared 才能开局；已开始的局再点开始没有意义。</summary>
    public bool IsStartVisible => IsPrepared;

    private Func<bool>? _canStartWithSeats;

    public void SetSeatStartGuard(Func<bool> guard) => _canStartWithSeats = guard;

    public void NotifySeatStartChanged() => OnPropertyChanged(nameof(CanStart));

    public bool CanStart => !Busy && IsPrepared && (_canStartWithSeats?.Invoke() ?? true);

    public string StartLabel => "开始这一局";

    // ===== 推进：动作名来自剧本包 =====

    /// <summary>
    /// 推进按钮只在「点了真的能走」时出现：
    /// 真相未公开、已到最后一环节，都不给一个点了会报错的按钮。
    /// </summary>
    public bool IsAdvanceVisible =>
        IsPlaying
        && Allows(PublicAction.Advance)
        && !IsCurrentPhaseReveal;

    public bool CanAdvance => !Busy && IsAdvanceVisible && !CheckpointGateBlocked;
    public bool CanOverrideCheckpointGate => !Busy && IsAdvanceVisible && CheckpointGateBlocked;

    public void SetCheckpointProgress(ScriptPhase? phase, IReadOnlyDictionary<string, CheckpointProgress>? progress)
    {
        if (phase?.PhaseId != _projection?.CurrentPhase.PhaseId) return;
        var blocked = phase is not null && GameEngine.RemainingRequired(phase, progress?.Values) > 0;
        if (CheckpointGateBlocked == blocked) return;
        CheckpointGateBlocked = blocked;
        OnPropertyChanged(nameof(CanAdvance));
        OnPropertyChanged(nameof(CanOverrideCheckpointGate));
    }

    /// <summary>例如「进入第二轮搜证」；剧本没给下一环节时退回固定文案。</summary>
    public string AdvanceLabel =>
        string.IsNullOrWhiteSpace(_projection?.CurrentPhase.AdvanceLabel)
            ? "结束本局"
            : _projection!.CurrentPhase.AdvanceLabel!;

    public bool HasMaterialSection => ReleasedMaterials.Count > 0;

    public Task RevertPhaseAsync() => ExecuteAsync(GameCommandType.RevertPhase);

    public bool IsRevertVisible => IsPlaying && PreviousPhaseTitle is not null;

    public bool CanRevert => !Busy && IsRevertVisible;

    /// <summary>由主持人确认后推进当前环节；不绕过规则核心或命令分发器。</summary>
    public Task AdvanceAsync() => CanAdvance ? ExecuteAsync(GameCommandType.Advance) : Task.CompletedTask;

    /// <summary>上一环节的标题；第一个环节或没装载时为 null。</summary>
    public string? PreviousPhaseTitle
    {
        get
        {
            if (_package is null || _projection is null) return null;
            var i = _package.Phases.ToList().FindIndex(p => p.PhaseId == _projection.CurrentPhase.PhaseId);
            return i <= 0 ? null : _package.Phases[i - 1].Title;
        }
    }

    // ===== 揭秘与复盘 =====

    /// <summary>揭秘只在真相环节、且尚未公开时出现。</summary>
    public bool IsRevealVisible => IsPlaying && IsCurrentPhaseReveal;

    public bool CanReveal => !Busy && IsRevealVisible;

    /// <summary>揭秘动作名，例如「公开结局」。剧本没写就用「公开真相」。</summary>
    public string RevealLabel =>
        string.IsNullOrWhiteSpace(_projection?.CurrentPhase.RevealLabel)
            ? "公开真相"
            : _projection!.CurrentPhase.RevealLabel!;

    /// <summary>按钮旁必须说清后果：点一下就对所有玩家公开结局。</summary>
    public string RevealWarning => $"点击「{RevealLabel}」会向所有玩家公开结局，无需再次确认。";

    public bool IsCompleteVisible => IsRevealed || (IsPaused && HasRevealedText);

    public bool CanComplete => !Busy && IsCompleteVisible;

    public string CompleteLabel => "进入复盘";

    // ===== 暂停 / 继续 =====

    public bool IsPauseResumeVisible =>
        IsPlaying || IsPaused || IsRevealed;

    // 暂停后的那句播报可能还在生成或朗读：只挡派发中的命令，不挡「恢复」，恢复时由主持台掐掉它。
    public bool CanPauseResume => IsPaused ? !_busy : !Busy && (IsPlaying || IsRevealed);

    /// <summary>恢复本局前掐掉暂停播报，由主持台挂上。</summary>
    public Action? InterruptNarrationForResume { get; set; }

    public string PauseResumeLabel => IsPaused ? "继续本局" : "暂停本局";

    public bool IsPausedNow => IsPaused;

    /// <summary>当前是不是真相环节（或已经揭秘）。</summary>
    public bool IsRevealPhase => IsCurrentPhaseReveal || IsRevealed || IsCompleted;

    /// <summary>动作区下方那行说明：机器人条件与「点击即确认」的区别写在这里。</summary>
    public string ActionHint
    {
        get
        {
            if (_projection is null)
            {
                return string.Empty;
            }

            if (IsPaused)
            {
                return "进度已保存。继续后仍停在本步骤。";
            }

            if (IsCompleted)
            {
                return "本局已结束，对话与公开内容仍可查看。";
            }

            if (IsRevealed)
            {
                return "公开内容已在大屏展开，点「进入复盘」一起回顾。";
            }

            if (IsRevealVisible)
            {
                return "点击即向所有玩家公开结局，不再重复确认。";
            }

            return "完成当前步骤后，直接点击动作继续，不需要额外勾选。";
        }
    }

    public bool HasRevealedText => _projection?.RevealedTexts is { Count: > 0 };

    /// <summary>只有解锁后才存在的揭秘文字；未解锁时为 null，不是隐藏字符串。</summary>
    public string? RevealedText => _projection?.RevealedTexts is { Count: > 0 } texts
        ? string.Join("\n", texts)
        : null;

    /// <summary>
    /// 去掉 Markdown 语法与扫描页码后的揭秘文字。
    /// 原样上屏会把 <c>##</c>、<c>```</c> 这些语法直接糊到桌面上。
    /// </summary>
    public string RevealedTextClean => TruthDocument.Clean(RevealedText);

    public bool HasTruthBlocks => _truthBlocks.Count > 0;

    /// <summary>
    /// 揭秘原文拆成的块：标题 / 等宽块 / 管道表格 / 段落。
    /// 电脑端材料/复盘区随时可读，不再等待揭秘状态。
    /// </summary>
    public IReadOnlyList<TruthBlock> TruthBlocks => _truthBlocks;

    private IReadOnlyList<TruthBlock> _truthBlocks = [];

    /// <summary>已解析的原文指纹，避免每次刷新都重新拆一遍。</summary>
    private string? _parsedTruthSource;

    public RelayCommand StartCommand { get; }

    public RelayCommand AdvanceCommand { get; }

    public RelayCommand RevertCommand { get; }

    public RelayCommand RevealCommand { get; }

    public RelayCommand PauseResumeCommand { get; }

    public RelayCommand CompleteCommand { get; }

    private bool IsCurrentPhaseReveal => _projection?.CurrentPhase.PhaseId is { } id
                                         && _package?.Phases.FirstOrDefault(p => p.PhaseId == id)?.IsRevealPhase == true;

    public void Detach()
    {
        _package = null;
        _projection = null;
        _submissionProgress = [];
        _epistemicLedger = EpistemicLedger.Empty;
        _voteSummary = null;
        _voteSummaryPhaseId = null;
        _voteHistory = [];
        CheckpointGateBlocked = false;
        PublishReadSnapshot();
        PhaseRail.Clear();
        PhaseConditions.Clear();
        ReleasedMaterials.Clear();
        SetRestartConfirming(false);
        RefreshTruthBlocks();
        OnPropertyChanged(nameof(Projection));
        OnPropertyChanged(nameof(Package));
        OnPropertyChanged(nameof(PhaseTitle));
        OnPropertyChanged(nameof(SessionStateText));
        OnPropertyChanged(nameof(Revision));
        OnPropertyChanged(nameof(HasRevealedText));
        OnPropertyChanged(string.Empty);
    }

    public void Attach(ScriptPackage package, Session session)
    {
        CheckpointGateBlocked = false;
        _package = package;
        _epistemicLedger = session.EpistemicLedger;
        _voteSummary = session.VoteSummary;
        _voteSummaryPhaseId = session.VoteSummaryPhaseId;
        _voteHistory = session.VoteHistory;
        _projection = PublicSessionProjector.Project(package, GameEngine.RestoreMaterials(session, package));
        PublishReadSnapshot();
        RefreshView(package, _projection);
    }

    public void SetEpistemicLedger(string sessionId, EpistemicLedger ledger)
    {
        if (!string.Equals(_projection?.SessionId, sessionId, StringComparison.Ordinal))
        {
            return;
        }

        _epistemicLedger = ledger;
        PublishReadSnapshot();
        OnPropertyChanged(nameof(Session));
    }

    /// <summary>
    /// 执行一次命令。模型与自然语言都不能走到这里；只有明确的界面动作会调用。
    ///
    /// 一次点击只提交一次：入口由 <see cref="Busy"/> 挡住重入，命令自带唯一 operationId，
    /// 并带上点击时的 ExpectedRevision —— 连点或重试只会得到 STALE_REVISION，不会重复生效。
    /// </summary>
    public async Task ExecuteAsync(
        GameCommandType type,
        bool overrideCheckpointGate = false)
    {
        if (type == GameCommandType.Resume && IsPaused && !_busy && _narrationBusy)
        {
            InterruptNarrationForResume?.Invoke();
        }

        if (Busy)
        {
            // 正在派发或播报：给一句提示，别让主持人以为按钮坏了。
            Status = "上一条操作还在进行中，请稍候。";
            return;
        }

        if (_package is null || _projection is null)
        {
            Status = "当前没有可操作的一局。";
            return;
        }
        if (type == GameCommandType.Start && _canStartWithSeats?.Invoke() == false)
        {
            Status = "先点一个座位，选一位管理员";
            return;
        }

        var command = new GameCommand
        {
            SessionId = _projection.SessionId,
            OperationId = Guid.NewGuid().ToString("N"),
            ExpectedRevision = _projection.Revision,
            Type = type,
            OverrideCheckpointGate = overrideCheckpointGate,
            Actor = AutonomyActor.HumanOperator,
        };

        SetCommandBusy(true);
        try
        {
            DispatchResult result;
            try
            {
                var autonomyMode = AutonomyModeProvider?.Invoke() ?? HostAutonomyMode.Assisted;
                result = await _dispatcher.DispatchAsync(command, _package, CancellationToken.None, autonomyMode);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                Status = StorageFailedMessage;
                StatusIsSuccess = false;
                return;
            }

            switch (result.Outcome)
            {
                case DispatchOutcome.Committed when result.Projection is not null:
                    _projection = result.Projection;
                    CheckpointGateBlocked = false;
                    PublishReadSnapshot();
                    RefreshView(_package, _projection);
                    Status = CommandStatus(type, _projection);
                    StatusIsSuccess = true;

                    // 状态已由程序裁决；主持台据此写入阶段事件并请求播报措辞
                    Committed?.Invoke(this, type);
                    break;
                case DispatchOutcome.Duplicate:
                    Status = "这条操作之前已经提交过，没有重复执行。";
                    break;
                default:
                    if (type == GameCommandType.Advance && result.Rejection?.Code == DomainErrorCode.CHECKPOINT_GATE_UNMET)
                    {
                        CheckpointGateBlocked = true;
                    }
                    Status = result.Rejection?.PublicReason ?? "操作被拒绝。";
                    break;
            }
        }
        finally
        {
            SetCommandBusy(false);
        }
    }

    public Task AdvanceWithOverrideAsync() =>
        ExecuteAsync(GameCommandType.Advance, overrideCheckpointGate: true);

    /// <summary>
    /// 重连对齐专用：按平板端当前激活的阶段 ID 将本局推进或回退到对应阶段，
    /// 所有变更均通过规则引擎与 CommandDispatcher 持久化并释放沿途公开材料。
    /// </summary>
    public async Task<bool> ReconcilePhaseAsync(
        string targetPhaseId,
        CancellationToken cancellationToken = default)
    {
        if (_package is null || _projection is null || string.IsNullOrWhiteSpace(targetPhaseId))
        {
            return false;
        }

        var targetIndex = FindPhaseIndex(_package, targetPhaseId);
        if (targetIndex < 0)
        {
            return false;
        }

        if (string.Equals(_projection.CurrentPhase.PhaseId, targetPhaseId, StringComparison.Ordinal))
        {
            return true;
        }

        SetCommandBusy(true);
        GameCommandType? lastCommittedType = null;
        try
        {
            var autonomyMode = AutonomyModeProvider?.Invoke() ?? HostAutonomyMode.Assisted;

            async Task<bool> DispatchStepAsync(GameCommandType type, bool overrideGate = false)
            {
                if (_package is null || _projection is null) return false;
                var cmd = new GameCommand
                {
                    SessionId = _projection.SessionId,
                    OperationId = Guid.NewGuid().ToString("N"),
                    ExpectedRevision = _projection.Revision,
                    Type = type,
                    OverrideCheckpointGate = overrideGate,
                    Actor = AutonomyActor.HumanOperator,
                };
                var res = await _dispatcher.DispatchAsync(cmd, _package, cancellationToken, autonomyMode);
                if (res.Outcome != DispatchOutcome.Committed || res.Projection is null)
                {
                    return false;
                }
                _projection = res.Projection;
                CheckpointGateBlocked = false;
                PublishReadSnapshot();
                RefreshView(_package, _projection);
                lastCommittedType = type;
                return true;
            }

            if (IsPrepared)
            {
                if (!await DispatchStepAsync(GameCommandType.Start))
                {
                    return false;
                }
            }
            else if (IsPaused)
            {
                if (!await DispatchStepAsync(GameCommandType.Resume))
                {
                    return false;
                }
            }

            var guard = _package.Phases.Count + 4;
            while (guard-- > 0 && _projection is not null &&
                   !string.Equals(_projection.CurrentPhase.PhaseId, targetPhaseId, StringComparison.Ordinal))
            {
                var currentIndex = FindPhaseIndex(_package, _projection.CurrentPhase.PhaseId);
                if (currentIndex < 0 || currentIndex == targetIndex)
                {
                    break;
                }

                if (currentIndex < targetIndex)
                {
                    if (await DispatchStepAsync(GameCommandType.Advance, overrideGate: true))
                    {
                        continue;
                    }

                    // 跨越揭秘阶段进入最终复盘阶段时，按规则引擎顺序执行 Reveal -> Complete。
                    if (IsPlaying && _package.Phases[currentIndex].IsRevealPhase)
                    {
                        if (!await DispatchStepAsync(GameCommandType.Reveal))
                        {
                            break;
                        }
                        if (currentIndex + 1 == targetIndex)
                        {
                            await DispatchStepAsync(GameCommandType.Complete);
                        }
                        continue;
                    }
                    else if (IsRevealed && currentIndex + 1 == targetIndex)
                    {
                        if (!await DispatchStepAsync(GameCommandType.Complete))
                        {
                            break;
                        }
                        continue;
                    }
                    break;
                }
                else
                {
                    if (!await DispatchStepAsync(GameCommandType.RevertPhase))
                    {
                        break;
                    }
                }
            }

            if (lastCommittedType is { } committedType && _projection is not null)
            {
                Status = CommandStatus(committedType, _projection);
                StatusIsSuccess = true;
                Committed?.Invoke(this, committedType);
            }

            return _projection is not null &&
                   string.Equals(_projection.CurrentPhase.PhaseId, targetPhaseId, StringComparison.Ordinal);
        }
        finally
        {
            SetCommandBusy(false);
        }
    }

    private static int FindPhaseIndex(ScriptPackage package, string phaseId)
    {
        for (var i = 0; i < package.Phases.Count; i++)
        {
            if (string.Equals(package.Phases[i].PhaseId, phaseId, StringComparison.Ordinal))
            {
                return i;
            }
        }
        return -1;
    }

    public async Task<TabletFlowActionResult> ExecuteFromTabletAsync(
        TabletUiControlKind kind,
        TabletActionContext context,
        CancellationToken cancellationToken = default)
    {
        if (_busy || _narrationBusy)
        {
            return new TabletFlowActionResult(false, "BUSY", "主持正在忙，请稍候。", 409);
        }

        if (_package is null || _projection is null)
        {
            return new TabletFlowActionResult(false, "NOT_READY", "当前没有可操作的一局。", 409);
        }

        if (!string.Equals(_projection.SessionId, context.SessionId, StringComparison.Ordinal)
            || !string.Equals(_projection.CurrentPhase.PhaseId, context.PhaseId, StringComparison.Ordinal)
            || _projection.Revision != context.ExpectedRevision)
        {
            return new TabletFlowActionResult(false, "STALE_CONTEXT", "对局状态已变化，请刷新后再试。", 409);
        }
        if (kind == TabletUiControlKind.Start && _canStartWithSeats?.Invoke() == false)
        {
            return new TabletFlowActionResult(false, "ADMIN_REQUIRED", "请在电脑上选一位管理员。", 409);
        }

        GameCommandType? commandType = kind switch
        {
            TabletUiControlKind.Start => GameCommandType.Start,
            TabletUiControlKind.Advance => GameCommandType.Advance,
            TabletUiControlKind.Reveal => GameCommandType.Reveal,
            TabletUiControlKind.Complete => GameCommandType.Complete,
            TabletUiControlKind.PauseResume => IsPaused ? GameCommandType.Resume : GameCommandType.Pause,
            TabletUiControlKind.RevertPhase => GameCommandType.RevertPhase,
            _ => null,
        };

        if (commandType is null)
        {
            return new TabletFlowActionResult(false, "INVALID_ACTION", "不支持的操作类型。", 400);
        }

        var command = new GameCommand
        {
            SessionId = context.SessionId,
            OperationId = string.IsNullOrWhiteSpace(context.OperationId) ? Guid.NewGuid().ToString("N") : context.OperationId,
            ExpectedRevision = context.ExpectedRevision,
            Type = commandType.Value,
            OverrideCheckpointGate = context.OverrideCheckpointGate,
            Actor = AutonomyActor.HumanOperator,
        };

        SetCommandBusy(true);
        try
        {
            DispatchResult result;
            try
            {
                var autonomyMode = AutonomyModeProvider?.Invoke() ?? HostAutonomyMode.Assisted;
                result = await _dispatcher.DispatchAsync(command, _package, cancellationToken, autonomyMode);
            }
            catch (Exception ex) when (ex is not OperationCanceledException)
            {
                Status = StorageFailedMessage;
                StatusIsSuccess = false;
                return new TabletFlowActionResult(false, nameof(DomainErrorCode.STORAGE_FAILED), StorageFailedMessage, 503);
            }

            switch (result.Outcome)
            {
                case DispatchOutcome.Committed when result.Projection is not null:
                    _projection = result.Projection;
                    CheckpointGateBlocked = false;
                    PublishReadSnapshot();
                    RefreshView(_package, _projection);
                    Status = CommandStatus(commandType.Value, _projection);
                    StatusIsSuccess = true;
                    Committed?.Invoke(this, commandType.Value);
                    return new TabletFlowActionResult(true, "COMMITTED", Status, 200);
                case DispatchOutcome.Duplicate:
                    return new TabletFlowActionResult(true, "DUPLICATE", "操作已受理，没有重复执行。", 200);
                default:
                    if (commandType == GameCommandType.Advance && result.Rejection?.Code == DomainErrorCode.CHECKPOINT_GATE_UNMET)
                    {
                        CheckpointGateBlocked = true;
                    }
                    var isStorageFailed = result.Rejection?.Code == DomainErrorCode.STORAGE_FAILED;
                    var reason = string.IsNullOrWhiteSpace(result.Rejection?.PublicReason)
                        ? (isStorageFailed ? StorageFailedMessage : "操作被拒绝。")
                        : result.Rejection.PublicReason;
                    var httpStatus = isStorageFailed ? 503 : 409;
                    Status = reason;
                    StatusIsSuccess = false;
                    return new TabletFlowActionResult(false, result.Rejection?.Code.ToString() ?? "REJECTED", reason, httpStatus);
            }
        }
        finally
        {
            SetCommandBusy(false);
        }
    }

    /// <summary>
    /// 提交后的公开结果文案。只写玩家需要知道的事，不出现 revision、回执或工具细节。
    /// </summary>
    private string CommandStatus(GameCommandType type, PublicSessionProjection projection)
    {
        var phase = projection.CurrentPhase.Title;
        return type switch
        {
            GameCommandType.Start => $"本局已开始。现在是「{phase}」。",
            GameCommandType.Advance => $"已进入「{phase}」。",
            GameCommandType.Reveal => "结局已公开。",
            GameCommandType.Pause => "本局已暂停，进度已保存。",
            GameCommandType.Resume => $"已继续，仍停在「{phase}」。",
            GameCommandType.Complete => "已进入复盘。",
            GameCommandType.RevertPhase => $"已退回「{phase}」。",
            _ => "已提交。",
        };
    }

    private void RefreshView(ScriptPackage package, PublicSessionProjection projection)
    {
        var phase = package.Phases.FirstOrDefault(p => p.PhaseId == projection.CurrentPhase.PhaseId);
        SetCheckpointProgress(phase, null);

        // 阶段章标：按剧本包给的阶段顺序，标出当前与已过
        var track = projection.PhaseTrack;
        var currentIndex = track
            .Select((p, i) => (p.PhaseId, Index: i))
            .FirstOrDefault(t => t.PhaseId == projection.CurrentPhase.PhaseId).Index;

        PhaseRail.Clear();
        for (var i = 0; i < track.Count; i++)
        {
            var isCurrent = i == currentIndex;
            PhaseRail.Add(new PhaseRailItem(
                i + 1,
                track[i].Title,
                IsCurrent: isCurrent,
                IsPast: i < currentIndex,
                Status: isCurrent ? SessionStateLabel : string.Empty));
        }

        PhaseConditions.Clear();
        foreach (var condition in phase?.Conditions ?? [])
        {
            PhaseConditions.Add(condition);
        }

        ReleasedMaterials.Clear();
        foreach (var material in projection.ReleasedMaterialIds)
        {
            ReleasedMaterials.Add(material);
        }


        OnPropertyChanged(nameof(PhaseTitle));
        OnPropertyChanged(nameof(PhaseProgress));
        OnPropertyChanged(nameof(PhaseFraction));
        OnPropertyChanged(nameof(Hint));
        OnPropertyChanged(nameof(SessionStateText));
        OnPropertyChanged(nameof(SessionStateLabel));
        OnPropertyChanged(nameof(Revision));
        OnPropertyChanged(nameof(PublicTitle));
        OnPropertyChanged(nameof(PlayerCount));
        OnPropertyChanged(nameof(HasRevealedText));
        OnPropertyChanged(nameof(RevealedText));
        OnPropertyChanged(nameof(RevealedTextClean));
        RefreshTruthBlocks();
        OnPropertyChanged(nameof(ActionHint));
        OnPropertyChanged(nameof(IsStartVisible));
        OnPropertyChanged(nameof(CanStart));
        OnPropertyChanged(nameof(IsAdvanceVisible));
        OnPropertyChanged(nameof(CanAdvance));
        OnPropertyChanged(nameof(AdvanceLabel));
        OnPropertyChanged(nameof(IsRevealVisible));
        OnPropertyChanged(nameof(CanReveal));
        OnPropertyChanged(nameof(RevealLabel));
        OnPropertyChanged(nameof(RevealWarning));
        OnPropertyChanged(nameof(IsCompleteVisible));
        OnPropertyChanged(nameof(CanComplete));
        OnPropertyChanged(nameof(IsPauseResumeVisible));
        OnPropertyChanged(nameof(CanPauseResume));
        OnPropertyChanged(nameof(PauseResumeLabel));
        OnPropertyChanged(nameof(IsPausedNow));
        OnPropertyChanged(nameof(IsRestartVisible));
        OnPropertyChanged(nameof(CanRestart));
        OnPropertyChanged(nameof(IsRevealPhase));
        OnPropertyChanged(nameof(HasMaterialSection));
        OnPropertyChanged(nameof(Busy));
    }

    /// <summary>只改变 UI 当前朗读块，不修改或重新解释真相原文。</summary>
    public void SetTruthReadingIndex(int index)
    {
        for (var i = 0; i < _truthBlocks.Count; i++)
        {
            _truthBlocks[i].IsReading = i == index;
        }
    }

    /// <summary>重新解析真相原文（只在原文变化时做，桌边刷新不用反复拆）。</summary>
    private void RefreshTruthBlocks()
    {
        var source = RevealedText ?? AllTruthTextFromPackage();
        if (string.Equals(source, _parsedTruthSource, StringComparison.Ordinal))
        {
            return;
        }

        _parsedTruthSource = source;
        _truthBlocks = TruthDocument.Parse(source);
        OnPropertyChanged(nameof(TruthBlocks));
        OnPropertyChanged(nameof(HasTruthBlocks));
    }

    private string? AllTruthTextFromPackage()
    {
        if (_package is null)
        {
            return null;
        }

        var byId = _package.Segments.ToDictionary(s => s.SegmentId, StringComparer.Ordinal);
        var texts = _package.Truth.RevealedSegmentIds
            .Select(id => byId.GetValueOrDefault(id))
            .Where(s => s is not null && s.Visibility == SegmentVisibility.Truth)
            .Select(s => s!.OriginalText)
            .Where(t => !string.IsNullOrWhiteSpace(t))
            .ToArray();
        return texts.Length > 0 ? string.Join("\n", texts) : null;
    }
}

/// <summary>阶段章标的一项：标题与它在整局中的位置。</summary>
public sealed record PhaseRailItem(int Number, string Title, bool IsCurrent, bool IsPast, string Status = "");
