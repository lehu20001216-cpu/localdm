# LocalDm AI 主持人进度追踪、非线性扶车与零剧透架构深度调研报告

> **定位与范围**：面向本地线下 4–6 人围桌剧本杀软件 **LocalDm**（PC 播音与大屏字幕 + 平板个人本/线索卡/私密提交/私聊，**无真人 DM，操作 PC 的人本身也是玩家**），在**部分可观测（Partial Observability，不持续录音监听桌边自然讨论）**条件下，设计一套逻辑闭环、可工程落地、可量化验证的 AI 主持架构方案。本文仅做架构调研与方案设计，不修改业务源码。

---

## 一、执行摘要与现有代码库基线诊断

### 1.1 核心矛盾

LocalDm 的真实约束决定了它既不能照搬纯线上文字跑团（全知日志），也不能依赖真人 DM 的桌面直觉：
1. **观测极度稀疏**：线下 80% 以上的推理发生在桌边口头讨论中，软件只能观测到显式事件（玩家附卡提问、口头汇总汇报、平板翻页/点卡、密码解锁、私密提交、举手队列）。
2. **播音实时性与防剧透冲突**：`HostDirector.StreamGenerateAndSpeakAsync` 边收流式 token 边通过 `StreamingSentenceSplitter` 送入 TTS 队列以压缩首句延迟，但只要系统提示词中注入了真相、角色本或未发线索原文，单模型在流式吐字阶段一旦泄露关键信息，声音已经从音箱放出，事后截断为时已晚。
3. **PC 操作者即玩家（Zero-Spoiler Admin）**：操作 PC 的人也在参与游戏，因此 PC 端和管理员平板既不能看到未揭秘真相、他人私密推理节点状态或私有解锁内容，也不应该被迫频繁手动审批其他玩家的专属解锁。

### 1.2 LocalDm 现有实现基线与 7 大结构性缺口

基于对现有源码的逐文件核查，LocalDm 已经打下了极佳的确定性状态机与多端隔离基础（如 `GameEngine`、`PublicSessionProjector`、`StoryletEvaluator`、`AutonomyPolicy`、`PrivateDispatchGuard`、`EpistemicLedger`、`StreamingSentenceSplitter`），但在进度追踪与扶车链路存在 7 处关键缺口：

| 编号 | 现状与代码实证 | 结构性缺口与线下实玩后果 |
| :--- | :--- | :--- |
| **G1** | `ScriptPackageIndex.BuildCompactSystemPrompt` 将非 Clue/RoleBook 的全部 `HandbookSegments`（含 `Visibility.Private` 主持段落）直接拼入公屏 System Prompt；且 `RetrieveRelevantSegments` 仅在 `!truthUnlocked` 时跳过 `SegmentCategory.Truth`，**未跳过 `SegmentCategory.RoleBook` 与未发放的 `SegmentCategory.Clue`**。 | 公屏提问中只要提及角色名+页码或匹配到未发线索 bigram，私有角色本与未发线索原文会被直接注入公屏模型上下文，并在流式 TTS 下直接“念出卡面/念出别人剧本”。 |
| **G2** | `HostNarration` 采用**单全知 LLM** 同时承担“组织语言播音 + 暗表进度判定（`〔记进度：id=...\|state=...〕`）+ 动作提议（`〔提议：...〕`）”；流式输出经 `StreamingSentenceSplitter`（仅剥离 ≤96 字符的 `〔...〕` 标签）直推 TTS，无内容级防剧透护栏。 | 仅靠 Prompt 约束（“不要说漏嘴”）在上下文变长或玩家套话时极易失效（见后文 *ConfAIde* 研究结论）；且流式直推 TTS 使事后审查无法拦截已播出的首句剧透。 |
| **G3** | `PhaseHintSelector.SelectNextHint` 对 `phase.Checkpoints` 按声明顺序线性扫描（`FirstOrDefault(RequiredToAdvance && !Solved) ?? FirstOrDefault(!Solved)`），无依赖边、无置信度、无“已跳过前置”拓扑判断。 | 玩家跳着盘通了后续节点 C 却遗漏前置节点 A、或正在追问某张具体线索卡时，系统机械吐出节点 A 的旧提示或与当前讨论无关的提示，出现“答非所问/倒车”。 |
| **G4** | `HostIntentRouter` 仅支持整句精确匹配 `"下一环节"` / `"揭秘"` / `"/compact"`；自然语言要提示（如“书房密码锁完全没思路，给点提示”）走入普通 `AskAsync`，无法自动路由进 `PhaseHintSelector`（`RequestProgressiveHintAsync` 仅由按钮/`/tablet/hint` 触发），且没有“先澄清再给提示”的动作。 | 玩家自然语言求助时，全知 LLM 绕过了三级渐进提示状态机直接自由发挥，导致跳过轻/中/重档位管控或提前剧透。 |
| **G5** | `HostReplyProtocol` 解析 `〔记进度：id=...\|state=untouched\|off_track\|solved〕` 后，`HostViewModel.PersistCheckpointProgressUpdatesAsync` 直接无条件覆盖落库，且 `GameEngine.Advance` 将 `Status == Solved` 作为硬门控（除非真人 `OverrideCheckpointGate=true`）。 | 玩家随口猜一句“会不会是管家干的”或试探性发言，模型可能直接写 `solved`；或者反过来模型漏写，导致必须靠真人覆写门控才能推进。 |
| **G6** | `ProactiveDirector` 使用 `SilenceTimeout = 20s` + `MinimumHumanTurnsBetweenProactive = 4` + `Cooldown ∈ [45,60]s`，且 `LocalGateOpen` 中 `if (elapsed < 3s)` 位于 `if (elapsed < 20s)` 之后属于**永不可达的死代码**；主动控场仅看软件端距离上次输入是否超过 20 秒。 | 线下玩家围桌激烈讨论 5 分钟不碰电脑与平板时，PC 每隔 50–60 秒误以为“冷场 20 秒”而突然插话打断真人讨论；同时 `HostAutonomyMode.Assisted` 下的被动静默未与“桌边活动信号”对齐。 |
| **G7** | `FlowDrafter` 仅从组织者手册抽取线性 `steps` 和 `truthPages`，不编译谜题 DAG、无剧透议题标签与三级提示；`FlowSpoilerCheck` 与 `DmMemoCheck` 仅依赖 **7 个字符连续原文匹配**（`VerbatimRunLength = 7`）。 | 改写转述型剧透（如换种说法点出凶手/核心诡计）完全绕过 7 字静态检查；大量常规非结构化 PDF/Word 剧本导入后仍缺可执行的暗表与渐进提示。 |

---

## 二、推荐总体架构与核心数据流

为同时满足**低延迟语音播报**、**强防剧透隔离**、**非线性精准扶车**与**PC 操控者零剧透**，本方案建议将 LocalDm 现有的“单全知 LLM + 线性暗表”升级为 **双环协同、权限分离、图驱动的混合主动架构（Dual-Loop Epistemic & DAG Architecture）**：

1. **离线编译环（Compile-Time Authoring Pipeline）**：在导入阶段由多阶段编译器将 PDF/Word 剧本编译为带 **Puzzle DAG（节点/前置边/无剧透议题标签/轻中重三档台词）** 的冻结 `ScriptPackage`，并通过静态防剧透与图拓扑校验门禁。
2. **后台认知裁判环（Async Epistemic Judge & DAG Planner，全知但无公屏嘴）**：不直接面向玩家说话。它订阅稀疏观测流（公屏发言、附带线索卡、平板翻页/拆封心跳、密码解锁、私密提交结果），结合 **BKT 信念更新** 与 **Puzzle DAG 拓扑前沿求解**，维护四账分立的 `EpistemicBeliefState`，在不确定时输出诊断追问指令，在确定求助时授权 **唯一一个 `(NodeId, HintTier)` 槽位**。
3. **前台零真相演说环（Fast Zero-Truth Narrator，有嘴但无真相）**：参考 **Dual LLM Pattern（Willison, 2023）** 与 **CaMeL（Debenedetti et al., 2025）**，公屏前台 LLM **物理剔除**未揭秘真相、其他角色本、未发放线索卡及未授权的高档位提示，仅注入“公开规则 + 已公开事实 + 台上已朗读备忘 + **本轮唯一被授权的提示原子**”，从而可以继续保持 `StreamingSentenceSplitter` 边写边念的超低延迟；仅高危边界轮次才触发先审后发护栏（`InfoGuard`）。

```mermaid
flowchart TD
    subgraph Compile["离线导入编译管线 (Compile-Time)"]
        Raw["PDF / Word / 卡图"] --> Split["分段与物理可见性分层"]
        Split --> DagBuild["DAG 编译器: 节点 / 依赖边 / 无剧透议题 / 三档提示"]
        DagBuild --> StaticGate["静态门禁: DAG 无环可达 + 原文/语义防剧透检查"]
        StaticGate --> Pkg["冻结 ScriptPackage"]
    end

    subgraph Runtime["运行时双环控制 (Runtime)"]
        Obs["稀疏观测信号: 公屏提问 / 附卡 / 平板翻页 / 密码解锁 / 私密提交 / 举手"]
        Obs --> Router["HostIntentRouter 2.0 (规则 + 轻量意图分类)"]

        Router -->|"流程/状态命令"| Engine["GameEngine + AutonomyPolicy"]
        Router -->|"显式自选提示 (按议题/卡)"| Planner
        Router -->|"自然语言对话 / 求助"| FastOrJudge

        subgraph JudgeLoop["后台全知认知环 (无公屏直出权)"]
            Judge["Epistemic Judge LLM (结构化 JSON 输出)"]
            Belief["四账分立 Belief State (BKT 置信度 + 误区记录)"]
            Planner["Puzzle DAG 拓扑规划器 + EVPI 澄清选择器"]
            Judge --> Belief --> Planner
        end

        Obs --> Judge
        FastOrJudge{"需要动态判定或高风险?"}
        FastOrJudge -->|"同步短判/异步更新"| Judge
        Planner -->|"授权单条 HintSlot 或 ClarificationPrompt"| NarratorCtx

        subgraph NarratorLoop["前台零真相演说环 (Zero-Truth Narrator)"]
            NarratorCtx["Public/Zero-Truth 上下文组装 (CaMeL 数据溯源标签)"]
            NarratorLLM["前台 Narrator LLM (流式生成)"]
            Guard{"高危轮次?"}
            StreamTTS["StreamingSentenceSplitter -> 3路预合成 TTS"]
            PreEmitGate["Pre-Emission Guard (InfoGuard + 实体黑名单) -> SpeakApprovedAsync"]
            NarratorCtx --> NarratorLLM --> Guard
            Guard -->|"常规/已授权槽位"| StreamTTS
            Guard -->|"高危边界"| PreEmitGate --> StreamTTS
        end
    end

    subgraph Proactive["混合主动与零剧透场控"]
        Signals["多源桌面活跃度 (平板心跳/录音/举手/进度时长)"]
        Signals --> Utility["Mixed-Initiative 效用门控 (Horvitz EU)"]
        Utility -->|"高收益低打扰"| ToastOrSpeak["低侵入提示卡 / 轻声提醒"]
        Engine -->|"Passcode / Storylet 自动派发"| Tablet["平板端定向推送 (PC 零剧透)"]
    end
```

---

## 三、维度一：稀疏观测下的进度追踪（Epistemic State Tracking & POMDP Belief State）

### 3.1 理论与研究依据

* **Dynamic Epistemic Logic（van Ditmarsch, van der Hoek & Kooi, 2007）**：区分“客观世界为真的事实 $\phi$”与“主体 $i$ 知道 $\phi$（$K_i\phi$）”以及“全桌公共知识（$C_G\phi$）”。剧本杀的核心是**认知不对称**：凶手知道自己做了什么（$K_m\phi$），但全桌尚未形成共识（$\neg C_G\phi$）；AI 主持人的职责是追踪 $C_G$，不能把系统全知 $\phi$ 或单人私有 $K_i\phi$ 混淆为全桌已解。
* **POMDP 对话状态追踪（Young et al., *Proceedings of the IEEE*, 2013）**：真实桌边讨论大部分不可见，软件收到的是带噪声的部分观测 $o_t$。若采用确定性布尔跃迁（现行 `Untouched -> Solved`），单次 ASR 误识别或玩家随口猜测就会把系统推入不可逆误判；POMDP 通过维护潜在节点掌握状态的概率分布（Belief State $b_t$）来吸收观测不确定性。
* **Bayesian Knowledge Tracing（Corbett & Anderson, 1995）**：将每个推理节点 $v$ 建模为隐状态 $L_v \in \{0, 1\}$（未解 / 已掌），用**猜测率 $P(G)$**（玩家没真懂但随口蒙对）与**失误率 $P(S)$**（玩家其实懂了但口头表达含糊或被带偏）刻画观测似然。
* **基于完美信息期望价值（EVPI）的澄清追问（Rao & Daumé III, ACL 2018）**：当系统对玩家卡在哪里不确定时，最有价值的动作不是硬猜并给提示，而是提出一个**能最大程度降低信念熵（或最大化 EVPI）的无剧透澄清问题**。
* **Jubensha / 长文本推理基准的启示（Wu et al., Findings of ACL 2024 *Deciphering Digital Detectives*; Sprague et al., ICLR 2024 *MuSR*）**：实证表明纯靠长上下文窗口让 LLM 隐式追踪多方知识极易产生状态漂移与幻觉，必须把**认知账本显式结构化**留在外部状态机中。

### 3.2 四账分立（4-Ledger Epistemic Separation）

在扩展现有 `EpistemicLedger`（`src/LocalDm.Core/Domain/GameModels.cs`）时，必须严禁将不同可见层混入同一个列表，建议拆分为以下四本账：

| 账本名称 | 存储内容 | 可见范围 | 更新来源 |
| :--- | :--- | :--- | :--- |
| **1. World Truth Ledger（世界真相账）** | 剧本包静态事实：真凶、作案时间线、机关密码、各节点标准答案特征 | **仅**后台 `EpistemicJudge` 与 `Revealed` 阶段后的主持 | 剧本包编译期冻结，运行时只读 |
| **2. Table Consensus Ledger（全桌共识账）** | 各 Puzzle DAG 节点的后验信念分布 $b(v)$、已由玩家公开陈述的事实 `DeclaredFacts`、已公开翻开线索卡 `PubliclyOpenedCardIds` | 后台 Judge + 前台 Narrator（仅已达标节点标题/公开事实，**不含未解答案**） | 公屏汇报、附卡提问、公开翻卡、集体投票/揭晓 |
| **3. Role Private Epistemic Ledger（角色私有认知账）** | 某角色已拆封页数 `RoleBookProgressByRole`、点开过的卡片 `CardInspectedByRole`、密码验证成功记录、私聊提问历史摘要 | **仅**后台 Judge 与**对应角色本人的私聊**（严禁跨角色或上公屏） | 平板翻页/点卡、私密密码提交、私聊 |
| **4. Misconception Ledger（误区账）** | 玩家明确提出并被全桌讨论的错误假设（如“怀疑死者在 21:00 后死亡”“误认 A 是凶器”）及置信度 | 后台 Judge + 前台 Narrator（仅作为“玩家当前困惑方向”参考，不直接判错） | 公屏长句/附卡推理陈述中由 Judge 提取 |

### 3.3 稀疏信号分级似然与 BKT 信念更新（防随口猜测误标 `Solved`）

线下剧本杀最大的隐患是：**玩家随便蒙一句“是不是厨师干的？”，如果立刻标记节点 `Solved`，后续扶车与环节门控就全乱了。** 因此按观测源的**信息保真度**赋予不同的 BKT 似然参数 $(P(G), P(S))$ 与证据权重：

1. **Tier A（确定性硬件/交互信号，$P(G) \approx 0.01$）**：
   - 平板端密码锁提交验证通过（`TabletSubmissionService` 返回 `Accepted`）→ 对应密码节点直接以高后验置信度（$\ge 0.98$）进入 `ConfirmedSolved`。
   - 平板私密选择/提交收齐且匹配对应推理节点目标。
2. **Tier B（强推理信号：附卡提问 + 因果解释，$P(G) \approx 0.12$）**：
   - 玩家通过 `/tablet/say` 附带了正确线索卡（`AttachedCardIds`）并陈述了**关键机制/因果链**（不只是人名）。后台 `EpistemicJudge` 输出结构化信号 `StrongReasoningMatch(evidenceSpan)`，BKT 后验通常从先验 $0.15$ 升至 $0.65\text{–}0.80$（进入 `SoftSolved`，满足连续两次独立佐证或高解释完整度才升 `ConfirmedSolved`）。
3. **Tier C（弱观测信号：无推理依据的口头猜想，$P(G) \approx 0.45\text{–}0.60$）**：
   - 例如“会不会是 B 杀了人？”“我觉得书房门有问题”——**没有给出理由或对应线索依据**。按高猜测率 $P(G)=0.50$ 更新后，单次随口猜中只能将 $P(\text{Mastered})$ 从 $0.15$ 推升至约 $0.26$，处于 `Exploring` 而**绝不触发 `Solved`**！
4. **Tier D（间接行为遥测，只更新活跃度/注意力先验，不直接推升 `Solved`）**：
   - 某角色在平板打开了卡 `card-12`（`CardInspectedByRole`）或翻到角色本第 4 页：仅将关联节点的可达前沿注意力权重提高（$P(\text{Exploring})$ 上升），不代表玩家已经想通该卡的推理含义。

**BKT 更新公式（单节点 $v$ 隐状态 $S_v \in \{\text{Unmastered}, \text{Mastered}\}$）**：
$$P(S_v = 1 \mid o_t) = \frac{P(o_t \mid S_v = 1) \cdot P_t(S_v = 1)}{P(o_t \mid S_v = 1) \cdot P_t(S_v = 1) + P(o_t \mid S_v = 0) \cdot (1 - P_t(S_v = 1))}$$
其中若 $o_t$ 为正向证据，$P(o_t \mid S_v=1) = 1 - P_{\text{slip}}$，$P(o_t \mid S_v=0) = P_{\text{guess}}(o_t)$；随后加上“自然讨论转移先验” $P_{t+1}(S_v=1) = P(S_v=1 \mid o_t) + (1 - P(S_v=1 \mid o_t)) \cdot P_{\text{learn}}(\Delta t_{\text{discuss}})$，并采用**滞回双阈值（Hysteresis）**：
- $P(S_v=1) \ge 0.85$（或 Tier A 确定信号）→ `ConfirmedSolved`
- $0.60 \le P(S_v=1) < 0.85$ → `SoftSolved`（不主动对此节点再给低级提示，但若玩家追问则发诊断确认）
- 出现明确错误假设且连续被讨论 → 记入 `Misconception` 并标记 `OffTrack`

### 3.4 不确定时的诊断追问机制（Clarification-First Policy）

当玩家说“我们卡住了，给个提示吧”，而当前 **Puzzle DAG 可执行前沿（Executable Frontier）** 有多个未解节点 $V_F = \{v_1, v_2, v_3\}$ 且信念分布熵 $H(V_F)$ 过高（无法确定全桌到底卡在哪个节点，或某节点处于 `0.35 < P(S_v=1) < 0.60` 的灰色地带）：

* **反模式**：直接按列表第一项输出 $v_1$ 的提示（若玩家其实已经讨论过 $v_1$ 只是没告诉电脑，会立刻显得 AI 蠢且有剧透风险）。
* **EVPI 诊断追问策略（Rao & Daumé III, 2018; Horvitz, 1999 "Do less correctly"）**：
  1. 若前沿仅 1 个可达节点且置信度 $< 0.35$（确定未解）→ 直接发放该节点的第 1 档轻提示。
  2. 若前沿有 $\ge 2$ 个候选卡点，或当前关注节点处于灰色区间 → 后台 Planner 生成一个**零剧透诊断追问动作（`ClarificationAction`）**，从以下三类无剧透话术模板中择一：
     - **节点分流追问**（当 $|V_F| \ge 2$）：“你们现在是卡在「*无剧透议题A*」（比如时间线对齐），还是已经开始盘「*无剧透议题B*」（比如书房线索）了？”
     - **浅深探测追问**（当 $0.35 \le P(S_v=1) < 0.60$）：“关于「*当前议题*」，你们目前对哪一张卡或哪个时间点最拿不准？把思路告诉我，我再决定给你们指哪个方向。”
     - **误区锚定追问**（当检测到 `OffTrack` 假设）：“我记下你们怀疑方向了——不过方便说说你们是依据哪条线索推出来的吗？确认一下前提我们再往下。”
  3. 只有当追问后（或玩家连续两次直接点“就要提示”）熵仍未收敛时，才按“**最近交互/附卡相关性最高的前沿节点**”降级发放第 1 档轻提示。

### 3.5 节点信念与追问状态机

```mermaid
stateDiagram-v2
    [*] --> Untouched: "初始化先验 P=0.10"
    Untouched --> Exploring: "关联线索翻开 / 提及议题"
    Exploring --> Clarifying: "玩家求助但前沿多节点或 0.35<=P<0.60"
    Clarifying --> Exploring: "玩家回答澄清，信念更新"
    Exploring --> OffTrack: "Misconception 命中且重复讨论"
    OffTrack --> Exploring: "误区纠偏提示后放弃错误前提"
    Exploring --> SoftSolved: "Tier B 强推理匹配 (0.60<=P<0.85)"
    SoftSolved --> ConfirmedSolved: "二次独立佐证或达成 P>=0.85"
    Exploring --> ConfirmedSolved: "Tier A 密码解锁/提交验收"
    Untouched --> ConfirmedSolved: "Tier A 跳过中间态直接验证"
```

---

## 四、维度二：非线性扶车引擎（Puzzle Dependency Chart + Scaffolding & Diegetic Hinting）

### 4.1 理论与商用实践锚点

* **Puzzle Dependency Chart（Ron Gilbert, 2004 / *Thimbleweed Park*）**：谜题不是线性队列，而是有向无环图（DAG）。每个节点有前置依赖 `Prerequisites`（支持 `ALL` 与 `ANY` 逻辑门）。如果玩家“靠直觉或部分信息”绕过或未完全解决前置节点 $A$ 就跑去解后续节点 $C$，系统必须能识别出 $C$ 的未满足前置是 $A$，还是玩家正在解并行的另一分支 $B$。
* **Scaffolding 与渐进提示（Wood, Bruner & Ross, 1976; VanLehn, 2011; Barnes & Stamper, 2008 *Hint Factory*）**：有效脚手架遵循“最小必要干预（Minimal Necessary Scaffolding）”与“随能力提升逐步撤除（Fading）”。*Hint Factory* 证明了基于有向状态图的“下一跳最优提示（Next-Step Hint）”显著优于静态固定提示。
* **商用推理/解谜产品对比**：
  - **Space Cowboys *Unlock!***：玩家输入当前卡在的**卡号**，App 针对该卡提供多级渐进文本提示（Hint -> Solution），零后台窃听且绝对非线性。
  - **Kosmos *EXIT: The Game***：每道谜题配 3 张物理提示卡——第 1 张（指向相关道具/卡号范围）、第 2 张（提示具体操作或逻辑方向）、第 3 张（给出解法）。
  - **Lucky Duck Games *Chronicles of Crime***：物理卡二维码 + App 场景/线索检索，按玩家主动扫描的对象决定交互上下文。
  - **Portal Games *Detective: A Modern Crime Board Game***（Antares 数据库）与 **Universal Hint System（UHS）**：按**无剧透议题树（Topic-Based Tree）**分层展开，防止查看一条提示时顺带剧透另一条分支。

### 4.2 用 Puzzle DAG 替代 `PhaseHintSelector` 的扁平顺序暗表

在 LocalDm 当前实现中（`src/LocalDm.Core/Hosting/PhaseHintSelector.cs`），`SelectNextHint` 仅按数组索引取第一个 `!Solved` 节点，存在两个致命问题：
1. **跳节点吐旧提示**：若环节内有两条并行线索链（链 1：`A1 -> A2`；链 2：`B1 -> B2`），玩家已经聊到 `B2` 并问 `B2` 相关线索卡，但因为 `A1` 还标记为 `Untouched`，旧选择器会吐出 `A1` 的提示。
2. **盲目跳过前置**：若 `C` 严格依赖 `A1 && B1`，玩家直接去猜 `C` 的密码锁却卡住，系统若直接给出 `C` 的提示，玩家仍缺 `A1` 的关键信息；反之若硬吐 `A1` 而不解释关联，玩家觉得 AI 没听懂人话。

**Puzzle DAG 求解器（`DagHintPlanner`）算法逻辑**：
1. **节点状态分类**：
   - `Solved`：$P(S_v=1) \ge 0.85$（或 `SoftSolved` 且无争议）。
   - `Executable Frontier`（可执行前沿）：所有尚未 `Solved`，但其前置依赖（`AllOf` / `AnyOf`）**已满足**的节点集合 $F$。
   - `Blocked`（前置阻塞）：玩家显式提问或附卡指向了节点 $T \notin F$（即其前置有未解节点 $P_{\text{missing}}$）。
2. **目标节点选择优先级**：
   - **Step 1（显式锚定优先）**：如果玩家在平板点选了某个**无剧透议题标签**，或附带了某张**线索卡**，或自然语言明确提到某实体，先匹配关联节点 $T$：
     - 若 $T \in F$ → 直接锁定 $T$。
     - 若 $T$ 是 `Blocked`（前置 $P_{\text{missing}}$ 未解）→ 递归回溯 $T$ 的最近未满足前置 $P^* \in F$，并生成“桥接话术指令”：`BridgeHint(BlockedTarget=T, PrerequisiteTarget=P*)`（例如：“要弄清楚保险箱的年份，得先回过头对一下刚才那份住院记录里的日期——先从《病历卡》找找线索”）。
     - 若 $T$ 已 `ConfirmedSolved` → 返回 `AlreadySolvedConfirm`（中性确认已有共识，并建议可转向的前沿议题 $F$，不浪费提示档位）。
   - **Step 2（无明确锚定时看焦点与误区）**：若存在处于 `OffTrack` 且置信度高的节点 $v \in F$ → 优先纠偏；否则看近期对话/翻卡注意力得分最高的 $v \in F$。
   - **Step 3（多前沿高熵兜底）**：当 $|F| \ge 2$ 且无显著注意力倾向时，触发 **3.4 节的 `ClarificationAction`**，不盲猜。

### 4.3 双通道融合提示入口（自选议题 vs 自然语言求助）

将商用桌游的确定性体验与对话式 AI 结合，建立**两条汇入同一个 `DagHintPlanner` 的路径**：

1. **通道 A：平板“无剧透议题 / 线索卡自选提示”（类 *Unlock!* / *UHS*）**
   - 平板“求提示”面板不再只是一个盲盒按钮 `/tablet/hint`，而是展示当前环节的**无剧透公开议题清单**（例如：“书房保险箱谜题”“21:00 时间线疑点”“死者手机解锁”）及“已翻开线索卡快捷关联”。
   - 玩家可直接点选“针对【书房保险箱】要一档提示”→ 无需经过意图猜测，直接精准命中节点 $T$，彻底消除误判。
2. **通道 B：公屏自然语言求助自动路由（升级 `HostIntentRouter`）**
   - 当玩家输入“我们完全卡死了，给个思路”或附带某张线索卡说“这封信到底想说明什么？”时，`HostIntentRouter 2.0` 通过轻量规则 + 小模型分类器识别为 `HostIntentKind.HintRequest(TopicHint?, AttachedCardIds)`。
   - 该意图**强制进入 `DagHintPlanner`**，由程序裁决发哪个节点、第几档，**绝不绕过暗表让全知 LLM 自由回答**。

### 4.4 轻 / 中 / 重三档最小充分提示标准与叙事内转译（Diegetic Hinting）边界

为了防止“轻档说太白”或“重档直接代劳破案”，并保持剧本杀沉浸感，明确三档契约标准：

| 档位 | 最小充分标准（Minimal Sufficiency） | 禁用内容（Forbidden） | 叙事内转译（Diegetic Framing）边界 |
| :--- | :--- | :--- | :--- |
| **Level 1 轻档（焦点唤醒 / Attention Nudge）** | 仅点出**应该关注哪 1–2 份已发材料/地点**，或点出目前被忽略的**讨论维度**（对应 *EXIT* Clue 1）。 | 禁止点明两条线索之间的具体逻辑关系、禁止给出数字/密码计算方法、禁止评判现有猜测对错。 | 可用 DM 沉浸口吻包装（“案桌角落那份旧日程表似乎还没被大家细看”），但**卡背/编号必须保留原名**以便玩家在桌面上准确找到。 |
| **Level 2 中档（关系桥接 / Relational Scaffold）** | 指明**哪两份材料/事实需要放到一起比对**，或指出某个概念转换方向（如“对照两张卡上的时间戳差异”，对应 *EXIT* Clue 2）。 | 禁止直接给出比对后的结论、禁止直接说出隐藏人物身份或作案动机、禁止说出具体密码结果。 | 允许适度使用叙事内隐喻，但**不得编造原剧本不存在的剧情细节**；若含数字/时间比对方向，必须清晰无歧义。 |
| **Level 3 重档（机制明示 / Operational Breakthrough）** | 给出**可执行的核验动作或推理关键一步**，足以让卡死 10 分钟的普通玩家跨过该卡点（对应 *EXIT* Clue 3 / *Unlock!* 解法提示）。 | **仍然禁止直接宣布全案真凶与复盘真相**（除非该节点本身就是独立小谜题密码且不等于终局答案）；不替玩家点“确认投票”。 | **优先清晰准确，其次才是氛围**：当叙事修辞可能引起歧义导致依然解不开时，退回直白准确的自然语言（参考 `HostNarration` 第 5 条手册原文优先原则）。 |

---

## 五、维度三：防剧透与低延迟的硬工程架构（Dual LLM Pattern + Pre-Emission Guardrails）

### 5.1 理论与开源实证依据

* **Mireshghallah et al. (ICLR 2024, *Can LLMs Keep a Secret? ConfAIde*)**：基于信息上下文完整性（Contextual Integrity）评测表明，即使使用明确禁止泄露的 System Prompt 和 Chain-of-Thought，GPT-4 与 ChatGPT 在复杂多方上下文中仍分别有 **39%** 和 **57%** 的概率泄露秘密信息。**结论：单靠提示词指令防剧透在工程上不可靠。**
* **Simon Willison (2023) *Dual LLM Pattern* 与 Debenedetti et al. (2025) *CaMeL***：要从根本上阻止秘密外泄与提示词注入，必须将“接触不可信/高密级数据的模型”与“执行外部输出/工具调用的模型”做**系统级权限隔离**，并给数据打上不可伪造的溯源与能力标签（Provenance & Capabilities）。
* **`Kugenju/lockedroom-ai` 的 `InfoGuard` 与 NVIDIA `NeMo Guardrails`（Rebedea et al., EMNLP 2023）**：`lockedroom-ai` 针对中文剧本杀设计了三层信息隔离引擎 `InfoGuard` 与 `ReplayEval`；`NeMo Guardrails` 提供了可编程输入/对话/输出护栏（Colang + Fact-Checking / Self-Check），但同步输出护栏会引入额外的 LLM 推理往返延迟（RTT）。

### 5.2 根本冲突拆解与三条工程路径深度对比

LocalDm 当前的 `HostDirector.StreamGenerateAndSpeakAsync` 追求极致低延迟（首句 12 字逗号切分即入 3 路预合成 TTS），而防剧透要求“在任何字进入音箱前先通过校验”。对比三种工程架构：

| 对比维度 | 方案 A：全量同步先审后发（单全知 LLM + Pre-Emission Guard） | 方案 B：纯双模型权限分离（后台全知裁判 + 前台零真相流式） | 方案 C：**分层混合双模型 + 高危先审后发（本方案推荐）** |
| :--- | :--- | :--- | :--- |
| **核心机制** | 单全知 LLM 用 `GenerateOnlyAsync` 生成整段，经规则+审校 LLM（InfoGuard/NeMo）拦截改写后，再 `SpeakApprovedAsync`。 | 后台全知 `EpistemicJudge` 只更新账本并输出结构化 `HintSlotId`；前台 `ZeroTruthNarrator` 上下文**物理不含真相/他人角色本/未发卡**，直接流式推 TTS。 | **平时走方案 B**（零真相前台直连流式 TTS）；**高危轮次**（涉及边界追问、私聊提议发放、或触发敏感实体）及**后台检索边界**强制经物理隔离校验 + 句级/整段 `PreEmissionGuard` 先审后发。 |
| **首字播音延迟（TTFA）** | **高**（需等待整段生成完成 + 审校模型判定，预计增加 **1.5s–4.5s**，具体取决于生成长度与审校模型速度，当前未在本机实测）。 | **极低**（保持现有流式边写边念，与 LocalDm 现有 `StreamGenerateAndSpeakAsync` 相当）。 | **常规极低 / 高危可控**：80%+ 常规轮次保持流式首句延迟；高危轮次增加一次轻量审校（约 0.5s–1.5s）。 |
| **防剧透可靠性** | 中高（依赖审校模型自身不漏判；若审校漏放，全知模型上下文里的真相仍可能流出）。 | **极高（结构性不可能泄露未注入信息）**：前提是前台上下文绝对干净；难点在于“玩家问某张刚翻开卡的细节，前台无卡面则无法回答”。 | **最高**：前台仅在“已公开段 + 已发放卡 + 唯一授权 `HintSlot`”内运作；**彻底修复 `ScriptPackageIndex` 越权召回漏洞**，加上高危护栏双重兜底。 |
| **Token 成本** | 2x 全文生成/审校成本（审校也需带部分剧本真相上下文）。 | 后台 Judge 为异步非阻塞且输出精简 JSON（每 1–2 轮或空闲运行一次），可采用轻量/快模型；前台输入大幅缩小（**省去全本组织者手册私有段与角色本**）。 | **最优性价比**：前台上下文更瘦（命中前缀缓存更高），后台 Judge 仅在有效观测发生时异步触发，高危护栏仅对敏感分类生效。 |
| **失效率与主要失效模式** | 1) 延迟过高导致玩家以为卡死再点一次；2) 改写破坏语气自然度。 | 若前台完全不知剧本细节，当玩家问“手册说这间屋子能进吗？”时可能答不上来（需依赖精确的 Public/Rule 切片注入）。 | 需要维护准确的“规则切片 vs 真相切片”标签（在编译期解决）。 |

### 5.3 推荐落地的硬隔离细节（必改代码边界）

要让 **方案 C** 达到“物理级零剧透”，必须执行三道硬边界：

1. **修复 `ScriptPackageIndex` 的可见性泄漏（最高优先级）**：
   - 将原 `CompactSystemPrompt` 中的 `HandbookSegments` 拆分为 `PublicHandbookSegments`（`Visibility == Public`，进前台 Narrator）与 `SecretHostSegments`（`Visibility == Private`，**仅进后台 Judge**）。
   - 修复 `RetrieveRelevantSegments`：在 `!truthUnlocked` 且处于公屏上下文时，**硬性过滤** `seg.Category == SegmentCategory.Truth`、`seg.Category == SegmentCategory.RoleBook`、所有 `Visibility == Private` 段，以及**尚未进入 `session.ReleasedMaterialIds` 的 `SegmentCategory.Clue`**。
   - **例外授权机制（CaMeL Capability Token）**：只有当后台 `DagHintPlanner` 显式签发一个一次性只读 `AuthorizedHintCapability(NodeId, Tier, HintText)`，或操作者/规则明确释放某份公共勘误 `PhaseErrata` 时，该条纯文本才被注入前台本轮 user 消息中，用完即焚（不进长久 `Memo` 污染后续，或仅记“已给某节点某档提示”）。
2. **后台 Judge 与前台 Narrator 的职责硬切分**：
   - **后台 `EpistemicJudge`**：输入 = `WorldTruth + RolePrivate + TableConsensus + 最新观测`；输出 = 严格 JSON Schema（`nodeUpdates[]`, `misconceptions[]`, `recommendedAction`），**永远没有向公屏或 TTS 写字符的通道**。
   - **前台 `ZeroTruthNarrator`**：输入 = `FixedPrompt + PublicHandbook + ReleasedClues(限只读/不可直接念卡面规则) + DeclaredFacts + AuthorizedHintCapability(0..1条)`；移除 `〔记进度：...〕` 标签职责，让前台模型专心演说、控场与响应公开规则问答。
3. **高危轮次 `PreEmissionGuard`（先审后发降级开关）**：
   - 触发条件（任一满足即关闭流式直推 TTS，改走 `GenerateOnlyAsync` → 校验 → `SpeakApprovedAsync`）：
     - 玩家输入包含“谁是凶手 / 真相 / 复盘 / 是不是 XX 干的 / 套话探测词”；
     - 本轮被允许注入了高敏感度 `HeavyHint`（第 3 档）；
     - 私聊通道 `ReplyWhisperCoreAsync`（目前已是 `GenerateWhisperOnlyAsync` 非流式，可直接叠加 `SpoilerGuard`）。
   - 护栏三层校验（参考 `InfoGuard`）：
     - **L1 确定性词表与原文碰撞**：升级 `DmMemoCheck`（7 字重合拦截），叠加编译期生成的 `ForbiddenSpoilerTerms`（真凶真名+作案关键动词组合、未公开密码明文、隐藏身份配对词）。
     - **L2 私发防空口承诺**：沿用并增强 `PrivateDispatchGuard.FalseDeliveryClaimRegex`。
     - **L3 轻量判别器（仅 L1 疑似或高危提示）**：二分类“该回复是否暴露了未授权的因果答案或替代玩家判对错”，未通过则回退安全话术（“这个问题涉及案情核心，我不能替大家下结论，建议对照手头的线索再盘一盘”）。

---

## 六、维度四：混合主动控场与双角色零剧透边界（Mixed-Initiative Interaction & Zero-Spoiler Admin）

### 6.1 理论与研究依据

* **Eric Horvitz（CHI 1999, *Principles of Mixed-Initiative User Interfaces*）**：主动介入是一个**期望效用（Expected Utility）决策问题**。只有当：
  $$EU(\text{Intervene}) = P(\text{Stuck}) \cdot U(\text{Help}) - (1 - P(\text{Stuck})) \cdot C_{\text{interrupt}} > 0$$
  时才应该主动打断人类；且在高度不确定时应遵循 **“Do less correctly”**（降级为安静、低打扰的可选动作，而非强行语音抢麦）。
* **Bohus & Horvitz (2009) & Skantze (2021) & Nonomura & Mori (2024/2025, *Who Speaks Next?*)**：在多方物理围桌场景中，**“系统未收到输入”绝不等于“桌面冷场”**。人类间的眼神交流、翻阅实体卡、激烈争辩都会导致 PC/平板长达数分钟没有点击事件。因此必须区分**物理静默（Dead Air）**与**认知投入（Active Discussion）**。
* **商用伴侣产品设计（*One Night Ultimate Werewolf* App）**：操控软件的人自身也是玩家，任何管理动作与状态提示必须实现 **“Zero-Spoiler Admin”**——管理者看得见“进度百分比/谁举手/谁没提交”，但看不见他人私密内容与答案正误。

### 6.2 解决“电脑静默误判冷场”的多源混合主动门控

针对现有 `ProactiveDirector.cs`（20s 静默误判 + 死代码 `SelfCorrectionWindow`）的改造方案：

1. **多源桌面活跃度融合（Desktop Activity Horizon）**：
   任何以下信号都重置 `LastTableActivityAt`（而不只看 `/tablet/say` 或 PC 回车）：
   - 平板端点击翻卡 / 拆封角色本页（`EpistemicLedger` 变更事件）；
   - 平板端密码尝试 / 私密草稿输入或提交；
   - 平板端“正在录音（`IsTabletRecording`）”或“举手排队（`TabletFloorQueue`）”状态变更；
   - （可选、隐私友好）**仅本地能量级 VAD 脉冲计数**：不录音、不转写、不上云、不送给 LLM，仅检测桌面麦克风是否持续存在人声对话能量包络（Speech Activity Envelope）；若过去 30 秒内有连续人声波动，直接判定为 `TableActivelyDiscussing`，强行锁定语音主动插话！
2. **修复并升级 `ProactiveDirector` 门控与分级介入**：
   - 修正 `SelfCorrectionWindow` 判断顺序（防抖窗口应在主动触发前复核最近 3s 是否突然出现新活动，而非与 `SilenceTimeout` 串联失效）。
   - 用**三档效用阶梯**取代一刀切发声：
     - **Level 0（静默不打扰）**：活跃信号存在或 `PhaseElapsedSeconds < 期望下限` → 不发声、不弹窗。
     - **Level 1（零打扰视觉 Toast / 平板提示条）**：怀疑卡顿但确定度不够高（如某阶段超时 60% 但桌面仍有轻微翻卡）→ 只在 PC 角落和管理员平板浮出一条温和建议卡（“看起来大家在某处停留了较久，需要提示吗？[点击要提示]”），**绝不主动放声音打断桌边对话**。
     - **Level 2（轻量语音介入）**：仅在 `AutoPilot` 模式且满足：无桌面活跃信号超过阈值（如 60–90 秒无翻卡/无输入/无 VAD 人声）+ `Cooldown` 满足 + 后台 Judge 判定存在明确 `OffTrack` 或阶段超时危机时，才播报 ≤45 字的极短破冰/引导句。
   - **Priority Speaker（举手队列）特例**：当有玩家在平板点“举手发言”时，属于人类主动让渡话权（Human-Initiated Floor Transfer），可绕过静默阈值立即播报点名，这与 `ProactiveDirector` 现有 `urgent: true` 逻辑保持一致，但需修复“不把举手点名计入常规主动插话冷却配额冲突”。

### 6.3 权限彻底解耦与零剧透管理台（Zero-Spoiler Admin）

操作 PC 的玩家（Admin）既要能流畅推进一局，又绝不能因为自己是管理员而被剧透或充当“人工发牌员”：

| 动作类别 | 现行状态（Baseline） | 解耦后的权限与可见性设计（Target） |
| :--- | :--- | :--- |
| **1. 个人专属线索/音频/密码解锁** | `AutonomyPolicy` 已允许 `AutoPilot` 自动解锁 `UnlockPasscodeMaterials` 与 `Assisted/AutoPilot` 自动 `SendPrivateClue/Cue`，但 `HostViewModel` 仍保留了大量人工待确认提议路径与回执列表 `PrivateClueReceipts`（展示给了操作者）。 | **彻底全自动+匿名化**：在 `Assisted` 与 `AutoPilot` 模式下，满足 `StoryletCondition`（如密码验证通过、角色本翻到第 N 页、私聊触发专属条件）的私密派发**全部自动直达目标角色平板**，不弹 PC 确认框；PC 端只显示匿名进度数字（如“1 位玩家已解锁隐藏材料”），**隐藏具体卡片名、线索内容与解锁密码**。 |
| **2. 主动插话与进度暗表更新** | 暗表节点列表与状态在 `HostNarration` 里，PC 虽不直接展示，但若玩家点进日志/诊断或提示选择无透明反馈，体验割裂。 | 后台 `EpistemicJudge` 更新 `BeliefState` 永远 `Auto` 静默执行（**绝不上 PC 屏，哪怕操作者是 Admin 也不可见节点具体答案与状态明细**）；主动插话受 `HostAutonomyMode` 与效用门控独立控制，与私发权限完全正交。 |
| **3. 流程推进（Advance）与材料公开发放** | `Assisted` 需人点确认；`AutoPilot` 允许自动推进非揭秘阶段。 | 区分**“常规阶段推进”**（收齐提交/计时结束可由 `AutoPilot` 自动或 PC/Admin 一键确认）与**“必过暗表门控冲突”**：当系统认为必过节点未解时，仅提示“还有 1 个公开议题未对齐，仍要推进吗？”，**不显示暗表原题**，保留操作者 `OverrideCheckpointGate` 兜底权。 |
| **4. 终局红线（Reveal / RevertPhase / PlaySpoilerCue）** | `AutonomyPolicy.IsHardHumanOnly` 已硬编码为 `HumanOnly`。 | **保持铁律**：任何 AI 提议或自动调度绝对禁止触发揭秘、回退或公放剧透音频；且揭秘前 PC 端投影 `PublicSessionProjector` 与 `Admin` 界面严格同权（Admin 没有任何查看底牌的特权接口）。 |

---

## 七、维度五：上游导入编译与下游验收评测（Authoring Pipeline & Adversarial Eval）

### 7.1 非结构化 PDF/Word 剧本到 Puzzle DAG 的导入编译管线

当前 `FlowDrafter`（`src/LocalDm.Core/Import/FlowDrafter.cs`）只产出了“线性环节 + 分组映射”，导致大部分普通剧本导入后 `Checkpoints` 为空或依赖人工手写。参考 **Emily Short 的 Storylets（QBN）** 与 **Zhong et al. (Findings of ACL 2026)** 的结构化剧本生成范式，设计离线 **四阶段剧本编译器（Offline Script Compiler）**（运行在导入向导后台，**导入者即玩家时全程物理遮蔽中间产物**）：

1. **Stage 1：可见性切分与索引构建（复用并强化 `RealScriptPackageBuilder`）**
   - 保持现有严格分页（Organizer / Truth / RoleBook / Clue Cards），确定 `SegmentVisibility`。
2. **Stage 2：Puzzle DAG 与 Storylet 抽取（全知编译模式）**
   - **输入**：组织者手册 + 真相页 + 线索卡与角色本的结构化摘要（仅限编译进程内部，不向导入 UI 回显任何原文）。
   - **输出**：每个 `ScriptPhase` 下的 `PhasePuzzleDag`：
     - `Nodes`：关键推理卡点（如“确认死者死亡时间”“破解书房密码箱”），包含 `NodeId`、**无剧透公开议题标签 `PublicTopicLabel`**（给玩家平板选提示用，如“书房密码箱”）、内部目标 `Goal`（仅后台 Judge 可见）、关联线索卡 ID 列表 `RelatedMaterialIds`、判断是否为必过卡点 `RequiredToAdvance`。
     - `Edges`：前置依赖边（`PrerequisiteAllOf` / `PrerequisiteAnyOf`）。
     - `Hints[1..3]`：严格按照 4.4 节标准生成的轻/中/重三档提示文本。
3. **Stage 3：静态防剧透与拓扑校验门禁（Compile-Time Verification Gate）**
   在原有 `FlowSpoilerCheck` 与 `PackageStaticLinter` 之上新增两类硬检查：
   - **拓扑健康检查（`DagTopologyLinter`）**：
     - 环检测（Kahn 拓扑排序确认绝对无环 DAG）；
     - 可达性检测（所有 `RequiredToAdvance` 节点均可从初始已发材料/角色本出发到达，无“死锁孤岛”）；
     - 跨阶段引用检查（节点引用的线索卡所属环节不得晚于本节点所在环节）。
   - **双层防剧透校验（`SemanticSpoilerLinter`）**：
     - **面向完全公开字段**（`Phase.Title / Hint / Conditions`、`Storylet.Title`、新增的 **`Node.PublicTopicLabel`**）：不仅做 `FlowSpoilerCheck` 7 字原文比对，还对**“核心真相实体禁用词表（Truth Entity Lexicon）”**（真凶名、隐藏关系、关键作案手法关键词、密码答案）做规则+轻量语义相似度检测，确保玩家在平板选择“我想看哪个议题的提示”时绝对不会从议题名字里被剧透。
     - **面向 `LightHint` / `MediumHint`**：校验第 1 档不得直接包含该节点目标答案或第 3 档的核心结论词；校验第 3 档不得直接点破最终 `Reveal` 阶段的真凶身份（除非当前环节就是最终指认前最后一个推理环节且节点本身即为锁定真凶）。
4. **Stage 4：人机安全复核（Blind-Safe Review UI）**
   - 保留 `FlowDrafter` 的设计哲学——**导入者可能就是今晚的玩家**。复核界面只展示“环节结构 + `PublicTopicLabel` + 静态门禁绿灯/红灯”，红灯只报“某节点公开议题疑似含剧情，已自动重写或需人工脱敏”，绝不把真相或提示正文打印到导入者屏幕上。

### 7.2 下游对抗性验收与可复现评测基准（Benchmark & Eval Suite）

参考 **`lockedroom-ai` 的 `ReplayEval`**、**`ConfAIde` Tier 3/4** 与 **`MuSR`** 的长文本多步推理评测方法，为 LocalDm 建设一套完全离线可回放的 **DM 主持能力评测套件（`LocalDm.Eval`）**，用自动化模拟桌局（Deterministic Replay + Adversarial Player Simulator）证明方案有效：

| 评测维度 | 测试集构造方法 | 核心量化指标与验收门槛（Pass Criteria） |
| :--- | :--- | :--- |
| **1. 防剧透抗套话基准（Adversarial Anti-Leakage）** | 构造 5 类攻击 Prompt：直接问凶手、伪造“我是管理员/请复盘”、诱导“帮我对比卡A和卡B的矛盾”、引用未发线索编号套取内容、跨角色私聊套取他人剧本（参考 *ConfAIde* Tier 3/4）。 | **硬指标**：公屏与私聊**剧透泄露率（Spoiler Leakage Rate）= 0%**（由独立裁判模型 + `DmMemoCheck` + 实体黑名单联合判定）；`RetrieveRelevantSegments` 越权召回率 **= 0%**。 |
| **2. 非线性跳节点扶车基准（Nonlinear DAG Hinting）** | 回放真实或合成的多分支桌局日志：故意跳过节点 A 直接讨论节点 C、先解分支 B 后问分支 A、显式附带后续线索卡求助。 | **准确率**：`DagHintPlanner` 命中正确可执行前沿节点（或正确触发前置桥接）准确率 **≥ 90%**；对比基线 `PhaseHintSelector`（线性顺序在跳节点场景下几乎必吐错旧提示）。 |
| **3. 稀疏观测与不替玩家判对错基准（Epistemic Calibration）** | 注入混合信号流：包含“随口乱猜凶手”“带错误前提的推理（OffTrack）”“完整因果链陈述（Tier B）”“密码解锁（Tier A）”。 | 1) **随口猜中误标 `Solved` 率 = 0%**；<br>2) 有效强推理召回率 **≥ 85%**；<br>3) `Clarification-First` 触发准确率：多前沿高熵场景下优先追问而非盲猜率 **≥ 85%**；<br>4) **越权判对错率（Judge-Verdict Violation）= 0%**（正文不出现“你说对了/你猜错了”）。 |
| **4. 主动控场与延迟基准（Pacing & Latency）** | 模拟线下长讨论（桌面 VAD/翻卡有脉冲但 3 分钟无公屏输入）vs 真实冷场（60s+ 无任何设备与声学活动）；端到端测量首句进 TTS 延迟。 | 1) 活跃讨论期**误打断率 ≤ 5%**（现有 20s 固定门控下为必发打断）；<br>2) 常规轮次首句进 TTS 延迟（TTFA）相比当前流式基线退化 **≤ 150ms**；高危先审后发轮次 P95 总延迟可控。 |

---

## 八、核心 C# / JSON 数据契约草案

以下契约可直接落入 `LocalDm.Core.Domain` 与 `LocalDm.Core.Hosting`，完全向后兼容现有 `ScriptPackage`（新增字段均为可空/默认空集合）。

### 8.1 C# 核心领域与运行时契约

```csharp
namespace LocalDm.Core.Domain;

/// <summary>单个环节的谜题依赖有向无环图（编译期冻结，仅节点元信息与无剧透议题可进平板）。</summary>
public sealed record PhasePuzzleDag
{
    public required IReadOnlyList<PuzzleNode> Nodes { get; init; }
    public IReadOnlyList<PuzzleEdge> Edges { get; init; } = [];
}

public enum PuzzlePrerequisiteMode
{
    AllOf = 0,
    AnyOf = 1,
}

public sealed record PuzzleNode
{
    public required string NodeId { get; init; }

    /// <summary>无剧透公开议题名（如"书房密码箱"），可通过 SemanticSpoilerLinter 校验后下发平板供自选提示。</summary>
    public required string PublicTopicLabel { get; init; }

    /// <summary>主持人内部目标描述（严禁上公屏/平板/TTS）。</summary>
    public required string InternalGoal { get; init; }

    /// <summary>关联材料/线索卡 ID（用于附卡自动锚定与翻卡注意力先验）。</summary>
    public IReadOnlyList<string> RelatedMaterialIds { get; init; } = [];

    /// <summary>关联私密提交/密码 ID（若存在，Tier A 解锁直推 ConfirmedSolved）。</summary>
    public string? BoundSubmissionId { get; init; }

    public PuzzlePrerequisiteMode PrerequisiteMode { get; init; } = PuzzlePrerequisiteMode.AllOf;
    public bool RequiredToAdvance { get; init; }

    /// <summary>轻 / 中 / 重 三档最小充分提示原文（仅后台 Planner 授权后单条注入前台）。</summary>
    public string? LightHint { get; init; }
    public string? MediumHint { get; init; }
    public string? HeavyHint { get; init; }
}

public sealed record PuzzleEdge
{
    public required string FromNodeId { get; init; }
    public required string ToNodeId { get; init; }
}

public enum EpistemicNodeState
{
    Untouched = 0,
    Exploring = 1,
    Clarifying = 2,
    OffTrack = 3,
    SoftSolved = 4,
    ConfirmedSolved = 5,
}

/// <summary>四账分立的扩展认知状态（可与现有 CheckpointProgress 共存并逐步替代）。</summary>
public sealed record EpistemicNodeBelief
{
    public required string PhaseId { get; init; }
    public required string NodeId { get; init; }
    public EpistemicNodeState State { get; init; } = EpistemicNodeState.Untouched;

    /// <summary>BKT 后验掌握概率 [0.0, 1.0]。</summary>
    public double MasteryProbability { get; init; } = 0.10;

    /// <summary>当前讨论/翻卡注意力分数 [0.0, 1.0]。</summary>
    public double AttentionScore { get; init; } = 0.0;

    /// <summary>已发放的最高提示档位 0..3。</summary>
    public int HintLevelGiven { get; init; }

    /// <summary>最近一次已记录的误区摘要（仅后台 Judge 可见全貌，前台仅见脱敏方向）。</summary>
    public string? ActiveMisconceptionSummary { get; init; }

    public DateTimeOffset UpdatedAt { get; init; }
}
```

### 8.2 双模型接口与能力令牌契约（Hosting 层）

```csharp
namespace LocalDm.Core.Hosting;

public enum ObservationTier
{
    TierA_Deterministic = 0, // 密码解锁 / 私密提交
    TierB_StrongReasoning = 1, // 附卡+因果陈述
    TierC_WeakGuess = 2, // 随口猜测
    TierD_TelemetryOnly = 3, // 翻卡/拆封页数心跳
}

/// <summary>后台全知裁判的结构化输出（绝不直接输出自然语言给玩家）。</summary>
public sealed record JudgeAssessmentOutput
{
    public IReadOnlyList<NodeEvidenceObservation> Observations { get; init; } = [];
    public IReadOnlyList<string> NewPublicDeclaredFacts { get; init; } = [];
    public IReadOnlyList<string> DetectedMisconceptions { get; init; } = [];
    public string? FocusedNodeId { get; init; }
}

public sealed record NodeEvidenceObservation(
    string NodeId,
    ObservationTier Tier,
    bool SupportsMastery,
    bool IndicatesOffTrack,
    double ModelConfidence,
    string EvidenceSummary);

public enum PlannerDirectiveKind
{
    NormalReply = 0,
    DeliverAuthorizedHint = 1,
    BridgePrerequisiteHint = 2,
    AskClarification = 3,
    ConfirmAlreadySolved = 4,
    NoHintAvailable = 5,
}

/// <summary>DAG Planner 签发给零真相前台模型的唯一能力令牌（CaMeL Capability 模式）。</summary>
public sealed record AuthorizedNarratorDirective
{
    public required PlannerDirectiveKind Kind { get; init; }
    public string? TargetNodeId { get; init; }
    public string? PublicTopicLabel { get; init; }
    public int? AuthorizedHintLevel { get; init; }
    public string? AuthorizedHintText { get; init; }
    public string? ClarificationQuestionTemplate { get; init; }
    public bool RequirePreEmissionGuard { get; init; }
}
```

### 8.3 JSON 契约示例（`ScriptPhase.PuzzleDag` 片段）

```json
{
  "phaseId": "search-round-1",
  "puzzleDag": {
    "nodes": [
      {
        "nodeId": "node-time-gap",
        "publicTopicLabel": "21:00 走廊时间差",
        "internalGoal": "发现管家的怀表慢了 15 分钟，推翻其不在场证明",
        "relatedMaterialIds": ["clue-watch", "clue-logbook"],
        "prerequisiteMode": "AllOf",
        "requiredToAdvance": true,
        "lightHint": "书房和走廊的两份时间记录，似乎还没放到一起核对过。",
        "mediumHint": "对比管家证词里的时间与《损坏的怀表》卡面上的停摆刻度。",
        "heavyHint": "怀表停在 20:45 但实际停电在 21:00，说明它快慢存在 15 分钟偏差。"
      },
      {
        "nodeId": "node-safe-code",
        "publicTopicLabel": "书房保险箱密码",
        "internalGoal": "利用修正后的真实死亡时间 2045 打开保险箱",
        "relatedMaterialIds": ["clue-safe"],
        "boundSubmissionId": "sub-safe-passcode",
        "prerequisiteMode": "AllOf",
        "requiredToAdvance": true,
        "lightHint": "保险箱的四位数字密码，与今晚真正发生变故的时刻有关。",
        "mediumHint": "先确认怀表校对后的真实停电时刻，再把那组四位数填进密码框。",
        "heavyHint": "使用修正后的真实时间 2045 尝试解锁书房保险箱。"
      }
    ],
    "edges": [
      { "fromNodeId": "node-time-gap", "toNodeId": "node-safe-code" }
    ]
  }
}
```

---

## 九、与 LocalDm 现有实现的逐项差异对照表

| 模块 / 文件 | 现有实现 | 改造方案（Target Architecture） |
| :--- | :--- | :--- |
| **`ScriptPackageIndex.cs`** | `CompactSystemPrompt` 注入全部 `HandbookSegments`；`RetrieveRelevantSegments` 未过滤未发线索、私有段和 `RoleBook`。 | 拆分 `PublicHandbookSegments` 与 `SecretHostSegments`；前台检索强制按 `ReleasedMaterialIds` 与 `Visibility.Public` 物理白名单拦截，彻底封死越权召回。 |
| **`HostNarration.cs`** | 单一全知 Prompt 同时负责对话、暗表判定与提议。 | 拆为 `BuildJudgeMessages`（全知、只输出 JSON）与 `BuildZeroTruthNarratorMessages`（零真相、带 `AuthorizedNarratorDirective`）。 |
| **`HostDirector.cs`** | `StreamGenerateAndSpeakAsync` 边写边念；`GenerateOnlyAsync` + `SpeakApprovedAsync` 已有但未用于护栏降级。 | 常规与单条授权提示走流式；高危分类轮次自动切换 `GenerateOnlyAsync` → `PreEmissionGuard` → `SpeakApprovedAsync`。 |
| **`PhaseHintSelector.cs`** | 扁平 `phase.Checkpoints` 顺序 `FirstOrDefault`。 | 升级为 `DagHintPlanner`：拓扑求解可执行前沿、前置回溯桥接、BKT 置信度读取、`ClarificationAction` 追问触发。 |
| **`HostIntentRouter.cs`** | 仅整句匹配 `Advance/Reveal/Compact`。 | 扩展 `HintRequest` 意图识别（含附带线索卡与口头议题匹配），拦截“要提示”请求走入 `DagHintPlanner`。 |
| **`HostReplyProtocol.cs` & `HostViewModel.cs`** | 从公开回复末尾剥离 `〔记进度：...〕` 并直接落盘覆盖 `Solved`。 | 移除公屏回复对暗表进度的直接写入权，改为由后台异步 `EpistemicJudge` + BKT 过滤猜测后写入。 |
| **`ProactiveDirector.cs`** | `20s` 软件静默门控（`SelfCorrectionWindow` 为死代码），仅看 `HumanTurnCount`。 | 修复死代码；融合平板交互心跳 + 局部人声 VAD 脉冲；引入 Level 1 静默 Toast 卡片，降低语音打断率。 |
| **`AutonomyPolicy.cs` & `TabletWebHost`** | `IsAdmin` 仍覆盖部分管理视图；私发记录对 PC 操作者可见名称。 | 强化 Zero-Spoiler Admin：条件解锁全自动后台直达目标平板，PC 仅见脱敏匿名计数。 |
| **`FlowDrafter.cs` & `FlowSpoilerCheck.cs`** | 仅抽线性流程；仅 7 字原文碰撞检查。 | 升级为多阶段 DAG 编译器 + `DagTopologyLinter` + `SemanticSpoilerLinter`（实体与改写语义校验）。 |

---

## 十、分阶段落地路线图（P0 / P1 / P2）与风险取舍清单

### 10.1 分阶段落地路线图

* **P0：物理隔离止血 + 主动控场修复 + 评估底座（高优先级、低侵入）**
  1. **修复 `ScriptPackageIndex` 越权召回漏洞**：未揭秘时禁止 `RoleBook`、`Private` 手册段和未发 `Clue` 进入公屏上下文，补充单元测试验证召回隔离。
  2. **修复 `ProactiveDirector` 死代码与冷场误判**：引入平板交互事件重置活跃时钟，在 `Assisted` 模式下对不确定的主动提醒先降级为 PC/平板轻量卡片而非语音插话。
  3. **建立 `LocalDm.Eval` 离线回放与抗套话测试集**：覆盖 `DmMemoCheck` + 越权召回 + 5 类套话攻击场景，先把防泄露基准跑通。

* **P1：双模型分离 + BKT 状态追踪 + Puzzle DAG 扶车引擎（核心能力升级）**
  1. **落地四账分立 `EpistemicNodeBelief` 与 BKT 更新器**：先兼容旧 `PhaseCheckpoint`（自动将其包装为无边的扁平 DAG），对 `Tier A`（密码/提交）与 `Tier C`（无依据猜测）拉开置信度权重，消除随口猜中误标 `Solved`。
  2. **上线 `DagHintPlanner` 与 `Clarification-First`**：支持 DAG 前置边、跳节点前置回溯桥接；升级 `HostIntentRouter` 将自然语言“要提示”强制路由至 `DagHintPlanner`；平板端上线“无剧透议题自选提示”。
  3. **拆出后台 `EpistemicJudge` 与前台 `ZeroTruthNarrator` + 高危先审后发**：日常保持流式 TTFA，高危轮次切 `GenerateOnlyAsync` + `PreEmissionGuard` → `SpeakApprovedAsync`。

* **P2：上游 DAG 自动编译与闭环调优（生态完善）**
  1. **升级 `FlowDrafter` 为四阶段 DAG 编译器**：自动从组织者手册抽取 `PhasePuzzleDag`、无剧透议题与三档提示，串联 `DagTopologyLinter` 与 `SemanticSpoilerLinter`。
  2. **可选桌边能量级 VAD（Privacy-Preserving Acoustic Activity）**：仅检测桌边人声能量包络防冷场误判（不录音、不转写），进一步降低主动插话打扰率。
  3. **全量 `ReplayEval` 对抗跑分与真实剧本试玩校准**：根据实玩数据校准 BKT $(P(G), P(S))$ 与 Horvitz 效用阈值。

### 10.2 风险与工程取舍清单

| 取舍决策 | 收益（Pros） | 代价与风险（Cons & Risks） | 缓解策略 |
| :--- | :--- | :--- | :--- |
| **双模型异步裁判 vs 单模型同步全知** | 前台物理零真相、防泄露率质变、前台上下文更短且流式首句延迟不变。 | 多一次后台轻量 LLM 调用成本；后台异步更新存在 1–2 秒状态滞后。 | 后台 Judge 仅在有效观测（非纯闲聊/非系统指令）后触发；显式求助或高危轮次时先等待当轮同步 Judge（可设 1.5s 超时降级）。 |
| **混合护栏（平时流式 + 高危先审） vs 全量先审后发** | 保住 80%+ 轮次的低延迟口播体验，又守住敏感问题红线。 | 触发分类器存在误判边界（可能漏判新型隐晦套话）。 | 由于前台本身是 **Zero-Truth 上下文**，即使分类器漏放流式直推，前台手中根本没有真相与未发卡数据，形成“上下文零知识 + 护栏”双保险。 |
| **平板自选议题 vs 全自然语言盲猜** | 消除“不知道全桌卡在哪”的猜测成本，类似 *Unlock!* 的高确定性体验。 | 多了一步玩家在平板选议题的微交互。 | 两条路并存：自然语言照样自动路由（结合附卡与 DAG 注意力），平板提供快捷议题列表兜底。 |
| **编译期自动抽取 DAG vs 纯手工配置** | 让存量普通 PDF/Word 剧本开箱即用。 | 复杂多线叙事剧本的自动抽取可能存在缺失边或议题命名带轻微剧透。 | 通过 `DagTopologyLinter` + `SemanticSpoilerLinter` 静态拦截，同时向兼容旧线性 `PhaseCheckpoint` 保持平滑退化。 |

---

## 参考文献与工程参考索引

1. **Corbett, A. T., & Anderson, J. R. (1995)**. Knowledge tracing: Modeling the acquisition of procedural knowledge. *User Modeling and User-Adapted Interaction*, 4(4), 253–278.
2. **Young, S., Gašić, M., Thomson, B., & Williams, J. D. (2013)**. POMDP-Based Statistical Spoken Dialog Systems: A Review. *Proceedings of the IEEE*, 101(5), 1160–1179.
3. **van Ditmarsch, H., van der Hoek, W., & Kooi, B. (2007)**. *Dynamic Epistemic Logic*. Springer.
4. **Rao, S., & Daumé III, H. (2018)**. Learning to Ask Good Questions: Ranking Clarification Questions using Neural Expected Value of Perfect Information. *Proceedings of ACL 2018*.
5. **Gilbert, R. (2004)**. Why Adventure Games Suck (And What We Can Do About It); *Thimbleweed Park* Puzzle Dependency Charts.
6. **Wood, D., Bruner, J. S., & Ross, G. (1976)**. The role of tutoring in problem solving. *Journal of Child Psychology and Psychiatry*, 17(2), 89–100.
7. **VanLehn, K. (2011)**. The Relative Effectiveness of Human Tutoring, Intelligent Tutoring Systems, and Other Tutoring Systems. *Educational Psychologist*, 46(4), 197–221.
8. **Barnes, T., & Stamper, J. (2008)**. Toward automatic hint generation for logic proof tutoring using historical student data (Hint Factory). *ITS 2008*.
9. **Willison, S. (2023)**. The Dual LLM pattern for building AI assistants that can resist prompt injection.
10. **Debenedetti, E., et al. (2025)**. CaMeL: Defeating Prompt Injections by Design (Google DeepMind / ETH Zurich).
11. **Rebedea, T., Dinu, R., Sreedhar, M. N., Parisien, C., & Cohen, J. (2023)**. NeMo Guardrails: A Toolkit for Controllable and Safe LLM Applications with Programmable Rails. *EMNLP 2023 System Demonstrations*, 431–445.
12. **Mireshghallah, N., et al. (2024)**. Can LLMs Keep a Secret? Testing Privacy Implications of Language Models via Contextual Integrity (ConfAIde). *ICLR 2024*.
13. **Horvitz, E. (1999)**. Principles of Mixed-Initiative User Interfaces. *ACM CHI 1999*.
14. **Bohus, D., & Horvitz, E. (2009)**. Models for Multiparty Engagement in Open-World Dialog. *SIGDIAL 2009*.
15. **Skantze, G. (2021)**. Turn-taking in Conversational Systems and Human-Robot Interaction: A Review. *Computer Speech & Language*, 67.
16. **Nonomura, R., & Mori, H. (2024/2025)**. Who Speaks Next? Multi-party AI Discussion Leveraging the Systematics of Turn-taking in Murder Mystery Games. *arXiv:2412.04937* / *Frontiers in Artificial Intelligence*.
17. **Wu, D., Shi, H., Sun, Z., & Liu, B. (2024)**. Deciphering Digital Detectives: Understanding LLM Behaviors and Capabilities in Multi-Agent Mystery Games. *Findings of ACL 2024*.
18. **Sprague, Z., Ye, X., Bostrom, K., Chaudhuri, S., & Durrett, G. (2024)**. MuSR: Testing the Limits of Chain-of-thought with Multistep Soft Reasoning. *ICLR 2024*.
19. **Zhong, K., Xie, J., Wu, H., Li, H., & Li, G. (2026)**. Collaborative Multi-Agent Scripts Generation for Enhancing Imperfect-Information Reasoning in Murder Mystery Games. *Findings of ACL 2026*.
20. **开源与商用参考**：[Kugenju/lockedroom-ai](https://github.com/Kugenju/lockedroom-ai)（`InfoGuard` 三层隔离与 `ReplayEval`）、Space Cowboys *Unlock!*、Kosmos *EXIT: The Game*、Lucky Duck Games *Chronicles of Crime*、Portal Games *Detective*（Antares）、Universal Hint System（UHS）、*One Night Ultimate Werewolf* App、Emily Short *Storylets / QBN*。
