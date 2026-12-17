using System.IO;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Ports;
using Microsoft.Data.Sqlite;

namespace LocalDm.Tests;

/// <summary>
/// 回归验证：CommandDispatcher.DispatchAsync 必须将 SQLite/IO 存储故障翻译为脱敏的 STORAGE_FAILED 拒绝，
/// 同时保持 OperationCanceledException 正常传播，且不破坏既有提交/重复/版本冲突/暗表门禁行为。
/// </summary>
public sealed class CommandDispatcherStorageFaultTests
{
    public enum StoreFailureSite
    {
        FindReceipt,
        LoadSession,
        ReadCheckpointProgress,
        Commit,
    }

    public enum FaultKind
    {
        SqliteBusy,
        IoError,
    }

    private sealed class FaultingSessionStore : ISessionStore
    {
        private readonly Session _session;
        private readonly StoreFailureSite? _failureSite;
        private readonly Func<Exception>? _exceptionFactory;

        public FaultingSessionStore(
            Session session,
            StoreFailureSite? failureSite = null,
            Func<Exception>? exceptionFactory = null)
        {
            _session = session;
            _failureSite = failureSite;
            _exceptionFactory = exceptionFactory;
        }

        public IReadOnlyList<CheckpointProgress> CheckpointProgress { get; set; } = [];
        public OperationReceipt? ExistingReceipt { get; set; }

        public Task InitializeAsync(CancellationToken cancellationToken) => Task.CompletedTask;

        public Task<OperationReceipt?> FindReceiptAsync(string sessionId, string operationId, CancellationToken cancellationToken)
        {
            MaybeThrow(StoreFailureSite.FindReceipt);
            return Task.FromResult(ExistingReceipt);
        }

        public Task<Session?> LoadSessionAsync(string sessionId, CancellationToken cancellationToken)
        {
            MaybeThrow(StoreFailureSite.LoadSession);
            return Task.FromResult<Session?>(_session);
        }

        public Task<IReadOnlyList<CheckpointProgress>> ReadCheckpointProgressAsync(string sessionId, CancellationToken cancellationToken)
        {
            MaybeThrow(StoreFailureSite.ReadCheckpointProgress);
            return Task.FromResult(CheckpointProgress);
        }

        public Task CommitAsync(
            Session current,
            Session next,
            GameCommand command,
            GameEvent gameEvent,
            OperationReceipt receipt,
            CancellationToken cancellationToken)
        {
            MaybeThrow(StoreFailureSite.Commit);
            return Task.CompletedTask;
        }

        public Task<IReadOnlyList<GameEvent>> ReadEventsAsync(string sessionId, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<GameEvent>>([]);

        public Task SaveSessionAsync(Session session, CancellationToken cancellationToken) => Task.CompletedTask;

        public Task<IReadOnlyList<StoredSessionRef>> ListSessionsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<StoredSessionRef>>([]);

        public Task SaveDmConversationAsync(string sessionId, DmConversationSnapshot snapshot, CancellationToken cancellationToken) =>
            Task.CompletedTask;

        public Task<DmConversationSnapshot?> LoadDmConversationAsync(string sessionId, CancellationToken cancellationToken) =>
            Task.FromResult<DmConversationSnapshot?>(null);

        private void MaybeThrow(StoreFailureSite site)
        {
            if (_failureSite == site && _exceptionFactory is not null)
            {
                throw _exceptionFactory();
            }
        }
    }

    private static Session PlayingSession(ScriptPackage package) =>
        SyntheticPackage.NewSession() with
        {
            State = SessionState.Playing,
            CurrentPhaseId = package.Phases[0].PhaseId,
            Revision = 1,
        };

    private static Exception CreateFault(FaultKind kind) => kind switch
    {
        FaultKind.SqliteBusy => new SqliteException("SQLite Error 5: 'database is locked' at C:\\secret\\sessions.db", 5),
        FaultKind.IoError => new IOException("Disk full while writing /var/private/sessions.db"),
        _ => throw new ArgumentOutOfRangeException(nameof(kind), kind, null),
    };

    [Theory]
    [InlineData(StoreFailureSite.FindReceipt, FaultKind.SqliteBusy)]
    [InlineData(StoreFailureSite.FindReceipt, FaultKind.IoError)]
    [InlineData(StoreFailureSite.LoadSession, FaultKind.SqliteBusy)]
    [InlineData(StoreFailureSite.LoadSession, FaultKind.IoError)]
    [InlineData(StoreFailureSite.ReadCheckpointProgress, FaultKind.SqliteBusy)]
    [InlineData(StoreFailureSite.ReadCheckpointProgress, FaultKind.IoError)]
    [InlineData(StoreFailureSite.Commit, FaultKind.SqliteBusy)]
    [InlineData(StoreFailureSite.Commit, FaultKind.IoError)]
    public async Task Storage_faults_return_sanitized_STORAGE_FAILED_rejection(
        StoreFailureSite site,
        FaultKind kind)
    {
        var package = SyntheticPackage.Create();
        var session = PlayingSession(package);
        var store = new FaultingSessionStore(session, site, () => CreateFault(kind));
        var dispatcher = new CommandDispatcher(store);

        // Use Advance so ReadCheckpointProgressAsync is also exercised.
        var command = SyntheticPackage.Command(GameCommandType.Advance, session.Revision, "op-fault-" + site + "-" + kind);

        var result = await dispatcher.DispatchAsync(command, package, TestContext.Current.CancellationToken);

        Assert.Equal(DispatchOutcome.Rejected, result.Outcome);
        Assert.NotNull(result.Rejection);
        Assert.Equal(DomainErrorCode.STORAGE_FAILED, result.Rejection!.Code);
        Assert.False(string.IsNullOrWhiteSpace(result.Rejection.PublicReason));
        Assert.DoesNotContain("SQLite", result.Rejection.PublicReason, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("database is locked", result.Rejection.PublicReason, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("sessions.db", result.Rejection.PublicReason, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("Disk full", result.Rejection.PublicReason, StringComparison.OrdinalIgnoreCase);
    }

    [Theory]
    [InlineData(StoreFailureSite.FindReceipt)]
    [InlineData(StoreFailureSite.LoadSession)]
    [InlineData(StoreFailureSite.ReadCheckpointProgress)]
    [InlineData(StoreFailureSite.Commit)]
    public async Task OperationCanceledException_is_not_swallowed(StoreFailureSite site)
    {
        var package = SyntheticPackage.Create();
        var session = PlayingSession(package);
        var store = new FaultingSessionStore(session, site, () => new OperationCanceledException("caller cancelled"));
        var dispatcher = new CommandDispatcher(store);
        var command = SyntheticPackage.Command(GameCommandType.Advance, session.Revision, "op-cancel-" + site);

        await Assert.ThrowsAsync<OperationCanceledException>(
            () => dispatcher.DispatchAsync(command, package, TestContext.Current.CancellationToken));
    }

    [Fact]
    public async Task Existing_committed_duplicate_stale_and_checkpoint_gate_behaviors_remain_intact()
    {
        var ct = TestContext.Current.CancellationToken;
        var basePkg = SyntheticPackage.Create();
        var gatedPkg = basePkg with
        {
            Phases =
            [
                basePkg.Phases[0] with
                {
                    Checkpoints = [new PhaseCheckpoint("cp-1", "必过节点", "轻提示", RequiredToAdvance: true)],
                },
                .. basePkg.Phases.Skip(1),
            ],
        };
        var session = PlayingSession(gatedPkg);

        // 1. Checkpoint gate blocks advance when required checkpoint is unsolved.
        var gatedStore = new FaultingSessionStore(session);
        var gatedDispatcher = new CommandDispatcher(gatedStore);
        var blocked = await gatedDispatcher.DispatchAsync(
            SyntheticPackage.Command(GameCommandType.Advance, session.Revision, "op-gated"),
            gatedPkg,
            ct);
        Assert.Equal(DispatchOutcome.Rejected, blocked.Outcome);
        Assert.Equal(DomainErrorCode.CHECKPOINT_GATE_UNMET, blocked.Rejection!.Code);

        // 2. Stale revision is still rejected with STALE_REVISION.
        var stale = await gatedDispatcher.DispatchAsync(
            SyntheticPackage.Command(GameCommandType.Advance, session.Revision + 99, "op-stale"),
            gatedPkg,
            ct);
        Assert.Equal(DispatchOutcome.Rejected, stale.Outcome);
        Assert.Equal(DomainErrorCode.STALE_REVISION, stale.Rejection!.Code);

        // 3. Duplicate receipt with same payload returns Duplicate.
        var dupCmd = SyntheticPackage.Command(GameCommandType.Pause, session.Revision, "op-dup");
        gatedStore.ExistingReceipt = new OperationReceipt
        {
            SessionId = dupCmd.SessionId,
            OperationId = dupCmd.OperationId,
            PayloadFingerprint = dupCmd.PayloadFingerprint(),
            Revision = session.Revision + 1,
            Type = dupCmd.Type,
            CommittedAtUnixMs = 1,
        };
        var duplicate = await gatedDispatcher.DispatchAsync(dupCmd, gatedPkg, ct);
        Assert.Equal(DispatchOutcome.Duplicate, duplicate.Outcome);

        // 4. Normal commit succeeds when no fault is present.
        gatedStore.ExistingReceipt = null;
        var committed = await gatedDispatcher.DispatchAsync(
            SyntheticPackage.Command(GameCommandType.Pause, session.Revision, "op-ok"),
            gatedPkg,
            ct);
        Assert.Equal(DispatchOutcome.Committed, committed.Outcome);
        Assert.NotNull(committed.Projection);
    }
}
