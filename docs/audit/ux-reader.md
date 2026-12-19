# 平板端交互审计报告：角色本、手册、真相阅读器

> 只审不修。本文仅记录代码核对与隔离网页版走查发现，不修改产品代码，不包含任何剧本剧情内容。

- **审计范围**：角色本（单页 / 跨页 / 分屏草稿板 / 全屏放大 / 拆封条 / 页内笔记与截取）、流程手册、真相复盘阅读器。
- **审计方式**：
  1. 静态逐行核对 `apps/tablet-rn/src/` 与 iOS 原生模块 `apps/tablet-rn/modules/localdm-pencil-kit/ios/`。
  2. 在隔离端口 `18081` 启动 Expo Web（未触碰本机 `5188` / `8081`），使用本机 Chrome 无头模式对 **横屏 1180×820**、**竖屏 768×1024**、**减弱动态效果（reduced-motion）** 跑交互走查并截图。
  3. **走查数据说明**：独立 worktree 内无 `stories/请将我深埋` 且未起隔离 .NET 后端，`18081` 截图来自 `/?demo=1` 合成样例模式，仅用于验证布局、遮挡、显隐与点击链路；**实本《请将我深埋》真机渲染与 iOS 原生 PencilKit 物理压感未实测**，详见文末「未覆盖范围」。

---

## 一、交互清单表（元素 × 输入 × 状态 → 当前行为）

> **说明**：`Pencil`（`pointerType === STYLUS`）与手指（`TOUCH`）分开列出。未实现的输入标「无响应/忽略」。

### 1.1 角色本 / 手册 / 真相 — 单页与三页并排舞台（`ReaderScreen.tsx` / `ReaderView.tsx`）

| 可交互元素 | 输入类型 | 当前状态 | 当前行为 | 源码依据 |
| --- | --- | --- | --- | --- |
| 中心已拆封页 | 轻点（手指） | 单页、非分屏、滑动翻页 | 打开 `FullscreenReaderOverlay` 全屏阅读当前页 | `ReaderScreen.tsx:1487-1495`、`ReaderView.tsx:1770-1790` |
| 中心已拆封页 | 轻点（手指） | 单页、点击翻页模式（`flipMode='tap'`） | 点左/右边缘 28%–32% 翻页；点中间进入全屏 | `ReaderScreen.tsx:1478-1486`、`ReaderView.tsx:1765-1788` |
| 中心已拆封页 | 轻点（手指） | 横屏分屏（左书页 + 右个人黑板） | 在左半屏打开 `FullscreenReaderOverlay`，**未收起右侧黑板**；且在特定状态切换下右侧黑板被盖住/隐藏，露出了底层邻页（见 R-01、截图 `land-03-split-tap-left.png`） | `ReaderScreen.tsx:1628`、`ReaderScreen.tsx:3434-3438` |
| 中心已拆封页 | 轻点（Pencil） | 单页 / 分屏 | `attachStylusGuard` 拦截翻页与点击；原生端由 `PKCanvasView` 直接落墨并唤起 `PKToolPicker` | `ReaderScreen.tsx:96-107`、`ReaderScreen.tsx:1499-1505`、`LocalDmPencilKitModule.swift:928-933` |
| 中心已拆封页 | 左右滑动（手指） | 单指且未开手写笔 | 三页跟手平移翻页，越界橡皮筋回弹 | `ReaderScreen.tsx:983-1017` |
| 中心已拆封页 | 左右滑动（Pencil） | 单页 | `attachStylusGuard` 放行给画布书写，不触发翻页 | `ReaderScreen.tsx:96-107`、`ReaderScreen.tsx:985` |
| 舞台区域 | 双指捏合（手指，缩小 `<0.85`） | 单页 | 连续形变进入 `BookView` 双页跨页（`ReaderView` 独立舞台则切换 `layout='two'`） | `ReaderScreen.tsx:1077-1122`、`ReaderView.tsx:1100-1109` |
| 舞台区域 | 双指张开（手指，放大 `>1.10`） | 单页已拆封 | 触发 `expandSinglePage()` 进入全屏阅读 | `ReaderScreen.tsx:1066-1068`、`ReaderScreen.tsx:1113-1114` |
| 舞台区域 | 双指捏合（Pencil） | 任意 | `pointerType === STYLUS` 直接忽略 | `ReaderScreen.tsx:1084`、`ReaderScreen.tsx:1102` |
| 未拆封下一封页 | 长按（手指） | 单页 / `BookView` | 蓄力后溶解/特效拆封（`ReaderScreen` 用 `dur('sK.holdUnseal') / 2`，`ReaderView` 用 `unsealHoldMs`） | `ReaderScreen.tsx:2466-2514`、`ReaderView.tsx:396-412` |
| 未拆封下一封页 | 短轻点（手指） | 单页 / 跳页 | 弹 Toast「长按拆开第 N 页」或「先拆第 N 页」 | `ReaderScreen.tsx:1469-1476`、`ReaderView.tsx:1661-1669` |
| 侧露页（前/后页） | 轻点（手指） | 单页且三页并排 | 若已拆封则切换为当前页；未拆封弹提示 | `ReaderScreen.tsx:1495-1497`、`ReaderView.tsx:1756-1763` |
| 顶部工具胶囊（跳页/书签/截取/黑板/导出/笔/设置） | 轻点（手指/Pencil） | 局内阅读态 | 各自开关浮层/抽屉；分屏时浮在个人黑板顶栏上方（见 R-08） | `ReaderView.tsx:2585-2645`、`Frame.tsx:121-125` |
| 手册/真相顶部切换 Tab | 轻点（手指） | 手册模式且有真相 | 切换 `流程手册` / `真相复盘`；竖屏右侧被工具胶囊遮挡（见 R-05） | `ReaderView.tsx:2791-2812` |
| 底部页码点列 | 轻点 / 拖拽（手指） | 单页 / `BookView` | 跳到对应已拆封页；未拆封页触发抖动或提示 | `ReaderView.tsx:2769-2783`、`BookView.tsx:1022-1064` |
| 底部「一键拆封本阶段」按钮 | 轻点（手指） | 角色本未到达停读终点 | 批量拆封至当前停读边界（`displayEndPage`），不会越过边界 | `ReaderView.tsx:2715-2735`、`BookView.tsx:1577-1602` |
| 离线缩略条（`offlineStripShown`） | 轻点（手指） | 离线或重连 4s 瞬态 | 已缓存页切换页码；未缓存页左右抖动 | `ReaderScreen.tsx:1510-1575` |

### 1.2 双页跨页视图（`BookView.tsx`）

| 可交互元素 | 输入类型 | 当前状态 | 当前行为 | 源码依据 |
| --- | --- | --- | --- | --- |
| 左页 / 右页 | 轻点（手指） | 已拆封且非书写态 | 翻向前一对开 / 后一对开；到首/末页才调 `onZoomPage(单页)` | `BookView.tsx:1100-1135` |
| 左页 / 右页 | 长按（手指，250ms） | 未拆封页 | 若为 `opened + 1` 则请求拆封 | `BookView.tsx:1214-1219`、`BookView.tsx:1264-1269` |
| 左页 / 右页 | 书写（Pencil） | 角色本已拆封页 | 原生 `NativePencilCanvas` 落墨（`zoomEnabled={false}`），单页各自独立画布 | `BookView.tsx:194-215` |
| 整个跨页舞台 | 左右滑动（手指） | 未开画笔 | 双面 3D 翻页叶子翻动对开 | `BookView.tsx:954-1002` |
| 整个跨页舞台 | 双指张开（手指，`>1.15`） | 跨页态 | **不放大书页**，反而触发 `onExit()` 退出跨页回到单页 | `BookView.tsx:895-940` |
| 整个跨页舞台 | 双指捏合（手指，缩小） | 跨页态 | 无放大缩小功能，忽略 | `BookView.tsx:895-940` |
| 右上角「全屏放大」按钮 | 轻点（手指） | 跨页态 | 调 `onZoomPage(resolvedInkPage)`，**只放大左或右单页**，不是两页一整张 | `BookView.tsx:1487-1501` |
| 右上角「退出书页」按钮 | 轻点（手指） | 跨页态 | 退出跨页返回单页 | `BookView.tsx:1503-1511` |
| 底部页点拖拽条 | 按住拖拽（手指） | 跨页态 | 跟手切换对开，触及未拆封页时抖动 | `BookView.tsx:1022-1064` |

### 1.3 全屏阅读浮层（`FullscreenReaderOverlay` / `LocalDmPencilKitModule.swift`）

| 可交互元素 | 输入类型 | 当前状态 | 当前行为 | 源码依据 |
| --- | --- | --- | --- | --- |
| 全屏页面 | 双指捏合（手指） | 原生 PencilKit / JS 回落 | 1.0x–4.0x 缩放；`<=1.05` 弹回 1.0x；**一旦翻页或 `layoutContent` 尺寸/纵横比变化，强制复位回 1.0x** | `ReaderScreen.tsx:3140-3180`、`ReaderScreen.tsx:3071-3081`、`LocalDmPencilKitModule.swift:835`、`LocalDmPencilKitModule.swift:1278` |
| 全屏页面 | 双击（手指） | 原生 / JS 回落 | `>1.05` 回 1.0x；否则放大至 2.5x | `ReaderScreen.tsx:3270-3293`、`LocalDmPencilKitModule.swift:1066-1079` |
| 全屏页面 | 单指轻点（手指） | JS 回落且已放大（`scale>1.05`） | **直接调用 `resetZoomAll()` 弹回 1.0x**（而非仅显隐工具栏） | `ReaderScreen.tsx:3310-3316` |
| 全屏页面 | 单指轻点（手指） | 未放大、页内、支持书写 | 切换 `controlsVisible` 显隐顶栏；**无 3 秒自动淡出定时器** | `ReaderScreen.tsx:2962`、`ReaderScreen.tsx:3104-3106`、`ReaderScreen.tsx:3320-3323` |
| 全屏页面 | 单指轻点（手指） | 页外空白（非分屏） | 调用 `onClose()` 退出全屏 | `ReaderScreen.tsx:3323-3325`、`ReaderScreen.tsx:3415-3422` |
| 全屏页面 | 单指拖拽（手指） | 放大态（`scale>1.05`） | 平移看页；拖过边缘 `>60pt` 触发翻页 → **随即复位缩放为 1.0x** | `ReaderScreen.tsx:3222-3229`、`LocalDmPencilKitModule.swift:990-1009` |
| 全屏页面 | 单指垂直拖拽（手指） | 未放大且非手指书写 | 下滑超过 120pt 或速度 >850 关闭全屏 | `ReaderScreen.tsx:3233-3239`、`LocalDmPencilKitModule.swift:1080-1089` |
| 全屏页面 | 双指轻点 / 三指轻点（手指） | 支持书写 | 撤销 / 重做笔画 | `ReaderScreen.tsx:3343-3349`、`LocalDmPencilKitModule.swift:1090-1097` |
| 全屏页面 | Pencil 落笔 | 未拆封页以外 | 原生直接书写；**不触发翻页、不触发缩放、不关闭浮层** | `LocalDmPencilKitModule.swift:928-933` |
| 全屏顶栏左上角页码 | 只读展示 | 全屏态 | **裸文字 `第 N / M 页`，无胶囊底色** | `ReaderScreen.tsx:3763-3769` |
| 全屏顶栏关闭按钮 `×` | 轻点（手指） | **仅** `fingerActive || sealed || boardOpen` 时显示 | 常规单页全屏无 `×` 按钮 | `ReaderScreen.tsx:3917-3924` |

### 1.4 截取浮层、笔工具条、个人黑板、跳页网格、小游戏入口

| 可交互元素 | 输入类型 | 当前状态 | 当前行为 | 源码依据 |
| --- | --- | --- | --- | --- |
| 截取浮层选区（`ReaderCaptureOverlay`） | 单指拖拽（手指） | 截取激活态 | 通过 `PanResponder` 绘制/重设矩形选区框 | `ReaderCaptureOverlay.tsx:58-92` |
| 截取操作菜单（复制/贴到我的/贴到共享/问主持人/记笔记/取消） | 轻点（手指） | 选区可见 | 执行对应操作并收起截取层 | `ReaderCaptureOverlay.tsx:167-205` |
| 跳页网格弹窗 | 轻点已拆页 / 筛选Tab / 关闭× | 跳页打开 | 切换页码并关闭；未拆页抖动提示 | `ReaderView.tsx:2125-2320`、`ReaderScreen.tsx:2065-2255` |
| 个人黑板面板（`PersonalBoardPanel`） | 切换浏览/写字/橡皮/整理、笔色、清空 | 分屏打开 | 右侧半屏显示无限画布或列表 | `PersonalBoardPanel.tsx:120-260` |
| 笔工具条（`PenToolbar`） | 轻点工具/颜色/粗细/撤销/重做 | 非原生端打开笔工具 | 切换 JS 回落画笔参数 | `PenToolbar.tsx:120-210` |
| 小游戏入口 | 轻点（手指） | 大厅 / 等待页 | 左下角常驻文字按钮「小游戏」 | `LobbyScreen.tsx:168-184`、`WaitingScreen.tsx:119-135` |
| 小游戏入口 | 轻点（手指） | **局内（开局后）** | **无左下角常驻按钮**，仅在「阅读设置 → 小游戏 / 打开」内 | `ReadingSettingsModal.tsx:212-226`、`useTabletControls.ts:65-68`、`Shell.tsx:1364-1368` |

---

## 二、状态图

### 2.1 角色本视图模式状态机（含重复数据源与错误流转）

```mermaid
stateDiagram-v2
    [*] --> Single: 打开角色本 (readingLayout='orig')
    Single --> Spread: 双指捏合缩小 / 设置切双页\n(bookView=true & bookViewOpen=true & readingLayout='spread')
    Spread --> Single: 双指张开 / 点退出书页\n(无整张双页缩放!)
    Single --> Split: 点个人黑板按钮\n(personalBoardOpen=true)
    Spread --> Split: 打开个人黑板\n(ReaderView强制改orig并记ref)
    Split --> SplitFullscreen: 轻点左半书页\n(错误：未收起右侧黑板，露出底层邻页)
    SplitFullscreen --> Split: 点关闭×
    Single --> Fullscreen: 轻点中心页 / 双指张开
    Fullscreen --> FullscreenZoomed: 双指捏合 / 双击(2.5x)
    FullscreenZoomed --> Fullscreen: 翻页/切身份/layoutContent/JS单击\n(错误：强制复位1.0x!)
    Fullscreen --> Single: 点页外空白 / 下滑关闭\n(常规态无×按钮!)
    Spread --> Fullscreen: 点放大钮/首末页\n(错误：只放大左/右单页)
```

### 2.2 角色本单一数据源冲突与模式错误

- **重复存储的布局状态（4 份）**：
  1. `app.readingLayout`（`'orig' | 'fit' | 'spread'`，持久化到 Prefs，`appState.ts:4390`）
  2. `app.bookViewOpen`（布尔，内存态，`appState.ts:4417`）
  3. `ReaderScreen` 本地 `bookView`（`useState(app.bookViewOpen)`，`ReaderScreen.tsx:166`）
  4. `ReaderView` 的 `layout`（`'orig' | 'fit' | 'two'`，`ReaderPort.tsx:287-289`）
- **状态耦合缺陷**：`ReaderScreen` 与 `ReaderView` 同时各自拥有一套跳页弹窗（`ReaderScreen.tsx:2065` vs `ReaderView.tsx:2125`）、一套全屏浮层（`ReaderScreen.tsx:2962` vs `ReaderView.tsx:1824`）、一套笔工具栏（`PensBar` vs `PenToolbar`）。

---

## 三、问题清单

> 严重度：**P0** = 崩溃或数据丢失，**P1** = 主要任务走不通或严重误操作，**P2** = 明显别扭，**P3** = 细节。
> 统计：**P0：0 条 · P1：8 条 · P2：7 条 · P3：3 条（共 18 条）**。

| 编号 | 页面 | 问题一句话 | 违反规则 / 准则 | 严重度 | 证据 | 建议改法一句话 |
| --- | --- | --- | --- | --- | --- | --- |
| **R-01** | 角色本（分屏） | 分屏（左书页、右草稿板）轻点左页时，没有收起草稿板进入单页全屏，而是在左半屏开全屏并把右侧草稿板顶掉、露出底层第 5 页，形成错位伪跨页 | 已知问题 #1；系统状态可见；防止误操作 | **P1** | `ReaderScreen.tsx:1628`、`ReaderScreen.tsx:3434-3438`；截图 `land-03-split-tap-left.png` | 分屏轻点左页时先暂存 `restoreSplit=true` 并收起个人黑板，以整屏单页全屏打开；退出全屏时自动恢复分屏 |
| **R-02** | 角色本 / 手册（跨页） | 跨页时无法把两页当一整张缩放拖动：捏合张开直接退出跨页，点放大按钮或页面只放大左或右单页 | 已知问题 #3；双指捏合=缩放并保持倍数；用户控制 | **P1** | `BookView.tsx:895-940`、`BookView.tsx:1487-1501`、`ReaderView.tsx:1689-1706`；截图 `land-07-role-spread.png` | 给 `BookView` 与跨页容器增加统一缩放平移外层，将左右两页合为一整张一起缩放拖动 |
| **R-03** | 角色本 / 手册（全屏） | 全屏双指放大后，翻页、布局变化或轻微纵横比变动都会把缩放倍数强制重置回 `1.0x` | 已知问题 #4；双指捏合保持倍数；翻页保持倍数并从左上角开始 | **P1** | `LocalDmPencilKitModule.swift:835`、`LocalDmPencilKitModule.swift:1278`、`ReaderScreen.tsx:3071-3081` | 翻页与轻微尺寸抖动时保留 `zoomScale` 并把 `contentOffset` / `(tx, ty)` 归到新页左上角，仅双击或捏回时复位 |
| **R-04** | 角色本 / 手册（非原生全屏） | Web / Expo Go / Android 回落全屏放大后，**轻点一下页面**就直接调 `resetZoomAll()` 弹回 `1.0x` | 双击=恢复原大小；轻点=显隐工具栏；双指捏合不自动弹回 | **P1** | `ReaderScreen.tsx:3310-3316` | 删除 `scale > 1.05` 时单击即 `resetZoomAll()` 的分支，放大态单击仅显隐顶栏胶囊 |
| **R-05** | 手册 / 真相（竖屏） | 竖屏（768×1024）顶部居中的「流程手册 / 真相复盘」Tab 与右上角工具胶囊严重重叠，直接遮住「真相复盘」标签 | 系统状态可见；手册/真相随时开放；可点暗示 | **P1** | `ReaderView.tsx:2791-2812`；截图 `port-02-manual.png` | 竖屏将「流程手册 / 真相复盘」下移至顶栏下方独立一行，或按两侧实测宽度自动收缩留白 |
| **R-06** | 角色本 / 手册（全屏） | 全屏左上角页码 `第 N / M 页` 为无背景裸文字，右侧按钮为分散半透明圆钮，且没有「3 秒不碰淡出、轻点再出」逻辑 | 已知问题 #2；系统状态可见（对比度）；渐进披露 | **P1** | `ReaderScreen.tsx:3763-3769`、`ReaderScreen.tsx:2962`、`ReaderScreen.tsx:3104-3106`；截图 `land-04-role-fullscreen.png`、`land-05-role-fullscreen-after-3s.png` | 全屏顶栏合为一颗不透明深色胶囊包裹页码与按钮，挂 3 秒空闲淡出定时器，轻点再出现 |
| **R-07** | 角色本 / 手册（全屏） | 常规单页全屏（非分屏、非手指书写、非未拆封）隐藏了关闭按钮 `×`，不熟悉手势的网页或新玩家找不到显式退出入口 | 用户控制与自由；可点暗示 | **P1** | `ReaderScreen.tsx:3917-3924`；截图 `land-04-role-fullscreen.png` | 在全屏顶栏胶囊最右侧常驻关闭按钮 `×`（随胶囊 3 秒淡出、轻点再出） |
| **R-08** | 角色本（分屏） | 横屏分屏打开右侧个人黑板时，`Frame` 右上角工具胶囊与个人黑板自有工具条上下紧贴并压在黑板画布上方，视觉混乱易误触 | 系统状态可见；一致性；降低交互成本 | **P1** | `PersonalBoardPanel.tsx:120`、`Frame.tsx:121-125`；截图 `land-02-role-split-board.png`、`reduced-02-role-split.png` | 分屏时让 `Frame` 顶栏工具胶囊限制在左半屏或与个人黑板工具栏合并收口，禁止双层顶栏叠放 |
| **R-09** | 角色本（全局状态） | 跨页/布局状态被重复存成 4 份（`app.readingLayout`、`app.bookViewOpen`、`ReaderScreen.bookView`、`ReaderView.layout`），容易互相覆盖失步 | 单一数据源原则；模式一致性 | **P2** | `appState.ts:4390`、`appState.ts:4417`、`ReaderScreen.tsx:166`、`ReaderPort.tsx:287-289` | 收敛为 `app.readingLayout` 单一状态源，移除 `bookViewOpen` 与组件内镜像 state |
| **R-10** | 局内全局 / 阅读设置 | 开局后左下角没有常驻「小游戏」入口，仅藏在「设置 → 小游戏 / 打开」里；**注意**：与 12-19 `补稿-平板卡片与小游戏.md` 第 6 节冲突 | 已知问题 #5（vs 12-19 补稿第 6 节冲突）；可发现性 | **P2** | `ReadingSettingsModal.tsx:212-226`、`useTabletControls.ts:65-68`、`LobbyScreen.tsx:168-184`；截图 `land-10-settings-minigame.png` | 请用户最终确认采用「左下角常驻」还是「设置内入口」；若按本次审计标准，则在局内左下角常驻统一入口并同步更新补稿 |
| **R-11** | 角色本（全屏） | 全屏页码显示 `第 4 / 5 页`（分母用已拆封页数 `maxPage`），与纸面页脚/单页视图的总页数 `4 / 12` 不一致 | 一致性；系统状态可见 | **P2** | `ReaderScreen.tsx:3767`；截图 `land-04-role-fullscreen.png` | 统一页码分母为总页数 `totalPages`（未拆封进度用「已拆封」单独说明，勿改分母） |
| **R-12** | 角色本 / 手册（`ReaderView`） | `ReaderView` 双页布局分支（`layout === 'two'`）给 `DeckLeafSlot` 传了整屏宽 `w` 而非 `readerPaneWidth`，且点击单页只进入单页放大 | 跨页一致性；响应式布局 | **P2** | `ReaderView.tsx:1689-1706` | `layout === 'two'` 改为使用 `readerPaneWidth` 并支持双页整张缩放 |
| **R-13** | 角色本 / 手册 | `ReaderScreen` 与 `ReaderView` 并存两套跳页弹窗、两套全屏浮层和两套笔工具条，长按拆封时长与提示语不统一（`holdUnseal / 2` vs `unsealHoldMs`） | 一致性；减少维护与心智负担 | **P2** | `ReaderScreen.tsx:2065`、`ReaderView.tsx:2125`、`ReaderScreen.tsx:2466`、`ReaderView.tsx:396` | 统一收敛到一套跳页、一套全屏、一套笔工具条和同一拆封时长常量 |
| **R-14** | 真相复盘（横屏） | 从「流程手册」切到「真相复盘」后，底部瞬态页码胶囊 `1 / 6` 落在页面底部居中位置，压住正文末行 | 系统状态可见；无遮挡阅读 | **P2** | `ReaderView.tsx:2750-2765`；截图 `land-09-truth.png` | 将瞬态页码胶囊上移/下沉至页面外沿安全区（或与底部页点条同行），避免覆盖扫描页正文 |
| **R-15** | 角色本 / 手册（笔记入口） | 角色本有 `personalBoard` 时强制禁用 `notesOpen`（右侧文字笔记抽屉），导致同一「笔记/黑板」图标在不同模式下打开完全不同的交互模型 | 一致性；可预期性 | **P2** | `ReaderView.tsx:788-790`、`ReaderView.tsx:2616-2633` | 统一图标与文案语义（草稿板 vs 文字笔记抽屉），并在切换时给出清晰入口 |
| **R-16** | 角色本（减弱动态效果） | 开启减弱动态效果后，`BookView` 抖动动画 `triggerShake` 及部分 `withSpring` 复位未统一读取 `reducedMotion` | 无障碍（减弱动态效果） | **P3** | `BookView.tsx:860-868`、`ReaderScreen.tsx:3108-3116` | 所有位移/抖动/弹性动画统一走 `reducedMotion` 短路分支 |
| **R-17** | 角色本 / 跨页 | `attachStylusGuard` 在 `ReaderScreen.tsx` 与 `BookView.tsx` 各复制了一份，缺乏共享工具函数 | 代码一致性；手势守卫统一 | **P3** | `ReaderScreen.tsx:96-107`、`BookView.tsx:55-68` | 抽离为统一的共享手势守卫工具函数并在两处复用 |
| **R-18** | 角色本（截取浮层） | `ReaderCaptureOverlay` 使用 `PanResponder` 与外层 GestureHandler 混用，首次打开无交互引导提示，点空白不会自动取消 | 手势统一；点空白收起浮层；可点暗示 | **P3** | `ReaderCaptureOverlay.tsx:58-92` | 改用 GestureHandler 手势，支持点选区外空白退出截取 |

---

## 四、截图证据清单（树外 Scratch 目录）

- `C:\Users\ASUS\.t3\userdata\providers\antigravity\2512c4ff91797df2a11af5f94c896b6f045561c5629ab5e4a48d92f9b83712ea\antigravity-acp\brain\a58afafe-84a1-4b21-9a0d-b72c1b55560b\scratch\reader-audit\land-01-role-single.png` — 横屏角色本单页
- `C:\Users\ASUS\.t3\userdata\providers\antigravity\2512c4ff91797df2a11af5f94c896b6f045561c5629ab5e4a48d92f9b83712ea\antigravity-acp\brain\a58afafe-84a1-4b21-9a0d-b72c1b55560b\scratch\reader-audit\land-02-role-split-board.png` — 横屏分屏（左书页 + 右个人黑板，顶栏双层叠放）
- `C:\Users\ASUS\.t3\userdata\providers\antigravity\2512c4ff91797df2a11af5f94c896b6f045561c5629ab5e4a48d92f9b83712ea\antigravity-acp\brain\a58afafe-84a1-4b21-9a0d-b72c1b55560b\scratch\reader-audit\land-03-split-tap-left.png` — 横屏分屏轻点左页后的错位结果（R-01）
- `C:\Users\ASUS\.t3\userdata\providers\antigravity\2512c4ff91797df2a11af5f94c896b6f045561c5629ab5e4a48d92f9b83712ea\antigravity-acp\brain\a58afafe-84a1-4b21-9a0d-b72c1b55560b\scratch\reader-audit\land-04-role-fullscreen.png` — 横屏单页全屏（裸页码、无关闭×、分散圆钮）
- `C:\Users\ASUS\.t3\userdata\providers\antigravity\2512c4ff91797df2a11af5f94c896b6f045561c5629ab5e4a48d92f9b83712ea\antigravity-acp\brain\a58afafe-84a1-4b21-9a0d-b72c1b55560b\scratch\reader-audit\land-05-role-fullscreen-after-3s.png` — 全屏等待 3.3s 后顶栏未淡出（R-06）
- `C:\Users\ASUS\.t3\userdata\providers\antigravity\2512c4ff91797df2a11af5f94c896b6f045561c5629ab5e4a48d92f9b83712ea\antigravity-acp\brain\a58afafe-84a1-4b21-9a0d-b72c1b55560b\scratch\reader-audit\land-06-role-jump.png` — 横屏跳页网格
- `C:\Users\ASUS\.t3\userdata\providers\antigravity\2512c4ff91797df2a11af5f94c896b6f045561c5629ab5e4a48d92f9b83712ea\antigravity-acp\brain\a58afafe-84a1-4b21-9a0d-b72c1b55560b\scratch\reader-audit\land-07-role-spread.png` — 横屏双页跨页（无整张缩放入口）
- `C:\Users\ASUS\.t3\userdata\providers\antigravity\2512c4ff91797df2a11af5f94c896b6f045561c5629ab5e4a48d92f9b83712ea\antigravity-acp\brain\a58afafe-84a1-4b21-9a0d-b72c1b55560b\scratch\reader-audit\land-08-manual.png` — 横屏流程手册
- `C:\Users\ASUS\.t3\userdata\providers\antigravity\2512c4ff91797df2a11af5f94c896b6f045561c5629ab5e4a48d92f9b83712ea\antigravity-acp\brain\a58afafe-84a1-4b21-9a0d-b72c1b55560b\scratch\reader-audit\land-09-truth.png` — 横屏真相复盘（瞬态页码胶囊遮挡正文末行）
- `C:\Users\ASUS\.t3\userdata\providers\antigravity\2512c4ff91797df2a11af5f94c896b6f045561c5629ab5e4a48d92f9b83712ea\antigravity-acp\brain\a58afafe-84a1-4b21-9a0d-b72c1b55560b\scratch\reader-audit\land-10-settings-minigame.png` — 阅读设置内的小游戏入口
- `C:\Users\ASUS\.t3\userdata\providers\antigravity\2512c4ff91797df2a11af5f94c896b6f045561c5629ab5e4a48d92f9b83712ea\antigravity-acp\brain\a58afafe-84a1-4b21-9a0d-b72c1b55560b\scratch\reader-audit\port-01-role-single.png` — 竖屏角色本单页
- `C:\Users\ASUS\.t3\userdata\providers\antigravity\2512c4ff91797df2a11af5f94c896b6f045561c5629ab5e4a48d92f9b83712ea\antigravity-acp\brain\a58afafe-84a1-4b21-9a0d-b72c1b55560b\scratch\reader-audit\port-02-manual.png` — 竖屏手册（顶部 Tab 被右上角工具胶囊严重遮挡）
- `C:\Users\ASUS\.t3\userdata\providers\antigravity\2512c4ff91797df2a11af5f94c896b6f045561c5629ab5e4a48d92f9b83712ea\antigravity-acp\brain\a58afafe-84a1-4b21-9a0d-b72c1b55560b\scratch\reader-audit\reduced-01-role-single.png` — 减弱动态效果单页
- `C:\Users\ASUS\.t3\userdata\providers\antigravity\2512c4ff91797df2a11af5f94c896b6f045561c5629ab5e4a48d92f9b83712ea\antigravity-acp\brain\a58afafe-84a1-4b21-9a0d-b72c1b55560b\scratch\reader-audit\reduced-02-role-split.png` — 减弱动态效果分屏

---

## 五、未覆盖范围

1. **iOS 原生 PencilKit / `PKToolPicker` / `UIScrollView` 真实手感**：只能在 `LocalDmPencilKitModule.swift` 中做源码审计，无法在网页版 Chrome 中实际触发 Apple Pencil 压感、悬停、双指撤销/三指重做及原生回弹阻尼。
2. **真实剧本《请将我深埋》后端全链路**：本 worktree 无已导入剧本包且未启动隔离 .NET 后端（未触碰 `5188`），网页走查基于 `/?demo=1` 合成样例页面；真实扫描页亮/暗背景下的对比度、停读点阶段批量拆封接口回包及离线缓存缺失态仍需在带实本的 iPad 真机或隔离 SIL 全栈环境复验。
3. **iOS 26 原生 `GlassView` 液态玻璃通透度**：网页版回落为 `BlurView` / CSS `backdrop-filter`，真机亮页背景下的实际可读性可能比截图更差。
