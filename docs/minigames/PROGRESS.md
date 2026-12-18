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
  - `apps/tablet-rn/App.tsx`：在 `RootRouter` 挂载 `MiniGameProvider` 与 `MiniGameHost`（位于 `DisconnectConfirmModal` 之下），并在主内容容器上按 `isOpen` 设置 `importantForAccessibility` 与 `pointerEvents` 屏蔽底层读屏与触摸穿透
  - `apps/tablet-rn/src/screens/WaitingScreen.tsx` & `LobbyScreen.tsx`：左下辅助区接入“小游戏角”胶囊入口（受 `MINIGAMES_WAITING_ENTRY_ENABLED` 控制）
  - `apps/tablet-rn/src/screens/Shell.tsx`：右上辅助工具区接入低调图标入口（受 `MINIGAMES_INGAME_ENTRY_ENABLED` 控制，未改动底部导航栏）
  - `apps/tablet-rn/eslint.config.mjs`：新增三层 `no-restricted-imports` 隔离门禁规则（含 `core/` 禁止导入 `host/*`、`games/lobby/shared` 禁止直接导入 `host/bridge`）
- **独立盲审第 1 轮修复与加固**：
  - 修复打开覆层时重置队列覆盖进行中 `roleSelect` / `disconnected` 常驻条的问题（改为在关闭分支重置）
  - 修复 `appPaused` 变化触发存档加载 `useEffect` 导致游戏组件卸载重装的问题（改为 `appPausedRef` + 独立暂停/恢复 `useEffect`）
  - 普通提醒横幅自动消失时长按 `PLAN-v2.md:160` 统一为 `4000ms`（4 秒）
  - 消除 `MiniGameHost.tsx` 与 `bridge.ts` 的 2 处 ESLint warning，实现新增文件 0 errors / 0 warnings
  - `ThirdPartyNoticesModal` 注册 `useAndroidBack(59, visible, ...)` 确保返回键先关弹窗再关大厅
  - `storage.ts` 串行化 `migrateWaitingRoomStorage` 与 `loadGameSave`（`pendingMigration` 锁），消除 `roomId` 切换竞态
- **零新增依赖**：`package.json` 与 `pnpm-lock.yaml` 零改动，无 WebView / Skia / 音频引入。

### 3. 自动化验证结果（真实命令输出）

| 命令 | 结果 |
| :--- | :--- |
| `pnpm --filter localdm-tablet typecheck` | 通过（exit 0，0 errors） |
| `pnpm --filter localdm-tablet lint` | 通过（exit 0，0 errors；新增文件 `apps/tablet-rn/src/features/minigames` & `__tests__/minigames` 实测 0 errors / 0 warnings） |
| `node scripts/check-app-source.mjs` | 通过（exit 0） |
| `pnpm --filter localdm-tablet test:ci` | 通过（260 passed / 260 total suites，1816 passed / 1816 total tests，含 `ios` 与 `android` 双项目及 `webModalAndAriaA11y` 静态无障碍门禁） |
| `__tests__/minigames/*` 专项（6 个测试套件，ios+android 共 12 个 suite） | 全部通过（66 passed / 66 total）：含三层隔离边界+反证测试（含 `core -> host/*`、`games/lobby/shared -> host/bridge`）、零外链扫描、提醒队列（4s 自动淡出 / 3s 合并 / 优先级 / 倒计时校准）、存档防抖/串行/坏档恢复/迁移防竞态/清档、计时器、双层 ErrorBoundary + 60 秒 2 次熔断 + 离线/选角打开常驻条保留 + 切后台不卸载游戏 + Android 返回键逐层退回（含 `ThirdPartyNoticesModal` 59→58→0）+ 50 次开关无泄漏、`devDummyCore` 10000 步随机压测与非法动作反证 |

### 4. 待真机验收项（当前：**未验证**）

以下项目尚未在真实硬件（iPad / Android 平板 / 平板浏览器）上执行，明确标注为 **未验证**：

- [ ] **未验证**：iPad 真机在候场与局中打开/关闭小游戏角覆层后，确认 `Reader` 页码、PencilKit 批注与聊天滚动位置完好无损。
- [ ] **未验证**：Android 平板真机按硬件/手势返回键，实测“假游戏局内 → 小游戏大厅 → 关闭小游戏”逐层退回，不弹出根层断连确认弹窗。
- [ ] **未验证**：局中打开小游戏时，主机发起密投确认弹窗（`SecretSubmissionOverlay`，layer 62）与断连确认弹窗（layer 64）可正确叠放于小游戏覆层（58/59）之上。
- [ ] **未验证**：平板浏览器（Safari / Chrome）在 `GestureSurface` 区域拖动与长按 350ms，确认不触发页面串滚、选字或系统右键菜单。
- [ ] **未验证**：真机浅色与深色主题切换时小游戏大厅、提醒横幅与假游戏界面的视觉观感与对比度实测。

---

## Stage 1：扫雷（Minesweeper）

**状态**：自动验收全绿，等待真机验收。

### 1. Stage 1 交付摘要

- **纯逻辑核**（`apps/tablet-rn/src/features/minigames/games/minesweeper/core/`，零 React / RN / Expo / `host/*` / 主应用导入，随机数由 `rng` 注入）：
  - `types.ts`、`minesweeperCore.ts`：
    - 三档规格：简单（9×9，10 雷）、中等（12×12，22 雷）、困难（16 列×12 行，34 雷）。
    - 纯函数 reducer：`(state, action, rng) => state`，覆盖 `newGame` / `reveal` / `toggleFlag` / `chord` / `reset`。
    - **首次点击安全**：首次翻格后布雷，严格保证点击格及周围 8 格（3×3 安全区，含四角与边缘）无雷且总雷数严格匹配档位。
    - **迭代 BFS 展开**：显式队列（head 指针）迭代展开 0 雷连通区与数字边界，零递归。
    - **数字格速开（Chord）**：仅当周围 8 格旗数严格等于数字时展开其余未翻开且未插旗邻居；误标旗导致踩雷时判负并记录踩中雷索引与误标旗状态。
    - **胜负判定**：所有非雷格翻开即判胜并自动标完剩余雷；踩雷即判负。
    - **坐标转置映射**：`getDisplayDimensions` / `displayToLogical` / `logicalToDisplay` 实现困难档横屏 16×12 与竖屏 12×16 双向映射，旋转只改变显示、绝不改动底层局面。
    - **严格存档校验**：`serializeMinesweeperState` / `deserializeMinesweeperState` / `isValidMinesweeperState`，版本、维度、雷数、邻雷数、状态不变量任一异常返回 `null`。
- **界面与交互**（`apps/tablet-rn/src/features/minigames/games/minesweeper/ui/`）：
  - `layout.ts`：`computeMinesweeperLayout` 纯函数计算横竖屏排布与单格尺寸，严格保证单格 `>= 40pt`（横屏控制区放侧边、竖屏放底部；空间不足时保持 40pt 并启用双向平稳滚动）。
  - `MinesweeperGame.tsx`：
    - 支持“挖雷 / 插旗”模式切换 + 格内 350ms 长按插旗（`safeTimeout` + `longPressFiredRef` 严格吞掉长按后的松手轻点，Web 端屏蔽 `contextmenu` / `user-select` / `-webkit-touch-callout`）。
    - 支持暂停（遮罩隐藏盘面并联动宿主计时器暂停）、进行中重开二次确认、进行中切换难度二次确认、玩法说明弹窗（注册 `useAndroidBack(59, ...)`）、剩余雷数与已用时间显示、胜负明确横幅提示（标出踩中雷 `✹` 与误标旗 `✕`）及 `safeHaptics` 静音触觉反馈。
    - 全部操作走 `safeDispatch`，卸载时清理全部长按定时器，零发声。
- **共享宿主与色板增强**：
  - `shared/palette.ts`：补齐亮暗两套扫雷格子底色/边框/踩雷/误标旗/旗帜色板，亮暗两套数字 1～8 与已翻开底色（`mineCellRevealedBg`）的 WCAG 2.1 对比度均实测 `>= 4.5:1`。
  - `types.ts` & `host/MiniGameHost.tsx`：新增可选 `onSetTimerPaused` 回调，使游戏在首击前、手动暂停或终局后可暂停宿主计时器（不影响既有后台暂停逻辑）。
  - `shared/GameShellHeader.tsx`：向后兼容地支持可选暂停、玩法说明按钮与按局内状态控制重开二次确认。
  - `registry.ts` & `lobby/MiniGameLobby.tsx`：在生产与开发态均正式上架“扫雷”，`_devDummy` 仍仅 `__DEV__` 可见。
- **零新增依赖**：`package.json` 与 `pnpm-lock.yaml` 零改动、零外链。

### 2. Stage 1 自动化验证结果（真实命令输出）

| 命令 | 结果 |
| :--- | :--- |
| `pnpm --filter localdm-tablet typecheck` | 通过（exit 0，0 errors） |
| `pnpm --filter localdm-tablet exec eslint src/features/minigames __tests__/minigames` | 通过（exit 0，0 errors，0 warnings） |
| `pnpm --filter localdm-tablet lint` | 通过（exit 0，0 errors；`apps/tablet-rn/src/features/minigames` 与 `__tests__/minigames` 0 errors / 0 warnings） |
| `node scripts/check-app-source.mjs` | 通过（exit 0） |
| `pnpm --filter localdm-tablet test:ci` | 通过（264 passed / 264 total suites，1842 passed / 1842 total tests，含 `ios` 与 `android` 双项目及 `webModalAndAriaA11y` 静态无障碍门禁） |
| 新增扫雷测试套件（`minesweeperCore.test.ts`、`minesweeperUi.test.tsx`） | 全部通过：覆盖三档各 1000 随机种子首点安全（含四角/四边/内部）、迭代 BFS、数字格速开（旗数不足/相等/误标旗判负）、胜负判定与自动标雷、存档往返与坏档拦截、横竖屏转置双射与局面不变性、12000 步随机压测、非法坐标/动作反证拦截、亮暗两套 1～8 数字 WCAG `>= 4.5:1` 数学校验，以及 UI 模式切换、350ms 长按不误触轻点、进行中重开/换难度二次确认、暂停与玩法说明弹窗、横竖屏布局切换与单格 `>= 40pt` |

### 3. Stage 1 待真机验收项（当前：**未验证**）

- [ ] **未验证**：iPad / Android 平板 / 平板浏览器（Safari / Chrome）长按 350ms 插旗不弹出系统菜单或选中文字，且松手不误触翻格。
- [ ] **未验证**：真机切出主局或锁屏 1 分钟后返回扫雷，实测计时不增加且残局完整恢复。
- [ ] **未验证**：真机浅色与深色主题下扫雷数字 1～8、旗帜、踩中雷与误标旗的视觉清晰度与横竖屏旋转转置体验。

---

## Stage 2：数独（Sudoku）

**状态**：自动验收全绿，等待真机验收。

### 1. Stage 2 交付摘要

- **纯逻辑核与离线题库**（`apps/tablet-rn/src/features/minigames/games/sudoku/core/`、`data/sudokuBank.ts`）：
  - 通过已合入的纯逻辑核接入 1200 题唯一解离线题库（简单 / 中等 / 困难 / 专家各 300 题）、运行时等价变换、草稿联动、120 步撤销、同房间 `playedIds` 去重选核与严格存档校验（`deserializeSudokuState`）。
  - 细化 `eslint.config.mjs` 与 `boundaryGate.test.ts` 的 `core/` 隔离规则，放行同游戏目录 `../data/sudokuBank`，同时继续严禁导入主应用 `data/` / `screens/` / `host/*` / React / RN / Expo。
- **界面与交互**（`apps/tablet-rn/src/features/minigames/games/sudoku/ui/`）：
  - `layout.ts`：`computeSudokuLayout` 计算平板横屏（左右排布）与竖屏（上下排布）的 9×9 棋盘尺寸。
  - `SudokuGame.tsx`：
    - 9×9 棋盘配 3×3 宫格加粗分隔线；四档难度切换与进行中切换/重开二次确认；同房间记录 `usedPuzzleIds` 优先出未做过的题。
    - 流畅切换两种填法：「先选格再填数（`cellFirst`）」与「锁定数字连填（`digitLock`）」。
    - 完整工具栏：草稿开关、撤销（显示步数与清晰撤销视觉反馈条）、擦除、提示（填入正确数字并统计累计提示次数）、暂停（隐藏盘面防偷看并联动 `onSetTimerPaused`）、重开（同步先重置计时器再清空旧档）、玩法说明弹窗（注册 `useAndroidBack(59, ...)`）。
    - 视觉区分：高亮同行、同列、同宫及相同数字；预置数字（粗体 `800`）、玩家填入数字（`600` + 底部小点标记）、冲突数字（红色 + 下划线 + 右上角 `!` 角标）三重区分，且冲突仅标记同行/列/宫重复，不提示“与答案不符”。
    - 通关胜利横幅、自动暂停计时与自动存档/读档（校验不通过回退开新局）。
- **色板扩展**：`shared/palette.ts` 补齐数独亮暗双主题色板令牌。
- **测试套件**：新增 `apps/tablet-rn/__tests__/minigames/sudokuUi.test.tsx`，覆盖横竖屏布局、双填法、草稿、撤销反馈、擦除、提示计次、三类数字视觉标记、难度切换二次确认、计时器同步重置、暂停/玩法说明/胜利横幅。

### 2. Stage 2 待真机验收项（当前：**未验证**）

- [ ] **未验证**：真机实测「先选格再填数」与「锁定数字连填」两种填法在平板触控下的流畅度。
- [ ] **未验证**：真机浅色与深色主题下预置数字、填入数字、冲突标记与候选草稿的视觉清晰度。

---

## Stage 3：消消乐（Match-3）

**状态**：自动验收全绿，等待真机验收。

### 1. Stage 3 交付摘要

- **纯逻辑核**（`apps/tablet-rn/src/features/minigames/games/match3/core/`）：
  - 通过已合入的同步纯函数逻辑核实现 8×8 棋盘、6 种棋子、交叉连消去重计分、50 次连锁上限防死循环、自动洗牌至无现成连消且至少一步可走的稳态，以及 `toPersistedMatch3State` / `deserializeMatch3State` 稳态序列化。
  - 核实逻辑与 UI 均为纯自写实现，未复制 `pixijs/open-games` 源码，`ThirdPartyNoticesModal.tsx` 许可声明保持干净准确并更新 `react-native-svg` 用途描述。
- **界面与交互**（`apps/tablet-rn/src/features/minigames/games/match3/ui/`）：
  - `Match3PieceSvg.tsx`：使用 `react-native-svg` 自绘 6 种复古徽章风格棋子（星徽、菱盾、圆环、三角冠、六角晶、方十字），确保**外形与颜色均各不相同**（色觉障碍友好）。
  - `layout.ts`：`computeMatch3Layout` 适配平板横竖屏 8×8 盘面尺寸。
  - `Match3Game.tsx`：
    - 支持滑动交换（`PanResponder` 方向判定）与两次点选交换；无效交换显示弹回提示高亮且不计步。
    - **关键防乱序持久化**：同步 `resolveSwap` 后**立即调用 `onSaveState(toPersistedMatch3State(next))` 落盘 `finalBoard`**，再分步播放连消高亮与补齐动画；动画期间严格锁定输入，所有动画定时器经 `safeTimeout` 管理并在卸载/重开时清理；切出返回直接显示 `finalBoard` 稳态。
    - 无限模式 HUD 显示本局得分、本房间最高分（`bestScore` 随存档与重开保留）、步数与洗牌提示；具备暂停遮罩（联动 `onSetTimerPaused`）、重开二次确认与玩法说明弹窗（注册 `useAndroidBack(59, ...)`）。
- **测试套件**：新增 `apps/tablet-rn/__tests__/minigames/match3Ui.test.tsx`，覆盖先落盘 `finalBoard` 再播动画、动画期狂点锁定、切出重进稳态恢复、滑动交换、无效交换弹回不计步、`bestScore` 重开保留、暂停与玩法说明。

### 2. Stage 3 待真机验收项（当前：**未验证**）

- [ ] **未验证**：真机连消播放期间快速连续点击盘面，确认无状态乱序。
- [ ] **未验证**：真机与平板浏览器快速滑动交换棋子，确认不触发系统边缘返回或页面回弹。

---

## Stage 4：蜘蛛纸牌（Spider Solitaire）

**状态**：自动验收全绿，等待真机验收。

### 1. Stage 4 交付摘要

- **纯逻辑核**（`apps/tablet-rn/src/features/minigames/games/spider/core/`）：
  - 通过已合入的纯逻辑核实现两副 104 张牌、1/2/4 花色、独立 `faceUp` 明暗表、同花色递减整体移动、空列禁发牌校验、K 到 A 自动收组与翻牌、80 步撤销、智能点选（`resolveSmartTap`）与提示轮换（`getHints`）。
- **界面与交互**（`apps/tablet-rn/src/features/minigames/games/spider/ui/`）：
  - `SuitSvg.tsx`：使用 `react-native-svg` 自绘黑桃、红心、梅花、方片四花色矢量图标。
  - `layout.ts`：`computeColumnMetrics` 与 `computeSpiderLayout` 实现 `PLAN-v2.md §5.4` 长列压缩规则——先压缩暗牌间距（最低 `6pt`），再压缩明牌间距（最低 `22pt`）；仍超出可用高度时自动启用盘面纵向滚动并将拖拽起手门限切换为长按 `200ms` 防止手势冲突。
  - `SpiderGame.tsx`：
    - 亮色暖白牌面（`#FDFBF7`）、**暗色暖灰牌面（`#E5DDD0`，禁止纯白 `#FFFFFF`）**。
    - 三档花色切换（1 花色默认 / 2 花色 / 4 花色），进行中切换/重玩本局/新开一局均需二次确认。
    - 10 列牌桌 + 顶部发牌区（显示剩余发牌次数，有空列时明确提示「存在空列时不能发牌，请先填满所有空列」）+ 已收组进度（0/8）。
    - 支持**智能点选**（唯一合法落点直移；多落点高亮全部候选目标列让玩家选择，点空白处取消）、**提示轮换**（可行移动与发牌提示）、**拖拽为辅**（松手吸附最近合法列，否则弹回）、80 步撤销、重玩本局（同副牌序）、暂停遮罩（联动 `onSetTimerPaused`）、玩法说明弹窗（注册 `useAndroidBack(59, ...)`）与收满 8 组胜利横幅。
- **测试套件**：新增 `apps/tablet-rn/__tests__/minigames/spiderUi.test.tsx`，覆盖暗色暖灰牌面校验、长列压缩与 `200ms` 滚动防冲突门限、空列禁发牌提示、多落点智能点选、提示轮换、撤销、三档切换二次确认、暂停/玩法说明与 8 组胜利横幅。

### 2. Stage 4 待真机验收项（当前：**未验证**）

- [ ] **未验证**：iPad / Android 平板横竖屏下长列压缩与纵向滚动不溢出、200ms 长按起手拖拽不与滚动冲突。
- [ ] **未验证**：边缘列拖牌不误触系统边缘返回手势。
- [ ] **未验证**：真机暗色模式下 `#E5DDD0` 暖灰牌面的实际观感与抗眩光体验。

---

## Stage 5：全场景集成、离线外网扫描与收口

**状态**：自动验收全绿，等待真机验收。

### 1. Stage 5 交付摘要

- **正式上架全部 4 款小游戏**：更新 `registry.ts` 与 `lobby/MiniGameLobby.tsx`，生产态正式上架 `minesweeper`（扫雷）、`sudoku`（数独）、`match3`（消消乐）、`spider`（蜘蛛纸牌），清空 `COMING_SOON_GAMES` 并隐藏空分区，保留 `_devDummy` 仅 `__DEV__` 可见。
- **全场景联调稳定性测试**（`apps/tablet-rn/__tests__/minigames/stage5Integration.test.tsx`）：
  1. 校验生产态注册齐全部 4 款游戏且不含 `devDummy`；
  2. 依次通过 `MiniGameHost` 打开/操作/退出/重进 4 款游戏验证存档恢复与切换 `roomId` 清档；
  3. 连续打开和关闭覆层 50 次（覆盖大厅与 4 款游戏轮换），验证零定时器残留、零崩溃、底层主局组件零卸载。
- **网页端构建与离线零外网 URL 扫描**：导出 Web 构建产物并扫描小游戏相关代码，确认全部 4 款游戏与大厅均打入产物且含 **0 处** `http://` / `https://` 外网地址；扫描后已清理 `/tmp/minigames-web-export`。
- **零新增依赖**：`package.json` 与 `pnpm-lock.yaml` 零改动，仅修改 `apps/tablet-rn/` 与 `docs/minigames/PROGRESS.md`。

### 2. Stage 2–5 自动化验证结果（真实命令输出）

| 命令 | 真实结果 |
| :--- | :--- |
| `pnpm --filter localdm-tablet typecheck` | 通过（exit 0，0 errors） |
| `pnpm --dir apps/tablet-rn exec eslint --max-warnings 0 src/features/minigames __tests__/minigames` | 通过（exit 0，0 errors，0 warnings） |
| `node scripts/check-app-source.mjs` | 通过（exit 0） |
| `pnpm --filter localdm-tablet test:ci` | 通过（290 passed / 290 total suites，2116 passed / 2116 total tests，含 `ios` 与 `android` 双项目、`webModalAndAriaA11y` 静态无障碍门禁及全部小游戏 core/UI/集成测试） |
| `pnpm --dir apps/tablet-rn exec expo export --platform web --output-dir /tmp/minigames-web-export` + 离线零外网 URL 扫描 | 通过（exit 0，`1333 modules` 导出成功；产物检出 `minesweeper-game` / `sudoku-game` / `match3-game` / `spider-game` / `minigame-lobby`，小游戏相关代码外网 URL 违规数 `0`，临时输出目录已清理） |

### 3. Stage 5 待真机验收项（当前：**未验证**）

以下项目尚未在真实硬件（iPad / Android 平板 / 平板浏览器，断开外网）上执行，严格标注为 **未验证**：

- [ ] **未验证**：断网环境下在 iPad、Android 平板、平板浏览器实测候场开局自动拉回、局中多事件并发、强杀后恢复残局与换房清理。
- [ ] **未验证**：真机连续打开和关闭覆层 50 次，实测内存增长不超过 30MB 且主局翻页无明显卡顿。
- [ ] **未验证**：真机游戏动画播放期间平均帧率不低于 55fps。
