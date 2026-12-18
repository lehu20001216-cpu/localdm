# 平板端离线小游戏角实施进度（PROGRESS）

> 对应方案：`docs/minigames/PLAN-v2.md`
> 严格遵守“未在真机实测的环节明确标注 **未验证**”原则。

---

## Stage 0：宿主 + 隔离门禁 + 开发用假游戏占位

**状态**：自动验收全绿，等待 PR 合并及真机验收。

### 1. 桥接核对表（§4 主局事件与现有平板端状态来源 / 缺口）

| # | `HostEvent` 类型 | 平板端现有状态 / 接口来源（只读） | 缺口与降级处理 |
| :--- | :--- | :--- | :--- |
| 1 | `gameStarted` | `app.stage` 从非 `'inGame'` 跃迁至 `'inGame'` | 无缺口；触发后立即落盘并关闭覆层返回主局 |
| 2 | `roleSelect` | `app.stage === 'pickRole'` 或 `app.catalog.storyState` 变为 `'Ready'`（等待室/准备态） | 无缺口；覆层内展示红色常驻高亮条，点击收起覆层露出选角页 |
| 3 | `ballotOpened` | 覆层打开且处于 `inGame` 在线态时，只读轮询 `GET /tablet/submissions`（2.5s 间隔，关闭/离线/卸载自动 abort），筛选 `!allCollected && !revealed && mySubmission === null` | **已知缺口**：`TabletSubmissionItem` 无 `deadlineAt` 字段，**不伪造单题倒计时**；若后续扩展提供 `deadlineAt`，队列已支持基于 `serverNow()` 校准倒计时与 ≤15 秒加急高亮 |
| 4 | `ballotClosed` | `GET /tablet/submissions` 差量对比：之前活跃的 `submissionId` 不再处于待提交态 | 无缺口；自动移除对应 `ballotOpened` 常驻条 |
| 5 | `newClue` | `app.hasNewCards` 由 `false` 变为 `true` 或 `app.catalog.cards.length` 增长（仅 `inGame`） | 无缺口；文案固定为“有新线索”，不泄露线索名，点击前往 `cards` |
| 6 | `hostWhisper` | `app.unreadWhisper` 增长或 `app.whisperMessages` 最新 `assistant` 序号增长（仅 `inGame`） | 无缺口；文案固定为“主持人发来私聊”，不泄露正文或角色名，点击前往 `whisper` |
| 7 | `phaseChanged` | `app.ui.phaseId` / `app.ui.phaseIndex` / `app.ui.revision` 变更（仅 `inGame`） | 无缺口；文案固定为“阶段已更新”，点击返回主局 |
| 8 | `disconnected` | `app.online` 由 `true` 变为 `false`（或打开覆层时已离线） | 无缺口；顶部展示细条“连接已断开，正在重连”，允许继续离线游玩 |
| 9 | `reconnected` | `app.online` 由 `false` 变为 `true` | 无缺口；移除断线细条，不另弹横幅 |
| 10 | `roomClosed` | `app.stage` 从 `inGame` 退回 `connect` / `waitingStory`，或 `app.catalog.storyState` 从 `Ready` 变为 `None` | 无缺口；清理当前 `roomId` 小游戏存档并关闭覆层 |
| 11 | `kicked` | 本机设备 `takenOverRoleId` 变更，或局内 `myRoleId` 被清空并退回 `pickRole` | **已知缺口**：当前协议无独立 `kicked` SSE 事件码，通过座位接管/丢失状态推导；触发后清理当前 `roomId` 存档并关闭覆层 |
| — | `roomId` | 优先取 `app.sessionId \|\| app.catalog.sessionId`；等待室无 `sessionId` 时用 `host:<serverAddress>` | 同主机首次获得 `sessionId` 时通过 `migrateWaitingRoomStorage` 平滑迁移进度；更换 `sessionId` / `serverAddress` / 主动断开时清理旧房存档 |
| — | `serverNow` | 基于 `app.ui.countdown`（`status === 'Running'` 且有 `targetUtc`）的本地锚点校准；无运行中倒计时退回 `Date.now()` | 已知降级：无倒计时锚点时采用本地时钟 |
| — | `unreadTalk` | `app.unreadTalk` | 不弹横幅，仅在顶部常驻“返回主游戏”按钮旁显示未读角标 |

### 2. Stage 0 交付摘要

- **核心模块**（`apps/tablet-rn/src/features/minigames/`）：
  - `types.ts`、`featureFlags.ts`、`registry.ts`
  - `host/bridge.ts`、`host/alertQueue.ts`、`host/storage.ts`、`host/timer.ts`、`host/safeDispatch.ts`、`host/safeHaptics.ts`、`host/MiniGameErrorBoundary.tsx`、`host/MiniGameContext.tsx`、`host/MiniGameHost.tsx`
  - `lobby/MiniGameLobby.tsx`、`lobby/ThirdPartyNoticesModal.tsx`
  - `shared/palette.ts`、`shared/GestureSurface.tsx`、`shared/GameShellHeader.tsx`、`shared/MinigameEntryButton.tsx`
  - `games/_devDummy/core/devDummyCore.ts`、`games/_devDummy/DevDummyGame.tsx`（仅 `__DEV__` 注册）
- **最小化主应用接入**：
  - `apps/tablet-rn/src/v2/layers.ts`：新增 `minigameHost: 58`、`minigameBanner: 59`（低于 `drawer: 60`、`modal: 62`、`confirmModal: 64`）
  - `apps/tablet-rn/App.tsx`：在 `RootRouter` 挂载 `MiniGameProvider` 与 `MiniGameHost`（位于 `DisconnectConfirmModal` 之下）
  - `apps/tablet-rn/src/screens/WaitingScreen.tsx` & `LobbyScreen.tsx`：左下辅助区接入“小游戏角”胶囊入口（受 `MINIGAMES_WAITING_ENTRY_ENABLED` 控制）
  - `apps/tablet-rn/src/screens/Shell.tsx`：右上辅助工具区接入低调图标入口（受 `MINIGAMES_INGAME_ENTRY_ENABLED` 控制，未改动底部导航栏）
  - `apps/tablet-rn/eslint.config.mjs`：新增三层 `no-restricted-imports` 隔离门禁规则
- **零新增依赖**：`package.json` 与 `pnpm-lock.yaml` 零改动，无 WebView / Skia / 音频引入。

### 3. 自动化验证结果（真实命令输出）

| 命令 | 结果 |
| :--- | :--- |
| `pnpm --filter localdm-tablet typecheck` | 通过（exit 0，0 errors） |
| `pnpm --filter localdm-tablet lint` | 通过（exit 0，0 errors；新增文件 0 warnings） |
| `node scripts/check-app-source.mjs` | 通过（exit 0） |
| `pnpm --filter localdm-tablet test:ci` | 通过（260 passed / 260 total suites，1804 passed / 1804 total tests，含 `ios` 与 `android` 双项目及 `webModalAndAriaA11y` 静态无障碍门禁） |
| `__tests__/minigames/*` 专项（6 个测试套件，ios+android 共 12 个 suite） | 全部通过（54 passed / 54 total）：含隔离边界+反证测试、零外链扫描、提醒队列、存档防抖/串行/坏档恢复/迁移/清档、计时器、双层 ErrorBoundary + 60 秒 2 次熔断 + Android 返回键逐层退回 + 50 次开关无泄漏、`devDummyCore` 10000 步随机压测与非法动作反证 |

### 4. 待真机验收项（当前：**未验证**）

以下项目尚未在真实硬件（iPad / Android 平板 / 平板浏览器）上执行，明确标注为 **未验证**：

- [ ] **未验证**：iPad 真机在候场与局中打开/关闭小游戏角覆层后，确认 `Reader` 页码、PencilKit 批注与聊天滚动位置完好无损。
- [ ] **未验证**：Android 平板真机按硬件/手势返回键，实测“假游戏局内 → 小游戏大厅 → 关闭小游戏”逐层退回，不弹出根层断连确认弹窗。
- [ ] **未验证**：局中打开小游戏时，主机发起密投确认弹窗（`SecretSubmissionOverlay`，layer 62）与断连确认弹窗（layer 64）可正确叠放于小游戏覆层（58/59）之上。
- [ ] **未验证**：平板浏览器（Safari / Chrome）在 `GestureSurface` 区域拖动与长按 350ms，确认不触发页面串滚、选字或系统右键菜单。
- [ ] **未验证**：真机浅色与深色主题切换时小游戏大厅、提醒横幅与假游戏界面的视觉观感与对比度实测。
