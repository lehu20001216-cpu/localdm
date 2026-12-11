# LocalDm 工作交接

## 2026-12-10 历史审计状态

- 本次集成包含 PC 主持台 v5 提交 `5d38eeef` 与审计分支 `t3/localdm-audit-remediation @ 9428e4a3`。安装产物和现场验收按实际运行版本记录。
- 逐项判定见[首批审计记录](docs/evidence/historical-audit-remediation-20261210.md)和[证据不足项复核](docs/evidence/historical-audit-evidence-gaps-20261210.md)。
- iPad 新包和真机验收暂停。Windows 现场安装版、六人整局、真实麦克风和模型能力回包缺证据。平板原生 TLS、正式签名及更新上线、旧 WPF 迁移仍有后续工作。

## 2026-12-03 审查修复

- **基线与工作区**：本地 `main` 的已提交基线是 `1490caa`。审查修复在主工作区，尚未提交、推送、热同步或出包。派发的工作区保留供复核。四个 Luna Max 任务因服务用量限制中断，补丁已由主会话手工收回并合并，验收以主工作区结果为准。
- **跨端合同**：阅读进度写入要求带服务端返回的局次与角色认领身份。旧客户端写入会收到 409。部署时电脑与全部 6 台平板必须一起换包。专属音频按本局实际私聊投递授权，旧客户端省略投递序号时使用最近匹配的一次。
- **权限与传输**：首位管理员由 PC 设备列表明确授权，旧授权保留。HTTPS、电脑身份校验与按配对隔离凭据还未实现。迁移方案见 [ADR 0021](docs/decisions/0021-tablet-transport-trust.md)。
- **本地验证**：集成构建成功，.NET 单测 979 项通过、4 项按既有标记跳过；桌面 UI 按新的首管授权流程更新测试后，全套复跑 228 项通过。PC 浏览器行为 41 项通过，视觉取证需干净的已提交工作区。RN Jest 302 项通过，Flutter 149 项通过且 Web 构建成功。两处 Flutter lint 已修复并通过全仓分析复跑。六席合成压测心跳 0/90 失败、卡图和大小请求均 66/66 成功，心跳 p99 为 49 毫秒。压测使用本机回环。
- **产品项待定**：无人主持的自动执行边界、暗表硬门槛、可选发牌环节补发规则、固定演出断点续播、玩家多选引用线索仍待裁决或实施。合成测试无法替代真机麦克风和六台平板的实际联调。

## 2026-12-02 已合入本地 main 的能力（真机联调待补）
- **阿里云百炼 CosyVoice 流式真人音色（来自 `t3/97c09df5`）**：纯 C# `ClientWebSocket`，PCM 22050 喂现有 `StreamingPcmTurn`；`dashscope:<voice>` 音色项、`run-task`/`continue-task`/`finish-task` 状态机、取消即断链、括号语气提示映射 `instruction`；没密钥/鉴权失败/断网自动降级到 Edge-TTS / 本机 SAPI 并在设置页写明原因；密钥只走 `DASHSCOPE_API_KEY` 或 `secrets/dashscope.key` 的 DPAPI 密文。设计见 `docs/decisions/0020-dashscope-cosyvoice.md`。**未验证：真实密钥下的联网音质、断句与延迟（需填 `DASHSCOPE_API_KEY` 真机实测）。**
- **PC 与平板 T3 风格内嵌语音进度胶囊（来自 `t3/a1828e6b`）**：
  - 后端：`TabletRecordingCache`（按 `ContentGeneration` 隔离、单段 ≤61 秒、本局 ≤64 段 / 48 MB、只在本机内存）；`POST /tablet/say/audio` 识别成功即留存原声并以 `recordingId` 回执；`GET /tablet/audio/recording/{id}` 校验设备会话与当前局次、支持 Range；`POST /tablet/say` 带同一 `recordingId` 时把 `AudioClipChatBlock` 放到公屏消息最前（`PlayerMessageBlocks.Build`）。
  - PC：`PcHostMessage.audio` / `PcHostState.dictationClip` 进契约；`AudioProgressPill`（单行胶囊，`--brass` 半透明填充，点任意水平位置 seek，多条互斥）；「本局记录」顶部渲染胶囊（玩家原声真播、主持回复走 `host.replay`）；输入栏上方展示刚录好的原声，可试听、`×` 移除（`voice.discard-clip`）；音频走 `https://paletale.local/audio/…` 同源出口，支持 Range。
  - 平板 RN：`AudioProgressPill` 抽出单组件，私聊专属音频卡瘦身为同款单行胶囊（保留 `🎧 仅你可听`、戴耳机副标题、`/tablet/audio/{cueId}/played` 回执、可点跳转与无障碍加减动作），公屏玩家原声走同一组件。
  - 未验证（pending）：真实麦克风下「刚录好即可试听」的手感与回声、iOS/安卓真机上胶囊的拖动精度、WebView2 真实拖动进度的观感。
- **定向私发音频 / DM 主动私推 / 私聊补齐当前环节规则**（来自 `t3/f7d5d3a7`）：`PhaseAudioCue.TargetRoleId` 与 `AudioCueRoleBinder` 自动绑定单角色音频；专属音频禁入电脑公放；`GET /tablet/audio/{cueId}` 防串号校验与 Range 拖动、`POST /tablet/audio/{cueId}/played` 幂等回执；PC 新增「发本幕专属音频」与「已听完 X/N」进度；平板私聊新增耳机播放卡与未读红点；私聊上下文锁住当前环节 `PhaseRules`/`PhaseErrata`。
- **进幕自动 BGM 与固定台词串联演出**（来自 `t3/scripted-phase-audio`）：可选固定台词原样直读、串联演出序列（朗读/音频/停顿/取消与多音色回退）；进幕自动切非剧透公放 BGM（同曲不重播）；PC 增加 BGM 静音、台词重播与跳过控制。
- **平板私密提交、密码解锁与收齐触发**（来自 `t3/tablet-secret-submissions`）：跨剧本通用的密码/暗号、私密单多选与短文本提交；SQLite 按角色隔离存储、重交覆盖与揭晓状态持久化；平板「对话」页新增提交卡且线索页仍全员公开；PC 场控展示匿名进度并在收齐后触发 DM 播报。

## 现在
- **截至 `1490caa` 的已提交状态**：百炼音色与双端语音胶囊之后，已加入长局聊天和卡片组改进、平板下载重试与错误反馈、含斜杠线索路由、单面卡翻面和桌面公开简介提取改进。
- **已合入核心能力**：
  - 私聊隔离与独立「私聊」页、富内容聊天块与共用多图看图器、看卡回执与双向线索引用。
  - 主动控场导演、发言队列、70 秒录音租期与单调序号防乱序、音频闪避与演出 Cue 调度、句级字幕进度。
  - 通用阶段暗表（SQLite `checkpoint_progress`）、三级渐进提示（PC「要一条提示」/ 平板「要提示」）、静默进度协议与剧透音频人工确认卡。
  - 零剧透 6 人对抗彩排工具（`scripts/run-dm-rehearsal.ps1` / `LocalDm.Probe --rehearsal`）。
  - 28 环长流程防堆叠（PC 底部极简分幕时间轴 + 全部目录展开、剧本库分幕目录、PC T3 风格悬浮输入框、平板顶部胶囊 2px 进度线与底部抽屉三分页）；白名单外原有放映厅背景、右侧圆角玻璃场控卡、大字幕及平板主题已 100% 还原。
  - 复盘环境加固（`a170bc1`）：视觉锚点守护（改前需获批并出前后对比图）、`dev-deploy.ps1 -SkipChecks` 与 `-p:SkipPcUiBuild=true` 消除重复构建、`verify-tablet-counts.ps1` 适配 `.fy-book`、`check.ps1` 校验真实 `vite`/`jest` 可执行文件、`--import-script` 自动同步音频到 `%LOCALAPPDATA%\LocalDm\audio\`。
- **历史运行证据**：前一版曾通过 `scripts/pregame-check.ps1` 的六席压测（心跳 `0/90` 失败、`p99=717ms`、`600/600` 卡图成功）。该记录不覆盖本次未部署的修复。
- **未验证（pending）**：
  - iPad / Android 真机联调（录音、私聊、「要提示」、28 环路线图、模糊与翻页手感、语音胶囊拖动）。
  - 真实桌面 WebView2 硬件麦克风实测与百炼 CosyVoice 联网音质实测。
  - 已合入 `t3/408b742c`：修好百炼 v3 的 428 报错（v3.5 透传自由指令、v3 发固定情感模板、不支持 `Instruct` 的整字段省略），内置 6 个定版真人音色并按音色自动绑定模型，默认 `volume` 45。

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
