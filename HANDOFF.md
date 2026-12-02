# HANDOFF · 2026-12-02 · 核心链路、长流程 UI 与防退化门禁已合入 main，待真机联调与推送

## 已合入本地 main 的新能力（待真机联调与推送）
- **定向私发音频 / DM 主动私推 / 私聊补齐当前环节规则**（来自 `t3/f7d5d3a7`）：`PhaseAudioCue.TargetRoleId` 与 `AudioCueRoleBinder` 自动绑定单角色音频；专属音频禁入电脑公放；`GET /tablet/audio/{cueId}` 防串号校验与 Range 拖动、`POST /tablet/audio/{cueId}/played` 幂等回执；PC 新增「发本幕专属音频」与「已听完 X/N」进度；平板私聊新增耳机播放卡与未读红点；私聊上下文锁住当前环节 `PhaseRules`/`PhaseErrata`。
- **进幕自动 BGM 与固定台词串联演出**（来自 `t3/scripted-phase-audio`）：可选固定台词原样直读、串联演出序列（朗读/音频/停顿/取消与多音色回退）；进幕自动切非剧透公放 BGM（同曲不重播）；PC 增加 BGM 静音、台词重播与跳过控制。
- **平板私密提交、密码解锁与收齐触发**（来自 `t3/tablet-secret-submissions`）：跨剧本通用的密码/暗号、私密单多选与短文本提交；SQLite 按角色隔离存储、重交覆盖与揭晓状态持久化；平板「对话」页新增提交卡且线索页仍全员公开；PC 场控展示匿名进度并在收齐后触发 DM 播报。

## 现在
- **代码基线**：本地 `main` 已同步推送至 `origin/main`；历史功能分支、双端长流程 UI 改造、白名单外 UI 还原与复盘环境加固（`a170bc1`）均已合入。
- **已合入核心能力**：
  - 私聊隔离与独立「私聊」页、富内容聊天块与共用多图看图器、看卡回执与双向线索引用。
  - 主动控场导演、发言队列、70 秒录音租期与单调序号防乱序、音频闪避与演出 Cue 调度、句级字幕进度。
  - 通用阶段暗表（SQLite `checkpoint_progress`）、三级渐进提示（PC「要一条提示」/ 平板「要提示」）、静默进度协议与剧透音频人工确认卡。
  - 零剧透 6 人对抗彩排工具（`scripts/run-dm-rehearsal.ps1` / `LocalDm.Probe --rehearsal`）。
  - 28 环长流程防堆叠（PC 底部极简分幕时间轴 + 全部目录展开、剧本库分幕目录、PC T3 风格悬浮输入框、平板顶部胶囊 2px 进度线与底部抽屉三分页）；白名单外原有放映厅背景、右侧圆角玻璃场控卡、大字幕及平板主题已 100% 还原。
  - 复盘环境加固（`a170bc1`）：视觉锚点守护（改前需获批并出前后对比图）、`dev-deploy.ps1 -SkipChecks` 与 `-p:SkipPcUiBuild=true` 消除重复构建、`verify-tablet-counts.ps1` 适配 `.fy-book`、`check.ps1` 校验真实 `vite`/`jest` 可执行文件、`--import-script` 自动同步音频到 `%LOCALAPPDATA%\LocalDm\audio\`。
- **运行态**：
  - 本机桌面版 `%LOCALAPPDATA%\Programs\LocalDm\LocalDm.exe` 已热同步至 `360f8b3`（`a170bc1` 仅含脚本/规则/导入工具）。
  - 6 台平板开局压测（`scripts/pregame-check.ps1`）通过（`0/90` 失败、`p99=717ms`、`600/600` 卡图加载成功）。
  - 主仓 `apps/tablet-rn` 依赖已补齐；Expo Metro 需用时跑 `pwsh -File apps/tablet-rn/scripts/dev-ipad.ps1` 启动。
- **未验证（pending）**：
  - iPad / Android 真机联调（录音、私聊、「要提示」、28 环路线图、模糊与翻页手感）。
  - 真实桌面 WebView2 硬件麦克风实测。

## 当前 worktree 分支
- `t3/a1828e6b` 把 T3 风格的「气泡内嵌单行填充进度语音胶囊」接进 PC 与平板两条链路，并让玩家录音的原声留在本局里可回听。
  - 后端：`TabletRecordingCache`（按 `ContentGeneration` 隔离、单段 ≤61 秒、本局 ≤64 段 / 48 MB、只在本机内存）；`POST /tablet/say/audio` 识别成功即留存原声并以 `recordingId` 回执；`GET /tablet/audio/recording/{id}` 校验设备会话与当前局次、支持 Range，`recordingId` 只收安全字符集（不参与拼路径）；`POST /tablet/say` 带同一 `recordingId` 时把 `AudioClipChatBlock` 放到公屏消息最前（`PlayerMessageBlocks.Build`，同一份块定义给平板公屏和 PC「本局记录」用）。
  - PC：`PcHostMessage.audio` / `PcHostState.dictationClip` 进契约；`AudioProgressPill`（单行胶囊，`--brass` 半透明填充，点任意水平位置 seek，多条互斥）；「本局记录」顶部渲染胶囊（玩家原声真播、主持回复走 `host.replay`）；输入栏上方展示刚录好的原声，可试听、`×` 移除（`voice.discard-clip`）；音频走 `https://paletale.local/audio/…` 同源出口，不经快照 JSON、不开新端口、支持 Range。
  - 平板 RN：`AudioProgressPill` 抽出单组件，私聊专属音频卡由多行大卡瘦身为同款单行胶囊（保留 `🎧 仅你可听`、戴耳机副标题、`/tablet/audio/{cueId}/played` 回执、可点跳转与无障碍加减动作），公屏玩家原声走同一组件。
  - 不改动：放映厅大字幕、背景/主题色板、顶栏按钮样式（胶囊类名用 `fy-audio-pill*`，避免与顶栏既有 `.fy-pill` 撞车）、右侧场控卡、平板整体主题。
- 定向验证：`LocalDm.Tests` 平板/富内容相关 226 项、`PlayerRecordingAudioTests` 3 项；`LocalDm.UiTests` 的 `PcAudioRangeTests` 11 项、`PcRebuildShellRuntimeTests` 5 项；PC 前端 59 项（含 3 项新胶囊用例）与 typecheck/lint；RN 平板 `privateAudio`/`richChatUi` 18 项与 typecheck。
- 未验证（pending）：真实麦克风下「刚录好即可试听」的手感与回声、iOS/安卓真机上胶囊的拖动精度、WebView2 真实拖动进度的观感；播放器拖动只在单段 Range 上验证过。

## 遗留架构与已知项
- 旧 WPF 界面（**未删**）：正式启动不经过它，但约 6,400 行 UI 测试借它测，拆干净需单独派活。
- Flutter 平板端：待安卓与网页备用版全迁至 RN 后再删。
- `ResetAll` 仍不删授权文件（未要求改）。
- `RehearsalProbe` 会把 `HostNarration` 系统提示里的组织者手册文本计入体检提示项（设计上 DM 模型需读取组织者手册，由提示词与 `DmMemoCheck` 防外泄）。

## 下一步
1. 电脑与全部平板同步到最新版后做真机联调：`pwsh -File apps/tablet-rn/scripts/dev-ipad.ps1`，用已玩过的剧本验证录音、私聊、「要提示」与 28 环路线图。
2. 若后续在 RN 端接入 iOS 26+ 端侧语音识别，参考 `docs/ios-device-speech-reference.md`。

## 先读
- 项目规则与命令入口：`CLAUDE.md`（单一事实来源）；踩坑记录：`LESSONS.md`；历史归档：`docs/handoff-archive.md`。
- 接手必跑：`pwsh -File scripts/worktree-status.ps1`。
