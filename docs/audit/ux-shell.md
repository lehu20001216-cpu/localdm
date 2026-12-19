# 平板端交互审计报告（外壳、导航、设置、小游戏与弹窗）

> 审计范围：连接 / 大厅与选本 / 等待页 / 选角 / 管理员接管 / 底部标签栏与顶部工具胶囊 / 设置与悬浮齿轮按钮 / 小游戏入口与各小游戏 / 各类弹窗与抽屉的进出；并汇总全应用手势表草案。
> 本次**只审不修**，不修改任何产品代码；不含剧情内容，仅写页码、控件名与代码位置。
> 源码基线：`apps/tablet-rn/`（当前 worktree 分支）。

---

## 一、交互清单表（按页面 × 输入 × 状态）

> 说明：本范围内多数页面无 PencilKit 画布；凡涉及阅读器与画板处单独区分 Pencil 与手指。无响应处标「无」。

### 1.1 连接页（`ConnectScreen.tsx` / `ConnectView.tsx`）

| 可交互元素 | 轻点 | 长按 | 双击 | 拖动 | 双指捏合 | Pencil | 手指 |
|---|---|---|---|---|---|---|---|
| 扫码/手动切换钮（`connect-mode-scan`，`ConnectScreen.tsx:177`） | 非 Web 端切换 `scan` / 手动输入；无相机权限时重新请求权限 | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |
| 右上设置钮（`ConnectScreen.tsx:180`） | 收起键盘，打开 `ReadingSettingsModal`（此时隐藏相机预览 `ConnectScreen.tsx:74`） | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |
| 房间码 / IP 输入与连接钮（`ConnectScreen.tsx:83-128`） | 校验 4 位房间码或四段 IP+端口后连接；为空时触发 `autoConnect()` | 无 | 无 | 整页可竖向滚动（`ScrollView`，`ConnectScreen.tsx:161`） | 无 | 系统输入/聚焦 | 同左 |
| 系统设置跳转（`ConnectScreen.tsx:138-144`） | Web 端仅显示错误文案；原生端 `Linking.openSettings()` | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |

### 1.2 大厅 / 选本（`LobbyScreen.tsx` / `LobbyView.tsx`）

| 可交互元素 | 轻点 | 长按 | 双击 | 拖动 | 双指捏合 | Pencil | 手指 |
|---|---|---|---|---|---|---|---|
| 左上换电脑钮（`lobby-change-pc-btn`，`LobbyView.tsx:359`） | 断开并回到连接页（弹窗打开或 `busy` 时禁用） | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |
| 右上「N 台平板」（`lobby-devices-btn`，`LobbyView.tsx:369`） | 打开 `DevicesModal`（弹窗打开或 `busy` 时禁用） | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |
| 右上设置钮（`lobby-settings-btn`，`LobbyView.tsx:375`） | 打开 `ReadingSettingsModal` | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |
| 空态刷新钮（`lobby-refresh-btn`，`LobbyView.tsx:413`） | 刷新剧本列表（`loading`/`busy` 时禁用） | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |
| 封面轮播舞台（`lobby-carousel`，`LobbyView.tsx:290-322, 439`） | 点两侧封面切换到该剧本 | 无 | 无 | `Gesture.Pan` 左右滑切换剧本（阈值 `46 * s` 或速度 `>= 420`）；`selected` 或 `locked` 时禁用 | 无 | 同手指 | 同左 |
| 角色名横向条（`lobby-role-${rIdx}`，`LobbyView.tsx:504-525`） | 切换展开该角色公开简介，再点恢复剧本简介 | 无 | 无 | 横向滚动 | 无 | 同轻点 | 同轻点 |
| 选定圆钮（`lobby-hold-select`，`LobbyView.tsx:562, 624`） | 短按不触发，需按住 `holdMs`（`900ms`，`LobbyScreen.tsx:154`） | 管理员长按选定开本；`LobbyScreen.tsx:157-160` 取消时清空 `action.current` | 无 | 无 | 无 | 同手指 | 按住触发 |
| 非管理员「接管管理员」（`lobby-takeover-admin-btn`，`LobbyView.tsx:591, 653`） | 打开 `AdminTakeoverModal` | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |
| 圆点分页（`lobby-dots`，`LobbyView.tsx:608`） | 跳转到对应剧本（`locked` 时禁用） | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |
| 左下角「小游戏」（`lobby-minigame-entry-btn`，`LobbyScreen.tsx:167-186`） | 打开小游戏大厅覆层；**弹窗打开时自动隐藏**（`LobbyScreen.tsx:145-146`） | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |

### 1.3 等待页（`WaitingScreen.tsx` / `WaitingView.tsx`）

| 可交互元素 | 轻点 | 长按 | 双击 | 拖动 | 双指捏合 | Pencil | 手指 |
|---|---|---|---|---|---|---|---|
| 顶栏换电脑 / 设备列表 / 设置（`WaitingView.tsx:212-235`） | 断开 / 打开 `DevicesModal` / 打开 `ReadingSettingsModal` | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |
| 重连异常区「重试 / 更换主机」（`WaitingView.tsx:283-303`） | 仅在断线且有错误或停滞 `8s`（`RECONNECT_STALL_MS`）后出现；点击重试或换主机 | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |
| 开本后「选角」圆钮（`waiting-pick-btn`，`WaitingView.tsx:194`） | 校验在线与目录状态后进入选角页 | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |
| 左下角「小游戏」（`waiting-minigame-entry-btn`，`WaitingScreen.tsx:118-138`） | 打开小游戏大厅覆层；设置/接管弹窗打开时隐藏 | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |

### 1.4 选角页（`RolePickScreen.tsx` / `PickView.tsx`）

| 可交互元素 | 轻点 | 长按 | 双击 | 拖动 | 双指捏合 | Pencil | 手指 |
|---|---|---|---|---|---|---|---|
| 人物立绘背景滑动区（`PickView.tsx:83-85, 118`） | 无 | 无 | 无 | `Gesture.Pan`（`activeOffsetX [-12,12]`）左右滑切换角色；`locked` 时禁用 | 无 | 同手指 | 左右滑切角 |
| 底部头像横向列表（`role-seat-${i}`，`PickView.tsx:157-170`） | 选中角色；`locked` 时禁用 | 无 | 无 | 横向滚动 | 无 | 同轻点 | 同轻点 |
| 认领圆钮（`role-hold-claim`，`PickView.tsx:99-103`） | 短按不触发 | 按住 `holdMs`（`dur('sF.holdClaim')`）提交认领 | 无 | 无 | 无 | 同手指 | 按住触发 |
| 「接管座位」（`role-takeover`，`PickView.tsx:95-96`） | 弹出确认框，确认后携带 `takeoverToken` 接管离线座位 | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |
| 「先往后」（`seat-skip`，`PickView.tsx:180`） | 已入座且人未齐时跳过等待进入局内 | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |
| 顶栏换电脑 / 人物介绍 / 我的座位 / 设置（`PickView.tsx:218-226`） | 断开 / 打开 `intro` 覆盖层 / 打开 `RoleSeatModal` / 打开 `ReadingSettingsModal` | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |
| **小游戏入口** | **无（选角页完全缺失小游戏入口）** | 无 | 无 | 无 | 无 | 无 | 无 |

### 1.5 局内外壳、顶部胶囊与底部标签栏（`Shell.tsx` / `Frame.tsx`）

| 可交互元素 | 轻点 | 长按 | 双击 | 拖动 | 双指捏合 | Pencil | 手指 |
|---|---|---|---|---|---|---|---|
| 座位头像/角色名（`nav-seat` / `Shell.tsx:956`） | 打开 `RoleSeatModal` | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |
| 「管理员」标识（`admin-devices-pill-btn` / `Frame.tsx:113`） | 切换 `DevicesModal` 开关 | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |
| 环节胶囊（`nav-phase` / `phase-pill-btn`） | 打开 `PhaseDrawer`（断线时同时触发 `refreshNow()`） | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |
| 离线状态胶囊（`Frame.tsx:128`） | 仅断线时可点，触发重连 | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |
| 顶部「跳页 / 手写批注 / 导出 PDF / 设置」 | 切换对应面板或导出弹窗（`Shell.tsx:1169-1229`）；**`chromeHidden` 时整组隐去** | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |
| 主持人播报「停止」钮（`shell-stop-speaking-btn`，`Shell.tsx:722`） | 停止播报 | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |
| 下载横幅（`shell-download-banner`，`Shell.tsx:676`） | 中断时重试下载；进行中打开详情 `GlassModal` | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |
| 底部标签栏（`BottomCapsule` `Shell.tsx:1500` / `Frame.tsx:153`） | 切换 `book / cards / manual / talk / whisper / board / timeline`（带滑块或高亮与新内容红点） | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |
| **局内左下角小游戏入口** | **无（仅藏在设置弹窗内 `Shell.tsx:1363-1368`）** | 无 | 无 | 无 | 无 | 无 | 无 |

### 1.6 各类弹窗与抽屉进出

| 弹窗 / 抽屉 | 打开方式 | 点空白关闭 | 右滑/下滑关闭 | ESC（Web） | Android 返回键（优先级） |
|---|---|---|---|---|---|
| `ReadingSettingsModal`（`ReadingSettingsModal.tsx`） | 顶栏设置图标 | 是（`BackdropBlur`） | 无 | 是（`WebDialogContainer`） | 是（`62`） |
| `DevicesModal`（`DevicesModal.tsx`） | 顶栏「N 台平板」/「管理员」 | 是（`BackdropBlur`） | 无 | 是（`WebDialogContainer`） | 是（`62`） |
| `RoleSeatModal`（`RoleSeatModal.tsx`） | 顶栏座位 | 是（`BackdropBlur`） | 无 | 是（`WebDialogContainer`） | 是（`62`） |
| `AdminTakeoverModal`（`AdminTakeoverModal.tsx`） | 「接管管理员」 | 是（提交中禁关） | 无 | 是 | 是（`110`，提交中拦截） |
| `StoryPickerModal`（`StoryPickerModal.tsx`） | 控场抽屉内「切换剧本」 | 是（`BackdropBlur`） | 无 | 是 | 是（`65`） |
| `DisconnectConfirmModal`（`DisconnectConfirmModal.tsx`） | 赛前等待/选角返回键 | 是（`BackdropBlur`） | 无 | 是 | 是（`64`） |
| `AvatarPickerModal`（`AvatarPickerModal.tsx`） | 座位弹窗点击头像 | 是（`busy` 禁关） | 无 | 是 | 是（`65`） |
| `PdfExportModal`（`PdfExportModal.tsx`） | 顶栏导出 PDF | 是（生成中禁关） | 无 | 是 | 是（`62`） |
| `PhaseDrawer`（`PhaseDrawer.tsx`） | 顶栏环节胶囊 | 是（`BackdropBlur`） | 是（`Gesture.Pan`，`>64px` 或 `v>500`，`PhaseDrawer.tsx:189-215`） | 是（同时手写 `keydown` 监听） | 是（`100`） |
| `GlassModal` 通用容器（`GlassModal.tsx`） | 下载详情、旧版 PDF 面板等 | 是（`Pressable` 遮罩） | `sheet` 变体支持下滑关闭（`>72px`） | 是 | 是（`100`） |
| `CardRelatedRecordsSheet`（`CardRelatedRecordsSheet.tsx`） | 卡片大图「更多/相关记录」或时间线人物笔记 | **无自带遮罩关闭** | 是（`PanResponder`，`dx>64` 或 `vx>0.65`） | **无自带 ESC** | **无自带返回键** |
| `SecretSubmissionOverlay`（`SecretSubmissionOverlay.tsx`） | 悬浮胶囊 `secret-toggle` | 是（`BackdropBlur`） | 仅支持左右翻题，不支持下滑收起 | 是 | 是（`62`） |
| `ThirdPartyNoticesModal`（`ThirdPartyNoticesModal.tsx`） | 小游戏大厅「第三方声明」 | **否（`View` 遮罩无点击）** | 无 | **否（未包 `WebDialogContainer`）** | 是（`59`） |

### 1.7 小游戏宿主与四款小游戏

| 页面 / 控件 | 轻点 | 长按 | 双击 | 拖动 | 双指捏合 | Pencil | 手指 |
|---|---|---|---|---|---|---|---|
| 小游戏大厅卡片（`MiniGameLobby.tsx:35-66`） | 进入对应游戏（熔断时禁用） | 无 | 无 | 列表竖向滚动 | 无 | 同轻点 | 同轻点 |
| 大厅「第三方声明」（`MiniGameLobby.tsx:99`） | 打开 `ThirdPartyNoticesModal` | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |
| 大厅顶栏关闭「×」（`MiniGameHost.tsx:314`） | 关闭覆层返回主局 | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |
| 游戏顶栏「更多」菜单（`GameShellHeader.tsx:69-177`） | 展开竖排菜单（换个游戏/暂停/玩法说明/重开） | 无 | 无 | 无 | 无 | 同轻点 | 同轻点 |
| 扫雷格子（`MinesweeperGame.tsx:167-189`） | 挖雷或插旗（随当前 `inputMode`）；已开数字触发速开 | `350ms` 插旗（长按后吞掉松手 tap） | 无 | 盘面溢出时滚动 | 无 | 同手指 | 同左 |
| 数独格子（`SudokuGame.tsx:148-183`） | 选中格子或锁定数字模式直接填数 | 无 | 无 | 无 | 无 | 同手指 | 同左 |
| 消消乐棋盘（`Match3Game.tsx:311-363`） | 先后点选两相邻徽章交换 | 无 | 无 | `PanResponder` 阈值 `20px` 滑动交换 | 无 | 同手指 | 同左 |
| 蜘蛛纸牌（`SpiderGame.tsx:419-460`） | 智能点选移动或多落点高亮二选一 | 竖滚启用时需按住 `200ms` 才起拖 | 无 | `PanResponder` 拖拽整叠牌 | 无 | 同手指 | 同左 |

---

## 二、状态图

### 2.1 应用外壳与小游戏覆层流转

```mermaid
stateDiagram-v2
    [*] --> Connect: 启动
    Connect --> Waiting: 配对成功
    Waiting --> Lobby: 房间无已开剧本
    Waiting --> RolePick: 主持人已开本且点「选角」
    Lobby --> Waiting: 管理员长按选定剧本
    RolePick --> InGame: 长按认领/接管成功并进入
    InGame --> Lobby: 管理员结束本局
    InGame --> RolePick: 退回选角/被释放座位
    InGame --> Connect: 换电脑/断开

    state "小游戏覆层 (MiniGameHost z=58)" as MG {
        MGLobby --> MGPlaying: 选择游戏
        MGPlaying --> MGLobby: 顶栏「更多 -> 换个游戏」或安卓返回
        MGPlaying --> MGMenuOpen: 点「更多」
        MGMenuOpen --> MGMenuOpen: 点菜单外空白（退不出!）
        MGMenuOpen --> MGPlaying: 再点「更多」或选菜单项
    }

    Waiting --> MG: 左下角文字钮「小游戏」
    Lobby --> MG: 左下角文字钮「小游戏」
    InGame --> MG: 仅「设置 -> 小游戏」（缺左下角常驻）
    note right of RolePick: 无小游戏入口
```

### 2.2 阅读器分屏 / 单页全屏 / 跨页 / 放大状态（已知问题集中区）

```mermaid
stateDiagram-v2
    [*] --> SinglePage: 角色本默认
    SinglePage --> SpreadTwo: 捏合 scale < 0.8 (ReaderView:1124)
    SpreadTwo --> SinglePage: 捏合 scale > 1.25 (ReaderView:1126)
    SinglePage --> SplitBoard: 打开右草稿板 (personalBoardOpen=true)
    SpreadTwo --> SplitBoard: 打开草稿板自动收起跨页并置 restoreSpread=true
    SplitBoard --> SpreadTwo: 关闭草稿板时错误自动恢复跨页 (ReaderView:815)
    SplitBoard --> ZoomOverlay: 轻点左书页 (未收起草稿板, ReaderView:1602)
    SinglePage --> ZoomOverlay: 轻点书页
    SpreadTwo --> ZoomOverlay: 轻点左半页（仅挂单页 zoomItem, 右页无反应）

    state ZoomOverlay {
        Scale1 --> ScaleN: 双指放大
        ScaleN --> Scale1: 翻页 useEffect 强制 reset=1 (ReaderView:1203)
        ScaleN --> Scale1: scale <= 1.05 自动回弹到 1
    }
```

### 2.3 发现的结构性缺陷
1. **隐藏模式 / 进去退不出**：`GameShellHeader` 的「更多」菜单打开后无外部遮罩，点空白不会收起（`GameShellHeader.tsx:91-177`）；`ThirdPartyNoticesModal` 遮罩为普通 `View` 且无 `WebDialogContainer`，在 Web 端不能点空白或按 Escape 关闭（`ThirdPartyNoticesModal.tsx:72`）。
2. **双套外壳（单一数据源分裂）**：局内外壳同时存在旧版 `Shell.tsx` 顶栏/底栏胶囊与新版 `Frame.tsx` 顶栏/底栏，且 `Shell.tsx:1858` 仍残留未使用的 `minigameEntryFloat` 样式；`ReadingSettingsModal` 与 `AdminTakeoverModal` 在不同页面各自挂载。
3. **跨模块手势体系混用**：全局同时使用 **RNGH (`Gesture.*`)** 与旧版 **`PanResponder.create`**（`CardRelatedRecordsSheet`、`Match3Game`、`SpiderGame`、`GestureSurface`、画板系列），容易发生抢手势与 Cancel 后状态不一致。

---

## 三、全应用手势表草案（跨模块汇总）

| 场景 | 轻点 | 长按 | 双击 | 单指拖动 | 双指捏合 | Pencil | 手指 |
|---|---|---|---|---|---|---|---|
| 通用弹窗 / 抽屉 | 点空白关闭 | 无 | 无 | 抽屉右滑关闭 / 底部面板下滑关闭 | 无 | 同轻点 | 同轻点 |
| 阅读器（单页） | 进出单页全屏；全屏下轻点显隐顶栏胶囊 | 封页：长按拆封；已拆页：视模式 | 放大 / 恢复整页（2.5x ↔ 1x） | 未放大：左右翻页；放大后：平移，边界拖拉翻页 | 捏合 `<0.8` 进书本跨页；全屏下缩放并保持倍数 | 若 PencilKit 可用：直接书写不触发翻页缩放 | 翻页 / 缩放 / 点按 |
| 阅读器（分屏：左书页 + 右草稿板） | **目标**：轻点左书页切单页全屏并收起草稿板，再点回分屏 | 封页长按拆封 | 放大/恢复 | 右板内书写/拖动元素 | 缩放左书页 | 右板默认落笔 | 左书页导航，右板非书写态拖动 |
| 阅读器（跨页双页） | 显隐工具栏或点选 | 封页长按拆封 | 两页当一整张放大/恢复 | 未放大翻跨页；放大后整张拖动 | 两页当一整张缩放并保持倍数 | 若支持批注则落笔 | 整张缩放/翻页 |
| 线索卡墙 / 大图 | 点卡放大/翻面；点空白关闭 | 菜单 | 放大/恢复原大小 | 大图拖动 / 左右切卡 | 缩放并保持倍数 | 无 | 同左 |
| 黑板（个人 / 共享） | 点空白退出编辑；「我的」在左且默认 | 元素上下文菜单 | 恢复默认视角 | 选中后拖动元素 | 缩放画布 | 落笔绘制 | 拖动/缩放/点选 |
| 时间线 | 轻点输入事件 | 长按出上下文菜单；点泳道名出「关于 TA 的笔记 / 移出」 | 无 | 泳道滚动 | 无 | 无 | 同左 |
| 小游戏 | 格子/牌操作 | 扫雷 `350ms` 插旗 | 无 | 消消乐交换 / 蜘蛛纸牌拖牌 | 无 | 同手指 | 同左 |

---

## 四、问题清单（P0–P3）

> 严重度定义：**P0** 崩溃或数据丢失；**P1** 主要任务走不通或严重误操作；**P2** 明显别扭/违背设计决定；**P3** 细节与视觉一致性。

| 编号 | 页面 | 问题一句话 | 违反规则 / 准则 | 级别 | 证据 | 建议改法一句话 |
|---|---|---|---|---|---|---|
| SH-01 | 阅读器（分屏） | 角色本分屏时轻点左书页未收起草稿板，且关闭草稿板时会自动恢复两页跨页，导致用户误入跨页全屏 | 已知问题 #1 / 用户控制与可预测性 | **P1** | `apps/tablet-rn/src/v2-pages/ReaderView.tsx:810-819, 1600-1602, 1278` | 分屏下轻点左书页切换「单页全屏（收起草稿板）」，再点返回分屏；去掉 `restoreSpreadOnBoardCloseRef` 自动强跳跨页 |
| SH-02 | 阅读器（全屏） | 全屏后顶部按钮与状态胶囊没有不透明深色胶囊底且无 3 秒自动淡出/轻点重现机制，浅色书页上看不清 | 已知问题 #2 / 系统状态可见性与对比度 | **P1** | `apps/tablet-rn/src/v2-pages/ReaderView.tsx:1940-1985` | 全屏顶部工具与关闭钮统一放入不透明深色胶囊，3 秒无操作淡出，轻点页面重新显示 |
| SH-03 | 阅读器（跨页） | 跨页双页模式下放大仅渲染/缩放左半页 `zoomItem`，右半页无响应 | 已知问题 #3 / 一致性与手势规则 | **P1** | `apps/tablet-rn/src/v2-pages/ReaderView.tsx:1055-1058, 1483-1489` | 跨页模式下 `zoom` 舞台挂载完整左右对开页容器，对整张跨页统一应用 `scale/translate` |
| SH-04 | 阅读器（全屏缩放） | 全屏后双指放大在翻页或手势轻微回弹时会自动缩回 `1x`（`useEffect` 按 `zoomIndex` 强制重置） | 已知问题 #4 / 全应用手势规则「双指捏合保持倍数」 | **P1** | `apps/tablet-rn/src/v2-pages/ReaderView.tsx:1203-1219, 1264-1296` | 翻页时保留当前 `zoomScale` 并将位移重置到新页左上角；仅双击或捏回 `<=1.05` 才恢复整页 |
| SH-05 | 局内与选角外壳 | 开局后左下角小游戏按钮消失（仅藏在设置弹窗内），选角页完全无小游戏入口；且与 `补稿-平板卡片与小游戏.md:41-44` 口径冲突 | 已知问题 #5 / 需求冲突（须用户拍板） | **P1** | `apps/tablet-rn/src/screens/Shell.tsx:1363-1368, 1858`、`useTabletControls.ts:65-68`、`RolePickScreen.tsx` | 按本次审计口径在局内（及选角页）左下角常驻「小游戏」文字按钮，并同步修订补稿第 6 节 |
| SH-06 | 小游戏顶栏菜单 | `GameShellHeader` 的「更多」菜单打开后无背景遮罩，点空白不会收起，也不响应 Esc/返回键 | 全应用手势规则「点空白收起浮层」 | **P2** | `apps/tablet-rn/src/features/minigames/shared/GameShellHeader.tsx:91-177` | 在菜单展开时挂载透明全屏 `Pressable` 遮罩并接入 `useAndroidBack`/Esc 关闭 |
| SH-07 | 第三方声明弹窗 | `ThirdPartyNoticesModal` 遮罩为普通 `View` 且未包 `WebDialogContainer`，Web 端无法点空白或按 Esc 关闭 | 弹窗一致性 / 用户控制 | **P2** | `apps/tablet-rn/src/features/minigames/lobby/ThirdPartyNoticesModal.tsx:72` | 改用 `WebDialogContainer` + `BackdropBlur`，统一支持点空白、Esc 与返回键关闭 |
| SH-08 | 四款小游戏配色 | 扫雷、数独、消消乐、蜘蛛纸牌主体仍使用独立 `getMinigamePalette()`，未按补稿改用 `useV2()` 主题变量 | 一致性 / `补稿-平板卡片与小游戏.md:45` | **P2** | `MinesweeperGame.tsx:19`、`SudokuGame.tsx:19`、`Match3Game.tsx:19`、`SpiderGame.tsx:19` | 统一迁移背景、卡片边线与强调色至 `useV2()` 的 `c.bg / c.acc / c.hair` |
| SH-09 | 小游戏标题与说明行 | 消消乐与扫雷顶栏标题带后缀（`消消乐 · 无限模式`、`扫雷 · 简单`），扫雷右栏重复显示「用时」并保留说明行 | 渐进披露 / `补稿-平板卡片与小游戏.md:45` | **P3** | `Match3Game.tsx:413`、`MinesweeperGame.tsx:425-443`、截图 `05-minigame-minesweeper-landscape.png` | 顶栏只保留游戏名，去掉重复计时与常驻说明行 |
| SH-10 | 相关记录抽屉 | `CardRelatedRecordsSheet` 自身使用旧版 `PanResponder`（非 RNGH），且无自带遮罩点击、Esc 或返回键处理 | 一致性 / 手势防冲突 | **P2** | `apps/tablet-rn/src/components/CardRelatedRecordsSheet.tsx:74-84` | 改为 RNGH `Gesture.Pan` 右滑关闭，并统一接入 `BackdropBlur` 与 `useAndroidBack` |
| SH-11 | 通用玻璃弹窗 | `GlassModal` 硬编码 `zIndex: 80`（未引用 `V2_LAYERS`），且 `sheetPan` 未设置 `onFinalize` 复位保护 | 一致性 / 浮层叠放防错 | **P3** | `apps/tablet-rn/src/components/GlassModal.tsx:106-123, 270` | 改为引用 `V2_LAYERS.overlayHost` 并补齐 `onFinalize` 归位 |
| SH-12 | 外壳冗余与双实现 | `Shell.tsx` 同时维护旧版 `BottomCapsule` / 顶栏与新版 `Frame.tsx`，且残留未使用样式 `minigameEntryFloat` | 单一数据源 / 可维护性 | **P2** | `apps/tablet-rn/src/screens/Shell.tsx:1500, 1858`、`apps/tablet-rn/src/v2/Frame.tsx` | 确认旧版分支下线计划后统一收拢到 `Frame`，删除死代码样式 |
| SH-13 | 小游戏顶栏菜单可读性 | `GameShellHeader`「更多」下拉菜单半透明无背景遮挡，导致下方亮黄色「挖雷」按钮与文字直接透字出来，难以辨认 | 系统状态可见性 / 对比度 | **P2** | `GameShellHeader.tsx:91-101`、截图 `06-minigame-header-menu-landscape.png` | 下拉菜单改为实色 `c.pop` 或加深底色并增加阴影/模糊隔离 |
| SH-14 | 小游戏开发者项暴露 | 开发/测试模式下 `故障演练假游戏`（`DEV`）直接与正式四款游戏混排在同一网格 | 渐进披露 | **P3** | `registry.ts:75-86`、截图 `12-minigame-lobby-reduced-motion.png` | 保持仅 `__DEV__` 构建可见，或在正式包验证时确认已剔除 |

---

## 五、网页端实测走查记录与未覆盖说明

使用隔离端口 `http://127.0.0.1:8096`（绝未触碰本机 `5188`）通过 Playwright 抓取横屏 `1194×834`、竖屏 `834×1194` 与 `reducedMotion: 'reduce'` 共 12 张截图（控制台 `pageerror = 0`）。

| 场景 | 截图绝对路径 | 实测结论 |
|---|---|---|
| 连接页（横屏） | `C:/Users/ASUS/.t3/userdata/providers/antigravity/2512c4ff91797df2a11af5f94c896b6f045561c5629ab5e4a48d92f9b83712ea/antigravity-acp/brain/f68b71c9-5f2a-48e6-abce-04f5e2482fc4/scratch/shots/01-connect-landscape.png` | 已抓取 |
| 等待页（横屏 / 竖屏） | `C:/Users/ASUS/.t3/userdata/providers/antigravity/2512c4ff91797df2a11af5f94c896b6f045561c5629ab5e4a48d92f9b83712ea/antigravity-acp/brain/f68b71c9-5f2a-48e6-abce-04f5e2482fc4/scratch/shots/02-waiting-landscape.png`、`.../09-waiting-portrait.png` | 左下角「小游戏」文字按钮可见；准备进度区扫光带静态停留时在「真相」后方形成半截高亮条 |
| 阅读设置弹窗（横屏） | `C:/Users/ASUS/.t3/userdata/providers/antigravity/2512c4ff91797df2a11af5f94c896b6f045561c5629ab5e4a48d92f9b83712ea/antigravity-acp/brain/f68b71c9-5f2a-48e6-abce-04f5e2482fc4/scratch/shots/03-settings-landscape.png` | 「小游戏 -> 打开」位于设置弹窗内；Escape 正常关闭 |
| 小游戏大厅（横屏 / 减弱动态效果） | `C:/Users/ASUS/.t3/userdata/providers/antigravity/2512c4ff91797df2a11af5f94c896b6f045561c5629ab5e4a48d92f9b83712ea/antigravity-acp/brain/f68b71c9-5f2a-48e6-abce-04f5e2482fc4/scratch/shots/04-minigame-lobby-landscape.png`、`.../12-minigame-lobby-reduced-motion.png` | 主题一致，减弱动态效果下无残影；`__DEV__` 下展示故障演练假游戏 |
| 扫雷与顶栏「更多」菜单 | `C:/Users/ASUS/.t3/userdata/providers/antigravity/2512c4ff91797df2a11af5f94c896b6f045561c5629ab5e4a48d92f9b83712ea/antigravity-acp/brain/f68b71c9-5f2a-48e6-abce-04f5e2482fc4/scratch/shots/05-minigame-minesweeper-landscape.png`、`.../06-minigame-header-menu-landscape.png` | 发现菜单透字严重（SH-13）、标题含后缀与重复计时（SH-09） |
| 选角页（横屏 / 竖屏） | `C:/Users/ASUS/.t3/userdata/providers/antigravity/2512c4ff91797df2a11af5f94c896b6f045561c5629ab5e4a48d92f9b83712ea/antigravity-acp/brain/f68b71c9-5f2a-48e6-abce-04f5e2482fc4/scratch/shots/07-rolepick-landscape.png`、`.../10-rolepick-portrait.png` | 横竖屏排版完整，左下角无小游戏入口（SH-05） |
| 局内外壳（横屏 / 竖屏） | `C:/Users/ASUS/.t3/userdata/providers/antigravity/2512c4ff91797df2a11af5f94c896b6f045561c5629ab5e4a48d92f9b83712ea/antigravity-acp/brain/f68b71c9-5f2a-48e6-abce-04f5e2482fc4/scratch/shots/08-ingame-shell-landscape.png`、`.../11-ingame-shell-portrait.png` | 已抓取（使用 `parity=sL` 演示场景） |

> 统计汇总：**P0：0 条 / P1：5 条 / P2：6 条 / P3：3 条**（共 14 条，已全部附代码或截图证据）。

### 5.1 未覆盖部分（客观局限）
- **iOS 原生 PencilKit / `PKToolPicker`**：只能在源码层面审计手势拦截与降级逻辑，无法在网页端实测 Apple Pencil 书写、侧键切换与防误触手感。
- **iOS 原生 `T3NativeImageViewer` 与液态玻璃 `GlassView`**：网页端仅走 RN/CSS 回落实现。
- **真实触控板/双指捏合惯性与系统手势冲突**：Playwright 无头浏览器难以完整复现 iPadOS 多指捏合时序与边缘侧滑返回冲突，修复后需真机复验。
- **《请将我深埋》完整多平板联机演练**：本轮不碰本机 `5188` 后端，故多平板同步状态（「看没看过」跨平板同步）仅完成静态代码核对。
