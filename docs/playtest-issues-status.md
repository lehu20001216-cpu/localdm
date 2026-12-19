# LocalDm 历次实玩剧本问题逐条核销总账（共 110 条，零精简版）

> 检索范围：
> - Claude 会话：`%USERPROFILE%\.claude\projects\D--2-dev-dm\*.jsonl`（174 个文件）
> - Codex 会话：`%USERPROFILE%\.codex\sessions\**\*.jsonl`（15 个 `dm` 相关文件）
> - T3 Code 主库：`C:\Users\ASUS\.t3\userdata\statev2.sqlite`（`dm` 项目 `c430e403`，567 个线程 / 155 个非子代理线程，1,657 条用户消息）
> - 核销基线：`main` 提交 `272d72d8`（已合入 PR #105、#106、#107、#109、#113）及 `docs/INVARIANTS.md`
> - 统计口径：共 **7 轮实玩/实测**，严格按「一问题一行」拆解共 **110 条**。

---

## 第 1 轮：2026-10-23 ~ 10-29 · 早期立项与《加个V呗》四人实玩（#1 ~ #17）

| 编号 | 提出时间与来源 | 完整问题原意 | 当前状态 | `main` 代码依据 | 剩余缺口 / 真机待验点 |
| --- | --- | --- | --- | --- | --- |
| #1 | `10-23 08:06` (`claude:abfd4e2f`) | PC 界面只应显示剧本名字，不应显示 `v1/v2/v3` 半成品标识 | 已实现 | `apps/pc-ui/src/ProductionLibraryScreen.tsx` | 无 |
| #2 | `10-23 08:06` (`claude:abfd4e2f`) | 平板连接不管有没有选剧本都要有二维码和网站入口 | 已实现 | `apps/pc-ui/src/ProductionShell.tsx`、`apps/tablet-rn/src/v2-pages/ConnectView.tsx` | 无 |
| #3 | `10-23 08:21` (`claude:abfd4e2f`) | 网页端要放置原 PDF 或图片，不能是演示文字 | 已实现 | `apps/tablet-rn/src/v2-pages/ReaderView.tsx`（`PagePaperImage`） | 无 |
| #4 | `10-23 09:26` (`claude:abfd4e2f`) | 玩家输入框加本地语音转文字按钮（参考 OpenLess，快捷键右 Alt） | 已实现 | `apps/tablet-rn/src/screens/TalkScreen.tsx`、`useVoiceRecorderController.ts`（PR #113 补强熄屏停麦） | 真机长局识别准确率待验 |
| #5 | `10-23 19:14` (`claude:15d2f282`) | 平板网页端加完整「组织者手册」Tab，模型不好时玩家可自己翻看继续 | 已实现 | `apps/tablet-rn/src/v2-pages/ReaderView.tsx`（`section="manual"`） | 无 |
| #6 | `10-23 20:27` (`claude:c9c365ba`) | 软件端暂停本局后缺少「重头开始」按钮 | 已实现 | `apps/pc-ui/src/ProductionShell.tsx` | 无 |
| #7 | `10-23 20:27` (`claude:c9c365ba`) | 网页端两张竖版 PDF 应横向双栏排列，只剩一张时放中间 | 已实现 | `apps/tablet-rn/src/v2-pages/ReaderView.tsx`（`layout="two"`） | 无 |
| #8 | `10-24 09:34` (`claude:b4788f63`) | 平板网页端图片被拉伸变形（变得很长） | 已实现 | `apps/tablet-rn/src/utils/readerLayout.ts`（`computeFittedPageDimensions`） | 无 |
| #9 | `10-24 22:15` (`claude:e117f614`) | AI 模型保密过严，玩家讨论太久无结果时不按组织者手册分段引导 | 已实现 | `src/LocalDm.Core/Hosting/HostNarration.cs` | 需真机实玩检验生成质量 |
| #10 | `10-25 09:35` (`claude:719871de`) | 内部模型看不到角色本，问什么都以没信息拒答 | 已实现 | `src/LocalDm.Core/Hosting/HostNarration.cs`（完整剧本读取） | 无 |
| #11 | `10-25 10:21` (`claude:719871de`) | 角色本按环节解锁，默认背面盖住、逐页翻卡到停读点停下 | 已实现 | `ReaderView.tsx`（`SealedFace`）+ PR #107 | 无 |
| #12 | `10-25 19:49` (`claude:9cfd258c`) | 网页端设计的长按翻面未同步到原生端 | 已实现 | `ReaderView.tsx` / `ReaderScreen.tsx`（`SealedFace` 长按拆封） | 无 |
| #13 | `10-25 19:49` (`claude:9cfd258c`) | 轻击双栏时两张图片一起全屏导致误看下一页，应只放大当前点击页 | 已实现 | `ReaderView.tsx`（`handleOpenPageZoom`） | 无 |
| #14 | `10-25 19:49` (`claude:9cfd258c`) | 手册与角色本相邻页拖动卡顿（1 没法拖到 2、3 没法拖到 4、11 没法拖到 12） | 已实现 | `ReaderScreen.tsx` / `ReaderView.tsx`（`stepPage`） | 无 |
| #15 | `10-25 23:19` (`claude:2799c177`) | 「继续这一局」占据视觉主导位置，应为可选项 | 已实现 | `apps/pc-ui/src/ProductionLibraryScreen.tsx` | 无 |
| #16 | `10-26 21:09` (`claude:80e74e81`) | 进入《加个V呗》后平板扫二维码未开相机且仍显演示剧本；右上角漏斗演示未删 | 已实现 | `ConnectScreen.tsx`、`apps/tablet-rn/src/data/models.ts`（`emptyCatalog`） | 无 |
| #17 | `10-26 14:22` (`claude:f0dc050f`) | 通过平板软件也能直接和 AI 模型交流 | 已实现 | `apps/tablet-rn/src/v2-pages/TalkView.tsx`、`WhisperScreen.tsx` | 无 |

---

## 第 2 轮：2026-11-13 ~ 11-16 · Flutter 平板与《K16-血色唐人街》六人实玩（#18 ~ #28）

| 编号 | 提出时间与来源 | 完整问题原意 | 当前状态 | `main` 代码依据 | 剩余缺口 / 真机待验点 |
| --- | --- | --- | --- | --- | --- |
| #18 | `11-13 07:23` (`claude:5f2811d3`) | iPad 点击图片单独跳出无法左右滑动，叉掉后左边栏调不出来 | 已实现 | `ReaderView.tsx`（`zoomSwipe`）、`ReaderScreen.tsx` | 无 |
| #19 | `11-13 08:05` (`claude:7c109cc5`) | iPad 首次安装需 Windows + iloader + iTunes 太复杂 | 部分实现 | Expo Go 联调已简化，独立 IPA 仍需签名安装 | 无（受限于 iOS 分发机制） |
| #20 | `11-14 16:37` (`claude:0c150fc5`) | 开局缺少背景介绍，不符合组织者手册 | 已实现 | `src/LocalDm.Infrastructure/Import/PublicIntroService.cs` | 无 |
| #21 | `11-15 18:35` (`claude:b35e4aa5`) | 平板找不到组织者手册入口 | 已实现 | `ReaderView.tsx`（`section="manual"`） | 无 |
| #22 | `11-16 15:41` (`claude:2eba8eec`) | 主持人台词包含 `**` 星号被语音念出来，影响听感 | 已实现 | `src/LocalDm.Core/Text/MarkdownText.cs`（`ParseSpans(..., spoken: true)`） | 无 |
| #23 | `11-16 15:41` (`claude:2eba8eec`) | 角色本实时编辑做笔记（Notability 风格：高亮、画线、橡皮擦） | 部分实现 | `PenToolbar.tsx`、`StylusInkOverlay.tsx`、`PencilKitBridge` | V2 缺按住变直线与双指撤销（见 #90、#98） |
| #24 | `11-16 15:41` (`claude:2eba8eec`) | 线索卡翻看关闭后自动翻回背面，分不清哪些已翻开 | 已实现 | `apps/tablet-rn/src/data/appState.ts`（`CardInspectedByRole`） | 无 |
| #25 | `11-16 15:41` (`claude:2eba8eec`) | 开局设管理员、可选择不带角色名代全体对话、平板直接控制流程推进 | 已实现 | `PhaseDrawer.tsx`、`TabletAdministrationBridge.cs` | 12-13 拍板：需在 PC 先授权管理员 |
| #26 | `11-16 15:41` (`claude:2eba8eec`) | 需要每个角色指认凶手的投票按钮 | 已被新决定取代 | V2 页面已移除投票入口 | **12-13 用户取消**：线下直接口头/手指投票 |
| #27 | `11-16 15:41` (`claude:2eba8eec`) | 区分「组织者手册」和「真相复盘」按钮 | 已实现 | `ReaderView.tsx`（`hasTruth` / `manualTab`） | 无 |
| #28 | `11-16 15:41` (`claude:2eba8eec`) | 线索横屏无法点开放大；《盛京公寓》放大后无法拖动 | 已实现 | `apps/tablet-rn/src/v2/ClueZoom.tsx` | 无 |

---

## 第 3 轮：2026-11-20 ~ 11-22 ·《瑾园孤花》导入与 iPad Expo / IPA 实玩（#29 ~ #51）

| 编号 | 提出时间与来源 | 完整问题原意 | 当前状态 | `main` 代码依据 | 剩余缺口 / 真机待验点 |
| --- | --- | --- | --- | --- | --- |
| #29 | `11-20 12:47` (`codex:c53f1ce1`) | 平板上看不到《瑾园孤花》线索卡（多卡合一图未切卡） | 已实现 | 导入切卡逻辑已修复 | 无 |
| #30 | `11-20 16:54` (`claude:f2854b5e`) | 剧本导入通用流程有缺陷、PC 端详情与原图可视化差 | 已实现 | `ProductionLibraryScreen.tsx`、`ProductionWizardP2.tsx`、`LibraryPreviewProjection.cs`（PR #109） | 无 |
| #31 | `11-20 20:08` (`claude:5ac7023b`) | Apple Pencil 反应延迟非常高 | 已实现 | iOS 原生 `PencilKitBridge` | 无 |
| #32 | `11-20 20:08` (`claude:5ac7023b`) | 画笔无法自定义选择笔画大小和颜色 | 已实现（代码层） | V2 `PenToolbar.tsx` 已补齐笔画粗细滑块，并经 `ReaderPort.tsx` / `readerNotes.ts` 联动笔迹渲染与保存 | 真机实测滑块拖动手感、粗细档位观感及与三色/荧光笔/橡皮擦切换 |
| #33 | `11-20 20:08` (`claude:5ac7023b`) | 缺少快捷手势如双指点击撤回上一笔 | 已实现（代码层） | V2 `PenToolbar.tsx`（`InkCanvasOverlay`）已接回双指撤销/三指重做并屏蔽苹果笔误触（见 #92） | 真机实测双指撤销/三指重做灵敏度与笔尖落笔防误触 |
| #34 | `11-20 20:08` (`claude:5ac7023b`) | 图片点击放大之后没法写字 | 已实现 | `ReaderView.tsx` 放大层挂 `InkCanvasOverlay`、`ReaderScreen.tsx` 挂 `NativePencilCanvas` | 无 |
| #35 | `11-20 20:13` (`claude:5ac7023b`) | 侧边栏组织者手册和真相按钮丢失，须设置成始终开放可见（V1） | 已实现 | `docs/INVARIANTS.md`（V1）；`ReaderPort.tsx` | 无 |
| #36 | `11-20 22:51` (`claude:2f0dfcb0`) | 平板连上后卡在「材料准备中」而电脑端已开始 | 已实现 | `ConnectView.tsx`、`appState.ts` | 无 |
| #37 | `11-20 22:54` (`claude:2f0dfcb0`) | PC 打开剧本点 K16 卡死 | 已实现 | PR #109（坏包隔离与缓存优化） | 无 |
| #38 | `11-20 23:28` (`claude:2f0dfcb0`) | 笔记写不上字，左右滑动会拖动图片 | 已实现 | `shouldCaptureInk` + 笔/手指书写隔离 | 无 |
| #39 | `11-20 23:28` (`claude:2f0dfcb0`) | 草稿本不应独立存在，应并入角色本右侧栏 | 已实现 | `ReaderView.tsx` 笔记抽屉 + PR #113（草稿隔离） | 无 |
| #40 | `11-21 09:27` (`claude:2e270ae5`) | 点右上角双箭头变成左右滑动，且单击图片放大全屏功能丢失 | 已实现 | `docs/INVARIANTS.md`（R4） | 无 |
| #41 | `11-21 09:30` (`claude:2e270ae5`) | 笔记打开后没有关闭按钮，PencilKit 一直显示影响阅读 | 已实现 | `PenToolbar.tsx` 关闭按钮 | 无 |
| #42 | `11-21 09:30` (`claude:2e270ae5`) | 打开右边栏草稿往左拉过一定程度导致笔迹和图片对不上 | 已实现 | 归一化坐标 `0..100 / 0..141.4` | 无 |
| #43 | `11-21 09:30` (`claude:2e270ae5`) | 长按翻开未拆页功能丢失，一打开全部可见 | 已实现 | `SealedFace` 长按拆封 + R1 | 无 |
| #44 | `11-21 09:32` (`claude:2e270ae5`) | 线索卡点击（尤其竖屏）需慢慢加载，右侧预览刷新慢 | 已实现 | 预加载与缓存 | 无 |
| #45 | `11-21 11:07` (`claude:2e270ae5`) | 全屏写完关掉后双栏图未同步笔记，切竖屏才出现 | 已实现 | `ReaderPort.tsx` 统一由 `app.readerNotes` 驱动 | 无 |
| #46 | `11-21 11:09` (`claude:2e270ae5`) | 单击线索放大后双指没法放大缩小 | 已实现 | `ClueZoom.tsx` | 无 |
| #47 | `11-21 11:10` (`claude:2e270ae5`) | 线索放大翻页动画最后从左移到右卡顿不丝滑 | 已实现 | `ClueZoom.tsx` | 无 |
| #48 | `11-21 11:16` (`claude:133b7d40`) | 人物卡是竖屏但预览小框是横屏导致被截断 | 已实现 | `ClueCard.tsx`（`faceRatio` 自适应比例） | 无 |
| #49 | `11-21 11:21` (`claude:133b7d40`) | 线索一点击就标已看过易误触，应改专用「标为已看过/取消标记」按钮且全桌同步 | 已实现 | `docs/INVARIANTS.md`（C2）；`ClueZoom.tsx` / `CluesView.tsx` | 无 |
| #50 | `11-22 10:15` (`antigravity:0e599f87`) | 频繁出现「和电脑断开了」且线索重新缓存 | 已实现 | `TabletWebHost.cs` + PR #105 / #109 | 需 6 台真机并发复核 |
| #51 | `11-22 10:15` (`antigravity:0e599f87`) | 平板连上电脑选角前需要先加角色介绍 | 已实现 | `LobbyView.tsx` 角色介绍展开 | 无 |

---

## 第 4 轮：2026-11-27 ~ 12-03 · UI 重构、《请将我深埋》导本与语音音色（#52 ~ #71）

| 编号 | 提出时间与来源 | 完整问题原意 | 当前状态 | `main` 代码依据 | 剩余缺口 / 真机待验点 |
| --- | --- | --- | --- | --- | --- |
| #52 | `11-27 20:15` (`claudeAgent:8c3b33fc`) | PC 不同主题/缩放/最大化下氛围层与字体质感不如参考图 | 已实现 | `apps/pc-ui/src/generated/v2-pc.css` | 无 |
| #53 | `11-28 18:02` (`claude:546a44c4`) | PC 每次打开总弹出不该给用户看的提示（旧存档/多余弹窗） | 已实现 | `ProductionShell.tsx` 降噪与 Toast 分离 | 无 |
| #54 | `11-28 18:07` (`claudeAgent:8b3d8071`) | PC 剧本库点哪个应该就地放大，不跑到第一个；且需支持 5/10+ 本剧本 | 已实现 | `ProductionLibraryScreen.tsx`、`shelf-layout.ts` | 无 |
| #55 | `11-28 19:14` (`claudeAgent:0bc7763a`) | 浅色主题下剧本配色不匹配 | 已实现 | 动态取色与日夜令牌（V5） | 无 |
| #56 | `11-28 21:26` (`antigravity:baf875c4`) | PC 设置点了没反应需点保存设置，应即时生效 | 已实现 | `ProductionShell.tsx` | 无 |
| #57 | `11-28 21:49` (`codex:937a77fc`) | PC 软件无法左键点击拖动移动窗口位置 | 已实现 | WPF 窗口拖拽 + PR #109 `WindowBoundsClamp.cs` | 无 |
| #58 | `11-28 22:07` (`codex:937a77fc`) | 未拆封页透明度过高能隐约看到下一页内容 | 已实现 | `SealedFace` 遮罩透明度回退 | 无 |
| #59 | `11-28 23:12` (`claudeAgent:8afedb05`) | 平板键盘遮蔽输入框 | 已实现 | `ChatCore.tsx` `keyboardInset` 抬升 | 无 |
| #60 | `11-28 23:13` (`claudeAgent:8afedb05`) | 角色本与线索左右滑动松手才动，不跟手 | 已实现 | Reanimated `usePagedPosition` | 无 |
| #61 | `11-28 23:38` (`claudeAgent:8afedb05`) | 线索已看过只有小绿对号太不明显；不同卡片尺寸不一致 | 已实现 | `ClueCard.tsx` | 无 |
| #62 | `11-29 17:49` (`claudeAgent:905a91a5`) | 扫码后显示「本剧主持 平板端」白底；设置点离线阅读报「资源写入后校验失败」 | 已实现 | IPA 品牌/图标修复 + `TabletWebHost.cs` | 无 |
| #63 | `11-29 17:56` (`claudeAgent:e7128124`) | 角色本每页只看 3 张不方便跳远页，需快速跳页面板 | 已实现 | `ReaderView.tsx`（`renderJumpGrid`） | 无 |
| #64 | `11-29 18:09` (`claudeAgent:e7128124`) | 在横滑基础上加双指捏合切换两页书本跨页 | 已实现 | `docs/INVARIANTS.md`（R3）；`ReaderView.tsx` `Gesture.Pinch` | 无 |
| #65 | `11-29 18:18` (`claudeAgent:e7128124`) | 选完角色后默认把剧本全下载到本地并给进度条，玩完自动删除 | 已实现 | `DownloadView.tsx` | 无 |
| #66 | `12-01 22:05` (`antigravity:7e4460d1`) | 对话与私聊升级多功能富内容框（发可放大线索图、点线索名直达） | 已实现 | `ChatCore.tsx` 附卡跳转 + `appState.ts` `CardInspectedByRole` | 无 |
| #67 | `12-02 17:07` (`antigravity_3:c225d9e7`) | 淘汰旧 Windows/微软音色，升级年轻向 DM 真人音色与克隆「胡磊」音色 | 部分实现 | 百炼 CosyVoice 克隆已通；本地免费替换见 #106 | 端到端语音延迟仍待压低 |
| #68 | `12-02 22:54` (`antigravity_3:cde5bbfa`) | 《请将我深埋》剧情详览无内容；离线下载中途只报「和电脑断开了」不报原因 | 已实现 | `TabletWebHost.cs`、网络诊断与断线提示逻辑 | 无 |
| #69 | `12-02 22:56` (`antigravity_3:cde5bbfa`) | 线索缺背面占位图；线索分组名乱（`2.线索/上 15/人物线索6`） | 已实现 | `ClueGroupOrganizer.cs`（PR #107 清洗重排）、`ClueCard.tsx` | 无 |
| #70 | `12-02 23:11` (`antigravity_3:cde5bbfa`) | 进度/控场弹窗上方横条无法像笔记那样滑动关闭 | 已实现 | `apps/tablet-rn/src/v2-pages/PhaseDrawer.tsx`（`Gesture.Pan()`） | 无 |
| #71 | `12-03 20:08` (`antigravity:997cce45`) | 主持请求输入 Token 激增至 25 万 | 已实现 | 分阶段上下文裁剪 | 无 |

---

## 第 5 轮：2026-12-04 ~ 12-11 · V2 重构、PC 主持台与首次接入实测（#72 ~ #82）

| 编号 | 提出时间与来源 | 完整问题原意 | 当前状态 | `main` 代码依据 | 剩余缺口 / 真机待验点 |
| --- | --- | --- | --- | --- | --- |
| #72 | `12-04 19:21` (`claudeAgent:f5966065`) | 流程手册无法按阶段分页 | 已实现 | `ReaderView.tsx` | 无 |
| #73 | `12-07 09:56` (`antigravity_hanwang:66addb42`) | PC 开场流程点不掉、中间进度条遮挡文字、右半屏死黑空洞 | 已实现 | PR #106（视口与滚动容器修复） | 无 |
| #74 | `12-07 10:47` (`antigravity_hanwang:66addb42`) | PC 端聊天字体太大，希望能自己调节字号 | 已实现（代码层） | `apps/pc-ui/src/narration-size.ts`、`apps/pc-ui/src/ProductionShell.tsx`、`apps/pc-ui/src/styles/live-house.css`、`apps/pc-ui/src/P5Settings.tsx`（4 档聊天字号统一覆盖历史消息、玩家气泡、系统事件、最新主持台词、本局记录及非 stage 视图） | PC 桌面实机按 4 档字号核验宽/窄窗与长消息滚动观感 |
| #75 | `12-07 10:47` (`antigravity_hanwang:66addb42`) | PC 语音框点取消没反应、点文字框无法输入 | 已实现 | `widescreen-invariants.spec.ts` 听写测试覆盖 | 无 |
| #76 | `12-09 17:18` (`antigravity:40fb1e4b`) | PC 聊天文字无法上滑看历史；朗读时该句消失再重现，应改为颜色逐渐变黄 | 已实现 | PR #106 + `ProductionShell.tsx` | 无 |
| #77 | `12-09 17:18` (`antigravity:40fb1e4b`) | PC 缺少 BGM 音乐控制台（选歌、音量、播放/暂停、点击弹出式列表） | 已实现 | `apps/pc-ui/src/ProductionShell.tsx`（`BgmState`） | 桌面宿主音效外放复核 |
| #78 | `12-09 17:45` (`antigravity:40fb1e4b`) | PC 停止阅读只在末尾、最新文字缺少重读按钮、恢复进度弹多余系统通知 | 已实现 | `ProductionShell.tsx` | 无 |
| #79 | `12-09 18:07` (`antigravity:40fb1e4b`) & `12-10 12:04` (`codex:c3f2e965`) | 模型选择放到输入框旁；思考强度无法拖动；主持朗读时平板消息发不出去 | 已实现 | `ProductionShell.tsx`、`TalkView.tsx` | 无 |
| #80 | `12-10 12:06` (`codex:c3f2e965`) | 平板首次打开未先请求相机权限，点扫码才弹权限窗 | 已实现 | `apps/tablet-rn/src/screens/ConnectScreen.tsx` | 真机卸载重装复核 |
| #81 | `12-11 07:45` (`claude:00704099`) | 打开《请将我深埋》平板仍误显演示剧本《雨停之前》；PC 剧本库多层书架 | 已实现 | `models.ts`（`emptyCatalog`）、`shelf-layout.ts` | 无 |
| #82 | `12-11 23:28` (`claude:c908b896`) | 笔记草稿右滑关闭丢失；部分页面找不到设置入口 | 已实现（代码层） | V2 `ReaderView.tsx` `reader-notes-panel` 已接回 `.activeOffsetX(18)` / `.failOffsetY([-14, 14])` 跟手右滑关闭（>30% 宽度或快速右甩关闭） | 真机实测右滑跟手回弹、关闭阈值及抽屉内长列表上下滚动不冲突 |

---

## 第 6 轮：2026-12-12 ~ 12-13 ·《年轮》线下 5 台 iPad 正式 IPA 实玩（#83 ~ #106）

| 编号 | 提出时间与来源 | 完整问题原意 | 当前状态 | `main` 代码依据 | 剩余缺口 / 真机待验点 |
| --- | --- | --- | --- | --- | --- |
| #83 | `12-12 08:23` (`codex:8ea6f112`) | 角色本长按解封时间太长（需减半） | 已实现 | `unsealHoldMs` 缩短 | 无 |
| #84 | `12-12 10:28` (`claudeAgent:b364a037`) | 线索标记「已看过」只变暗一点，太不明显 | 已实现 | V2 `ClueCard.tsx` | 无 |
| #85 | `12-12 11:28` (`claudeAgent:b364a037`) | 平板对话页面缺少重播、暂停语音控制 | 已实现 | `docs/INVARIANTS.md`（T2）、`ChatCore.tsx` | 无 |
| #86 | `12-12 11:28` (`claudeAgent:b364a037`) | 公屏 `@主持人` 仍认成单人私聊；私聊发送后等半天才发出去 | 已实现 | `TabletMentions.cs`、T3 | 无 |
| #87 | `12-12 11:30` (`claudeAgent:b364a037`) | 设置/分类弹窗打开后透明度太高看不清 | 已实现 | `docs/INVARIANTS.md`（V4） | 无 |
| #88 | `12-12 12:04` (`claudeAgent:b364a037`) | 导出 PDF 不知道下载到哪且每次进 Expo 都重复下载剧本 | 已实现 | `PdfExportModal.tsx`、`DownloadView.tsx` | 无 |
| #89 | `12-12 15:05` (`claudeAgent:b364a037`) | 对话与私聊加自定义头像（相册/内置）功能 | 已实现 | `AvatarPickerModal.tsx` | 无 |
| #90 | `12-12 16:37` (`claudeAgent:b364a037`) | PC 圆桌入座未显示《年轮》角色头像 | 已实现 | `ReviewedArtwork.cs` | 无 |
| #91 | `12-12 19:49` (`claudeAgent:b364a037`) | 点线索卡闪退（`UIViewController __supportedInterfaceOrientations`） | 已实现 | `apps/tablet-rn/src/utils/modalOrientations.ts`（12-13 已确认修复） | 全量弹窗横竖屏旋转复核 |
| #92 | `12-13 00:08` (`9e4a0fe1` #1) | 双指撤销没了 | 已实现（代码层） | V2 `PenToolbar.tsx`（`InkCanvasOverlay`）与 `ReaderView.tsx` 已接回双指撤销/三指重做（`maxDistance: 8`、`maxDuration: 250ms`），苹果笔落笔屏蔽误触 | 真机实测普通页/全屏页双指撤销、三指重做与苹果笔落笔防误触 |
| #93 | `12-13 00:08` (`9e4a0fe1` #2) | 右上角撤销笔记按键无用 | 已实现（代码层） | `PageInk.swift` / `LocalDmPencilKitModule.swift` 已暴露原生撤销栈 `canUndo` / `canRedo` 状态与事件；`ReaderPort.tsx` / `ReaderScreen.tsx` / `PensBar.tsx` 已统一接线 `PencilKitBridge.undo` / `redo` | 真机（正式 IPA）实测普通页与全屏页右上角撤销/重做按钮亮灭同步及实际撤销行为 |
| #94 | `12-13 00:08` (`9e4a0fe1` #3) | 角色本放大后向右拖过边缘翻页；滑到未拆页不用退全屏就能长按拆封 | 已实现（代码层） | `ReaderScreen.tsx`（`zoomLayer` + `fs-sealed-page`）与 `ReaderView.tsx`（放大浮层 `readerDrag` 60px 溢出翻页 + `zoom-sealed-page` 长按拆封）均已对齐并补齐回归测试 | iPad 真机复核放大拖动 60px 溢出翻页手感与全屏内长按拆封 |
| #95 | `12-13 00:08` (`9e4a0fe1` #4) | 竖屏留白与没法放大（此前锁横屏、13 寸竖屏漏判） | 已实现（代码层） | `app.json` 已放开 `orientation: "default"`、`requireFullScreen: false`；`ReaderScreen.tsx` 用 `winW < winH`；`ReaderView.tsx` 修正 13 寸竖屏放大宽上限（740->960）并补齐多尺寸竖屏与防遮挡回归测试 | 13 寸/11 寸 iPad 竖屏实机复核页边距、放大比例与工具栏防遮挡 |
| #96 | `12-13 00:08` (`9e4a0fe1` #5) | 一键解锁到第一回合、第二回合末页（保留逐页长按） | 已实现 | PR #107 已合入：`appState.ts` `openCurrentStage()` + `StageUnsealBar` | 真机实测按回合拆封即可 |
| #97 | `12-13 00:08` (`9e4a0fe1` #6) | 每次解封页面先变白再变黄（颜色跳变） | 已实现（代码层） | `ReaderScreen.tsx` `PageSlot` 加 `dur('common.settle200')` 与前后 2 页预解析；`NumeralFill.tsx` 补齐共享 `resolveNightTintColor` 夜间/护眼/反白滤镜蒙层，原生 `PencilImageCache` 异步滤镜就绪前不裸露白底 | **必须 iPad 真机夜间/护眼/反白模式录屏逐帧确认无先白后黄闪白** |
| #98 | `12-13 00:08` (`9e4a0fe1` #7) | 角色本单击放大、双指捏合放大，且放大后笔照常写、不弹系统 `Select All / Insert Space` | 已实现（代码层） | `ReaderScreen.tsx` 与 V2 `ReaderView.tsx` 放大浮层均已支持双指无级缩放与双击缩放（主舞台保留 R3 双指捏合跨页）；原生 `PageInk.swift` 仅在 `PageCanvas: PKCanvasView` 局部覆写 `canPerformAction` 拦截系统编辑菜单，不影响输入框 | iPad 真机复核单击/捏合放大、Apple Pencil 书写、画布不弹 `Select All / Insert Space` 且对话/笔记输入框选词粘贴正常 |
| #99 | `12-13 00:08` (`9e4a0fe1` #8) | 加手写字功能（12-13 澄清：手指也能画线，右上角笔旁加开关） | 已实现 | V2 `ReaderView.tsx`（`zoom-finger-btn`）与 `ReaderScreen.tsx` 已实现「手指书写」开关 | 真机复核开关手感 |
| #100 | `12-13 00:08` (`9e4a0fe1` #9) | 写字按着不动变直线（参考 Notability，笔和手指均支持） | 已实现（代码层） | `readerNotes.ts` `straightenStrokePoints` / `straightenDraft()` 已接回 `PenToolbar.tsx`（`InkCanvasOverlay`）与 `ReaderPort.tsx`，按住约 450ms 触发拉直且松手前可拖动微调终点 | 真机实测 Apple Pencil 与开启「手指书写」后画线停顿 450ms 拉直与终点微调手感 |
| #101 | `12-13 00:08` (`9e4a0fe1` #10) | 右上角清空明确为「清空本页」且只清本页 | 已实现（代码层） | `ReaderView.tsx` 中 `zoom-clear-hold-btn` 与 `reader-clear-ink-hold` 均统一为「清空本页」（长按 1.1s），仅清空当前页笔迹 | 真机确认全屏与普通页清空按钮文案与长按 1.1s 仅清本页 |
| #102 | `12-13 00:08` (`9e4a0fe1` #11) | 去掉线索翻面反光与缩小后多余动画 | 已实现（反光已去） | `ClueZoom.tsx` / `ClueCard.tsx` 已无 `LinearGradient` 反光层 | 真机复核翻面与缩小动画 |
| #103 | `12-13 00:08` (`9e4a0fe1` #12) | 平板删除软件重装后角色不释放，需离线 45 秒接管并保留进度与笔记 | 部分实现 | `appState.ts` 实现离线接管与 `restoreReaderSnapshot`，PR #105、#113 补强重连与草稿隔离 | 卸载重装会清空未同步本地笔记；需真机测接管 |
| #104 | `12-13 00:08` (`9e4a0fe1` #13) | 主持人说完话列表往上移，要求贴底跟随并给「回到最新」 | 已实现（代码层） | `ChatCore.tsx` `followingRef` + `onContentSizeChange` +「回到最新」按钮 | 真机实测连续流式发言不跳动 |
| #105 | `12-13 00:08` (`9e4a0fe1` #14) | 加小游戏功能（扫雷、消消乐、数独） | 未实现（本轮排除） | 12-13 明确不在本轮范围；仓库已有规划文档 `docs/minigames/PLAN-v2.md`（非全仓无代码/无文档），暂未排入本批 | 本轮排除，仅作备忘 |
| #106 | `12-13 00:08` (`9e4a0fe1`) | 每次给主持人说话长按头像 @ 太费劲，输入框旁加常驻「问主持人」按钮 | 已实现（代码层） | `TalkScreen.tsx` 与 V2 `ChatCore.tsx` 均已有常驻 `talk-ask-host` 按钮，并已补齐空闲/有草稿/主持忙碌/附卡及竖横屏回归测试 | iPad 真机复核对话栏「问主持人」点击即插 `@主持人 ` 且不遮挡输入框 |

---

## 第 7 轮：2026-12-13 晚 ~ 12-17 · 语音重构、V2 第二版双端移植与实机联调（#107 ~ #110）

| 编号 | 提出时间与来源 | 完整问题原意 | 当前状态 | `main` 代码依据 | 剩余缺口 / 真机待验点 |
| --- | --- | --- | --- | --- | --- |
| #107 | `12-13 21:22` (`antigravity:6b7af946`) & `22:07` (`antigravity:35d49e8b`) | 语音端到端延迟太长、录音 UI 粗糙（限 15s）、付费百炼 CosyVoice 替换为本机免费 GPT-SoVITS v2（9880） | 部分实现 | 百炼克隆已通；`src/LocalDm.Infrastructure/Voice/` 仍走 `DashScopeCosyVoice` | **建议单独开语音后端分支** |
| #108 | `12-14 09:39` (`claudeAgent:402625ac`) | 模型图标配大写无横杠（如 `GPT 6.2 Sol`）、圆点换原生图标、按剧本原画动态取色 | 已实现 | `docs/INVARIANTS.md`（T5、V5）；`icons.tsx`、`PageDots` | 无 |
| #109 | `12-15 12:26` (`antigravity_hanwang:5ff0d2b0`) | 角色本首次拆封再看到一遍已公开封面；换环节时对话页仍发旧读取请求 | 已实现 | R6 封面独立与会话代数隔离 | 无 |
| #110 | `12-17 19:59` (`antigravity:8a6eae0b`) | 平板角色本双指捏合之后卡死不动了 | 已作废 / 已替代 | 跨页 BookView 功能已移除（详见 `docs/INVARIANTS.md` R3），单页捏合缩放稳定性见 `apps/tablet-rn/__tests__/tabletInteractionBugs8Fixes.test.tsx` | 必须 iPad/安卓真机复测单页捏合缩放不卡死 |
