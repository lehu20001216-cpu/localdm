using System.IO;
using LocalDm.App.ViewModels;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using Microsoft.Data.Sqlite;

namespace LocalDm.Tests;

/// <summary>
/// 回归验证：PC 端 SessionViewModel.ExecuteAsync 与平板端 ExecuteFromTabletAsync 在存储故障时
/// 必须更新脱敏 Status、将 StatusIsSuccess 置为 false、释放 Busy 标志，并返回 HTTP 503 STORAGE_FAILED。
/// </summary>
public sealed class SessionViewModelStorageFaultTests
{
    private sealed class ThrowingSessionStore(Session session, Func<Exception> fault) : ISessionStore
    {
        public Task InitializeAsync(CancellationToken cancellationToken) => Task.CompletedTask;
        public Task<OperationReceipt?> FindReceiptAsync(string sessionId, string operationId, CancellationToken cancellationToken) =>
            throw fault();
        public Task<Session?> LoadSessionAsync(string sessionId, CancellationToken cancellationToken) =>
            Task.FromResult<Session?>(session);
        public Task CommitAsync(Session current, Session next, GameCommand command, GameEvent gameEvent, OperationReceipt receipt, CancellationToken cancellationToken) =>
            throw fault();
        public Task<IReadOnlyList<GameEvent>> ReadEventsAsync(string sessionId, CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<GameEvent>>([]);
        public Task SaveSessionAsync(Session s, CancellationToken cancellationToken) => Task.CompletedTask;
        public Task<IReadOnlyList<StoredSessionRef>> ListSessionsAsync(CancellationToken cancellationToken) =>
            Task.FromResult<IReadOnlyList<StoredSessionRef>>([]);
        public Task SaveDmConversationAsync(string sessionId, DmConversationSnapshot snapshot, CancellationToken cancellationToken) =>
            Task.CompletedTask;
        public Task<DmConversationSnapshot?> LoadDmConversationAsync(string sessionId, CancellationToken cancellationToken) =>
            Task.FromResult<DmConversationSnapshot?>(null);
    }

    private static (ScriptPackage Package, Session Session) CreatePlayingState()
    {
        var package = SyntheticPackage.Create();
        var session = SyntheticPackage.NewSession() with
        {
            State = SessionState.Playing,
            CurrentPhaseId = package.Phases[0].PhaseId,
            Revision = 1,
        };
        return (package, session);
    }

    [Fact]
    public async Task ExecuteAsync_updates_status_and_clears_busy_on_sqlite_fault_without_failing_RelayCommand()
    {
        var (package, session) = CreatePlayingState();
        var store = new ThrowingSessionStore(
            session,
            () => new SqliteException("SQLite Error 5: 'database is locked' at C:\\secret\\sessions.db", 5));
        var view = new SessionViewModel(new CommandDispatcher(store));
        view.Attach(package, session);

        Exception? commandError = null;
        view.AdvanceCommand.ExecutionFailed += (_, ex) => commandError = ex;

        var done = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        view.AdvanceCommand.CanExecuteChanged += (_, _) =>
        {
            if (view.AdvanceCommand.CanExecute(null) && !string.IsNullOrEmpty(view.Status))
            {
                done.TrySetResult();
            }
        };

        view.AdvanceCommand.Execute(null);
        await done.Task.WaitAsync(TimeSpan.FromSeconds(5), TestContext.Current.CancellationToken);

        Assert.Null(commandError);
        Assert.False(view.Busy);
        Assert.False(view.StatusIsSuccess);
        Assert.Equal("存档写入失败，操作未生效。", view.Status);
        Assert.Equal(1, view.Revision);
    }

    [Fact]
    public async Task ExecuteAsync_catches_unexpected_exception_and_resets_busy_and_status()
    {
        var (package, session) = CreatePlayingState();
        var store = new ThrowingSessionStore(
            session,
            () => new NotSupportedException("raw internal path /secret/sessions.db"));
        var view = new SessionViewModel(new CommandDispatcher(store));
        view.Attach(package, session);

        await view.ExecuteAsync(GameCommandType.Advance);

        Assert.False(view.Busy);
        Assert.False(view.StatusIsSuccess);
        Assert.Equal("存档写入失败，操作未生效。", view.Status);
        Assert.DoesNotContain("sessions.db", view.Status, StringComparison.OrdinalIgnoreCase);
        Assert.Equal(1, view.Revision);
    }

    [Fact]
    public async Task ExecuteFromTabletAsync_returns_http_503_STORAGE_FAILED_and_updates_host_status()
    {
        var (package, session) = CreatePlayingState();
        var store = new ThrowingSessionStore(
            session,
            () => new IOException("disk full at /var/data/sessions.db"));
        var view = new SessionViewModel(new CommandDispatcher(store));
        view.Attach(package, session);

        var context = new TabletActionContext(
            session.SessionId,
            ContentGeneration: 0,
            PhaseId: session.CurrentPhaseId!,
            ExpectedRevision: session.Revision,
            OperationId: "op-tablet-storage-fail");

        var result = await view.ExecuteFromTabletAsync(
            TabletUiControlKind.Advance,
            context,
            TestContext.Current.CancellationToken);

        Assert.False(result.Ok);
        Assert.Equal("STORAGE_FAILED", result.Code);
        Assert.Equal(503, result.HttpStatus);
        Assert.Equal("存档写入失败，操作未生效。", result.Message);
        Assert.False(view.Busy);
        Assert.False(view.StatusIsSuccess);
        Assert.Equal("存档写入失败，操作未生效。", view.Status);
    }

    [Fact]
    public async Task ExecuteFromTabletAsync_catches_unexpected_exception_and_returns_http_503()
    {
        var (package, session) = CreatePlayingState();
        var store = new ThrowingSessionStore(
            session,
            () => new NotSupportedException("unexpected driver fault"));
        var view = new SessionViewModel(new CommandDispatcher(store));
        view.Attach(package, session);

        var context = new TabletActionContext(
            session.SessionId,
            ContentGeneration: 0,
            PhaseId: session.CurrentPhaseId!,
            ExpectedRevision: session.Revision,
            OperationId: "op-tablet-unexpected");

        var result = await view.ExecuteFromTabletAsync(
            TabletUiControlKind.Advance,
            context,
            TestContext.Current.CancellationToken);

        Assert.False(result.Ok);
        Assert.Equal("STORAGE_FAILED", result.Code);
        Assert.Equal(503, result.HttpStatus);
        Assert.Equal("存档写入失败，操作未生效。", result.Message);
        Assert.False(view.Busy);
        Assert.False(view.StatusIsSuccess);
        Assert.Equal("存档写入失败，操作未生效。", view.Status);
    }

    [Fact]
    public async Task ExecuteFromTabletAsync_propagates_OperationCanceledException_and_clears_busy()
    {
        var (package, session) = CreatePlayingState();
        var store = new ThrowingSessionStore(
            session,
            () => new OperationCanceledException("cancelled"));
        var view = new SessionViewModel(new CommandDispatcher(store));
        view.Attach(package, session);

        var context = new TabletActionContext(
            session.SessionId,
            ContentGeneration: 0,
            PhaseId: session.CurrentPhaseId!,
            ExpectedRevision: session.Revision,
            OperationId: "op-tablet-cancel");

        await Assert.ThrowsAsync<OperationCanceledException>(
            () => view.ExecuteFromTabletAsync(
                TabletUiControlKind.Advance,
                context,
                TestContext.Current.CancellationToken));

        Assert.False(view.Busy);
    }
}
