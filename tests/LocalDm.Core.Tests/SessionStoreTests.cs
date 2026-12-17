using System.IO;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;
using Microsoft.Data.Sqlite;

namespace LocalDm.Tests;

/// <summary>T011 / T039：receipt 唯一、revision 从 0 起恰加 1、事务失败三者均不变。</summary>
public sealed class SessionStoreTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-tests-" + Guid.NewGuid().ToString("N"));

    public SessionStoreTests() => Directory.CreateDirectory(_root);

    public void Dispose()
    {
        try
        {
            Directory.Delete(_root, recursive: true);
        }
        catch (IOException)
        {
            // 测试清理失败不影响断言结论
        }
    }

    private SessionStore NewStore() => new(Path.Combine(_root, "sessions.db"));

    private static Session NewSession(string id = "s1") => new()
    {
        SessionId = id,
        PackageId = "pkg",
        PackageVersion = "1",
        ManifestHash = new string('a', 64),
        State = SessionState.Prepared,
        CurrentPhaseId = null,
        Revision = 0,
        ReleasedMaterialIds = [],
    };

    [Fact]
    public async Task Revision_starts_at_zero_and_increments_by_exactly_one()
    {
        using var store = NewStore();
        await store.InitializeAsync(TestContext.Current.CancellationToken);
        var current = NewSession();
        await store.SaveSessionAsync(current, TestContext.Current.CancellationToken);

        var next = current with { Revision = current.Revision + 1, State = SessionState.Playing };
        var command = new GameCommand
        {
            SessionId = current.SessionId,
            OperationId = "op1",
            ExpectedRevision = 0,
            Type = GameCommandType.Start,
        };
        await store.CommitAsync(
            current,
            next,
            command,
            NewEvent(next, command),
            NewReceipt(next, command),
            TestContext.Current.CancellationToken);

        var loaded = await store.LoadSessionAsync("s1", TestContext.Current.CancellationToken);
        Assert.NotNull(loaded);
        Assert.Equal(1, loaded!.Revision);
        Assert.Equal(SessionState.Playing, loaded.State);
    }

    /// <summary>存一局：开局事件 + 一问一答。</summary>
    private static async Task SeedPlayedSessionAsync(SessionStore store, string id, CancellationToken ct)
    {
        var current = NewSession(id);
        await store.SaveSessionAsync(current, ct);
        var next = current with { Revision = 1, State = SessionState.Playing };
        var command = new GameCommand { SessionId = id, OperationId = "op1", ExpectedRevision = 0, Type = GameCommandType.Start };
        await store.CommitAsync(current, next, command, NewEvent(next, command), NewReceipt(next, command), ct);
        await store.SaveDmConversationAsync(id, new DmConversationSnapshot
        {
            Turns = [new MagpieMessage { Role = "user", Content = "玩家问题甲" }, new MagpieMessage { Role = "assistant", Content = "主持回答乙" }],
        }, ct);
    }

    [Fact]
    public async Task Archiving_a_played_session_writes_timeline_and_conversation_and_skips_empty_ones()
    {
        var ct = TestContext.Current.CancellationToken;
        using var store = NewStore();
        await store.InitializeAsync(ct);
        await SeedPlayedSessionAsync(store, "s1", ct);

        var path = await SessionExport.ArchiveAsync(store, "s1", "测试:剧本", ct);

        Assert.NotNull(path);
        Assert.Equal(Path.Combine(_root, "playlogs"), Path.GetDirectoryName(path));
        Assert.StartsWith("测试_剧本-", Path.GetFileName(path));
        var text = await File.ReadAllTextAsync(path!, ct);
        Assert.Contains("Start", text);
        Assert.Contains("玩家问题甲", text);
        Assert.Contains("主持回答乙", text);
        Assert.Null(await SessionExport.ArchiveAsync(store, "never-played", "空局", ct));
    }

    [Fact]
    public async Task Diagnostics_bundle_defaults_to_logs_and_includes_only_an_explicitly_selected_session()
    {
        var ct = TestContext.Current.CancellationToken;
        using var store = NewStore();
        await store.InitializeAsync(ct);
        await SeedPlayedSessionAsync(store, "s1", ct);
        await SeedPlayedSessionAsync(store, "s2", ct);
        Directory.CreateDirectory(Path.Combine(_root, "logs"));
        await File.WriteAllTextAsync(Path.Combine(_root, "logs", "run-20261025.log"), "[12:00:00] App: 软件启动", ct);
        await File.WriteAllTextAsync(Path.Combine(_root, "settings.json"), "{\"lightTheme\":false}", ct);
        Directory.CreateDirectory(Path.Combine(_root, "secrets"));
        await File.WriteAllTextAsync(Path.Combine(_root, "secrets", "key"), "secret", ct);
        await SessionExport.ArchiveAsync(store, "s1", "剧本", ct);

        var defaultPath = Path.Combine(_root, "bundle.zip");
        await DiagnosticsBundle.CreateAsync(store, defaultPath, ct);

        using (var zip = System.IO.Compression.ZipFile.OpenRead(defaultPath))
        {
            var names = zip.Entries.Select(e => e.FullName).ToArray();
            Assert.Contains("logs/run-20261025.log", names);
            Assert.DoesNotContain("settings.json", names);
            Assert.DoesNotContain(names, n => n.StartsWith("sessions/", StringComparison.Ordinal));
            Assert.DoesNotContain(names, n => n.StartsWith("playlogs/", StringComparison.Ordinal));
            Assert.DoesNotContain(names, n => n.Contains("secret", StringComparison.OrdinalIgnoreCase));
        }

        var selectedPath = Path.Combine(_root, "selected-bundle.zip");
        await DiagnosticsBundle.CreateAsync(store, selectedPath, ct, "s1");
        using var selected = System.IO.Compression.ZipFile.OpenRead(selectedPath);
        var selectedNames = selected.Entries.Select(e => e.FullName).ToArray();
        Assert.Contains("sessions/s1.md", selectedNames);
        Assert.DoesNotContain("sessions/s2.md", selectedNames);
        Assert.DoesNotContain(selectedNames, n => n.StartsWith("playlogs/", StringComparison.Ordinal));
        using var reader = new StreamReader(selected.GetEntry("sessions/s1.md")!.Open());
        Assert.Contains("玩家问题甲", await reader.ReadToEndAsync(ct), StringComparison.Ordinal);
    }

    [Fact]
    public async Task Public_message_history_reads_latest_and_earlier_pages_in_display_order_without_changing_incremental_reads()
    {
        var ct = TestContext.Current.CancellationToken;
        using var store = NewStore();
        await store.InitializeAsync(ct);
        for (var index = 1; index <= 11; index++)
        {
            await store.AppendPublicMessageAsync(new PublicMessage
            {
                SessionId = "s1",
                MessageId = $"m{index}",
                Author = PublicMessageAuthor.Host,
                Text = $"合成消息 {index}",
                CreatedAt = DateTimeOffset.UnixEpoch,
                Kind = PublicMessageKind.HostReply,
            }, ct);
        }

        var latest = await store.ReadLatestPublicMessagesAsync("s1", 4, ct);
        Assert.Equal(new long[] { 8, 9, 10, 11 }, latest.Messages.Select(m => m.Sequence));
        Assert.True(latest.HasEarlierMessages);

        var earlier = await store.ReadEarlierPublicMessagesAsync("s1", 8, 4, ct);
        Assert.Equal(new long[] { 4, 5, 6, 7 }, earlier.Messages.Select(m => m.Sequence));
        Assert.True(earlier.HasEarlierMessages);

        var first = await store.ReadEarlierPublicMessagesAsync("s1", 4, 4, ct);
        Assert.Equal(new long[] { 1, 2, 3 }, first.Messages.Select(m => m.Sequence));
        Assert.False(first.HasEarlierMessages);

        var incremental = await store.ReadPublicMessagesAsync("s1", 9, 10, ct);
        Assert.Equal(new long[] { 10, 11 }, incremental.Select(m => m.Sequence));
    }

    [Theory]
    [InlineData(1)]
    [InlineData(5)]
    public async Task Restart_removes_only_the_current_sessions_tablet_ballots(int count)
    {
        var ct = TestContext.Current.CancellationToken;
        using var store = NewStore();
        await store.InitializeAsync(ct);
        foreach (var id in new[] { "s1", "s2" })
        {
            await store.SaveSessionAsync(NewSession(id), ct);
            using var db = new SqliteConnection($"Data Source={Path.Combine(_root, "sessions.db")};Pooling=False");
            await db.OpenAsync(ct);
            for (var i = 0; i < count; i++)
            {
                await using var insert = db.CreateCommand();
                insert.CommandText = "INSERT INTO tablet_vote_ballots VALUES ($id, 'round', 'vote', $voter, 'target', $op, 0)";
                insert.Parameters.AddWithValue("$id", id);
                insert.Parameters.AddWithValue("$voter", $"voter-{i}");
                insert.Parameters.AddWithValue("$op", $"op-{i}");
                await insert.ExecuteNonQueryAsync(ct);
            }
        }

        await store.DeleteSessionAsync("s1", ct);
        await store.SaveSessionAsync(NewSession("s1"), ct);
        using var check = new SqliteConnection($"Data Source={Path.Combine(_root, "sessions.db")};Pooling=False");
        await check.OpenAsync(ct);
        await using var tally = check.CreateCommand();
        tally.CommandText = "SELECT COUNT(*) FROM tablet_vote_ballots WHERE session_id = 's1'";
        Assert.Equal(0L, (long)(await tally.ExecuteScalarAsync(ct))!);
        tally.CommandText = "SELECT COUNT(*) FROM tablet_vote_ballots WHERE session_id = 's2'";
        Assert.Equal((long)count, (long)(await tally.ExecuteScalarAsync(ct))!);
    }

    [Fact]
    public async Task Deleting_a_session_removes_its_progress_and_conversation_but_not_other_sessions()
    {
        var ct = TestContext.Current.CancellationToken;
        using var store = NewStore();
        await store.InitializeAsync(ct);
        foreach (var id in new[] { "s1", "s2" })
        {
            var current = NewSession(id);
            await store.SaveSessionAsync(current, ct);
            var next = current with { Revision = 1, State = SessionState.Playing };
            var command = new GameCommand
            {
                SessionId = id,
                OperationId = "op1",
                ExpectedRevision = 0,
                Type = GameCommandType.Start,
            };
            await store.CommitAsync(current, next, command, NewEvent(next, command), NewReceipt(next, command), ct);
            await store.SaveDmConversationAsync(id, new DmConversationSnapshot { Memo = "备忘", Turns = [] }, ct);
        }

        await store.DeleteSessionAsync("s1", ct);

        Assert.Null(await store.LoadSessionAsync("s1", ct));
        Assert.Empty(await store.ReadEventsAsync("s1", ct));
        Assert.Null(await store.FindReceiptAsync("s1", "op1", ct));
        Assert.Null(await store.LoadDmConversationAsync("s1", ct));
        Assert.Equal(SessionState.Playing, (await store.LoadSessionAsync("s2", ct))!.State);
        Assert.NotNull(await store.LoadDmConversationAsync("s2", ct));
    }

    [Fact]
    public async Task Commit_with_wrong_revision_is_stale_and_changes_nothing()
    {
        using var store = NewStore();
        await store.InitializeAsync(TestContext.Current.CancellationToken);
        var current = NewSession();
        await store.SaveSessionAsync(current, TestContext.Current.CancellationToken);

        var next = current with { Revision = 1, State = SessionState.Playing };
        var command = new GameCommand
        {
            SessionId = "s1",
            OperationId = "op-stale",
            ExpectedRevision = 5,
            Type = GameCommandType.Start,
        };

        await Assert.ThrowsAsync<DomainRuleException>(() => store.CommitAsync(
            current,
            next,
            command,
            NewEvent(next, command),
            NewReceipt(next, command),
            TestContext.Current.CancellationToken));

        Assert.Empty(await store.ReadEventsAsync("s1", TestContext.Current.CancellationToken));
        Assert.Null(await store.FindReceiptAsync("s1", "op-stale", TestContext.Current.CancellationToken));
        var loaded = await store.LoadSessionAsync("s1", TestContext.Current.CancellationToken);
        Assert.Equal(0, loaded!.Revision);
    }

    [Fact]
    public async Task Fault_before_event_write_leaves_all_three_unchanged()
    {
        await AssertFaultLeavesNothingAsync(TransactionFaultPoint.BeforeEventWrite);
    }

    [Fact]
    public async Task Fault_after_event_write_rolls_back_event_and_receipt()
    {
        await AssertFaultLeavesNothingAsync(TransactionFaultPoint.AfterEventWrite);
    }

    [Fact]
    public async Task Fault_before_commit_rolls_back_everything()
    {
        await AssertFaultLeavesNothingAsync(TransactionFaultPoint.BeforeCommit);
    }

    [Fact]
    public async Task Rollback_failure_during_CommitAsync_preserves_original_storage_exception()
    {
        var ct = TestContext.Current.CancellationToken;
        using var store = NewStore();
        await store.InitializeAsync(ct);
        var current = NewSession();
        await store.SaveSessionAsync(current, ct);

        var rollbackAttempted = false;
        var primaryException = new SqliteException("SQLite Error 10: 'disk I/O error'", 10);
        store.FaultInjector = point =>
        {
            if (point == TransactionFaultPoint.BeforeCommit)
            {
                throw primaryException;
            }
        };
        store.RollbackTransactionAsync = (_, _) =>
        {
            rollbackAttempted = true;
            throw new InvalidOperationException("secondary rollback failure");
        };

        var next = current with { Revision = 1, State = SessionState.Playing };
        var command = new GameCommand
        {
            SessionId = "s1",
            OperationId = "op-rollback-fail",
            ExpectedRevision = 0,
            Type = GameCommandType.Start,
        };

        var thrown = await Assert.ThrowsAsync<SqliteException>(() => store.CommitAsync(
            current,
            next,
            command,
            NewEvent(next, command),
            NewReceipt(next, command),
            ct));

        Assert.True(rollbackAttempted);
        Assert.Same(primaryException, thrown);

        store.FaultInjector = null;
        store.RollbackTransactionAsync = null;
        Assert.Empty(await store.ReadEventsAsync("s1", ct));
        Assert.Null(await store.FindReceiptAsync("s1", command.OperationId, ct));
        var loaded = await store.LoadSessionAsync("s1", ct);
        Assert.Equal(0, loaded!.Revision);
        Assert.Equal(SessionState.Prepared, loaded.State);
    }

    [Fact]
    public async Task Same_operation_id_twice_returns_duplicate_not_second_revision()
    {
        using var store = NewStore();
        await store.InitializeAsync(TestContext.Current.CancellationToken);
        var current = NewSession();
        await store.SaveSessionAsync(current, TestContext.Current.CancellationToken);

        var next = current with { Revision = 1, State = SessionState.Playing };
        var command = new GameCommand
        {
            SessionId = "s1",
            OperationId = "op-dup",
            ExpectedRevision = 0,
            Type = GameCommandType.Start,
        };
        await store.CommitAsync(current, next, command, NewEvent(next, command), NewReceipt(next, command), TestContext.Current.CancellationToken);

        // 第二次同 ID：唯一约束必须阻止第二次写入
        var retry = next with { Revision = 2 };
        var dup = await Assert.ThrowsAsync<DuplicateOperationException>(() => store.CommitAsync(
            next,
            retry,
            command,
            NewEvent(retry, command),
            NewReceipt(retry, command),
            TestContext.Current.CancellationToken));

        var events = await store.ReadEventsAsync("s1", TestContext.Current.CancellationToken);
        Assert.Single(events);
        Assert.Equal(1, dup.Original.Revision);
        Assert.Equal(1, (await store.LoadSessionAsync("s1", TestContext.Current.CancellationToken))!.Revision);
    }

    [Fact]
    public async Task Integrity_check_passes_on_fresh_database()
    {
        using var store = NewStore();
        await store.InitializeAsync(TestContext.Current.CancellationToken);
        Assert.True(await store.CheckIntegrityAsync(TestContext.Current.CancellationToken));
    }

    [Fact]
    public async Task CheckIntegrityAsync_returns_false_for_corrupt_file_without_mutating_it()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = Path.Combine(_root, "corrupt.db");
        var corruptBytes = System.Text.Encoding.UTF8.GetBytes("not-a-valid-sqlite-database-header-payload");
        await File.WriteAllBytesAsync(dbPath, corruptBytes, ct);

        using var store = new SessionStore(dbPath);
        var intact = await store.CheckIntegrityAsync(ct);

        Assert.False(intact);
        Assert.Equal(corruptBytes, await File.ReadAllBytesAsync(dbPath, ct));
        Assert.False(File.Exists(dbPath + "-wal"));
        Assert.False(File.Exists(dbPath + "-shm"));
    }

    [Fact]
    public async Task CheckIntegrityAsync_on_missing_database_returns_true_without_creating_file()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = Path.Combine(_root, "not-yet-created.db");

        using var store = new SessionStore(dbPath);
        var intact = await store.CheckIntegrityAsync(ct);

        Assert.True(intact);
        Assert.False(File.Exists(dbPath));
    }

    [Fact]
    public async Task CheckIntegrityAsync_propagates_cancellation()
    {
        using var cts = new CancellationTokenSource();
        cts.Cancel();

        using var store = NewStore();
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() => store.CheckIntegrityAsync(cts.Token));
    }

    [Fact]
    public async Task Concurrent_InitializeAsync_on_fresh_and_legacy_databases_succeeds_without_errors()
    {
        var ct = TestContext.Current.CancellationToken;

        // 1. Fresh database: 16 concurrent InitializeAsync callers contend on startup.
        var freshPath = Path.Combine(_root, "concurrent-fresh.db");
        using (var freshStore = new SessionStore(freshPath))
        {
            var startGate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
            var tasks = Enumerable.Range(0, 16)
                .Select(_ => Task.Run(async () =>
                {
                    await startGate.Task;
                    await freshStore.InitializeAsync(ct);
                }, ct))
                .ToArray();

            startGate.SetResult();
            await Task.WhenAll(tasks);

            await freshStore.SaveSessionAsync(NewSession("s-fresh"), ct);
            Assert.NotNull(await freshStore.LoadSessionAsync("s-fresh", ct));
        }

        // 2. Legacy schema missing migrated columns: 16 concurrent InitializeAsync callers must run ALTER TABLE once.
        var legacyPath = Path.Combine(_root, "concurrent-legacy.db");
        await using (var conn = new SqliteConnection($"Data Source={legacyPath};Pooling=False"))
        {
            await conn.OpenAsync(ct);
            await using var cmd = conn.CreateCommand();
            cmd.CommandText = """
                CREATE TABLE sessions (
                    session_id         TEXT NOT NULL PRIMARY KEY,
                    package_id         TEXT NOT NULL,
                    package_version    TEXT NOT NULL,
                    manifest_hash      TEXT NOT NULL,
                    state              INTEGER NOT NULL,
                    current_phase_id   TEXT,
                    revision           INTEGER NOT NULL,
                    released_materials TEXT NOT NULL DEFAULT '[]',
                    vote_summary       TEXT,
                    resume_state       INTEGER,
                    updated_at         INTEGER NOT NULL
                );
                INSERT INTO sessions (session_id, package_id, package_version, manifest_hash, state, current_phase_id, revision, released_materials, updated_at)
                VALUES ('s-legacy-concurrent', 'pkg-1', '1.0.0', 'hash-1', 1, 'phase-1', 3, '["m1"]', 12345);
                """;
            await cmd.ExecuteNonQueryAsync(ct);
        }

        using var legacyStore = new SessionStore(legacyPath);
        var legacyGate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var legacyTasks = Enumerable.Range(0, 16)
            .Select(_ => Task.Run(async () =>
            {
                await legacyGate.Task;
                await legacyStore.InitializeAsync(ct);
            }, ct))
            .ToArray();

        legacyGate.SetResult();
        await Task.WhenAll(legacyTasks);

        var loaded = await legacyStore.LoadSessionAsync("s-legacy-concurrent", ct);
        Assert.NotNull(loaded);
        Assert.Equal(3, loaded!.Revision);
        Assert.Equal(["m1"], loaded.ReleasedMaterialIds);
    }

    [Fact]
    public async Task Dm_conversation_snapshot_round_trips()
    {
        using var store = NewStore();
        await store.InitializeAsync(TestContext.Current.CancellationToken);

        var snapshot = new DmConversationSnapshot
        {
            Memo = "查过书房与地下室。",
            Turns =
            [
                new MagpieMessage { Role = "user", Content = "我们去调查书房" },
                new MagpieMessage { Role = "assistant", Content = "请翻开 1 楼那一组卡。" },
            ],
            CompactionCount = 2,
            LastUsage = new MagpieUsage(1234, 56, 1000),
        };

        await store.SaveDmConversationAsync("s1", snapshot, TestContext.Current.CancellationToken);
        var loaded = await store.LoadDmConversationAsync("s1", TestContext.Current.CancellationToken);

        Assert.NotNull(loaded);
        Assert.Equal("查过书房与地下室。", loaded!.Memo);
        Assert.Equal(2, loaded.CompactionCount);
        Assert.Equal(2, loaded.Turns.Count);
        Assert.Equal("user", loaded.Turns[0].Role);
        Assert.Equal("我们去调查书房", loaded.Turns[0].Content);
        Assert.Equal("请翻开 1 楼那一组卡。", loaded.Turns[1].Content);
        Assert.Equal(1234, loaded.LastUsage!.PromptTokens);
        Assert.Equal(1000, loaded.LastUsage.CacheHitTokens);
    }

    [Fact]
    public async Task Saving_the_same_session_twice_replaces_the_first_snapshot()
    {
        using var store = NewStore();
        await store.InitializeAsync(TestContext.Current.CancellationToken);

        var first = new DmConversationSnapshot { Memo = "第一份备忘", CompactionCount = 1 };
        var second = new DmConversationSnapshot { Memo = "第二份备忘", CompactionCount = 2 };

        await store.SaveDmConversationAsync("s1", first, TestContext.Current.CancellationToken);
        await store.SaveDmConversationAsync("s1", second, TestContext.Current.CancellationToken);

        var loaded = await store.LoadDmConversationAsync("s1", TestContext.Current.CancellationToken);

        Assert.NotNull(loaded);
        Assert.Equal("第二份备忘", loaded!.Memo);
        Assert.Equal(2, loaded.CompactionCount);
    }

    [Fact]
    public async Task Missing_dm_conversation_returns_null()
    {
        using var store = NewStore();
        await store.InitializeAsync(TestContext.Current.CancellationToken);

        Assert.Null(await store.LoadDmConversationAsync("还没有这一局", TestContext.Current.CancellationToken));
    }

    private async Task AssertFaultLeavesNothingAsync(TransactionFaultPoint point)
    {
        using var store = NewStore();
        await store.InitializeAsync(TestContext.Current.CancellationToken);
        var current = NewSession();
        await store.SaveSessionAsync(current, TestContext.Current.CancellationToken);
        store.FaultInjector = p =>
        {
            if (p == point)
            {
                throw new InvalidOperationException("injected fault at " + p);
            }
        };

        var next = current with { Revision = 1, State = SessionState.Playing };
        var command = new GameCommand
        {
            SessionId = "s1",
            OperationId = "op-" + point,
            ExpectedRevision = 0,
            Type = GameCommandType.Start,
        };

        await Assert.ThrowsAsync<InvalidOperationException>(() => store.CommitAsync(
            current,
            next,
            command,
            NewEvent(next, command),
            NewReceipt(next, command),
            TestContext.Current.CancellationToken));

        store.FaultInjector = null;
        Assert.Empty(await store.ReadEventsAsync("s1", TestContext.Current.CancellationToken));
        Assert.Null(await store.FindReceiptAsync("s1", command.OperationId, TestContext.Current.CancellationToken));
        var loaded = await store.LoadSessionAsync("s1", TestContext.Current.CancellationToken);
        Assert.Equal(0, loaded!.Revision);
        Assert.Equal(SessionState.Prepared, loaded.State);
    }

    [Fact]
    public async Task New_saves_do_not_write_vote_sequence()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = Path.Combine(Path.GetTempPath(), $"localdm-vrs-{Guid.NewGuid():N}.db");
        try
        {
            using (var store = new SessionStore(dbPath))
            {
                await store.InitializeAsync(ct);
                var session = NewSession() with { VoteRoundSequence = 3 };
                await store.SaveSessionAsync(session, ct);
            }

            using (var reopened = new SessionStore(dbPath))
            {
                await reopened.InitializeAsync(ct);
                var loaded = await reopened.LoadSessionAsync("s1", ct);
                Assert.NotNull(loaded);
                Assert.Equal(0, loaded.VoteRoundSequence);
            }
        }
        finally
        {
            if (File.Exists(dbPath))
            {
                File.Delete(dbPath);
            }
        }
    }

    [Fact]
    public async Task Old_sessions_database_adds_vote_round_sequence_without_losing_progress()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = Path.Combine(Path.GetTempPath(), $"localdm-olddb-{Guid.NewGuid():N}.db");
        try
        {
            await using (var conn = new Microsoft.Data.Sqlite.SqliteConnection($"Data Source={dbPath};Pooling=False"))
            {
                await conn.OpenAsync(ct);
                await using var cmd = conn.CreateCommand();
                cmd.CommandText = """
                    CREATE TABLE sessions (
                        session_id         TEXT NOT NULL PRIMARY KEY,
                        package_id         TEXT NOT NULL,
                        package_version    TEXT NOT NULL,
                        manifest_hash      TEXT NOT NULL,
                        state              INTEGER NOT NULL,
                        current_phase_id   TEXT,
                        revision           INTEGER NOT NULL,
                        released_materials TEXT NOT NULL DEFAULT '[]',
                        vote_summary       TEXT,
                        resume_state       INTEGER,
                        updated_at         INTEGER NOT NULL
                    );
                    INSERT INTO sessions (session_id, package_id, package_version, manifest_hash, state, current_phase_id, revision, released_materials, updated_at)
                    VALUES ('s-legacy', 'pkg-1', '1.0.0', 'hash-1', 1, 'phase-1', 7, '["m1"]', 12345);
                    """;
                await cmd.ExecuteNonQueryAsync(ct);
            }

            using var store = new SessionStore(dbPath);
            await store.InitializeAsync(ct);
            var loaded = await store.LoadSessionAsync("s-legacy", ct);
            Assert.NotNull(loaded);
            Assert.Equal("s-legacy", loaded.SessionId);
            Assert.Equal(7, loaded.Revision);
            Assert.Equal(0, loaded.VoteRoundSequence);
            Assert.Equal(["m1"], loaded.ReleasedMaterialIds);

            await using var verify = new Microsoft.Data.Sqlite.SqliteConnection($"Data Source={dbPath};Pooling=False");
            await verify.OpenAsync(ct);
            await using var table = verify.CreateCommand();
            table.CommandText = "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'tablet_vote_ballots'";
            Assert.Equal(1L, (long)(await table.ExecuteScalarAsync(ct))!);

            await store.SaveSessionAsync(loaded with { VoteRoundSequence = 2 }, ct);
            var reloaded = await store.LoadSessionAsync("s-legacy", ct);
            Assert.Equal(0, reloaded!.VoteRoundSequence);
        }
        finally
        {
            if (File.Exists(dbPath))
            {
                File.Delete(dbPath);
            }
        }
    }

    [Fact]
    public async Task Disposing_session_store_releases_database_files_without_ClearAllPools()
    {
        var ct = TestContext.Current.CancellationToken;
        var isolatedDir = Path.Combine(Path.GetTempPath(), "localdm-store-dispose-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(isolatedDir);
        var dbPath = Path.Combine(isolatedDir, "sessions.db");

        using (var store = new SessionStore(dbPath))
        {
            await store.InitializeAsync(ct);
            await store.SaveSessionAsync(NewSession("s-dispose"), ct);
            _ = await store.LoadSessionAsync("s-dispose", ct);
        }

        // Must succeed immediately after Dispose() without calling SqliteConnection.ClearAllPools().
        Directory.Delete(isolatedDir, recursive: true);
        Assert.False(Directory.Exists(isolatedDir));
    }

    [Fact]
    public async Task Public_message_tail_cache_serves_steady_state_and_reflects_new_appends_immediately()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = Path.Combine(_root, "tail-cache.db");

        using (var seed = new SessionStore(dbPath))
        {
            await seed.InitializeAsync(ct);
            for (var i = 1; i <= 250; i++)
            {
                await seed.AppendPublicMessageAsync(new PublicMessage
                {
                    SessionId = "s-tail",
                    MessageId = $"m-{i}",
                    Author = PublicMessageAuthor.Host,
                    Text = $"消息 {i}",
                    CreatedAt = DateTimeOffset.UnixEpoch,
                    Kind = PublicMessageKind.HostReply,
                }, ct);
            }
        }

        using var store = new SessionStore(dbPath);
        await store.InitializeAsync(ct);

        var initialTail = await store.ReadPublicMessagesAsync("s-tail", 245, 50, ct);
        Assert.Equal(new long[] { 246, 247, 248, 249, 250 }, initialTail.Select(m => m.Sequence));

        var steady = await store.ReadPublicMessagesAsync("s-tail", 250, 50, ct);
        Assert.Empty(steady);

        await store.AppendPublicMessageAsync(new PublicMessage
        {
            SessionId = "s-tail",
            MessageId = "m-251",
            Author = PublicMessageAuthor.Host,
            Text = "消息 251",
            CreatedAt = DateTimeOffset.UnixEpoch,
            Kind = PublicMessageKind.HostReply,
        }, ct);

        var afterAppend = await store.ReadPublicMessagesAsync("s-tail", 250, 50, ct);
        var single = Assert.Single(afterAppend);
        Assert.Equal(251L, single.Sequence);
        Assert.Equal("m-251", single.MessageId);
    }

    private static GameEvent NewEvent(Session s, GameCommand c) => new()
    {
        EventId = Guid.NewGuid().ToString("N"),
        SessionId = s.SessionId,
        OperationId = c.OperationId,
        Revision = s.Revision,
        Type = c.Type,
        SafePayload = "{}",
        CommittedAtUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
    };

    private static OperationReceipt NewReceipt(Session s, GameCommand c) => new()
    {
        SessionId = s.SessionId,
        OperationId = c.OperationId,
        PayloadFingerprint = c.PayloadFingerprint(),
        Revision = s.Revision,
        Type = c.Type,
        CommittedAtUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(),
    };
}
