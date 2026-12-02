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
- `t3/97c09df5` 接入阿里云百炼 CosyVoice 流式真人音色（纯 C# `ClientWebSocket`，PCM 22050 喂现有 `StreamingPcmTurn`）：`dashscope:<voice>` 音色项、`run-task`/`continue-task`/`finish-task` 状态机、取消即断链、括号语气提示映射 `instruction`；没密钥/鉴权失败/断网自动降级到 Edge-TTS / 本机 SAPI 并在设置页写明原因；密钥只走 `DASHSCOPE_API_KEY` 或 `secrets/dashscope.key` 的 DPAPI 密文。设计见 `docs/decisions/0020-dashscope-cosyvoice.md`。**未验证：真实密钥下的联网音质、断句与延迟（需用户填 `DASHSCOPE_API_KEY` 真机实测）。**
  - 后续增量收口（本 worktree）：真机实测发现 v3 音色带自由文本 `instruction` 会回 `428 InvalidParameter`；现在 v3.5 透传自由指令、v3 只发官方固定情感模板（中文句号结尾）、不支持 `Instruct` 的 v3 音色整字段省略。同时内置用户选定的 6 个真人音色并按音色自动绑定模型，默认 `volume` 45。`LocalDm.Tests` 全量通过。**仍未验证：真实密钥下的音质与延迟。**
- `t3/scripted-phase-audio` 增加进环节自动切换 BGM、固定台词直读、可取消的串联演出、多音色回退，以及 PC 端重播、跳过和静音控制。
- 定向验证：`LocalDm.Tests` 41/41、`LocalDm.UiTests` 定向用例 1/1、PC UI 类型检查与快照契约测试通过。
- `visual-evidence.spec.ts` 要求干净工作区。实音设备上的 BGM、音效和多音色尚未验证。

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
