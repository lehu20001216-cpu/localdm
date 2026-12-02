# 0020 云端真人音色（阿里云百炼 CosyVoice 流式）

日期 2026-12-03。状态：已实现，等待真实密钥下的联网实测（`DASHSCOPE_API_KEY`）。

## 背景

微软 Edge 神经音色是可选增强（ADR 0002），但主持人气口和情绪起伏始终不如真人。
用户要求接入阿里云百炼 CosyVoice 作为**主力高质量音色引擎**，并且不能为此引入
python 依赖、不能吃显存、断网或没配密钥时演出不能中断。

## 决定

1. **纯 C# 流式接入**：`ClientWebSocketDashScopeTransport` 走
   `wss://dashscope.aliyuncs.com/api-ws/v1/inference`，一次合成一条连接：
   `run-task` → 等 `task-started` → `continue-task` 送整句文本 → `finish-task`
   → 收 Binary 帧（16-bit LE 单声道 22050Hz）→ `task-finished`。
   不引 python、不占显存，远端只返回 PCM。
2. **复用现有混音底座**：`DashScopeCosyVoiceSynthesizer` 实现 `IPcmSpeechSynthesizer`，
   音频喂进既有 `StreamingPcmTurn` + `MixerPcmSink`，与本地 Kokoro 走同一条路，
   因此按句流式、闪避（ducking）、停止与末次短读收尾都不需要第二套实现。
3. **失败即降级，且说出来**：没密钥、鉴权失败、断网、收流超时、`task-failed`
   都只影响这一次口播——`TtsService` 标记本会话云通道降级，这一句立刻改走
   微软神经音色 / 本机 SAPI，`CloudVoiceNote` 在设置页明写「云端音色暂不可用（原因），
   已自动改用本机音色」。音色下拉框里的云端选项同时消失，不留「选了却不发声」的状态。
4. **密钥边界**：只认环境变量 `DASHSCOPE_API_KEY` 与数据目录下 `secrets/dashscope.key`
   的 DPAPI 密文（CurrentUser）。不进 `settings.json`、不进日志、不进仓库。
   设置页的输入框只写不读：保存后立即清空，不回显已存密钥。
5. **v3 与 v3.5 的差别如实暴露**：`cosyvoice-v3-flash/plus` 支持系统预置真人音色
   （`longanyang` 男声、`longanhuan_v3` 女声、`longhuhu_v3` 童声），开箱可用；
   `cosyvoice-v3.5-flash/plus` 只有用户自己复刻/设计的音色，填预置音色会被
   `DescribeInvalid()` 判定为配置不完整并降级，而不是发一个注定失败的请求。
6. **括号语气提示走 `instruction`，且按模型分协议**：`TtsSpokenText.Split` 把
   「（低沉神秘）」这类纯语气括号从朗读文本里剥离。发不发得看模型——
   `cosyvoice-v3.5-*` 透传自由自然语言；`cosyvoice-v3-*` 只接受官方固定情感模板
   （`你说话的情感是fearful。`，中文句号结尾，7 档 `neutral/fearful/angry/sad/
surprised/happy/disgusted`），且只有 `longanyang`、`longanhuan_v3` 这类支持
   `Instruct` 的音色能吃；`longyue_v3`、`longsanshu_v3`、`longwan_v3`、`longfei_v3`
   这类不支持 `Instruct` 的预置音色**整字段省略** `instruction`。
   真机实测过：给不支持 `Instruct` 的 v3 音色带上自由文本，引擎直接回
   `428 InvalidParameter`，整句没声音。protocol 判定集中在
   `DashScopeCosyVoiceOptions.AcceptsFreeInstruction` / `SupportsInstructTemplate`。
7. **内置 6 个定版音色，选音色即选模型**：主持人试听后最终定下胡磊专属男声、
   年轻男口语脱口秀风、神谷浩史清亮青年男、龙悦温暖磁性女、孙燕姿清亮女声、许飞干净女声。
   它们写进 `DashScopeCosyVoiceOptions.BuiltInVoices`，每条自带所属模型
   （5 条 `cosyvoice-v3.5-plus`，`longyue_v3` 属于 `cosyvoice-v3-flash`），
   `ResolvedModel` 让音色自带的模型优先，用户不必再手动对齐「这个音色配哪个模型」。
   仍保留手填自定义 `voice_id` 的能力。合成默认 `volume` 定为 45：50 长时间连播偏响刺耳。

## 刻意不做

- 不做本地实时复刻（TTS 克隆）与音色训练：那是另一条产品线，且需要音频上传授权。
- 不做断句级 `continue-task` 多段推送：一句一条连接已满足流式起播延迟，
  多段会把失败重试与取消语义复杂化，收益不抵成本。
- 不改动放映厅背景、顶栏、右侧场控卡、字幕字号与平板主题（见 `CLAUDE.md` 红线）。
