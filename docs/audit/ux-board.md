# 平板端交互审计报告：黑板与时间线（只审不修）

> 审计范围：黑板（我的 / 共享、工具栏、套索、文本框、贴卡、平移缩放）、时间线（时间点、事件格、按人物记笔记），另按要求收入 5 条跨页已知问题。
> 审计方式：逐行源码核验（含 iOS 原生 PencilKit Swift 模块 `LocalDmBoardCanvasModule.swift`）+ Expo Web 隔离构建（端口 `18183`，未触碰本机 `5188` / `8081`）Playwright 横竖屏与减弱动效走查。
> 未覆盖边界：iOS 原生 PencilKit（`PKCanvasView`、`PKToolPicker`、Apple Pencil 压感/悬停/双指轻点切换橡皮）、iPadOS 26 液态玻璃与真机多指触控只能依据源码核验，无法在网页版实操。
> 剧情合规：全文不涉及任何剧情内容，仅记录控件名、页码与代码位置。

---

## 一、交互清单表（按输入类型拆分当前代码行为）

### 1.1 个人黑板（我的）— `PersonalBoardPanel.tsx` / `PersonalBoardCanvas.tsx` / `LocalDmBoardCanvasModule.swift`

| 可交互元素 | 轻点 | 长按 | 双击 | 拖动 | 双指捏合 | Apple Pencil（iOS 原生） | 手指（Web / 非原生回落） | 证据 |
|---|---|---|---|---|---|---|---|---|
| 顶部「我的 / 共享」切换（`board-subtab-bar`） | 切换 `subTab`（默认 `mine`，左「我的」右「共享」） | 无特殊响应 | 无 | 无 | 无 | 无 | 同轻点 | `BoardScreen.tsx:503-554` |
| 「本页」开关（`personal-board-page-only-toggle`） | 切换 `onlyCurrentPage`，非当前页元素降到 `opacity: 0.22` | 无 | 无 | 无 | 无 | 无 | 同轻点 | `PersonalBoardPanel.tsx:354-386`, `PersonalBoardCanvas.tsx:86-89` |
| 「按页列表 / 切回画布」按钮 | 切换 `viewMode`（`canvas` ↔ `list`） | 无 | 无 | 无 | 无 | 无 | 同轻点 | `PersonalBoardPanel.tsx:399-410` |
| 「新建文字框」按钮 | 画布态切 `toolMode='text'`；列表态开关快速输入框 `composerOpen` | 无 | 无 | 无 | 无 | 无 | 同轻点 | `PersonalBoardPanel.tsx:427-440` |
| 撤销 / 重做 / 清空 | 调用 `personalBoard.undo()/redo()/clearBoard()` | 无 | 无 | 无 | 无 | 原生通过 `LocalDmBoardBridgedUndoManager` 桥接系统撤销/重做 | 同轻点；Web 另有 `Ctrl/Cmd+Z` | `PersonalBoardPanel.tsx:454-471`, `BoardScreen.tsx:167-177`, `LocalDmBoardCanvasModule.swift:208-219` |
| 收起按钮 `x`（`personal-board-close-btn`） | **在黑板页里调用 `setSubTab('shared')`，不是收起黑板** | 无 | 无 | 无 | 无 | 无 | 同轻点 | `BoardScreen.tsx:743`, `PersonalBoardPanel.tsx:473-479` |
| 空白画布 | Web/回落：收起粘贴菜单、取消选中与套索；原生：`onBlankTap` 无动作（未收起粘贴菜单） | 有剪贴板项时在 500ms 后弹出「粘贴」菜单 | **无（不能恢复原大小）** | `scroll` 模式下单指拖动画布平移 | Web/回落：`scroll` 模式下缩放并保持（0.5–3.0）；原生：`PKCanvasView` 自由缩放 | **无（`BoardScreen` 未传 `showToolPicker`，工具盒不出现，仅 `pencilOnly` 落笔）** | `scroll` 模式拖动画布；`pen`/`eraser`/`lasso`/`text` 模式被覆盖层接管 | `PersonalBoardCanvas.tsx:909-922`, `PersonalBoardCanvas.tsx:660-715`, `BoardScreen.tsx:698-744`, `LocalDmBoardCanvasModule.swift:748-750` |
| 文字框 / 贴图 / 线索卡（Web 回落 `BoardItemCard`） | 文字：进入 `TextInput` 编辑并选中；线索卡：选中并跳往线索页 | 500ms 后进入拖动状态；未移动直接松开不会弹菜单 | 无 | 需先长按 500ms 再拖动移动位置 | 被外层接收 | 原生：Pencil 穿透元素直接写字 | 手指点击/长按 500ms 拖动 | `PersonalBoardCanvas.tsx:157-196`, `PersonalBoardCanvas.tsx:249-299` |
| 文字框 6 个拖柄（`BoardTextResizeHandles`） | 无 | 无 | 无 | 拖动四角/左右边实时预览并提交新宽高 | 拦截终止请求，不会让画布缩放 | 同手指（未区分 `touch.type`） | 拖动改尺寸 | `BoardTextResizeHandles.tsx:66-99` |
| 原生画布元素（`LocalDmBoardElementView`） | 打开底部/顶部覆盖式编辑卡（`native-board-element-editor`） | 500ms 后可拖动；未移动松开也打开同一个编辑卡 | 无 | 长按 500ms 后拖动移动 | 手指在元素上不触发画布缩放 | **仅允许 `touch.type == .direct`，Pencil 穿透写字** | 手指轻点/长按 | `LocalDmBoardCanvasModule.swift:447-504`, `PersonalBoardCanvas.tsx:680-698` |
| 列表页条目（`personal-board-list-item-*`） | 切回画布并传入 `focusedEntryId`（原生端会滚动过去，**Web/回落端未消费 `focusedEntryId` 滚动，只高亮**） | 无 | 无 | `ScrollView` 纵向滚动 | 无 | 无 | 同轻点 | `PersonalBoardPanel.tsx:287-294`, `PersonalBoardCanvas.tsx:464-470`, `PersonalBoardCanvas.tsx:947` |

### 1.2 共享黑板（共享）— `BoardScreen.tsx` / `SharedBoardCanvas.tsx` / `SkiaBoardCanvas.tsx` / `LocalDmBoardCanvasModule.swift`

| 可交互元素 | 轻点 | 长按 | 双击 | 拖动 | 双指捏合 | Apple Pencil（iOS 原生） | 手指（Web / 非原生回落） | 证据 |
|---|---|---|---|---|---|---|---|---|
| 顶栏工具（笔 / 文字 / 整理 / 更多） | 切 `toolMode`（再次点回 `scroll`）；「更多」开关 `moreOpen` | 无 | 无 | 无 | 无 | 无 | 同轻点 | `BoardScreen.tsx:444-496` |
| 「更多」菜单（`shared-more-menu`） | 移动画布 / 橡皮 / 贴线索卡 / 粘贴 / 撤销 / 重做 / 缩放（仅非原生）/ 清空我的内容 | 无 | 无 | 无 | 无 | 无 | **无背景遮罩，点空白收不起来** | `BoardScreen.tsx:557-679` |
| 笔色条（`shared-pen-colors`） | 切 `penColorIndex` | 无 | 无 | 无 | 无 | **原生 `PKToolPicker` 已自带颜色，但 JS 色条仍叠加显示且颜色不互通** | 同轻点 | `BoardScreen.tsx:861-876` |
| 空白画布（Web/Skia 回落） | 关菜单、关粘贴菜单、取消选中、清套索（**不关 `moreOpen`**） | 命中笔迹弹作者归属菜单；否则有剪贴板时弹「贴到这里」 | **无（不能恢复原大小）** | `scroll` 模式单指拖动画布平移 | **外层 `SharedBoardCanvas` 有双指捏合改 `zoomScale`，但 `SkiaBoardCanvas` 未同步 `panOffset` 缩放锚点** | — | `scroll` 拖平移；`pen`/`eraser`/`lasso`/`text` 在 `draw-overlay` 捕获 | `SkiaBoardCanvas.tsx:867-899`, `SharedBoardCanvas.tsx:221-244`, `SkiaBoardCanvas.tsx:911-946` |
| 空白画布（iOS 原生 `LocalDmBoardCanvasView`） | 关菜单、关粘贴菜单、清套索 | 有剪贴板时弹「贴到这里」 | **无** | `scroll` 模式 `PKCanvasView` 原生平移 | 原生缩放（0.5–3.0） | **`toolMode='pen'` 设 `.anyInput` 导致手指也可落笔；`toolMode='lasso'/'text'` 设 `readOnly=true` 禁用画布** | `scroll` 平移；`pen` 下手指画笔 | `SharedBoardCanvas.tsx:504-510`, `LocalDmBoardCanvasModule.swift:748-750` |
| 套索选框（`shared-board-lasso-box`） | 按钮：复制 / 取消 | 无 | 无 | 拖动整组元素和笔迹（`moveLasso`） | 无 | 原生 `lasso` 模式下 `readOnly=true` 屏蔽了 Pencil | 拖动框选区域 | `SharedBoardCanvas.tsx:634-678`, `SkiaBoardCanvas.tsx:1079-1119` |
| 共享元素卡片（文字 / 贴图 / 线索卡） | 线索卡：打开放大层；文字：原地编辑（原生弹居中编辑框） | 500ms 后拖动，未移动松开弹作者归属菜单（复制 / 本人可删除 / 关闭） | 无 | 需先长按 500ms 再拖动 | 无 | 原生：Pencil 穿透直接写字 | 手指轻点/长按 | `SkiaBoardCanvas.tsx:217-293`, `SharedBoardCanvas.tsx:557-613` |
| 在线头像条（`shared-board-viewers`） | 纯展示，不可点（无交互） | 无 | 无 | 无 | 无 | 无 | 无 | `BoardScreen.tsx:818-846` |

### 1.3 时间线 — `TimelineScreen.tsx` / `CardRelatedRecordsSheet.tsx`

| 可交互元素 | 轻点 | 长按 | 双击 | 拖动 | 双指捏合 | Apple Pencil | 手指 | 证据 |
|---|---|---|---|---|---|---|---|---|
| 顶栏工具（撤销 / 加一个人 / 框选 / 更多） | 撤销；开关「加一个人」弹层；切换框选模式；开关「更多」菜单 | 无 | 无 | 无 | 无 | 同手指 | 同轻点 | `TimelineScreen.tsx:801-830` |
| 「加一个人」弹层 | 点角色头像加入泳道；或输入自定义名按加入 | 无 | 无 | 无 | 无 | 同手指 | 同轻点 | `TimelineScreen.tsx:848-908` |
| 左侧人名列（`timeline-lane-name-*`） | **直接弹出菜单**（关于 TA 的笔记 / 移出） | 弹出同一个菜单 | 无 | 无 | 无 | 同手指 | 同轻点 | `TimelineScreen.tsx:1098-1190` |
| 顶部时间点标签（`timeline-tick-*`） | 空态/占位点：建新时间点并进入输入；已有时间点：进入行内改名；重排态：移到此处 | 弹出时间点菜单（前后加一格 / 左移 / 右移 / 重排 / 删掉） | 无 | **无真实拖拽（所谓「重排」其实是点击模式）** | 无 | 同手指 | 同轻点 | `TimelineScreen.tsx:565-605`, `TimelineScreen.tsx:1303-1453` |
| 轴上空隙 / 末尾（`timeline-axis-gap-*` / `timeline-tick-append`） | 在空隙处插入新时间点并自动聚焦输入 | 无 | 无 | 无 | 无 | 同手指 | 同轻点 | `TimelineScreen.tsx:1254-1276`, `TimelineScreen.tsx:1459-1481` |
| 泳道空格（`timeline-cell-*`） | 正常态：弹出新建行内编辑器；移动/拉长/框选态：执行对应模式动作 | 剪贴板非空时弹「粘贴」菜单 | 无 | 无 | 触发舞台 `onTouchMove` 离散缩放到 `0.52` 或恢复 `1.0` | 同手指 | 同轻点；仅支持两档离散缩放 | `TimelineScreen.tsx:419-543`, `TimelineScreen.tsx:772-796` |
| 事件卡片 / 线索卡（`timeline-event-*`） | **直接弹出操作菜单（复制 / 挂到别人 / 删除 / 更多）**；再次轻点收起 | 弹出同一个操作菜单 | 无 | 无 | 无 | 同手指 | 同轻点 | `TimelineScreen.tsx:1794-1823`, `TimelineScreen.tsx:1998-2035` |
| 框选选框（`timeline-crop-box`） | 操作条：复制 / 贴到共享 | 无 | 无 | **不支持拖选，靠先后轻点两格定对角点** | 无 | 同手指 | 轻点设起终点 | `TimelineScreen.tsx:379-402`, `TimelineScreen.tsx:427-449`, `TimelineScreen.tsx:2348-2399` |
| 按人物记笔记抽屉（`CardRelatedRecordsSheet`） | 底部输入框写笔记 +「记下」；点遮罩关闭 | 无 | 无 | **支持右滑关闭**（`dx > 64` 或 `vx > 0.65`） | 无 | 同手指 | 同轻点/右滑 | `TimelineScreen.tsx:2430-2472`, `CardRelatedRecordsSheet.tsx:71-85` |
| 时间线主舞台（`timeline-stage`） | 点空白收起浮层并保存编辑态 | 无 | **无（不能双击恢复原大小）** | 纵横 `ScrollView` 独立滚动 | **仅在 1.0 ↔ 0.52 两档之间跳变，不保持连续缩放倍数** | 同手指 | 同轻点/滚动 | `TimelineScreen.tsx:772-796`, `TimelineScreen.tsx:1076-1210` |

---

## 二、状态图

### 2.1 黑板页面状态图

```mermaid
stateDiagram-v2
    [*] --> 我的黑板_画布浏览: 默认 subTab='mine'
    我的黑板_画布浏览 --> 我的黑板_按页列表: 点「按页列表」
    我的黑板_按页列表 --> 我的黑板_画布浏览: 点条目 / 切回画布
    我的黑板_画布浏览 --> 我的黑板_写字橡皮套索文字: 点工具(仅非原生)
    我的黑板_写字橡皮套索文字 --> 我的黑板_画布浏览: 点「浏览」/ 再点同工具
    我的黑板_画布浏览 --> 我的黑板_编辑文字: 轻点文字框
    我的黑板_编辑文字 --> 我的黑板_画布浏览: blur / 点空白 / 保存
    我的黑板_画布浏览 --> 共享黑板_浏览: 点「共享」或点收起按钮 x(!)

    共享黑板_浏览 --> 共享黑板_写字: 点「笔」
    共享黑板_浏览 --> 共享黑板_文字: 点「文字」
    共享黑板_浏览 --> 共享黑板_套索: 点「整理」
    共享黑板_写字 --> 共享黑板_浏览: 再点「笔」
    共享黑板_文字 --> 共享黑板_浏览: 再点「文字」
    共享黑板_套索 --> 共享黑板_浏览: 再点「整理」
    共享黑板_浏览 --> 共享黑板_更多菜单打开: 点「更多」
    共享黑板_更多菜单打开 --> 共享黑板_浏览: 仅能再点「更多」或选一项(点空白关不掉!)
    共享黑板_套索 --> 共享黑板_已框选: 拖拽完成
    共享黑板_已框选 --> 共享黑板_浏览: 点取消 / 切工具
```

> 状态缺陷要点：
> - **进去退不出 / 关不掉**：共享黑板 `moreOpen` 无透明遮罩，点空白无法收起。
> - **误导出口**：个人黑板右上角 `x`（`收起个人黑板`）在独立黑板页里绑定的是 `setSubTab('shared')`，不是关闭。
> - **死状态**：`BoardScreen.tsx:101` 的 `textModalOpen` 没有任何触发入口将它置为 `true`。
> - **双重数据源**：`BoardScreen.tsx` 同时持有 `penColorIndex` 与原生 `PKToolPicker` 笔色；`SkiaBoardCanvas.tsx` 的 `exactLassoSelection` 与外部 `BoardScreen` 的 `lassoSelection` 各存一份。

### 2.2 时间线页面状态图

```mermaid
stateDiagram-v2
    [*] --> 浏览_1x
    浏览_1x --> 缩小总览_0_52x: 双指捏合<0.78 或 更多->缩小看全局
    缩小总览_0_52x --> 浏览_1x: 双指张开>1.25 或 更多->恢复原大
    浏览_1x --> 新建编辑事件: 轻点空格 / 空态提示
    新建编辑事件 --> 浏览_1x: 完成 / 取消 / 点空白保存
    浏览_1x --> 编辑时间点名: 轻点时间点 / 空隙插点
    编辑时间点名 --> 浏览_1x: Enter / 点空白保存
    浏览_1x --> 事件操作菜单: 轻点或长按事件(!)
    事件操作菜单 --> 挂到别人弹层: 点「挂到别人」
    挂到别人弹层 --> 浏览_1x: 点「完成」/ 点空白
    事件操作菜单 --> 移动模式: 更多->移动
    事件操作菜单 --> 拉长模式: 更多->拉长
    移动模式 --> 浏览_1x: 点目标格 / 点「完成」
    拉长模式 --> 浏览_1x: 点目标时间点 / 点「完成」
    浏览_1x --> 框选模式: 顶栏点框选图标
    框选模式 --> 浏览_1x: 点复制/贴到共享 / 再点框选图标
    浏览_1x --> 人物菜单: 轻点或长按人名(!)
    人物菜单 --> 人物笔记抽屉: 点「关于 TA 的笔记」
    人物笔记抽屉 --> 浏览_1x: 右滑 / 点遮罩 / 返回键
```

> 状态缺陷要点：
> - **隐藏模式 / 违反用户决定**：轻点事件与长按事件触发完全相同的菜单，而不是「轻点输入、长按出菜单」。
> - **无退出提示**：时间线 `zoomedOut` 后没有双击恢复整页手势，底部也未渲染已定义的 `zoomResetPill` 样式（`TimelineScreen.tsx:2902` 是死样式）。
> - **双重状态**：`moveEventState` / `spanEventId` / `draggingTickId` 为三个独立 state，需要手动在多处互斥清空。

---

## 三、问题清单（P0–P3，全部附源码或截图证据）

> 严重度口径：**P0** = 崩溃或数据丢失；**P1** = 主要任务走不通或严重误操作；**P2** = 明显别扭/违反准则；**P3** = 细节/死代码/体验打磨。
> **合计 24 条**：P0 **0** 条 / P1 **9** 条 / P2 **10** 条 / P3 **5** 条（其中含 5 条要求收入的跨页已知问题，编号 K-01–K-05）。

### 3.1 黑板（我的 / 共享）

| 编号 | 页面 | 问题一句话 | 违反规则 / 准则 | 级别 | 证据 | 建议改法一句话 |
|---|---|---|---|---|---|---|
| B-01 | 个人黑板 + 共享黑板（iOS 原生） | 原生 `PKCanvasView` 初始视口居中在 `(6000, 6000)`，但所有新建/粘贴文字框、贴图、线索卡和旧笔记默认坐标都在 `(40–260, 48–220)`，导致新增内容落在视口左上角约 5800pt 外完全看不见 | 尼尔森 #1 系统状态可见 / 主要任务走不通 | **P1** | `LocalDmBoardCanvasModule.swift:670-677`, `personalBoardStore.ts:650-651`, `personalBoardStore.ts:681-682`, `readerNotes.ts:171-176`, `sharedBoardStore.ts:911-912`, `sharedBoardStore.ts:945-946`, `sharedBoardStore.ts:976-977` | 新建或粘贴元素未传坐标时，统一换算为当前视口中心的世界坐标。 |
| B-02 | 个人黑板（iOS 原生） | `BoardScreen` 挂载 `PersonalBoardPanel` 时未传 `showToolPicker={true}`，原生端隐藏了 JS 工具栏只写「手写笔直写」，同时 `PKToolPicker` 也永不弹出，玩家无法切笔/换色/用橡皮 | 尼尔森 #1 / #6 识别而非回忆 / 主要任务走不通 | **P1** | `BoardScreen.tsx:698-705`, `PersonalBoardPanel.tsx:194-200`, `PersonalBoardCanvas.tsx:664`, `LocalDmBoardCanvasModule.swift:749-750` | 在 `BoardScreen` 中给 `PersonalBoardPanel` 传 `showToolPicker={subTab === 'mine'}`。 |
| B-03 | 共享黑板 | 「更多」下拉菜单没有透明遮罩，点击空白画布无法收起，只能再次点「更多」或选菜单项 | 全应用手势规则：点空白 = 收起浮层 | **P1** | `BoardScreen.tsx:557-679`, `SkiaBoardCanvas.tsx:890-899`（及 Playwright 实测输出见文末） | 参照时间线加一层 `absoluteFill` 透明遮罩，点菜单外收起 `moreOpen`。 |
| B-04 | 个人黑板（独立页） | 独立黑板页右上角的 `x`（无障碍标签「收起个人黑板」）实际调用的是 `setSubTab('shared')`，误触会把人踢到共享黑板 | 尼尔森 #3 用户控制与自由 / #4 一致性 | **P2** | `BoardScreen.tsx:743`, `PersonalBoardPanel.tsx:473-479` | 仅在读本分屏（`embeddedInReader`）下显示「收起」按钮，独立黑板页隐藏该按钮。 |
| B-05 | 黑板顶栏（竖屏/窄屏） | 居中绝对定位的「我的 / 共享」Tab（`subTabBar`）压在 `Frame` 顶栏中间层（`zIndex: frameChrome + 1`），竖屏 768px 下紧挤在阶段名与右侧 4 图标工具胶囊之间（阶段名更长时会直接重叠） | 尼尔森 #1 系统状态可见 / 布局无遮挡 | **P2** | `BoardScreen.tsx:504-554`, `Frame.tsx:96-143`，截图 `portrait-board-shared-more.png` | 竖屏或窄屏时把「我的 / 共享」下移成第二行居中，或纳入顶栏弹性布局流中避免重叠。 |
| B-06 | 共享黑板（iOS 原生） | `toolMode='pen'` 时同时把 `allowFingerDrawing` 设为 `true`（`.anyInput`），且界面上叠加了一套与 `PKToolPicker` 互不连通的 JS 笔色圆点条 | 全应用手势与设计规范（Pencil/手指分离） | **P2** | `BoardScreen.tsx:757`, `BoardScreen.tsx:861-876`, `LocalDmBoardCanvasModule.swift:748` | 原生端仅在 `PKToolPicker` 管笔色与橡皮时隐藏 JS 色条，默认保持 `pencilOnly` 并独立提供手指书写开关。 |
| B-07 | 共享黑板（Web / Skia） | 双指捏合缩放时没有双击恢复原大小（1.0x）手势，且 `SkiaBoardCanvas` 的 `exactLassoSelection` 与父组件 `lassoSelection` 维护了两份选区状态 | 手势规则：双击恢复整页/原大小；单一数据源 | **P2** | `SharedBoardCanvas.tsx:221-244`, `SkiaBoardCanvas.tsx:664-665`, `SkiaBoardCanvas.tsx:867-899` | 给画布加双击复位 1.0x 与居中；删除 `exactLassoSelection`，统一由单一数据源持有选区。 |
| B-08 | 个人黑板（Web / 非原生） | 从「按页列表」点击某条记录切回画布时，只高亮边框却没有把画布平移到该元素位置（`focusedEntryId` 仅在原生分支滚动） | 尼尔森 #1 / #4 跨端一致性 | **P2** | `PersonalBoardCanvas.tsx:464-470`, `PersonalBoardCanvas.tsx:947` | 在非原生分支也监听 `focusedEntryId`，自动调整 `panOffset` 把目标元素居中到视口。 |
| B-09 | 个人黑板 + 共享黑板（iOS 原生） | 原生 `onBlankTap` 仅关菜单/清套索，个人黑板甚至没有绑定 `onBlankTap`，点空白关不掉已打开的粘贴菜单 | 全应用手势规则：点空白 = 收起浮层 | **P2** | `PersonalBoardCanvas.tsx:660-725`, `SharedBoardCanvas.tsx:582-588` | 个人黑板原生视图补齐 `onBlankTap`，统一收起粘贴菜单与编辑框。 |
| B-10 | 共享黑板 | `SharedBoardCanvas` 的 `toolMode='lasso'/'text'` 在原生端直接设 `readOnly=true` 禁用 `PKCanvasView`，导致此时无法双指缩放平移查看要框选的区域 | 尼尔森 #3 用户控制与自由 | **P2** | `SharedBoardCanvas.tsx:508`, `LocalDmBoardCanvasModule.swift:749` | 套索/新建文字覆盖层仅接管单指拖拽，透传双指捏合与平移。 |
| B-11 | 个人黑板 / 共享黑板（Web） | 列表模式与画布模式里存在死状态 `textModalOpen` / `draftText`（没有任何入口打开该 Modal） | 代码洁净 / 单一数据源 | **P3** | `BoardScreen.tsx:101`, `BoardScreen.tsx:296`, `BoardScreen.tsx:900-943` | 删除未触发的 `textModalOpen` 弹窗代码与状态。 |
| B-12 | 共享黑板 | 在线查看者头像（`shared-board-viewers`）纯展示不可点、无悬停/轻点角色名提示（仅 `accessibilityLabel`），新玩家不知道圈起来的是谁 | 尼尔森 #1 / #6 可点暗示与状态可见 | **P3** | `BoardScreen.tsx:818-846` | 轻点头像浮现角色名与「正在看 / 正在写」轻提示气泡，或直接显示极短名字。 |
| B-13 | 共享黑板 | 「粘贴」默认坐标固定 `(180, 160)`，连续粘贴会完全叠在一起看不出新增了几条 | 尼尔森 #1 系统状态可见 | **P3** | `BoardScreen.tsx:419` | 未指定坐标时按已有数量做轻微阶梯偏移，或贴在当前视口中心。 |

### 3.2 时间线（时间点 / 事件格 / 按人物记笔记）

| 编号 | 页面 | 问题一句话 | 违反规则 / 准则 | 级别 | 证据 | 建议改法一句话 |
|---|---|---|---|---|---|---|
| T-01 | 时间线（事件格） | **轻点事件卡片直接弹出操作菜单（复制/挂到别人/删除/更多），与长按行为完全一样，违反「轻点输入、长按出菜单」的用户决定** | 用户决定（不得违反）：时间线轻点输入、长按出菜单；全应用手势规则 | **P1** | `TimelineScreen.tsx:1794-1823`, `TimelineScreen.tsx:1998-2035` | 轻点文字事件直接进入行内编辑（`inlineEditor`），长按才弹出操作菜单。 |
| T-02 | 时间线（缩放） | 双指捏合不是连续缩放并保持倍数，只在 `1.0` 和 `0.52` 两档间硬跳变；且没有双击恢复原大，定义好的 `zoomResetPill` 样式也从未渲染 | 全应用手势规则：双指捏合保持倍数、双击恢复原大小 | **P2** | `TimelineScreen.tsx:772-796`, `TimelineScreen.tsx:2902-2916` | 改为连续缩放值并保持当前倍数，双击或捏回恢复 1.0x，或在缩放态显示一键复位胶囊。 |
| T-03 | 时间线（框选 / 重排） | 「框选一段」和「时间点重排」都不能拖动，只能先后点击两个格子/位置，且没有明显视觉暗示告知要「点第二下」 | 尼尔森 #1 状态可见 / #6 识别而非回忆 | **P2** | `TimelineScreen.tsx:379-402`, `TimelineScreen.tsx:427-449`, `TimelineScreen.tsx:565-605` | 支持直接拖拽框选与拖拽列重排，至少在首点选中后高亮提示锚点并写明下一步。 |
| T-04 | 时间线（人名列） | 轻点与长按泳道人名弹出完全相同的菜单，且未与「按人物记笔记」的单击预期区分（单次轻点容易误触打开「移出」按钮） | 尼尔森 #5 防错 / 手势规则（长按出菜单） | **P2** | `TimelineScreen.tsx:1098-1190` | 明确约定：轻点人名直接开「关于 TA 的笔记」抽屉，或仅长按弹含「移出」的菜单（保留补稿入口语义）。 |
| T-05 | 网页端直达入口（调试/走查） | `App.tsx` 的 `applyWebQueryShowcase` 白名单漏掉了 `'board'` 和 `'timeline'`，导致 URL 无法直接进入黑板或时间线验证 | 可测试性 / 一致性 | **P3** | `App.tsx:54-57` | 把 `'board'` 与 `'timeline'` 加入 `applyWebQueryShowcase` 的 `section` 白名单。 |
| T-06 | 时间线（自己泳道） | 左侧「我」泳道同时渲染圆形文字头像「我」与右侧金色文本「我」，出现冗余重复的「我 我」 | 尼尔森 #8 审美与极简设计 | **P3** | `TimelineScreen.tsx:1116-1139`，截图 `landscape-timeline-event-menu.png` | 自己的泳道改用本人角色头像或只显示文字「我」，不再并排重复两次「我」。 |

### 3.3 已知跨页问题（按要求收入清单）

| 编号 | 页面 | 问题一句话 | 违反规则 / 准则 | 级别 | 证据 | 建议改法一句话 |
|---|---|---|---|---|---|---|
| K-01 | 角色本分屏 | 角色本分屏（左书页、右草稿板）时轻点左边书页，触发了 `reader-zoom-overlay` 但未收起右侧草稿板且恢复逻辑会切回双页跨页 | 用户决定 / 全应用手势规则 | **P1** | `ReaderView.tsx:808-819`, `ReaderView.tsx:2061-2076` | 分屏时轻点左页收起草稿板并进入单页全屏，再次轻点恢复分屏。 |
| K-02 | 角色本全屏 | 全屏后顶部按钮与标题在亮/暗书页上缺乏不透明深色胶囊底与自动淡出，看不清文字 | 尼尔森 #1 系统状态可见 / 对比度可读性 | **P1** | `ReaderView.tsx:1864-1946` | 顶部操作放进不透明深色胶囊，3 秒无操作淡出、轻点屏幕再现。 |
| K-03 | 角色本跨页 | 跨页时放大只针对单页视图层缩放，另一半页不跟着整体缩放拖动 | 尼尔森 #3 用户控制 / 空间一致性 | **P1** | `ReaderView.tsx:1231-1291`, `ReaderView.tsx:1980` | 跨页放大时把两页合进同一个缩放容器中作为整张纸一起缩放和拖动。 |
| K-04 | 角色本全屏 | 全屏后双指放大小于阈值或翻页（`zoomIndex` 变化）会自动重置回 `1` 倍原大小 | 全应用手势规则：双指捏合缩放并保持倍数 | **P1** | `ReaderView.tsx:1196-1208`, `ReaderView.tsx:1282-1286` | 移除翻页时对 `zoomScale` 的强制归 1，保持当前倍数并把平移归到新页左上角；仅双击或捏回才恢复整页。 |
| K-05 | 局内各页 | 开局后左下角小游戏入口按钮消失（目前 `MinigameEntryButton` 仅挂载在大厅页与等待页） | 用户要求（开局后应在左下角常驻） | **P1** | `LobbyScreen.tsx:180`, `WaitingScreen.tsx:131`, `MinigameEntryButton.tsx:27-66` | 确认并统一局内入口规范（若按本次要求需左下角常驻，则在 `Frame` 底部左侧挂载；需与补稿第 6 节冲突点对齐后定稿）。 |

> 注：K-05 与 `.local/design/第二版/新页/补稿-平板卡片与小游戏.md` 第 6 节（「游戏中不再显示右上角悬浮圆钮……游戏中放进设置里作为一行小游戏」）口径存在差异，建议用户拍板后再改。

---

## 四、尼尔森十条启发式汇总（范围内重点）

1. **系统状态可见性**：原生黑板默认坐标偏离视口（B-01）、个人黑板缺少工具栏（B-02）、时间线缩放无当前倍数/复位提示（T-02）、共享黑板在线头像无文字身份（B-12）。
2. **一致性与标准**：个人黑板「按页列表」跳转在原生与 Web 行为不一致（B-08）；独立黑板页右上角 `x` 竟然是切 Tab（B-04）；时间线与黑板的浮层遮罩关闭逻辑不一致（B-03）。
3. **用户控制与自由**：共享黑板「更多」菜单点空白关不掉（B-03）；原生套索/文字模式下无法双指缩放查看（B-10）；时间线双指捏合只有两档跳变（T-02）。
4. **防错与手势冲突**：时间线轻点事件与人名直接弹含「删除/移出」的菜单（T-01、T-04）；原生共享黑板 `pen` 模式让手指也能落笔（B-06）。
5. **识别而非回忆**：时间线的框选与重排靠隐藏的多步点击（T-03），缺少直观暗示。
6. **渐进披露与交互成本**：个人黑板原生工具盒缺失导致连最基础换笔都走不通（B-02）。

---

## 五、网页版 Playwright 走查实测与截图（横屏 / 竖屏 / 减弱动效）

> 环境：隔离静态服务 `http://127.0.0.1:18183`（托管 `dist-web`，完全未触碰本机 `5188` / `8081`），Edge Headless 1180×820（横屏）、768×1024（竖屏）、1180×820 + `reducedMotion: 'reduce'`（减弱动效）。
> 三组均 **0 个 pageerror**。
> 实测复现结论（三组均一致）：
> - `shared-more-menu still open after blank tap: true`（证实 B-03）
> - `timeline-event-menu opened on single tap: true`（证实 T-01）

截图文件（均位于树外 scratch 目录）：
- `C:\Users\ASUS\.t3\userdata\providers\antigravity\de3674b40ff3b0c139ed7e460dded6020e72baa31fdc23e503015a902e1d330d\antigravity-acp\brain\61ae93bd-38f6-438f-9ab6-b05058df139c\scratch\shots\landscape-board-mine.png`
- `C:\Users\ASUS\.t3\userdata\providers\antigravity\de3674b40ff3b0c139ed7e460dded6020e72baa31fdc23e503015a902e1d330d\antigravity-acp\brain\61ae93bd-38f6-438f-9ab6-b05058df139c\scratch\shots\landscape-board-shared.png`
- `C:\Users\ASUS\.t3\userdata\providers\antigravity\de3674b40ff3b0c139ed7e460dded6020e72baa31fdc23e503015a902e1d330d\antigravity-acp\brain\61ae93bd-38f6-438f-9ab6-b05058df139c\scratch\shots\landscape-board-shared-more.png`
- `C:\Users\ASUS\.t3\userdata\providers\antigravity\de3674b40ff3b0c139ed7e460dded6020e72baa31fdc23e503015a902e1d330d\antigravity-acp\brain\61ae93bd-38f6-438f-9ab6-b05058df139c\scratch\shots\landscape-timeline-empty.png`
- `C:\Users\ASUS\.t3\userdata\providers\antigravity\de3674b40ff3b0c139ed7e460dded6020e72baa31fdc23e503015a902e1d330d\antigravity-acp\brain\61ae93bd-38f6-438f-9ab6-b05058df139c\scratch\shots\landscape-timeline-with-event.png`
- `C:\Users\ASUS\.t3\userdata\providers\antigravity\de3674b40ff3b0c139ed7e460dded6020e72baa31fdc23e503015a902e1d330d\antigravity-acp\brain\61ae93bd-38f6-438f-9ab6-b05058df139c\scratch\shots\landscape-timeline-event-menu.png`
- `C:\Users\ASUS\.t3\userdata\providers\antigravity\de3674b40ff3b0c139ed7e460dded6020e72baa31fdc23e503015a902e1d330d\antigravity-acp\brain\61ae93bd-38f6-438f-9ab6-b05058df139c\scratch\shots\portrait-board-mine.png`
- `C:\Users\ASUS\.t3\userdata\providers\antigravity\de3674b40ff3b0c139ed7e460dded6020e72baa31fdc23e503015a902e1d330d\antigravity-acp\brain\61ae93bd-38f6-438f-9ab6-b05058df139c\scratch\shots\portrait-board-shared-more.png`
- `C:\Users\ASUS\.t3\userdata\providers\antigravity\de3674b40ff3b0c139ed7e460dded6020e72baa31fdc23e503015a902e1d330d\antigravity-acp\brain\61ae93bd-38f6-438f-9ab6-b05058df139c\scratch\shots\portrait-timeline-lane-menu.png`
- `C:\Users\ASUS\.t3\userdata\providers\antigravity\de3674b40ff3b0c139ed7e460dded6020e72baa31fdc23e503015a902e1d330d\antigravity-acp\brain\61ae93bd-38f6-438f-9ab6-b05058df139c\scratch\shots\reduced-motion-board-mine.png`
- `C:\Users\ASUS\.t3\userdata\providers\antigravity\de3674b40ff3b0c139ed7e460dded6020e72baa31fdc23e503015a902e1d330d\antigravity-acp\brain\61ae93bd-38f6-438f-9ab6-b05058df139c\scratch\shots\reduced-motion-timeline-event-menu.png`

> 说明：因隔离 SIL 脚本的 Expo Metro 冷启动超时，网页走查改用同一工作树导出的 `dist-web` 演示数据完成界面与交互状态复现；未直接用《请将我深埋》后端数据做在线多人同步压测。
