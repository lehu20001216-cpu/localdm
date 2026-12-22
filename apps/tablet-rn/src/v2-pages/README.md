# 第二版平板剩余界面

> 文中作为「旧代码」对照的 `ReadingSheet.tsx`、`RoleSheet.tsx`、`PhaseSheet.tsx` 已在 `ec4a63fd` 删除；提到的 `__tests__/noHandMotion.test.ts` 已在 `c149b45f` 删除，颜色字面量目前没有自动检查。对照表只说明当时的来源。

这里放第二版平板除选角（`PickView`）与线索（`CluesView`）外的界面组件。外观、字号、间距、动效曲线与状态切换严格对照设计稿源码，只接收数据和回调，不碰网络、存储、权限与真实状态；`src/v2` 原有文件未作任何改动。

---

## 在 `v2-pages` 补充的共用组件与原因

| 新增文件 / 符号 | 为什么需要补充 |
|---|---|
| `icons.tsx` (`ExtraIcon`, `ExtraIconButton`, `ModelLogo`, `formatModelName`) | `src/v2/kit.tsx` 的 `ICONS` 只有选角/线索/顶栏用到的 14 个图标；对话、私聊、阅读、控场、连接页还需要 `play`/`pause`/`stop`/`plus`/`mic`/`send`/`hint`/`card`/`undo`/`redo`/`trash`/`hand`/`hl`/`rub`/`pen`/`share`/`eye`/`dev`/`more`/`cam0` 以及 OpenAI/Claude 模型标志（规整模型名调用 `publicHostModelLabel`）。 |
| `kitExtra.tsx` (`WaveBars`, `PageDots`, `HoldRingInline`, `HoldUnderlineText`, `ChatAvatarThumb`, `ChatAvatarButton`, `PieRing`, `FloatingPill`, `DownloadBannerPill`, `HostStatusPill`, `BackdropBlur`, `AdminNoticeBanner`) | `src/v2/kit.tsx` 缺少 26px 行内按住圆环（推进条）、带下划线进度按住文字、声纹柱状图、分页圆点滑动窗（`.pc/.ds`）、带边框/长按提及的聊天头像、顶部悬浮胶囊（下载进度/中断/主持状态/私密答题收起入口）、抽屉/弹窗磨砂遮罩（`.mk/.mk.d`）以及全局「成为管理员」横幅。 |
| `AvatarPickerModal.tsx` | 原有 `AvatarPicker` 使用旧版 `GlassModal` 和 `ThemeContext`，这里按第二版 `.dg.w`/`.avs` 外观补出模型+角色+MBTI 选头像弹窗。 |
| `PenToolbar.tsx` (`PenToolbar`, `InkCanvasOverlay`, `shouldCaptureInk`) | 实现第二版 `.pen` 悬浮画笔条（钢笔/荧光笔/橡皮擦、三色圆点、撤销/重做）与 `.ink` 纸面墨迹叠加层；守住「笔随时可写、手指仅开『手指书写』才写」。 |
| `ReadingSettingsModal.tsx` | 实现第二版 `.dg` 阅读设置居中弹窗，保留旧 `ReadingSheet.tsx` 全部 8 项设置（布局/主题/纸张/翻页及折叠的玻璃/壁纸/离线/体验导出）。 |
| `PdfExportModal.tsx` | 实现第二版 `.pdf` 导出角色本弹窗四态（选范围/生成进度底向上亮起/已生成分享/失败重来），对应 `Shell.tsx` 导出浮层。 |
| `RoleSeatModal.tsx` | 实现第二版 `.seat0` 座位弹窗（更换头像/换电脑/按住退出角色），对应旧 `RoleSheet.tsx`。 |
| `DevicesModal.tsx` | 实现第二版 `.dg.dvl` 已连平板弹窗，后续等待页、大厅页与控场顶栏共用，对应旧 `DevicesPopover.tsx`。 |
| `StoryPickerModal.tsx` | 实现第二版 `.dg + .pks` 横向封面选剧本弹窗，配合控场「切换剧本」确认后弹出。 |
| `kitExtra.tsx` 新增 `PhaseHoldDial` / `StoryCoverArt` | `src/v2/kit.tsx` 的 `HoldDial` 不含 28 环节分段外弧环（`arcs`）及 `.ncv` 无图渐变竖排封面，在这里包一层复用意图。 |

---

## 1、2. 对话和私聊

已换成第三版：`src/v3/Talk.tsx`（大家和只给主持人同一页）、`Composer.tsx`（输入条）、`TalkMessage.tsx`（一句话）、`Secret.tsx`（写私密答案）。接线在 `src/screens/ChatPort.tsx`。这里的 `ChatCore.tsx` 只剩转出，REQ-0305 的考卷按路径查它。

---

## 3. 角色本与手册、真相：`ReaderView`（含 `PenToolbar`、`ReadingSettingsModal`、`PdfExportModal`、`RoleSeatModal`）

同一套纯 UI 阅读器 `ReaderView` 通过 `section: 'book' | 'manual'` 分别服务「角色本」与「流程手册 / 真相复盘」，只收数据与回调，不碰网络、存储与权限。另于 `kitExtra.tsx` 补全交互式 `PageDots`、禁用空心圆按钮 `V2RoundButton`、按住清空底层进度钮 `HoldIconButton` 与顶栏下层授权重确认遮罩 `ReauthOverlay`。

### Props 接线表

| 组件 / props | 对应旧代码（`src/screens/ReaderScreen.tsx`、`BookView.tsx`、`Shell.tsx` 等） |
|---|---|
| `ReaderView.section` | `'book'` 对应角色本模式（`isRole=true`）；`'manual'` 对应流程手册与真相复盘模式（`isRole=false`） |
| `frame` | `Shell.tsx` 中 `FrameProps`（顶栏座位、管理员/设备入口、当前环节、网络重连状态、设置按钮与底部五页导航） |
| `pages` / `displayTotalPages` | `pageKind` 对应的页面图片列表；角色本第 0 项传 `{ isCover: true, pageNum: 0, source: roleCover }`，正文 `pageNum` 从 1 起；`offlineMissing` 来自 `readerCache` 离线检查结果 |
| `currentIndex` / `onChangeIndex` | `ReaderScreen.tsx` / `BookView.tsx` 的 `currentPage`（含封面 `showingCover`）与 `setCurrentPage` |
| `openedPages` / `unsealHoldMs` / `onUnsealPage` | `app.openedPages`、`dur('sK.holdUnseal')`、`app.openPage(pageNum, ...)`；封面不占页数，正文须从 `1..N` 顺序逐页长按拆封 |
| `hasTruth` / `manualTab` / `onChangeManualTab` | `hasTruth`、角色或流程下 `app.viewingTruthInHandbook` 与 `setViewingTruthInHandbook`；对所有平板全程开放，不设门槛或管理员限制 |
| `layout` / `onChangeLayout` | `app.readingLayout`（`'orig' | 'fit' | 'two'`，`two` 对应双页跨页）与 `app.setReadingLayout`，兼容捏合与设置里切换 |
| `paperTone` / `flipMode` | `app.paperTone`（`'orig' | 'eye' | 'nr'`）与 `app.flipMode`（`'swipe' | 'tap'`） |
| `strokesByKey` / `penTool` / `penColor` / `fingerWriting` 等手写回调 | `PensBar.tsx` 与 `app.readerNotes`（`tool`、`penColorKey`、`undoStroke`、`redoStroke`、`clearPageStrokes`、`strokesFor`）以及全屏手写「手指书写」开关；容器接线可在 iOS 叠加原生 `PencilKitBridge` 并调用 `onStylusActivate` |
| `zoomIndex` / `onChangeZoomIndex` | `ReaderScreen.tsx` 的 `viewerPage`、`handleOpenFullscreen` 与 `toggleImmersive` |
| `jumpOpen` / `onChangeJumpOpen` | `ReaderScreen.tsx` 的 `jumpOpen` / `setJumpVisible` |
| `pdfModal` / `onOpenPdf` (`PdfExportModal`) | `Shell.tsx` 中角色本导出弹窗状态（选范围/生成进度/完成分享/失败重来）与导出文件、仅导出已拆含批注动作 |
| `settingsModal` (`ReadingSettingsModal`) | `components/ReadingSheet.tsx` 全套开关（布局、主题、纸张、翻页、玻璃、壁纸、离线检查清除、体验记录导出） |
| `seatModal` (`RoleSeatModal`) | `components/RoleSheet.tsx`（头像、角色名、座号、`serverAddress` 换电脑、`app.release()` 按住退出角色） |
| `reauthorizing` / `downloadBanner` / `hostStatus` / `adminNotice` | `Shell.tsx` 阅读授权重确认状态、`downloadBannerVisible`、`hostSpeaking`/`hostBusy` 悬浮状态条与 `App.tsx` 管理员提示 |

### 旧功能核销与新位置对照

| 旧功能 | 新界面位置 |
|---|---|
| 单页 3D 舞台（当前页居中，左右两侧斜立暗化）与滑动/点击翻页 | `ReaderView` `layout === 'orig'` 舞台（±1 侧页缩放 0.82 倾角 ±22°；点击侧页直接切换；打开「点击翻页」时点左右 28% 边缘翻页） |
| 捏合进出双页跨页（`BookView`）与封面独页配对规则 | `ReaderView` `Gesture.Pinch`（`< 0.8` 进 `'two'`，`> 1.25` 回 `'orig'`）及设置切换，严格按 `(0)`、`(1,2)`、`(3,4)` 对开铺页 |
| 原样 / 适宽阅读模式切换 | `ReadingSettingsModal` 与 `ReaderView` `layout === 'fit'` 垂直可滚大图 |
| 角色本顺序长按拆封（`.sl`），封面不封锁且不占页码 | `SealedFace`：封面直接可读可跳；仅 `pageNum === openedPages + 1` 可按住 850ms 自底向上染金拆开，越页点击给出轻提示「先拆第 X 页」 |
| 全屏放大阅读（`.zm/.zb`）+ 点空白关闭 + 左右切页 | `ReaderView` 点击已拆正文页进入放大层，顶部居中页码+操作胶囊，点击图片周围空白区或 `×` / 返回键关闭 |
| 纸张滤镜（原色 / 护眼 / 夜读）+ 扫描白边 1.4% 裁切 | 非封面正文统一四边裁 1.45% 并叠纸色样式；封面与手册封面保持原彩不偏色 |
| 手写笔随时写、手指仅开「手指书写」才写 + `.pen` 悬浮工具条 | `InkCanvasOverlay` + `shouldCaptureInk` 守门；右上 `.pen` 竖条切工具（钢笔/荧光笔/橡皮）、三色（墨黑/黄铜/朱红）、撤销/重做，放大顶栏含「手指书写」与 850ms 底线清空 `HoldIconButton` |
| 流程手册与真相复盘顶部居中切换，所有平板随时可用 | `section === 'manual'` 且 `hasTruth` 时顶部居中展示 `Tabs`（流程手册 / 真相复盘），无封印与权限锁 |
| 底部交互式点阵页码条 `.rl` + 切页瞬态页码胶囊 `.pb` | `PageDots` 支持左右滑动、半区点击翻页及未拆/未载入半透明区分；页码变更时上方浮现 1.1s 当前页码 |
| 跳页网格弹窗（`.ov`：横 6 列/竖 4 列，未拆显示数字与「还没拆封」） | 顶栏 `grid` 开启全屏跳页浮层，当前页亮金框，点击空白关闭 |
| PDF 导出四态、阅读设置完整版（含折叠平板离线与体验导出）、座位管理弹窗 | 分别封装为 `PdfExportModal`、`ReadingSettingsModal`、`RoleSeatModal`，均带磨砂底栏且支持点空白关闭 |
| 壳层重确认阅读授权、下载横幅、主持状态条与离线缺页占位 | 对应 `ReauthOverlay`（`zIndex: 15` 保留顶栏可点）、`DownloadBannerPill`、`HostStatusPill` 与 `offlineMissing` 虚线卡 |

### 与设计稿的差异及理由

1. **纸张色调与封印纸色用合法语义 Token 替代静态 CSS 滤镜**：在 Web 预览保留设计稿 CSS `filter`（夜读反色、护眼黄纸、夜场暗化）；Native 端 React Native 图像不支持 CSS `filter` 链，改以半透色罩层（取自 `COLORS.day.plank1`、`APP_COLORS.tint22160C`、`fade()`）做视觉近似；画笔三色取自 `COVER.lo`、`APP_COLORS.tintC49545`、`APP_COLORS.tintC0392B` 以严守 `__tests__/noHandMotion.test.ts`（不增新颜色字面量、不改 `src/v2`）。
2. **扫码裁边实现方式**：原稿 HTML 用 CSS `object-view-box: inset(1.4%)`，Native 与部分移动端内核对该属性支持有限，参照 `src/v2/ClueCard.tsx` 改用绝对定位 `-1.45%` 配合父级 `overflow: 'hidden'`，在 Web 与原生端一致裁去扫描白边。
3. **跨页 3D 翻页细节与原生 PencilKit**：原稿 HTML `.lf` 与双页模式通过 `translateX` + `scale` 瞬滑对齐，未使用纸页中缝卷曲特效；如需保留原生端 `PencilKit` / `Skia` 高精度压感，由外层容器在 `ReaderView` 纸面位挂载 `PencilKitBridge` 或将笔画同步进 `strokesByKey`。
4. **跳页网格标题栏固定在顶部**：原稿 `.ov` 标题定位在滚动容器绝对顶端；页数较多（如 42 页）向下滚动时若随内容滚走会导致找不到关闭钮，RN 端将其固定于滚动网格上方并留足 `86px` 顶距，首屏观感一致且滚动不断触。
5. **超长角色名/环节名顶栏防折行兜底**：因公用顶栏 `src/v2/Frame.tsx` 不可改动，且其环节序号 `<Text>` 缺少 `flexShrink: 0`，极长角色名或环节名同屏时会把中文数字「十五」挤成两行压到正文页上；`ReaderView` 对转交 `<Frame>` 的展示文本增加了横屏角色名 8 字、环节名 12 字截断省略，建议后续在 `src/v2/Frame.tsx` 为序号补齐 `numberOfLines={1}` + `flexShrink: 0`。

---

## 4. 控场抽屉：`PhaseDrawer`（含 `DevicesModal`、`StoryPickerModal`、`PhaseHoldDial`）

右侧滑出抽屉，支持点空白与向右滑关闭；只接收当前环节、五种状态、设备与剧本数组及回调，不碰真实会话控制、切本请求或导航跳转。

### Props 接线表

| 组件 / props | 对应旧代码（`PhaseSheet.tsx`、`DevicesPopover.tsx`、`Shell.tsx`） |
|---|---|
| `PhaseDrawer.visible` / `onClose` | `PhaseSheet` 的 `visible` / `onClose`（点空白遮罩、右滑超 64px 或速度超 500、Android 返回键 / Web Esc 关） |
| `phases` / `currentPhaseIndex` | `ui.phases`（映射 `{ id, title, description: index === currentPhaseIndex ? ui.hint : undefined }`）与 `currentPhaseIndex`（打开时自动滚到视口中部） |
| `mode` (`'pre' | 'mid' | 'checkpoint' | 'correction' | 'last'`) | `startCtl?.visible` → `'pre'`；`(ui.remainingCheckpoints ?? 0) > 0` → `'checkpoint'`；`hasPendingCorrection` → `'correction'`；`isLastPhase` → `'last'`；其余 `'mid'` |
| `remainingCheckpoints` / `correctionText` | `ui.remainingCheckpoints`；`ui.hostActions?.correctionText` |
| `onConfirmCorrection` / `onDismissCorrection` | `app.adminAction('confirm-correction' / 'dismiss-correction', ...)` |
| `isAdmin` / `adminName` / `adminAvatar` | `app.isAdmin`；`adminCaption(ui)` 或唯一管理员名；对应头像（非管理员时底部仅显示管理员头像与「管理员是 X」） |
| `paused` / `submitting` / `holdMs` | `isPaused`（`pauseCtl?.label === '继续本局'`）；`submitting`；`HOLD_ACTION_MS` / `dur('t7...')` |
| `onStartGame` / `onAdvancePhase` / `onOverrideCheckpoint` | `app.executeFlow('Start' / 'Advance', { ...ctx, overrideCheckpointGate })` |
| `onTogglePause` / `onReplay` | `app.executeFlow('PauseResume', ctx)` / `app.adminAction('replay', ...)` |
| `onHostCommand` (`'opening' | 'ask-status' | 'ask-rules'`) | `app.adminAction(action, ...)` |
| `onRevertPhase` / `onRevealTruth` | `HoldUnderlineText` 长按触发 `app.executeFlow('RevertPhase' / 'Reveal', ctx)` |
| `stories` / `onSelectStory` | 确认「切换剧本？」后由 `app.fetchPackages()` 加载，选定调 `app.adminAction('open', pkg.id, ctx)` |
| `onRestartGame` / `onEndGame` | 经过二次确认对话框确认后调 `app.adminAction('restart' / 'end', ...)` |
| `devices` (`DevicesModal`) | `app.catalog.devices`（映射 `{ id, name: d.label, avatar, isSelf: d.isSelf, isAdmin: d.isAdmin, online: d.online !== false }`），同时供顶栏独立 `DevicesModal` 与抽屉内「设备」子面板复用 |

### 旧功能核销与新位置对照

| 旧功能 | 新界面位置 |
|---|---|
| 全部环节纵向路线图（已过暗化、当前高亮放大+说明、未来待行） | `PhaseDrawer` 上半部渐变遮罩列表，自动滚动居中当前环节，当前项 33px 金色宋配中文数字序号 |
| 右滑关闭、点空白关闭、Esc/返回关闭 | `Gesture.Pan()` 跟手滑动关闭 + `BackdropBlur` 点击关抽屉 |
| 控场五态（开局前、中局、卡点阻塞与强行进入、AI 纠错确认/忽略、最后一环结束本局） | 中央提示/纠错条（`待确认 AI 纠错` + `忽略`/`确认`、`还有 N 个卡点没过` + `仍然进入`）与底栏主按钮自适应切换 |
| 带环节进度外弧的 850ms 按住主圆钮 (`HoldDial` + 弧段) | `PhaseHoldDial` 外圈围绕 `phases.length` 等分进度弧（已过半亮金、当前加粗亮金、未到暗细弧），开局前传 `-1` 全暗 |
| 管理员底栏四钮（暂停/继续、重播、设备、更多） | 抽屉底 `.tl` 均匀四钮；点「设备」内嵌查看平板连线，点「更多」展开两列 8 项工具网格 |
| 更多操作危险保护：按住退回上一环、按住公开真相 | `HoldUnderlineText` 需按满 850ms，松手立即取消退回 |
| 切换剧本 / 重新开始 / 结束本局二次确认与横向封面选本 | 全部经过 `Dialog` + `V2RoundButton` 确认；选「选剧本」后弹出 `StoryPickerModal`（支持 `.ncv` 无图渐变竖排降级） |
| 顶栏点「管理员」弹出独立平板设备列表弹窗 | `DevicesModal` 独立居中磨砂卡片（显示在线数与本机/管理员/离线标识） |
| 非管理员视角只看流程与当前管理员信息 | 隐藏主圆钮、`paused` 之外的所有控场面板与 `.tl`，底栏显示管理员头像 + 「管理员是 X」 |

### 与设计稿的差异及理由

1. **内嵌「设备」列表超出高度支持滚动**：设计稿 6 台平板一屏放得下；R2 起将最大高度调至 `308px` 完整容纳第 6 行而不截断，超过 6 台时底部加渐隐与「共 N 台平板，可上下滑动」提示，避免把工具栏 `.tl` 顶出抽屉视口。
2. **「更多」里各按钮均始终可达**：设计稿未区分是否联网，这里通过纯 UI 回调交由容器在 `app.online` / `ui.hostActions` 下拦截禁用（保留 `submitting` 全局防并发锁）。
3. **阶段列表首尾渐隐用上下渐变层替代 CSS Mask**：React Native 无通用跨端 `maskImage`，改用与 `mix(c.pop, 0.97)` 同色系渐变条柔化首尾边缘（并修正 `row.y - vh / 2 + 20` 滚动居中对齐）。
4. **确认弹窗同步虚化抽屉与空态外圈占位**：二次确认弹层加 `BackdropBlur` 使右侧抽屉一并模糊；无阶段数据时 `PhaseHoldDial` 绘制淡色占位轨圆且按钮显示「等待开局」并禁用；取消/重开文案均衡断行避免末行寡字。
5. **无图剧本渐变配色取自 `APP_COLORS` 合法深色渐变对**：因 `noHandMotion.test.ts` 禁止组件内写 `#hex`，`StoryCoverArt` 降级底色复用 `appColors.ts` 中的 6 组深色令牌（如深青墨 `tint294957`/`tint0E1B22`、绛红、深紫、墨绿等），与设计稿深色调视觉保持一致。

---

## 5. 等待页面：`WaitingView`

连接主机后等待主持人打开剧本并确认四项材料就绪；纯展示 + 回调结构，支持内置/外接平板列表、阅读设置弹层与成为管理员悬浮条。

### Props 接线表

| Props / 回调 | 对应旧代码（`src/screens/WaitingScreen.tsx` & `App.tsx`） |
|---|---|
| `mode` (`'waiting' | 'ready' | 'reconnecting' | 'opened'`) | `!app.online` → `'reconnecting'`；`app.catalog.storyState === 'Ready'` → `'opened'`；`app.stage === 'preparing'` 且四项已齐 → `'ready'`；其余 `'waiting'` |
| `hostAddress` | `app.serverAddress?.replace(/:\d+$/, '')`（如 `'192.168.1.20'`） |
| `peers` (`{ id, label, isSelf }[]`) | `app.catalog.devices` 前 4~6 台或全量映射，清理 `[0-9]+号 · ` 前缀并高亮 `isSelf` |
| `deviceCount` / `modalDevices` | 在线台数 `onlineCount`（顶栏 `N 台平板`）；完整 `app.catalog.devices`（点顶栏打开 `DevicesModal`） |
| `readiness` (`{ role, cards, handbook, truth }`) | 旧 `WaitingScreen.tsx` 中 `prepStage`（角色本、线索卡、手册、真相四项准备状态） |
| `openedStory` (`{ title, playerCount, cover }`) | `app.catalog.storyTitle`、`app.catalog.roles.length` 及剧本真实封面图 |
| `onChangePc` | `app.disconnect()`（顶栏左上「换电脑」） |
| `onEnterRolePick` | `app.enterRolePick()`（开本揭晓主圆钮「选角」） |
| `onOpenDevices` / `onOpenSettings` / `settingsModal` | `DevicesModal`（未传 `onOpenDevices` 时由组件内置状态打开）与 `ReadingSettingsModal` |
| `adminNotice` / `tip` / `onDismissTip` | 成为管理员悬浮条 `adminNotice` 与轻提示 `Toast` |

### 旧功能核销与新位置对照

| 旧功能 | 新界面位置 |
|---|---|
| 连接状态指示与「换电脑」快捷退回 | 顶栏左侧胶囊「换电脑」图标钮 + 单行 `已连 / 正在重连 IP` 文案 |
| 平板人数统计与全部已连设备查看 | 顶栏右侧胶囊 `N 台平板`（点击打开 `DevicesModal`）+ 中央设备列表 `.dvs`（本机高亮） |
| 通用外观/阅读设置入口（日夜、玻璃等） | 顶栏右侧齿轮图标钮（打开 `ReadingSettingsModal`） |
| `preparing` 分段材料完成度与等待呼吸灯 | 中央 `BreathingLamp`（支持减少动态效果）+ 四项材料文字就绪状态（`角色本` `线索卡` `手册` `真相`） |
| 主持人开本揭晓与「去选角色」主行动 | `mode === 'opened'` 展示竖版 350×514 剧本封面（无图自动降级 `.ncv` 竖排）+ 书名 + 人数 + `V2RoundButton`「选角」 |

### 与设计稿的差异及理由

1. **顶栏与中央设备列表同时兼容超多设备与空态**：当 `peers` 为空时显示「等待其他平板加入」，当存在超过 6 台设备时 `.dvs` 使用 `flexWrap: 'wrap'` 居中折行，并在点击顶栏 `N 台平板` 弹出的 `DevicesModal` 中完整滚动展示全部设备。
2. **「选角」揭晓卡片无封面降级**：`StoryCoverArt` 在无封面图或图片加载失败时自动降级为竖排宋体标题渐变封面，避免旧代码大字白底硬切或破图。

---

## 6. 大厅页面：`LobbyView`

连接主机后浏览已导入剧本、查看角色公开介绍、由管理员按住选定并等待其他平板；纯展示 + 回调结构，支持空状态刷新、无封面剧本竖排降级与非管理员视图。

### Props 接线表

| Props / 回调 | 对应旧代码（`src/screens/LobbyScreen.tsx` & `App.tsx`） |
|---|---|
| `stories` | `app.fetchPackages()` 返回的 `PackageSummary[]` 映射（含 `id`、`title`、`playerCount`、`durationLabel`、`cover`、`synopsis`、`roles`） |
| `activeIndex` / `onChangeIndex` | `activeIndex` / `setActiveIndex`（受控或非受控，支持横滑与点侧封面/圆点切换） |
| `selected` / `peers` | `openingPhase === 'waiting'` 或已选定本局剧本时切入「已选定《X》，等其他平板」与 `.dvs` 平板名单 |
| `isAdmin` / `hasAdmin` | `app.isAdmin` / `app.catalog.hasAdmin`（决定显示 `HoldDial`「选定」或「等管理员选剧本 / 请在电脑上选剧本」） |
| `busy` / `loading` / `holdMs` | `busy`、`loading`、`900ms` 长按阈值 |
| `hostAddress` / `deviceCount` / `modalDevices` | `app.serverAddress?.replace(/:\d+$/, '')`、在线台数与 `app.catalog.devices` |
| `onChangePc` / `onRefresh` / `onSelectStory` | `app.disconnect()`、`refreshPackages()`、`app.adminAction('open', pkg.id, ctx)` |
| `onOpenDevices` / `onOpenSettings` / `settingsModal` | `DevicesModal` 与 `ReadingSettingsModal` |
| `adminNotice` / `tip` / `onDismissTip` | `adminNotice` 悬浮条与轻提示 `Toast` |

### 旧功能核销与新位置对照

| 旧功能 | 新界面位置 |
|---|---|
| 顶栏「已连主机 / 换电脑 / N 台平板 / 设置」 | 顶栏 `.tp0` 左侧胶囊「换电脑」+ `已连 IP`，右侧胶囊 `N 台平板`（弹 `DevicesModal`）+ 设置按钮 |
| 空状态「电脑上还没有导入剧本」+ 刷新 | `stories.length === 0` 时居中展示提示与 `re` 圆形刷新按钮 |
| 横向 3D 剧本封面轮播（左右滑、点侧封面、圆点分页） | `LobbyCoverCard` 环形位移缩放舞台 + `Gesture.Pan` + `PageDots` |
| 角色列表与点击查看角色公开背景 | `.rs` 横向角色名条，点击切换高亮并替换下方 `.sy` 简介（无简介时显示「角色档案尚未公开。」） |
| 管理员按住选定 / 非管理员等待提示 | 管理员右下（竖屏底中）显示 `HoldDial`「按住 / 选定」；非管理员显示「等管理员选剧本」 |
| 选定后等待其他平板 | `selected=true` 时收起侧边封面、角色条与圆点，居中展示「已选定《X》，等其他平板」与 `.dvs` |

### 与设计稿的差异及理由

1. **角色条超出单行改为横向滚动**：为避免多角色（如 14 人本）折行把简介推到底部与 `PageDots` 重叠，`rolesRow` 采用单行居中可横滑的 `ScrollView`。
2. **空态刷新按钮底色**：使用 `c.soft` 无边框圆底替代 `Capsule` 深色描边胶囊，贴近设计稿 `.ic.b` 的轻盈视觉。
3. **日间非当前封面暗化**：RN 无 CSS `filter: saturate(.75)`，用 `c.bg` 半透轻遮罩替代整卡降透明度，避免次级封面透底发灰。

---

## 7. 连接页面：`ConnectView`

扫码或输入 4 位房间码 / IP 地址与端口连接主持电脑；纯展示 + 回调结构，支持 Native 相机插槽与 Web/占位二维码扫描框。

### Props 接线表

| Props / 回调 | 对应旧代码（`src/screens/ConnectScreen.tsx`） |
|---|---|
| `status` (`'probing-saved' \| 'searching' \| 'not-found' \| 'connected' \| 'invalid-code' \| 'no-camera'`) | `app.discoveryStatus`、相机权限与扫码/校验结果映射 |
| `inputMode` / `onChangeInputMode` | `inputKind`（`'code'` 对应 `'roomCode'`，`'ip'` 对应 `'ip'`） |
| `roomCode` / `onChangeRoomCode` | `roomCode`（4 位数字房间码） |
| `ipSegments` / `onChangeIpSegments` | `segs`（`[a, b, c, d, port]` 五段数字，支持首格粘贴 `192.168.1.20:5188` 自动拆分） |
| `connectedAddress` / `errorMessage` | `okAddress` / `roomCodeError` |
| `cameraPreview` | Native 端注入 `CameraView` 的插槽（未传时渲染带扫光与四角框的占位取景器） |
| `onConnect` / `onOpenSystemSettings` | `handleManualConnect()` / `Linking.openSettings()` |
| `adminNotice` / `tip` / `onDismissTip` | 悬浮条与轻提示 `Toast` |

### 旧功能核销与新位置对照

| 旧功能 | 新界面位置 |
|---|---|
| 取景框四角呼吸、扫描线与扫码锁定收角 | 左侧（竖屏上方）500×500 `.vf` 容器，连接成功时四角 `scale(1.15)` 且隐藏扫描线 |
| 相机不可用引导去系统设置 | `status === 'no-camera'` 时取景框内居中显示 `cam0` 图标、「相机不可用」与「打开系统设置」 |
| 取景框下方搜索/连接状态文案 | `.vst` 居中状态文案（找上次 / 局域网 / 没找到 / 已连上 IP） |
| 4 位房间码与 5 段 IP+端口切换输入（含粘贴整串地址自动拆分） | 右侧（竖屏下方）`.cn0`，底部左侧 `TextButton`「改用 IP 地址 / 改用房间码」切换，输入状态保留 |
| 错误提示与连接主按钮（搜索中且未满 4 位禁用） | `.er` 错误提示 + `V2RoundButton`（「搜索中」空心禁用态 / 「连接」金色按钮） |

### 与设计稿的差异及理由

1. **取景框高光渐变**：RN `LinearGradient` 不支持 CSS 多层 `radial-gradient` 聚光斑，采用 `COVER.mid → COVER.lo` 双色斜向渐变近似，整体质感一致。

---

## 8. 下载页面：`DownloadView`

展示四叠阅读材料的离线缓存进度、空间不足缺口与重检、断线重试及「先进去 / 开始」入口；纯展示 + 回调结构。

### Props 接线表

| Props / 回调 | 对应旧代码（`src/screens/DownloadScreen.tsx`） |
|---|---|
| `status` (`'downloading' \| 'shortage' \| 'disconnected' \| 'done'`) | `mode`（`'progress'` / `'shortage'` / `'offline'`）与 `isComplete` 映射 |
| `percent` | `app.downloadPercent`（0–100） |
| `availableMb` / `requiredMb` | `app.downloadSpaceShortage`（字节转 MB） |
| `stacks` | `readerCacheProgress(...)` 映射为四叠材料（`角色本`、`流程手册`、`真相复盘`、`线索卡`）的 `progress` 与封面图 |
| `onRecheck` / `onRetry` / `onEnter` | `handleRecheckShortage`、`handleRetryOffline`、跳过/进入阅读动作 |
| `adminNotice` / `tip` / `onDismissTip` | 悬浮条与轻提示 `Toast` |

### 旧功能核销与新位置对照

| 旧功能 | 新界面位置 |
|---|---|
| 总体进度大字与状态副标题 | 顶部 `.dl0`（`61%` / `还差 37 MB` / `都存好了` + 对应副标题） |
| 四叠材料进度展示（横屏 4 列、竖屏 2×2） | `.stk` 四叠卡片，底层灰度暗化，上层按 `progress%` 自底向上亮起并伴随金线扫过 |
| 空间不足「清理后重新检查」与断线「重试」 | 右下 `.dlg` 左侧 `TextButton`（仅在对应状态显示） |
| 「先进去 / 开始」主圆钮 | 右下 `.dlg` 右侧 `V2RoundButton`（存好了显示「开始」，其余显示「先进去」） |

### 与设计稿的差异及理由

1. **未亮起卡片遮罩底色**：`stackMedia` 保持透明底色，使日间模式 `grayscale(1) opacity(0.28)` 自然融入 `#ebe8e1` 浅色纸底，避免深色容器透出黑块。
2. **百分比与副标题间距**：`isPercentHero` 时收紧 `marginTop` 以贴近设计稿视觉基线。
