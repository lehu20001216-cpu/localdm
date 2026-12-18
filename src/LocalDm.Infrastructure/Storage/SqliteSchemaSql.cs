namespace LocalDm.Infrastructure.Storage;

/// <summary>
/// 本地存档 schema。单文件 SQLite、单写入者；receipts 对 (session_id, operation_id) 唯一。
/// 对应 specs/001-local-dm-mvp/data-model.md「本地存储关系」。
/// </summary>
internal static class SqliteSchemaSql
{
    public const string Text = """
        CREATE TABLE IF NOT EXISTS schema_version (
            version INTEGER NOT NULL PRIMARY KEY
        );

        CREATE TABLE IF NOT EXISTS packages (
            package_id     TEXT NOT NULL,
            version        TEXT NOT NULL,
            manifest_hash  TEXT NOT NULL,
            title          TEXT NOT NULL,
            player_count   INTEGER NOT NULL,
            validation     INTEGER NOT NULL,
            registered_at  INTEGER NOT NULL,
            PRIMARY KEY (package_id, version)
        );

        CREATE TABLE IF NOT EXISTS sessions (
            session_id         TEXT NOT NULL PRIMARY KEY,
            package_id         TEXT NOT NULL,
            package_version    TEXT NOT NULL,
            manifest_hash      TEXT NOT NULL,
            state              INTEGER NOT NULL,
            current_phase_id   TEXT,
            revision           INTEGER NOT NULL,
            released_materials TEXT NOT NULL DEFAULT '[]',
            backfillable_materials TEXT NOT NULL DEFAULT '[]',
            fired_storylets    TEXT NOT NULL DEFAULT '[]',
            vote_summary        TEXT,
            resume_state        INTEGER,
            vote_round_sequence INTEGER NOT NULL DEFAULT 0,
            elapsed_active_seconds INTEGER NOT NULL DEFAULT 0,
            active_since_utc    TEXT,
            updated_at          INTEGER NOT NULL
        );

        -- 独立平板投票逐票落盘；复用当前存档 ID 和稳定的轮次 ID，重开/回退后不会串轮。
        CREATE TABLE IF NOT EXISTS tablet_vote_ballots (
            session_id    TEXT NOT NULL,
            vote_round_id TEXT NOT NULL,
            phase_id      TEXT NOT NULL,
            voter_role_id TEXT NOT NULL,
            target_role_id TEXT NOT NULL,
            operation_id  TEXT NOT NULL,
            recorded_at   INTEGER NOT NULL,
            PRIMARY KEY (session_id, vote_round_id, voter_role_id),
            UNIQUE (session_id, vote_round_id, operation_id),
            FOREIGN KEY (session_id) REFERENCES sessions (session_id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS ix_tablet_vote_ballots_round
            ON tablet_vote_ballots (session_id, vote_round_id);

        CREATE TABLE IF NOT EXISTS epistemic_ledger (
            session_id  TEXT NOT NULL PRIMARY KEY,
            ledger_json TEXT NOT NULL
        );

        INSERT OR IGNORE INTO epistemic_ledger (session_id, ledger_json)
        SELECT session_id, '{}' FROM sessions;

        CREATE TRIGGER IF NOT EXISTS sessions_revision_non_negative
        BEFORE UPDATE ON sessions
        WHEN NEW.revision < 0
        BEGIN
            SELECT RAISE(ABORT, 'REVISION_INVALID');
        END;

        CREATE TABLE IF NOT EXISTS operation_receipts (
            session_id          TEXT NOT NULL,
            operation_id        TEXT NOT NULL,
            payload_fingerprint TEXT NOT NULL,
            revision            INTEGER NOT NULL,
            command_type        INTEGER NOT NULL,
            committed_at        INTEGER NOT NULL,
            PRIMARY KEY (session_id, operation_id),
            FOREIGN KEY (session_id) REFERENCES sessions (session_id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS events (
            event_id     TEXT NOT NULL PRIMARY KEY,
            session_id   TEXT NOT NULL,
            operation_id TEXT NOT NULL,
            revision     INTEGER NOT NULL,
            type         INTEGER NOT NULL,
            safe_payload TEXT NOT NULL,
            committed_at INTEGER NOT NULL,
            UNIQUE (session_id, revision),
            FOREIGN KEY (session_id) REFERENCES sessions (session_id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS ix_events_session ON events (session_id, revision);

        CREATE TABLE IF NOT EXISTS package_files (
            package_id  TEXT NOT NULL,
            version     TEXT NOT NULL,
            file_key    TEXT NOT NULL,
            sha256      TEXT NOT NULL,
            byte_length INTEGER NOT NULL,
            PRIMARY KEY (package_id, version, file_key)
        );

        CREATE TABLE IF NOT EXISTS dm_conversations (
            session_id    TEXT NOT NULL PRIMARY KEY,
            snapshot_json TEXT NOT NULL,
            updated_at    TEXT NOT NULL
        );

        -- 公开消息记录：给平板看的桌上公开对话。
        -- 和 dm_conversations 分开存：这里没有备忘、没有角色本、没有真相，
        -- 也不会从 AI 备忘里重建。序号在本局内单调递增，平板按它去重与补发。
        -- 同一 message_id 在本局内只存一次，重试不会多出一条、不会跳号。
        CREATE TABLE IF NOT EXISTS public_messages (
            session_id  TEXT NOT NULL,
            sequence    INTEGER NOT NULL,
            message_id  TEXT NOT NULL,
            author      INTEGER NOT NULL,
            kind        INTEGER NOT NULL,
            body        TEXT NOT NULL,
            blocks_json TEXT NULL,
            created_at  TEXT NOT NULL,
            host_model_label TEXT NULL,
            PRIMARY KEY (session_id, sequence),
            UNIQUE (session_id, message_id)
        );

        CREATE TABLE IF NOT EXISTS private_messages (
            session_id  TEXT NOT NULL,
            role_id     TEXT NOT NULL,
            sequence    INTEGER NOT NULL,
            role        TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
            content     TEXT NOT NULL,
            blocks_json TEXT NULL,
            created_at  TEXT NOT NULL,
            PRIMARY KEY (session_id, role_id, sequence)
        );

        -- 暗表进度：一局里每个环节的每个卡点一行。
        -- 只存状态与已给到第几档提示，不存提示原文：提示文本随剧本包走，
        -- 旧存档不会把新版本的提示措辞带偏。
        CREATE TABLE IF NOT EXISTS checkpoint_progress (
            session_id       TEXT NOT NULL,
            phase_id         TEXT NOT NULL,
            checkpoint_id    TEXT NOT NULL,
            status           INTEGER NOT NULL,
            hint_level_given INTEGER NOT NULL,
            updated_at       TEXT NOT NULL,
            PRIMARY KEY (session_id, phase_id, checkpoint_id)
        );

        -- 私密提交：每局/环节/提交项/角色最多一条，重交覆盖；公开投影只能读取服务端汇总。
        CREATE TABLE IF NOT EXISTS secret_submissions (
            session_id    TEXT NOT NULL,
            phase_id      TEXT NOT NULL,
            submission_id TEXT NOT NULL,
            role_id       TEXT NOT NULL,
            values_json   TEXT NOT NULL,
            submitted_at  TEXT NOT NULL,
            revealed      INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (session_id, phase_id, submission_id, role_id),
            FOREIGN KEY (session_id) REFERENCES sessions (session_id) ON DELETE CASCADE
        );

        -- QLab 风格固定演出游标：按对局与环节持久化断点与已提交台词索引，防重启或重试时重复写聊天。
        CREATE TABLE IF NOT EXISTS phase_cue_playback (
            session_id               TEXT NOT NULL,
            phase_id                 TEXT NOT NULL,
            current_index            INTEGER NOT NULL,
            playhead_status          INTEGER NOT NULL,
            committed_speech_indices TEXT NOT NULL DEFAULT '[]',
            last_error               TEXT NULL,
            updated_at               TEXT NOT NULL,
            PRIMARY KEY (session_id, phase_id)
        );

        -- 私发音频与私发专属线索派发状态：按 (session_id, phase_id, asset_kind, asset_id, role_id) 持久化，
        -- 重启恢复存档后保留已送达与已听完状态，避免重复派发刷屏。
        CREATE TABLE IF NOT EXISTS private_asset_dispatches (
            session_id    TEXT NOT NULL,
            phase_id      TEXT NOT NULL,
            asset_kind    TEXT NOT NULL,
            asset_id      TEXT NOT NULL,
            role_id       TEXT NOT NULL,
            delivery_seq  INTEGER NOT NULL DEFAULT 0,
            dispatched_at TEXT NOT NULL,
            played_at     TEXT NULL,
            PRIMARY KEY (session_id, phase_id, asset_kind, asset_id, role_id)
        );

        -- 角色阅读进度与设置：按 (session_id, role_id) 持久化，主机重启恢复存档后保留上次阅读位置。
        CREATE TABLE IF NOT EXISTS role_reading_progress (
            session_id         TEXT NOT NULL,
            role_id            TEXT NOT NULL,
            character_offset   INTEGER NOT NULL DEFAULT 0,
            font_size          INTEGER NOT NULL DEFAULT 19,
            line_spacing       TEXT NOT NULL DEFAULT '1.95',
            focus_mode         INTEGER NOT NULL DEFAULT 0,
            prefer_text        INTEGER NOT NULL DEFAULT 0,
            source_page_number INTEGER NOT NULL DEFAULT 1,
            columns            INTEGER NOT NULL DEFAULT 2,
            updated_at         TEXT NOT NULL,
            PRIMARY KEY (session_id, role_id)
        );

        -- 共享黑板只增事件流：按 (session_id, generation) 严格隔离，seq 单调递增；
        -- (session_id, generation, client_op_id) 唯一，保障断网重连补发幂等。
        CREATE TABLE IF NOT EXISTS shared_board_events (
            session_id     TEXT NOT NULL,
            generation     INTEGER NOT NULL,
            seq            INTEGER NOT NULL,
            event_id       TEXT NOT NULL,
            client_op_id   TEXT NOT NULL,
            kind           TEXT NOT NULL,
            author_role_id TEXT NOT NULL,
            payload_json   TEXT NOT NULL,
            created_at     TEXT NOT NULL,
            PRIMARY KEY (session_id, generation, seq),
            UNIQUE (session_id, generation, client_op_id)
        );

        CREATE INDEX IF NOT EXISTS ix_shared_board_events_scope
            ON shared_board_events (session_id, generation, seq);
        """;
}
