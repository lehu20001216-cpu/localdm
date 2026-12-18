using System.Collections.Concurrent;
using System.Globalization;
using System.Text.Json;
using System.Security.Cryptography;
using System.Text;
using LocalDm.Core.Diagnostics;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Core.Storage;
using LocalDm.Core.Tablet;

namespace LocalDm.Tablet;

/// <summary>平板发起的授权操作没能生效的原因。</summary>
public enum AdminChangeFailure
{
    /// <summary>成功，权限已写进盘。</summary>
    None = 0,
    /// <summary>设备不在线、身份过期或没有可操作对象。</summary>
    Rejected = 1,
    /// <summary>权限算出后写盘失败，内存已回退到改动前。</summary>
    NotPersisted = 2,
}

/// <summary>
/// 合成材料探针用的会话状态。
///
/// 每个浏览器会话一份（按 Cookie 取键），6 台设备同时加入时各认各的角色；
/// 同时实现「已认领的角色不能再被别人认领」，与产品契约一致。
/// 业务状态存在服务端字典里，不依赖浏览器连接：刷新后重新建立 circuit 仍读回同一份。
/// </summary>
public sealed class TabletSpikeState
{
    public sealed record ReadingProgressSnapshot(
        TabletTaskIdentity Identity,
        long CharacterOffset,
        ReadingSettings Settings);

    public sealed record TabletCardViewState(bool Seen, long Version = 1);

    public enum CardViewUpdateStatus
    {
        Updated = 0,
        UnauthorizedRole = 1,
        NotFound = 2,
        Conflict = 3,
        InvalidRequest = 4,
    }

    public enum RoleBookPagePreparation
    {
        Ready = 0,
        RoleChanged = 1,
        Rejected = 2,
        BoundaryExceeded = 3,
    }

    public enum RoleBookPageCommitResult
    {
        Committed = 0,
        RoleChanged = 1,
        PersistenceFailed = 2,
        BoundaryExceeded = 3,
    }

    public enum CardInspectStatus
    {
        Ready = 0,
        UnauthorizedRole = 1,
        NotFound = 2,
        Conflict = 3,
    }

    public enum CardInspectCommitResult
    {
        Committed = 0,
        RoleChanged = 1,
        PersistenceFailed = 2,
    }

    private readonly ConcurrentDictionary<string, SessionEntry> _sessions = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, SemaphoreSlim> _roleBookProgressGates = new(StringComparer.Ordinal);
    private readonly ConcurrentDictionary<string, SemaphoreSlim> _cardViewUpdateGates = new(StringComparer.Ordinal);
    private readonly Dictionary<(string SessionId, string RoleId), (long Offset, ReadingSettings Settings)> _restoredReadingProgress = [];
    private readonly IReadingProgressStore? _readingProgressStore;
    private readonly Dictionary<string, TabletCardViewState> _cardViews = new(StringComparer.Ordinal);
    private readonly HashSet<(string CardId, string RoleId)> _cardGrants = [];
    private readonly object _claimGate = new();
    // 活跃的 SQLite 提交边界计数与排空等待器（由 _claimGate 保护，绝不在 SQLite _writeLock 内反向等待 _claimMutationGate）。
    private int _activeCommitCount;
    private int _resetPendingCount;
    private TaskCompletionSource? _commitsDrained;
    // 仅串行化私聊写入；公屏快照、认领与会话切换不等待此通道。
    private readonly SemaphoreSlim _whisperWriteGate = new(1, 1);
    // 私密提交写入与私聊独立串行；最终身份核验不在认领状态锁内做 SQLite commit。
    private readonly SemaphoreSlim _submissionWriteGate = new(1, 1);
    // 阅读进度持久化独立串行；最终身份核验与提交边界通过 ExecuteTrackedCommit 登记。
    private readonly SemaphoreSlim _readingProgressWriteGate = new(1, 1);
    // 串行化认领写操作与私聊事务提交（先取此锁再短暂取 _claimGate），绝不阻塞公屏只读快照。
    private readonly SemaphoreSlim _claimMutationGate = new(1, 1);
    // 持久化操作各自串行；只能先取持久化锁再短暂取状态锁，不能反向取锁。
    private readonly object _grantPersistenceGate = new();
    private readonly object _adminPersistenceGate = new();
    private readonly object _reconcileOpsGate = new();
    private readonly Dictionary<string, TabletReconcileResult> _reconcileOps = new(StringComparer.Ordinal);
    private readonly Queue<string> _reconcileOpOrder = new();
    private const int MaxReconcileOpCache = 128;

    public bool TryGetReconcileResult(string operationId, out TabletReconcileResult result)
    {
        lock (_reconcileOpsGate)
        {
            return _reconcileOps.TryGetValue(operationId, out result!);
        }
    }

    public void RecordReconcileResult(string operationId, TabletReconcileResult result)
    {
        if (string.IsNullOrWhiteSpace(operationId)) return;
        lock (_reconcileOpsGate)
        {
            if (_reconcileOps.ContainsKey(operationId))
            {
                _reconcileOps[operationId] = result;
                return;
            }
            while (_reconcileOpOrder.Count >= MaxReconcileOpCache)
            {
                var oldest = _reconcileOpOrder.Dequeue();
                _reconcileOps.Remove(oldest);
            }
            _reconcileOps[operationId] = result;
            _reconcileOpOrder.Enqueue(operationId);
        }
    }
    private readonly Action<string, string> _writeAdminFile;
    private readonly Action<string, string> _logWriter;
    private readonly TimeProvider _timeProvider;
    private readonly object _catalogLogGate = new();
    private readonly HashSet<string> _loggedJoinedDevices = new(StringComparer.Ordinal);
    private readonly Dictionary<string, (string StoryState, string? SessionId)> _loggedCatalogStates = new(StringComparer.Ordinal);
    private readonly Dictionary<string, DateTimeOffset> _lastCatalogFailureLogAt = new(StringComparer.Ordinal);
    private static readonly TimeSpan CatalogFailureLogCooldown = TimeSpan.FromSeconds(30);
    private string? _activeSessionId;
    private string? _startedSessionId;

    private readonly string? _grantStorePath;
    private readonly string? _adminStorePath;
    private readonly Dictionary<string, string> _adminCredentials = new(StringComparer.Ordinal);
    private string? _adminTakeoverPinHash;
    private DateTimeOffset _adminTakeoverPinExpiresAt;
    private int _adminTakeoverPinFailures;
    private bool _adminTakeoverPinLockedOut;

    public static readonly TimeSpan DefaultAdminTakeoverPinLifetime = TimeSpan.FromMinutes(3);
    public const int MaxAdminTakeoverPinFailures = 5;

    public sealed record AdminTakeoverPinInfo(
        string Pin,
        DateTimeOffset CreatedAtUtc,
        DateTimeOffset ExpiresAtUtc,
        int MaxAttempts);

    public sealed record AdminTakeoverPinStatus(
        bool Active,
        DateTimeOffset? ExpiresAtUtc,
        int FailedAttempts,
        int RemainingAttempts,
        bool LockedOut);

    public enum AdminTakeoverStatus
    {
        Succeeded = 0,
        InvalidDevice = 1,
        NotActive = 2,
        Expired = 3,
        LockedOut = 4,
        InvalidPin = 5,
        NotPersisted = 6,
    }

    public sealed record AdminTakeoverResult(AdminTakeoverStatus Status, int RemainingAttempts = 0);

    /// <param name="grantStorePath">专属卡授权的保存位置；为空时只存在内存里，软件重启后要重新授权。</param>
    public TabletSpikeState(
        ITabletContent content,
        string? grantStorePath = null,
        IReadingProgressStore? readingProgressStore = null,
        Action<string, string>? logWriter = null)
        : this(content, grantStorePath, File.WriteAllText, TimeProvider.System, readingProgressStore, logWriter) { }

    // 可注入文件写入与时间提供器用于确定性慢 I/O 及离线超时测试；原有构造及文件格式保持不变。
    public TabletSpikeState(
        ITabletContent content,
        string? grantStorePath,
        Action<string, string> writeAdminFile,
        TimeProvider? timeProvider = null,
        IReadingProgressStore? readingProgressStore = null,
        Action<string, string>? logWriter = null)
    {
        Content = content;
        _writeAdminFile = writeAdminFile;
        _logWriter = logWriter ?? RunLog.Write;
        _timeProvider = timeProvider ?? TimeProvider.System;
        _readingProgressStore = readingProgressStore;
        _grantStorePath = grantStorePath;
        _adminStorePath = grantStorePath is null
            ? null
            : Path.Combine(Path.GetDirectoryName(grantStorePath) ?? string.Empty, "tablet-admins.json");
        LoadAdmins();
    }

    public event Action? Changed;

    /// <summary>开局/切包/授权时请求后台静默预热卡片缩图（由图片管线订阅）。</summary>
    public event Action<ITabletContent, int, IReadOnlyList<string>?>? CardsPrewarmRequested;

    private long _stateVersion;
    private long _cardViewsVersion;

    public long StateVersion => Volatile.Read(ref _stateVersion);
    public long CardViewsVersion => Volatile.Read(ref _cardViewsVersion);

    public void RaiseChanged()
    {
        Interlocked.Increment(ref _stateVersion);
        Changed?.Invoke();
        TabletSessions.RaiseChanged();
    }

    private int _contentGeneration;
    // 即使电脑进程重启后代次及认领序号碰巧重复，导出任务也不能复活。
    private readonly string _taskInstanceId = Guid.NewGuid().ToString("N");

    /// <summary>
    /// 换剧本或重新开始一局时加一。重新开始沿用同一个存档 id，公开消息序号又从头数，
    /// 网页只比 id 会留着上一局的对话、漏掉新消息，所以还要比这个数。
    /// </summary>
    public int ContentGeneration => Volatile.Read(ref _contentGeneration);

    /// <summary>在短暂的认领锁内同步权威会话，并固定当前身份快照。</summary>
    public TabletTaskIdentity CaptureTaskIdentity(string? authoritativeSessionId, string? sessionKey = null)
    {
        lock (_claimGate)
        {
            SyncSessionLocked(authoritativeSessionId);
            return CaptureCurrentTaskIdentityLocked(sessionKey);
        }
    }

    /// <summary>任务入口捕获设备当前认领，不通过后到的权威 ID 改写任务身份。</summary>
    public TabletTaskIdentity CaptureCurrentTaskIdentity(string? sessionKey = null)
    {
        lock (_claimGate)
        {
            return CaptureCurrentTaskIdentityLocked(sessionKey);
        }
    }

    private TabletTaskIdentity CaptureCurrentTaskIdentityLocked(string? sessionKey)
    {
        SessionEntry? session = null;
        if (sessionKey is not null) _sessions.TryGetValue(sessionKey, out session);
        var roleId = session?.RoleId;
        if (StoryState != TabletStoryState.Ready ||
            !Roles.Any(role => string.Equals(role.RoleId, roleId, StringComparison.Ordinal)))
        {
            roleId = null;
        }
        return new TabletTaskIdentity(_activeSessionId ?? string.Empty, ContentGeneration, roleId,
            session?.ClaimEpoch ?? 0,
            sessionKey is not null && Content is SwitchableTabletContent switching ? switching.TransitionEpoch : 0,
            sessionKey is not null ? _taskInstanceId : string.Empty);
    }

    /// <summary>在最终提交边界线性化设备认领与对局检查；锁内不执行宿主模型或磁盘操作。</summary>
    public bool IsTaskIdentityCurrent(TabletTaskIdentity identity, string? sessionKey,
        string? liveSessionId = null, bool requireLiveSession = false, bool requiresAdmin = false)
    {
        lock (_claimGate)
        {
            return IsTaskIdentityCurrentLocked(identity, sessionKey, liveSessionId, requireLiveSession, requiresAdmin);
        }
    }

    /// <summary>在当前局次与认领身份仍匹配时，原子提交音频缓存或收听回执。</summary>
    public bool TryCommitAudioIdentity(
        TabletTaskIdentity identity,
        string sessionKey,
        string authoritativeSessionId,
        bool requireLiveSession,
        Func<bool> commit)
    {
        lock (_claimGate)
        {
            SyncSessionLocked(authoritativeSessionId);
            if (!IsTaskIdentityCurrentLocked(identity, sessionKey, authoritativeSessionId, requireLiveSession))
            {
                return false;
            }

            return commit();
        }
    }

    private bool IsTaskIdentityCurrentLocked(TabletTaskIdentity identity, string? sessionKey,
        string? liveSessionId = null, bool requireLiveSession = false, bool requiresAdmin = false)
    {
        if (Content is SwitchableTabletContent switching && switching.IsTransitioning) return false;
        if (identity.RoleId is null || identity != CaptureCurrentTaskIdentityLocked(sessionKey)) return false;
        if (requireLiveSession && string.IsNullOrEmpty(identity.SessionId)) return false;
        if ((requireLiveSession || (liveSessionId is not null && identity.SessionId.Length > 0)) &&
            !string.Equals(identity.SessionId, liveSessionId, StringComparison.Ordinal)) return false;
        return !requiresAdmin || IsAdmin(sessionKey);
    }

    /// <summary>私聊事务写入期间不占认领锁；提交边界只短暂取叶锁 _claimGate 校验并登记活跃提交，绝不在 _writeLock 内反向等待 _claimMutationGate。</summary>
    public async Task<PrivateMessage?> TryCommitWhisperAsync(
        TabletTaskIdentity identity,
        string sessionKey,
        ConditionalPrivateMessageWrite persist,
        CancellationToken cancellationToken)
    {
        await _whisperWriteGate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (!IsTaskIdentityCurrent(identity, sessionKey)) return null;

            return await persist(
                () => IsTaskIdentityCurrent(identity, sessionKey),
                ExecuteTrackedCommit).ConfigureAwait(false);
        }
        finally { _whisperWriteGate.Release(); }
    }

    public async Task<TabletShareCardMessages?> TryCommitShareCardWhisperAsync(
        TabletTaskIdentity identity,
        string sessionKey,
        ConditionalShareCardWrite persist,
        CancellationToken cancellationToken)
    {
        await _whisperWriteGate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (!IsTaskIdentityCurrent(identity, sessionKey)) return null;

            return await persist(
                () => IsTaskIdentityCurrent(identity, sessionKey),
                ExecuteTrackedCommit).ConfigureAwait(false);
        }
        finally { _whisperWriteGate.Release(); }
    }

    public async Task<bool> TryCommitSecretSubmissionAsync(
        TabletTaskIdentity identity,
        string sessionKey,
        Func<Func<bool>, ConditionalSecretSubmissionCommit, CancellationToken, Task<bool>> persist,
        CancellationToken cancellationToken)
    {
        await _submissionWriteGate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (!IsTaskIdentityCurrent(identity, sessionKey)) return false;

            return await persist(
                () => IsTaskIdentityCurrent(identity, sessionKey),
                ExecuteTrackedCommit,
                cancellationToken).ConfigureAwait(false);
        }
        finally { _submissionWriteGate.Release(); }
    }

    public async Task<bool> TryCommitReadingProgressAsync(
        TabletTaskIdentity identity,
        string sessionKey,
        Func<Func<bool>, ConditionalReadingProgressCommit, CancellationToken, Task<bool>> persist,
        CancellationToken cancellationToken)
    {
        await _readingProgressWriteGate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (!IsTaskIdentityCurrent(identity, sessionKey)) return false;

            return await persist(
                () => IsTaskIdentityCurrent(identity, sessionKey),
                ExecuteTrackedCommit,
                cancellationToken).ConfigureAwait(false);
        }
        finally { _readingProgressWriteGate.Release(); }
    }

    private bool ExecuteTrackedCommit(Func<bool> isCurrent, Action commit)
    {
        lock (_claimGate)
        {
            if (_resetPendingCount > 0 || !isCurrent()) return false;
            _activeCommitCount++;
        }

        try
        {
            commit();
            return true;
        }
        finally
        {
            TaskCompletionSource? toComplete = null;
            lock (_claimGate)
            {
                _activeCommitCount--;
                if (_activeCommitCount == 0 && _commitsDrained is not null)
                {
                    toComplete = _commitsDrained;
                    _commitsDrained = null;
                }
            }

            toComplete?.TrySetResult();
        }
    }

    private async Task WaitForActiveCommitsAsync()
    {
        while (true)
        {
            Task? waitTask;
            lock (_claimGate)
            {
                if (_activeCommitCount == 0)
                {
                    return;
                }

                _commitsDrained ??= new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                waitTask = _commitsDrained.Task;
            }

            await waitTask.ConfigureAwait(false);
        }
    }

    /// <summary>Administrator tasks may originate in the lobby without a claimed role.</summary>
    public bool IsAdministrativeIdentityCurrent(TabletTaskIdentity identity, string key)
    {
        lock (_claimGate)
        {
            return !(Content is SwitchableTabletContent switching && switching.IsTransitioning)
                && identity == CaptureCurrentTaskIdentity(key)
                && IsAdmin(key);
        }
    }

    // 加入和读取使用同一个权威 ID 快照，不提前同步全局会话（首次发言负责同步）。
    private TabletTaskIdentity CaptureJoinedIdentity(string key, string liveId) =>
        CaptureCurrentTaskIdentity(key) with { SessionId = liveId, RoleId = null, ClaimEpoch = 0 };

    // 加入当前局只记录内存身份，不改变角色认领或持久凭据。
    public void JoinCurrentSession(string key, string liveId)
    {
        lock (_claimGate)
        {
            var identity = CaptureJoinedIdentity(key, liveId);
            if (StoryState != TabletStoryState.Ready ||
                Content is SwitchableTabletContent switching && switching.IsTransitioning) return;
            Session(key).JoinedIdentity = identity;
        }
    }

    public (TabletTaskIdentity Identity, ITabletContent? Content) CaptureJoinedContent(
        string key, string liveId, bool allowStaticProbe)
    {
        lock (_claimGate)
        {
            var identity = CaptureJoinedIdentity(key, liveId);
            var (storyState, activeContent) = ResolveActiveContent();
            if (storyState != TabletStoryState.Ready || activeContent is null ||
                Content is SwitchableTabletContent switching && switching.IsTransitioning ||
                !_sessions.TryGetValue(key, out var entry)) return (identity, null);
            // 独立包探针可能没有桌面 SessionId，但也必须显式加入，不能仅凭认领绕过检查。
            if (identity.SessionId.Length == 0 && !allowStaticProbe) return (identity, null);
            if (entry.JoinedIdentity != identity) return (identity, null);
            return (identity, activeContent);
        }
    }

    /// <summary>公开消息响应的身份与卡片状态必须来自同一个锁内快照。</summary>
    public (TabletTaskIdentity Identity, IReadOnlyDictionary<string, TabletCardViewState> CardViews)
        CapturePublicTaskState(string? authoritativeSessionId)
    {
        lock (_claimGate)
        {
            SyncSessionLocked(authoritativeSessionId);
            var identity = CaptureCurrentTaskIdentityLocked(null);
            return (identity, new Dictionary<string, TabletCardViewState>(_cardViews, StringComparer.Ordinal));
        }
    }

    /// <summary>当前剧本状态；合成探针与真实包始终是 Ready。</summary>
    public TabletStoryState StoryState => Content.StoryState;

    /// <summary>清空全部设备认领、卡片状态与授权并递增内容代次；由调用方在会话切换窗口内显式等待完成。</summary>
    public async Task ResetAllAndRaiseChangedAsync()
    {
        ITabletContent? readyInner = null;
        int readyGeneration = 0;
        await _claimMutationGate.WaitAsync().ConfigureAwait(false);
        try
        {
            lock (_claimGate) { _resetPendingCount++; }
            try
            {
                await WaitForActiveCommitsAsync().ConfigureAwait(false);
                lock (_claimGate)
                {
                    readyGeneration = Interlocked.Increment(ref _contentGeneration);
                    foreach (var session in _sessions.Values)
                    {
                        session.SeatHold = null;
                        session.TakenOverRoleId = null;
                        session.RoleId = null;
                        session.SelectedCardId = null;
                        session.ReadingOffset = 0;
                        session.OpenedPages = 0;
                        session.Settings = session.Settings with { SourcePageNumber = 1 };
                        ClearRoleBoundAvatar(session);
                    }

                    _cardViews.Clear();
                    Interlocked.Increment(ref _cardViewsVersion);
                    Interlocked.Increment(ref _stateVersion);
                    _cardGrants.Clear();
                    _restoredReadingProgress.Clear();
                    _allowedReadingStageByRole.Clear();
                    _globalAllowedReadingStage = 1;
                    _activeSessionId = null;
                    _startedSessionId = null;
                    var (storyState, inner) = ResolveActiveContent();
                    if (storyState == TabletStoryState.Ready && inner is not null)
                    {
                        readyInner = inner;
                    }
                }
            }
            finally
            {
                lock (_claimGate) { _resetPendingCount--; }
            }
        }
        finally { _claimMutationGate.Release(); }

        NotifyResetCompleted(readyInner, readyGeneration);
    }

    /// <summary>过渡期内已完成全量重置后，新剧本装载就绪时同步广播并预热缩图（不重复重置或递增代次）。</summary>
    public void SyncReadyContent()
    {
        ITabletContent? readyInner = null;
        int readyGeneration = 0;
        lock (_claimGate)
        {
            Interlocked.Increment(ref _stateVersion);
            var (storyState, inner) = ResolveActiveContent();
            if (storyState == TabletStoryState.Ready && inner is not null)
            {
                readyInner = inner;
                readyGeneration = ContentGeneration;
            }
        }

        NotifyResetCompleted(readyInner, readyGeneration);
    }

    private void NotifyResetCompleted(ITabletContent? readyInner, int readyGeneration)
    {
        try
        {
            RaiseChanged();
            if (readyInner is not null)
            {
                CardsPrewarmRequested?.Invoke(readyInner, readyGeneration, null);
            }
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            _logWriter("Tablet", "平板状态重置通知失败：" + ex.GetType().Name);
            throw;
        }
    }

    /// <summary>返回当前已入座角色数与所有平板累计已翻开角色本页数，供重启确认条实时展示。</summary>
    public (int SeatedCount, int UnsealedPagesCount) GetRestartSummary()
    {
        lock (_claimGate)
        {
            var seated = new HashSet<string>(StringComparer.Ordinal);
            var unsealed = 0;
            foreach (var session in _sessions.Values)
            {
                if (!string.IsNullOrEmpty(session.RoleId))
                {
                    seated.Add(session.RoleId);
                }
                if (session.OpenedPages > 0)
                {
                    unsealed += session.OpenedPages;
                }
            }
            return (seated.Count, unsealed);
        }
    }

    /// <summary>保留玩家已认领的座位与管理员身份，仅重置翻页进度、线索状态与卡面授权。</summary>
    public async Task ResetForReplayKeepingSeatsAsync()
    {
        ITabletContent? readyInner = null;
        int readyGeneration = 0;
        await _claimMutationGate.WaitAsync().ConfigureAwait(false);
        try
        {
            lock (_claimGate) { _resetPendingCount++; }
            try
            {
                await WaitForActiveCommitsAsync().ConfigureAwait(false);
                lock (_claimGate)
                {
                    readyGeneration = Interlocked.Increment(ref _contentGeneration);
                    foreach (var session in _sessions.Values)
                    {
                        session.SelectedCardId = null;
                        session.ReadingOffset = 0;
                        session.OpenedPages = 0;
                        session.Settings = session.Settings with { SourcePageNumber = 1 };
                    }

                    _cardViews.Clear();
                    Interlocked.Increment(ref _cardViewsVersion);
                    Interlocked.Increment(ref _stateVersion);
                    _cardGrants.Clear();
                    _restoredReadingProgress.Clear();
                    _allowedReadingStageByRole.Clear();
                    _globalAllowedReadingStage = 1;
                    _activeSessionId = null;
                    _startedSessionId = null;
                    var (storyState, inner) = ResolveActiveContent();
                    if (storyState == TabletStoryState.Ready && inner is not null)
                    {
                        readyInner = inner;
                    }
                }
            }
            finally
            {
                lock (_claimGate) { _resetPendingCount--; }
            }
        }
        finally { _claimMutationGate.Release(); }

        NotifyResetCompleted(readyInner, readyGeneration);
    }

    /// <summary>内容来源：合成探针或真实剧本包。</summary>
    public ITabletContent Content { get; }

    public IReadOnlyList<TabletRole> Roles => Content.Roles;

    public IReadOnlyList<TabletCatalogItem> Cards => Content.Cards;

    public bool SetCardGrant(string cardId, string roleId, bool granted)
    {
        if (string.IsNullOrWhiteSpace(cardId) || string.IsNullOrWhiteSpace(roleId))
        {
            return false;
        }

        bool persisted;
        lock (_grantPersistenceGate)
        {
            SavedGrants saved;
            (string CardId, string RoleId)[] previous;
            lock (_claimGate)
            {
            var (storyState, activeContent) = ResolveActiveContent();
            var card = activeContent?.Cards.FirstOrDefault(item =>
                string.Equals(item.CardId, cardId, StringComparison.Ordinal));
            var recipientRoleId = activeContent?.GetCardRecipientRoleId(cardId);
            if (_activeSessionId is null
                || !string.Equals(_startedSessionId, _activeSessionId, StringComparison.Ordinal)
                || storyState != TabletStoryState.Ready
                || activeContent is null
                || card is not { IsAvailable: true }
                || !activeContent.RequiresCardGrant(cardId)
                || (recipientRoleId is not null && !string.Equals(recipientRoleId, roleId, StringComparison.Ordinal))
                || activeContent.Roles.All(role => !string.Equals(role.RoleId, roleId, StringComparison.Ordinal))
                || !_sessions.Values.Any(session => string.Equals(session.RoleId, roleId, StringComparison.Ordinal)))
            {
                return false;
            }

            var key = (cardId, roleId);
            previous = _cardGrants.ToArray();
            var changed = granted ? _cardGrants.Add(key) : _cardGrants.Remove(key);

            if (!changed) return false;
            saved = new SavedGrants(_activeSessionId,
                _cardGrants.Select(g => new SavedGrant(g.CardId, g.RoleId)).ToArray());
            }
            persisted = SaveGrants(saved);
            if (!persisted)
            {
                // 没写进盘就当没授权：回退内存，免得界面显示已授权、重启后却没了。
                lock (_claimGate)
                {
                    _cardGrants.Clear();
                    foreach (var grant in previous) _cardGrants.Add(grant);
                }
            }
        }
        RaiseChanged();
        if (persisted && granted)
        {
            ITabletContent? readyContent;
            int currentGeneration;
            lock (_claimGate)
            {
                var (storyState, active) = ResolveActiveContent();
                readyContent = storyState == TabletStoryState.Ready ? active : null;
                currentGeneration = ContentGeneration;
            }

            if (readyContent is not null)
            {
                CardsPrewarmRequested?.Invoke(readyContent, currentGeneration, [cardId]);
            }
        }
        return persisted;
    }

    public bool HasCardGrant(string cardId, string roleId)
    {
        if (string.IsNullOrWhiteSpace(cardId) || string.IsNullOrWhiteSpace(roleId))
        {
            return false;
        }

        lock (_claimGate)
        {
            var (storyState, activeContent) = ResolveActiveContent();
            return storyState == TabletStoryState.Ready
                && activeContent is not null
                && activeContent.Cards.Any(card =>
                    string.Equals(card.CardId, cardId, StringComparison.Ordinal) && card.IsAvailable)
                && activeContent.RequiresCardGrant(cardId)
                && activeContent.Roles.Any(role => string.Equals(role.RoleId, roleId, StringComparison.Ordinal))
                && _cardGrants.Contains((cardId, roleId));
        }
    }

    public string? RoleIdForSession(string? sessionKey)
    {
        lock (_claimGate)
        {
            return TryGetClaimedRoleLocked(sessionKey, out var roleId) ? roleId : null;
        }
    }

    /// <summary>角色本路由所需身份、内容、书本与翻页数的一次原子快照。</summary>
    public bool TryGetRoleBookSnapshot(
        string? sessionKey,
        out TabletRole role,
        out ITabletContent activeContent,
        out RoleBookText book,
        out int openedPages,
        out TabletTaskIdentity identity,
        out string roundBinding)
    {
        role = null!;
        activeContent = null!;
        book = null!;
        identity = null!;
        roundBinding = string.Empty;
        openedPages = 0;
        lock (_claimGate)
        {
            if (string.IsNullOrEmpty(sessionKey) || !_sessions.TryGetValue(sessionKey, out var session)) return false;
            var (storyState, content) = ResolveActiveContent();
            if (storyState != TabletStoryState.Ready || content is null ||
                session.RoleId is not { } roleId ||
                !content.RoleBooks.TryGetValue(roleId, out var claimedBook) ||
                content.Roles.FirstOrDefault(candidate => string.Equals(candidate.RoleId, roleId, StringComparison.Ordinal)) is not { } claimedRole)
            {
                return false;
            }

            role = claimedRole;
            activeContent = content;
            book = claimedBook;
            identity = CaptureCurrentTaskIdentityLocked(sessionKey);
            roundBinding = session.RoundBinding;
            openedPages = session.OpenedPages;
            return true;
        }
    }

    public bool SetSessionStarted(string sessionId, bool started, string? authoritativeSessionId)
    {
        lock (_claimGate)
        {
            SyncSessionLocked(authoritativeSessionId);
            if (string.IsNullOrEmpty(sessionId) ||
                !string.Equals(sessionId, _activeSessionId, StringComparison.Ordinal)) return false;
            var alreadyMatches = started
                ? string.Equals(_startedSessionId, sessionId, StringComparison.Ordinal)
                : _startedSessionId is null;
            if (alreadyMatches) return true;
        }

        ITabletContent? prewarmContent = null;
        int prewarmGeneration = 0;
        bool result;
        lock (_grantPersistenceGate)
        {
            bool load;
            bool forget;
            int generation;
            lock (_claimGate)
            {
                SyncSessionLocked(authoritativeSessionId);
                if (string.IsNullOrEmpty(sessionId) ||
                    !string.Equals(sessionId, _activeSessionId, StringComparison.Ordinal)) return false;
                var wasStarted = string.Equals(_startedSessionId, sessionId, StringComparison.Ordinal);
                _startedSessionId = started ? sessionId : null;
                generation = ContentGeneration;
                if (started && !wasStarted)
                {
                    var (storyState, active) = ResolveActiveContent();
                    if (storyState == TabletStoryState.Ready && active is not null)
                    {
                        prewarmContent = active;
                        prewarmGeneration = generation;
                    }
                }
                // 真实包全部卡面公开，不再每次轮询读写旧授权文件。
                // 合成内容及扩展实现仍有调用方和测试覆盖，保留原契约。
                var hasGrants = Content.Cards.Any(c => Content.RequiresCardGrant(c.CardId));
                load = hasGrants && started && !wasStarted;
                forget = hasGrants && !started;
                if (!started && wasStarted) _cardGrants.Clear();
            }

            if (load)
            {
                var saved = ReadGrants(sessionId);
                lock (_claimGate)
                {
                    if (generation == ContentGeneration && _activeSessionId == sessionId && _startedSessionId == sessionId)
                    {
                        foreach (var grant in saved?.Grants ?? []) _cardGrants.Add((grant.CardId, grant.RoleId));
                    }
                }
            }
            else if (forget) ForgetGrants(sessionId);
            result = true;
        }

        if (prewarmContent is not null)
        {
            CardsPrewarmRequested?.Invoke(prewarmContent, prewarmGeneration, null);
        }

        return result;
    }

    private sealed record SavedGrant(string CardId, string RoleId);
    private sealed record SavedGrants(string SessionId, IReadOnlyList<SavedGrant> Grants);

    private SavedGrants? ReadGrants(string sessionId)
    {
        if (_grantStorePath is null || !File.Exists(_grantStorePath)) return null;
        try
        {
            var saved = JsonSerializer.Deserialize<SavedGrants>(File.ReadAllText(_grantStorePath));
            return saved?.SessionId == sessionId ? saved : null;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
        {
            RunLog.Write("Tablet", "读取专属卡授权失败，本局需重新授权：" + ex.GetType().Name);
            return null;
        }
    }

    /// <summary>写入成功返回 true；失败由调用方把内存改动回退，并对外报失败。</summary>
    private bool SaveGrants(SavedGrants saved)
    {
        if (_grantStorePath is null) return true;
        try
        {
            AtomicFileWriter.WriteAllText(_grantStorePath, JsonSerializer.Serialize(saved));
            return true;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            RunLog.Write("Tablet", "保存专属卡授权失败，本次授权未生效：" + ex.GetType().Name);
            return false;
        }
    }

    private void ForgetGrants(string sessionId)
    {
        if (_grantStorePath is null || !File.Exists(_grantStorePath))
        {
            return;
        }

        try
        {
            var saved = JsonSerializer.Deserialize<SavedGrants>(File.ReadAllText(_grantStorePath));
            if (saved is null || string.Equals(saved.SessionId, sessionId, StringComparison.Ordinal))
            {
                File.Delete(_grantStorePath);
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
        {
            RunLog.Write("Tablet", "清除旧局专属卡授权失败：" + ex.GetType().Name);
        }
    }

    public IReadOnlyList<TabletCatalogItem> CardsForSession(string? sessionKey)
    {
        lock (_claimGate)
        {
            var (storyState, activeContent) = ResolveActiveContent();
            if (storyState != TabletStoryState.Ready || activeContent is null)
            {
                return [];
            }

            var roleId = TryGetClaimedRoleLocked(sessionKey, out var claimedRoleId) ? claimedRoleId : null;
            return activeContent.Cards
                .Where(card => !activeContent.RequiresCardGrant(card.CardId)
                    || (roleId is not null && _cardGrants.Contains((card.CardId, roleId))))
                .ToArray();
        }
    }

    public bool CanReadCard(string? sessionKey, string cardId)
    {
        lock (_claimGate)
        {
            var (storyState, activeContent) = ResolveActiveContent();
            if (storyState != TabletStoryState.Ready || activeContent is null)
            {
                return false;
            }

            var card = activeContent.Cards.FirstOrDefault(item =>
                string.Equals(item.CardId, cardId, StringComparison.Ordinal));
            if (card is null || !card.IsAvailable)
            {
                return false;
            }

            if (!activeContent.RequiresCardGrant(cardId))
            {
                return true;
            }

            return TryGetClaimedRoleLocked(sessionKey, out var roleId)
                && _cardGrants.Contains((cardId, roleId));
        }
    }

    /// <summary>取一个会话；不存在时建一份空的。</summary>
    public SessionEntry Session(string key) =>
        _sessions.GetOrAdd(key, _ => new SessionEntry());

    public ReadingProgressSnapshot? ReadReadingProgress(string key)
    {
        lock (_claimGate)
        {
            if (Content is SwitchableTabletContent switching && switching.IsTransitioning
                || !_sessions.TryGetValue(key, out var session)
                || session.RoleId is not { } roleId)
            {
                return null;
            }

            var (storyState, activeContent) = ResolveActiveContent();
            if (storyState != TabletStoryState.Ready
                || activeContent is null
                || !activeContent.RoleBooks.ContainsKey(roleId))
            {
                return null;
            }

            return new ReadingProgressSnapshot(
                CaptureCurrentTaskIdentityLocked(key),
                session.ReadingOffset,
                session.Settings);
        }
    }

    public bool TryUpdateReadingProgress(
        string key,
        TabletTaskIdentity expectedIdentity,
        long characterOffset,
        int fontSize,
        string lineSpacing,
        bool focusMode,
        bool? preferText,
        int? sourcePageNumber,
        int? columns,
        out long savedOffset) =>
        TryUpdateReadingProgress(
            key,
            expectedIdentity,
            characterOffset,
            fontSize,
            lineSpacing,
            focusMode,
            preferText,
            sourcePageNumber,
            columns,
            out savedOffset,
            out _,
            out _,
            out _);

    public bool TryUpdateReadingProgress(
        string key,
        TabletTaskIdentity expectedIdentity,
        long characterOffset,
        int fontSize,
        string lineSpacing,
        bool focusMode,
        bool? preferText,
        int? sourcePageNumber,
        int? columns,
        out long savedOffset,
        out ReadingSettings savedSettings,
        out string savedSessionId,
        out string savedRoleId)
    {
        savedOffset = 0;
        savedSettings = new ReadingSettings();
        savedSessionId = string.Empty;
        savedRoleId = string.Empty;
        lock (_claimGate)
        {
            if (Content is SwitchableTabletContent switching && switching.IsTransitioning
                || !_sessions.TryGetValue(key, out var session)
                || expectedIdentity != CaptureCurrentTaskIdentityLocked(key)
                || session.RoleId is not { } roleId)
            {
                return false;
            }

            var (storyState, activeContent) = ResolveActiveContent();
            if (storyState != TabletStoryState.Ready
                || activeContent is null
                || !activeContent.RoleBooks.TryGetValue(roleId, out var book))
            {
                return false;
            }

            var nextSettings = ReadingSettings.Clamp(new ReadingSettings
            {
                FontSize = fontSize,
                LineSpacing = lineSpacing,
                FocusMode = focusMode,
                PreferText = preferText ?? session.Settings.PreferText,
                SourcePageNumber = Math.Clamp(sourcePageNumber ?? session.Settings.SourcePageNumber, 1,
                    Math.Max(1, book.SourcePageAssetIds.Count)),
                Columns = columns ?? session.Settings.Columns,
            });
            var nextOffset = Math.Max(0, characterOffset);
            if (Content is SwitchableTabletContent activeSwitch && activeSwitch.IsTransitioning
                || expectedIdentity != CaptureCurrentTaskIdentityLocked(key))
            {
                return false;
            }

            session.ReadingOffset = nextOffset;
            session.Settings = nextSettings;
            savedOffset = nextOffset;
            savedSettings = nextSettings;
            savedSessionId = expectedIdentity.SessionId;
            savedRoleId = roleId;
            if (!string.IsNullOrEmpty(savedSessionId))
            {
                _restoredReadingProgress[(savedSessionId, roleId)] = (nextOffset, nextSettings);
            }
            return true;
        }
    }

    /// <summary>从持久化存储加载整局所有角色的阅读进度到内存缓存，并应用到已认领设备。</summary>
    public async Task RestoreReadingProgressAsync(string sessionId, CancellationToken cancellationToken = default)
    {
        if (_readingProgressStore is null || string.IsNullOrWhiteSpace(sessionId))
        {
            return;
        }

        int generation;
        lock (_claimGate)
        {
            if (_resetPendingCount > 0 || Content is SwitchableTabletContent switching && switching.IsTransitioning)
            {
                return;
            }
            generation = ContentGeneration;
        }

        var persisted = await _readingProgressStore.LoadSessionReadingProgressAsync(sessionId, cancellationToken).ConfigureAwait(false);
        lock (_claimGate)
        {
            if (_resetPendingCount > 0
                || Content is SwitchableTabletContent activeSwitch && activeSwitch.IsTransitioning
                || ContentGeneration != generation)
            {
                return;
            }

            var (_, activeContent) = ResolveActiveContent();
            foreach (var (roleId, record) in persisted)
            {
                _restoredReadingProgress[(sessionId, roleId)] = (record.CharacterOffset, record.Settings);
                var maxPage = activeContent is not null && activeContent.RoleBooks.TryGetValue(roleId, out var book)
                    ? Math.Max(1, book.SourcePageAssetIds.Count)
                    : int.MaxValue;
                foreach (var session in _sessions.Values)
                {
                    if (string.Equals(session.RoleId, roleId, StringComparison.Ordinal)
                        && string.Equals(_activeSessionId, sessionId, StringComparison.Ordinal))
                    {
                        session.ReadingOffset = record.CharacterOffset;
                        session.Settings = ReadingSettings.Clamp(record.Settings with
                        {
                            SourcePageNumber = Math.Clamp(record.Settings.SourcePageNumber, 1, maxPage),
                        });
                    }
                }
            }
        }
    }

    /// <summary>将刚从存储读出的阅读进度应用到刚认领角色的设备会话。</summary>
    public void TryApplyRestoredReadingProgress(
        string key,
        string sessionId,
        string roleId,
        long expectedClaimEpoch,
        long characterOffset,
        ReadingSettings settings)
    {
        lock (_claimGate)
        {
            if (string.IsNullOrWhiteSpace(sessionId)
                || string.IsNullOrWhiteSpace(roleId)
                || _resetPendingCount > 0
                || Content is SwitchableTabletContent activeSwitch && activeSwitch.IsTransitioning)
            {
                return;
            }

            if (!_sessions.TryGetValue(key, out var session)
                || !string.Equals(session.RoleId, roleId, StringComparison.Ordinal)
                || session.ClaimEpoch != expectedClaimEpoch)
            {
                return;
            }

            var safeOffset = Math.Max(0, characterOffset);
            var clamped = ReadingSettings.Clamp(settings);
            _restoredReadingProgress[(sessionId, roleId)] = (safeOffset, clamped);

            var (_, activeContent) = ResolveActiveContent();
            var maxPage = activeContent is not null && activeContent.RoleBooks.TryGetValue(roleId, out var book)
                ? Math.Max(1, book.SourcePageAssetIds.Count)
                : int.MaxValue;
            session.ReadingOffset = safeOffset;
            session.Settings = ReadingSettings.Clamp(clamped with
            {
                SourcePageNumber = Math.Clamp(clamped.SourcePageNumber, 1, maxPage),
            });
        }
    }

    /// <summary>已被别人认领的角色 ID 集合。</summary>
    public IReadOnlyList<string> ClaimedRoles
    {
        get
        {
            lock (_claimGate)
            {
                return _sessions.Values
                    .Select(s => s.RoleId)
                    .Where(id => id is not null)
                    .Select(id => id!)
                    .Distinct(StringComparer.Ordinal)
                    .ToArray();
            }
        }
    }

    public enum ClaimResult { Claimed, NotFound, Taken }

    /// <summary>
    /// 认领了某个角色的设备（设备标识 + 当时身份快照），供定向私聊推送使用。
    ///
    /// 在认领锁内一次性取出，不在锁外分开读角色与设备；锁内不读盘、不发网络请求。
    /// </summary>
    public IReadOnlyList<(string DeviceKey, TabletTaskIdentity Identity)> DevicesForRole(string roleId)
    {
        if (string.IsNullOrWhiteSpace(roleId)) return [];
        lock (_claimGate)
        {
            var targets = new List<(string DeviceKey, TabletTaskIdentity Identity)>();
            foreach (var pair in _sessions)
            {
                if (!string.Equals(pair.Value.RoleId, roleId, StringComparison.Ordinal)) continue;
                targets.Add((pair.Key, CaptureCurrentTaskIdentityLocked(pair.Key)));
            }

            return targets;
        }
    }

    /// <summary>认领角色：锁内校验剧本 Ready 与角色存在；被别人抢先认领时返回 Taken。</summary>
    private (TabletStoryState StoryState, ITabletContent? Content) ResolveActiveContent()
    {
        if (Content is SwitchableTabletContent switchable)
        {
            var snap = switchable.Snapshot;
            return (snap.State, snap.Inner);
        }

        return (Content.StoryState, Content);
    }

    // A hold drives only the PC lighting. It never grants access or participates in arbitration.
    private static readonly TimeSpan SeatHoldLifetime = TimeSpan.FromMilliseconds(2250);
    public IReadOnlyList<string> HeldSeats
    {
        get
        {
            lock (_claimGate)
            {
                var now = _timeProvider.GetUtcNow();
                return _sessions.Values.Where(s => s.SeatHold is { } h && h.Expires > now)
                    .Select(s => s.SeatHold!.Value.Role).Distinct(StringComparer.Ordinal).ToArray();
            }
        }
    }

    public int NotifySeatHold(string key, string liveId, string roleId, bool active, string token)
    {
        DateTimeOffset expires;
        lock (_claimGate)
        {
            if (!_sessions.TryGetValue(key, out var device) || device.CredentialHash is null ||
                CaptureJoinedContent(key, liveId, true).Content is not { } current) return 403;
            if (token.Length is < 8 or > 48 || !token.All(char.IsAsciiLetterOrDigit) ||
                !current.Roles.Any(r => r.RoleId == roleId)) return 400;
            var now = _timeProvider.GetUtcNow();
            expires = now + SeatHoldLifetime;
            if (active)
            {
                if (now - device.LastSeatHold < TimeSpan.FromMilliseconds(180)) return 429;
                device.LastSeatHold = now;
                if (device.RoleId is not null || _sessions.Values.Any(s => s.RoleId == roleId)) return 409;
                if (device.LastSeatRelease == token) return 200;
                device.SeatHold = (roleId, token, expires);
            }
            else
            {
                device.LastSeatRelease = token;
                if (device.SeatHold is not { } h || h.Token != token || h.Role != roleId) return 200;
                device.SeatHold = null;
            }
        }
        if (active) _ = ExpireSeatHoldAsync(key, token, expires);
        TabletSessions.RaiseChanged();
        return 200;
    }

    private async Task ExpireSeatHoldAsync(string key, string token, DateTimeOffset expires)
    {
        await Task.Delay(SeatHoldLifetime, _timeProvider).ConfigureAwait(false);
        lock (_claimGate)
        {
            if (!_sessions.TryGetValue(key, out var device) ||
                device.SeatHold is not { } hold || hold.Token != token || hold.Expires != expires) return;
            device.SeatHold = null;
        }
        TabletSessions.RaiseChanged();
    }

    // A confirmation is valid for this viewer, session, role and uninterrupted absence only.
    // Called under _claimGate both when showing the offer and when consuming it.
    private string? TakeoverTokenLocked(string? viewer, string? liveId, SessionEntry owner, DateTimeOffset now)
    {
        if (viewer is null || liveId is null || owner.RoleId is null || owner.CredentialHash is null
            || now - owner.LastSeen <= PresenceTimeout
            || !_sessions.TryGetValue(viewer, out var candidate)
            || candidate.RoleId is not null || candidate.CredentialHash is null
            || CaptureJoinedContent(viewer, liveId, true).Content is null
            || owner.JoinedIdentity != candidate.JoinedIdentity) return null;

        owner.OfflineNonce ??= Guid.NewGuid().ToString("N");
        return HashCredential($"{owner.OfflineNonce}:{viewer}:{liveId}");
    }

    public ClaimResult TryClaimDetailed(string key, string? roleId, string? takeoverToken = null,
        string? liveId = null, LocalDm.Core.Domain.Session? savedSession = null)
    {
        _claimMutationGate.Wait();
        try
        {
            lock (_claimGate)
            {
                var (storyState, activeContent) = ResolveActiveContent();
                if (activeContent is null
                    || storyState != TabletStoryState.Ready
                    || string.IsNullOrEmpty(roleId)
                    || activeContent.Roles.All(r => r.RoleId != roleId))
                {
                    return ClaimResult.NotFound;
                }

                var session = Session(key);
                if (takeoverToken is null && session.RoleId == roleId) return ClaimResult.Claimed;
                var owner = _sessions.Values.FirstOrDefault(s => s.RoleId == roleId);
                long offset = 0;
                int openedPages = 0, page = 1;
                ReadingSettings? restoredSettings = null;
                if (takeoverToken is not null)
                {
                    // A stale confirmation must never turn into an ordinary claim, even after a PC release.
                    if (owner is null || TakeoverTokenLocked(key, liveId, owner, _timeProvider.GetUtcNow()) != takeoverToken)
                        return ClaimResult.Taken;

                    offset = owner.ReadingOffset;
                    openedPages = owner.OpenedPages;
                    page = owner.Settings.SourcePageNumber;
                    restoredSettings = owner.Settings;
                    ReleaseRoleLocked(roleId);
                    owner.TakenOverRoleId = roleId;
                }
                else if (owner is not null)
                {
                    LocalDm.Core.Diagnostics.RunLog.Write("Tablet", $"设备 {Short(key)} 想认领 {roleId}，已被占用");
                    return ClaimResult.Taken;
                }
                else
                {
                    if (activeContent is PackageTabletContent package && savedSession is not null &&
                        !string.IsNullOrEmpty(liveId) && savedSession.SessionId == liveId)
                    {
                        // 正常续局从同局、同版本、本人账本还原；换机接管仍优先保留原机的阅读位置。
                        openedPages = package.RestoredOpenedPages(savedSession, roleId);
                        page = Math.Max(1, openedPages);
                    }

                    if (!string.IsNullOrEmpty(liveId)
                        && _restoredReadingProgress.TryGetValue((liveId, roleId), out var persisted))
                    {
                        offset = persisted.Offset;
                        var maxPage = activeContent.RoleBooks.TryGetValue(roleId, out var book)
                            ? Math.Max(1, book.SourcePageAssetIds.Count)
                            : int.MaxValue;
                        page = Math.Clamp(persisted.Settings.SourcePageNumber, 1, maxPage);
                        restoredSettings = ReadingSettings.Clamp(persisted.Settings with { SourcePageNumber = page });
                    }
                }

                foreach (var other in _sessions.Values)
                    if (other == session || other.SeatHold?.Role == roleId) other.SeatHold = null;
                session.RoleId = roleId;
                session.TakenOverRoleId = null;
                session.SelectedCardId = null;
                session.ReadingOffset = offset;
                session.OpenedPages = openedPages;
                session.Settings = restoredSettings ?? (session.Settings with { SourcePageNumber = page });
                ClearRoleBoundAvatar(session);
                Interlocked.Increment(ref _stateVersion);
                LocalDm.Core.Diagnostics.RunLog.Write("Tablet", $"设备 {Short(key)} 认领 {roleId}");
                return ClaimResult.Claimed;
            }
        }
        finally { _claimMutationGate.Release(); }
    }

    /// <summary>认领角色：被别人抢先认领时返回 false，界面提示重选。</summary>
    public bool TryClaim(string key, string roleId) =>
        TryClaimDetailed(key, roleId) == ClaimResult.Claimed;

    public void Release(string key)
    {
        _claimMutationGate.Wait();
        try
        {
            lock (_claimGate)
            {
                ReleaseLocked(key, Session(key));
                Interlocked.Increment(ref _stateVersion);
            }
        }
        finally { _claimMutationGate.Release(); }
    }

    private static void ReleaseLocked(string key, SessionEntry session)
    {
        if (session.RoleId is { } held)
        {
            LocalDm.Core.Diagnostics.RunLog.Write("Tablet", $"设备 {Short(key)} 放开 {held}");
        }

        session.RoleId = null;
        session.SelectedCardId = null;
        session.ReadingOffset = 0;
        session.OpenedPages = 0;
        session.Settings = session.Settings with { SourcePageNumber = 1 };
        ClearRoleBoundAvatar(session);
    }

    private static void ClearRoleBoundAvatar(SessionEntry session)
    {
        if (session.AvatarToken is not null && session.AvatarToken.StartsWith("role:", StringComparison.Ordinal))
        {
            session.AvatarToken = null;
        }
    }

    public int ValidateAvatarUploadEligible(string key, string liveId)
    {
        lock (_claimGate)
        {
            if (!_sessions.TryGetValue(key, out var device) || device.CredentialHash is null ||
                CaptureJoinedContent(key, liveId, true).Content is null || string.IsNullOrEmpty(device.RoleId))
            {
                return 403;
            }
            return 200;
        }
    }

    public int SetSessionAvatarBuiltin(string key, string liveId, string? kind, string? roleId) =>
        SetSessionAvatarBuiltin(key, liveId, kind, roleId, id: null);

    public int SetSessionAvatarBuiltin(string key, string liveId, string? kind, string? roleId, string? id)
    {
        lock (_claimGate)
        {
            if (!_sessions.TryGetValue(key, out var device) || device.CredentialHash is null ||
                CaptureJoinedContent(key, liveId, true).Content is not { } current || string.IsNullOrEmpty(device.RoleId))
            {
                return 403;
            }

            if (string.Equals(kind, "default", StringComparison.Ordinal) ||
                string.Equals(kind, "none", StringComparison.Ordinal))
            {
                device.AvatarToken = null;
                device.AvatarPhotoBytes = null;
                Interlocked.Increment(ref _stateVersion);
                return 200;
            }

            if (string.Equals(kind, "codex", StringComparison.Ordinal))
            {
                device.AvatarToken = "codex";
                device.AvatarPhotoBytes = null;
                Interlocked.Increment(ref _stateVersion);
                return 200;
            }

            if (string.Equals(kind, "mbti", StringComparison.Ordinal))
            {
                if (!IsValidMbtiAvatarId(id))
                {
                    return 400;
                }

                device.AvatarToken = "mbti:" + id;
                device.AvatarPhotoBytes = null;
                Interlocked.Increment(ref _stateVersion);
                return 200;
            }

            if (string.Equals(kind, "role", StringComparison.Ordinal))
            {
                if (string.IsNullOrEmpty(roleId) || !current.Roles.Any(r => r.RoleId == roleId))
                {
                    return 400;
                }

                device.AvatarToken = "role:" + roleId;
                device.AvatarPhotoBytes = null;
                Interlocked.Increment(ref _stateVersion);
                return 200;
            }

            return 400;
        }
    }

    private static bool IsValidMbtiAvatarId(string? id) =>
        !string.IsNullOrEmpty(id)
        && System.Text.RegularExpressions.Regex.IsMatch(
            id,
            @"\A[EI][NS][TF][JP]-[mf]\z",
            System.Text.RegularExpressions.RegexOptions.CultureInvariant);

    public int SetSessionAvatarPhoto(string key, string liveId, byte[] jpegBytes, string sha256)
    {
        lock (_claimGate)
        {
            if (!_sessions.TryGetValue(key, out var device) || device.CredentialHash is null ||
                CaptureJoinedContent(key, liveId, true).Content is null || string.IsNullOrEmpty(device.RoleId))
            {
                return 403;
            }

            device.AvatarToken = sha256;
            device.AvatarPhotoBytes = jpegBytes;
            Interlocked.Increment(ref _stateVersion);
            return 200;
        }
    }

    public byte[]? GetSessionAvatarPhoto(string sha256)
    {
        if (string.IsNullOrEmpty(sha256)) return null;
        lock (_claimGate)
        {
            foreach (var session in _sessions.Values)
            {
                if (!string.IsNullOrEmpty(session.RoleId)
                    && string.Equals(session.AvatarToken, sha256, StringComparison.Ordinal)
                    && session.AvatarPhotoBytes is { Length: > 0 } bytes)
                {
                    return bytes;
                }
            }
            return null;
        }
    }

    public IReadOnlyDictionary<string, string> GetClaimedAvatarsSnapshot()
    {
        lock (_claimGate)
        {
            var result = new Dictionary<string, string>(StringComparer.Ordinal);
            foreach (var session in _sessions.Values)
            {
                if (!string.IsNullOrEmpty(session.RoleId) && !string.IsNullOrEmpty(session.AvatarToken))
                {
                    result[session.RoleId] = session.AvatarToken;
                }
            }
            return result;
        }
    }

    /// <summary>
    /// 若已有人入座，开局时必须有一台在线且已入座的管理员平板。已开始的对局不依赖在线状态。
    /// </summary>
    public bool CanStartWithSeats
    {
        get
        {
            lock (_claimGate)
            {
                var now = _timeProvider.GetUtcNow();
                return !_sessions.Values.Any(s => s.RoleId is not null)
                    || _sessions.Any(pair => pair.Value.RoleId is not null
                        && now - pair.Value.LastSeen <= PresenceTimeout && IsAdmin(pair.Key));
            }
        }
    }

    /// <summary>
    /// 已认领角色的管理员列表。
    /// </summary>
    public IReadOnlyList<string> AdminRoles
    {
        get
        {
            lock (_claimGate)
            {
                return _sessions
                    .Where(s => IsAdmin(s.Key) && s.Value.RoleId is not null)
                    .Select(s => s.Value.RoleId!)
                    .Distinct(StringComparer.Ordinal)
                    .ToArray();
            }
        }
    }

    public int AdminCount
    {
        get
        {
            lock (_claimGate)
            {
                return _adminCredentials.Count;
            }
        }
    }

    public bool IsAdmin(string? key)
    {
        if (string.IsNullOrEmpty(key))
        {
            return false;
        }

        lock (_claimGate)
        {
            var identity = HashCredential(key);
            if (!_adminCredentials.TryGetValue(identity, out var saved))
            {
                return false;
            }

            return _sessions.TryGetValue(key, out var session)
                && session.CredentialHash is not null
                && FixedTimeHexEquals(saved, session.CredentialHash);
        }
    }

    public sealed record ConnectedDevice(
        string Id,
        string Label,
        bool IsAdmin,
        bool IsSelf,
        string RoleName = "还没选角色",
        bool Online = true, string? RoleId = null, string? TakeoverToken = null, string? TakenOverRoleId = null,
        int? LastSeenSecondsAgo = null, int? TakeoverAvailableInSeconds = null);
    private static readonly TimeSpan PresenceTimeout = TimeSpan.FromSeconds(45);

    private static (int LastSeenSecondsAgo, bool Online, int TakeoverAvailableInSeconds) ComputePresence(
        DateTimeOffset lastSeen,
        DateTimeOffset now)
    {
        var elapsed = now - lastSeen;
        if (elapsed < TimeSpan.Zero) elapsed = TimeSpan.Zero;
        var lastSeenSecondsAgo = (int)Math.Floor(elapsed.TotalSeconds);
        var online = elapsed <= PresenceTimeout;
        var takeoverAvailableInSeconds = online
            ? Math.Max(1, (int)Math.Ceiling((PresenceTimeout - elapsed).TotalSeconds))
            : 0;
        return (lastSeenSecondsAgo, online, takeoverAvailableInSeconds);
    }

    /// <summary>查询某角色当前被另一台设备占用时的在线距今秒数与预计可接管倒计时秒数。</summary>
    public bool TryGetSeatOccupancy(string? roleId, string? viewerKey, out int lastSeenSecondsAgo, out int takeoverAvailableInSeconds)
    {
        lastSeenSecondsAgo = 0;
        takeoverAvailableInSeconds = 0;
        if (string.IsNullOrEmpty(roleId)) return false;

        lock (_claimGate)
        {
            var owner = _sessions.FirstOrDefault(pair =>
                string.Equals(pair.Value.RoleId, roleId, StringComparison.Ordinal)
                && !string.Equals(pair.Key, viewerKey, StringComparison.Ordinal));
            if (owner.Key is null || owner.Value.CredentialHash is null) return false;

            var (seenAgo, _, retryAfter) = ComputePresence(owner.Value.LastSeen, _timeProvider.GetUtcNow());
            lastSeenSecondsAgo = seenAgo;
            takeoverAvailableInSeconds = retryAfter;
            return true;
        }
    }

    public void TouchDevice(string key)
    {
        bool changed;
        lock (_claimGate)
        {
            if (!_sessions.TryGetValue(key, out var entry) || entry.CredentialHash is null) return;
            var now = _timeProvider.GetUtcNow();
            changed = now - entry.LastSeen > PresenceTimeout;
            entry.LastSeen = now;
            entry.OfflineNonce = null;
        }
        if (changed) RaiseChanged();
    }

    public IReadOnlyList<ConnectedDevice> ConnectedDevices(string? self = null, string? liveId = null)
    {
        lock (_claimGate)
        {
            var now = _timeProvider.GetUtcNow();
            ReclaimExpiredTemporarySessionsLocked(now);
            var roles = Content.Roles.ToDictionary(r => r.RoleId, r => r.DisplayName, StringComparer.Ordinal);
            return _sessions.Where(pair => pair.Value.CredentialHash is not null
                    && (pair.Value.TakenOverRoleId is null || now - pair.Value.LastSeen <= PresenceTimeout || IsAdmin(pair.Key)))
                .OrderBy(pair => pair.Key, StringComparer.Ordinal)
                .Select(pair =>
                {
                    var roleName = pair.Value.RoleId is { Length: > 0 } rid && roles.TryGetValue(rid, out var name)
                        ? name
                        : "还没选角色";
                    var (lastSeenSecondsAgo, online, takeoverInSeconds) = ComputePresence(pair.Value.LastSeen, now);
                    var isSelf = pair.Key == self;
                    int? takeoverAvailableInSeconds = !isSelf && pair.Value.RoleId is { Length: > 0 }
                        ? takeoverInSeconds
                        : null;
                    return new ConnectedDevice(
                        HashCredential(pair.Key),
                        "平板 " + Short(pair.Key),
                        IsAdmin(pair.Key),
                        isSelf,
                        roleName,
                        online, pair.Value.RoleId,
                        online ? null : TakeoverTokenLocked(self, liveId, pair.Value, now),
                        isSelf ? pair.Value.TakenOverRoleId : null,
                        lastSeenSecondsAgo,
                        takeoverAvailableInSeconds);
                })
                .ToArray();
        }
    }

    /// <summary>设置或撤销指定设备的管理员权限；授予时要求目标设备在线，撤销离线管理员随时允许且不影响其他管理员。</summary>
    public bool SetDeviceAdmin(string targetId, bool isAdmin, string? callerKey = null, TabletTaskIdentity? identity = null) =>
        SetDeviceAdmin(targetId, isAdmin, callerKey, identity, out _);

    /// <summary>同上，并告知调用方失败是因为被拒绝还是写盘失败。</summary>
    public bool SetDeviceAdmin(string targetId, bool isAdmin, string? callerKey, TabletTaskIdentity? identity,
        out AdminChangeFailure failure)
    {
        failure = AdminChangeFailure.Rejected;
        if (string.IsNullOrWhiteSpace(targetId)) return false;
        bool persisted;
        lock (_adminPersistenceGate)
        {
            Dictionary<string, string> snapshot;
            Dictionary<string, string> previous;
            lock (_claimGate)
            {
                if (identity is not null && (callerKey is null || !IsAdministrativeIdentityCurrent(identity, callerKey))) return false;
                var target = _sessions.FirstOrDefault(pair => HashCredential(pair.Key) == targetId);
                if (isAdmin)
                {
                    if (target.Key is null || target.Value.CredentialHash is null ||
                        _timeProvider.GetUtcNow() - target.Value.LastSeen > PresenceTimeout) return false;
                }
                else
                {
                    if ((target.Key is null || target.Value.CredentialHash is null)
                        && !_adminCredentials.ContainsKey(targetId))
                    {
                        return false;
                    }
                }
                previous = new Dictionary<string, string>(_adminCredentials, StringComparer.Ordinal);
                if (isAdmin) _adminCredentials[targetId] = target.Value.CredentialHash!;
                else _adminCredentials.Remove(targetId);
                snapshot = new Dictionary<string, string>(_adminCredentials, StringComparer.Ordinal);
            }
            persisted = CommitAdmins(snapshot, previous);
        }
        if (!persisted)
        {
            failure = AdminChangeFailure.NotPersisted;
            RaiseChanged();
            return false;
        }
        failure = AdminChangeFailure.None;
        RunLog.Write("Tablet", isAdmin ? $"授权平板管理员：{targetId}" : $"撤销平板管理员：{targetId}");
        RaiseChanged();
        return true;
    }

    /// <summary>由 PC 宿主生成一个短时有效的 6 位数字管理员接管码，供备用平板在原管理员断电离线时原子接管权限。</summary>
    public AdminTakeoverPinInfo GenerateAdminTakeoverPin(TimeSpan? lifetime = null)
    {
        var pin = RandomNumberGenerator.GetInt32(0, 1_000_000).ToString("D6", CultureInfo.InvariantCulture);
        var ttl = lifetime is { Ticks: > 0 } ? lifetime.Value : DefaultAdminTakeoverPinLifetime;
        var now = _timeProvider.GetUtcNow();
        var expiresAt = now + ttl;
        lock (_claimGate)
        {
            _adminTakeoverPinHash = HashCredential("admin-takeover-pin:" + pin);
            _adminTakeoverPinExpiresAt = expiresAt;
            _adminTakeoverPinFailures = 0;
            _adminTakeoverPinLockedOut = false;
        }
        RunLog.Write("Tablet", "生成动态管理员接管码");
        RaiseChanged();
        return new AdminTakeoverPinInfo(pin, now, expiresAt, MaxAdminTakeoverPinFailures);
    }

    /// <summary>撤销当前管理员接管码并清除锁定状态。</summary>
    public void RevokeAdminTakeoverPin()
    {
        lock (_claimGate)
        {
            _adminTakeoverPinHash = null;
            _adminTakeoverPinExpiresAt = default;
            _adminTakeoverPinFailures = 0;
            _adminTakeoverPinLockedOut = false;
        }
        RaiseChanged();
    }

    /// <summary>查询当前动态管理员接管码的状态（不包含明文接管码）。</summary>
    public AdminTakeoverPinStatus GetAdminTakeoverPinStatus()
    {
        lock (_claimGate)
        {
            var now = _timeProvider.GetUtcNow();
            var active = _adminTakeoverPinHash is not null && !_adminTakeoverPinLockedOut && now <= _adminTakeoverPinExpiresAt;
            var remaining = _adminTakeoverPinLockedOut
                ? 0
                : Math.Max(0, MaxAdminTakeoverPinFailures - _adminTakeoverPinFailures);
            return new AdminTakeoverPinStatus(
                active,
                active ? _adminTakeoverPinExpiresAt : null,
                _adminTakeoverPinFailures,
                remaining,
                _adminTakeoverPinLockedOut);
        }
    }

    /// <summary>
    /// 备用平板提交 6 位动态接管码：校验有效期与连续失败锁定（5 次锁定），
    /// 校验通过后原子授予当前设备管理员权限并撤销原有管理员凭据（不改动 PC 倒计时与口播游标）。
    /// </summary>
    public AdminTakeoverResult TryTakeoverAdminWithPin(string? deviceKey, string? pin)
    {
        if (string.IsNullOrWhiteSpace(deviceKey))
        {
            return new AdminTakeoverResult(AdminTakeoverStatus.InvalidDevice);
        }

        string? newAdminId = null;
        bool persisted;
        AdminTakeoverResult? earlyNotifyResult = null;
        lock (_adminPersistenceGate)
        {
            Dictionary<string, string> snapshot;
            Dictionary<string, string> previous;
            lock (_claimGate)
            {
                if (!_sessions.TryGetValue(deviceKey, out var session) || session.CredentialHash is null)
                {
                    return new AdminTakeoverResult(AdminTakeoverStatus.InvalidDevice);
                }

                if (_adminTakeoverPinLockedOut)
                {
                    return new AdminTakeoverResult(AdminTakeoverStatus.LockedOut, 0);
                }

                if (_adminTakeoverPinHash is null)
                {
                    return new AdminTakeoverResult(AdminTakeoverStatus.NotActive, 0);
                }

                var now = _timeProvider.GetUtcNow();
                if (now > _adminTakeoverPinExpiresAt)
                {
                    _adminTakeoverPinHash = null;
                    earlyNotifyResult = new AdminTakeoverResult(AdminTakeoverStatus.Expired, 0);
                    snapshot = [];
                    previous = [];
                }
                else
                {
                    var normalizedPin = pin?.Trim() ?? string.Empty;
                    var validFormat = normalizedPin.Length == 6 && normalizedPin.All(char.IsAsciiDigit);
                    var matched = validFormat
                        && FixedTimeHexEquals(_adminTakeoverPinHash, HashCredential("admin-takeover-pin:" + normalizedPin));
                    if (!matched)
                    {
                        _adminTakeoverPinFailures++;
                        if (_adminTakeoverPinFailures >= MaxAdminTakeoverPinFailures)
                        {
                            _adminTakeoverPinLockedOut = true;
                            _adminTakeoverPinHash = null;
                            RunLog.Write("Tablet", "动态管理员接管码连续错误达上限，已锁定");
                            earlyNotifyResult = new AdminTakeoverResult(AdminTakeoverStatus.LockedOut, 0);
                        }
                        else
                        {
                            earlyNotifyResult = new AdminTakeoverResult(
                                AdminTakeoverStatus.InvalidPin,
                                MaxAdminTakeoverPinFailures - _adminTakeoverPinFailures);
                        }

                        snapshot = [];
                        previous = [];
                    }
                    else
                    {
                        previous = new Dictionary<string, string>(_adminCredentials, StringComparer.Ordinal);
                        newAdminId = HashCredential(deviceKey);
                        _adminCredentials.Clear();
                        _adminCredentials[newAdminId] = session.CredentialHash;
                        session.LastSeen = now;
                        session.OfflineNonce = null;
                        snapshot = new Dictionary<string, string>(_adminCredentials, StringComparer.Ordinal);
                    }
                }
            }

            if (earlyNotifyResult is not null)
            {
                persisted = false;
            }
            else
            {
                persisted = CommitAdmins(snapshot, previous);
                if (persisted)
                {
                    lock (_claimGate)
                    {
                        _adminTakeoverPinHash = null;
                        _adminTakeoverPinExpiresAt = default;
                        _adminTakeoverPinFailures = 0;
                        _adminTakeoverPinLockedOut = false;
                    }
                }
            }
        }

        if (earlyNotifyResult is not null)
        {
            RaiseChanged();
            return earlyNotifyResult;
        }

        if (!persisted)
        {
            RaiseChanged();
            return new AdminTakeoverResult(AdminTakeoverStatus.NotPersisted);
        }

        RunLog.Write("Tablet", $"通过动态接管码移交管理员：{newAdminId}");
        RaiseChanged();
        return new AdminTakeoverResult(AdminTakeoverStatus.Succeeded);
    }

    public bool SetRoleAdmin(string roleId, bool isAdmin)
    {
        if (string.IsNullOrWhiteSpace(roleId)) return false;
        bool persisted;
        lock (_adminPersistenceGate)
        {
            Dictionary<string, string> snapshot;
            Dictionary<string, string> previous;
            lock (_claimGate)
            {
                var matched = false;
                foreach (var (key, session) in _sessions)
                {
                    if (!string.Equals(session.RoleId, roleId, StringComparison.Ordinal)) continue;
                    matched = true;
                    if (isAdmin && session.CredentialHash is null) return false;
                }
                if (!matched) return false;
                previous = new Dictionary<string, string>(_adminCredentials, StringComparer.Ordinal);
                foreach (var (key, session) in _sessions)
                {
                    if (!string.Equals(session.RoleId, roleId, StringComparison.Ordinal)) continue;
                    var identity = HashCredential(key);
                    if (isAdmin) _adminCredentials[identity] = session.CredentialHash!;
                    else _adminCredentials.Remove(identity);
                }
                snapshot = new Dictionary<string, string>(_adminCredentials, StringComparer.Ordinal);
            }
            persisted = CommitAdmins(snapshot, previous);
        }
        if (!persisted)
        {
            RaiseChanged();
            return false;
        }
        RunLog.Write("Tablet", isAdmin ? $"授权平板管理员：{roleId}" : $"撤销平板管理员：{roleId}");
        RaiseChanged();
        return true;
    }

    public bool ClearAdmins()
    {
        bool persisted;
        lock (_adminPersistenceGate)
        {
            Dictionary<string, string> snapshot;
            Dictionary<string, string> previous;
            lock (_claimGate)
            {
                if (_adminCredentials.Count == 0) return false;
                previous = new Dictionary<string, string>(_adminCredentials, StringComparer.Ordinal);
                _adminCredentials.Clear();
                snapshot = new Dictionary<string, string>(_adminCredentials, StringComparer.Ordinal);
            }
            persisted = CommitAdmins(snapshot, previous);
        }
        if (!persisted)
        {
            RaiseChanged();
            return false;
        }
        RunLog.Write("Tablet", "撤销全部平板管理员");
        RaiseChanged();
        return true;
    }

    private static string HashCredential(string value) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value)));

    private static bool IsSha256Hex(string value) =>
        value.Length == 64 && value.All(static c => (c >= '0' && c <= '9') || (c >= 'A' && c <= 'F') || (c >= 'a' && c <= 'f'));

    private static bool FixedTimeHexEquals(string left, string right) =>
        left.Length == right.Length &&
        CryptographicOperations.FixedTimeEquals(Encoding.ASCII.GetBytes(left), Encoding.ASCII.GetBytes(right));

    private void LoadAdmins()
    {
        if (_adminStorePath is null || !File.Exists(_adminStorePath))
        {
            return;
        }

        try
        {
            var saved = JsonSerializer.Deserialize<Dictionary<string, string>>(File.ReadAllText(_adminStorePath));
            if (saved is null) return;
            foreach (var (key, value) in saved)
            {
                if (IsSha256Hex(key) && IsSha256Hex(value))
                {
                    _adminCredentials[key] = value.ToUpperInvariant();
                }
            }
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException or JsonException)
        {
            RunLog.Write("Tablet", "读取平板管理员授权失败：" + ex.GetType().Name);
        }
    }

    /// <summary>写入成功返回 true；失败由调用方把管理员表回退，并对外报失败。</summary>
    private bool SaveAdmins(Dictionary<string, string> snapshot)
    {
        if (_adminStorePath is null) return true;
        try
        {
            var payload = JsonSerializer.Serialize(snapshot);
            AtomicFileWriter.WriteWith(_adminStorePath, temporary => _writeAdminFile(temporary, payload));
            return true;
        }
        catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
        {
            RunLog.Write("Tablet", "保存平板管理员授权失败，本次操作未生效：" + ex.GetType().Name);
            return false;
        }
    }

    /// <summary>落盘失败就把管理员表恢复成 previous，让「返回成功」等价于「已写进盘」。</summary>
    private bool CommitAdmins(Dictionary<string, string> snapshot, Dictionary<string, string> previous)
    {
        if (SaveAdmins(snapshot)) return true;
        lock (_claimGate)
        {
            _adminCredentials.Clear();
            foreach (var pair in previous) _adminCredentials[pair.Key] = pair.Value;
        }
        return false;
    }

    public bool AuthenticateDevice(string key, string? secret)
    {
        string? credential;
        if (key.StartsWith("app-", StringComparison.Ordinal))
        {
            if (string.IsNullOrEmpty(secret))
            {
                credential = null;
            }
            else if (secret is { Length: >= 32 and <= 128 } && secret.All(char.IsAsciiLetterOrDigit))
            {
                credential = HashCredential(secret);
            }
            else
            {
                return false;
            }
        }
        else
        {
            credential = HashCredential(key);
        }

        lock (_claimGate)
        {
            var identity = HashCredential(key);
            if (_adminCredentials.TryGetValue(identity, out var saved) &&
                (credential is null || !FixedTimeHexEquals(saved, credential)))
            {
                return false;
            }

            var session = Session(key);
            if (session.CredentialHash is not null &&
                (credential is null || !FixedTimeHexEquals(session.CredentialHash, credential)))
            {
                return false;
            }

            if (credential is not null)
            {
                session.CredentialHash = credential;
            }

            session.LastSeen = _timeProvider.GetUtcNow();
            session.OfflineNonce = null;
            return true;
        }
    }

    private void ReclaimExpiredTemporarySessionsLocked(DateTimeOffset now)
    {
        foreach (var (key, session) in _sessions)
        {
            if (session.CredentialHash is null
                || now - session.LastSeen <= PresenceTimeout
                || session.RoleId is not null
                // Keep the device credential and private notice until it rejoins or this game ends.
                || session.TakenOverRoleId is not null
                || _adminCredentials.ContainsKey(HashCredential(key)))
            {
                continue;
            }

            _sessions.TryRemove(key, out _);
        }
    }

    public void ReleaseRole(string roleId)
    {
        LocalDm.Core.Diagnostics.RunLog.Write("Tablet", $"电脑上释放 {roleId}");
        _claimMutationGate.Wait();
        try
        {
            ReleaseRoleLocked(roleId);
        }
        finally { _claimMutationGate.Release(); }
    }

    public async Task ReleaseRoleAsync(string roleId)
    {
        LocalDm.Core.Diagnostics.RunLog.Write("Tablet", $"电脑上释放 {roleId}");
        await _claimMutationGate.WaitAsync().ConfigureAwait(false);
        try
        {
            ReleaseRoleLocked(roleId);
        }
        finally { _claimMutationGate.Release(); }
    }

    private void ReleaseRoleLocked(string roleId)
    {
        lock (_claimGate)
        {
            foreach (var (key, session) in _sessions)
            {
                if (string.Equals(session.RoleId, roleId, StringComparison.Ordinal))
                {
                    ReleaseLocked(key, session);
                }
            }
        }
    }

    private readonly Dictionary<string, int> _allowedReadingStageByRole = new(StringComparer.Ordinal);
    private int _globalAllowedReadingStage = 1;

    /// <summary>获取角色当前允许拆封到的阅读阶段序号（1 起）。</summary>
    public int GetAllowedReadingStageIndex(string roleId)
    {
        lock (_claimGate)
        {
            return GetAllowedReadingStageIndexLocked(roleId);
        }
    }

    /// <summary>主持人/流程放行指定角色至目标阅读阶段（单调递增，不可回退）。</summary>
    public void ReleaseReadingStage(string roleId, int stageIndex)
    {
        if (string.IsNullOrWhiteSpace(roleId) || stageIndex < 1)
        {
            return;
        }

        lock (_claimGate)
        {
            var current = GetAllowedReadingStageIndexLocked(roleId);
            if (stageIndex > current)
            {
                _allowedReadingStageByRole[roleId] = stageIndex;
                Interlocked.Increment(ref _stateVersion);
            }
        }
    }

    /// <summary>主持人/流程放行全部角色至目标阅读阶段（单调递增）。</summary>
    public void ReleaseReadingStageForAll(int stageIndex)
    {
        if (stageIndex < 1)
        {
            return;
        }

        lock (_claimGate)
        {
            if (stageIndex > _globalAllowedReadingStage)
            {
                _globalAllowedReadingStage = stageIndex;
                Interlocked.Increment(ref _stateVersion);
            }
        }
    }

    /// <summary>主持人/流程放行全部角色进入下一阅读阶段（单调递增），返回放行后的全局阶段序号。</summary>
    public int ReleaseNextReadingStageForAll()
    {
        lock (_claimGate)
        {
            _globalAllowedReadingStage++;
            Interlocked.Increment(ref _stateVersion);
            return _globalAllowedReadingStage;
        }
    }

    /// <summary>获取全局已放行的阅读阶段序号（1 起）。</summary>
    public int GlobalAllowedReadingStage
    {
        get
        {
            lock (_claimGate)
            {
                return _globalAllowedReadingStage;
            }
        }
    }

    /// <summary>获取角色当前的停读区间列表、已放行阶段序号与服务端允许的最大拆封页码。</summary>
    public (IReadOnlyList<RoleReadingStage> Stages, int AllowedStageIndex, int AllowedMaxPage) GetReadingStageBoundary(string roleId)
    {
        lock (_claimGate)
        {
            var (storyState, activeContent) = ResolveActiveContent();
            if (storyState != TabletStoryState.Ready || activeContent is null ||
                !activeContent.RoleBooks.TryGetValue(roleId, out var book))
            {
                return ([], 1, 0);
            }

            var stages = activeContent.ReadingStagesFor(roleId);
            if (stages.Count == 0)
            {
                return ([], 1, book.SourcePageAssetIds.Count);
            }

            var allowedIndex = Math.Clamp(GetAllowedReadingStageIndexLocked(roleId), 1, stages.Count);
            var allowedMaxPage = Math.Min(book.SourcePageAssetIds.Count, stages[allowedIndex - 1].EndPage);
            return (stages, allowedIndex, allowedMaxPage);
        }
    }

    private int GetAllowedReadingStageIndexLocked(string roleId) =>
        _allowedReadingStageByRole.TryGetValue(roleId, out var roleStage)
            ? Math.Max(roleStage, _globalAllowedReadingStage)
            : _globalAllowedReadingStage;

    private int AllowedMaxPageLocked(ITabletContent activeContent, string roleId, RoleBookText book)
    {
        var total = book.SourcePageAssetIds.Count;
        var stages = activeContent.ReadingStagesFor(roleId);
        if (stages.Count <= 1)
        {
            return total;
        }

        var allowedIndex = Math.Clamp(GetAllowedReadingStageIndexLocked(roleId), 1, stages.Count);
        return Math.Min(total, stages[allowedIndex - 1].EndPage);
    }

    /// <summary>翻开第 page 页：只有紧接着的下一页且不超过当前停读边界时能翻，返回是否翻开。</summary>
    public bool OpenPage(string key, int page) => OpenPage(key, page, out _);

    public bool OpenPage(string key, int page, out string? roleId) => OpenPage(key, page, out roleId, out _);

    public bool OpenPage(string key, int page, out string? roleId, out long claimEpoch)
    {
        roleId = null;
        claimEpoch = 0;
        lock (_claimGate)
        {
            var session = Session(key);
            var (storyState, activeContent) = ResolveActiveContent();
            if (storyState != TabletStoryState.Ready || activeContent is null ||
                session.RoleId is null || !activeContent.RoleBooks.TryGetValue(session.RoleId, out var book) ||
                page < 1 || page > book.SourcePageAssetIds.Count ||
                page > AllowedMaxPageLocked(activeContent, session.RoleId, book) ||
                page != session.OpenedPages + 1)
            {
                return false;
            }

            session.OpenedPages = page;
            roleId = session.RoleId;
            claimEpoch = session.ClaimEpoch;
            return true;
        }
    }

    /// <summary>
    /// 一键批量拆封当前阶段（或拆封至指定页）：原子持久化且幂等；
    /// 严禁越过当前允许的停读点边界，越界请求必须强制拒绝且不污染已拆封状态。
    /// </summary>
    public async Task<(RoleBookPageCommitResult Result, int OpenedPages, int AllowedMaxPage)> CommitStageUnsealAsync(
        string key,
        string expectedRoleId,
        int? requestedTargetPage,
        Func<int, Task<bool>> persist,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(persist);
        await _claimMutationGate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            int targetPage;
            int allowedMaxPage;
            int currentOpened;
            long claimEpoch;
            ITabletContent activeContent;

            lock (_claimGate)
            {
                var session = Session(key);
                if (!string.Equals(session.RoleId, expectedRoleId, StringComparison.Ordinal))
                {
                    return (RoleBookPageCommitResult.RoleChanged, session.OpenedPages, 0);
                }

                var (storyState, resolved) = ResolveActiveContent();
                if ((Content is SwitchableTabletContent switching && switching.IsTransitioning) ||
                    storyState != TabletStoryState.Ready ||
                    resolved is null ||
                    !resolved.RoleBooks.TryGetValue(expectedRoleId, out var book))
                {
                    return (RoleBookPageCommitResult.RoleChanged, session.OpenedPages, 0);
                }

                activeContent = resolved;
                claimEpoch = session.ClaimEpoch;
                currentOpened = session.OpenedPages;
                allowedMaxPage = AllowedMaxPageLocked(resolved, expectedRoleId, book);
                targetPage = requestedTargetPage ?? allowedMaxPage;

                if (targetPage < 1 || targetPage > book.SourcePageAssetIds.Count || targetPage > allowedMaxPage)
                {
                    return (RoleBookPageCommitResult.BoundaryExceeded, currentOpened, allowedMaxPage);
                }

                if (targetPage <= currentOpened)
                {
                    return (RoleBookPageCommitResult.Committed, currentOpened, allowedMaxPage);
                }
            }

            if (!await persist(targetPage).ConfigureAwait(false))
            {
                return (RoleBookPageCommitResult.PersistenceFailed, currentOpened, allowedMaxPage);
            }

            lock (_claimGate)
            {
                var (storyState, resolved) = ResolveActiveContent();
                if ((Content is SwitchableTabletContent switching && switching.IsTransitioning) ||
                    storyState != TabletStoryState.Ready ||
                    !ReferenceEquals(resolved, activeContent) ||
                    !_sessions.TryGetValue(key, out var session) ||
                    !string.Equals(session.RoleId, expectedRoleId, StringComparison.Ordinal) ||
                    session.ClaimEpoch != claimEpoch)
                {
                    return (RoleBookPageCommitResult.RoleChanged, currentOpened, allowedMaxPage);
                }

                session.OpenedPages = Math.Max(session.OpenedPages, targetPage);
                return (RoleBookPageCommitResult.Committed, session.OpenedPages, allowedMaxPage);
            }
        }
        finally
        {
            _claimMutationGate.Release();
        }
    }

    // Called inside the same per-role lock used by single-page opening.
    internal async Task<(RoleBookPageCommitResult Result, int Opened, int AllowedMaxPage)> CommitReviewedRoundAsync(
        string key, TabletTaskIdentity expected, string liveId, string roundId, string? binding,
        IEpistemicLedgerWriter? writer, CancellationToken cancellationToken)
    {
        await _claimMutationGate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            int target;
            int allowedMaxPage;
            PackageTabletContent package;
            var roleId = expected.RoleId!;
            lock (_claimGate)
            {
                if (!IsTaskIdentityCurrentLocked(expected, key, liveId, requireLiveSession: true) ||
                    _sessions[key].RoundBinding != binding ||
                    ResolveActiveContent() is not (TabletStoryState.Ready, PackageTabletContent active) ||
                    active.ReviewedRoundsFor(roleId).FirstOrDefault(r => r.RoundId == roundId) is not { } round)
                    return (RoleBookPageCommitResult.RoleChanged, 0, 0);

                package = active;
                var opened = _sessions[key].OpenedPages;
                allowedMaxPage = active.RoleBooks.TryGetValue(roleId, out var book)
                    ? AllowedMaxPageLocked(active, roleId, book)
                    : int.MaxValue;
                if (round.EndPage > allowedMaxPage)
                    return (RoleBookPageCommitResult.BoundaryExceeded, opened, allowedMaxPage);

                target = Math.Max(opened, round.EndPage);
                if (target == opened) return (RoleBookPageCommitResult.Committed, opened, allowedMaxPage);
            }

            // Do not cancel a write halfway if the tablet disconnects. A retry is idempotent.
            if (writer is null || !await writer.SetRoleBookPageProgressAsync(liveId, roleId, target, CancellationToken.None)
                    .ConfigureAwait(false))
                return (RoleBookPageCommitResult.PersistenceFailed, 0, allowedMaxPage);

            lock (_claimGate)
            {
                if (!IsTaskIdentityCurrentLocked(expected, key, liveId, requireLiveSession: true) ||
                    !ReferenceEquals(package, ResolveActiveContent().Content))
                    return (RoleBookPageCommitResult.RoleChanged, 0, allowedMaxPage);
                var session = _sessions[key];
                session.OpenedPages = Math.Max(session.OpenedPages, target);
                return (RoleBookPageCommitResult.Committed, session.OpenedPages, allowedMaxPage);
            }
        }
        finally { _claimMutationGate.Release(); }
    }

    /// <summary>在角色页锁内校验下一页，但不提前暴露尚未写盘的进度。</summary>
    public RoleBookPagePreparation PrepareRoleBookPage(
        string key,
        string expectedRoleId,
        int page,
        out long claimEpoch)
    {
        lock (_claimGate)
        {
            var session = Session(key);
            claimEpoch = session.ClaimEpoch;
            if (!string.Equals(session.RoleId, expectedRoleId, StringComparison.Ordinal))
            {
                return RoleBookPagePreparation.RoleChanged;
            }

            var (storyState, activeContent) = ResolveActiveContent();
            if (storyState != TabletStoryState.Ready || activeContent is null ||
                session.RoleId is null || !activeContent.RoleBooks.TryGetValue(session.RoleId, out var book))
            {
                return RoleBookPagePreparation.Rejected;
            }

            if (page < 1 || page > book.SourcePageAssetIds.Count)
            {
                return RoleBookPagePreparation.Rejected;
            }

            if (page > AllowedMaxPageLocked(activeContent, session.RoleId, book))
            {
                return RoleBookPagePreparation.BoundaryExceeded;
            }

            if (!book.CanUnseal(session.OpenedPages, page))
            {
                return RoleBookPagePreparation.Rejected;
            }

            return RoleBookPagePreparation.Ready;
        }
    }

    /// <summary>在账本写盘与内存翻页之间串行化认领变化，并在持久化前复核准备时捕获的认领代次。</summary>
    public async Task<RoleBookPageCommitResult> CommitPreparedRoleBookPageAsync(
        string key,
        int page,
        string roleId,
        long claimEpoch,
        Func<Task<bool>> persist,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(persist);
        await _claimMutationGate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            lock (_claimGate)
            {
                if (!IsPreparedRoleBookPageCurrentLocked(key, page, roleId, claimEpoch))
                {
                    return RoleBookPageCommitResult.RoleChanged;
                }
            }

            if (!await persist().ConfigureAwait(false)) return RoleBookPageCommitResult.PersistenceFailed;

            lock (_claimGate)
            {
                _sessions[key].OpenedPages = page;
            }

            return RoleBookPageCommitResult.Committed;
        }
        finally { _claimMutationGate.Release(); }
    }

    private bool IsPreparedRoleBookPageCurrentLocked(string key, int page, string roleId, long claimEpoch)
    {
        var (storyState, activeContent) = ResolveActiveContent();
        return (Content is not SwitchableTabletContent switching || !switching.IsTransitioning)
            && storyState == TabletStoryState.Ready
            && activeContent is not null
            && _sessions.TryGetValue(key, out var session)
            && string.Equals(session.RoleId, roleId, StringComparison.Ordinal)
            && session.ClaimEpoch == claimEpoch
            && activeContent.RoleBooks.TryGetValue(roleId, out var book)
            && page <= AllowedMaxPageLocked(activeContent, roleId, book)
            && book.CanUnseal(session.OpenedPages, page);
    }

    /// <summary>检测到新对局 sessionId 切换（或对局清空）时清掉上一局线索卡的共享状态。</summary>
    public void SyncSession(string? sessionId)
    {
        lock (_claimGate)
        {
            SyncSessionLocked(sessionId);
        }
    }

    /// <summary>刚被结束的局号；没有对局也不是「刚结束」时为 null。</summary>
    public string? EndedSessionId => (Content as SwitchableTabletContent)?.Snapshot.EndedSessionId;

    private void SyncSessionLocked(string? sessionId)
    {
        var normalized = string.IsNullOrEmpty(sessionId) ? null : sessionId;
        if (normalized is null)
        {
            if (_activeSessionId is not null)
            {
                // 空会话也可能是断开或重载，绝不能推断为管理员结束。
                _cardViews.Clear();
                _cardGrants.Clear();
                _restoredReadingProgress.Clear();
                _activeSessionId = null;
                _startedSessionId = null;
                Interlocked.Increment(ref _cardViewsVersion);
                Interlocked.Increment(ref _stateVersion);
            }

            return;
        }

        if (_activeSessionId is not null
            && !string.Equals(_activeSessionId, normalized, StringComparison.Ordinal))
        {
            _cardViews.Clear();
            _cardGrants.Clear();
            _restoredReadingProgress.Clear();
            _startedSessionId = null;
            Interlocked.Increment(ref _cardViewsVersion);
            Interlocked.Increment(ref _stateVersion);
        }

        if (!string.Equals(_activeSessionId, normalized, StringComparison.Ordinal))
        {
            Interlocked.Increment(ref _stateVersion);
        }
        _activeSessionId = normalized;
    }

    /// <summary>同一张公开卡的状态变更必须完成账本写盘后，才允许下一请求校验版本号。</summary>
    public async Task<T> WithCardViewLockAsync<T>(string cardId, Func<Task<T>> action, CancellationToken cancellationToken)
    {
        var gate = _cardViewUpdateGates.GetOrAdd(cardId, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            return await action().ConfigureAwait(false);
        }
        finally
        {
            gate.Release();
        }
    }

    /// <summary>
    /// 全桌只共享已看状态。旧客户端传入的 showBack 被忽略：翻面严格属于设备本地状态。
    /// 同一把锁内先同步权威对局身份，再强校验请求角色、对局/代次与状态版本号，无背面的卡强行置为正面。
    /// </summary>
    public CardViewUpdateStatus TryUpdateCardView(
        string sessionKey,
        string cardId,
        bool seen,
        bool? showBack,
        long expectedVersion,
        string sessionId,
        int generation,
        string? authoritativeSessionId,
        out TabletCardViewState? updated,
        out TabletCardViewState? current,
        out string? reason)
    {
        updated = null;
        current = null;
        reason = null;

        if (!TryValidateCardViewInputs(cardId, expectedVersion, sessionId, generation, out var inputStatus, out reason))
        {
            return inputStatus;
        }

        lock (_claimGate)
        {
            var status = ValidateCardViewUpdateLocked(
                sessionKey,
                cardId,
                seen,
                showBack,
                expectedVersion,
                sessionId,
                generation,
                authoritativeSessionId,
                out updated,
                out current,
                out reason);
            if (status != CardViewUpdateStatus.Updated || updated is null)
            {
                return status;
            }

            current = updated;
            _cardViews[cardId] = updated;
            Interlocked.Increment(ref _cardViewsVersion);
            Interlocked.Increment(ref _stateVersion);
            return CardViewUpdateStatus.Updated;
        }
    }

    /// <summary>在权威会话与认领锁内校验卡片翻看状态与版本号，算出待落盘版本但不提前修改内存。</summary>
    public CardViewUpdateStatus PrepareCardViewUpdate(
        string sessionKey,
        string cardId,
        bool seen,
        bool? showBack,
        long expectedVersion,
        string sessionId,
        int generation,
        string? authoritativeSessionId,
        out TabletCardViewState? prepared,
        out TabletCardViewState? current,
        out string? reason)
    {
        prepared = null;
        current = null;
        reason = null;

        if (!TryValidateCardViewInputs(cardId, expectedVersion, sessionId, generation, out var inputStatus, out reason))
        {
            return inputStatus;
        }

        lock (_claimGate)
        {
            return ValidateCardViewUpdateLocked(
                sessionKey,
                cardId,
                seen,
                showBack,
                expectedVersion,
                sessionId,
                generation,
                authoritativeSessionId,
                out prepared,
                out current,
                out reason);
        }
    }

    /// <summary>账本落盘成功后复核对局、代次与版本号，再提交内存卡片状态；若落盘后已被 RestorePublicCardViews 恢复到同一目标版本，同样视为提交成功以触发广播。</summary>
    public CardViewUpdateStatus CommitPreparedCardView(
        string sessionKey,
        string cardId,
        bool seen,
        bool? showBack,
        long expectedVersion,
        string sessionId,
        int generation,
        string? authoritativeSessionId,
        out TabletCardViewState? updated,
        out TabletCardViewState? current,
        out string? reason)
    {
        updated = null;
        current = null;
        reason = null;

        if (!TryValidateCardViewInputs(cardId, expectedVersion, sessionId, generation, out var inputStatus, out reason))
        {
            return inputStatus;
        }

        lock (_claimGate)
        {
            var status = ValidateCardViewUpdateLocked(
                sessionKey,
                cardId,
                seen,
                showBack,
                expectedVersion,
                sessionId,
                generation,
                authoritativeSessionId,
                out updated,
                out current,
                out reason,
                allowAlreadyCommitted: true);
            if (status != CardViewUpdateStatus.Updated || updated is null)
            {
                return status;
            }

            if (!_cardViews.TryGetValue(cardId, out var existing) || existing != updated)
            {
                _cardViews[cardId] = updated;
                Interlocked.Increment(ref _cardViewsVersion);
                Interlocked.Increment(ref _stateVersion);
            }

            current = updated;
            return CardViewUpdateStatus.Updated;
        }
    }

    private static bool TryValidateCardViewInputs(
        string cardId,
        long expectedVersion,
        string sessionId,
        int generation,
        out CardViewUpdateStatus status,
        out string? reason)
    {
        reason = null;
        if (string.IsNullOrWhiteSpace(sessionId) || expectedVersion < 0 || generation < 0)
        {
            reason = "InvalidCardViewRequest";
            status = CardViewUpdateStatus.InvalidRequest;
            return false;
        }

        if (string.IsNullOrEmpty(cardId)
            || cardId.Contains('\\')
            || cardId.Contains(".."))
        {
            status = CardViewUpdateStatus.NotFound;
            return false;
        }

        status = CardViewUpdateStatus.Updated;
        return true;
    }

    private CardViewUpdateStatus ValidateCardViewUpdateLocked(
        string sessionKey,
        string cardId,
        bool seen,
        bool? showBack,
        long expectedVersion,
        string sessionId,
        int generation,
        string? authoritativeSessionId,
        out TabletCardViewState? candidate,
        out TabletCardViewState? current,
        out string? reason,
        bool allowAlreadyCommitted = false)
    {
        candidate = null;
        current = null;
        reason = null;

        SyncSessionLocked(authoritativeSessionId);

        var (storyState, activeContent) = ResolveActiveContent();
        if (storyState != TabletStoryState.Ready || activeContent is null)
        {
            reason = nameof(TabletQueryFailure.GroupNotReady);
            return CardViewUpdateStatus.Conflict;
        }

        if (!_sessions.TryGetValue(sessionKey, out var session)
            || session.RoleId is not { } roleId
            || !activeContent.RoleBooks.ContainsKey(roleId)
            || activeContent.Roles.All(r => !string.Equals(r.RoleId, roleId, StringComparison.Ordinal)))
        {
            reason = "RoleRequired";
            return CardViewUpdateStatus.UnauthorizedRole;
        }

        if (generation != ContentGeneration)
        {
            reason = "StaleGeneration";
            return CardViewUpdateStatus.Conflict;
        }

        if (string.IsNullOrEmpty(_activeSessionId)
            || !string.Equals(sessionId, _activeSessionId, StringComparison.Ordinal))
        {
            reason = "StaleSession";
            return CardViewUpdateStatus.Conflict;
        }

        var card = activeContent.Cards.FirstOrDefault(c => string.Equals(c.CardId, cardId, StringComparison.Ordinal));
        if (card is null)
        {
            return CardViewUpdateStatus.NotFound;
        }

        if (!card.IsAvailable)
        {
            reason = nameof(TabletQueryFailure.GroupNotReady);
            return CardViewUpdateStatus.Conflict;
        }

        var requiresGrant = activeContent.RequiresCardGrant(cardId);
        if (requiresGrant && !_cardGrants.Contains((cardId, roleId)))
        {
            reason = "RoleGrantRequired";
            return CardViewUpdateStatus.UnauthorizedRole;
        }

        _cardViews.TryGetValue(cardId, out var prev);
        current = prev;
        var currentVersion = prev?.Version ?? 0L;
        var nextSeen = seen;
        _ = showBack; // 兼容旧请求的入参，但绝不广播或持久化。
        var nextState = new TabletCardViewState(nextSeen, expectedVersion + 1);
        if (expectedVersion != currentVersion)
        {
            if (allowAlreadyCommitted && prev == nextState)
            {
                candidate = prev;
                return CardViewUpdateStatus.Updated;
            }

            reason = "VersionConflict";
            return CardViewUpdateStatus.Conflict;
        }

        candidate = nextState;
        return CardViewUpdateStatus.Updated;
    }

    public IReadOnlyDictionary<string, TabletCardViewState> CardViewsSnapshot(string? roleId = null)
    {
        _ = roleId;
        lock (_claimGate)
        {
            return new Dictionary<string, TabletCardViewState>(_cardViews, StringComparer.Ordinal);
        }
    }

    /// <summary>服务重建后用存档账本恢复平板卡片状态与版本基线。</summary>
    public void RestorePublicCardViews(string sessionId, EpistemicLedger ledger)
    {
        lock (_claimGate)
        {
            SyncSessionLocked(sessionId);
            foreach (var cardId in ledger.PubliclyOpenedCardIds.Union(ledger.PublicCardVersionsById.Keys))
            {
                var version = ledger.PublicCardVersionsById.GetValueOrDefault(cardId);
                var restored = new TabletCardViewState(ledger.PubliclyOpenedCardIds.Contains(cardId), version);
                if (_cardViews.TryGetValue(cardId, out var current)
                    && (current.Version > version || current == restored))
                {
                    continue;
                }

                _cardViews[cardId] = restored;
                Interlocked.Increment(ref _cardViewsVersion);
                Interlocked.Increment(ref _stateVersion);
            }
        }
    }

    /// <summary>在权威会话与认领锁内校验看卡回执的角色、卡权限与认领代次，但不提前落盘。</summary>
    public CardInspectStatus PrepareCardInspect(
        string sessionKey,
        string cardId,
        string? authoritativeSessionId,
        bool requireLiveSession,
        long? expectedClaimEpoch,
        string? expectedSessionId,
        int? expectedGeneration,
        out string roleId,
        out long claimEpoch,
        out int generation,
        out string liveSessionId,
        out string? reason)
    {
        roleId = string.Empty;
        claimEpoch = 0;
        generation = ContentGeneration;
        liveSessionId = string.Empty;
        reason = null;

        if (string.IsNullOrWhiteSpace(cardId)
            || cardId.Contains('\\')
            || cardId.Contains(".."))
        {
            return CardInspectStatus.NotFound;
        }

        lock (_claimGate)
        {
            SyncSessionLocked(authoritativeSessionId);
            generation = ContentGeneration;
            liveSessionId = _activeSessionId ?? string.Empty;

            var (storyState, activeContent) = ResolveActiveContent();
            if ((Content is SwitchableTabletContent switching && switching.IsTransitioning)
                || storyState != TabletStoryState.Ready
                || activeContent is null)
            {
                reason = nameof(TabletQueryFailure.GroupNotReady);
                return CardInspectStatus.Conflict;
            }

            if (!TryGetClaimedRoleLocked(sessionKey, out roleId)
                || !_sessions.TryGetValue(sessionKey, out var session))
            {
                reason = "RoleRequired";
                return CardInspectStatus.UnauthorizedRole;
            }

            claimEpoch = session.ClaimEpoch;

            if (requireLiveSession && string.IsNullOrEmpty(liveSessionId))
            {
                reason = "SessionNotReady";
                return CardInspectStatus.Conflict;
            }

            if (expectedClaimEpoch is not null && expectedClaimEpoch.Value != claimEpoch)
            {
                reason = "StaleClaimEpoch";
                return CardInspectStatus.Conflict;
            }

            if (expectedGeneration is not null && expectedGeneration.Value != generation)
            {
                reason = "StaleGeneration";
                return CardInspectStatus.Conflict;
            }

            if (expectedSessionId is not null && !string.Equals(expectedSessionId, liveSessionId, StringComparison.Ordinal))
            {
                reason = "StaleSession";
                return CardInspectStatus.Conflict;
            }

            var card = activeContent.Cards.FirstOrDefault(c => string.Equals(c.CardId, cardId, StringComparison.Ordinal));
            if (card is null)
            {
                return CardInspectStatus.NotFound;
            }

            if (!card.IsAvailable)
            {
                reason = nameof(TabletQueryFailure.GroupNotReady);
                return CardInspectStatus.Conflict;
            }

            if (activeContent.RequiresCardGrant(cardId) && !_cardGrants.Contains((cardId, roleId)))
            {
                reason = "RoleGrantRequired";
                return CardInspectStatus.UnauthorizedRole;
            }

            return CardInspectStatus.Ready;
        }
    }

    /// <summary>在认领写门控内复核 claimEpoch、对局与卡权限后，再将看卡回执写入账本。</summary>
    public async Task<CardInspectCommitResult> CommitPreparedCardInspectAsync(
        string sessionKey,
        string cardId,
        string roleId,
        long claimEpoch,
        int generation,
        string liveSessionId,
        Func<Task<bool>> persist,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(persist);
        await _claimMutationGate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            lock (_claimGate)
            {
                if (!IsPreparedCardInspectCurrentLocked(sessionKey, cardId, roleId, claimEpoch, generation, liveSessionId))
                {
                    return CardInspectCommitResult.RoleChanged;
                }
            }

            if (!await persist().ConfigureAwait(false))
            {
                return CardInspectCommitResult.PersistenceFailed;
            }

            return CardInspectCommitResult.Committed;
        }
        finally
        {
            _claimMutationGate.Release();
        }
    }

    private bool IsPreparedCardInspectCurrentLocked(
        string sessionKey,
        string cardId,
        string roleId,
        long claimEpoch,
        int generation,
        string liveSessionId)
    {
        var (storyState, activeContent) = ResolveActiveContent();
        return !(Content is SwitchableTabletContent switching && switching.IsTransitioning)
            && storyState == TabletStoryState.Ready
            && activeContent is not null
            && generation == ContentGeneration
            && string.Equals(_activeSessionId ?? string.Empty, liveSessionId, StringComparison.Ordinal)
            && _sessions.TryGetValue(sessionKey, out var session)
            && TryGetClaimedRoleLocked(sessionKey, out var currentRoleId)
            && string.Equals(currentRoleId, roleId, StringComparison.Ordinal)
            && session.ClaimEpoch == claimEpoch
            && activeContent.Cards.Any(card => string.Equals(card.CardId, cardId, StringComparison.Ordinal) && card.IsAvailable)
            && (!activeContent.RequiresCardGrant(cardId) || _cardGrants.Contains((cardId, roleId)));
    }

    /// <summary>同一角色的页数必须完成账本写盘后，才允许下一请求读取推进状态。</summary>
    public async Task<T> WithRoleBookProgressLockAsync<T>(string roleId, Func<Task<T>> action, CancellationToken cancellationToken)
    {
        var gate = _roleBookProgressGates.GetOrAdd(roleId, _ => new SemaphoreSlim(1, 1));
        await gate.WaitAsync(cancellationToken);
        try
        {
            return await action();
        }
        finally
        {
            gate.Release();
        }
    }

    /// <summary>锁内只做卡图访问权限与活动内容快照判断，不触碰磁盘与缩放解码。</summary>
    public bool TryAuthorizeCardAccess(
        string? sessionKey,
        string cardId,
        out ITabletContent? activeContent,
        out bool requiresGrant,
        out bool hasClaimedRole)
    {
        lock (_claimGate)
        {
            (var storyState, activeContent) = ResolveActiveContent();
            if (storyState != TabletStoryState.Ready || activeContent is null)
            {
                requiresGrant = false;
                hasClaimedRole = false;
                activeContent = null;
                return false;
            }

            requiresGrant = activeContent.RequiresCardGrant(cardId);
            hasClaimedRole = TryGetClaimedRoleLocked(sessionKey, out var roleId);
            if (requiresGrant && (!hasClaimedRole || !_cardGrants.Contains((cardId, roleId))))
            {
                activeContent = null;
                return false;
            }

            return true;
        }
    }

    public bool TryGetCardImage(
        string? sessionKey,
        string cardId,
        TabletCardSide side,
        out byte[] bytes,
        out string contentType,
        out TabletQueryFailure failure)
    {
        ITabletContent? activeContent;
        lock (_claimGate)
        {
            (var storyState, activeContent) = ResolveActiveContent();
            if (storyState != TabletStoryState.Ready
                || activeContent is null
                || (activeContent.RequiresCardGrant(cardId)
                    && (!TryGetClaimedRoleLocked(sessionKey, out var roleId)
                        || !_cardGrants.Contains((cardId, roleId)))))
            {
                activeContent = null;
            }
        }

        if (activeContent is null)
        {
            bytes = [];
            contentType = "application/octet-stream";
            failure = TabletQueryFailure.NotFound;
            return false;
        }

        // 读盘和校验哈希放在锁外：几十台次并发取卡时，不能让心跳（catalog）排在后面等到超时。
        return activeContent.TryGetCardImage(cardId, side, out bytes, out contentType, out failure);
    }

    /// <summary>锁内只做权限判断，锁外检查是否可走热缩图缓存直查（不重读原始大图）。</summary>
    public bool TryGetVerifiedCardAssetHash(
        string? sessionKey,
        string cardId,
        TabletCardSide side,
        out string contentHash,
        out ITabletContent? activeContent)
    {
        contentHash = string.Empty;
        lock (_claimGate)
        {
            (var storyState, activeContent) = ResolveActiveContent();
            if (storyState != TabletStoryState.Ready
                || activeContent is null
                || (activeContent.RequiresCardGrant(cardId)
                    && (!TryGetClaimedRoleLocked(sessionKey, out var roleId)
                        || !_cardGrants.Contains((cardId, roleId)))))
            {
                activeContent = null;
            }
        }

        return activeContent is not null
            && activeContent.TryGetVerifiedCardAssetHash(cardId, side, out contentHash);
    }

    private bool TryGetClaimedRoleLocked(string? sessionKey, out string roleId)
    {
        roleId = string.Empty;
        var (storyState, activeContent) = ResolveActiveContent();
        if (string.IsNullOrEmpty(sessionKey)
            || storyState != TabletStoryState.Ready
            || activeContent is null
            || !_sessions.TryGetValue(sessionKey, out var session)
            || session.RoleId is not { } claimed
            || !activeContent.RoleBooks.ContainsKey(claimed)
            || activeContent.Roles.All(role => !string.Equals(role.RoleId, claimed, StringComparison.Ordinal)))
        {
            return false;
        }

        roleId = claimed;
        return true;
    }

    /// <summary>日志里只记设备编号前 6 位：够区分设备，又不把整个键写进文件。App 键的「app-」前缀不占这 6 位。</summary>
    private static string Short(string key)
    {
        var id = key.StartsWith("app-", StringComparison.Ordinal) ? key[4..] : key;
        return id.Length > 6 ? id[..6] : id;
    }

    internal bool IsConnectedCoverDevice(string key)
    {
        lock (_claimGate)
            return _sessions.TryGetValue(key, out var session) &&
                session.JoinedTablet && session.CredentialHash is not null;
    }

    public void RecordDeviceJoin(string key)
    {
        if (string.IsNullOrWhiteSpace(key))
        {
            return;
        }
        lock (_claimGate)
        {
            if (!_sessions.TryGetValue(key, out var session) || session.CredentialHash is null) return;
            session.JoinedTablet = true;
        }
        lock (_catalogLogGate)
        {
            if (!_loggedJoinedDevices.Add(key))
            {
                return;
            }
        }
        _logWriter("Tablet", $"设备 {Short(key)} 首次加入 状态=Joined");
    }

    public void RecordCatalogObserved(string key, string storyState, string? storyTitle, string? sessionId)
    {
        if (string.IsNullOrWhiteSpace(key))
        {
            return;
        }
        var normalizedSession = string.IsNullOrWhiteSpace(sessionId) ? null : sessionId;
        lock (_catalogLogGate)
        {
            if (_loggedCatalogStates.TryGetValue(key, out var prev)
                && string.Equals(prev.StoryState, storyState, StringComparison.Ordinal)
                && string.Equals(prev.SessionId, normalizedSession, StringComparison.Ordinal))
            {
                return;
            }
            _loggedCatalogStates[key] = (storyState, normalizedSession);
        }
        var titleText = string.IsNullOrWhiteSpace(storyTitle) ? "（无）" : $"《{storyTitle}》";
        var sessionText = normalizedSession ?? "（无）";
        _logWriter("Tablet", $"设备 {Short(key)} 目录状态={storyState} 剧本={titleText} 会话={sessionText}");
    }

    public void RecordCatalogFailure(string? key, string failureKind, string? storyState = null, string? storyTitle = null, string? sessionId = null)
    {
        var deviceLabel = string.IsNullOrWhiteSpace(key) ? "匿名" : Short(key);
        var bucket = $"{deviceLabel}|{failureKind}";
        var now = _timeProvider.GetUtcNow();
        lock (_catalogLogGate)
        {
            if (_lastCatalogFailureLogAt.TryGetValue(bucket, out var last)
                && now - last < CatalogFailureLogCooldown)
            {
                return;
            }
            _lastCatalogFailureLogAt[bucket] = now;
        }
        var titleText = string.IsNullOrWhiteSpace(storyTitle) ? "（无）" : $"《{storyTitle}》";
        var sessionText = string.IsNullOrWhiteSpace(sessionId) ? "（无）" : sessionId;
        var stateText = string.IsNullOrWhiteSpace(storyState) ? "未知" : storyState;
        _logWriter("Tablet", $"设备 {deviceLabel} 目录失败={failureKind} 状态={stateText} 剧本={titleText} 会话={sessionText}");
    }

    public sealed class SessionEntry
    {
        private string? _roleId;
        // ClaimEpoch is local to a device. Two new devices may both be on epoch one.
        internal string RoundBinding { get; } = Guid.NewGuid().ToString("N");
        public long ClaimEpoch { get; private set; }
        public string? RoleId
        {
            get => _roleId;
            set
            {
                if (!string.Equals(_roleId, value, StringComparison.Ordinal))
                {
                    ClaimEpoch++;
                    OfflineNonce = null;
                }
                _roleId = value;
            }
        }

        internal (string Role, string Token, DateTimeOffset Expires)? SeatHold { get; set; }
        internal string? OfflineNonce { get; set; }
        internal string? TakenOverRoleId { get; set; }
        internal DateTimeOffset LastSeatHold { get; set; }
        internal string? LastSeatRelease { get; set; }

        public TabletTaskIdentity? JoinedIdentity { get; set; }
        internal bool JoinedTablet { get; set; }

        public string? CredentialHash { get; set; }
        public DateTimeOffset LastSeen { get; set; }

        public string? SelectedCardId { get; set; }

        /// <summary>阅读位置：按文本字符偏移量保存，字号与窗口变化后仍能回到读到的位置。</summary>
        public long ReadingOffset { get; set; }

        /// <summary>角色本原稿已按顺序翻开的页数；没翻开的页平板上显示卡背。</summary>
        public int OpenedPages { get; set; }

        public ReadingSettings Settings { get; set; } = new();

        public string? AvatarToken { get; set; }

        public byte[]? AvatarPhotoBytes { get; set; }
    }
}
