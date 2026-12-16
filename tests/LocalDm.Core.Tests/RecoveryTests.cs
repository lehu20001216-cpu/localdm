using System.IO;
using LocalDm.Core.Domain;
using LocalDm.Core.Game;
using LocalDm.Core.Ports;
using LocalDm.Infrastructure.Storage;
using Microsoft.Data.Sqlite;

namespace LocalDm.Tests;

/// <summary>T039 / T048：强退恢复、包指纹失配、恢复后 SpeechState=Idle。</summary>
public sealed class RecoveryTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-rec-" + Guid.NewGuid().ToString("N"));
    private readonly ScriptPackage _package = SyntheticPackage.Create();

    public RecoveryTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try
        {
            Directory.Delete(_root, recursive: true);
        }
        catch (IOException)
        {
        }
    }

    [Fact]
    public async Task Committed_operations_survive_restart_with_same_revision()
    {
        var dbPath = Path.Combine(_root, "sessions.db");
        using (var store = new SessionStore(dbPath))
        {
            await store.InitializeAsync(TestContext.Current.CancellationToken);
            await store.SaveSessionAsync(SyntheticPackage.NewSession(), TestContext.Current.CancellationToken);
            var dispatcher = new CommandDispatcher(store);
            await dispatcher.DispatchAsync(
                SyntheticPackage.Command(GameCommandType.Start, 0, "op-1"),
                _package,
                TestContext.Current.CancellationToken);
        }


        // 重新打开 = 强退后重启
        using var reopened = new SessionStore(dbPath);
        await reopened.InitializeAsync(TestContext.Current.CancellationToken);
        var recovery = new SessionRecovery(reopened);

        var result = await recovery.RecoverAsync(_package, "session-1", TestContext.Current.CancellationToken);

        Assert.True(result.Recovered);
        Assert.Equal(1, result.Session!.Revision);
        Assert.Equal(SessionState.Playing, result.Session.State);
        Assert.Equal(SpeechState.Idle, SessionRecovery.RestoredSpeechState);
    }

    [Fact]
    public async Task Package_fingerprint_mismatch_blocks_recovery()
    {
        var dbPath = Path.Combine(_root, "sessions.db");
        using (var store = new SessionStore(dbPath))
        {
            await store.InitializeAsync(TestContext.Current.CancellationToken);
            var foreign = SyntheticPackage.NewSession() with { ManifestHash = new string('d', 64) };
            await store.SaveSessionAsync(foreign, TestContext.Current.CancellationToken);
        }

        using var reopened = new SessionStore(dbPath);
        var result = await new SessionRecovery(reopened).RecoverAsync(
            _package,
            "session-1",
            TestContext.Current.CancellationToken);

        Assert.False(result.Recovered);
        Assert.Equal(DomainErrorCode.PACKAGE_MISMATCH, result.ErrorCode);
    }

    [Fact]
    public async Task Changed_source_file_blocks_recovery()
    {
        var sourcePath = Path.Combine(_root, "source.pdf");
        await File.WriteAllTextAsync(sourcePath, "原始内容", TestContext.Current.CancellationToken);
        var hash = ManifestFingerprint.ComputeSha256(sourcePath);

        var file = new SourceFile
        {
            FileId = "src",
            PrivatePath = sourcePath,
            ContentHash = hash,
            PageCount = 1,
            Origin = SourceOrder.PageOrder,
            ToolIdentity = "mineru 4.0.1",
            ParseState = FileParseState.Complete,
        };
        var manifestHash = ManifestFingerprint.Compute([file]);
        var package = _package with { SourceFiles = [file], ManifestHash = manifestHash };

        var dbPath = Path.Combine(_root, "sessions.db");
        using (var store = new SessionStore(dbPath))
        {
            await store.InitializeAsync(TestContext.Current.CancellationToken);
            var session = SyntheticPackage.NewSession() with { ManifestHash = manifestHash };
            await store.SaveSessionAsync(session, TestContext.Current.CancellationToken);
        }

        await File.WriteAllTextAsync(sourcePath, "被改动的内容", TestContext.Current.CancellationToken);

        using var reopened = new SessionStore(dbPath);
        var result = await new SessionRecovery(reopened).RecoverAsync(package, "session-1", TestContext.Current.CancellationToken);

        Assert.False(result.Recovered);
        Assert.Equal(DomainErrorCode.PACKAGE_MISMATCH, result.ErrorCode);
        Assert.Contains("改动", result.PublicReason!, StringComparison.Ordinal);
    }

    [Fact]
    public async Task Unknown_session_is_reported_without_creating_state()
    {
        using var store = new SessionStore(Path.Combine(_root, "sessions.db"));
        await store.InitializeAsync(TestContext.Current.CancellationToken);

        var result = await new SessionRecovery(store).RecoverAsync(
            _package,
            "missing-session",
            TestContext.Current.CancellationToken);

        Assert.False(result.Recovered);
        Assert.Equal(DomainErrorCode.INVALID_INPUT, result.ErrorCode);
        Assert.Null(result.Session);
    }

    [Fact]
    public async Task Corrupt_database_header_returns_storage_failed_without_mutating_file()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = Path.Combine(_root, "corrupt-header.db");
        var corruptBytes = System.Text.Encoding.UTF8.GetBytes("corrupt-sqlite-archive-header-bytes");
        await File.WriteAllBytesAsync(dbPath, corruptBytes, ct);

        using var store = new SessionStore(dbPath);
        var result = await new SessionRecovery(store).RecoverAsync(_package, "session-1", ct);

        Assert.False(result.Recovered);
        Assert.Equal(DomainErrorCode.STORAGE_FAILED, result.ErrorCode);
        Assert.Null(result.Session);
        Assert.Equal(corruptBytes.Length, new FileInfo(dbPath).Length);
        Assert.Equal(corruptBytes, await File.ReadAllBytesAsync(dbPath, ct));
    }

    [Fact]
    public async Task Truncated_database_returns_storage_failed()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = Path.Combine(_root, "truncated.db");
        using (var store = new SessionStore(dbPath))
        {
            await store.InitializeAsync(ct);
            await store.SaveSessionAsync(SyntheticPackage.NewSession(), ct);
        }

        // Truncate the valid SQLite archive mid-header/page to simulate a torn write or truncated disk file.
        var fullBytes = await File.ReadAllBytesAsync(dbPath, ct);
        Assert.True(fullBytes.Length > 512);
        await File.WriteAllBytesAsync(dbPath, fullBytes[..512], ct);

        using var reopened = new SessionStore(dbPath);
        var result = await new SessionRecovery(reopened).RecoverAsync(_package, "session-1", ct);

        Assert.False(result.Recovered);
        Assert.Equal(DomainErrorCode.STORAGE_FAILED, result.ErrorCode);
        Assert.Null(result.Session);
    }

    [Fact]
    public async Task SqliteException_during_LoadSessionAsync_returns_storage_failed()
    {
        var ct = TestContext.Current.CancellationToken;
        var store = new FaultyLoadSessionStore(_ => throw new SqliteException("database disk image is malformed", 11));

        var result = await new SessionRecovery(store).RecoverAsync(_package, "session-1", ct);

        Assert.False(result.Recovered);
        Assert.Equal(DomainErrorCode.STORAGE_FAILED, result.ErrorCode);
        Assert.Null(result.Session);
    }

    [Fact]
    public async Task OperationCanceledException_during_LoadSessionAsync_is_not_swallowed()
    {
        using var cts = new CancellationTokenSource();
        cts.Cancel();
        var store = new FaultyLoadSessionStore(ct =>
        {
            ct.ThrowIfCancellationRequested();
            return Task.FromResult<Session?>(null);
        });

        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            new SessionRecovery(store).RecoverAsync(_package, "session-1", cts.Token));
    }

    private sealed class FaultyLoadSessionStore(Func<CancellationToken, Task<Session?>> onLoad) : ISessionStore
    {
        public Task InitializeAsync(CancellationToken cancellationToken) => Task.CompletedTask;

        public Task<Session?> LoadSessionAsync(string sessionId, CancellationToken cancellationToken) =>
            onLoad(cancellationToken);

        public Task<OperationReceipt?> FindReceiptAsync(string sessionId, string operationId, CancellationToken cancellationToken) =>
            throw new NotSupportedException();

        public Task CommitAsync(
            Session current,
            Session next,
            GameCommand command,
            GameEvent gameEvent,
            OperationReceipt receipt,
            CancellationToken cancellationToken) =>
            throw new NotSupportedException();

        public Task<IReadOnlyList<GameEvent>> ReadEventsAsync(string sessionId, CancellationToken cancellationToken) =>
            throw new NotSupportedException();

        public Task SaveSessionAsync(Session session, CancellationToken cancellationToken) =>
            throw new NotSupportedException();

        public Task<IReadOnlyList<StoredSessionRef>> ListSessionsAsync(CancellationToken cancellationToken) =>
            throw new NotSupportedException();

        public Task SaveDmConversationAsync(string sessionId, DmConversationSnapshot snapshot, CancellationToken cancellationToken) =>
            throw new NotSupportedException();

        public Task<DmConversationSnapshot?> LoadDmConversationAsync(string sessionId, CancellationToken cancellationToken) =>
            throw new NotSupportedException();
    }
}
