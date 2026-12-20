using System.Collections.Immutable;
using System.Text.Json;
using LocalDm.Core.Domain;
using LocalDm.Core.Ports;
using LocalDm.Core.Tablet;
using Microsoft.Data.Sqlite;

namespace LocalDm.Infrastructure.Storage;

/// <summary>
/// 单文件 SQLite 存档。event、receipt 与 session projection 在同一事务提交；
/// 事务失败时三者均不改变。单进程串行处理写操作（同一 SemaphoreSlim）。
/// </summary>
public sealed class SessionStore : ISessionStore, IPublicMessageFeed, IPublicMessageHistory, IPrivateMessageStore,
    IPrivateAssetDispatchStore, ISecretSubmissionStore, IReadingProgressStore, ISharedBoardStore, IDisposable
{
    private const int MaxPublicMessageTailCacheSize = 512;

    private readonly string _databasePath;
    private readonly string _readWriteConnectionString;
    private readonly string _readOnlyConnectionString;
    private readonly SemaphoreSlim _initLock = new(1, 1);
    private readonly SemaphoreSlim _writeLock = new(1, 1);
    private readonly object _publicMessagesCacheGate = new();
    private readonly Dictionary<string, PublicMessageTailCache> _publicMessagesCache = new(StringComparer.Ordinal);
    private long _publicMessagesWriteEpoch;
    private volatile bool _initialized;
    private int _disposed;

    private sealed class PublicMessageTailCache
    {
        public long CoveredAfter;
        public long MaxSequence;
        public List<PublicMessage> Tail = [];
    }

    public SessionStore(string databasePath)
    {
        if (string.IsNullOrWhiteSpace(databasePath))
        {
            throw new DomainRuleException(DomainErrorCode.STORAGE_FAILED, "存档路径不能为空。");
        }

        _databasePath = databasePath;
        // WAL 模式下使用 Private Cache，确保写盘提交不阻塞并发只读心跳查询；关闭连接池以在连接释放后立即归还文件句柄。
        _readWriteConnectionString = new SqliteConnectionStringBuilder
        {
            DataSource = _databasePath,
            Mode = SqliteOpenMode.ReadWriteCreate,
            Cache = SqliteCacheMode.Private,
            Pooling = false,
        }.ToString();
        _readOnlyConnectionString = new SqliteConnectionStringBuilder
        {
            DataSource = _databasePath,
            Mode = SqliteOpenMode.ReadOnly,
            Cache = SqliteCacheMode.Private,
            Pooling = false,
        }.ToString();
    }

    public static string DefaultDatabasePath(string dataRoot) =>
        Path.Combine(dataRoot, "sessions.db");

    /// <summary>存档所在的数据目录：试玩归档放在它下面。</summary>
    public string DataFolder => Path.GetDirectoryName(Path.GetFullPath(_databasePath))!;

    /// <summary>可注入故障点，仅用于自动化验证「事务前后强退」的行为。</summary>
    public Action<TransactionFaultPoint>? FaultInjector { get; set; }

    /// <summary>仅用于自动化测试验证「回滚失败不掩盖主存储异常」。</summary>
    internal Func<SqliteTransaction, CancellationToken, Task>? RollbackTransactionAsync { get; set; }

    public async Task InitializeAsync(CancellationToken cancellationToken)
    {
        if (_initialized)
        {
            return;
        }

        await _initLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            if (_initialized)
            {
                return;
            }

            var directory = Path.GetDirectoryName(_databasePath);
            if (!string.IsNullOrEmpty(directory))
            {
                Directory.CreateDirectory(directory);
            }

            await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
            await using var command = connection.CreateCommand();
            command.CommandText = LoadSchema();
            await command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);

            await EnsureColumnAsync(
                connection,
                "sessions",
                "vote_round_sequence",
                "ALTER TABLE sessions ADD COLUMN vote_round_sequence INTEGER NOT NULL DEFAULT 0;",
                cancellationToken).ConfigureAwait(false);
            await EnsureColumnAsync(
                connection,
                "sessions",
                "backfillable_materials",
                "ALTER TABLE sessions ADD COLUMN backfillable_materials TEXT NOT NULL DEFAULT '[]';",
                cancellationToken).ConfigureAwait(false);
            await EnsureColumnAsync(
                connection,
                "sessions",
                "fired_storylets",
                "ALTER TABLE sessions ADD COLUMN fired_storylets TEXT NOT NULL DEFAULT '[]';",
                cancellationToken).ConfigureAwait(false);
            await EnsureColumnAsync(
                connection,
                "sessions",
                "elapsed_active_seconds",
                "ALTER TABLE sessions ADD COLUMN elapsed_active_seconds INTEGER NOT NULL DEFAULT 0;",
                cancellationToken).ConfigureAwait(false);
            await EnsureColumnAsync(
                connection,
                "sessions",
                "active_since_utc",
                "ALTER TABLE sessions ADD COLUMN active_since_utc TEXT NULL;",
                cancellationToken).ConfigureAwait(false);
            await EnsureColumnAsync(
                connection,
                "sessions",
                "updated_at",
                "ALTER TABLE sessions ADD COLUMN updated_at INTEGER NOT NULL DEFAULT 0;",
                cancellationToken).ConfigureAwait(false);
            await using (var indexCommand = connection.CreateCommand())
            {
                indexCommand.CommandText = "CREATE INDEX IF NOT EXISTS ix_sessions_package_updated ON sessions (package_id, updated_at);";
                await indexCommand.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
            }
            await EnsurePublicMessageColumnsAsync(connection, transaction: null, cancellationToken).ConfigureAwait(false);
            await EnsureColumnAsync(
                connection,
                "private_messages",
                "blocks_json",
                "ALTER TABLE private_messages ADD COLUMN blocks_json TEXT NULL;",
                cancellationToken).ConfigureAwait(false);
            await using (var genTableCmd = connection.CreateCommand())
            {
                genTableCmd.CommandText =
                    "CREATE TABLE IF NOT EXISTS shared_board_generations (" +
                    "session_id TEXT PRIMARY KEY, " +
                    "generation INTEGER NOT NULL);";
                await genTableCmd.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
            }

            await using var wal = connection.CreateCommand();
            wal.CommandText = "PRAGMA journal_mode=WAL;";
            await wal.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);

            _initialized = true;
        }
        finally
        {
            _initLock.Release();
        }
    }

    public async Task<Session?> LoadSessionAsync(string sessionId, CancellationToken cancellationToken)
    {
        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
        Session? session;
        await using (var command = connection.CreateCommand())
        {
            command.CommandText = SelectSessionSql + " WHERE session_id = $id";
            command.Parameters.AddWithValue("$id", sessionId);
            await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
            session = await reader.ReadAsync(cancellationToken).ConfigureAwait(false) ? ReadSession(reader) : null;
        }

        if (session is null)
        {
            return null;
        }

        await using var ledgerCommand = connection.CreateCommand();
        ledgerCommand.CommandText = "SELECT ledger_json FROM epistemic_ledger WHERE session_id = $id";
        ledgerCommand.Parameters.AddWithValue("$id", sessionId);
        var ledgerJson = await ledgerCommand.ExecuteScalarAsync(cancellationToken).ConfigureAwait(false) as string;
        return string.IsNullOrWhiteSpace(ledgerJson)
            ? session
            : session with
            {
                EpistemicLedger = NormalizeLedger(JsonSerializer.Deserialize<EpistemicLedger>(ledgerJson)),
            };
    }

    public async Task<OperationReceipt?> FindReceiptAsync(
        string sessionId,
        string operationId,
        CancellationToken cancellationToken)
    {
        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
        return await FindReceiptAsync(connection, transaction: null, sessionId, operationId, cancellationToken).ConfigureAwait(false);
    }

    private static async Task<OperationReceipt?> FindReceiptAsync(
        SqliteConnection connection,
        SqliteTransaction? transaction,
        string sessionId,
        string operationId,
        CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText =
            "SELECT session_id, operation_id, payload_fingerprint, revision, command_type, committed_at " +
            "FROM operation_receipts WHERE session_id = $s AND operation_id = $o";
        command.Parameters.AddWithValue("$s", sessionId);
        command.Parameters.AddWithValue("$o", operationId);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        if (!await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
        {
            return null;
        }

        return new OperationReceipt
        {
            SessionId = reader.GetString(0),
            OperationId = reader.GetString(1),
            PayloadFingerprint = reader.GetString(2),
            Revision = reader.GetInt32(3),
            Type = (GameCommandType)reader.GetInt32(4),
            CommittedAtUnixMs = reader.GetInt64(5),
        };
    }

    public async Task CommitAsync(
        Session current,
        Session next,
        GameCommand command,
        GameEvent gameEvent,
        OperationReceipt receipt,
        CancellationToken cancellationToken)
    {
        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await _writeLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
            await using var transaction = BeginImmediateTransaction(connection);
            try
            {
                FaultInjector?.Invoke(TransactionFaultPoint.BeforeEventWrite);

                // 1. 先按 operationId 去重：同 ID 同内容返回原结果，同 ID 不同内容返回冲突。
                //    必须先于 revision 校验，否则重放会先撞上 STALE_REVISION 而无法返回原结果。
                var existing = await FindReceiptAsync(connection, transaction, command.SessionId, command.OperationId, cancellationToken).ConfigureAwait(false);
                if (existing is not null)
                {
                    if (!string.Equals(existing.PayloadFingerprint, command.PayloadFingerprint(), StringComparison.Ordinal))
                    {
                        throw new DomainRuleException(DomainErrorCode.OPERATION_CONFLICT, "同一 operationId 提交了不同内容。");
                    }

                    throw new DuplicateOperationException(existing);
                }

                // 2. 事务内重新确认当前 revision，避免并发/过期命令被写入
                var actualRevision = await ReadRevisionAsync(connection, transaction, current.SessionId, cancellationToken).ConfigureAwait(false);
                if (actualRevision != command.ExpectedRevision || actualRevision != current.Revision)
                {
                    throw new DomainRuleException(DomainErrorCode.STALE_REVISION, "当前 revision 已变化，请重新读取阶段。");
                }

                if (next.Revision != current.Revision + 1)
                {
                    throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "提交后 revision 必须恰好加 1。");
                }

                await UpsertSessionAsync(connection, transaction, next, cancellationToken).ConfigureAwait(false);

                FaultInjector?.Invoke(TransactionFaultPoint.AfterEventWrite);

                // 2. receipt（唯一约束负责最终去重）
                await using (var insertReceipt = connection.CreateCommand())
                {
                    insertReceipt.Transaction = transaction;
                    insertReceipt.CommandText =
                        "INSERT INTO operation_receipts " +
                        "(session_id, operation_id, payload_fingerprint, revision, command_type, committed_at) " +
                        "VALUES ($s, $o, $f, $r, $t, $at)";
                    insertReceipt.Parameters.AddWithValue("$s", receipt.SessionId);
                    insertReceipt.Parameters.AddWithValue("$o", receipt.OperationId);
                    insertReceipt.Parameters.AddWithValue("$f", receipt.PayloadFingerprint);
                    insertReceipt.Parameters.AddWithValue("$r", receipt.Revision);
                    insertReceipt.Parameters.AddWithValue("$t", (int)receipt.Type);
                    insertReceipt.Parameters.AddWithValue("$at", receipt.CommittedAtUnixMs);
                    await insertReceipt.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
                }

                // 3. event（安全载荷）
                await using (var insertEvent = connection.CreateCommand())
                {
                    insertEvent.Transaction = transaction;
                    insertEvent.CommandText =
                        "INSERT INTO events " +
                        "(event_id, session_id, operation_id, revision, type, safe_payload, committed_at) " +
                        "VALUES ($e, $s, $o, $r, $t, $p, $at)";
                    insertEvent.Parameters.AddWithValue("$e", gameEvent.EventId);
                    insertEvent.Parameters.AddWithValue("$s", gameEvent.SessionId);
                    insertEvent.Parameters.AddWithValue("$o", gameEvent.OperationId);
                    insertEvent.Parameters.AddWithValue("$r", gameEvent.Revision);
                    insertEvent.Parameters.AddWithValue("$t", (int)gameEvent.Type);
                    insertEvent.Parameters.AddWithValue("$p", gameEvent.SafePayload);
                    insertEvent.Parameters.AddWithValue("$at", gameEvent.CommittedAtUnixMs);
                    await insertEvent.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
                }

                FaultInjector?.Invoke(TransactionFaultPoint.BeforeCommit);

                await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
            }
            catch
            {
                try
                {
                    if (RollbackTransactionAsync is { } rollback)
                    {
                        await rollback(transaction, CancellationToken.None).ConfigureAwait(false);
                    }
                    else
                    {
                        await transaction.RollbackAsync(CancellationToken.None).ConfigureAwait(false);
                    }
                }
                catch
                {
                    // 回滚失败不能掩盖主存储异常；连接在离开作用域后会自动释放。
                }

                throw;
            }
        }
        finally
        {
            _writeLock.Release();
        }
    }

    public async Task<IReadOnlyList<GameEvent>> ReadEventsAsync(string sessionId, CancellationToken cancellationToken)
    {
        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
        await using var command = connection.CreateCommand();
        command.CommandText =
            "SELECT event_id, session_id, operation_id, revision, type, safe_payload, committed_at " +
            "FROM events WHERE session_id = $s ORDER BY revision";
        command.Parameters.AddWithValue("$s", sessionId);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        var events = new List<GameEvent>();
        while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
        {
            events.Add(new GameEvent
            {
                EventId = reader.GetString(0),
                SessionId = reader.GetString(1),
                OperationId = reader.GetString(2),
                Revision = reader.GetInt32(3),
                Type = (GameCommandType)reader.GetInt32(4),
                SafePayload = reader.GetString(5),
                CommittedAtUnixMs = reader.GetInt64(6),
            });
        }

        return events;
    }

    /// <summary>初始化或恢复时直接写入会话投影（不经过命令事务）。</summary>
    public async Task SaveSessionAsync(Session session, CancellationToken cancellationToken)
    {
        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await _writeLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
            await using var transaction = BeginImmediateTransaction(connection);
            await UpsertSessionAsync(connection, transaction, session, cancellationToken).ConfigureAwait(false);
            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            _writeLock.Release();
        }
    }

    /// <summary>只更新账本表；平板状态写入不覆盖同一会话的阶段事务。返回已落盘的权威合并账本，会话不存在时返回 null。</summary>
    public async Task<EpistemicLedger?> UpdateEpistemicLedgerAsync(
        string sessionId,
        EpistemicLedger ledger,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(ledger);
        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await _writeLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
            await using var transaction = BeginImmediateTransaction(connection);

            await using (var exists = connection.CreateCommand())
            {
                exists.Transaction = transaction;
                exists.CommandText = "SELECT 1 FROM sessions WHERE session_id = $id";
                exists.Parameters.AddWithValue("$id", sessionId);
                if (await exists.ExecuteScalarAsync(cancellationToken).ConfigureAwait(false) is null)
                {
                    return null;
                }
            }

            var ledgerToPersist = NormalizeLedger(ledger);
            string? currentJson = null;
            await using (var current = connection.CreateCommand())
            {
                current.Transaction = transaction;
                current.CommandText = "SELECT ledger_json FROM epistemic_ledger WHERE session_id = $id";
                current.Parameters.AddWithValue("$id", sessionId);
                if (await current.ExecuteScalarAsync(cancellationToken).ConfigureAwait(false) is string existingJson)
                {
                    currentJson = existingJson;
                    var currentLedger = NormalizeLedger(JsonSerializer.Deserialize<EpistemicLedger>(existingJson));
                    var openedCards = ledgerToPersist.PubliclyOpenedCardIds;
                    var cardVersions = ledgerToPersist.PublicCardVersionsById;
                    foreach (var (cardId, currentVersion) in currentLedger.PublicCardVersionsById)
                    {
                        if (cardVersions.GetValueOrDefault(cardId) <= currentVersion)
                        {
                            cardVersions = cardVersions.SetItem(cardId, currentVersion);
                            openedCards = currentLedger.PubliclyOpenedCardIds.Contains(cardId)
                                ? openedCards.Add(cardId)
                                : openedCards.Remove(cardId);
                        }
                    }

                    var inspectedByRole = MergeInspectedCards(
                        currentLedger.CardInspectedByRole,
                        ledgerToPersist.CardInspectedByRole);
                    var roleBookProgress = MergeRoleBookProgress(
                        currentLedger.RoleBookProgressByRole,
                        ledgerToPersist.RoleBookProgressByRole);
                    var declaredFacts = MergeDeclaredFacts(
                        currentLedger.DeclaredFacts,
                        ledgerToPersist.DeclaredFacts);

                    ledgerToPersist = ledgerToPersist with
                    {
                        PubliclyOpenedCardIds = openedCards,
                        PublicCardVersionsById = cardVersions,
                        RoleBookProgressByRole = roleBookProgress,
                        CardInspectedByRole = inspectedByRole,
                        CardFirstInspectedAtByRole = MergeInspectionTimes(currentLedger, ledgerToPersist),
                        DeclaredFacts = declaredFacts,
                    };
                }
            }

            var nextJson = JsonSerializer.Serialize(ledgerToPersist);
            if (string.Equals(nextJson, currentJson, StringComparison.Ordinal))
            {
                return ledgerToPersist;
            }

            await using var command = connection.CreateCommand();
            command.Transaction = transaction;
            command.CommandText =
                "INSERT INTO epistemic_ledger (session_id, ledger_json) VALUES ($id, $json) " +
                "ON CONFLICT (session_id) DO UPDATE SET ledger_json = excluded.ledger_json";
            command.Parameters.AddWithValue("$id", sessionId);
            command.Parameters.AddWithValue("$json", nextJson);
            await command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
            return ledgerToPersist;
        }
        finally
        {
            _writeLock.Release();
        }
    }

    /// <summary>
    /// 删掉一局的全部记录（公开消息、对话记忆、事件、回执、会话），一个事务里做完：
    /// 要么全删，要么都不动。剧本包登记不动。
    /// </summary>
    public async Task DeleteSessionAsync(string sessionId, CancellationToken cancellationToken)
    {
        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await _writeLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
            await using var transaction = BeginImmediateTransaction(connection);
            // 逐票记录与阅读进度也按 session_id 隔离；同本重开会复用 session_id，必须在同一事务全部清空。
            foreach (var table in new[]
            {
                "shared_board_generations", "shared_board_events", "role_reading_progress", "private_asset_dispatches", "phase_cue_playback", "secret_submissions", "tablet_vote_ballots",
                "checkpoint_progress", "public_messages", "private_messages", "dm_conversations",
                "events", "operation_receipts", "epistemic_ledger", "sessions",
            })
            {
                await using var command = connection.CreateCommand();
                command.Transaction = transaction;
                command.CommandText = $"DELETE FROM {table} WHERE session_id = $id";
                command.Parameters.AddWithValue("$id", sessionId);
                await command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
            }

            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
            lock (_publicMessagesCacheGate)
            {
                _publicMessagesWriteEpoch++;
                _publicMessagesCache.Remove(sessionId);
            }
        }
        finally
        {
            _writeLock.Release();
        }
    }

    /// <summary>把整个存档库拷成一份一致的快照（含 WAL 里还没落盘的部分），删记录前用来留底。</summary>
    public async Task BackupToAsync(string destinationPath, CancellationToken cancellationToken)
    {
        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await _writeLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
            await using var command = connection.CreateCommand();
            command.CommandText = "VACUUM INTO $path";
            command.Parameters.AddWithValue("$path", Path.GetFullPath(destinationPath));
            await command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            _writeLock.Release();
        }
    }

    /// <summary>登记过这个标题的全部包号（包文件可能早已不在）。</summary>
    public async Task<IReadOnlyList<string>> ListPackageIdsByTitleAsync(string title, CancellationToken cancellationToken)
    {
        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
        await using var command = connection.CreateCommand();
        command.CommandText = "SELECT DISTINCT package_id FROM packages WHERE title = $t";
        command.Parameters.AddWithValue("$t", title);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        var ids = new List<string>();
        while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
        {
            ids.Add(reader.GetString(0));
        }

        return ids;
    }

    /// <summary>登记已冻结剧本包（只读引用）。</summary>
    public async Task RegisterPackageAsync(
        ScriptPackage package,
        CancellationToken cancellationToken)
    {
        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await _writeLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
            await using var command = connection.CreateCommand();
            command.CommandText =
                "INSERT OR REPLACE INTO packages " +
                "(package_id, version, manifest_hash, title, player_count, validation, registered_at) " +
                "VALUES ($p, $v, $h, $t, $c, $val, $at)";
            command.Parameters.AddWithValue("$p", package.PackageId);
            command.Parameters.AddWithValue("$v", package.Version);
            command.Parameters.AddWithValue("$h", package.ManifestHash);
            command.Parameters.AddWithValue("$t", package.Title);
            command.Parameters.AddWithValue("$c", package.PlayerCount);
            command.Parameters.AddWithValue("$val", (int)package.Validation);
            command.Parameters.AddWithValue("$at", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
            await command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            _writeLock.Release();
        }
    }

    /// <summary>数据库完整性检查；恢复流程在读取会话前调用。</summary>
    public async Task<bool> CheckIntegrityAsync(CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        if (!File.Exists(_databasePath))
        {
            return true;
        }

        try
        {
            await using var connection = new SqliteConnection(_readOnlyConnectionString);
            await connection.OpenAsync(cancellationToken).ConfigureAwait(false);
            await using (var pragma = connection.CreateCommand())
            {
                pragma.CommandText = "PRAGMA busy_timeout=5000;";
                await pragma.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
            }
            await using var command = connection.CreateCommand();
            command.CommandText = "PRAGMA quick_check";
            var result = (string?)await command.ExecuteScalarAsync(cancellationToken).ConfigureAwait(false);
            return string.Equals(result, "ok", StringComparison.OrdinalIgnoreCase);
        }
        catch (SqliteException)
        {
            return false;
        }
    }

    /// <summary>
    /// 保存本局 DM 对话记忆。同一 session 再次保存会覆盖上一次。
    ///
    /// 存的是桌上公开说过的话和备忘：不含角色本，也不含真相原文。
    /// </summary>
    public async Task SaveDmConversationAsync(
        string sessionId,
        DmConversationSnapshot snapshot,
        CancellationToken cancellationToken)
    {
        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await _writeLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
            await using var command = connection.CreateCommand();
            command.CommandText =
                "INSERT INTO dm_conversations (session_id, snapshot_json, updated_at) " +
                "VALUES ($s, $j, $at) " +
                "ON CONFLICT (session_id) DO UPDATE SET " +
                " snapshot_json = excluded.snapshot_json, updated_at = excluded.updated_at";
            command.Parameters.AddWithValue("$s", sessionId);
            command.Parameters.AddWithValue("$j", JsonSerializer.Serialize(snapshot));
            command.Parameters.AddWithValue(
                "$at",
                DateTimeOffset.UtcNow.ToString("O", System.Globalization.CultureInfo.InvariantCulture));
            await command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            _writeLock.Release();
        }
    }

    /// <summary>读取本局 DM 对话记忆；没有记录或记录损坏时返回 null。</summary>
    public async Task<DmConversationSnapshot?> LoadDmConversationAsync(
        string sessionId,
        CancellationToken cancellationToken)
    {
        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
        await using var command = connection.CreateCommand();
        command.CommandText = "SELECT snapshot_json FROM dm_conversations WHERE session_id = $s";
        command.Parameters.AddWithValue("$s", sessionId);

        var json = await command.ExecuteScalarAsync(cancellationToken).ConfigureAwait(false) as string;
        if (string.IsNullOrWhiteSpace(json))
        {
            return null;
        }

        try
        {
            return JsonSerializer.Deserialize<DmConversationSnapshot>(json);
        }
        catch (JsonException)
        {
            // 存档损坏不该让这一局开不了：这一局从空记忆继续。
            return null;
        }
    }

    /// <summary>
    /// 读取本局暗表进度：每个环节每个卡点一行，按环节与节点编号排序。
    /// 只返回状态与已给档位，不返回任何提示或剧本正文。
    /// </summary>
    public async Task<IReadOnlyList<CheckpointProgress>> ReadCheckpointProgressAsync(
        string sessionId,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(sessionId))
        {
            return [];
        }

        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
        await using var command = connection.CreateCommand();
        command.CommandText =
            "SELECT phase_id, checkpoint_id, status, hint_level_given, updated_at FROM checkpoint_progress " +
            "WHERE session_id = $s ORDER BY phase_id, checkpoint_id";
        command.Parameters.AddWithValue("$s", sessionId);

        var progress = new List<CheckpointProgress>();
        await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
        {
            progress.Add(new CheckpointProgress(
                PhaseId: reader.GetString(0),
                CheckpointId: reader.GetString(1),
                Status: ParseCheckpointStatus(reader.GetInt32(2)),
                HintLevelGiven: reader.GetInt32(3),
                UpdatedAt: ParseTimestamp(reader.GetString(4))));
        }

        return progress;
    }

    /// <summary>
    /// 写入或覆盖一个卡点的进展：同一 session + 环节 + 节点只有一行，重复写就是覆盖。
    /// </summary>
    public async Task UpsertCheckpointProgressAsync(
        string sessionId,
        CheckpointProgress progress,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(progress);
        if (string.IsNullOrWhiteSpace(sessionId)
            || string.IsNullOrWhiteSpace(progress.PhaseId)
            || string.IsNullOrWhiteSpace(progress.CheckpointId))
        {
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "暗表进度缺少对局、环节或节点编号。");
        }

        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await _writeLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
            await using var command = connection.CreateCommand();
            command.CommandText =
                "INSERT INTO checkpoint_progress (session_id, phase_id, checkpoint_id, status, hint_level_given, updated_at) " +
                "VALUES ($s, $p, $c, $st, $h, $at) " +
                "ON CONFLICT (session_id, phase_id, checkpoint_id) DO UPDATE SET " +
                " status = excluded.status, hint_level_given = excluded.hint_level_given, updated_at = excluded.updated_at";
            command.Parameters.AddWithValue("$s", sessionId);
            command.Parameters.AddWithValue("$p", progress.PhaseId);
            command.Parameters.AddWithValue("$c", progress.CheckpointId);
            command.Parameters.AddWithValue("$st", (int)progress.Status);
            command.Parameters.AddWithValue("$h", progress.HintLevelGiven);
            command.Parameters.AddWithValue(
                "$at",
                progress.UpdatedAt.ToUniversalTime().ToString("O", System.Globalization.CultureInfo.InvariantCulture));
            await command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            _writeLock.Release();
        }
    }

    public async Task<CuePlaybackCursor?> ReadCuePlaybackCursorAsync(
        string sessionId,
        string phaseId,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(sessionId) || string.IsNullOrWhiteSpace(phaseId))
        {
            return null;
        }

        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
        await using var command = connection.CreateCommand();
        command.CommandText =
            "SELECT current_index, playhead_status, committed_speech_indices, last_error " +
            "FROM phase_cue_playback WHERE session_id = $s AND phase_id = $p";
        command.Parameters.AddWithValue("$s", sessionId);
        command.Parameters.AddWithValue("$p", phaseId);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        if (!await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
        {
            return null;
        }

        var statusRaw = reader.GetInt32(1);
        var status = Enum.IsDefined(typeof(CuePlayheadStatus), statusRaw)
            ? (CuePlayheadStatus)statusRaw
            : CuePlayheadStatus.Standby;
        var committed = JsonSerializer.Deserialize<int[]>(reader.GetString(2)) ?? [];
        return new CuePlaybackCursor
        {
            PhaseId = phaseId,
            CurrentIndex = Math.Max(0, reader.GetInt32(0)),
            PlayheadStatus = status,
            CommittedSpeechIndices = committed,
            LastError = reader.IsDBNull(3) ? null : reader.GetString(3),
        };
    }

    public async Task UpsertCuePlaybackCursorAsync(
        string sessionId,
        CuePlaybackCursor cursor,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(cursor);
        if (string.IsNullOrWhiteSpace(sessionId) || string.IsNullOrWhiteSpace(cursor.PhaseId))
        {
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "演出游标缺少对局或环节编号。");
        }

        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await _writeLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
            await using var command = connection.CreateCommand();
            command.CommandText =
                "INSERT INTO phase_cue_playback " +
                "(session_id, phase_id, current_index, playhead_status, committed_speech_indices, last_error, updated_at) " +
                "VALUES ($s, $p, $idx, $st, $ci, $err, $at) " +
                "ON CONFLICT (session_id, phase_id) DO UPDATE SET " +
                " current_index = excluded.current_index, " +
                " playhead_status = excluded.playhead_status, " +
                " committed_speech_indices = excluded.committed_speech_indices, " +
                " last_error = excluded.last_error, " +
                " updated_at = excluded.updated_at";
            command.Parameters.AddWithValue("$s", sessionId);
            command.Parameters.AddWithValue("$p", cursor.PhaseId);
            command.Parameters.AddWithValue("$idx", Math.Max(0, cursor.CurrentIndex));
            command.Parameters.AddWithValue("$st", (int)cursor.PlayheadStatus);
            command.Parameters.AddWithValue("$ci", JsonSerializer.Serialize(cursor.CommittedSpeechIndices));
            command.Parameters.AddWithValue("$err", (object?)cursor.LastError ?? DBNull.Value);
            command.Parameters.AddWithValue("$at", DateTimeOffset.UtcNow.ToUniversalTime().ToString("O", System.Globalization.CultureInfo.InvariantCulture));
            await command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            _writeLock.Release();
        }
    }

    private static CheckpointStatus ParseCheckpointStatus(int raw) =>
        Enum.IsDefined(typeof(CheckpointStatus), raw) ? (CheckpointStatus)raw : CheckpointStatus.Untouched;

    private static DateTimeOffset ParseTimestamp(string raw) =>
        DateTimeOffset.TryParse(
            raw,
            System.Globalization.CultureInfo.InvariantCulture,
            System.Globalization.DateTimeStyles.RoundtripKind,
            out var parsed)
            ? parsed
            : DateTimeOffset.UnixEpoch;

    public event Action<SecretSubmissionsChanged>? SecretSubmissionsChanged;

    public async Task<IReadOnlyList<SecretSubmissionRecord>> ReadSecretSubmissionsAsync(
        string sessionId,
        string phaseId,
        CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(sessionId);
        ArgumentException.ThrowIfNullOrWhiteSpace(phaseId);
        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
        await using var command = connection.CreateCommand();
        command.CommandText =
            "SELECT submission_id, role_id, values_json, submitted_at, revealed FROM secret_submissions " +
            "WHERE session_id = $session AND phase_id = $phase ORDER BY submission_id, role_id";
        command.Parameters.AddWithValue("$session", sessionId);
        command.Parameters.AddWithValue("$phase", phaseId);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        var records = new List<SecretSubmissionRecord>();
        while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
        {
            records.Add(new SecretSubmissionRecord
            {
                SessionId = sessionId,
                PhaseId = phaseId,
                SubmissionId = reader.GetString(0),
                RoleId = reader.GetString(1),
                Values = JsonSerializer.Deserialize<string[]>(reader.GetString(2)) ?? [],
                SubmittedAt = DateTimeOffset.Parse(
                    reader.GetString(3),
                    System.Globalization.CultureInfo.InvariantCulture,
                    System.Globalization.DateTimeStyles.RoundtripKind),
                Revealed = reader.GetInt32(4) != 0,
            });
        }

        return records;
    }

    public async Task<bool> TryUpsertSecretSubmissionAsync(
        SecretSubmissionRecord submission,
        int expectedRevision,
        Func<bool> isCurrent,
        ConditionalSecretSubmissionCommit commitIfCurrent,
        CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(submission.SessionId);
        ArgumentException.ThrowIfNullOrWhiteSpace(submission.PhaseId);
        ArgumentException.ThrowIfNullOrWhiteSpace(submission.SubmissionId);
        ArgumentException.ThrowIfNullOrWhiteSpace(submission.RoleId);
        ArgumentNullException.ThrowIfNull(isCurrent);
        ArgumentNullException.ThrowIfNull(commitIfCurrent);
        ArgumentNullException.ThrowIfNull(submission.Values);
        if (submission.Values.Any(string.IsNullOrWhiteSpace))
        {
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "私密提交不能为空。");
        }

        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await _writeLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        var committed = false;
        try
        {
            await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
            await using var transaction = BeginImmediateTransaction(connection);
            if (!isCurrent() || !await IsSubmissionContextCurrentAsync(
                    connection, transaction, submission.SessionId, submission.PhaseId, expectedRevision, cancellationToken).ConfigureAwait(false))
            {
                return false;
            }

            await using (var revealed = connection.CreateCommand())
            {
                revealed.Transaction = transaction;
                revealed.CommandText =
                    "SELECT EXISTS (SELECT 1 FROM secret_submissions WHERE session_id = $session " +
                    "AND phase_id = $phase AND submission_id = $submission AND revealed = 1)";
                revealed.Parameters.AddWithValue("$session", submission.SessionId);
                revealed.Parameters.AddWithValue("$phase", submission.PhaseId);
                revealed.Parameters.AddWithValue("$submission", submission.SubmissionId);
                if (Convert.ToInt32(await revealed.ExecuteScalarAsync(cancellationToken).ConfigureAwait(false), System.Globalization.CultureInfo.InvariantCulture) != 0)
                {
                    return false;
                }
            }

            await using (var command = connection.CreateCommand())
            {
                command.Transaction = transaction;
                command.CommandText =
                    "INSERT INTO secret_submissions " +
                    "(session_id, phase_id, submission_id, role_id, values_json, submitted_at, revealed) " +
                    "VALUES ($session, $phase, $submission, $role, $values, $at, 0) " +
                    "ON CONFLICT (session_id, phase_id, submission_id, role_id) DO UPDATE SET " +
                    "values_json = excluded.values_json, submitted_at = excluded.submitted_at, revealed = 0";
                command.Parameters.AddWithValue("$session", submission.SessionId);
                command.Parameters.AddWithValue("$phase", submission.PhaseId);
                command.Parameters.AddWithValue("$submission", submission.SubmissionId);
                command.Parameters.AddWithValue("$role", submission.RoleId);
                command.Parameters.AddWithValue("$values", JsonSerializer.Serialize(submission.Values));
                command.Parameters.AddWithValue("$at", submission.SubmittedAt.ToString("O", System.Globalization.CultureInfo.InvariantCulture));
                await command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
            }

            if (!await IsSubmissionContextCurrentAsync(
                    connection, transaction, submission.SessionId, submission.PhaseId, expectedRevision, cancellationToken).ConfigureAwait(false))
            {
                return false;
            }

            committed = commitIfCurrent(isCurrent, () =>
            {
                cancellationToken.ThrowIfCancellationRequested();
                FaultInjector?.Invoke(TransactionFaultPoint.BeforeCommit);
                transaction.Commit();
            });
        }
        finally
        {
            _writeLock.Release();
        }

        if (committed)
        {
            SecretSubmissionsChanged?.Invoke(new SecretSubmissionsChanged(submission.SessionId, submission.PhaseId));
        }
        return committed;
    }

    public async Task<bool> TryRevealSecretSubmissionsAsync(
        string sessionId,
        string phaseId,
        string submissionId,
        int expectedRevision,
        Func<bool> isCurrent,
        ConditionalSecretSubmissionCommit commitIfCurrent,
        CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(sessionId);
        ArgumentException.ThrowIfNullOrWhiteSpace(phaseId);
        ArgumentException.ThrowIfNullOrWhiteSpace(submissionId);
        ArgumentNullException.ThrowIfNull(isCurrent);
        ArgumentNullException.ThrowIfNull(commitIfCurrent);
        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await _writeLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        var committed = false;
        try
        {
            await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
            await using var transaction = BeginImmediateTransaction(connection);
            if (!isCurrent() || !await IsSubmissionContextCurrentAsync(
                    connection, transaction, sessionId, phaseId, expectedRevision, cancellationToken).ConfigureAwait(false))
            {
                return false;
            }

            await using (var command = connection.CreateCommand())
            {
                command.Transaction = transaction;
                command.CommandText =
                    "UPDATE secret_submissions SET revealed = 1 " +
                    "WHERE session_id = $session AND phase_id = $phase AND submission_id = $submission AND revealed = 0";
                command.Parameters.AddWithValue("$session", sessionId);
                command.Parameters.AddWithValue("$phase", phaseId);
                command.Parameters.AddWithValue("$submission", submissionId);
                if (await command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false) == 0) return false;
            }

            if (!await IsSubmissionContextCurrentAsync(
                    connection, transaction, sessionId, phaseId, expectedRevision, cancellationToken).ConfigureAwait(false))
            {
                return false;
            }

            committed = commitIfCurrent(isCurrent, () =>
            {
                cancellationToken.ThrowIfCancellationRequested();
                FaultInjector?.Invoke(TransactionFaultPoint.BeforeCommit);
                transaction.Commit();
            });
        }
        finally
        {
            _writeLock.Release();
        }

        if (committed)
        {
            SecretSubmissionsChanged?.Invoke(new SecretSubmissionsChanged(sessionId, phaseId));
        }
        return committed;
    }

    private static async Task<bool> IsSubmissionContextCurrentAsync(
        SqliteConnection connection,
        SqliteTransaction transaction,
        string sessionId,
        string phaseId,
        int expectedRevision,
        CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText =
            "SELECT COUNT(*) FROM sessions WHERE session_id = $session AND current_phase_id = $phase " +
            "AND revision = $revision AND state IN ($playing, $paused)";
        command.Parameters.AddWithValue("$session", sessionId);
        command.Parameters.AddWithValue("$phase", phaseId);
        command.Parameters.AddWithValue("$revision", expectedRevision);
        command.Parameters.AddWithValue("$playing", (int)SessionState.Playing);
        command.Parameters.AddWithValue("$paused", (int)SessionState.Paused);
        return Convert.ToInt32(await command.ExecuteScalarAsync(cancellationToken).ConfigureAwait(false), System.Globalization.CultureInfo.InvariantCulture) == 1;
    }

    public Task<PrivateMessage> AppendPrivateTurnAsync(
        string sessionId,
        string roleId,
        string userText,
        string assistantText,
        CancellationToken cancellationToken) =>
        AppendPrivateTurnAsync(sessionId, roleId, userText, assistantText, null, null, cancellationToken);

    public async Task<PrivateMessage> AppendPrivateTurnAsync(
        string sessionId,
        string roleId,
        string userText,
        string assistantText,
        IReadOnlyList<ChatMessageBlock>? userBlocks,
        IReadOnlyList<ChatMessageBlock>? assistantBlocks,
        CancellationToken cancellationToken)
    {
        return await AppendPrivateTurnCoreAsync(sessionId, roleId, userText, assistantText, userBlocks, assistantBlocks, null, null, cancellationToken).ConfigureAwait(false)
            ?? throw new InvalidOperationException("无条件私聊写入没有返回记录。");
    }

    public Task<PrivateMessage?> TryAppendPrivateTurnAsync(
        string sessionId,
        string roleId,
        string userText,
        string assistantText,
        Func<bool> isCurrent,
        ConditionalPrivateMessageCommit commitIfCurrent,
        CancellationToken cancellationToken) =>
        TryAppendPrivateTurnAsync(sessionId, roleId, userText, assistantText, null, null, isCurrent, commitIfCurrent, cancellationToken);

    public Task<PrivateMessage?> TryAppendPrivateTurnAsync(
        string sessionId,
        string roleId,
        string userText,
        string assistantText,
        IReadOnlyList<ChatMessageBlock>? userBlocks,
        IReadOnlyList<ChatMessageBlock>? assistantBlocks,
        Func<bool> isCurrent,
        ConditionalPrivateMessageCommit commitIfCurrent,
        CancellationToken cancellationToken) =>
        AppendPrivateTurnCoreAsync(sessionId, roleId, userText, assistantText, userBlocks, assistantBlocks, isCurrent, commitIfCurrent, cancellationToken);

    private async Task<PrivateMessage?> AppendPrivateTurnCoreAsync(
        string sessionId,
        string roleId,
        string userText,
        string assistantText,
        IReadOnlyList<ChatMessageBlock>? userBlocks,
        IReadOnlyList<ChatMessageBlock>? assistantBlocks,
        Func<bool>? isCurrent,
        ConditionalPrivateMessageCommit? commitIfCurrent,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(sessionId) || string.IsNullOrWhiteSpace(roleId)
            || string.IsNullOrWhiteSpace(userText) || string.IsNullOrWhiteSpace(assistantText))
        {
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "私聊消息缺少对局、角色或文本。");
        }

        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await _writeLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
            await using var transaction = BeginImmediateTransaction(connection);
            if (isCurrent is not null && !isCurrent()) return null;

            await using var latest = connection.CreateCommand();
            latest.Transaction = transaction;
            latest.CommandText = "SELECT COALESCE(MAX(sequence), 0) FROM private_messages WHERE session_id = $session AND role_id = $role";
            latest.Parameters.AddWithValue("$session", sessionId);
            latest.Parameters.AddWithValue("$role", roleId);
            var firstSequence = Convert.ToInt64(await latest.ExecuteScalarAsync(cancellationToken).ConfigureAwait(false), System.Globalization.CultureInfo.InvariantCulture) + 1;
            var createdAt = DateTimeOffset.UtcNow;
            var createdAtText = createdAt.ToString("O", System.Globalization.CultureInfo.InvariantCulture);

            var serializedUserBlocks = ChatMessageBlockJson.Serialize(userBlocks);
            var serializedAssistantBlocks = ChatMessageBlockJson.Serialize(assistantBlocks);
            await InsertPrivateMessageAsync(connection, transaction, sessionId, roleId, firstSequence, "user", userText.Trim(), serializedUserBlocks, createdAtText, cancellationToken).ConfigureAwait(false);
            await InsertPrivateMessageAsync(connection, transaction, sessionId, roleId, firstSequence + 1, "assistant", assistantText.Trim(), serializedAssistantBlocks, createdAtText, cancellationToken).ConfigureAwait(false);
            if (isCurrent is not null && !isCurrent()) return null;
            FaultInjector?.Invoke(TransactionFaultPoint.BeforeCommit);
            if (commitIfCurrent is null)
            {
                FaultInjector?.Invoke(TransactionFaultPoint.BeforePrivateMessageCommit);
                await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
            }
            else if (!commitIfCurrent(isCurrent!, () =>
            {
                cancellationToken.ThrowIfCancellationRequested();
                FaultInjector?.Invoke(TransactionFaultPoint.BeforePrivateMessageCommit);
                transaction.Commit();
            }))
            {
                return null;
            }

            return new PrivateMessage
            {
                Sequence = firstSequence + 1,
                Role = PrivateMessageRole.Assistant,
                Content = assistantText.Trim(),
                CreatedAt = createdAt,
                Blocks = assistantBlocks is { Count: > 0 } ? assistantBlocks : null,
            };
        }
        finally
        {
            _writeLock.Release();
        }
    }

    /// <summary>
    /// 主持主动私发：只插一条 assistant 记录。
    ///
    /// 不走「一个往返两条」的写入：这里没有玩家发言，伪造一条反而会污染私聊历史。
    /// </summary>
    public async Task<PrivateMessage> AppendPrivateHostMessageAsync(
        string sessionId,
        string roleId,
        string text,
        IReadOnlyList<ChatMessageBlock>? blocks,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(sessionId) || string.IsNullOrWhiteSpace(roleId) || string.IsNullOrWhiteSpace(text))
        {
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "私发消息缺少对局、角色或文本。");
        }

        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await _writeLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
            await using var transaction = BeginImmediateTransaction(connection);

            await using var latest = connection.CreateCommand();
            latest.Transaction = transaction;
            latest.CommandText = "SELECT COALESCE(MAX(sequence), 0) FROM private_messages WHERE session_id = $session AND role_id = $role";
            latest.Parameters.AddWithValue("$session", sessionId);
            latest.Parameters.AddWithValue("$role", roleId);
            var sequence = Convert.ToInt64(await latest.ExecuteScalarAsync(cancellationToken).ConfigureAwait(false), System.Globalization.CultureInfo.InvariantCulture) + 1;
            var createdAt = DateTimeOffset.UtcNow;
            await InsertPrivateMessageAsync(connection, transaction, sessionId, roleId, sequence, "assistant", text.Trim(),
                ChatMessageBlockJson.Serialize(blocks), createdAt.ToString("O", System.Globalization.CultureInfo.InvariantCulture), cancellationToken).ConfigureAwait(false);
            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);

            return new PrivateMessage
            {
                Sequence = sequence,
                Role = PrivateMessageRole.Assistant,
                Content = text.Trim(),
                CreatedAt = createdAt,
                Blocks = blocks is { Count: > 0 } ? blocks : null,
            };
        }
        finally
        {
            _writeLock.Release();
        }
    }

    public async Task<TabletShareCardMessages?> TryAppendPrivateCardShareAsync(
        string sessionId,
        string senderRoleId,
        string senderText,
        IReadOnlyList<ChatMessageBlock>? senderBlocks,
        string targetRoleId,
        string targetText,
        IReadOnlyList<ChatMessageBlock>? targetBlocks,
        Func<bool> isCurrent,
        ConditionalPrivateMessageCommit commitIfCurrent,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(sessionId)
            || string.IsNullOrWhiteSpace(senderRoleId)
            || string.IsNullOrWhiteSpace(targetRoleId)
            || string.IsNullOrWhiteSpace(senderText)
            || string.IsNullOrWhiteSpace(targetText))
        {
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "私聊出示线索卡缺少对局、角色或文本。");
        }

        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await _writeLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
            await using var transaction = BeginImmediateTransaction(connection);
            if (!isCurrent()) return null;

            async Task<long> NextSequenceAsync(string role)
            {
                await using var latest = connection.CreateCommand();
                latest.Transaction = transaction;
                latest.CommandText = "SELECT COALESCE(MAX(sequence), 0) FROM private_messages WHERE session_id = $session AND role_id = $role";
                latest.Parameters.AddWithValue("$session", sessionId);
                latest.Parameters.AddWithValue("$role", role);
                return Convert.ToInt64(await latest.ExecuteScalarAsync(cancellationToken).ConfigureAwait(false), System.Globalization.CultureInfo.InvariantCulture) + 1;
            }

            var targetSequence = await NextSequenceAsync(targetRoleId).ConfigureAwait(false);
            var senderSequence = await NextSequenceAsync(senderRoleId).ConfigureAwait(false);
            var createdAt = DateTimeOffset.UtcNow;
            var createdAtText = createdAt.ToString("O", System.Globalization.CultureInfo.InvariantCulture);

            var trimmedTargetText = targetText.Trim();
            var trimmedSenderText = senderText.Trim();
            await InsertPrivateMessageAsync(
                connection,
                transaction,
                sessionId,
                targetRoleId,
                targetSequence,
                "assistant",
                trimmedTargetText,
                ChatMessageBlockJson.Serialize(targetBlocks),
                createdAtText,
                cancellationToken).ConfigureAwait(false);
            await InsertPrivateMessageAsync(
                connection,
                transaction,
                sessionId,
                senderRoleId,
                senderSequence,
                "user",
                trimmedSenderText,
                ChatMessageBlockJson.Serialize(senderBlocks),
                createdAtText,
                cancellationToken).ConfigureAwait(false);

            if (!isCurrent()) return null;
            FaultInjector?.Invoke(TransactionFaultPoint.BeforeCommit);
            if (!commitIfCurrent(isCurrent, () =>
            {
                cancellationToken.ThrowIfCancellationRequested();
                FaultInjector?.Invoke(TransactionFaultPoint.BeforePrivateMessageCommit);
                transaction.Commit();
            }))
            {
                return null;
            }

            var targetMessage = new PrivateMessage
            {
                Sequence = targetSequence,
                Role = PrivateMessageRole.Assistant,
                Content = trimmedTargetText,
                CreatedAt = createdAt,
                Blocks = targetBlocks is { Count: > 0 } ? targetBlocks : null,
            };
            var senderMessage = new PrivateMessage
            {
                Sequence = senderSequence,
                Role = PrivateMessageRole.User,
                Content = trimmedSenderText,
                CreatedAt = createdAt,
                Blocks = senderBlocks is { Count: > 0 } ? senderBlocks : null,
            };
            return new TabletShareCardMessages(targetMessage, senderMessage);
        }
        finally
        {
            _writeLock.Release();
        }
    }

    public Task<IReadOnlyList<PrivateMessage>> ReadPrivateMessagesAsync(
        string sessionId,
        string roleId,
        CancellationToken cancellationToken) =>
        ReadPrivateMessagesAfterAsync(sessionId, roleId, afterSeq: 0, cancellationToken);

    public async Task<IReadOnlyList<PrivateMessage>> ReadPrivateMessagesAfterAsync(
        string sessionId,
        string roleId,
        long afterSeq,
        CancellationToken cancellationToken)
    {
        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
        await using var command = connection.CreateCommand();
        command.CommandText = afterSeq > 0
            ? "SELECT sequence, role, content, created_at, blocks_json FROM private_messages " +
              "WHERE session_id = $session AND role_id = $role AND sequence > $afterSeq ORDER BY sequence"
            : "SELECT sequence, role, content, created_at, blocks_json FROM private_messages " +
              "WHERE session_id = $session AND role_id = $role ORDER BY sequence";
        command.Parameters.AddWithValue("$session", sessionId);
        command.Parameters.AddWithValue("$role", roleId);
        if (afterSeq > 0)
        {
            command.Parameters.AddWithValue("$afterSeq", afterSeq);
        }
        await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        var messages = new List<PrivateMessage>();
        while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
        {
            messages.Add(new PrivateMessage
            {
                Sequence = reader.GetInt64(0),
                Role = reader.GetString(1) switch
                {
                    "user" => PrivateMessageRole.User,
                    "assistant" => PrivateMessageRole.Assistant,
                    _ => throw new InvalidDataException("私聊存档含有未知消息角色。"),
                },
                Content = reader.GetString(2),
                CreatedAt = DateTimeOffset.Parse(
                    reader.GetString(3),
                    System.Globalization.CultureInfo.InvariantCulture,
                    System.Globalization.DateTimeStyles.RoundtripKind),
                Blocks = reader.FieldCount > 4 && !reader.IsDBNull(4)
                    ? ChatMessageBlockJson.Deserialize(reader.GetString(4))
                    : null,
            });
        }

        return messages;
    }

    public async Task<(int Count, long LastSequence)> GetPrivateMessageTailAsync(
        string sessionId,
        string roleId,
        CancellationToken cancellationToken)
    {
        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
        await using var command = connection.CreateCommand();
        command.CommandText =
            "SELECT COUNT(1), COALESCE(MAX(sequence), -1) FROM private_messages " +
            "WHERE session_id = $session AND role_id = $role";
        command.Parameters.AddWithValue("$session", sessionId);
        command.Parameters.AddWithValue("$role", roleId);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        if (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
        {
            return (reader.GetInt32(0), reader.GetInt64(1));
        }

        return (0, -1L);
    }

    private static async Task InsertPrivateMessageAsync(
        SqliteConnection connection,
        SqliteTransaction transaction,
        string sessionId,
        string roleId,
        long sequence,
        string role,
        string content,
        string? blocksJson,
        string createdAt,
        CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText =
            "INSERT INTO private_messages (session_id, role_id, sequence, role, content, blocks_json, created_at) " +
            "VALUES ($session, $roleId, $sequence, $role, $content, $blocksJson, $createdAt)";
        command.Parameters.AddWithValue("$session", sessionId);
        command.Parameters.AddWithValue("$roleId", roleId);
        command.Parameters.AddWithValue("$sequence", sequence);
        command.Parameters.AddWithValue("$role", role);
        command.Parameters.AddWithValue("$content", content);
        command.Parameters.AddWithValue("$blocksJson", (object?)blocksJson ?? DBNull.Value);
        command.Parameters.AddWithValue("$createdAt", createdAt);
        await command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
    }

    /// <summary>公开消息每页默认条数。</summary>
    public const int DefaultPublicMessagePageSize = 200;

    /// <summary>
    /// 追加一条公开消息，返回入库后的那一条（带存储层分配的序号）。
    ///
    /// 同一局内同一个消息 ID 只存一次：重试或多路写入不会多出一条，
    /// 序号也不会因此跳号（跳号会让平板补发出现缺口）。
    ///
    /// 写不进去时抛 <see cref="PublicMessageSyncException"/>：
    /// 界面据此显示「同步异常」并停住继续累加，不能吞掉，也不能报告已同步。
    /// </summary>
    public async Task<PublicMessage> AppendPublicMessageAsync(
        PublicMessage message,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(message);

        if (string.IsNullOrWhiteSpace(message.SessionId))
        {
            throw new PublicMessageSyncException("公开消息缺少本局 ID，没有存下来。");
        }

        if (string.IsNullOrWhiteSpace(message.MessageId))
        {
            throw new PublicMessageSyncException("公开消息缺少消息 ID，没有存下来。");
        }

        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await _writeLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
            await using var transaction = BeginImmediateTransaction(connection);
            try
            {
                // 1. 同一消息 ID 只存一次：重复写入返回原来那条，序号不动。
                var existing = await FindPublicMessageAsync(
                    connection,
                    transaction,
                    message.SessionId,
                    message.MessageId,
                    cancellationToken).ConfigureAwait(false);
                if (existing is not null)
                {
                    await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
                    return existing;
                }

                // 2. 序号按本局单调递增
                var sequence = await NextPublicSequenceAsync(
                    connection,
                    transaction,
                    message.SessionId,
                    cancellationToken).ConfigureAwait(false);
                var stored = message with { Sequence = sequence };

                await using (var insert = connection.CreateCommand())
                {
                    insert.Transaction = transaction;
                    insert.CommandText =
                        "INSERT INTO public_messages " +
                        "(session_id, sequence, message_id, author, kind, body, blocks_json, created_at, host_model_label) " +
                        "VALUES ($s, $q, $m, $a, $k, $b, $bj, $t, $label)";
                    insert.Parameters.AddWithValue("$s", stored.SessionId);
                    insert.Parameters.AddWithValue("$q", stored.Sequence);
                    insert.Parameters.AddWithValue("$m", stored.MessageId);
                    insert.Parameters.AddWithValue("$a", (int)stored.Author);
                    insert.Parameters.AddWithValue("$k", (int)stored.Kind);
                    insert.Parameters.AddWithValue("$b", stored.Text);
                    insert.Parameters.AddWithValue("$label", (object?)stored.HostModelLabel ?? DBNull.Value);
                    insert.Parameters.AddWithValue("$bj", (object?)ChatMessageBlockJson.Serialize(stored.Blocks) ?? DBNull.Value);
                    insert.Parameters.AddWithValue(
                        "$t",
                        stored.CreatedAt.ToString("O", System.Globalization.CultureInfo.InvariantCulture));
                    try
                    {
                        await insert.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
                    }
                    catch (SqliteException ex) when (IsMissingPublicMessageColumn(ex))
                    {
                        await EnsurePublicMessageColumnsAsync(connection, transaction, cancellationToken).ConfigureAwait(false);
                        await insert.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
                    }
                }

                await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
                lock (_publicMessagesCacheGate)
                {
                    _publicMessagesWriteEpoch++;
                    if (_publicMessagesCache.TryGetValue(stored.SessionId, out var cached))
                    {
                        if (stored.Sequence > cached.MaxSequence)
                        {
                            cached.Tail.Add(stored);
                            cached.MaxSequence = stored.Sequence;
                            if (cached.Tail.Count > MaxPublicMessageTailCacheSize)
                            {
                                var removeCount = cached.Tail.Count - MaxPublicMessageTailCacheSize;
                                cached.CoveredAfter = cached.Tail[removeCount - 1].Sequence;
                                cached.Tail.RemoveRange(0, removeCount);
                            }
                        }
                        else if (cached.Tail.Count == 0 || cached.Tail[^1].Sequence != stored.Sequence)
                        {
                            // 幂等重复消息不破坏缓存；若曾被越界 after 预热出高估的 MaxSequence，则失效重建。
                            _publicMessagesCache.Remove(stored.SessionId);
                        }
                    }
                }
                return stored;
            }
            catch (OperationCanceledException)
            {
                await TryRollbackAsync(transaction).ConfigureAwait(false);
                throw;
            }
            catch (PublicMessageSyncException)
            {
                await TryRollbackAsync(transaction).ConfigureAwait(false);
                throw;
            }
            catch (Exception ex)
            {
                // 存不进去必须说清楚：界面据此显示「同步异常」，不能当成已经同步。
                await TryRollbackAsync(transaction).ConfigureAwait(false);
                throw new PublicMessageSyncException(
                    "公开消息没有存下来：同步已停住，不能继续累加。",
                    ex);
            }
        }
        finally
        {
            _writeLock.Release();
        }
    }

    /// <summary>
    /// 按 after 序号分页读取本局的公开消息：只给序号大于 after 的，按序号升序。
    /// 平板重连时用 after 补发；after 为 0 表示从头要。
    /// 读不出来时抛 <see cref="PublicMessageSyncException"/>：不能当成「没有新消息」。
    /// </summary>
    public async Task<IReadOnlyList<PublicMessage>> ReadPublicMessagesAsync(
        string sessionId,
        long after,
        int limit = DefaultPublicMessagePageSize,
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(sessionId))
        {
            throw new PublicMessageSyncException("公开消息缺少本局 ID，没有读出来。");
        }

        if (limit <= 0)
        {
            limit = DefaultPublicMessagePageSize;
        }

        long startEpoch;
        lock (_publicMessagesCacheGate)
        {
            if (_publicMessagesCache.TryGetValue(sessionId, out var cached))
            {
                if (after >= cached.MaxSequence)
                {
                    return Array.Empty<PublicMessage>();
                }

                if (after >= cached.CoveredAfter)
                {
                    var lo = 0;
                    var hi = cached.Tail.Count;
                    while (lo < hi)
                    {
                        var mid = lo + ((hi - lo) / 2);
                        if (cached.Tail[mid].Sequence <= after)
                        {
                            lo = mid + 1;
                        }
                        else
                        {
                            hi = mid;
                        }
                    }

                    if (lo >= cached.Tail.Count)
                    {
                        return Array.Empty<PublicMessage>();
                    }

                    var take = Math.Min(limit, cached.Tail.Count - lo);
                    var snapshot = new List<PublicMessage>(take);
                    for (var i = 0; i < take; i++)
                    {
                        snapshot.Add(cached.Tail[lo + i]);
                    }

                    return snapshot;
                }
            }

            startEpoch = _publicMessagesWriteEpoch;
        }

        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            var messages = await ReadPublicMessagesCoreAsync(connection, sessionId, after, limit, cancellationToken).ConfigureAwait(false);
            if (messages.Count < limit)
            {
                lock (_publicMessagesCacheGate)
                {
                    if (_publicMessagesWriteEpoch == startEpoch)
                    {
                        var startIdx = messages.Count > MaxPublicMessageTailCacheSize
                            ? messages.Count - MaxPublicMessageTailCacheSize
                            : 0;
                        var coveredAfter = startIdx > 0 ? messages[startIdx - 1].Sequence : after;
                        var maxSequence = messages.Count > 0 ? messages[^1].Sequence : after;

                        if (!_publicMessagesCache.TryGetValue(sessionId, out var existing)
                            || (messages.Count > 0 && (coveredAfter < existing.CoveredAfter || maxSequence > existing.MaxSequence)))
                        {
                            var tail = new List<PublicMessage>(messages.Count - startIdx);
                            for (var i = startIdx; i < messages.Count; i++)
                            {
                                tail.Add(messages[i]);
                            }

                            _publicMessagesCache[sessionId] = new PublicMessageTailCache
                            {
                                CoveredAfter = coveredAfter,
                                MaxSequence = maxSequence,
                                Tail = tail,
                            };
                        }
                    }
                }
            }

            return messages;
        }
        catch (SqliteException ex) when (IsMissingPublicMessageColumn(ex))
        {
            try
            {
                await EnsurePublicMessageColumnsUnderWriteLockAsync(cancellationToken).ConfigureAwait(false);
                return await ReadPublicMessagesCoreAsync(connection, sessionId, after, limit, cancellationToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                throw;
            }
            catch (Exception retryEx)
            {
                throw new PublicMessageSyncException("公开消息没有读出来：同步不能报告已完成。", retryEx);
            }
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception ex)
        {
            throw new PublicMessageSyncException("公开消息没有读出来：同步不能报告已完成。", ex);
        }
    }

    public Task<PublicMessageHistoryPage> ReadLatestPublicMessagesAsync(
        string sessionId,
        int limit,
        CancellationToken cancellationToken) =>
        ReadPublicMessageHistoryPageAsync(sessionId, beforeSequence: null, limit, cancellationToken);

    public Task<PublicMessageHistoryPage> ReadEarlierPublicMessagesAsync(
        string sessionId,
        long beforeSequence,
        int limit,
        CancellationToken cancellationToken) =>
        ReadPublicMessageHistoryPageAsync(sessionId, beforeSequence, limit, cancellationToken);

    private async Task<PublicMessageHistoryPage> ReadPublicMessageHistoryPageAsync(
        string sessionId,
        long? beforeSequence,
        int limit,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(sessionId))
        {
            throw new PublicMessageSyncException("公开消息缺少本局 ID，没有读出来。");
        }

        if (limit <= 0)
        {
            limit = DefaultPublicMessagePageSize;
        }

        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            return await ReadPublicMessageHistoryPageCoreAsync(connection, sessionId, beforeSequence, limit, cancellationToken).ConfigureAwait(false);
        }
        catch (SqliteException ex) when (IsMissingPublicMessageColumn(ex))
        {
            try
            {
                await EnsurePublicMessageColumnsUnderWriteLockAsync(cancellationToken).ConfigureAwait(false);
                return await ReadPublicMessageHistoryPageCoreAsync(connection, sessionId, beforeSequence, limit, cancellationToken).ConfigureAwait(false);
            }
            catch (OperationCanceledException)
            {
                throw;
            }
            catch (Exception retryEx)
            {
                throw new PublicMessageSyncException("公开消息没有读出来：同步不能报告已完成。", retryEx);
            }
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception ex)
        {
            throw new PublicMessageSyncException("公开消息没有读出来：同步不能报告已完成。", ex);
        }
    }

    private static async Task<PublicMessageHistoryPage> ReadPublicMessageHistoryPageCoreAsync(
        SqliteConnection connection,
        string sessionId,
        long? beforeSequence,
        int limit,
        CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = beforeSequence is null
            ? "SELECT sequence, message_id, author, kind, body, created_at, blocks_json, host_model_label " +
              "FROM public_messages WHERE session_id = $s " +
              "ORDER BY sequence DESC LIMIT $limit"
            : "SELECT sequence, message_id, author, kind, body, created_at, blocks_json, host_model_label " +
              "FROM public_messages WHERE session_id = $s AND sequence < $before " +
              "ORDER BY sequence DESC LIMIT $limit";
        command.Parameters.AddWithValue("$s", sessionId);
        if (beforeSequence is { } before)
        {
            command.Parameters.AddWithValue("$before", before);
        }
        command.Parameters.AddWithValue("$limit", limit + 1);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        var messages = new List<PublicMessage>();
        while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
        {
            messages.Add(ReadPublicMessage(sessionId, reader));
        }

        var hasEarlierMessages = messages.Count > limit;
        if (hasEarlierMessages)
        {
            messages.RemoveAt(messages.Count - 1);
        }
        messages.Reverse();
        return new PublicMessageHistoryPage(messages, hasEarlierMessages);
    }

    private static async Task<IReadOnlyList<PublicMessage>> ReadPublicMessagesCoreAsync(
        SqliteConnection connection,
        string sessionId,
        long after,
        int limit,
        CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandText =
            "SELECT sequence, message_id, author, kind, body, created_at, blocks_json, host_model_label " +
            "FROM public_messages WHERE session_id = $s AND sequence > $after " +
            "ORDER BY sequence LIMIT $limit";
        command.Parameters.AddWithValue("$s", sessionId);
        command.Parameters.AddWithValue("$after", after);
        command.Parameters.AddWithValue("$limit", limit);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        var messages = new List<PublicMessage>();
        while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
        {
            messages.Add(ReadPublicMessage(sessionId, reader));
        }

        return messages;
    }

    /// <summary>
    /// 回滚尽力而为：回滚自己失败时不能盖掉真正的错因
    /// （连接已经断了，事务随后会被丢弃）。
    /// </summary>
    private static async Task TryRollbackAsync(SqliteTransaction transaction)
    {
        try
        {
            await transaction.RollbackAsync(CancellationToken.None).ConfigureAwait(false);
        }
        catch (Exception)
        {
        }
    }

    private static async Task<PublicMessage?> FindPublicMessageAsync(
        SqliteConnection connection,
        SqliteTransaction? transaction,
        string sessionId,
        string messageId,
        CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText =
            "SELECT sequence, message_id, author, kind, body, created_at, blocks_json, host_model_label " +
            "FROM public_messages WHERE session_id = $s AND message_id = $m";
        command.Parameters.AddWithValue("$s", sessionId);
        command.Parameters.AddWithValue("$m", messageId);
        try
        {
            await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
            return await reader.ReadAsync(cancellationToken).ConfigureAwait(false)
                ? ReadPublicMessage(sessionId, reader)
                : null;
        }
        catch (SqliteException ex) when (IsMissingPublicMessageColumn(ex))
        {
            await EnsurePublicMessageColumnsAsync(connection, transaction, cancellationToken).ConfigureAwait(false);
            await using var retryReader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
            return await retryReader.ReadAsync(cancellationToken).ConfigureAwait(false)
                ? ReadPublicMessage(sessionId, retryReader)
                : null;
        }
    }

    private static async Task<long> NextPublicSequenceAsync(
        SqliteConnection connection,
        SqliteTransaction? transaction,
        string sessionId,
        CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText =
            "SELECT COALESCE(MAX(sequence), 0) + 1 FROM public_messages WHERE session_id = $s";
        command.Parameters.AddWithValue("$s", sessionId);
        var value = await command.ExecuteScalarAsync(cancellationToken).ConfigureAwait(false);
        return Convert.ToInt64(value, System.Globalization.CultureInfo.InvariantCulture);
    }

    private static PublicMessage ReadPublicMessage(string sessionId, SqliteDataReader reader)
    {
        var author = reader.GetInt32(2);
        var kind = reader.GetInt32(3);
        if (!Enum.IsDefined(typeof(PublicMessageAuthor), author)
            || !Enum.IsDefined(typeof(PublicMessageKind), kind))
        {
            throw new PublicMessageSyncException("公开消息的数据不对，没有读出来。");
        }

        return new PublicMessage
        {
            SessionId = sessionId,
            Sequence = reader.GetInt64(0),
            MessageId = reader.GetString(1),
            Author = (PublicMessageAuthor)author,
            Kind = (PublicMessageKind)kind,
            Text = reader.GetString(4),
            CreatedAt = DateTimeOffset.Parse(
                reader.GetString(5),
                System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.RoundtripKind),
            HostModelLabel = reader.FieldCount > 7 && !reader.IsDBNull(7) ? reader.GetString(7) : null,
            Blocks = reader.FieldCount > 6 && !reader.IsDBNull(6)
                ? ChatMessageBlockJson.Deserialize(reader.GetString(6))
                : null,
        };
    }

    public void Dispose()
    {
        if (Interlocked.Exchange(ref _disposed, 1) != 0)
        {
            return;
        }

        _initLock.Dispose();
        _writeLock.Dispose();
    }

    private static async Task<int> ReadRevisionAsync(
        SqliteConnection connection,
        SqliteTransaction transaction,
        string sessionId,
        CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = "SELECT revision FROM sessions WHERE session_id = $s";
        command.Parameters.AddWithValue("$s", sessionId);
        var value = await command.ExecuteScalarAsync(cancellationToken).ConfigureAwait(false);
        if (value is null or DBNull)
        {
            throw new DomainRuleException(DomainErrorCode.STORAGE_FAILED, "会话不存在，无法提交。");
        }

        return Convert.ToInt32(value, System.Globalization.CultureInfo.InvariantCulture);
    }

    private static async Task UpsertSessionAsync(
        SqliteConnection connection,
        SqliteTransaction transaction,
        Session session,
        CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText =
            "INSERT INTO sessions " +
            "(session_id, package_id, package_version, manifest_hash, state, current_phase_id, revision, " +
            " released_materials, backfillable_materials, resume_state, " +
            " elapsed_active_seconds, active_since_utc, updated_at) " +
            "VALUES ($id, $p, $v, $h, $st, $ph, $r, $rm, $bm, $rs, $eas, $asu, $at) " +
            "ON CONFLICT (session_id) DO UPDATE SET " +
            " package_id = excluded.package_id, package_version = excluded.package_version, " +
            " manifest_hash = excluded.manifest_hash, state = excluded.state, " +
            " current_phase_id = excluded.current_phase_id, revision = excluded.revision, " +
            " released_materials = excluded.released_materials, " +
            " backfillable_materials = excluded.backfillable_materials, " +
            " resume_state = excluded.resume_state, " +
            " elapsed_active_seconds = excluded.elapsed_active_seconds, active_since_utc = excluded.active_since_utc, " +
            " updated_at = excluded.updated_at";
        command.Parameters.AddWithValue("$id", session.SessionId);
        command.Parameters.AddWithValue("$p", session.PackageId);
        command.Parameters.AddWithValue("$v", session.PackageVersion);
        command.Parameters.AddWithValue("$h", session.ManifestHash);
        command.Parameters.AddWithValue("$st", (int)session.State);
        command.Parameters.AddWithValue("$ph", (object?)session.CurrentPhaseId ?? DBNull.Value);
        command.Parameters.AddWithValue("$r", session.Revision);
        command.Parameters.AddWithValue("$rm", JsonSerializer.Serialize(session.ReleasedMaterialIds));
        command.Parameters.AddWithValue("$bm", JsonSerializer.Serialize(session.BackfillableMaterialIds));
        command.Parameters.AddWithValue(
            "$rs",
            session.ResumeState is null ? DBNull.Value : (int)session.ResumeState.Value);
        command.Parameters.AddWithValue("$eas", session.ElapsedActiveSeconds);
        command.Parameters.AddWithValue(
            "$asu",
            session.ActiveSinceUtc is { } activeSince
                ? activeSince.ToString("O", System.Globalization.CultureInfo.InvariantCulture)
                : DBNull.Value);
        command.Parameters.AddWithValue("$at", DateTimeOffset.UtcNow.ToUnixTimeMilliseconds());
        await command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);

        await using var ledger = connection.CreateCommand();
        ledger.Transaction = transaction;
        ledger.CommandText = "INSERT OR IGNORE INTO epistemic_ledger (session_id, ledger_json) VALUES ($id, $json)";
        ledger.Parameters.AddWithValue("$id", session.SessionId);
        ledger.Parameters.AddWithValue("$json", JsonSerializer.Serialize(session.EpistemicLedger));
        await ledger.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
    }

    private const string SelectSessionSql =
        "SELECT session_id, package_id, package_version, manifest_hash, state, current_phase_id, revision, " +
        "released_materials, vote_summary, resume_state, vote_round_sequence, backfillable_materials, " +
        "elapsed_active_seconds, active_since_utc FROM sessions";

    private static bool IsMissingPublicMessageColumn(SqliteException ex) =>
        ex.SqliteErrorCode == 1
        && (ex.Message.Contains("no such column: blocks_json", StringComparison.OrdinalIgnoreCase)
            || ex.Message.Contains("no such column: host_model_label", StringComparison.OrdinalIgnoreCase));

    private async Task EnsurePublicMessageColumnsUnderWriteLockAsync(CancellationToken cancellationToken)
    {
        await _writeLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
            await EnsurePublicMessageColumnsAsync(connection, transaction: null, cancellationToken).ConfigureAwait(false);
        }
        finally
        {
            _writeLock.Release();
        }
    }

    private static async Task EnsurePublicMessageColumnsAsync(
        SqliteConnection connection, SqliteTransaction? transaction, CancellationToken cancellationToken)
    {
        await EnsureColumnAsync(connection, transaction, "public_messages", "blocks_json",
            "ALTER TABLE public_messages ADD COLUMN blocks_json TEXT NULL;", cancellationToken).ConfigureAwait(false);
        await EnsureColumnAsync(connection, transaction, "public_messages", "host_model_label",
            "ALTER TABLE public_messages ADD COLUMN host_model_label TEXT NULL;", cancellationToken).ConfigureAwait(false);
    }

    private static Task EnsureColumnAsync(
        SqliteConnection connection,
        string tableName,
        string columnName,
        string alterSql,
        CancellationToken cancellationToken) =>
        EnsureColumnAsync(connection, transaction: null, tableName, columnName, alterSql, cancellationToken);

    private static async Task EnsureColumnAsync(
        SqliteConnection connection,
        SqliteTransaction? transaction,
        string tableName,
        string columnName,
        string alterSql,
        CancellationToken cancellationToken)
    {
        await using var info = connection.CreateCommand();
        info.Transaction = transaction;
        info.CommandText = $"PRAGMA table_info({tableName});";
        var hasColumn = false;
        await using (var reader = await info.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false))
        {
            while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
            {
                if (string.Equals(reader.GetString(1), columnName, StringComparison.OrdinalIgnoreCase))
                {
                    hasColumn = true;
                    break;
                }
            }
        }

        if (!hasColumn)
        {
            await using var alter = connection.CreateCommand();
            alter.Transaction = transaction;
            alter.CommandText = alterSql;
            await alter.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
        }
    }

    private static Session ReadSession(SqliteDataReader reader)
    {
        var released = JsonSerializer.Deserialize<string[]>(reader.GetString(7)) ?? [];
        VoteSummary? votes = null;
        string? votePhaseId = null;
        IReadOnlyList<PhaseVoteRecord> history = [];

        if (!reader.IsDBNull(8))
        {
            var raw = reader.GetString(8);
            if (raw.TrimStart().StartsWith('{'))
            {
                var payload = JsonSerializer.Deserialize<VotePayloadDto>(raw);
                var records = payload?.Records?
                    .Select(r => new PhaseVoteRecord
                    {
                        PhaseId = r.PhaseId ?? string.Empty,
                        Summary = new VoteSummary
                        {
                            Counts = (r.Counts ?? [])
                                .Select(c => new VoteCount { Option = c.Option, Count = c.Count })
                                .ToArray(),
                        },
                    })
                    .ToArray() ?? [];

                history = records;
                if (records.Length > 0)
                {
                    votes = records[^1].Summary;
                    votePhaseId = records[^1].PhaseId;
                }
            }
            else
            {
                // 旧格式：单个汇总，没有环节归属。
                var dtos = JsonSerializer.Deserialize<VoteCountDto[]>(raw) ?? [];
                votes = new VoteSummary
                {
                    Counts = dtos.Select(d => new VoteCount { Option = d.Option, Count = d.Count }).ToArray(),
                };
            }
        }

        var backfillable = reader.FieldCount > 11 && !reader.IsDBNull(11)
            ? JsonSerializer.Deserialize<string[]>(reader.GetString(11)) ?? []
            : [];
        var elapsedActiveSeconds = reader.FieldCount > 12 && !reader.IsDBNull(12)
            ? Math.Max(0, reader.GetInt64(12))
            : 0L;
        DateTimeOffset? activeSinceUtc = reader.FieldCount > 13 && !reader.IsDBNull(13)
            && DateTimeOffset.TryParse(
                reader.GetString(13),
                System.Globalization.CultureInfo.InvariantCulture,
                System.Globalization.DateTimeStyles.RoundtripKind,
                out var parsedActiveSince)
            ? parsedActiveSince
            : null;

        return new Session
        {
            SessionId = reader.GetString(0),
            PackageId = reader.GetString(1),
            PackageVersion = reader.GetString(2),
            ManifestHash = reader.GetString(3),
            State = (SessionState)reader.GetInt32(4),
            CurrentPhaseId = reader.IsDBNull(5) ? null : reader.GetString(5),
            Revision = reader.GetInt32(6),
            ElapsedActiveSeconds = elapsedActiveSeconds,
            ActiveSinceUtc = activeSinceUtc,
            ReleasedMaterialIds = released,
            BackfillableMaterialIds = backfillable,
            VoteSummary = votes,
            VoteSummaryPhaseId = votePhaseId,
            VoteHistory = history,
            ResumeState = reader.IsDBNull(9) ? null : (SessionState)reader.GetInt32(9),
            VoteRoundSequence = reader.FieldCount > 10 && !reader.IsDBNull(10) ? reader.GetInt32(10) : 0,
        };
    }

    /// <summary>
    /// 列出所有存档的绑定信息（不含任何剧情内容）。
    /// 「继续这一局」用它发现「存档还在、但绑定的剧本包已经不在」的情况：
    /// 那种局面必须明说不能恢复，而不是静静忽略或者拿新包顶上去。
    /// </summary>
    public async Task<IReadOnlyList<StoredSessionRef>> ListSessionsAsync(CancellationToken cancellationToken)
    {
        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
        await using var command = connection.CreateCommand();
        command.CommandText =
            "SELECT session_id, package_id, package_version, manifest_hash, state, current_phase_id, revision " +
            "FROM sessions ORDER BY updated_at DESC";
        await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        var list = new List<StoredSessionRef>();
        while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
        {
            list.Add(new StoredSessionRef(
                reader.GetString(0),
                reader.GetString(1),
                reader.GetString(2),
                reader.GetString(3),
                (SessionState)reader.GetInt32(4),
                reader.IsDBNull(5) ? null : reader.GetString(5),
                reader.GetInt32(6)));
        }

        return list;
    }

    /// <summary>
    /// 按包 ID 读取最近一次开局/活动的时间戳（Unix 毫秒）。
    /// 数据库尚不存在或未建表时返回空字典，不阻塞或新建文件。
    /// </summary>
    public IReadOnlyDictionary<string, long> TryReadLastPlayedByPackage()
    {
        if (!File.Exists(_databasePath))
        {
            return new Dictionary<string, long>(StringComparer.Ordinal);
        }

        try
        {
            using var connection = new SqliteConnection(_readOnlyConnectionString);
            connection.Open();
            using (var pragma = connection.CreateCommand())
            {
                pragma.CommandText = "PRAGMA busy_timeout=5000;";
                pragma.ExecuteNonQuery();
            }
            using var command = connection.CreateCommand();
            command.CommandText =
                "SELECT package_id, MAX(updated_at) FROM sessions GROUP BY package_id";
            using var reader = command.ExecuteReader();
            var result = new Dictionary<string, long>(StringComparer.Ordinal);
            while (reader.Read())
            {
                if (!reader.IsDBNull(0) && !reader.IsDBNull(1))
                {
                    result[reader.GetString(0)] = reader.GetInt64(1);
                }
            }
            return result;
        }
        catch (SqliteException)
        {
            return new Dictionary<string, long>(StringComparer.Ordinal);
        }
    }

    internal async Task<SqliteConnection> OpenAsync(CancellationToken cancellationToken)
    {
        var connection = new SqliteConnection(_readWriteConnectionString);
        try
        {
            await connection.OpenAsync(cancellationToken).ConfigureAwait(false);
            await using var pragma = connection.CreateCommand();
            pragma.CommandText = "PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA synchronous=NORMAL;";
            await pragma.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
            return connection;
        }
        catch
        {
            await connection.DisposeAsync().ConfigureAwait(false);
            throw;
        }
    }

    private static SqliteTransaction BeginImmediateTransaction(SqliteConnection connection) =>
        connection.BeginTransaction(deferred: false);

    private static EpistemicLedger NormalizeLedger(EpistemicLedger? raw)
    {
        if (raw is null)
        {
            return EpistemicLedger.Empty;
        }

        var inspected = NormalizeInspectedCards(raw.CardInspectedByRole);
        return raw with
        {
            PubliclyOpenedCardIds = raw.PubliclyOpenedCardIds ?? ImmutableHashSet.Create<string>(StringComparer.Ordinal),
            PublicCardVersionsById = raw.PublicCardVersionsById ?? ImmutableDictionary.Create<string, long>(StringComparer.Ordinal),
            RoleBookProgressByRole = raw.RoleBookProgressByRole ?? ImmutableDictionary.Create<string, int>(StringComparer.Ordinal),
            CardInspectedByRole = inspected,
            CardFirstInspectedAtByRole = raw.CardFirstInspectedAtByRole ?? EpistemicLedger.Empty.CardFirstInspectedAtByRole,
            DeclaredFacts = MergeDeclaredFacts(ImmutableArray<string>.Empty, raw.DeclaredFacts),
        };
    }

    private static ImmutableDictionary<string, ImmutableHashSet<string>> NormalizeInspectedCards(
        ImmutableDictionary<string, ImmutableHashSet<string>>? source)
    {
        if (source is null || source.Count == 0)
        {
            return ImmutableDictionary.Create<string, ImmutableHashSet<string>>(StringComparer.Ordinal);
        }

        var builder = ImmutableDictionary.CreateBuilder<string, ImmutableHashSet<string>>(StringComparer.Ordinal);
        foreach (var (roleId, cards) in source)
        {
            if (string.IsNullOrWhiteSpace(roleId) || cards is null || cards.Count == 0)
            {
                continue;
            }

            var normalizedCards = ImmutableHashSet.CreateBuilder<string>(StringComparer.Ordinal);
            foreach (var cardId in cards)
            {
                if (!string.IsNullOrWhiteSpace(cardId))
                {
                    normalizedCards.Add(cardId);
                }
            }

            if (normalizedCards.Count > 0)
            {
                builder[roleId] = normalizedCards.ToImmutable();
            }
        }

        return builder.ToImmutable();
    }

    private static ImmutableDictionary<string, ImmutableDictionary<string, DateTimeOffset>> MergeInspectionTimes(
        EpistemicLedger current, EpistemicLedger incoming)
    {
        var merged = current.CardFirstInspectedAtByRole;
        foreach (var (roleId, times) in incoming.CardFirstInspectedAtByRole)
        {
            if (times is null || !incoming.CardInspectedByRole.TryGetValue(roleId, out var inspected)) continue;
            var roleTimes = merged.GetValueOrDefault(roleId) ?? ImmutableDictionary<string, DateTimeOffset>.Empty;
            foreach (var (card, timestamp) in times)
            {
                if (inspected.Contains(card) && (!roleTimes.TryGetValue(card, out var previous) || timestamp < previous))
                    roleTimes = roleTimes.SetItem(card, timestamp);
            }
            merged = merged.SetItem(roleId, roleTimes);
        }
        return merged;
    }

    private static ImmutableDictionary<string, ImmutableHashSet<string>> MergeInspectedCards(
        ImmutableDictionary<string, ImmutableHashSet<string>> existing,
        ImmutableDictionary<string, ImmutableHashSet<string>> incoming)
    {
        if (existing.Count == 0)
        {
            return incoming;
        }

        if (incoming.Count == 0)
        {
            return existing;
        }

        var builder = existing.ToBuilder();
        foreach (var (roleId, cards) in incoming)
        {
            if (cards.Count == 0)
            {
                continue;
            }

            builder[roleId] = builder.TryGetValue(roleId, out var current)
                ? current.Union(cards)
                : cards;
        }

        return builder.ToImmutable();
    }

    private static ImmutableDictionary<string, int> MergeRoleBookProgress(
        ImmutableDictionary<string, int> existing,
        ImmutableDictionary<string, int> incoming)
    {
        if (existing.Count == 0)
        {
            return incoming;
        }

        if (incoming.Count == 0)
        {
            return existing;
        }

        var builder = existing.ToBuilder();
        foreach (var (roleId, pages) in incoming)
        {
            if (builder.TryGetValue(roleId, out var current))
            {
                if (pages > current)
                {
                    builder[roleId] = pages;
                }
            }
            else
            {
                builder[roleId] = pages;
            }
        }

        return builder.ToImmutable();
    }

    private static ImmutableArray<string> MergeDeclaredFacts(
        ImmutableArray<string> existing,
        ImmutableArray<string> incoming)
    {
        var capacity = (existing.IsDefault ? 0 : existing.Length) + (incoming.IsDefault ? 0 : incoming.Length);
        if (capacity == 0)
        {
            return ImmutableArray<string>.Empty;
        }

        var seen = new HashSet<string>(StringComparer.Ordinal);
        var builder = ImmutableArray.CreateBuilder<string>(capacity);
        if (!existing.IsDefaultOrEmpty)
        {
            foreach (var fact in existing)
            {
                if (!string.IsNullOrWhiteSpace(fact) && seen.Add(fact))
                {
                    builder.Add(fact);
                }
            }
        }

        if (!incoming.IsDefaultOrEmpty)
        {
            foreach (var fact in incoming)
            {
                if (!string.IsNullOrWhiteSpace(fact) && seen.Add(fact))
                {
                    builder.Add(fact);
                }
            }
        }

        return builder.ToImmutable();
    }

    public async Task<IReadOnlyList<PrivateAssetDispatchRecord>> ReadPrivateAssetDispatchesAsync(
        string sessionId,
        CancellationToken cancellationToken)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(sessionId);
        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
        await using var command = connection.CreateCommand();
        command.CommandText =
            "SELECT phase_id, asset_kind, asset_id, role_id, delivery_seq, dispatched_at, played_at " +
            "FROM private_asset_dispatches WHERE session_id = $session " +
            "ORDER BY dispatched_at, phase_id, asset_kind, asset_id, role_id";
        command.Parameters.AddWithValue("$session", sessionId);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        var list = new List<PrivateAssetDispatchRecord>();
        while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
        {
            list.Add(new PrivateAssetDispatchRecord(
                sessionId,
                reader.GetString(0),
                reader.GetString(1),
                reader.GetString(2),
                reader.GetString(3),
                reader.GetInt64(4),
                ParseTimestamp(reader.GetString(5)),
                reader.IsDBNull(6) ? null : ParseTimestamp(reader.GetString(6))));
        }

        return list;
    }

    public async Task<bool> TryRecordPrivateAssetDispatchAsync(
        PrivateAssetDispatchRecord record,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(record);
        if (string.IsNullOrWhiteSpace(record.SessionId)
            || string.IsNullOrWhiteSpace(record.PhaseId)
            || string.IsNullOrWhiteSpace(record.AssetKind)
            || string.IsNullOrWhiteSpace(record.AssetId)
            || string.IsNullOrWhiteSpace(record.RoleId))
        {
            throw new DomainRuleException(DomainErrorCode.INVALID_INPUT, "私发记录缺少对局、环节、资源或角色标识。");
        }

        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await _writeLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
            await using var command = connection.CreateCommand();
            command.CommandText =
                "INSERT OR IGNORE INTO private_asset_dispatches " +
                "(session_id, phase_id, asset_kind, asset_id, role_id, delivery_seq, dispatched_at, played_at) " +
                "VALUES ($session, $phase, $kind, $asset, $role, $seq, $dispatchedAt, $playedAt)";
            command.Parameters.AddWithValue("$session", record.SessionId);
            command.Parameters.AddWithValue("$phase", record.PhaseId);
            command.Parameters.AddWithValue("$kind", record.AssetKind);
            command.Parameters.AddWithValue("$asset", record.AssetId);
            command.Parameters.AddWithValue("$role", record.RoleId);
            command.Parameters.AddWithValue("$seq", record.DeliverySequence);
            command.Parameters.AddWithValue("$dispatchedAt", record.DispatchedAt.ToUniversalTime().ToString("O", System.Globalization.CultureInfo.InvariantCulture));
            command.Parameters.AddWithValue("$playedAt", record.PlayedAt is { } played
                ? played.ToUniversalTime().ToString("O", System.Globalization.CultureInfo.InvariantCulture)
                : DBNull.Value);
            return await command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false) > 0;
        }
        finally
        {
            _writeLock.Release();
        }
    }

    public async Task MarkPrivateAudioPlayedAsync(
        string sessionId,
        string phaseId,
        string cueId,
        string roleId,
        DateTimeOffset playedAt,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(sessionId)
            || string.IsNullOrWhiteSpace(cueId)
            || string.IsNullOrWhiteSpace(roleId))
        {
            return;
        }

        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await _writeLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
            await using var command = connection.CreateCommand();
            var playedAtText = playedAt.ToUniversalTime().ToString("O", System.Globalization.CultureInfo.InvariantCulture);
            if (!string.IsNullOrWhiteSpace(phaseId))
            {
                command.CommandText =
                    "INSERT INTO private_asset_dispatches " +
                    "(session_id, phase_id, asset_kind, asset_id, role_id, delivery_seq, dispatched_at, played_at) " +
                    "VALUES ($session, $phase, 'audio', $asset, $role, 0, $playedAt, $playedAt) " +
                    "ON CONFLICT (session_id, phase_id, asset_kind, asset_id, role_id) DO UPDATE SET " +
                    "played_at = COALESCE(private_asset_dispatches.played_at, excluded.played_at)";
                command.Parameters.AddWithValue("$session", sessionId);
                command.Parameters.AddWithValue("$phase", phaseId);
                command.Parameters.AddWithValue("$asset", cueId);
                command.Parameters.AddWithValue("$role", roleId);
                command.Parameters.AddWithValue("$playedAt", playedAtText);
                await command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
            }
            else
            {
                command.CommandText =
                    "UPDATE private_asset_dispatches SET played_at = COALESCE(played_at, $playedAt) " +
                    "WHERE session_id = $session AND asset_kind = 'audio' AND asset_id = $asset AND role_id = $role";
                command.Parameters.AddWithValue("$session", sessionId);
                command.Parameters.AddWithValue("$asset", cueId);
                command.Parameters.AddWithValue("$role", roleId);
                command.Parameters.AddWithValue("$playedAt", playedAtText);
                await command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
            }
        }
        finally
        {
            _writeLock.Release();
        }
    }

    public Task SaveReadingProgressAsync(
        string sessionId,
        string roleId,
        long characterOffset,
        ReadingSettings settings,
        CancellationToken cancellationToken) =>
        SaveReadingProgressAsync(
            sessionId,
            roleId,
            characterOffset,
            settings,
            static () => true,
            static (isCurrent, commit) =>
            {
                if (!isCurrent()) return false;
                commit();
                return true;
            },
            cancellationToken);

    public async Task<bool> SaveReadingProgressAsync(
        string sessionId,
        string roleId,
        long characterOffset,
        ReadingSettings settings,
        Func<bool> isCurrent,
        ConditionalReadingProgressCommit commitIfCurrent,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(sessionId) || string.IsNullOrWhiteSpace(roleId))
        {
            return false;
        }

        ArgumentNullException.ThrowIfNull(settings);
        ArgumentNullException.ThrowIfNull(isCurrent);
        ArgumentNullException.ThrowIfNull(commitIfCurrent);
        var clamped = ReadingSettings.Clamp(settings);
        var safeOffset = Math.Max(0, characterOffset);

        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await _writeLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
            await using var transaction = BeginImmediateTransaction(connection);
            if (!isCurrent())
            {
                return false;
            }

            await using (var command = connection.CreateCommand())
            {
                command.Transaction = transaction;
                command.CommandText =
                    "INSERT INTO role_reading_progress " +
                    "(session_id, role_id, character_offset, font_size, line_spacing, focus_mode, prefer_text, source_page_number, columns, updated_at) " +
                    "VALUES ($session, $role, $offset, $fontSize, $lineSpacing, $focusMode, $preferText, $sourcePage, $columns, $updatedAt) " +
                    "ON CONFLICT (session_id, role_id) DO UPDATE SET " +
                    "character_offset = excluded.character_offset, " +
                    "font_size = excluded.font_size, " +
                    "line_spacing = excluded.line_spacing, " +
                    "focus_mode = excluded.focus_mode, " +
                    "prefer_text = excluded.prefer_text, " +
                    "source_page_number = excluded.source_page_number, " +
                    "columns = excluded.columns, " +
                    "updated_at = excluded.updated_at";
                command.Parameters.AddWithValue("$session", sessionId);
                command.Parameters.AddWithValue("$role", roleId);
                command.Parameters.AddWithValue("$offset", safeOffset);
                command.Parameters.AddWithValue("$fontSize", clamped.FontSize);
                command.Parameters.AddWithValue("$lineSpacing", clamped.LineSpacing);
                command.Parameters.AddWithValue("$focusMode", clamped.FocusMode ? 1 : 0);
                command.Parameters.AddWithValue("$preferText", clamped.PreferText ? 1 : 0);
                command.Parameters.AddWithValue("$sourcePage", clamped.SourcePageNumber);
                command.Parameters.AddWithValue("$columns", clamped.Columns);
                command.Parameters.AddWithValue("$updatedAt", DateTimeOffset.UtcNow.ToString("O", System.Globalization.CultureInfo.InvariantCulture));
                await command.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
            }

            return commitIfCurrent(isCurrent, () =>
            {
                cancellationToken.ThrowIfCancellationRequested();
                FaultInjector?.Invoke(TransactionFaultPoint.BeforeCommit);
                transaction.Commit();
            });
        }
        finally
        {
            _writeLock.Release();
        }
    }

    public async Task<RoleReadingProgressRecord?> LoadReadingProgressAsync(
        string sessionId,
        string roleId,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(sessionId) || string.IsNullOrWhiteSpace(roleId))
        {
            return null;
        }

        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
        await using var command = connection.CreateCommand();
        command.CommandText =
            "SELECT session_id, role_id, character_offset, font_size, line_spacing, focus_mode, prefer_text, source_page_number, columns, updated_at " +
            "FROM role_reading_progress WHERE session_id = $session AND role_id = $role";
        command.Parameters.AddWithValue("$session", sessionId);
        command.Parameters.AddWithValue("$role", roleId);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        if (!await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
        {
            return null;
        }

        return ReadRoleReadingProgress(reader);
    }

    public async Task<IReadOnlyDictionary<string, RoleReadingProgressRecord>> LoadSessionReadingProgressAsync(
        string sessionId,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(sessionId))
        {
            return new Dictionary<string, RoleReadingProgressRecord>(StringComparer.Ordinal);
        }

        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
        await using var command = connection.CreateCommand();
        command.CommandText =
            "SELECT session_id, role_id, character_offset, font_size, line_spacing, focus_mode, prefer_text, source_page_number, columns, updated_at " +
            "FROM role_reading_progress WHERE session_id = $session";
        command.Parameters.AddWithValue("$session", sessionId);
        var result = new Dictionary<string, RoleReadingProgressRecord>(StringComparer.Ordinal);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
        {
            var record = ReadRoleReadingProgress(reader);
            result[record.RoleId] = record;
        }

        return result;
    }

    private static RoleReadingProgressRecord ReadRoleReadingProgress(SqliteDataReader reader)
    {
        var sessionId = reader.GetString(0);
        var roleId = reader.GetString(1);
        var offset = Math.Max(0, reader.GetInt64(2));
        var settings = ReadingSettings.Clamp(new ReadingSettings
        {
            FontSize = reader.GetInt32(3),
            LineSpacing = reader.GetString(4),
            FocusMode = reader.GetInt32(5) != 0,
            PreferText = reader.GetInt32(6) != 0,
            SourcePageNumber = reader.GetInt32(7),
            Columns = reader.GetInt32(8),
        });
        var updatedAt = DateTimeOffset.TryParse(
            reader.GetString(9),
            System.Globalization.CultureInfo.InvariantCulture,
            System.Globalization.DateTimeStyles.RoundtripKind,
            out var parsed)
            ? parsed
            : DateTimeOffset.MinValue;
        return new RoleReadingProgressRecord(sessionId, roleId, offset, settings, updatedAt);
    }

    public async Task<IReadOnlyList<SharedBoardEventRecord>> ReadSharedBoardEventsAsync(
        string sessionId,
        int generation,
        long afterSeq,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(sessionId))
        {
            return [];
        }

        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
        await using var command = connection.CreateCommand();
        command.CommandText =
            "SELECT seq, session_id, generation, event_id, client_op_id, kind, author_role_id, payload_json, created_at " +
            "FROM shared_board_events " +
            "WHERE session_id = $session AND generation = $generation AND seq > $afterSeq " +
            "ORDER BY seq ASC";
        command.Parameters.AddWithValue("$session", sessionId);
        command.Parameters.AddWithValue("$generation", generation);
        command.Parameters.AddWithValue("$afterSeq", Math.Max(0, afterSeq));

        var list = new List<SharedBoardEventRecord>();
        await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
        {
            list.Add(ReadSharedBoardEvent(reader));
        }
        return list;
    }

    public async Task<SharedBoardAppendResult> AppendSharedBoardEventAsync(
        SharedBoardEventWrite write,
        CancellationToken cancellationToken)
    {
        ArgumentNullException.ThrowIfNull(write);
        await InitializeAsync(cancellationToken).ConfigureAwait(false);
        await _writeLock.WaitAsync(cancellationToken).ConfigureAwait(false);
        try
        {
            await using var connection = await OpenAsync(cancellationToken).ConfigureAwait(false);
            await using var transaction = BeginImmediateTransaction(connection);

            await using (var existingCmd = connection.CreateCommand())
            {
                existingCmd.Transaction = transaction;
                existingCmd.CommandText =
                    "SELECT seq, session_id, generation, event_id, client_op_id, kind, author_role_id, payload_json, created_at " +
                    "FROM shared_board_events " +
                    "WHERE session_id = $session AND generation = $generation AND client_op_id = $clientOpId " +
                    "LIMIT 1";
                existingCmd.Parameters.AddWithValue("$session", write.SessionId);
                existingCmd.Parameters.AddWithValue("$generation", write.Generation);
                existingCmd.Parameters.AddWithValue("$clientOpId", write.ClientOpId);
                await using var reader = await existingCmd.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
                if (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
                {
                    var existing = ReadSharedBoardEvent(reader);
                    await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
                    return new SharedBoardAppendResult(existing, Deduplicated: true);
                }
            }

            long nextSeq;
            await using (var maxCmd = connection.CreateCommand())
            {
                maxCmd.Transaction = transaction;
                maxCmd.CommandText =
                    "SELECT COALESCE(MAX(seq), 0) + 1 FROM shared_board_events " +
                    "WHERE session_id = $session AND generation = $generation";
                maxCmd.Parameters.AddWithValue("$session", write.SessionId);
                maxCmd.Parameters.AddWithValue("$generation", write.Generation);
                nextSeq = Convert.ToInt64(await maxCmd.ExecuteScalarAsync(cancellationToken).ConfigureAwait(false),
                    System.Globalization.CultureInfo.InvariantCulture);
            }

            var createdAtStr = write.CreatedAt.ToString("O", System.Globalization.CultureInfo.InvariantCulture);
            await using (var insertCmd = connection.CreateCommand())
            {
                insertCmd.Transaction = transaction;
                insertCmd.CommandText =
                    "INSERT INTO shared_board_events " +
                    "(session_id, generation, seq, event_id, client_op_id, kind, author_role_id, payload_json, created_at) " +
                    "VALUES ($session, $generation, $seq, $eventId, $clientOpId, $kind, $authorRoleId, $payloadJson, $createdAt)";
                insertCmd.Parameters.AddWithValue("$session", write.SessionId);
                insertCmd.Parameters.AddWithValue("$generation", write.Generation);
                insertCmd.Parameters.AddWithValue("$seq", nextSeq);
                insertCmd.Parameters.AddWithValue("$eventId", write.EventId);
                insertCmd.Parameters.AddWithValue("$clientOpId", write.ClientOpId);
                insertCmd.Parameters.AddWithValue("$kind", write.Kind);
                insertCmd.Parameters.AddWithValue("$authorRoleId", write.AuthorRoleId);
                insertCmd.Parameters.AddWithValue("$payloadJson", write.PayloadJson);
                insertCmd.Parameters.AddWithValue("$createdAt", createdAtStr);
                await insertCmd.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
            }

            await using (var genCmd = connection.CreateCommand())
            {
                genCmd.Transaction = transaction;
                genCmd.CommandText =
                    "INSERT INTO shared_board_generations (session_id, generation) " +
                    "VALUES ($session, $generation) " +
                    "ON CONFLICT(session_id) DO UPDATE SET generation = MAX(generation, excluded.generation);";
                genCmd.Parameters.AddWithValue("$session", write.SessionId);
                genCmd.Parameters.AddWithValue("$generation", write.Generation);
                await genCmd.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
            }

            await transaction.CommitAsync(cancellationToken).ConfigureAwait(false);
            return new SharedBoardAppendResult(new SharedBoardEventRecord
            {
                Seq = nextSeq,
                SessionId = write.SessionId,
                Generation = write.Generation,
                EventId = write.EventId,
                ClientOpId = write.ClientOpId,
                Kind = write.Kind,
                AuthorRoleId = write.AuthorRoleId,
                PayloadJson = write.PayloadJson,
                CreatedAt = write.CreatedAt,
            }, Deduplicated: false);
        }
        finally
        {
            _writeLock.Release();
        }
    }

    public int LoadContentGeneration(string sessionId)
    {
        if (string.IsNullOrWhiteSpace(sessionId) || !File.Exists(_databasePath))
        {
            return 0;
        }

        using var connection = new SqliteConnection(_readWriteConnectionString);
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText =
            "CREATE TABLE IF NOT EXISTS shared_board_generations (" +
            "session_id TEXT PRIMARY KEY, generation INTEGER NOT NULL); " +
            "SELECT generation FROM shared_board_generations WHERE session_id = $session LIMIT 1;";
        command.Parameters.AddWithValue("$session", sessionId);
        var result = command.ExecuteScalar();
        return result is null || result == DBNull.Value
            ? 0
            : Convert.ToInt32(result, System.Globalization.CultureInfo.InvariantCulture);
    }

    public void SaveContentGeneration(string sessionId, int generation)
    {
        if (string.IsNullOrWhiteSpace(sessionId))
        {
            return;
        }

        var directory = Path.GetDirectoryName(_databasePath);
        if (!string.IsNullOrEmpty(directory))
        {
            Directory.CreateDirectory(directory);
        }

        using var connection = new SqliteConnection(_readWriteConnectionString);
        connection.Open();
        using var command = connection.CreateCommand();
        command.CommandText =
            "CREATE TABLE IF NOT EXISTS shared_board_generations (" +
            "session_id TEXT PRIMARY KEY, generation INTEGER NOT NULL); " +
            "INSERT INTO shared_board_generations (session_id, generation) " +
            "VALUES ($session, $generation) " +
            "ON CONFLICT(session_id) DO UPDATE SET generation = excluded.generation;";
        command.Parameters.AddWithValue("$session", sessionId);
        command.Parameters.AddWithValue("$generation", generation);
        command.ExecuteNonQuery();
    }

    private static SharedBoardEventRecord ReadSharedBoardEvent(SqliteDataReader reader)
    {
        var createdAt = DateTimeOffset.TryParse(
            reader.GetString(8),
            System.Globalization.CultureInfo.InvariantCulture,
            System.Globalization.DateTimeStyles.RoundtripKind,
            out var parsed)
            ? parsed
            : DateTimeOffset.MinValue;
        return new SharedBoardEventRecord
        {
            Seq = reader.GetInt64(0),
            SessionId = reader.GetString(1),
            Generation = reader.GetInt32(2),
            EventId = reader.GetString(3),
            ClientOpId = reader.GetString(4),
            Kind = reader.GetString(5),
            AuthorRoleId = reader.GetString(6),
            PayloadJson = reader.GetString(7),
            CreatedAt = createdAt,
        };
    }

    private static string LoadSchema() => SqliteSchemaSql.Text;

    private sealed record VoteCountDto(string Option, int Count);

    private sealed record PhaseVoteDto(string? PhaseId, VoteCountDto[]? Counts);

    private sealed record VotePayloadDto(PhaseVoteDto[]? Records);
}

/// <summary>可注入的事务故障点，覆盖 SC-004 要求的事件写入与提交两个位置。</summary>
public enum TransactionFaultPoint
{
    BeforeEventWrite = 0,
    AfterEventWrite = 1,
    BeforeCommit = 2,
    BeforePrivateMessageCommit = 3,
}
