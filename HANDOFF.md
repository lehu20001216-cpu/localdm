# HANDOFF · 2026-12-02 · 核心链路、长流程 UI 与防退化门禁已合入 main，待真机联调与推送

## 现在
- **代码基线**：本地 `main` 在 `a170bc1`（领先 `origin/main` 44 个提交，尚未推送）；`t3/recording-race-fixes`、`t3/add-whisper-channel`、`t3/rich-chat-block-backend`、`t3/fix-tts-short-read-completion`、`t3/d2aed873`、`t3/63fb9ff6`、`t3/zero-spoiler-rehearsal` 与双端长流程 UI 改造均已合入 `main`。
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

## 遗留架构与已知项
- 旧 WPF 界面（**未删**）：正式启动不经过它，但约 6,400 行 UI 测试借它测，拆干净需单独派活。
- Flutter 平板端：待安卓与网页备用版全迁至 RN 后再删。
- `ResetAll` 仍不删授权文件（未要求改）。
- `RehearsalProbe` 会把 `HostNarration` 系统提示里的组织者手册文本计入体检提示项（设计上 DM 模型需读取组织者手册，由提示词与 `DmMemoCheck` 防外泄）。

## 下一步
1. 电脑与全部平板同步到最新版后做真机联调：`pwsh -File apps/tablet-rn/scripts/dev-ipad.ps1`，用已玩过的剧本验证录音、私聊、「要提示」与 28 环路线图。
2. 决定是否 `git push origin main` 备份本地 44+ 个提交到远端。
3. 确认后清理已合入的 31 个空 worktree、残留目录 `D:\2\dev\dm-merge-b1`，并定夺 `t3/ios-device-speech-transcription` 与未跟踪的 `.agents/skills/verify-localdm/`、`downloads/`。

## 先读
- 项目规则与命令入口：`CLAUDE.md`（单一事实来源）；踩坑记录：`LESSONS.md`；历史归档：`docs/handoff-archive.md`。
- 接手必跑：`pwsh -File scripts/worktree-status.ps1`。
