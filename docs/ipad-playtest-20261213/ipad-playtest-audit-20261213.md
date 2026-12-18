# 平板实玩跨端审查 · 2026-12-13

> 历史快照：内容停在 2026-12-13，不再更新，文中的路径、文件名和状态可能已过时。

工作树 `fix/ipad-playtest-20261213`，对照 `c5a1b322` **加带入的未提交工作**。本次是源码走查与合成回归，不是实机通关。下文文件名默认位于 `apps/tablet-rn/src/`；Swift 入口在 `apps/tablet-rn/modules/localdm-pencil-kit/ios/LocalDmPencilKitModule.swift`。所有门槛以用户最新要求为准。

## 证据与限制

- 旧崩溃包的 10/10 份记录都是 SIGABRT，经过 UIKit 检查展示方向的调用栈；匹配旧候选 UUID `6da3dfc4…`、1.0.0 (2)。同构建号另有不同二进制，**当前安装包和发布版状态未确认**。未连上 iPad，没有证据证明新版本不再闪退。详见[基线](./ipad-playtest-baseline-20261213.md)。
- 依据为合成主机响应、状态机、组件及源码。Jest 的 ios/android 项目不启动手机，不验证 UIKit、手感、帧率、音频设备或分享目标。未打 IPA、未提交，未对玩家数据作写操作。
- 严重度：P0 闪退、卡死、丢笔或无法进局；P1 主要功能或角色交接错误；P2 可绕行或体验问题。未有真实复现的因果判断标为**推测**，不得将行为要求写成实测结果。

## 跨端路径与发现

| 路径和位置 | 操作 / 复现步骤 | 类别与严重度 | 证据、结果和边界 |
| --- | --- | --- | --- |
| 连接：`screens/ConnectScreen.tsx`、`data/appState.ts:connect/poll` | 连接合成电脑 A，短断网再连；再尝试连接不可达的 B | 连接 / P0 排查 | `connectAndProvider`、`noFixtureLeakOnConnect`、`p0TabletResilience`：同局缓存保留、换电脑不展示 A 的旧内容。未实测相机与局域网发现。 |
| 选角：`RolePickScreen`、`appState.claim` | 认领与一次迟到的目录轮询交错，随后连续刷新；另测占座冲突 | 6 / P0 排查 | `openPageAndClaim` 已覆盖过期轮询、409 和失败重试；不是本次新修。等候区和接管见[占座记录](./ipad-seat-takeover-20261213.md)。 |
| 拆封与跨页：`ReaderScreen`、`BookView`、`appState.openPage` | 进入全屏，翻到第一张未拆页长按；模拟成功响应丢失再重试；单页向内捏进书本再张开退出 | 2 / P1 | 旧全屏按已拆上限截断；新逻辑只显示下一张封面占位，确认前不写成已读页。合成测试核对 409 权威页数、跳页拒绝、离线不拆。捏合过渡与旋转须真机。回合终点缺数据，见[方案](./ipad-round-unseal-proposal.md)。 |
| 写字：`ReaderScreen`、`PencilNoteStore`、`readerNotes.bind` | 同页单页与全屏切换写 3 笔，旋转后撤重做；另在旧笔迹异步读取未结束时立刻写入 | 3 / P0 风险 | 原生同步绘图及缩放重设绘图曾清理撤销栈，备用读取曾覆盖内存同页。代码路径存在；“两个交互画布共用撤销记录”这一实机根因仍是**推测**。参照下方笔迹验收。 |
| 看线索：`CardStage`、`FullscreenCardViewer`、`utils/modalOrientations.ts` | 网格和轮播分别点开、翻面、放大、退出重开，打开后旋转 | 1 / P0 | 历史方向崩溃属实；基线已有部分掩码，现与四方向配置同步。合成 `cardsScreenRegression` 覆盖开关和切换，不证明 UIKit 修复。 |
| 聊天：`TalkScreen`、`components/ChatFollow.tsx` | 点击问主持人；长按头像；让同一条回复连续变高，再向上读旧消息 | 5 / P1 | 旧逻辑只按消息增量跟随，不能覆盖内容增高。新实现区分滚动意图与内容尺寸，保留主动回到底部入口。须实测键盘与流式长回复。 |
| 私聊：`WhisperScreen`、`appState.refreshWhispers/whisper` | 发私聊、切公屏、重进；收到回复前失去角色，随后让旧请求完成 | 5、6 / P1 排查 | `whisper`、`whisperUi`、`p0TabletResilience` 验证独立历史、身份过滤、失角回退。未用真实主持人或麦克风。 |
| 重连后阅读位置：`appState.loadBook/restoreProgress/flushReadingProgress` | 首次进度 GET 返回 503，书本正常；翻页后恢复；另快速 2、1、3 页，阻塞首个 POST，再让下一次返回 503 | 6 / P1，新增 | 修改前：入局后不再获取进度身份、翻页零上报；快速翻页出现并发 2、1、3。修改后：后续健康轮询补读，不覆盖本地已翻页；串行只补最新页，失败后重试，成功后停止。见 `pollAndResilience` 5 条新增红绿回归。 |
| 换设备：`src/LocalDm.Tablet/TabletSpikeState.cs`、`TabletWebHost.cs`、`appState.myRoleId` | 甲掉线，乙在 45.000 秒、45.001 秒分别尝试；确认前甲回来；再断开后乙接管，甲重连 | 6 / P1 | 旧角色不会按临时占位自动释放。由服务端原释放路径复查超时与确认，成功后旧身份失效。客户端补测：409、换角色、同角色新认领代次均不重放旧页码。只能交接**电脑已收到的进度**，未上传的离线位置及本机批注不随座位迁移。 |
| PDF：`Shell`、`rolePdfTask`、`rolePdfExport`、`androidRolePdf`、`PencilNoteStore.drawingForPdf` | 混合两类笔迹，先生成原稿，再明确选择含批注分享；模拟撤销、失权、未拆页、旧原生包 | 3 / P1，新增 | 原稿路径只读图片。新入口单独授权本次手写批注；合成验证缓存隔离、源选择、服务端拆封数及中途取消。原生 PDF 内容、比例与所有系统分享目标未真机验收。 |
| 卡顿和白闪：`ReaderScreen`、`BookView`、`appState.setBookMorphProgress` | 连续翻页、捏合和拆封；主持人说话时再翻 | 4 / P2 待测 | `setBookMorphProgress` 通知专用监听器，并非每次都调用全局 `notify`；`perfDataLayer` 只证明同快照轮询未额外通知。跨线程回调、过度渲染、占位底色导致掉帧或白闪均为**推测**，未得发布版掉帧对比或逐帧定位。 |

### 笔记抽屉：入口证据，不冒充已接通

`git show c5a1b322:apps/tablet-rn/src/screens/Shell.tsx` 原有「打开笔记」和右侧抽屉；该版本 `BookView` 与 `ReaderScreen` 也有按钮。**带入的未提交工作已删除** `components/SideDrawer.tsx`、`NotebookPanel.tsx`、`ScratchpadPanel.tsx` 和相应入口，现有 `ReaderScreen` 的两处「笔记」注释不构成可点击入口。旧 `NotebookPanel` 读取文字 `entries`；旧草稿使用独立 `scratch_N`，不是角色页 `role_N`。本次不还原此前删除的界面，不增加「加手写字」。**P1 缺口**：当前版本无法从该抽屉验收两类笔迹；只确认共享角色页数据到 PDF 的代码路径，不能把它等同于抽屉展示或跨设备同步。

## 角色本手势验收矩阵（目标，不是实测）

每格限定同一个动作。双指点按、拖动、改变间距分开判定；无相应动作时不应误写、误翻或误撤。横竖两个方向都执行。缩小是从**普通单页**进跨页；全屏用缩放，不应同时触发跨页。书本中笔迹/历史作用于实际落笔页，不能清另一页。

| 输入 | 横屏单页 | 竖屏单页 | 横屏全屏未放大 | 竖屏全屏未放大 | 横屏全屏放大 | 竖屏全屏放大 | 横屏书本 | 竖屏书本 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 单指横拖，手写关 | 翻页 | 翻页 | 翻页 | 翻页 | 平移至页边再翻 | 平移至页边再翻 | 翻跨页 | 翻跨页 |
| 单指笔划，手写开 | 无此开关 | 无此开关 | 本页书写 | 本页书写 | 本页书写 | 本页书写 | 无此开关 | 无此开关 |
| 双指平行横拖，手写开 | 无此开关 | 无此开关 | 翻页 | 翻页 | 平移至页边再翻 | 平移至页边再翻 | 无此开关 | 无此开关 |
| 双指捏合收小 | 进跨页 | 进跨页 | 到缩放下限 | 到缩放下限 | 缩小 | 缩小 | 保持跨页 | 保持跨页 |
| 双指张开 | 放大 | 放大 | 放大 | 放大 | 继续放大 | 继续放大 | 退回单页 | 退回单页 |
| 双指点按 | 撤销本页 | 撤销本页 | 撤销本页 | 撤销本页 | 撤销本页 | 撤销本页 | 撤销落笔页 | 撤销落笔页 |
| 三指点按 | 重做本页 | 重做本页 | 重做本页 | 重做本页 | 重做本页 | 重做本页 | 重做落笔页 | 重做落笔页 |
| 笔 | 写本页 | 写本页 | 写本页 | 写本页 | 按缩放后坐标书写 | 按缩放后坐标书写 | 写触及页 | 写触及页 |

1. iPad 原生走 `NativePencilCanvas`、`LocalDmPencilKitModule.swift` 与 `PencilNoteStore`；Android 备用走 `StylusInkOverlay`、`readerNotes`。两个方向分别检查：关时单指不留痕、原手势可用；开关在全屏笔工具旁，首次进入关闭，开启后连续写 10 笔；触控笔始终可写，落笔停住检查直线收束。
2. 开启后两指平移、捏合、翻页、撤销各做 10 次，三指重做；第一指正在落笔或擦除时加入第二指，不提交残笔、不误擦。单指点普通页进全屏，放大后检查边界接力翻页，下一张未拆占位只能长按拆封，不可写字。退出再进时手指书写关闭，已写内容仍在。
3. 同一页手指和笔交替写 3 笔，双指撤 3 次、三指重做 3 次，再用右上按钮重走；缩放、旋转、翻页返回后再测。清空本页不影响邻页。系统 Select All / Insert Space 先用真机短测记录触发部位、输入方式和时机，未据此禁用系统功能。
4. 明确点「分享已拆的 N 页（含本机手写批注）」才生成带批注副本，接收方由用户在系统面板选择；默认原稿仍按原有全页授权输出，不携带笔迹。新路径核对角色、局次、认领、电脑端已拆页数；离线不能分享。批注逐页读取同一本机的已提交笔迹，不含草稿、未拆页、另一台的笔迹；不复用原稿缓存，流程结束尝试清临时副本。真机复核清空后再导出、对齐、取消、接收应用可打开文件。
5. 每个弹窗横开、竖开、打开后旋转：`CardStage`、`FullscreenCardViewer`、`ChatFanGalleryOverlay`、`ClueAttachmentControl`、`WhisperPhotoViewerModal`；另测 `GlassModal` 内角色介绍、跳页、角色/阅读/阶段面板、头像、对话、下载详情与 PDF。系统入口另测扫码相机、头像与壁纸相册、原生看图、分享面板。整个列表均未实机勾选。

## 本次独立验证

在 `apps/tablet-rn` 执行以下**定向**回归，iOS 与 Android 各 15 个文件，合计 **30 套、234/234 通过**。含 5 项阅读位置回归、批注导出隔离与两端路由。此前 9 套与 10 套子集不重复计数。没有用这些结果代替端到端真机检验；其他工作流独立验证见各专项记录。

```powershell
node node_modules/jest/bin/jest.js --selectProjects ios android --runInBand --runTestsByPath __tests__/rolePdfInk.test.ts __tests__/rolePdfTask.test.ts __tests__/rolePdfLifecycle.test.ts __tests__/androidRolePdf.test.ts __tests__/viewerAndShellSettings.test.tsx __tests__/pollAndResilience.test.ts __tests__/openPageAndClaim.test.ts __tests__/perfDataLayer.test.ts __tests__/readerLifecycle.test.ts __tests__/p0TabletResilience.test.ts __tests__/whisper.test.ts __tests__/whisperUi.test.tsx __tests__/connectAndProvider.test.tsx __tests__/noFixtureLeakOnConnect.test.tsx __tests__/cardsScreenRegression.test.tsx
```
