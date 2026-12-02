# HANDOFF · 2026-12-02 · 核心链路、长流程 UI 与防退化门禁已合入 main，待真机联调与推送

## 本分支新增（定向私发音频 / DM 主动私推 / 私聊补齐当前环节规则）
- **数据模型**：`PhaseAudioCue.TargetRoleId`（空=全桌公放，非空=角色专属，旧包缺省为 null 完全兼容）；新消息块 `audio_clip`（`cueId/label/url/durationSeconds/targetRoleId`）。
- **导入通用识别**：`AudioCueRoleBinder` 在构建剧本包时按「文件名里恰好出现一个已识别角色名」预填 `TargetRoleId`；多个或没有匹配则留空，不猜。不写任何剧本专属规则。
- **绝不公放**：主持确认播放 `TargetRoleId` 音频时不进 `ShowControlBus`，改为私聊定向推送；确认条与提议协议新增 `〔提议：私发音频|角色=…|id=…〕`、`〔提议：私发线索|角色=…|id=…〕`。
- **后端**：`GET /tablet/audio/{cueId}`（设备会话 + 认领角色校验，非目标角色 403、未认领 403、无会话 401，支持 Range）；`POST /tablet/audio/{cueId}/played` 幂等回执；`TabletPrivateWhisperPusher` 只推给认领该角色的设备；`IPrivateMessageStore.AppendPrivateHostMessageAsync` 只落一条 assistant 记录（不伪造玩家发言）。
- **私聊上下文**：`BuildPrivateWhisperMessages` 经既有 `BuildCurrentSituation` 已带当前环节 `PhaseRules`/`PhaseErrata`，本次补系统提示约束并用测试锁住（不泄露其他角色本与未揭秘真相）。
- **界面增量**：PC 场控新增「发本幕专属音频」按钮与「已听完 X/N」进度行（`session.dispatch-private-audio`）；平板私聊新增音频卡（播放/暂停/进度/戴耳机提示）与底部「私聊」未读红点。未改任何未点名的既有视觉风格。
- **未验证**：真机（iPad / 安卓）耳机播放与 Range 拖动、多台平板同时收听的回执刷新、真实 6 人局里的分发节奏；Expo 原生播放器带自定义请求头的实测。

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
