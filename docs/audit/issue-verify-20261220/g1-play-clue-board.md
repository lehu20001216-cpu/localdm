# 12-19 试玩问题核查报告（g1：游玩、线索与黑板）

> 历史快照：2026-12-20 在 HEAD 11652572 上的核查记录，文件行号以当时为准。

> 核查基准：仓库 `D:\2\dev\dm`，实际 HEAD `11652572`（提示词基线 `24b8edff`，期间仅有主持稿与脚本微调提交）。只核查，未修改产品代码，未提交。
> 设备区分：**小野可可** = 设备 `ae79f0`（**Expo Go 开发版**，走 JS 回退路径，无原生 `LocalDmBoardCanvas` / `LocalDmImageViewer`）；**藤原子蛟** = 设备 `9334a1`（**安装版「绘合 Paletale」**，走原生 Swift 模块路径）。
> iPad 崩溃报告：`pwsh -File scripts/ipad-device.ps1 crashes` 拉取失败（未检测到 Apple Mobile Device Service / `Failed to connect to usbmuxd socket`），详见 `logs-excerpt.md`。

| 编号 | 原话 | 结论 | 证据 | 记录时间/设备 | 说明 |
|---|---|---|---|---|---|
| B1 | 个人黑板没法写字 | 已证实 | `p05-2046-藤原子蛟-个人黑板空白.jpg`；`logs-excerpt.md`（`L389-393`）；`PersonalBoardPanel.tsx:202`；`appState.ts:650`；`ReaderPort.tsx:477`；`LocalDmBoardCanvasModule.swift:729` | `12-19 20:46` 藤原子蛟（安装版 / `9334a1`）；前 1 分钟 `20:45:34~20:45:57` 同设备共享白板有 5 条正常画笔/删笔记录 | **真 bug / 交互缺陷**：照片 `p05` 显示安装版黑板「我的」页全空，左上角仅「手写速写 / 清空」且无手指书写开关。代码路径：`appState.ts` 默认 `fingerWriting = false` → `ReaderPort.tsx` 传给 `allowFingerDrawing` → 原生 `LocalDmBoardCanvas` 设为 `.pencilOnly`。同机共享白板能写，说明问题集中在个人黑板路径（默认仅笔写且无切换入口）。 |
| B2 | 线索放大后卡住，19 页翻不动 | 已证实但现象不同 | `p12-2214-藤原子蛟-卡在第19页.jpg`；`logs-excerpt.md`（`run-20261219.log:375`）；`ReaderScreen.tsx:763` | `12-19 22:14` 藤原子蛟（安装版 / `9334a1`）；1 分钟后 `22:15:06` 该设备再次记录 `首次加入 状态=Joined` | **不是线索看图器，而是角色本放大态**：照片 `p12` 画面为角色本全屏批注器（黑底、右上角铅笔图标），停在「第 19 页 · 长按拆封本页」占位页。角色本明确不走 `LocalDmImageViewer`（见 `ReaderScreen.tsx:763`）。1 分钟后设备重新加入，符合卡住后重开应用的时间线。 |
| B3 | 平板上没法点击「同意推进环节」 | 已证实但现象不同 | `p10-PC-推进提议同意按钮.jpg`；`p06-2046-藤原子蛟-主持提议播放音频与按住推进.jpg`；`logs-excerpt.md`（`L39/L48/L52`）；`TalkScreen.tsx:296-304` | `p06` `12-19 20:46` 藤原子蛟（安装版 / `9334a1`）；`p10` `12-19 晚` PC 主持台；主持台 3 次「强制跳过检查点」（`21:33:48`、`02:30:10`、`03:36:54`） | **功能有但位置和名称不同**：「同意 / 不用」提议条（`p10`）在 **PC 主持台**上，不在平板上。平板端（`p06`）底部对应控件是管理员专属的「按住推进」（`FloatingProposalBar`），且全仓 `git grep "同意推进"` 为 0 命中。此外代码 `TalkScreen.tsx:296` 在存在未处理 `hasPendingCorrection` 提议时会隐藏平板推进条。 |
| B4 | 线索不知道为什么又跑到下载页 | 已证实但现象不同 | `p01-1643-小野可可-角色本中间页空白.jpg`；`p02-1721-小野可可-离线阅读-第5至8页未下载.jpg`；`p14-2339-藤原子蛟-角色本中间页空白.jpg`；`logs-excerpt.md`（`run-20261219.log:375`）；`route.ts:85-92`；`appState.ts:5256` | `p01` `12-19 16:43` 小野可可（Expo Go）；`p02` `12-19 17:21` 小野可可（Expo Go）；`p14` `12-19 23:39` 藤原子蛟（安装版）；`22:15:06` `9334a1` 重新 `首次加入` | **两台端（Expo Go 与安装版）均证实缺页/空白**：`p01/p14` 均拍到角色本中间页整页空白，`p02` 显示「离线阅读中」且第 5–8 页为虚线框（未下载）。这说明缓存未完成/页面未就绪是跨端共性问题，且 `route.ts` 在 `!cacheComplete && !downloadSkipped && !downloadDisabled` 时会切回 `'downloading'`（提交 `3b43c603` 禁用了下载完成前跳过）。照片未直接拍到「从线索跳入下载页」那一帧。 |
| C5 | 线索放大之后底下还有叠层 | 已证实但现象不同 | `p11-2152-藤原子蛟-放大后底下叠层.jpg`；`ReaderScreen.tsx:763`；`FullscreenCardViewer.tsx:633-656` | `12-19 21:52` 藤原子蛟（安装版 / `9334a1`） | **叠层现象已证实，但发生在角色本放大态**：照片 `p11` 显示放大后的页面背后明显露出另一张页面的上沿/灰边，画面左上为时间状态栏、右下为笔图标，属于**角色本全屏放大态**而非线索卡看图器。附注：线索看图器 `FullscreenCardViewer.tsx` 代码上也存在全透明 `<Modal transparent>` + `backgroundColor: 'transparent'` 风险，属独立一处。 |
| D1 | 线索没法按照顺序排列 | 需要真机 | `clueBindings.ts:5-49`；`CardsScreen.tsx:67` | 记录里找不到；无对应现场照片 | **功能缺失（缺实玩截图）**：`orderCards` 组内未按 `sourceOrder` 排序，只将含「秘密」的卡移至组尾；组间仅按 `groupSortOrder` / `clueGroupFlowRank` 自动排序；线索页无用户可切换的排序控件。 |
| D2 | 搜索线索 1-6 是专属某人的，但没标记属于谁；「解锁手机」线索也是 | 已证实 | `p09-2105-藤原子蛟-解锁手机卡-问主持人.jpg`；`clue-owners-meta.md`；`logs-excerpt.md`（`L152-154, L357-368, L420-451`）；`models.ts:21-40` | `p09` `12-19 21:05` 藤原子蛟（安装版 / `9334a1`）；查卡记录 `19:58:47~21:17:30` | **四重实证（真 bug，双层原因）**：照片 `p09` 顶部仅显示「解锁手机 编号3 · 69/90」，不标归属角色。核查剧本包 `pkg-37327a10beae-1.json`：① `搜索结果-1~6` 本身无 `RecipientRoleId`（`RequiresGrant=False`）；② `手机解锁后-1~6` 全部绑定 `RecipientRoleId`（分别归属小野可可/森田木果/藤原子蛟/酒井艺/高木折浩/高海敏）且 `RequiresGrant=True`，但平板端 `ClueCard` 未定义该字段、`apps/tablet-rn/src/` 全文 `RecipientRoleId` 0 命中。 |
| D3 | 「应急主持」下面的线索区不知道是干啥的 | 已证实但现象不同 | `p08-PC-语音不可用-应急主持已锁定.jpg`；`ProductionShell.tsx:6196-6239`；`ProductionShell.tsx:6304-6310` | `p08` `12-19 晚` PC 主持台 | **功能有但缺可见标题导致误解**：照片 `p08` 右侧「应急主持已锁定」下方有一叠线索卡缩略图，无任何可见文字标签。代码对应 `ProductionShell.tsx:6304-6310` 的 `released`（**已公开的线索**，最多最近 9 张），仅靠 `aria-label` 与 `title` 说明，不是应急主持子区。 |

## 同源核实

1. **B1 与 iPad 原生画板（`LocalDmBoardCanvasModule.swift`、`TimelineStrokeSurface.tsx`）**
   - **同源（默认仅笔写策略一致）**：两者都受 `allowFingerDrawing` 控制且默认走 `pencilOnly` / 仅 `stylus` 落笔（`LocalDmBoardCanvasModule.swift:729`、`TimelineStrokeSurface.tsx:149-156`、`TimelineScreen.tsx:2407`）。
   - **安装版与 Expo Go 分流**：藤原子蛟（`p05`，安装版）走原生 `LocalDmBoardCanvas` 路径；小野可可（Expo Go）走 JS 回退路径。但藤原子蛟同机 `20:45` 在共享白板有 5 条正常画笔记录，个人黑板却默认 `fingerWriting = false` 且 `PersonalBoardPanel.tsx` 无手指书写切换开关，因此更需排查个人黑板的开关缺失与 `allowFingerDrawing` 传参。

2. **B4 与 iPad 全屏看图器读图失败（`LocalDmImageViewerModule.swift`）或线索缓存丢失**
   - **与 `LocalDmImageViewerModule.swift` 无关**：该原生模块（`LocalDmImageViewerModule.swift:208`）读图失败仅静默返回 `nil`，不会触发路由跳转；且照片 `p01/p02`（Expo Go，无原生看图器）与 `p14`（安装版）**同时**拍到了角色本缺页/空白与未下载虚线框。
   - **与下载/缓存状态机及重连同源**：`route.ts:85-92` 在 `!cacheComplete && !downloadSkipped && !downloadDisabled` 且 `(readerCacheAvailable || readerCachePending)` 时切回 `'downloading'`；日志证实设备 `9334a1` 在 `22:15:06` 再次 `首次加入`。

3. **C5 与 B2 是否同一个看图器问题**
   - **均指向同一块区域——但不是线索看图器，而是「角色本全屏放大/批注视图」（`ReaderScreen.tsx:763`）**：
     - `p11`（C5）拍到放大页面背后露出另一页上沿；
     - `p12`（B2）拍到放大后停在「第 19 页 · 长按拆封本页」占位页；
     - 两者都发生在安装版 `9334a1` 上，**都不走** `LocalDmImageViewerModule.swift`（角色本全屏不调用纯看图器）或线索卡 `FullscreenCardViewer.tsx`。
   - **附注**：线索卡 `FullscreenCardViewer.tsx` 代码上另存在两处独立隐患（`<Modal transparent>` 透明遮罩、放大态 `pan` 不翻页），建议与角色本全屏放大器分开核修。
