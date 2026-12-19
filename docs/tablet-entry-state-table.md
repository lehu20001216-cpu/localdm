# 平板开局状态表（按第二版设计稿，电脑持有状态）

状态：2026-12-19 用户已签字：预取选甲；「打开了」页保留「选角」按钮；第 5 节三行「删除」照删。依据：`.local/design/第二版/新页/平板.js`（连接、大厅、等待、选角、下载五页）和 `功能对照.md`。

## 0. 原则

- **电脑是唯一的状态持有者**。管理员平板在大厅「按住选定」，只是向电脑发出开本请求（`adminAction('open')`）。电脑开本后，所有平板按电脑快照跟随。电脑自己也能开本。
- **撤回 12-17 的权威反转**（提交 `86d5df8c`）：
  - 电脑剧本库不再锁成被动模式（`passiveLocked`，「由平板端发起选本与开局」）；
  - 删除平板把记住的剧本和环节推回电脑（`/tablet/reconcile`）。
  - 工作区里未提交的 reconcile 补丁不提交。

## 1. 先要拍板：开本即预取需要改服务端

- `/tablet/reader/manifest` 没有已认领角色就返回 404（`src/LocalDm.Tablet/TabletWebHost.cs` 约 1502 行）。手册页数也只能从 `/tablet/role/book` 拿到，同样要求已认领角色。
- 手册页图、普通线索卡图只要求已加入本局，不要求角色。只有带授权标记的专属卡要求角色（`TabletSpikeState.cs` 约 3103 行）。

拍板选项：
- **甲（推荐）**：服务端新增不需要角色的公开清单（封面、手册、普通卡，每项带哈希）。平板在等待页和选角页的空闲时间悄悄预取。设计稿里的下载页照旧，但打开时公开部分已经存好，只剩角色本要下。
- **乙**：不改服务端，开本后只预取封面和普通卡。

缓存分两层：
- 公开层：键为「包标识 + 代次」。
- 角色层：键为「包标识 + 代次 + 角色」。

## 2. 状态与页面

| 状态 | 设计稿页面 | 谁会到这里 |
|---|---|---|
| `connect` | 连接：找上次、局域网、没找到、连上了、码不对、没相机 | 所有平板 |
| `lobby` | 大厅：选本、已选定、空 | 管理员平板，且电脑无本 |
| `waitingStory` | 等待：等、齐了、重连 | 非管理员平板，且电脑无本或正在准备；管理员选定后也停在大厅的「已选定」状态 |
| `opened` | 等待页的「打开了」：封面 +「主持人打开了」+ 选角按钮 | 电脑刚开本、本机还没看过的平板 |
| `pickRole` | 选角：选角、接管、等人、没选上、退回 | 本局已开，本机无角色 |
| `downloading` | 下载：下载、空间不够、断开、存好了 | 已有角色，角色本没下完，且没有设置跳过 |
| `inGame` | 角色本等页 | 进入游戏 |

`preparing` 并入 `waitingStory`，等待页的材料进度灯表示电脑在整理材料。`waitingForCache` 的 4 秒计时、`showLobby`、`showDownload` 这几个开关取消，由 `routeFor` 算出页面。

## 3. 判定函数

```
routeFor(电脑快照, 本机, 缓存) -> 状态
  未连上                                       -> connect
  电脑 storyState ∈ {None, Preparing}：
      本机是管理员                              -> lobby
      否则                                     -> waitingStory
  本机 openedKey ≠ 当前开本标识 且 mine = null    -> opened
  mine = null                                  -> pickRole（等人状态由 sessionStarted 决定）
  角色本未下完 且 未设置跳过                       -> downloading
  其余                                         -> inGame
```

页面只看 `routeFor` 的结果。`poll()` 只做一件事：拉取电脑快照，写进本机字段。

## 4. 状态 × 事件

| # | 当前 | 事件 | 下一状态 | 副作用 |
|---|---|---|---|---|
| 1 | connect | 连上，电脑无本，本机是管理员 | lobby | 无 |
| 2 | connect | 连上，电脑无本，本机不是管理员 | waitingStory | 无 |
| 3 | connect / 任意 | 连上时电脑记得本机角色，且本局进行中 | inGame（角色本没下完先到 downloading） | 不显示「打开了」；恢复阅读进度 |
| 4 | lobby | 管理员按住选定 | lobby（已选定，等其他平板） | 向电脑发开本请求；失败就留在选本状态并提示 |
| 5 | lobby / waitingStory | 电脑开本（不论由电脑还是由管理员平板发起） | opened | 开始预取公开层 |
| 6 | opened | 点「选角」 | pickRole | 记下 openedKey |
| 7 | pickRole | 认领成功，本局未开始 | pickRole（等人） | 开始预取角色层 |
| 8 | pickRole | 认领成功，本局已开始（局中补位） | downloading 或 inGame | 开始预取角色层 |
| 9 | pickRole | 认领冲突（409） | pickRole（没选上） | 提示「刚被别人选走了」 |
| 10 | pickRole（等人） | 座位齐，电脑开始本局 | downloading 或 inGame | 无 |
| 11 | downloading | 存好了点「开始」，或点「先进去」 | inGame | 「先进去」后顶栏显示下载横幅，继续下载 |
| 12 | 进行中 | 电脑释放本机座位 | pickRole（退回） | 提示「已退回选角界面」；作废角色层 |
| 13 | 进行中 | 本机座位被接管 | pickRole | 提示「已被其他平板接管」；作废角色层 |
| 14 | inGame（管理员） | 控场「切换剧本」 | 不直接改状态 | 向电脑发请求；电脑换本后按第 15 行跟随 |
| 15 | 任意（不含 connect） | 电脑换本（包标识或代次变化） | opened | 作废两层缓存，清空角色，预取新公开层 |
| 16 | 任意（不含 connect） | 电脑结束本局或重开 | lobby 或 waitingStory | 作废两层缓存，清空角色；管理员身份保留 |
| 17 | 任意 | 断线 | 保持原状态 | 显示重连提示；已下载的材料可以离线看 |
| 18 | 任意 | 电脑重启 | 由电脑快照重新判定 | 平板不把记住的剧本和环节推回电脑 |
| 19 | 任意 | 换电脑或断开 | connect | 清连接 |
| 20 | 冷启动无网 | 本机有离线快照 | inGame（只读） | 恢复离线快照 |

## 5. 开局相关功能清单（请签字）

| 功能 | 位置 | 处置 |
|---|---|---|
| 连接页各种状态 | `ConnectScreen` | 保留 |
| 大厅：管理员按住选本，玩家只能看 | `LobbyScreen` | 保留（只发请求，等电脑快照） |
| 等待页、材料进度灯、「打开了」 | `WaitingScreen` | 保留 |
| 选角五种状态、长按占座、接管、退回提示 | `RolePickScreen`、`appState` | 保留 |
| 下载页四种状态、「先进去」、下载横幅 | `DownloadScreen`、`Shell` | 保留；公开层预取取决于甲或乙 |
| 按授权身份记住「不下载」 | downloadDisabled 偏好 | 保留 |
| 成为管理员提示（3.5 秒） | `App.tsx` adminNotice | 保留 |
| 大厅、等待页的小游戏入口 | `LobbyScreen`、`WaitingScreen` | 保留 |
| 控场：切换剧本、重新开始、结束本局 | `PhaseDrawer` | 保留（只发请求） |
| 离线快照冷启动直接进书 | `restoreReaderSnapshot` | 保留（第 20 行） |
| 预览参数 `?stage=` 与 demo | `App.tsx` | 保留 |
| 安卓返回键在开局页弹「断开」确认 | `App.tsx` | 保留 |
| 等缓存身份的 4 秒计时 | `App.tsx` waitingForCache | **删除**（由 downloading 状态代替） |
| 平板把剧本和环节推回电脑 | `reconcileActiveStory`、`/tablet/reconcile` | **删除** |
| 电脑剧本库的被动锁定 | `ProductionLibraryScreen` passiveLocked、`PcShellCommandRouter` | **删除**（电脑恢复可以开本） |

## 6. 测试

- `routeFor`：第 4 节每一行写一个表驱动用例，第 3、5、8、12、15、16、18、20 行必须覆盖。
- 撤回被动锁定和 reconcile 后，`86d5df8c` 带来的测试相应删除或改写：`tabletPrimaryReconnectSync.test.ts`、`TabletPrimaryPassiveSyncTests.cs`、`PcPassiveSyncRouterTests.cs`、`pc-passive-sync.test.tsx`。
- 服务端公开清单（选甲时）：未认领能拿到公开项，拿不到专属卡和角色本。
- 只定向运行受影响的测试，不跑全量。
- 最后在安卓模拟器上用真实剧本走两遍，并贴截图：
  - 管理员平板在大厅选本 → 另一台平板看到「打开了」→ 两台平板选角 → 下载 → 进书 → 杀进程重连；
  - 电脑开本，重复同一路线。
