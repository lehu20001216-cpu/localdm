using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using LocalDm.Infrastructure.Storage;
using LocalDm.Tablet;
using Microsoft.Data.Sqlite;

namespace LocalDm.Tests;

/// <summary>并发锁序无死锁、SQLite PRAGMA 护栏、BEGIN IMMEDIATE 写事务与删局全表清理回归测试。</summary>
public sealed class SessionStoreConcurrencyAndHardeningTests : IDisposable
{
    private readonly string _root = Path.Combine(Path.GetTempPath(), "localdm-sqlite-hardening-" + Guid.NewGuid().ToString("N"));

    public SessionStoreConcurrencyAndHardeningTests() => Directory.CreateDirectory(_root);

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

    private SessionStore NewStore(string name = "sessions.db") => new(Path.Combine(_root, name));

    private static Session NewPlayingSession(string id = "s1", string phaseId = "p1", int revision = 1) => new()
    {
        SessionId = id,
        PackageId = "pkg",
        PackageVersion = "1",
        ManifestHash = new string('a', 64),
        State = SessionState.Playing,
        CurrentPhaseId = phaseId,
        Revision = revision,
        ReleasedMaterialIds = [],
    };

    [Fact]
    public async Task Concurrent_whispers_submissions_page_unseal_ledger_updates_and_backup_do_not_deadlock_or_throw_sqlite_busy()
    {
        var ct = TestContext.Current.CancellationToken;
        using var store = NewStore("concurrency.db");
        await store.InitializeAsync(ct);
        await store.SaveSessionAsync(NewPlayingSession("s1", "p1", 1), ct);

        var content = new MultiPageTabletContent("role-a", "role-b", pageCount: 35);
        var state = new TabletSpikeState(content);
        Assert.True(state.TryClaim("dev-a", "role-a"));
        Assert.True(state.TryClaim("dev-b", "role-b"));

        var identityA = state.CaptureTaskIdentity("s1", "dev-a");
        var identityB = state.CaptureTaskIdentity("s1", "dev-b");
        const int iterations = 25;

        // 并发触发原 AB-BA 死锁路径：
        // - 私聊/私密提交：SessionStore._writeLock -> commitIfCurrent（不再反向等待 _claimMutationGate）
        // - 角色本翻页：TabletSpikeState._claimMutationGate -> SessionStore.UpdateEpistemicLedgerAsync (_writeLock)
        // - 同时并发阅读进度写入、公开消息读写与 VACUUM INTO 备份
        var whisperTask = Task.Run(async () =>
        {
            for (var i = 1; i <= iterations; i++)
            {
                var reply = await state.TryCommitWhisperAsync(
                    identityA,
                    "dev-a",
                    (isCurrent, commitIfCurrent) => store.TryAppendPrivateTurnAsync(
                        "s1",
                        "role-a",
                        $"玩家私聊 {i}",
                        $"主持回复 {i}",
                        isCurrent,
                        commitIfCurrent,
                        ct),
                    ct);
                Assert.NotNull(reply);
            }
        }, ct);

        var submissionTask = Task.Run(async () =>
        {
            for (var i = 1; i <= iterations; i++)
            {
                var record = new SecretSubmissionRecord
                {
                    SessionId = "s1",
                    PhaseId = "p1",
                    SubmissionId = "sub-1",
                    RoleId = "role-b",
                    Values = [$"answer-{i}"],
                    SubmittedAt = DateTimeOffset.UtcNow,
                };
                var ok = await state.TryCommitSecretSubmissionAsync(
                    identityB,
                    "dev-b",
                    (isCurrent, commitIfCurrent, token) => store.TryUpsertSecretSubmissionAsync(
                        record,
                        expectedRevision: 1,
                        isCurrent,
                        commitIfCurrent,
                        token),
                    ct);
                Assert.True(ok);
            }
        }, ct);

        var pageUnsealTask = Task.Run(async () =>
        {
            for (var page = 1; page <= iterations; page++)
            {
                var prep = state.PrepareRoleBookPage("dev-b", "role-b", page, out var claimEpoch);
                Assert.Equal(TabletSpikeState.RoleBookPagePreparation.Ready, prep);

                var currentPage = page;
                var result = await state.CommitPreparedRoleBookPageAsync(
                    "dev-b",
                    currentPage,
                    "role-b",
                    claimEpoch,
                    async () =>
                    {
                        var ledger = EpistemicLedger.Empty with
                        {
                            RoleBookProgressByRole = EpistemicLedger.Empty.RoleBookProgressByRole.SetItem("role-b", currentPage),
                        };
                        var merged = await store.UpdateEpistemicLedgerAsync("s1", ledger, ct);
                        return merged is not null;
                    },
                    ct);
                Assert.Equal(TabletSpikeState.RoleBookPageCommitResult.Committed, result);
            }
        }, ct);

        var readingAndFeedTask = Task.Run(async () =>
        {
            for (var i = 1; i <= iterations; i++)
            {
                await store.SaveReadingProgressAsync(
                    "s1",
                    "role-a",
                    characterOffset: i * 100L,
                    new ReadingSettings { SourcePageNumber = i },
                    ct);
                await store.AppendPublicMessageAsync(new PublicMessage
                {
                    SessionId = "s1",
                    MessageId = $"pub-{i}",
                    Author = PublicMessageAuthor.Host,
                    Kind = PublicMessageKind.HostReply,
                    Text = $"公开消息 {i}",
                    CreatedAt = DateTimeOffset.UtcNow,
                }, ct);
                _ = await store.ReadPublicMessagesAsync("s1", 0, 50, ct);
                _ = await store.LoadSessionAsync("s1", ct);
            }
        }, ct);

        var backupTask = Task.Run(async () =>
        {
            for (var i = 1; i <= 5; i++)
            {
                var backupPath = Path.Combine(_root, $"backup-{i}.db");
                await store.BackupToAsync(backupPath, ct);
                Assert.True(File.Exists(backupPath));
            }
        }, ct);

        await Task.WhenAll(whisperTask, submissionTask, pageUnsealTask, readingAndFeedTask, backupTask)
            .WaitAsync(TimeSpan.FromSeconds(15), ct);

        var loaded = await store.LoadSessionAsync("s1", ct);
        Assert.NotNull(loaded);
        Assert.Equal(iterations, loaded!.EpistemicLedger.RoleBookProgressByRole["role-b"]);
        Assert.Equal(iterations * 2, (await store.ReadPrivateMessagesAsync("s1", "role-a", ct)).Count);
        var progress = await store.LoadReadingProgressAsync("s1", "role-a", ct);
        Assert.NotNull(progress);
        Assert.Equal(iterations, progress!.Settings.SourcePageNumber);
    }

    [Fact]
    public async Task OpenAsync_enables_foreign_keys_busy_timeout_and_synchronous_normal_on_every_connection()
    {
        var ct = TestContext.Current.CancellationToken;
        using var store = NewStore("pragmas.db");
        await store.InitializeAsync(ct);

        for (var i = 0; i < 2; i++)
        {
            await using var connection = await store.OpenAsync(ct);

            await using var fkCmd = connection.CreateCommand();
            fkCmd.CommandText = "PRAGMA foreign_keys;";
            Assert.Equal(1L, Convert.ToInt64(await fkCmd.ExecuteScalarAsync(ct), System.Globalization.CultureInfo.InvariantCulture));

            await using var busyCmd = connection.CreateCommand();
            busyCmd.CommandText = "PRAGMA busy_timeout;";
            Assert.Equal(5000L, Convert.ToInt64(await busyCmd.ExecuteScalarAsync(ct), System.Globalization.CultureInfo.InvariantCulture));

            await using var syncCmd = connection.CreateCommand();
            syncCmd.CommandText = "PRAGMA synchronous;";
            // SQLite PRAGMA synchronous: 0=OFF, 1=NORMAL, 2=FULL
            Assert.Equal(1L, Convert.ToInt64(await syncCmd.ExecuteScalarAsync(ct), System.Globalization.CultureInfo.InvariantCulture));
        }

        // 外键约束在打开的连接上真实生效：引用不存在的 session_id 必须被拒绝
        await using var verifyConn = await store.OpenAsync(ct);
        await using var orphanCmd = verifyConn.CreateCommand();
        orphanCmd.CommandText =
            "INSERT INTO tablet_vote_ballots (session_id, vote_round_id, phase_id, voter_role_id, target_role_id, operation_id, recorded_at) " +
            "VALUES ('missing-session', 'round-1', 'p1', 'role-a', 'role-b', 'op-1', 0);";
        var ex = await Assert.ThrowsAsync<SqliteException>(() => orphanCmd.ExecuteNonQueryAsync(ct));
        Assert.Equal(19, ex.SqliteErrorCode); // SQLITE_CONSTRAINT
    }

    [Fact]
    public async Task External_short_write_lock_does_not_cause_sqlite_busy_on_session_store_write()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = Path.Combine(_root, "busy-timeout.db");
        using var store = new SessionStore(dbPath);
        await store.InitializeAsync(ct);
        await store.SaveSessionAsync(NewPlayingSession("s1"), ct);

        var lockAcquired = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var holder = Task.Run(async () =>
        {
            await using var raw = new SqliteConnection($"Data Source={dbPath};Pooling=False");
            await raw.OpenAsync(ct);
            await using var tx = raw.BeginTransaction(deferred: false);
            await using var cmd = raw.CreateCommand();
            cmd.Transaction = tx;
            cmd.CommandText = "UPDATE sessions SET updated_at = updated_at + 1 WHERE session_id = 's1';";
            await cmd.ExecuteNonQueryAsync(ct);
            lockAcquired.TrySetResult();
            await Task.Delay(200, ct);
            await tx.CommitAsync(ct);
        }, ct);

        await lockAcquired.Task.WaitAsync(TimeSpan.FromSeconds(5), ct);

        // 在 busy_timeout=5000 + BEGIN IMMEDIATE 保护下，并发写入等待锁释放后应成功提交，绝不直接抛 SQLITE_BUSY
        await store.SaveReadingProgressAsync("s1", "role-a", 123, new ReadingSettings { SourcePageNumber = 3 }, ct);
        await holder.WaitAsync(TimeSpan.FromSeconds(5), ct);

        var loaded = await store.LoadReadingProgressAsync("s1", "role-a", ct);
        Assert.NotNull(loaded);
        Assert.Equal(3, loaded!.Settings.SourcePageNumber);
    }

    [Fact]
    public async Task DeleteSessionAsync_clears_role_reading_progress_and_every_session_scoped_table()
    {
        var ct = TestContext.Current.CancellationToken;
        var dbPath = Path.Combine(_root, "delete-cleanup.db");
        using var store = new SessionStore(dbPath);
        await store.InitializeAsync(ct);

        foreach (var sid in new[] { "s-delete", "s-keep" })
        {
            var initial = NewPlayingSession(sid, "p1", 0);
            await store.SaveSessionAsync(initial, ct);

            var next = initial with { Revision = 1 };
            var cmd = new GameCommand
            {
                SessionId = sid,
                OperationId = $"op-{sid}",
                ExpectedRevision = 0,
                Type = GameCommandType.Start,
            };
            await store.CommitAsync(
                initial,
                next,
                cmd,
                new GameEvent
                {
                    EventId = $"ev-{sid}",
                    SessionId = sid,
                    OperationId = cmd.OperationId,
                    Revision = 1,
                    Type = GameCommandType.Start,
                    SafePayload = "{}",
                    CommittedAtUnixMs = 1,
                },
                new OperationReceipt
                {
                    SessionId = sid,
                    OperationId = cmd.OperationId,
                    PayloadFingerprint = cmd.PayloadFingerprint(),
                    Revision = 1,
                    Type = GameCommandType.Start,
                    CommittedAtUnixMs = 1,
                },
                ct);

            await store.UpdateEpistemicLedgerAsync(
                sid,
                EpistemicLedger.Empty with
                {
                    RoleBookProgressByRole = EpistemicLedger.Empty.RoleBookProgressByRole.SetItem("role-a", 5),
                },
                ct);
            await store.SaveDmConversationAsync(sid, new DmConversationSnapshot(), ct);
            await store.AppendPublicMessageAsync(new PublicMessage
            {
                SessionId = sid,
                MessageId = $"m-{sid}",
                Author = PublicMessageAuthor.Host,
                Kind = PublicMessageKind.HostReply,
                Text = "公开消息",
                CreatedAt = DateTimeOffset.UtcNow,
            }, ct);
            await store.AppendPrivateTurnAsync(sid, "role-a", "私聊问", "私聊答", ct);
            await store.UpsertCheckpointProgressAsync(
                sid,
                new CheckpointProgress("p1", "cp-1", CheckpointStatus.Untouched, 1, DateTimeOffset.UtcNow),
                ct);
            await store.TryUpsertSecretSubmissionAsync(
                new SecretSubmissionRecord
                {
                    SessionId = sid,
                    PhaseId = "p1",
                    SubmissionId = "sub-1",
                    RoleId = "role-a",
                    Values = ["v1"],
                    SubmittedAt = DateTimeOffset.UtcNow,
                },
                expectedRevision: 1,
                isCurrent: () => true,
                commitIfCurrent: (isCurrent, commit) =>
                {
                    if (!isCurrent()) return false;
                    commit();
                    return true;
                },
                ct);
            await store.UpsertCuePlaybackCursorAsync(
                sid,
                new CuePlaybackCursor
                {
                    PhaseId = "p1",
                    CurrentIndex = 1,
                    PlayheadStatus = CuePlayheadStatus.Standby,
                    CommittedSpeechIndices = [0],
                },
                ct);
            await store.TryRecordPrivateAssetDispatchAsync(
                new PrivateAssetDispatchRecord(sid, "p1", PrivateAssetDispatchKind.Audio, "cue-1", "role-a", 1, DateTimeOffset.UtcNow),
                ct);
            await store.SaveReadingProgressAsync(
                sid,
                "role-a",
                characterOffset: 4200,
                new ReadingSettings { SourcePageNumber = 12 },
                ct);
            await store.AppendSharedBoardEventAsync(
                new LocalDm.Core.Tablet.SharedBoardEventWrite
                {
                    SessionId = sid,
                    Generation = 1,
                    EventId = $"sb-evt-{sid}",
                    ClientOpId = $"sb-op-{sid}",
                    Kind = LocalDm.Core.Tablet.SharedBoardEventKinds.AddElement,
                    AuthorRoleId = "role-a",
                    PayloadJson = "{\"element\":{\"id\":\"el-1\",\"kind\":\"text\",\"text\":\"hi\"}}",
                    CreatedAt = DateTimeOffset.UtcNow,
                },
                ct);

            await using var raw = await store.OpenAsync(ct);
            await using var ballot = raw.CreateCommand();
            ballot.CommandText =
                "INSERT INTO tablet_vote_ballots (session_id, vote_round_id, phase_id, voter_role_id, target_role_id, operation_id, recorded_at) " +
                "VALUES ($sid, 'round-1', 'p1', 'role-a', 'role-b', $op, 1);";
            ballot.Parameters.AddWithValue("$sid", sid);
            ballot.Parameters.AddWithValue("$op", $"vote-op-{sid}");
            await ballot.ExecuteNonQueryAsync(ct);
        }

        await store.DeleteSessionAsync("s-delete", ct);

        Assert.Null(await store.LoadReadingProgressAsync("s-delete", "role-a", ct));
        Assert.NotNull(await store.LoadReadingProgressAsync("s-keep", "role-a", ct));

        // 动态内省 sqlite_master：确保所有含 session_id 列的表对已删会话均残留 0 行
        await using var inspect = await store.OpenAsync(ct);
        var sessionScopedTables = new List<string>();
        await using (var tablesCmd = inspect.CreateCommand())
        {
            tablesCmd.CommandText = "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name;";
            await using var reader = await tablesCmd.ExecuteReaderAsync(ct);
            var allTables = new List<string>();
            while (await reader.ReadAsync(ct))
            {
                allTables.Add(reader.GetString(0));
            }

            foreach (var table in allTables)
            {
                await using var colsCmd = inspect.CreateCommand();
                colsCmd.CommandText = $"PRAGMA table_info(\"{table}\");";
                await using var colReader = await colsCmd.ExecuteReaderAsync(ct);
                while (await colReader.ReadAsync(ct))
                {
                    if (string.Equals(colReader.GetString(1), "session_id", StringComparison.OrdinalIgnoreCase))
                    {
                        sessionScopedTables.Add(table);
                        break;
                    }
                }
            }
        }

        Assert.Contains("role_reading_progress", sessionScopedTables);
        Assert.NotEmpty(sessionScopedTables);

        foreach (var table in sessionScopedTables)
        {
            await using var countDeleted = inspect.CreateCommand();
            countDeleted.CommandText = $"SELECT COUNT(*) FROM \"{table}\" WHERE session_id = 's-delete';";
            var deletedRows = Convert.ToInt64(await countDeleted.ExecuteScalarAsync(ct), System.Globalization.CultureInfo.InvariantCulture);
            Assert.True(deletedRows == 0, $"表 {table} 在 DeleteSessionAsync 后仍残留 {deletedRows} 行 s-delete 记录。");

            await using var countKept = inspect.CreateCommand();
            countKept.CommandText = $"SELECT COUNT(*) FROM \"{table}\" WHERE session_id = 's-keep';";
            var keptRows = Convert.ToInt64(await countKept.ExecuteScalarAsync(ct), System.Globalization.CultureInfo.InvariantCulture);
            Assert.True(keptRows > 0, $"表 {table} 误删了其他会话 s-keep 的记录。");
        }
    }

    private sealed class MultiPageTabletContent : ITabletContent
    {
        public MultiPageTabletContent(string roleA, string roleB, int pageCount)
        {
            Roles =
            [
                new TabletRole(roleA, "角色甲"),
                new TabletRole(roleB, "角色乙"),
            ];
            var pageIds = Enumerable.Range(1, pageCount).Select(i => $"page-{i}").ToArray();
            RoleBooks = new Dictionary<string, RoleBookText>(StringComparer.Ordinal)
            {
                [roleA] = new RoleBookText { RoleId = roleA, Chapters = [], SourcePageAssetIds = pageIds },
                [roleB] = new RoleBookText { RoleId = roleB, Chapters = [], SourcePageAssetIds = pageIds },
            };
        }

        public string StoryTitle => "并发测试本";
        public IReadOnlyList<TabletRole> Roles { get; }
        public IReadOnlyDictionary<string, RoleBookText> RoleBooks { get; }
        public IReadOnlyList<TabletCatalogItem> Cards => [];

        public bool TryGetCardImage(string cardId, TabletCardSide side, out byte[] bytes, out string contentType, out TabletQueryFailure failure)
        {
            bytes = [];
            contentType = string.Empty;
            failure = TabletQueryFailure.NotFound;
            return false;
        }

        public bool TryGetRoleSourcePage(string roleId, int pageNumber, out byte[] bytes, out string contentType)
        {
            bytes = [];
            contentType = string.Empty;
            return false;
        }
    }
}
