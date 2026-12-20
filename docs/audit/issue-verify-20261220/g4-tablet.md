# G4 平板端体检结论复核（2026-12-20）

> 历史快照：2026-12-20 在 HEAD 11652572 上的核查记录，文件行号以当时为准。

- 复核仓库：`D:\2\dev\dm`（执行时 `HEAD` 为 `11652572`，在 `24b8edff` 之后；未修改产品代码，未提交，未动其他未提交改动）
- 参考提交：`4cce0c0a` 仅修改 `LocalDmBoardCanvasModule.swift` 中 `PKInk.InkType(rawValue:) ?? .pen`（1 行）；`891a3b23` 仅涉及 PC 主持稿/设置日志/workflow/story-query，未动平板 UI。
- 真机/浏览器限制：本机未启动 `Apple Mobile Device Service`（`usbmuxd socket` 连接失败），无法拉取 iPad 崩溃报告或 jetsam 日志；本次未启动 Expo web dev server，故无 768×1024 浏览器截图。凡缺少崩溃日志/截图/测试输出支撑的条目，按规则统一标为「需要真机」，并在说明中附上当前源码行号与精确尺寸/字节计算。

| 编号 | 体检说法 | 结论 | 证据 | 当前行号 | 说明 |
| --- | --- | --- | --- | --- | --- |
| B5 | iPad 黑板双指放大时，点阵背景按 12000×12000×缩放倍数整张绘制，内存撑爆闪退 | 需要真机 | [ipad-crashes.txt](evidence/g4/ipad-crashes.txt)（无可用设备，未拉到 jetsam/崩溃报告） | `apps/tablet-rn/modules/localdm-pencil-kit/ios/LocalDmBoardCanvasModule.swift`: 556-589, 613, 698-728 | 源码高度吻合：`contentSize = 12000×12000`；`LocalDmDotGridView` 设 `contentMode = .redraw`、`isOpaque = false` 且 `draw(_:)` 全量绘制；`syncContentLayers()` 在滚动/缩放时将 `dotGridView.frame` 与 `readOnlyCanvasView.frame` 设为 `12000×scale`（`scale` 为 0.5–3.0）。按 4 B/px RGBA 估算：1× 为 `576,000,000 B`（约 549 MiB），@2x 逻辑 1.0 为 `2.30 GB`，`scale=3.0` 逻辑 1× 为 `5.18 GB`（@2x 物理后备缓冲约 `20.7 GB`）。`4cce0c0a` 未修此逻辑；实际是否触发 iOS jetsam 强杀需真机实测。 |
| B6 | iPad 时间线格子手写，退出格子后字迹消失：小格子里挂了无限画布，初始视野居中在约 (5920,5950)，坐标没换算回格子 | 需要真机 | 源码核查（无真机录屏/崩溃证据） | `apps/tablet-rn/src/components/TimelineStrokeSurface.tsx`: 86-119, 169-231；`LocalDmBoardCanvasModule.swift`: 613, 698-708 | 源码完全吻合：`TimelineActiveCellCanvas` 在 iOS 直接挂载 `LocalDmBoardCanvas` 且未传入格子偏移/尺寸；原生 `layoutSubviews()` 将 `contentOffset` 居中到 `((12000 - w)/2, (12000 - h)/2)`，对典型 `160×100` 小格正好为 `(5920, 5950)`；退出格子切回静态 SVG 层 `TimelineStaticStrokes` 时，直接按原始坐标绘制，未减去 `contentOffset`。实际消失现象需 iPad 真机复现。 |
| C6 | 平板竖屏 768×1024 连接页，「改用 IP 地址」和「连接」按钮被挤出屏幕 | 需要真机 | 源码计算（未起网页端截图） | `apps/tablet-rn/src/v2-pages/ConnectView.tsx`: 208-256, 390-515；`apps/tablet-rn/src/screens/ConnectScreen.tsx`: 158-160；`apps/tablet-rn/src/v2/theme.tsx`: 151-166 | 静态计算与“直接挤出屏幕”不完全一致：在 `768×1024`（`tall=true`, `s=min(768/834, 1024/1194)=0.8576`）且无软键盘时，垂直堆叠总高约 `96(padding) + 423(取景框+状态) + 21(gap) + 342(标题+房间码+错误行+底栏) = 882 px`（含 `dt=db=12` 安全区约 `906 px`），低于 `1024 px`；且 `ConnectScreen.tsx` 外层已包 `ScrollView`。IP 模式内容更矮。推测可能仅在软键盘弹出或更矮窗口出现遮挡，需真机/768×1024 浏览器截图确认。 |
| C9 | iPad 全屏看图器在主线程读图解码加滤镜；某页解码失败后不清加载中标记，永久空白 | 需要真机 | [ipad-crashes.txt](evidence/g4/ipad-crashes.txt)（无可用设备，未拉到崩溃报告） | `apps/tablet-rn/modules/localdm-image-viewer/ios/LocalDmImageViewerModule.swift`: 171-231（尤其 184, 187） | 源码完全吻合：`enqueueDecode` 启动 `Task { @MainActor [weak self] in ... }` 调用非 `nonisolated` 的 `fetchAndDecode`（内含同步 `Data(contentsOf:)`、`UIImage(data:)` 与 `CIContext.createCGImage`）；且第 187 行 `guard let img = ... else { return }` 失败分支未清理 `self.decodeTasks[index] = nil`（仅第 191 行成功分支清理），后续滑回时被第 172 行 `guard` 永久跳过。是否因此闪退或卡死需真机复现。 |
| D6 | 平板断网时「离线未下载」字样压在大号页码上；页码栏和翻页圆点重叠 | 需要真机 | 源码核查（无断网 768×1024 截图） | `apps/tablet-rn/src/v2-pages/ReaderView.tsx`: 1596-1599, 2757-2805, 2938-2946, 3010-3048；`apps/tablet-rn/src/screens/ReaderScreen.tsx`: 2347-2352；`apps/tablet-rn/src/utils/readerLayout.ts`: 132, 137 | 静态布局未见必然重叠：`offlineMissingBox` 为 flex 纵向居中排布（`gap: 8`），大号页码（`38px`）在「离线未下载」（`16px`）上方；底部 `dotsRow` 位于 `bottom: 66+db`（高 `40`），`pagePill` 位于 `bottom: 46`（带阶段条时再加 `52`）。实际断网态是否受字体回退/安全区影响而重叠，需真机/浏览器截图核实。 |
| D7 | 黑板工具栏 13 个按钮小于 40×40，色块 18×18 | 需要真机 | 源码尺寸核查（无渲染测量截图） | `apps/tablet-rn/src/screens/BoardScreen.tsx`: 1073-1140；`apps/tablet-rn/src/components/PersonalBoardPanel.tsx`: 655-680；`apps/tablet-rn/src/v2/primitives.tsx`: 210 | 部分尺寸与源码吻合：色块 `colorDot` 在 `BoardScreen.tsx` 和 `PersonalBoardPanel.tsx` 中确为 `18×18`；`moreItem`、`toolBtn`、`toolChip` 为小内边距文字按钮（`paddingVertical: 5-8`、字号 `12-13`，理论高度约 `24–32 px < 40 px`）；但共享黑板顶部主栏 `sharedTools` 使用的 `IconButton` / `ExtraIconButton` 为 `46×46`。具体“13 个按钮”清单与热区需真机/浏览器测量。 |
| D8 | 竖屏时间线「+ 时间」按钮跑出右边；选角页第 6 个角色被挡 | 需要真机 | 源码核查（无 768×1024 截图） | `apps/tablet-rn/src/screens/TimelineScreen.tsx`: 566-570, 1865-1875, 2237-2249；`apps/tablet-rn/src/v2/PickView.tsx`: 108-114, 159-160 | 源码显示两处均为横向滚动设计：时间线「+ 时间」位于 `timeline-horizontal-scroll` 末端作为常驻追加列，按列宽向右延伸；选角页底部头像行使用横向 `ScrollView` + 右侧渐隐 `FadeMask`（`768px` 竖屏下 `rowWidth = 768 - 40 - 150 = 578px`，6 个头像按 `faceSize = 60`、`gap = 12`、`paddingHorizontal = 54` 估算约 `528px`，但受选中态缩放、长名字或 `ownerReserve` 影响可能需横滑）。需真机/浏览器截图确认是否被视觉裁切或无法发现。 |
| D9 | IP 输错后直接跳进等待大厅，不能原地改 | 需要真机 | 源码调用链核查（无运行录屏/测试输出） | `apps/tablet-rn/src/screens/ConnectScreen.tsx`: 110；`apps/tablet-rn/src/data/appState.ts`: 2388-2465；`apps/tablet-rn/src/data/route.ts`: 68-80 | 源码调用链完全吻合：`connect()` 在首次 `poll()` 确认可达之前就执行 `this.api = api; this.recomputeStage();`，而 `routeFor()` 中 `local.connected` 只判断 `this.api !== null`（未等 `this.online` 或目录拉取成功）。因此只要 `storyState` 为 `None`/`Preparing`，输错或不可达的 IP 也会立刻切到 `waitingStory` 或 `lobby`。需目标环境或单测实跑后升级为「已证实」。 |
| D10 | 对话输入框不随长文字增高；快速连发时「主持人正在回应」提示压住环节分割线 | 需要真机 | 源码核查（无运行截图） | `apps/tablet-rn/src/screens/TalkScreen.tsx`: 417, 1472, 1886-1927, 3089-3093；`apps/tablet-rn/src/v2-pages/ChatCore.tsx`: 718-731, 921-943, 2183-2196 | 前半句源码吻合：`TalkScreen.tsx` 与 `ChatCore.tsx` 的对话 `TextInput`/`V2TextInput` 均未开启 `multiline`，且高度写死（`SHAPE.androidTouch` / `46`，外层胶囊固定 `64`），长文字无法自动增高。后半句：`chat-nb-wrap` 浮条绝对定位在 `bottom: 78`（`hostBusy` 时显示波形状态），提示文字本身走 Toast（`TalkScreen.tsx:417, 1472`）；快速连发时是否压住环节分割线需真机/浏览器截图核实。 |
| E3 | 平板 lint 有 102 条警告 | 已证实 | [tablet-lint.txt](evidence/g4/tablet-lint.txt)、[tablet-lint-summary.txt](evidence/g4/tablet-lint-summary.txt) | `apps/tablet-rn`（全量 ESLint） | 实跑 `pnpm run tablet:lint` 退出码 `0`，输出 `✖ 102 problems (0 errors, 102 warnings)`。按规则分类：`@typescript-eslint/no-unused-vars` 共 `70` 条，`react-hooks/exhaustive-deps` 共 `32` 条。 |

## 结论统计

- 已证实：1 条（E3）
- 已证实但现象不同：0 条
- 不成立：0 条
- 已修复：0 条
- 需要真机：9 条（B5、B6、C6、C9、D6、D7、D8、D9、D10）

## 证据文件清单

- `docs/audit/issue-verify-20261220/evidence/g4/ipad-crashes.txt`：`pwsh -File scripts/ipad-device.ps1 crashes` 完整输出（失败原因：`Apple Mobile Device Service` / `usbmuxd socket` 不可用）。
- `docs/audit/issue-verify-20261220/evidence/g4/tablet-lint.txt`：`pnpm run tablet:lint` 完整输出（0 errors, 102 warnings）。
- `docs/audit/issue-verify-20261220/evidence/g4/tablet-lint-summary.txt`：按 ESLint 规则分类统计结果。
