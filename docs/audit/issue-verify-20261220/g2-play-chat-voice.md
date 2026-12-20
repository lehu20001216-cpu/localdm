# 12-19 试玩问题核查报告（G2：播放 / 聊天 / 语音 / CI）

> 历史快照：2026-12-20 在 HEAD 11652572 上的核查记录，文件行号以当时为准。

- 仓库：`D:\2\dev\dm`
- 核查时实际 HEAD：`11652572`（任务卡标注为 `24b8edff`，两者仅差 1 条提交 `fix: 主持稿只补紧邻的下一页，出包脚本默认 Apple Silicon，设置校验失败也记日志`）
- 对局记录：`C:\Users\ASUS\AppData\Local\LocalDm\playlogs\请将我深埋-20261219-完整记录.md`（会话 `session-pkg-37327a10beae`，仅引用元数据，不含剧情与消息正文）
- 运行日志：`C:\Users\ASUS\AppData\Local\LocalDm\logs\run-20261219.log`、`run-20261220.log`
- 证据目录：`evidence/g2/`

## 一、问题核查表（C1–C4、D4–D5）

| 编号 | 原话 | 结论 | 证据 | 记录时间/设备 | 说明 |
|---|---|---|---|---|---|
| C1 | 推荐音频没法播放 | 需要真机 | 日志摘录见 `run-log-excerpt.txt`（`ShowControl\|BGM\|bgm\|Cue\|cue\|音频` 0 命中）；代码见 `TtsService.cs:830-935`、`HostViewModel.cs:1152-1170`、`ProductionShell.tsx:2400-2537` | 记录里找不到 | 运行日志中无任何 BGM/Cue/音频播放报错记录。PC 端仅支持播放剧本包内已导入的配乐轨道（`bgmTracks`）；需真机核实本局剧本包是否包含推荐音频文件及实际点击播放时的前端/宿主报错。 |
| C2 | 主持人没法在私聊里发音频 | 需要真机 | 元数据见 `playlog-meta-excerpt.txt`（第 394/398/406/410 行）；代码见 `PcIpcGuard.cs:13`、`PcShellCommandRouter.cs:346,892`、`HostViewModel.cs:3156,3226`、`pc-shell-contract.ts:6,33` | 12-19 20:48:48、20:51:41 / 设备 `9334a1`（仅有 4 条私聊记录，无发音频操作/报错） | 人工主持（PC 端）：代码仅提供 `session.dispatch-private-audio`（一键分发剧本环节预置的 `IsPrivateCue` 专属音频）和 `session.send-private-clue`（私发线索卡），**没有**在私聊中自由录制/选择音频并发送的命令或界面。AI 主持：无自由私发音频能力。因无报错日志/截图，按规则标「需要真机」（真机仅需核实是否指「预置专属音频分发失败」）。 |
| C3 | 有 bug，没法识别很长的对话（语音识别） | 已证实但现象不同 | `run-20261219.log:358-359,361-362`、`run-20261220.log:20`（摘录见 `run-log-excerpt.txt`）；代码见 `useVoiceRecorderController.ts:23-24,95,700`、`LocalDmAppleSpeechModule.swift:398`、`TabletWebHost.AudioEndpoint.cs:46,55` | 报错 2 次：12-19 21:20:23（#60）、21:21:10（#62）；ASR 4 次：12-19 21:33:42、12-20 00:31:06、00:33:29、00:35:07（日志未记设备 ID） | 对局概览的「报错 2」实际是 **Codex 原生订阅额度用完**，并非语音识别报错；4 次 `origin=asr` 均有响应（但 `00:31:06` 端到端 `t_llm_first_token=63527.05ms`，`t_tts_ws_ready=61724.52ms`）。长对话识别确实存在多重代码硬上限：① 客户端最长录音 60 秒；② 识别文本拼入草稿截断到 300 字；③ iOS 旧端侧 `SFSpeechRecognizer` 12.0 秒超时；④ 服务端上传上限 `16000 * 2 * 60`（1920000 字节，无 44 字节 WAV 头余量，满 60 秒带头 WAV 会直接触发 413）。 |
| C4 | 安卓没法语音识别 | 需要真机 | 日志摘录见 `run-log-excerpt.txt`（无安卓/PCM 报错）；代码见 `useAndroidPcmRecorder.android.ts:17-50`、`useVoiceRecorderController.ts:429`；提交 `ee879b93` 注明「（未编译）」 | 记录里找不到（日志未标注设备操作系统） | 安卓录音路径依赖 `expo-audio` 的 `useAudioStream({ sampleRate: 16000, channels: 1, encoding: 'int16' })`，若真机未严格返回 16kHz 单声道 int16 PCM 会直接抛错 `'设备未提供 16 kHz 单声道 PCM'`。无安卓报错日志或截图，需安卓真机实测确认。 |
| D4 | @主持人还是这么麻烦 | 需要真机 | 代码见 `ChatCore.tsx:790-835,868-881,1144` | 记录里找不到 | 属于交互便捷性问题（非报错）。当前代码其实已有两条路径：① **快捷方式（2 步）**：点输入栏最左侧无框主持人小头像按钮 `talk-ask-host`（自动插入 `@主持人 `）→ 输入并发送；② **长按头像（2 步）**：在聊天记录中长按主持人头像提及 → 输入并发送；③ **手打 `@`（4 步）**：点输入框 → 切符号键盘输 `@` → 点浮条 `mention-item-host`（「主持人」）→ 输入并发送。头像快捷按钮无文字提示，发现性较弱；AI 主持处于 `hostMentionOnly` 模式时公聊每轮仍需 `@主持人`。 |
| D5 | 只能问主持人，不能问私聊 | 需要真机 | 代码见 `appState.ts:4122-4149`、`readerCapture.ts:155-164`、`CardActionBar.tsx:376`、`ReaderCaptureOverlay.tsx:29` | 记录里找不到（仅有设备 `9334a1` 在 20:48、20:51 主动进私聊的 4 条记录） | AI 主持与人工主持均共用同一个公聊/私聊容器：`askHostWithCard` 与阅读器摘录 `ask-host` 均硬编码 `target: 'talk'` 并跳转公聊。尽管底层 `consumeComposerPrefill(target: 'talk' \| 'whisper')` 已支持 `'whisper'`，但卡片操作栏和摘录菜单里没有「私聊问主持人」入口。属功能有底层支持但入口未接出，因无日志/截图证据按规则标「需要真机」。 |

## 二、功能需求现状表（F1–F5）

| 编号 | 原话 | 现状 | 证据 |
|---|---|---|---|
| F1 | 线索附在对话里、按环节归好 | 部分有（差：已有附卡选择器及「已收藏 / 回合 / 人物」筛选 chip 和搜索框，但**未按「环节(phase)」分组展示**，目前是单行横向平铺） | `ChatCore.tsx:1200-1360` |
| F2 | 点击线索名字直接跳到那张线索 | 已有 | `ChatCore.tsx:1475,1595-1607` 使用 `clueMentions` 将消息里的线索名渲染为 `accessibilityRole="link"`，点击调用 `onOpenSingleClueId(tok.card.cardId)` 直接打开大图 `ClueZoom`。 |
| F3 | 一键解锁改成长按（现在是怎么触发的） | 没有（当前「一键拆封本阶段」按钮均为 **`onPress` 单击立即触发**，仅单页拆封是长按） | `ReaderView.tsx:2717-2735`（`reader-stage-unseal-btn`，`onPress`）；`ReaderView.tsx:2135-2142`（`jump-stage-unseal-btn`，`onPress`）；对比单页拆封 `ReaderScreen.tsx:3377`（`onLongPress`）。 |
| F4 | 直接录音发送、不转文字 | 没有 | `useVoiceRecorderController.ts:476-620` 与 `TabletWebHost.AudioEndpoint.cs:86-99`：当前流程强制「录音 → 转文字 → 写入草稿框」，服务端留存原声 `recordings.TryStore` 也仅在识别成功后执行，没有跳过转写直接发送语音消息的链路。 |
| F5 | IPA 打包流程 | 已有（手动触发、Apple Silicon 默认、JS 检查并行与日志保留已配齐；最近一次已编绿） | `.github/workflows/tablet-ipa.yml` 与 `ci-tablet-ipa-runs.txt`。`tablet-ipa.yml` 共 7 次运行（均 `workflow_dispatch`）：`success=1`（`50515954240` / `4cce0c0a`）、`failure=2`（`50512387430` 为 `LocalDmBoardCanvasModule.swift:106` Optional 未解包编译错误，已由 `4cce0c0a` 修复；`50507796950` 退出码 65 但当时日志被 `tail -40` 截断，后续已补齐 `xcodebuild.log` 报错输出与上传）、`cancelled=4`。 |

## 三、结论统计

- 已证实：0 条
- 已证实但现象不同：1 条（C3）
- 不成立：0 条
- 已修复：0 条
- 需要真机：5 条（C1、C2、C4、D4、D5）
- 功能需求（另计）：已有 2 条（F2、F5）、部分有 1 条（F1）、没有 2 条（F3、F4）
