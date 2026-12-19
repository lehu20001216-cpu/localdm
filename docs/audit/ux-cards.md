# 平板端交互审计报告：线索、对话、私聊（ux-cards）

> **审计范围**：线索页（列表/筛选/搜索/扇形与网格/放大 `ClueZoom`/并排 `ClueCompare`/全屏卡片查看器 `FullscreenCardViewer`/更多菜单/相关记录抽屉）、对话（`TalkView`/`ChatCore`）、私聊（`WhisperView`/`ChatCore`），含消息长按菜单、带卡发言、@提及；并收进任务书指定的 5 条已知问题及同类排查。
> **原则**：只审不修，不写剧情内容，仅写页码/控件名；所有结论均附 `文件:行` 或树外截图绝对路径。

---

## 一、交互清单表（代码证据，Pencil 与手指分开列）

> **说明**：本范围内（线索、对话、私聊）均未挂载 PencilKit 原生画布，`PointerType.STYLUS` 未做特殊分流；**Pencil** 与 **手指** 在代码层面走同一条 RN `GestureDetector` / `Pressable` 指针链（与阅读器 `ReaderView.tsx:1233-1435` 的明确区分不同）。

| 页面/组件 | 可交互元素 | 轻点 | 长按 | 双击 | 拖动 | 双指捏合 | Pencil（实测/代码） | 手指（代码） | 当前状态与来源 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 线索页 (`CluesView.tsx`) | 已看筛选 `Tabs` / 已收藏按钮 (`cards-read`, `cards-filter-bookmarked`) | 切换筛选并按条件自动跳转首个命中组 | 无 | 无 | 无 | 无 | 同手指 | 触发 `onPress` | `CluesView.tsx:214-224` |
| 线索页 | 搜索框 (`cards-search-input`) / 清空 (`cards-search-close`) | 聚焦输入 / 清空并收键盘 | 系统菜单 | 系统选词 | 无 | 无 | 同手指 | 聚焦/点击 | `CluesView.tsx:225-232` |
| 线索页 | 布局切换 (`cards-layout-btn`) | 在扇形(`fan`)与网格(`grid`)间切换并持久化 | 无 | 无 | 无 | 无 | 同手指 | 触发 `onPress` | `CluesView.tsx:266-269`, `CardsScreen.tsx:52-63` |
| 线索页（扇形） | 扇形舞台 (`cards-fan-stage`) | 点卡片打开 `ClueZoom` 或进入并排第二步 | 无 | 无 | 静态扇形水平 >46px 切组；滑动扇形带惯性拨动、超边界 ±90px 切组 | 无 | 同手指 | `Gesture.Pan` | `CluesView.tsx:318-375` |
| 线索页（扇形） | 组名横条 (`cards-toc-*`) | 选中该组并居中滚动 | 无 | 无 | 横向滚动 | 无 | 同手指 | `ScrollView` + `onPress` | `CluesView.tsx:411-443` |
| 线索页（网格） | 网格滚动区 (`cards-grid`) | 点卡片打开 `ClueZoom` 或并排第二步 | 无 | 无 | 纵向滚动，惯性结束更新当前高亮组 | **仅在 `onEnd` 结算缩放倍数** `[0.75, 1.8]`，捏合过程无实时反馈 | 同手指 | `Gesture.Pinch` + `ScrollView` | `CluesView.tsx:450-482` |
| 线索放大 (`ClueZoom.tsx`) | 大卡舞台 | **未放大**：卡内=翻面，卡外=关闭/收浮层；**放大中（>1.02）**：轻点任意处**直接回原大小**（`home()`）而非翻面或关浮层 | 无 | 卡内切换 1× / 2×（动画无跟随指针焦点） | **未放大**：垂直拖 >120px 或速度 >850 关闭，水平拖翻张；**放大中**：单指平移，`onEnd` 忽略 | 缩放 `[0.8, 4]`，`<=1.02` 自动回弹 `1×` | 同手指 | `Simultaneous(pinch, pan, Exclusive(doubleTap, tap))` | `ClueZoom.tsx:252-313` |
| 线索放大 | 换张 (`clue-zoom-prev`/`next`) | 切到上一张/下一张，**同时强行重置缩放为 1×、旋转为 0°** | 无 | 无 | 同上 | 无 | 同手指 | `onPress` | `ClueZoom.tsx:183-196`, `CardActionBar.tsx:315-324` |
| 线索放大 | 翻面 / 已看过 (`clue-zoom-flip`, `cards-focus-seen-btn`) | 翻面 / 切换已看过 | 无 | 无 | 无 | 无 | 同手指 | `onPress` | `ClueZoom.tsx:504-530` |
| 线索放大 | 问主持人 / 给某某看 / 更多 | 关大图跳公聊附卡 `@主持人` / 弹出单行角色浮层 / 弹出竖排菜单 | 无 | 无 | 角色浮层横向滚动 | 无 | 同手指 | `onPress` | `CardActionBar.tsx:188-281`, `CardActionBar.tsx:365-432` |
| 线索放大（已收回态） | 已收回卡片 (`viewer-recalled-state`) | 禁翻面/禁问主持人/禁给某某看，仅保留已看过与相关记录 | 无 | 无 | 无 | 同上 | 同手指 | 显示占位卡 | `ClueZoom.tsx:459-476`, `CardActionBar.tsx:365-412` |
| 相关记录抽屉 (`CardRelatedRecordsSheet.tsx`) | 抽屉容器与消息/笔记输入 | 点消息跳转公聊/私聊；点「记下」新增笔记 | 无 | 无 | 右滑（`dx > 64` 或 `vx > 0.65`）关闭 | 无 | 同手指 | `PanResponder` | `CardRelatedRecordsSheet.tsx:68-80`, `148-262` |
| 并排对比 (`ClueCompare` / `Pane`) | 单卡区域 (`comparison-panes`) | **未放大**：翻面；**放大中（>1）**：轻点直接缩回 1× | 无 | **无双击缩放** | **未放大**：无；**放大中**：单指平移 | 缩放 `[1, 4]`，`onFinalize` 同步状态 | 同手指 | `Simultaneous(pinch, pan, tap)` | `ClueZoom.tsx:788-856` |
| 并排对比 | 底部操作 (`clue-compare-close` / 缩放加减按钮) | 换一张 / 退出 / 放大 / 缩小 / 重置（**保留了补稿要求去掉的缩放按钮**） | 无 | 无 | 无 | 无 | 同手指 | `onPress` | `ClueZoom.tsx:722-730`, `849-875` |
| 全屏卡片查看器 (`FullscreenCardViewer.tsx`) | 卡片舞台（旧版/备用入口） | 未放大：卡内翻面/卡外关闭；放大中：轻点直接缩回 1× | **长按 420ms 也会翻面**（与“长按=菜单”冲突） | 卡内切换 1× / 2× | 未放大：上下拖走关闭 / 左右换卡；放大中：平移 | `[1, 4]`，`<=1.02` 回弹 1× | 同手指 | `Simultaneous(pinch, pan, Exclusive(longPress, doubleTap, tap))` | `FullscreenCardViewer.tsx:321-458` |
| 公开线索扇形画廊 (`ClueFanGallery.tsx`) | 卡片/正反面切换/背景 | 点卡开 `ClueZoom`；切正反面；点空白关 | 无 | 无 | 超过 8 张横向滑动 | 无 | 同手指 | `Gesture.Pan` + `Pressable` | `ClueFanGallery.tsx:58-246` |
| 对话 / 私聊 (`ChatCore.tsx`) | 消息气泡正文 (`chat-msg-text-body-*`) | 无（内嵌线索链接可轻点跳大图） | **380ms 弹出长按菜单**（追问 · 回复 · 记下） | 无 | 列表滚动 | 无 | 同手指 | `Pressable delayLongPress=380` | `ChatCore.tsx:1645-1673`, `1841-1865` |
| 对话 (`ChatCore.tsx`) | 头像 (`talk-host-avatar` / 玩家头像) | 自己/主持换头像 | **长按插入 `@角色名`**（仅公聊） | 无 | 无 | 无 | 同手指 | `ChatAvatarButton` | `ChatCore.tsx:1549-1556`, `1796-1803` |
| 对话 / 私聊 (`ChatCore.tsx`) | 输入栏（`@主持人`、附卡、语音、发送、`+`、要提示） | 插入提及 / 弹附卡抽屉 / 录音 / 发送 / 开更多菜单 / 开提示弹窗 | 长按已附缩略卡打开单卡预览 | 无 | 附卡抽屉内横向滑选 | 无 | 同手指 | `onPress` / `onLongPress` | `ChatCore.tsx:860-1002`, `1150-1370` |
| 消息长按菜单 (`MessageBodyMenu.tsx`) | 「追问 / 回复 / 记下」按钮 | 预填输入框 / 写入笔记并关闭 | 无 | 无 | 无 | 无 | 同手指 | `ActionPressable` | `MessageBodyMenu.tsx:135-190` |
| 对话 / 私聊 | 回到最新 (`chat-back-latest`) / 主持推进条 (`proposal-confirm-btn`) | 平滑回到底部 / 管理员长按推进 | 按住推进 (`HoldRingInline`) | 无 | 无 | 无 | 同手指 | `V2Pressable` / `HoldRingInline` | `ChatCore.tsx:680-780` |
| 阅读器（已知问题核对） | 分屏/全屏书页与跨页 (`ReaderView.tsx`) | 见问题清单 `UX-K1`–`UX-K4` | — | 1× / 2.5× | 翻页/平移 | 捏合缩放/进跨页 | 排除 stylus | `Gesture.Pinch` / `Pan` | `ReaderView.tsx:1080-1470` |
| 大厅/局内小游戏入口（已知问题核对） | 「小游戏」按钮 | 大厅/等待页左下角文字按钮；局内仅藏在「设置」弹窗内 | — | — | — | — | 同手指 | `onPress` | `LobbyScreen.tsx:168-184`, `ReadingSettingsModal.tsx:213-216` |

---

## 二、状态图与结构性隐患

### 1. 线索页与看图器状态图

```mermaid
stateDiagram-v2
    [*] --> 扇形浏览: layout = 'fan'
    [*] --> 网格浏览: layout = 'grid'
    扇形浏览 --> 网格浏览: 轻点布局按钮
    网格浏览 --> 扇形浏览: 轻点布局按钮
    扇形浏览 --> 放大查看: 轻点卡片 (ClueZoom)
    网格浏览 --> 放大查看: 轻点卡片 (ClueZoom)
    放大查看 --> 放大且缩放中: 双指捏合 / 双击 / Ctrl+滚轮
    放大且缩放中 --> 放大查看: 轻点任意处 / 双击 / 捏回<=1.02
    放大且缩放中 --> 放大查看: 切上一张/下一张(强制重置1x和0°)
    放大查看 --> 更多菜单打开: 轻点「更多」
    放大查看 --> 分享浮层打开: 轻点「给某某看」
    更多菜单打开 --> 相关记录抽屉打开: 轻点「相关记录」
    更多菜单打开 --> 并排选第二张: 轻点「并排」
    并排选第二张 --> 并排对比中: 再点另一张
    并排对比中 --> 并排单卡放大: 双指捏合 / +按钮
    并排单卡放大 --> 并排对比中: 轻点卡片(回1x) / 翻面(回1x)
```

### 2. 对话 / 私聊状态图

```mermaid
stateDiagram-v2
    [*] --> 消息流浏览
    消息流浏览 --> 回看历史: 上滑距底>120px (显「回到最新」)
    回看历史 --> 消息流浏览: 点「回到最新」/ 发送
    消息流浏览 --> 提及浮条打开: 输入 @ (仅公聊)
    消息流浏览 --> 加号菜单打开: 轻点「+」(仅公聊)
    加号菜单打开 --> 附卡抽屉打开: 轻点「附卡」
    消息流浏览 --> 附卡抽屉打开: 私聊点附卡图标
    附卡抽屉打开 --> 消息流浏览: 点「附上」/ 点遮罩 / 返回键
    消息流浏览 --> 消息长按菜单打开: 长按气泡正文 380ms
    消息长按菜单打开 --> 消息流浏览: 点追问/回复/记下/空白/返回键
    消息流浏览 --> 公开线索画廊: 点>=3张公开线索堆叠
    公开线索画廊 --> 放大查看: 点画廊内单卡 (ClueZoom)
```

### 3. 结构性隐患（隐藏模式 / 单一数据源 / 手势冲突）

1. **隐藏模式（Mode Error）**：`ClueZoom`（`ClueZoom.tsx:307`）、`ClueCompare/Pane`（`ClueZoom.tsx:825-830`）、`FullscreenCardViewer`（`FullscreenCardViewer.tsx:403-416`）在放大状态下（`scale > 1.02` 或 `> 1.05`）把**任意轻点（含卡外空白）**解释为「缩回 1×」，与“轻点空白关闭 / 轻点卡面翻面”的预期模式不一致，且界面无任何缩放倍数提示。
2. **双份/并行查看器实现（单一数据源风险）**：项目同时维护 `ClueZoom.tsx`（v2 主链路）和 `FullscreenCardViewer.tsx`（旧版 `TalkScreen.tsx`/`WhisperScreen.tsx` 仍挂载引用）。两者在长按行为（`FullscreenCardViewer` 长按翻面 vs `ClueZoom` 无长按）、缩放下限（1 vs 0.8）、背景层（`transparent` vs `Veil` 模糊）和按钮可用性上行为不一致。
3. **跨组件状态冲突**：
   - 补稿 `补稿-平板卡片与小游戏.md` §6 明确写「游戏中不再显示右上角悬浮圆钮……放进设置里」，但任务书最新用户决定要求「开局后小游戏按钮应在左下角常驻」。当前代码停留在补稿版本（`ReadingSettingsModal.tsx:213`），与最新要求冲突。
   - `ClueFanGallery.tsx:50-54` 同时持有 `side` prop 与 `internalSide` state，`activeSide = side ?? internalSide`，属于半受控双份状态。
4. **手势冲突**：
   - `ClueZoom` 中 `tap`（含 `home()`）与 `doubleTap`（缩放）虽然用了 `Gesture.Exclusive(doubleTap, tap)`，但在放大态单指快速轻点误触会瞬间退回 1×；且换卡（`useEffect([clue?.id])`）会无条件把 `scale`/`rotateDeg` 清零，破坏“放大后翻页保持倍数”的一致预期。
   - `FullscreenCardViewer.tsx:392-397` 仍绑定 `longPress -> triggerFlip()`，违反“长按 = 上下文菜单”全应用规则。
   - `CluesView.tsx:459` 网格模式 `Gesture.Pinch()` 没有 `onUpdate`，只在 `onEnd` 突变状态，且 `zoom` 闭包直接参与计算。

---

## 三、问题清单（P0–P3，含全部 5 条已知问题及同类）

| 编号 | 页面 | 问题描述 | 违反规则 / 准则 | 级别 | 证据（文件:行 / 截图路径） | 建议改法 |
| --- | --- | --- | --- | --- | --- | --- |
| UX-01 | 线索放大（竖屏） | 竖屏 768×1024 打开「相关记录」抽屉时，抽屉压住右侧卡片和顶部「已看」，底部胶囊右端「下一张」被遮挡，抽屉内底部「记下」按钮被裁出视口右侧 | 尼尔森 #1 系统状态可见 / #4 一致性 / #8 简约与美观；补稿 §3「卡片留在左侧可见」 | **P1** | `C:\Users\ASUS\.t3\userdata\providers\antigravity\e4d159578bfd4c4da9949167df4730be5445e9008f07cc8bcea17d4f34238ecc\antigravity-acp\brain\cbd5effb-f6f5-4691-b5d6-d5206c928488\scratch\screenshots\clues-zoom-related-portrait.png`；`apps/tablet-rn/src/v2/ClueZoom.tsx:383, 491, 569`；`apps/tablet-rn/src/components/CardRelatedRecordsSheet.tsx:42-44` | 竖屏宽 < 900 时改底部抽屉或全宽收起卡片偏移，并保证抽屉内边距和 `记下` 按钮完全在视口内。 |
| UX-02 | 线索放大（横竖屏） | 「相关记录」抽屉背景 `mix(v2.pop, 0.97)` 仍明显透出背后白底卡片正文，叠加灰字造成重影难读；「更多」菜单也透出卡片底边细线 | 尼尔森 #1 系统状态可见（在任何背景上看得清） / #6 识别而非回忆 | **P1** | `C:\Users\ASUS\.t3\userdata\providers\antigravity\e4d159578bfd4c4da9949167df4730be5445e9008f07cc8bcea17d4f34238ecc\antigravity-acp\brain\cbd5effb-f6f5-4691-b5d6-d5206c928488\scratch\screenshots\clues-zoom-related-landscape.png`、`clues-zoom-more-landscape.png`；`apps/tablet-rn/src/components/CardRelatedRecordsSheet.tsx:81`、`CardActionBar.tsx:148` | 右侧抽屉改用 100% 不透明实色底（`v2.pop`），并按抽屉宽度把左侧卡片舞台水平居中偏移避免遮挡。 |
| UX-03 | 线索网格 / 私聊 | 竖卡缩略图在网格与私聊气泡中被 `contentFit="cover"` 左右严重裁切（如第 5 张卡标题只剩「片」字） | 尼尔森 #1 系统状态可见 / 信息完整性 | **P1** | `C:\Users\ASUS\.t3\userdata\providers\antigravity\e4d159578bfd4c4da9949167df4730be5445e9008f07cc8bcea17d4f34238ecc\antigravity-acp\brain\cbd5effb-f6f5-4691-b5d6-d5206c928488\scratch\screenshots\clues-grid-landscape.png`、`whisper-landscape.png`、`whisper-portrait.png`；`apps/tablet-rn/src/v2/ClueCard.tsx:58-60` | 缩略图改为 `contentFit="contain"`（或严格按图片真实宽高比计算容器宽），停止强制裁边。 |
| UX-04 | 阅读器（已知 #1） | 角色本分屏（左书页、右草稿板）时轻点左侧书页，变成了两页跨页全屏 | 已有交互规则：应为角色本单页全屏、草稿板收起，再点回分屏 | **P1** | `apps/tablet-rn/src/v2-pages/ReaderView.tsx:788-790, 1222-1228` | 分屏态下轻点左页只切到单页全屏并收起草稿板，再点恢复分屏。 |
| UX-05 | 阅读器（已知 #2） | 全屏后顶部按钮在浅色/复杂书页上看不清文字 | 尼尔森 #1 系统状态可见（按钮在任何背景上看得清） | **P1** | 任务书已核定（本次未单截阅读器全屏页） | 顶部按钮统一放到不透明深色胶囊上，3 秒不碰淡出、轻点再出。 |
| UX-06 | 阅读器（已知 #3） | 跨页时放大只放大左半页，右边没反应 | 手势规则：双指捏合缩放两页整体 | **P1** | `apps/tablet-rn/src/v2-pages/ReaderView.tsx:1222-1265`（单页 `zoomViewportW` 绑定） | 把双页跨页容器作为一个整体施加 `scale/tx/ty` 变换与拖动边界。 |
| UX-07 | 阅读器（已知 #4） | 全屏后双指放大会自己缩回原大小；应保持倍数，双击或捏回才恢复整页；放大状态翻页保持倍数并从新页左上角开始 | 全应用手势规则：双指捏合缩放并保持倍数 | **P1** | `apps/tablet-rn/src/v2-pages/ReaderView.tsx:1197-1217, 1282-1286`（`useEffect([zoomIndex])` 重置与 `<=1.05` `withSpring(1)`） | 去掉切页重置缩放倍数逻辑（翻页保持倍数并定位左上角），放宽自动回弹阈值。 |
| UX-08 | 全局/局内（已知 #5） | 开局后小游戏按钮没了，仅藏在「设置」弹窗里 | 最新用户决定：开局后应在左下角常驻（等待页/大厅页左下角文字按钮不变） | **P1** | `C:\Users\ASUS\.t3\userdata\providers\antigravity\e4d159578bfd4c4da9949167df4730be5445e9008f07cc8bcea17d4f34238ecc\antigravity-acp\brain\cbd5effb-f6f5-4691-b5d6-d5206c928488\scratch\screenshots\clues-fan-landscape.png`、`talk-landscape.png`；`apps/tablet-rn/src/v2-pages/ReadingSettingsModal.tsx:213-216`；`apps/tablet-rn/src/screens/LobbyScreen.tsx:168-184` | 核对并更新补稿 §6 冲突：在局内主框架左下角恢复常驻「小游戏」入口，与大厅/等待页一致。 |
| UX-09 | 线索放大（同类 #4） | `ClueZoom` 切换上一张/下一张时，无条件把缩放倍数重置为 1×、旋转重置为 0° | 同类问题：全应用手势规则（保持缩放倍数） | **P2** | `apps/tablet-rn/src/v2/ClueZoom.tsx:183-196` | 切卡时不强制清零 `scale`，仅当卡片本身尺寸变化太大或双击/捏回时回整张。 |
| UX-10 | 线索放大 / 并排 / 全屏看图器 | 放大状态下（`>1.02` 或 `>1.05`），轻点**任意处（包括卡外空白）**都会触发 `home()` 缩回 1×，而不是翻面或关闭浮层，且无倍数提示 | 尼尔森 #1 / #3 用户控制与自由；全应用手势规则（点空白关闭、双击恢复） | **P2** | `apps/tablet-rn/src/v2/ClueZoom.tsx:307, 825-830`；`apps/tablet-rn/src/components/FullscreenCardViewer.tsx:403-416` | 放大态下双击或捏回恢复 1×，轻点空白按当前层语义关闭/收起浮层，并加轻微放大状态暗示。 |
| UX-11 | 全屏卡片查看器 | 旧版 `FullscreenCardViewer` 仍绑定「长按 420ms 翻面」，且无 `Veil` 模糊背景（`backgroundColor: 'transparent'`），与 `ClueZoom` 行为分裂 | 全应用手势规则（长按=上下文菜单）；尼尔森 #4 一致性 | **P2** | `apps/tablet-rn/src/components/FullscreenCardViewer.tsx:392-397, 565-570` | 统一迁移到 `ClueZoom`，或移除 `longPress` 翻面并补齐半透明模糊遮罩。 |
| UX-12 | 线索并排对比 | `ClueCompare` 仍保留了放大/缩小/重置三个按钮，且缺少双击缩放手势 | 补稿 §1（去掉放大缩小按钮，改用手势）；尼尔森 #4 一致性 | **P2** | `apps/tablet-rn/src/v2/ClueZoom.tsx:849-875` | 去掉并排卡片下的放大/缩小/重置图标按钮，补齐双击 1×/2× 缩放。 |
| UX-13 | 线索网格 | 网格双指捏合只在 `onEnd` 时更新缩放倍数，捏合过程中画面完全静止，且闭包可能读到旧 `zoom` | 尼尔森 #1 系统状态可见（操作有没有即时反馈） | **P2** | `apps/tablet-rn/src/v2/CluesView.tsx:459` | 改用 `SharedValue` 驱动 `onUpdate` 实时缩放预览，`onEnd` 再提交状态。 |
| UX-14 | 私聊 / 对话（竖屏） | 私聊顶栏下方右侧露出一块被顶部渐隐截断的残影气泡/白卡；对话竖屏顶部也紧贴一张未渐隐完的卡片 | 尼尔森 #8 简约与视觉整洁 | **P2** | `C:\Users\ASUS\.t3\userdata\providers\antigravity\e4d159578bfd4c4da9949167df4730be5445e9008f07cc8bcea17d4f34238ecc\antigravity-acp\brain\cbd5effb-f6f5-4691-b5d6-d5206c928488\scratch\screenshots\whisper-landscape.png`、`talk-portrait.png` | 调高聊天区顶部 `FadeMask` 的全透明安全段，并保证顶栏标题背景区域干净。 |
| UX-15 | 线索放大 | 「给某某看」弹出后无标题正常，但紧贴底部胶囊上方，竖屏窄窗可能与更多菜单共用垂直位置缺乏点击空白收起的明确视觉边界；且单卡查看时 `ClueZoom` 底部操作栏未像 `ReaderView` 那样有淡出/不透明深色胶囊对比度保护 | 尼尔森 #1 / #6 可点暗示 | **P3** | `C:\Users\ASUS\.t3\userdata\providers\antigravity\e4d159578bfd4c4da9949167df4730be5445e9008f07cc8bcea17d4f34238ecc\antigravity-acp\brain\cbd5effb-f6f5-4691-b5d6-d5206c928488\scratch\screenshots\clues-zoom-share-landscape.png`；`apps/tablet-rn/src/components/CardActionBar.tsx:194-242` | 保持浮层与卡片边缘留白（>=12px），避免压住卡面正文底边。 |
| UX-16 | 对话（附卡抽屉） | 网页端附卡抽屉打开后，搜索框 `搜索线索` 周围出现明显的黄色原生聚焦框 | 尼尔森 #8 视觉一致性 / 审美细节 | **P3** | `C:\Users\ASUS\.t3\userdata\providers\antigravity\e4d159578bfd4c4da9949167df4730be5445e9008f07cc8bcea17d4f34238ecc\antigravity-acp\brain\cbd5effb-f6f5-4691-b5d6-d5206c928488\scratch\screenshots\talk-attach-sheet-landscape.png` | 仅对键盘 `:focus-visible` 显示细线强调，避免鼠标点击/打开抽屉时渲染默认方框。 |
| UX-17 | 线索扇形（竖屏） | 竖屏 2×2 扇形中，左上角卡「已看过」小字紧贴下排卡片顶边，视觉归属略显模糊 | 尼尔森 #6 识别而非回忆 / 亲密性原则 | **P3** | `C:\Users\ASUS\.t3\userdata\providers\antigravity\e4d159578bfd4c4da9949167df4730be5445e9008f07cc8bcea17d4f34238ecc\antigravity-acp\brain\cbd5effb-f6f5-4691-b5d6-d5206c928488\scratch\screenshots\clues-fan-portrait.png` | 加大竖屏上下排间距或将「已看过」紧贴本卡底边。 |
| UX-18 | 公开线索画廊 | `ClueFanGallery` 同时维护受控 `side` 与本地 `internalSide` 双份状态 | 单一数据源原则 | **P3** | `apps/tablet-rn/src/v2-pages/ClueFanGallery.tsx:50-54` | 改为纯受控或仅在未传 `side` 时使用内部 state 且不双重写入。 |
| UX-19 | 消息长按菜单 | `MessageBodyMenu` 的 `MENU_EST_WIDTH = 216` 为硬编码估算值，若以后增减按钮或大字体，居中与避让屏幕边缘会偏位；且 `animationType="fade"` 未读取 `reduced` 设置 | 尼尔森 #7 灵活性 / 减弱动态效果一致性 | **P3** | `apps/tablet-rn/src/components/MessageBodyMenu.tsx:48-50, 96-100` | 用 `onLayout` 实测宽高定位，并接入减弱动态效果跳过淡入动画。 |
| UX-20 | 线索翻面/查看器 | 网页端「减弱动态效果」(`reducedMotion: 'reduce'`) 下 `ClueZoom` 与线索页正常打开、零控制台报错，但 `FullscreenCardViewer` 硬编码 `<V2Provider reduced={false}>`，忽略系统减弱动态效果设置 | 无障碍 / 尼尔森 #4 一致性 | **P2** | `C:\Users\ASUS\.t3\userdata\providers\antigravity\e4d159578bfd4c4da9949167df4730be5445e9008f07cc8bcea17d4f34238ecc\antigravity-acp\brain\cbd5effb-f6f5-4691-b5d6-d5206c928488\scratch\screenshots\clues-zoom-landscape-reduced.png`；`apps/tablet-rn/src/components/FullscreenCardViewer.tsx:557` | `FullscreenCardViewer` 改为读取 `useAppReducedMotion()` 并传入 `V2Provider`。 |

---

## 四、尼尔森十条准则评估摘要

- **#1 系统状态可见**：网格捏合无实时反馈（UX-13）；放大态无倍数提示（UX-10）；相关记录抽屉半透明重影且遮挡卡片（UX-02）；全屏顶栏按钮对比度不足（UX-05）。
- **#2 系统与现实匹配**：扇形发牌与翻面方向直观，但缩放后切卡自动清零违背“拿着放大镜翻看下一张”的直觉（UX-09）。
- **#3 用户控制与自由**：放大态轻点空白不会关闭或保持缩放，而是突然缩回 1×（UX-10）；竖屏相关记录抽屉挡住了底部「下一张」和自身「记下」按钮（UX-01）。
- **#4 一致性与标准**：`ClueZoom` 与旧 `FullscreenCardViewer`、`ClueCompare` 手势/长按/减弱动态效果不统一（UX-11、UX-12、UX-20）；小游戏局内入口与大厅/最新决定冲突（UX-08）。
- **#5 防错**：已收回卡片正确禁用了翻面、问主持人、给某某看，保留了相关记录查看；附卡最多 3 张有即时提示。
- **#6 识别而非回忆**：竖屏扇形「已看过」归属略模糊（UX-17）；线索卡网格 `cover` 裁切导致难以识别卡片标题（UX-03）。
- **#7 灵活高效**：对话支持 `@` 提及、长按头像 `@`、长按正文菜单、键盘快捷键（`Esc`、`+`、`-`、`0`、左右方向键）。
- **#8 简约美观**：暗色宋体风格克制统一；但私聊顶栏下方残影（UX-14）和附卡搜索框黄色默认聚焦框（UX-16）破坏整洁感。
- **#9 错误恢复**：图片加载失败有「重试」按钮；消息发送失败有重发入口；离线草稿保留。
- **#10 帮助与文档**：无需常驻说明，符合 `DESIGN.md` 要求。

---

## 五、统计汇总与未覆盖说明

| 级别 | 数量 | 条目 |
| --- | --- | --- |
| **P0**（崩溃或数据丢失） | **0** | — |
| **P1**（主任务走不通或严重误操作） | **8** | UX-01 ～ UX-08（含全部 5 条已知问题） |
| **P2**（明显别扭/规则不一致） | **7** | UX-09 ～ UX-14, UX-20 |
| **P3**（细节/体验打磨） | **5** | UX-15 ～ UX-19 |
| **合计** | **20** | 全部附代码行号或截图绝对路径 |

### 认知走查与验证边界（未覆盖部分）
- **已实际操作并截图（Expo Web 隔离端口 `19092`，未碰 `5188` / `8081`，共 21 张图，零 console error / pageerror）**：线索扇形、网格、放大 `ClueZoom`、更多菜单、相关记录抽屉、给某某看浮层、对话、附卡抽屉、私聊；横屏（1180×820）、竖屏（768×1024）及 `reducedMotion: 'reduce'` 各看一遍。截图根目录：`C:\Users\ASUS\.t3\userdata\providers\antigravity\e4d159578bfd4c4da9949167df4730be5445e9008f07cc8bcea17d4f34238ecc\antigravity-acp\brain\cbd5effb-f6f5-4691-b5d6-d5206c928488\scratch\screenshots\`。
- **未覆盖（受限于当前环境）**：
  1. **真实后端《请将我深埋》联调**：因本机 `5188` 与 `8081` 已被占用，本次使用内置 `demo=1` 合成剧本完成网页端走查与截图，未连接真实后端的《请将我深埋》停读点与真实卡面图。
  2. **iOS 原生真机 / PencilKit / 双指捏合手感**：网页端无 Apple Pencil 与原生多点触控捏合手势事件，Pencil 分流与原生 `GlassView`/`BlurView` 仅通过源码核查。
  3. **阅读器全屏实拍**：已知问题 UX-04～UX-07 已核对 `ReaderView.tsx` 源码行号，未在本次浏览器脚本中重复截取阅读器画面。
