# 平板 Expo Go 实测反馈 · 2026-11-29

**11-29 夜间收尾（全部已提交并合入 main，均未真机验）**：PC `bce87a8`（拖动/键盘/设置即时/扫码）→ `894b420` 合并 3D 书架 → 已 `dev-deploy` 到本机；平板 RN 版 `2b8ed68`（`apps/tablet-rn`，含 Skia 拆封特效 `src/components/unseal/`）→ `8b634ea` 合入 main。《K16》6 张公开人物图已在本机正式包里改为已确认（备份 `%LOCALAPPDATA%\LocalDm\packages\pkg-40105da17fad-1.json.bak-20261129`）。明天第一件事：iPad Air 4（iOS 27）Expo Go 实测——拆封六种特效流畅度/音效/封页接手那一帧、线索横滑跟手、网格、笔记抽屉把手、键盘、说话方式、壁纸、选角人物图；PC 实测拖动、触摸键盘、3D 书架。logo 用户暂不改。iPad 无震动马达，触感调用无效。

**11-29 第三轮**：线索页第二版（连续跟手横滑+胶片条、网格装进舞台、尺寸统一、已看过印章、放大隐藏按钮）、拆封不自动全屏、说话方式点按/按住+识别动效、壁纸修复、主持人 19 号字、删举手——均已由 Sonnet 实现，tsc/jest 通过，未真机验、未提交。拆封特效以 `docs/preview/tablet-ui-20261128/design-demos/unseal-fx.html` 第二版为准（用户认可），正由 Sonnet 用 Skia 移植进 `TrioPageSlot`。PC：`bce87a8` 已提交；3D 书架分支由 hydrogen 合并中。gl-transitions 等现成候选用户看过全否（`unseal-fx-candidates.md`）。

**11-29 第二轮（Claude 定稿、Sonnet 实现，未提交、未真机验）**：线索网格 + 中央焦点层、笔记草稿合并抽屉（单把手）、角色本/手册/线索跟手横滑、顶部 chrome 按安全区下移、对话页键盘抬升。设计决定见 `docs/preview/tablet-ui-20261128/spec-features.md` 末节与 `design-demos/ref-grid-notes.html`。tsc 0 错、jest 32/32。仍待做：长按拆封震感、拆封后不要自动全屏、语音「点按开始/结束」设置项、壁纸不生效、主持人正文字号、举手功能说明。

状态：平板代码已更新，位于 `t3/build-tablet-rn-app` 工作树的 `apps/tablet-rn/`，尚未提交。Expo Go 走现有局域网 Metro。iPad 真机触感、录音、相册裁切与滑动体验待实测。原生 PencilKit 草稿绘制需在 IPA 中验收。当前《K16-血色唐人街》桌面接口返回 6 个角色、0 张公开人物图。真实剧本包已有 6 张候选图，均取自角色本第 1 页，文件与清单哈希一致，全部待审核，尚未发布到选角页。以下保留原问题和已确认的验收口径。

1. 角色本：拆封前仍以 25% 不透明度渲染真实页图，能隐约看到正文。长按时在不透明封页上显示进度，按满才揭开并渲染正文。拆封成功后，自动把刚拆开的下一页滑到中间。切换板块再返回时保留离开前居中的页。
2. 线索卡：全屏视图缺少单击复位手势。与角色本统一为单击放大、再点还原，围绕原图位置平滑过渡。
3. 角色本：拆封成功时给一次轻触感反馈和清楚的揭封动画。代码已有成功触感调用，真机触感是否可用待验。
4. 开局选角色：优先展示公开人物卡原图。缺图时显示角色名和「暂无人物图」，由导入环节补齐公开图片。
5. 对话：按语音键无法语音转写。Expo Go 支持现用的录音库，录音由平板上传到电脑离线识别。待核对实际录音格式、接口响应与电脑模型状态。转写结果自动进入输入框，保留已有文字，玩家可继续输入、编辑并自行发送。T3 Code 官方文档确认转写先落草稿；公开移动端源码记录录音开始时的草稿和选区，避免迟到的结果覆盖已变动的草稿。参考 https://raw.githubusercontent.com/pingdotgg/t3code/main/docs/user/voice-input.md 和 https://github.com/pingdotgg/t3code/blob/5873a7a76e7fd396c009c4ad069694a2a48dbfc7/apps/mobile/src/features/voice-input/voiceInputSession.ts 。
6. 线索：默认横滑，新增网格总览，记住这台 iPad 上次选的模式。两种模式切换时保留当前卡片位置。网格显示名称、编号和可读的整张卡面，支持按名称或编号搜索。双指缩放可调列数，横屏默认 3 列、最多 4 列，竖屏默认 2 列、最多 3 列。可用宽度不足时降低列数上限。
7. 移除设置按钮左侧的关屏／双击恢复入口。
8. 从 iPad 相册选择一张壁纸，可预览裁切和恢复默认。壁纸只保存在当前 iPad，角色本和线索卡保留稳定的阅读底色。
9. 移除设置中的透明度功能。
10. 笔记及草稿：移除 ×，在面板左侧正中加清楚的滑动提示。保留面板自由拖动，面板跟手向右移动，滑到最右侧关闭。笔记和笔迹按本局保存在当前 iPad，关闭面板或退出 App 再回到同一局都能恢复，新开一局从空白开始。

# PC 端待处理 · 2026-11-28

- 用户实测：PC 窗口无法用鼠标左键拖动位置。只记录，暂缓修复。
- 用户补充：PC 对话页唤起键盘时，键盘会遮住对话框。待核对实际遮挡区域及键盘类型。
- 剧本库应显示 3D 书架。实现位于 `t3/pc-library-3d-bookshelf`（`8a96632`、`096f6c3`、`7842f7f`），尚未合入本地 `main`，本次使用 `main` 工作区构建的已安装版仍显示原布局。暂缓合并和部署。

# HANDOFF · 2026-11-25 · PC 端 WebView2 重构（已切换新 ChatGPT 对话，待续接生产收尾）

## 现在
- **进行中任务**：`chatgpt-review` 任务 `20261125-162534`，分支 `feat/pc-ui-rebuild-20261125`（Draft PR #11）。
- **ChatGPT 对话已切换**：旧对话已达长度上限并超时，已按用户提供的新对话 URL 更新 `handoffs/20261125-162534/state.json`，且已重置为 `stage: "WAITING_USER"`、`pending: null`：
  - 新 `chat_url`：`https://chatgpt.com/g/g-p-68d1848f372081918ae13ad310a7fff8-ove-phd/c/6b0738df-2654-83eb-bbb9-2ca328e64b79`
  - **注意**：新对话没有前序上下文，第一条 `instruct` 必须自带完整背景（仓库、分支、`08c9bce` 候选基线、授权目录与回复规范）。
- **已验收并推送的原型版本**：`origin/feat/pc-ui-rebuild-20261125` 当前 HEAD 为 `03189ee2e6a1f460c5ab61061a946f125dab3fae`。
  - 方案 A（`WebView2 + React + TypeScript + Tailwind v4 + shadcn/ui New York + Zinc + Radix UI`），保留「绘合 Paletale」真实 Logo 与五级表面材质。
  - 原型在 `03189ee` 已本机跑通 `apps/pc-ui` 全套 `npm run check`（`typecheck`、`eslint` 0 警告、`vitest` 8/8、`vite build`、`playwright` 21/21 含 24 张双主题截图）并获用户批准。
- **最新生产集成候选提交（未推分支，位于 GitHub 对象库与本地工作树）**：`08c9bceffce6c359b043a922c2bcebad9f9e061f`（本地检出在 `D:\2\dev\.chatgpt-review-wt\dm-pc-ui-proto`）。
  - 已完成：`PcWebViewWindow`（无边框 WebView2 主窗）、`PcShellCommandRouter`、`PcIpcGuard`、`LibraryPreviewProjection`、`ProductionShell`、`Microsoft.Web.WebView2` (`1.0.3537.50`) 依赖引入、CLI `--effort` / `model_reasoning_effort`、以及流式语音底层类（`ZipformerSileroDecoder`、`StreamingRecognitionSession`、`KokoroPcmSynthesizer`、`StreamingPcmTurn`、`WaveOutPcmSink`）。
  - **本机 `dotnet restore && dotnet build LocalDm.slnx` 实测结果**：WebView2 NuGet 已还原，`LocalDm.Core` 与 `LocalDm.Tablet` 0 警告编译通过，仅 `src/LocalDm.Infrastructure/Voice/WaveOutPcmSink.cs` 有 2 处 NAudio 3.3.0 编译错误：
    1. 第 22 行 `BufferedWaveProvider.BufferDuration` 为只读属性（`CS0200`）。
    2. 第 24 行 `WaveOutEvent` 不含 `DesiredLatency`（`CS0117`）。
- **参考语音窗口视频已在本机下载并抽帧**（无需远端再查 X）：
  - 视频与 7 张关键帧在 `C:\Users\ASUS\.gemini\antigravity\brain\f0aca60e-87de-4aab-ba81-3a1f0fdaa30f\scratch\ref_video\frames\frame_01.png` ~ `frame_07.png`。
  - 参考样式为 `sucodee` 的 **Option B**：20–24px 圆角深/浅卡片 + 1px 半透明边框与柔和阴影；左上角实时流式字幕（`正在聆听…` → 逐字清晰）；右上角状态点与计时（`• 0:04` → `• 处理中`）；右下角圆形操作按钮（麦克风 / 停止方块 / `•••`）；**底边为发光点阵粒子音频可视化**（由真实输入电平驱动，`prefers-reduced-motion` 下退化为静态电平指示）。

## 下一步（新对话按两小步推进，避免单轮超时）
1. **第一步（修复编译 + B 款语音窗 + 语音管线装配）**：
   - 运行 `workflow.py instruct --project "d:\2\dev\dm"` + `workflow.py loop`（挂 `*/3 * * * *` 监控），指示新 ChatGPT 对话基于 `08c9bceffce6c359b043a922c2bcebad9f9e061f` 完成：
     - 修 `WaveOutPcmSink.cs` 第 22、24 行的 2 处 NAudio 3.3.0 编译错误；
     - 在 `apps/pc-ui/` 按上述 Option B 点阵声纹规格落地语音窗口；
     - 把 `ZipformerSileroDecoder`、`StreamingRecognitionSession`、`KokoroPcmSynthesizer`、`StreamingPcmTurn`、`WaveOutPcmSink` 装配进 `IDictationService`、`ITtsService` 与 `AppComposition`（含独立停止朗读、Barge-in 与实时电平/字幕事件）。
2. **第二步（剩余业务桥接 + 测试迁移 + 全量门禁 + 部署验收）**：
   - 本机拉取验证编译通过后，再发一轮 `instruct` 收尾：剩余导入编辑/材料授权/全部设置 IPC、CLI 模型级思考能力发现、历史 WPF 测试等价迁移、切换默认 WebView2 入口并推送分支。
   - 本机执行 `pwsh -File scripts/check.ps1` 全量门禁、`scripts/dev-deploy.ps1` 部署并截取深浅双主题真机图；到达 `WAITING_ACCEPTANCE` 后按 `chatgpt-review` 规程交由 Claude 最终验收。

## 重要文件与工作树
- `d:\2\dev\dm\handoffs\20261125-162534\rules.json`、`state.json`
- `d:\2\dev\dm\handoffs\20261125-162534\logs\req-20261125-162534-012-reply.md`
- 本地检出工作树：`D:\2\dev\.chatgpt-review-wt\dm-pc-ui-proto`（当前 detached HEAD `08c9bce`）
- `d:\2\dev\dm`（`main`）有未提交本地修改（`CLAUDE.md`、`scripts/dev-deploy.ps1`、`scripts/check.ps1` 等），勿覆盖。
