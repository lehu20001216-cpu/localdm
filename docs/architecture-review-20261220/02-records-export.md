# LocalDm 游玩记录、存储与导出现状梳理
> 历史快照：2026-12-20 现状梳理

范围：`D:\2\dev\dm`（`src/`、`apps/pc-ui/`、`tools/LocalDm.Probe/`）与本机运行数据目录 `C:\Users\ASUS\AppData\Local\LocalDm\`（只读核查 `sessions.db` 表结构与行数、`logs/`、`playlogs/`）。仅描述现状与问题，不写剧情内容，不包含改造方案。

---

## 一、记录类型总表

当前 `sessions.db`（794,624 字节，WAL 模式）共 17 张表、1 个触发器；`logs/` 下有 31 个文件（30 个 `run-YYYYMMDD.log` 与 1 个 `crash.log`）；`playlogs/` 下有 12 个 `.md` 文件。

| 记录类型 | 谁写（代码位置） | 存在哪 | 能否导出 | 备注 |
|---|---|---|---|---|
| 公开对话（玩家发言 / 主持回复 / 系统流程事件） | `src/LocalDm.App/ViewModels/PublicMessagePublisher.cs:204` → `src/LocalDm.Infrastructure/Storage/SessionStore.cs:1416` | `sessions.db` → `public_messages`（当前 259 行） | 能（`SessionExport.BuildAsync`） | 含 `author`、`kind`、`body`、`blocks_json`、`host_model_label`、`created_at`；**无 `role_id`、无 `device_key`** |
| 私聊（玩家↔主持人） | `src/LocalDm.Infrastructure/Storage/SessionStore.cs:1098`、`src/LocalDm.App/ViewModels/HostViewModel.cs:3149` | `sessions.db` → `private_messages`（当前 4 行） | **不能** | `SessionExport.cs` 未读取此表 |
| DM 对话记忆（模型上下文与备忘） | `src/LocalDm.App/ViewModels/HostViewModel.cs:5948` → `src/LocalDm.Infrastructure/Storage/SessionStore.cs:641` | `sessions.db` → `dm_conversations`（当前 5 行） | 能（`SessionExport.BuildAsync`） | 单行 JSON 快照（`Memo`、`Turns`、`CompactionCount`、`LastUsage`）；每轮仅含 `Role`/`Content`，**无时间戳、无 `message_id`、无设备/角色标识** |
| 流程操作事件（Start/Advance/Reveal/Complete 等） | `src/LocalDm.Core/Game/CommandDispatcher.cs:75` → `src/LocalDm.Infrastructure/Storage/SessionStore.cs:225` | `sessions.db` → `events`（当前 38 行）+ `operation_receipts`（38 行） | 能（`events` 可导出；`operation_receipts` 不导出） | 同事务写 `sessions`、`operation_receipts`、`events`；载荷为 `safe_payload` JSON，不含剧情正文 |
| 对局会话投影 | `src/LocalDm.App/ViewModels/HostViewModel.cs:1647`、`1671`、`CommandDispatcher.cs:75` | `sessions.db` → `sessions`（当前 7 行） | **部分**（仅在导出标题放 `session_id`） | 不导出状态、活跃时长（`elapsed_active_seconds`）、投票轮次等字段 |
| 查卡点击 / 公开卡 / 账本阅读页码 | `src/LocalDm.App/CurrentSessionPublicFeedSource.cs:248` → `src/LocalDm.Infrastructure/Storage/SessionStore.cs:397` | `sessions.db` → `epistemic_ledger`（当前 7 行） | **不能** | 单行 JSON，含 `PubliclyOpenedCardIds`、`CardInspectedByRole`、`CardFirstInspectedAtByRole`、`RoleBookProgressByRole` 等；线索多为原始 ID 或相对路径 |
| 阅读进度与排版偏好 | `src/LocalDm.Tablet/TabletWebHost.cs:1388` → `src/LocalDm.Infrastructure/Storage/SessionStore.cs:2532` | `sessions.db` → `role_reading_progress`（当前 6 行） | **不能** | 按 `(session_id, role_id)` 覆盖写，含 `source_page_number`、`character_offset`、`updated_at` 等 |
| 共享黑板操作（加笔/删笔） | `src/LocalDm.Tablet/TabletSharedBoardService.cs:259` → `src/LocalDm.Infrastructure/Storage/SessionStore.cs:2715` | `sessions.db` → `shared_board_events`（当前 5 行） | **不能** | 只增事件流，含 `generation`、`seq`、`kind`、`author_role_id`、`payload_json`、`created_at` |
| 暗表卡点进度 | `src/LocalDm.App/ViewModels/HostViewModel.cs:6599`、`6643`、`6725` | `sessions.db` → `checkpoint_progress`（当前 1 行） | **不能** | 仅存状态与 `hint_level_given`，不存提示原文 |
| 固定演出游标 | `src/LocalDm.App/ViewModels/HostViewModel.cs:4518` | `sessions.db` → `phase_cue_playback`（当前 0 行） | **不能** | 存当前索引、`playhead_status`、`committed_speech_indices`、`last_error` |
| 私发音频/线索派发状态 | `src/LocalDm.Infrastructure/Storage/SessionStore.cs:2415` | `sessions.db` → `private_asset_dispatches`（当前 0 行） | **不能** | 仅记录 `dispatched_at`、`played_at` |
| 私密提交 / 平板投票 | `src/LocalDm.App/CurrentSessionPublicFeedSource.cs:370`、`src/LocalDm.Tablet/TabletSubmissionService.cs:122` | `sessions.db` → `secret_submissions`（0 行）、`tablet_vote_ballots`（0 行） | **不能** | 独立表持久化，但 `SessionExport.cs` 均未读取 |
| 剧本包登记与文件哈希 | `src/LocalDm.Infrastructure/Import/ScriptImportService.Extract.cs:257`、`src/LocalDm.App/ViewModels/HostViewModel.cs:1675` | `sessions.db` → `packages`（18 行）、`package_files`（0 行） | **不能** | 登记剧本元数据；`schema_version` 表存在但全仓无写入代码（0 行） |
| 玩家语音原声（平板录音） | `src/LocalDm.Tablet/TabletRecordings.cs:64` | **仅进程内存**（`TabletRecordingCache`） | **不能** | 上限 64 段 / 48 MB，先进先出淘汰；换局或重启即清空，不落盘 |
| 模型生成与延迟（TurnLatency） | `src/LocalDm.Core/Hosting/HostDirector.cs:374` → `src/LocalDm.Core/Diagnostics/RunLog.cs:14` | `logs/run-YYYYMMDD.log` | 随设置页打包 `logs/` 导出 | 只含 `status`、`autoRead`、分段耗时、`deltas`、`ttsChunks`、`fallback`；**无 `session_id`、无对应 `message_id`** |
| 语音合成与播放耗时（TtsTiming） | `src/LocalDm.Infrastructure/Voice/TtsService.cs:549` → `RunLog.Write` | `logs/run-YYYYMMDD.log` | 随设置页打包 `logs/` 导出 | 仅记录首句入队/首播/总耗时与切片数；**无 `session_id`、无对应 `message_id`** |
| 设备认领/放开/管理员/音频/CLI 报错 | `src/LocalDm.Tablet/TabletSpikeState.cs:1385`、`1743`、`1913`、`src/LocalDm.Infrastructure/NativeCli/CodexCliGateway.cs:63`、`src/LocalDm.Infrastructure/Voice/AudioMixerHost.cs:224`、`DictationService.cs:508` 等 | `logs/run-YYYYMMDD.log` | 随设置页打包 `logs/` 导出 | 按日分文件；`run-20261219.log` 共 380 行，仅 33 行含 `session-pkg-` 字样；`run-20261220.log` 共 91 行，0 行含 `session-pkg-` |
| 进程崩溃堆栈 | `src/LocalDm.App/App.xaml.cs:177`、`191` | `logs/crash.log`（12,597 字节，最后更新 2026-11-25） | 随设置页打包 `logs/` 导出 | 仅非正常退出写入 |

---

## 二、导出现状

仓库里实际存在 3 个导出/归档入口，**没有一个能在界面上导出「完整游玩记录」**：

1. **自动归档（软件内部唯一生成 `playlogs/*.md` 的入口）**：`src/LocalDm.Infrastructure/Storage/SessionExport.cs:68`（`ArchiveAsync`）。只在结束或重开一局删库**之前**被调用：`src/LocalDm.App/ViewModels/HostViewModel.cs:1836`（`EndSessionAsync`）和 `src/LocalDm.App/ViewModels/HostViewModel.cs:1887`（`RestartPackageAsync`）。输出格式固定为三段：`# 本局导出 <sessionId>`、`## 操作时间线（N 条）`、`## DM 对话（N 轮，整理过 N 次）`、`## 平板公开消息（N 条）`。
2. **设置页「导出日志到桌面」按钮**：`apps/pc-ui/src/P5Settings.tsx:2109` → `src/LocalDm.App/PcUi/PcShellCommandRouter.cs:1221` → `src/LocalDm.App/ViewModels/SetupViewModel.cs:283` → `src/LocalDm.Infrastructure/Storage/DiagnosticsBundle.cs:11`。默认只把 `logs/*` 打包成桌面 ZIP；仅在弹窗明确选「是」且当前有活动局时，才额外调用 `SessionExport.BuildAsync` 写入 `sessions/<sessionId>.md`。
3. **命令行探针**：`tools/LocalDm.Probe/Program.cs:53` → `tools/LocalDm.Probe/ExportSessionProbe.cs:39`，调用同一个 `SessionExport.BuildAsync`，默认输出到 `.local/exports/<sessionId>.md`。

**`playlogs/` 目录 12 个文件的格式核查**：
- 其中 **11 个文件**（`加个V呗-20261025-205038.md`、`瑾园孤花-20261120-143452.md`、`年轮-*.md` ×5、`请将我深埋-20261217-222607.md`、`请将我深埋-20261219-151155.md`、`K16-血色唐人街-*.md` ×2）完全符合 `SessionExport.ArchiveAsync` 的固定三段模板。
- 仅 **`请将我深埋-20261219-完整记录.md`（145,305 字节，2,005 行）格式完全不同**：含「一、对局概览 / 二、玩家选角与阅读进度 / 三、主持台流程操作时间线（29 步）/ 四、全流程按时间顺序完整实录 / 五、附录：主持台内部触发指令（22 条）/ 六、附录：运行日志中的主持异常提示（2 条）」。其第 3 行写明由 `sessions.db` 与 `run-20261219.log` / `run-20261220.log` 联合导出。全仓检索「对局完整记录 / 全流程按时间顺序 / 主持台内部触发指令 / 运行日志中的主持异常提示」在 `src/`、`apps/`、`scripts/`、`tools/` 下均无命中，说明该文件**不是软件按钮导出，而是事后由外部脚本/人工或 AI 拼接生成**。

---

## 三、存档生命周期与清理

1. **会话 ID 生成**：`src/LocalDm.App/SessionIds.cs:15`。普通剧本固定为 `session-<packageId>`，演示剧本固定为 `session-demo`。**同一剧本同时只保留一份活动存档**。
2. **创建与恢复**：`src/LocalDm.App/ViewModels/HostViewModel.cs:1602` → `LoadSessionCoreAsync`（`:1612`）。没有旧存档则新建 `Prepared` 会话并 `SaveSessionAsync`（`:1671`）；有旧存档则走 `SessionRecovery.RecoverAsync`（`:1627`）。如果返回 `PACKAGE_MISMATCH`（剧本文件已改动或重建），直接 `DeleteSessionAsync` 删掉旧局并重开（`:1635`），**此分支未调用 `SessionExport.ArchiveAsync`**。
3. **结束与重开**：
   - `EndSessionAsync`（`HostViewModel.cs:1827`）与 `RestartPackageAsync`（`HostViewModel.cs:1866`）会先 `SessionExport.ArchiveAsync` 归档，再 `DiscardAsync` 排干公开消息队列，最后调用 `SessionStore.DeleteSessionAsync`（`SessionStore.cs:489`）在同一事务内删除该 `session_id` 在 14 张表中的记录（不动 `packages`、`package_files`、`schema_version`）。
4. **重新导入/替换剧本包**：`src/LocalDm.Infrastructure/Import/PackageReplacement.cs:37` 将同名旧包及旁路清单移入 `backup-replaced-<时间>`；`:116` 先用 `BackupToAsync`（`VACUUM INTO`）整库留底到备份目录，再 `DeleteSessionAsync` 删除绑旧包的局（`:119`）。本机数据目录下现已积累 **20 个 `backup-*` 目录**（如 `backup-replaced-*`、`backup-inventory-*` 等）。
5. **自动清理 / 保留策略**：在 `src/` 中未检索到对 `logs/run-*.log`、`playlogs/*.md` 或 `backup-*` 目录的自动轮转、过期清理或容量上限逻辑；仅内存中的 `TabletRecordingCache` 有 64 段 / 48 MB 淘汰上限。

---

## 四、三者重复与不一致

1. **公开对话与 DM 对话大量重复，但字段互补不对齐**：
   - 以 `session-pkg-37327a10beae`（《请将我深埋》）为例，`public_messages` 有 219 行（玩家 88、主持 100、系统 31），`dm_conversations.Turns` 有 207 轮（仅 `user`/`assistant` 文本），两者都在 `SessionExport.BuildAsync` 里被原样导出一次，内容高度重叠，却没有共享主键（`message_id` / `sequence`）。
2. **流程事件两处记录，粒度不同**：
   - `events` 表存结构化操作（如 `Start`、`Advance`、`Reveal`、`Complete` 与前后环节），同时 `public_messages` 中有 31 条 `System/FlowEvent` 文本，两者时间接近但无外键关联。
3. **阅读进度两处记录且数值不一致**：
   - `role_reading_progress` 表与 `epistemic_ledger.RoleBookProgressByRole` 都记录角色阅读页码。以《请将我深埋》导出概览为例：小野可可「阅读进度表 32 页 vs 账本最大页码 43 页」、藤原子蛟「26 vs 35」、森田木果「26 vs 32」、高木折浩「40 vs 43」、高海敏「27 vs 32」，仅酒井艺一致（40 vs 40）。
4. **模型报错与对局记录难以精确对齐**：
   - `run-20261219.log` 实际包含 **5 条** `TurnLatency: status=error` + `Host: 模型没有给出可用内容`（分别在 `12:31:27`、`14:01:54`、`14:02:46`、`21:20:23`、`21:21:10`）；而 `请将我深埋-20261219-完整记录.md` 附录六只列出了晚间对局时段的 2 条，因为运行日志里的 `TurnLatency` / `TtsTiming` / `Host` 行没有 `session_id`，只能靠人工按时间段截取。

---

## 五、问题清单

1. **软件内无「导出完整游玩记录」入口**：`SessionExport.ArchiveAsync` 只在结束/重开删库前自动跑，设置页按钮默认只导出 `logs/`，玩家或开发者无法在局中或局后一键导出完整复盘记录。证据：`src/LocalDm.Infrastructure/Storage/SessionExport.cs:68`、`src/LocalDm.App/ViewModels/SetupViewModel.cs:283`、`apps/pc-ui/src/P5Settings.tsx:2109`；`playlogs/请将我深埋-20261219-完整记录.md` 的 6 段模板在仓库内无生成代码。
2. **官方导出遗漏 9 张核心业务表**：`SessionExport.BuildAsync` 只读 `events`、`dm_conversations`、`public_messages`，漏掉 `private_messages`、`epistemic_ledger`、`role_reading_progress`、`shared_board_events`、`checkpoint_progress`、`phase_cue_playback`、`private_asset_dispatches`、`secret_submissions`、`tablet_vote_ballots`。证据：`src/LocalDm.Infrastructure/Storage/SessionExport.cs:13-62`。
3. **公开消息缺少设备与角色结构化字段**：`public_messages` 表只有 `author`（枚举 0/1/2）和 `kind`，没有 `role_id` 和 `device_key`。对于玩家发言，无法从表结构直接判断来自哪台设备、哪个角色。证据：`src/LocalDm.Infrastructure/Storage/SqliteSchemaSql.cs:119-130`、`sessions.db` `PRAGMA table_info(public_messages)`。
4. **DM 对话快照与公开消息重复且无法一一对应**：同一局内容同时写入 `dm_conversations`（207 轮）和 `public_messages`（219 条），前者无时间戳、无 `message_id`、无 `host_model_label`，导致标准导出文件把相同内容重复输出两遍且无法按时间轴穿插。证据：`src/LocalDm.Infrastructure/Storage/SessionExport.cs:28-58`、`sessions.db` 中 `session-pkg-37327a10beae` 字段样本。
5. **线索记录使用原始内部 ID 或相对路径，而非统一显示名**：查卡与公开卡记录里直接出现 `环境线索（6份）-6`、`手机-1`、`手机解锁后-1`、`2.线索/上 15/人物线索-1` 这类原始命名/路径。证据：`playlogs/请将我深埋-20261219-完整记录.md` 第 28 行与第四节 `查卡点击` 行。
6. **模型调用与语音报错日志无法可靠关联到对局与消息**：`TurnLatency`、`TtsTiming`、`Host` 等日志行均不带 `session_id` 与 `message_id`；`run-20261219.log` 380 行中仅 33 行含 `session-pkg-`，`run-20261220.log` 91 行中 0 行含 `session-pkg-`。出现 5 条同类额度报错时，只能靠时间戳猜属于哪一局。证据：`src/LocalDm.Core/Hosting/HostDirector.cs:374`、`src/LocalDm.Infrastructure/Voice/TtsService.cs:549`、`logs/run-20261219.log` 与 `logs/run-20261220.log` 统计。
7. **剧本改动触发 `PACKAGE_MISMATCH` 自动删局时未先归档**：`EndSessionAsync` 和 `RestartPackageAsync` 删库前会调用 `SessionExport.ArchiveAsync`，但 `LoadSessionCoreAsync` 在遇到 `PACKAGE_MISMATCH` 时直接调用 `DeleteSessionAsync`，旧局记录会静默丢失。证据：`src/LocalDm.App/ViewModels/HostViewModel.cs:1632-1637`。
8. **阅读进度存在双写且语义不一致**：`role_reading_progress` 记录当前停留页码，`epistemic_ledger.RoleBookProgressByRole` 记录历史最大页码，两者 6 名角色中有 5 名数值不同（相差 3–11 页），且无文档或导出表头说明。证据：`sessions.db` `role_reading_progress` 与 `epistemic_ledger`、`playlogs/请将我深埋-20261219-完整记录.md` 第 19–26 行。
9. **玩家语音录音仅存内存，重启/换局即丢**：`TabletRecordingCache` 不落盘，上限 64 段 / 48 MB，且不写入 `sessions.db` 或任何导出文件。证据：`src/LocalDm.Tablet/TabletRecordings.cs:29-39`。
10. **无日志、归档与备份目录的清理/保留机制，`schema_version` 表空置**：`logs/`（31 文件）、`playlogs/`（12 文件）、数据根目录 `backup-*`（20 个目录）在 `src/` 中均无自动轮转或过期清理逻辑；`schema_version` 表已建表但全仓无任何写入代码（`sessions.db` 中为 0 行）。证据：`src/LocalDm.Infrastructure/Storage/SqliteSchemaSql.cs:10`、`src/` grep 结果、本机数据目录列表。
