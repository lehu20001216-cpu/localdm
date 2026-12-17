using System.Collections.Immutable;
using System.Windows.Threading;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;

namespace LocalDm.App;

/// <summary>
/// 桌面这一局的公开消息来源：给平板的那一段。
///
/// 消息从存档里按序号取（<see cref="IPublicMessageFeed"/>），
/// 当前环节取主持台现在的投影。平板只读这一份，不碰模型记忆。
/// </summary>
public sealed class CurrentSessionPublicFeedSource : IPublicFeedSource, IAuthoritativeSessionSource,
    IEpistemicLedgerReader, IEpistemicLedgerWriter, ISessionSnapshotReader, ISecretSubmissionStore
{
    /// <summary>一次最多给多少条。平板按序号补发，不需要一次拿全。</summary>
    public const int PageSize = 200;

    private readonly IPublicMessageFeed _feed;
    private readonly Func<SessionViewModel> _session;
    private readonly SessionViewModel? _directSession;
    private readonly Dispatcher? _dispatcher;
    private readonly SessionStore? _store;
    private readonly SemaphoreSlim _ledgerUpdateGate = new(1, 1);
    private long _ledgerDispatchVersion;

    internal SessionStore? Store => _store;

    /// <summary>
    /// 生产环境推荐构造：直接绑定固定 <see cref="SessionViewModel"/> 实例，
    /// 全部平板读路径直接读取其无锁原子快照，不再经 WPF Dispatcher 排队。
    /// </summary>
    public CurrentSessionPublicFeedSource(
        IPublicMessageFeed feed,
        SessionViewModel session,
        Dispatcher? dispatcher = null)
        : this(feed, () => session, dispatcher)
    {
        ArgumentNullException.ThrowIfNull(session);
        _directSession = session;
    }

    public CurrentSessionPublicFeedSource(
        IPublicMessageFeed feed,
        Func<SessionViewModel> session,
        Dispatcher? dispatcher = null)
    {
        _feed = feed ?? throw new ArgumentNullException(nameof(feed));
        _session = session ?? throw new ArgumentNullException(nameof(session));
        _dispatcher = dispatcher;
        _store = feed as SessionStore;
    }

    public async Task<PublicFeedSnapshot> ReadAsync(long after, CancellationToken cancellationToken)
    {
        var (sessionId, phaseId, phaseTitle) = await ReadSessionSnapshotAsync(cancellationToken);
        if (string.IsNullOrEmpty(sessionId))
        {
            // 还没装载任何一局：没有「本局」可给。
            return new PublicFeedSnapshot
            {
                SessionId = string.Empty,
                Messages = [],
                NextSequence = after,
            };
        }

        var messages = await _feed.ReadPublicMessagesAsync(sessionId, after, PageSize, cancellationToken);

        // 下一序号就是这一段的最后一个序号；没有新消息时保持原样，绝不跳号。
        var next = messages.Count > 0 ? messages[^1].Sequence : after;

        return new PublicFeedSnapshot
        {
            SessionId = sessionId,
            PhaseId = phaseId,
            PhaseTitle = phaseTitle,
            Messages = messages,
            NextSequence = next,
        };
    }

    public Task<T> InvokeWithCurrentSessionAsync<T>(Func<string, T> action, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(action);

        if (_directSession is not null)
        {
            var snap = _directSession.ReadSnapshot();
            return Task.FromResult(action(snap.Session?.SessionId ?? string.Empty));
        }

        T Run() => action(_session().Session?.SessionId ?? string.Empty);

        if (_dispatcher is null || _dispatcher.CheckAccess())
        {
            return Task.FromResult(Run());
        }

        return _dispatcher.InvokeAsync(Run, DispatcherPriority.Normal, cancellationToken).Task;
    }

    public (ScriptPackage? Package, Session? Session) ReadCurrentSessionSnapshot()
    {
        if (_directSession is not null)
        {
            var snap = _directSession.ReadSnapshot();
            return (snap.Package, snap.Session);
        }

        (ScriptPackage? Package, Session? Session) Read()
        {
            var view = _session();
            return (view.Package, view.Session);
        }

        if (_dispatcher is null || _dispatcher.CheckAccess())
        {
            return Read();
        }

        return _dispatcher.Invoke(Read);
    }

    public EpistemicLedger? ReadCurrentEpistemicLedger(string sessionId)
    {
        var session = _directSession is not null ? _directSession.ReadSnapshot().Session : _session().Session;
        return session is not null && string.Equals(session.SessionId, sessionId, StringComparison.Ordinal)
            ? session.EpistemicLedger
            : null;
    }

    public Task<bool> SetPublicCardOpenedAsync(
        string sessionId,
        string cardId,
        bool opened,
        long version,
        CancellationToken cancellationToken) =>
        UpdateEpistemicLedgerAsync(
            sessionId,
            ledger =>
            {
                if (version <= ledger.PublicCardVersionsById.GetValueOrDefault(cardId))
                {
                    return ledger;
                }

                return ledger with
                {
                    PubliclyOpenedCardIds = opened
                        ? ledger.PubliclyOpenedCardIds.Add(cardId)
                        : ledger.PubliclyOpenedCardIds.Remove(cardId),
                    PublicCardVersionsById = ledger.PublicCardVersionsById.SetItem(cardId, version),
                };
            },
            cancellationToken);

    public Task<bool> SetRoleBookPageProgressAsync(
        string sessionId,
        string roleId,
        int openedPages,
        CancellationToken cancellationToken) =>
        UpdateEpistemicLedgerAsync(
            sessionId,
            ledger => openedPages <= 0 || openedPages <= ledger.RoleBookProgressByRole.GetValueOrDefault(roleId)
                ? ledger
                : ledger with { RoleBookProgressByRole = ledger.RoleBookProgressByRole.SetItem(roleId, openedPages) },
            cancellationToken);

    public Task<bool> RecordCardInspectedByRoleAsync(
        string sessionId,
        string roleId,
        string cardId,
        CancellationToken cancellationToken) =>
        RecordCardInspectedByRoleAsync(sessionId, roleId, cardId, null, cancellationToken);

    public Task<bool> RecordCardInspectedByRoleAsync(
        string sessionId, string roleId, string cardId, DateTimeOffset? firstSeenAt, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(sessionId)
            || string.IsNullOrWhiteSpace(roleId)
            || string.IsNullOrWhiteSpace(cardId))
        {
            return Task.FromResult(false);
        }

        return UpdateEpistemicLedgerAsync(
            sessionId,
            ledger =>
            {
                var inspected = ledger.CardInspectedByRole
                    ?? ImmutableDictionary.Create<string, ImmutableHashSet<string>>(StringComparer.Ordinal);
                var now = DateTimeOffset.UtcNow;
                var first = firstSeenAt is { } time && time > DateTimeOffset.UnixEpoch && time < now ? time.ToUniversalTime() : now;
                var times = ledger.CardFirstInspectedAtByRole.GetValueOrDefault(roleId)
                    ?? ImmutableDictionary<string, DateTimeOffset>.Empty;
                if (inspected.TryGetValue(roleId, out var cards)
                    && cards is not null && cards.Contains(cardId)
                    && (!times.TryGetValue(cardId, out var previous) || previous <= first))
                {
                    return ledger;
                }

                var updatedCards = (cards ?? ImmutableHashSet.Create<string>(StringComparer.Ordinal)).Add(cardId);
                return ledger with
                {
                    CardInspectedByRole = inspected.SetItem(roleId, updatedCards),
                    CardFirstInspectedAtByRole = ledger.CardFirstInspectedAtByRole.SetItem(roleId, times.SetItem(cardId, first)),
                };
            },
            cancellationToken);
    }

    private async Task<bool> UpdateEpistemicLedgerAsync(
        string sessionId,
        Func<EpistemicLedger, EpistemicLedger> update,
        CancellationToken cancellationToken)
    {
        if (_store is null)
        {
            return false;
        }

        EpistemicLedger? merged = null;
        long dispatchVersion = 0;

        await _ledgerUpdateGate.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            var session = _directSession is not null
                ? _directSession.ReadSnapshot().Session
                : await InvokeOnDispatcherAsync(() => _session().Session, cancellationToken).ConfigureAwait(false);
            if (session is null || !string.Equals(session.SessionId, sessionId, StringComparison.Ordinal))
            {
                return false;
            }

            var next = update(session.EpistemicLedger);
            if (ReferenceEquals(next, session.EpistemicLedger))
            {
                return true;
            }

            merged = await _store.UpdateEpistemicLedgerAsync(sessionId, next, cancellationToken).ConfigureAwait(false);
            if (merged is null)
            {
                return false;
            }

            dispatchVersion = Interlocked.Increment(ref _ledgerDispatchVersion);
        }
        finally
        {
            _ledgerUpdateGate.Release();
        }

        // 在释放锁之后再投递 UI 同步：绝不在持有 _ledgerUpdateGate 或调用方 _claimMutationGate 时同步等待 WPF Dispatcher。
        if (_dispatcher is null || _dispatcher.CheckAccess())
        {
            if (dispatchVersion >= Volatile.Read(ref _ledgerDispatchVersion))
            {
                (_directSession ?? _session()).SetEpistemicLedger(sessionId, merged);
            }
        }
        else
        {
            var latestMerged = merged;
            _ = _dispatcher.BeginInvoke(
                DispatcherPriority.Normal,
                new Action(() =>
                {
                    if (dispatchVersion < Volatile.Read(ref _ledgerDispatchVersion))
                    {
                        return;
                    }

                    (_directSession ?? _session()).SetEpistemicLedger(sessionId, latestMerged);
                }));
        }

        return true;
    }

    private Task<T> InvokeOnDispatcherAsync<T>(Func<T> action, CancellationToken cancellationToken) =>
        _dispatcher is null || _dispatcher.CheckAccess()
            ? Task.FromResult(action())
            : _dispatcher.InvokeAsync(action, DispatcherPriority.Normal, cancellationToken).Task;

    public Task<T> InvokeWithLiveSessionAsync<T>(Func<string, bool, T> action, CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(action);

        if (_directSession is not null)
        {
            var session = _directSession.ReadSnapshot().Session;
            return Task.FromResult(action(session?.SessionId ?? string.Empty, session is not null && TruthAccess.IsUnlocked(session)));
        }

        T Run()
        {
            var session = _session().Session;
            return action(session?.SessionId ?? string.Empty, session is not null && TruthAccess.IsUnlocked(session));
        }

        if (_dispatcher is null || _dispatcher.CheckAccess())
        {
            return Task.FromResult(Run());
        }

        return _dispatcher.InvokeAsync(Run, DispatcherPriority.Normal, cancellationToken).Task;
    }

    private Task<(string SessionId, string PhaseId, string PhaseTitle)> ReadSessionSnapshotAsync(CancellationToken cancellationToken)
    {
        if (_directSession is not null)
        {
            var snap = _directSession.ReadSnapshot();
            return Task.FromResult((
                snap.Session?.SessionId ?? string.Empty,
                snap.Session?.CurrentPhaseId ?? string.Empty,
                snap.PhaseTitle));
        }

        (string, string, string) Read()
        {
            var view = _session();
            return (
                view.Session?.SessionId ?? string.Empty,
                view.Session?.CurrentPhaseId ?? string.Empty,
                view.PhaseTitle);
        }

        if (_dispatcher is null || _dispatcher.CheckAccess())
        {
            return Task.FromResult(Read());
        }

        return _dispatcher.InvokeAsync(Read, DispatcherPriority.Normal, cancellationToken).Task;
    }

    public event Action<SecretSubmissionsChanged>? SecretSubmissionsChanged
    {
        add
        {
            if (_feed is ISecretSubmissionStore store) store.SecretSubmissionsChanged += value;
        }
        remove
        {
            if (_feed is ISecretSubmissionStore store) store.SecretSubmissionsChanged -= value;
        }
    }

    public Task<IReadOnlyList<SecretSubmissionRecord>> ReadSecretSubmissionsAsync(
        string sessionId,
        string phaseId,
        CancellationToken cancellationToken) => _feed is ISecretSubmissionStore store
            ? store.ReadSecretSubmissionsAsync(sessionId, phaseId, cancellationToken)
            : Task.FromResult<IReadOnlyList<SecretSubmissionRecord>>([]);

    public Task<bool> TryUpsertSecretSubmissionAsync(
        SecretSubmissionRecord submission,
        int expectedRevision,
        Func<bool> isCurrent,
        ConditionalSecretSubmissionCommit commitIfCurrent,
        CancellationToken cancellationToken) => _feed is ISecretSubmissionStore store
            ? store.TryUpsertSecretSubmissionAsync(submission, expectedRevision, isCurrent, commitIfCurrent, cancellationToken)
            : Task.FromResult(false);

    public Task<bool> TryRevealSecretSubmissionsAsync(
        string sessionId,
        string phaseId,
        string submissionId,
        int expectedRevision,
        Func<bool> isCurrent,
        ConditionalSecretSubmissionCommit commitIfCurrent,
        CancellationToken cancellationToken) => _feed is ISecretSubmissionStore store
            ? store.TryRevealSecretSubmissionsAsync(sessionId, phaseId, submissionId, expectedRevision, isCurrent, commitIfCurrent, cancellationToken)
            : Task.FromResult(false);
}
