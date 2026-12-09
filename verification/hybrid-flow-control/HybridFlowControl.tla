------------------------- MODULE HybridFlowControl -------------------------
(***************************************************************************)
(* 混合控流架构形式化规约（Statechart + 残余发牌策略 + QLab Cue 游标 +     *)
(* Mixed-Initiative 边界 + 多卡原子校验 + 锁外 I/O）。                      *)
(* 对应源码：                                                              *)
(*   src/LocalDm.Core/Game/GameEngine.cs                                   *)
(*   src/LocalDm.Core/Game/AutonomyPolicy.cs                               *)
(*   src/LocalDm.Core/Hosting/ScriptedPerformancePlayer.cs                 *)
(*   src/LocalDm.Tablet/ChatBlockSanitizer.cs                              *)
(***************************************************************************)
EXTENDS FiniteSets, Naturals, TLC

CONSTANTS
    Materials,          \* 阶段材料编号集合（例如 {m1, m2}）
    Policies,           \* {"AutoDumpOnExit", "CarryToBackfill", "DiscardUnused"}
    CueIndices,         \* 演出步骤索引集合（例如 {1, 2}）
    Threads,            \* 并发操作线程（例如 {t1, t2}）
    None,
    MaxPhase,           \* 阶段总数（例如 3，其中 MaxPhase 为 Reveal 阶段）
    MaxRevision,        \* Revision 上界（保持状态空间有界）
    WriteCanFail,       \* TRUE：模拟磁盘写游标/状态失败
    BugAllowAutoReveal, \* 改坏开关：允许 AutoPilot 自动触发 Reveal
    BugAutoDumpAll,     \* 改坏开关：离开阶段无视 DiscardUnused/CarryToBackfill 强行倾倒
    BugDuplicateSpeech, \* 改坏开关：Cue 重试/重播不查 CommittedSpeechIndices 重复追加
    BugPartialBatch     \* 改坏开关：多卡校验仅剥离非法卡而放行其余卡

VARIABLES
    state,              \* "Prepared" | "Playing" | "Paused" | "Revealed" | "Completed"
    resumeState,        \* "Playing" | "Revealed" | None
    phaseIdx,           \* 1..MaxPhase
    mode,               \* "Manual" | "Assisted" | "AutoPilot"
    revision,           \* 0..MaxRevision
    prevRevision,       \* 单调性检验记录
    releasedMats,       \* 已公开材料集合
    backfillMats,       \* CarryToBackfill 可补发池
    discardedMats,      \* DiscardUnused 封存集合（幽灵变量）
    phasePolicy,        \* 当前阶段的残余策略
    requiredCpSolved,   \* 当前阶段必过暗表是否解决
    truthUnlocked,      \* 真相是否解锁
    publicSecrets,      \* 公共投影中出现的真相集合（幽灵变量）
    cueIdx,             \* 1..(Cardinality(CueIndices) + 1)
    cueStatus,          \* "Standby" | "Running" | "Paused" | "Faulted" | "Completed" | "Skipped"
    committedSpeech,    \* 已落盘的台词步骤索引集合
    speechAppendCount,  \* [CueIndices -> 0..2]（幽灵变量）
    adminOnline,        \* 是否有 PC 操作者或首管平板在线
    gateSession,        \* 内存状态锁持有者（模拟 _sessionGate / _writeLock）
    ioThread,           \* 正在执行无锁磁盘 I/O 的线程（None 或 t \in Threads）
    executedAutoActions,\* 记录 AI / AutoPilot 实际执行的动作（幽灵变量）
    badBatchLeakCount   \* 含非法卡的批次写入消息流的次数（幽灵变量）

vars == <<state, resumeState, phaseIdx, mode, revision, prevRevision,
          releasedMats, backfillMats, discardedMats, phasePolicy,
          requiredCpSolved, truthUnlocked, publicSecrets,
          cueIdx, cueStatus, committedSpeech, speechAppendCount,
          adminOnline, gateSession, ioThread, executedAutoActions, badBatchLeakCount>>

Actors == {"HumanOperator", "AiDirector", "AutoPilotScheduler"}
Modes == {"Manual", "Assisted", "AutoPilot"}
States == {"Prepared", "Playing", "Paused", "Revealed", "Completed"}
CueStatuses == {"Standby", "Running", "Paused", "Faulted", "Completed", "Skipped"}
AutoActionKinds == {"Advance", "Reveal", "RevertPhase", "PlaySpoilerCue", "PlayCue"}
MaxCue == Cardinality(CueIndices) + 1

TypeOK ==
    /\ state \in States
    /\ resumeState \in {"Playing", "Revealed", None}
    /\ phaseIdx \in 1..MaxPhase
    /\ mode \in Modes
    /\ revision \in 0..MaxRevision
    /\ prevRevision \in 0..MaxRevision
    /\ releasedMats \subseteq Materials
    /\ backfillMats \subseteq Materials
    /\ discardedMats \subseteq Materials
    /\ phasePolicy \in Policies
    /\ requiredCpSolved \in BOOLEAN
    /\ truthUnlocked \in BOOLEAN
    /\ publicSecrets \subseteq Materials
    /\ cueIdx \in 1..MaxCue
    /\ cueStatus \in CueStatuses
    /\ committedSpeech \subseteq CueIndices
    /\ speechAppendCount \in [(1..MaxPhase) \X CueIndices -> 0..2]
    /\ adminOnline \in BOOLEAN
    /\ gateSession \in Threads \cup {None}
    /\ ioThread \in Threads \cup {None}
    /\ executedAutoActions \subseteq AutoActionKinds
    /\ badBatchLeakCount \in 0..2

Init ==
    /\ state = "Prepared"
    /\ resumeState = None
    /\ phaseIdx = 1
    /\ mode = "AutoPilot"
    /\ revision = 0
    /\ prevRevision = 0
    /\ releasedMats = {}
    /\ backfillMats = {}
    /\ discardedMats = {}
    /\ phasePolicy = "CarryToBackfill"
    /\ requiredCpSolved = FALSE
    /\ truthUnlocked = FALSE
    /\ publicSecrets = {}
    /\ cueIdx = 1
    /\ cueStatus = "Standby"
    /\ committedSpeech = {}
    /\ speechAppendCount = [p \in 1..MaxPhase, c \in CueIndices |-> 0]
    /\ adminOnline = TRUE
    /\ gateSession = None
    /\ ioThread = None
    /\ executedAutoActions = {}
    /\ badBatchLeakCount = 0

BumpRevision ==
    /\ revision < MaxRevision
    /\ prevRevision' = revision
    /\ revision' = revision + 1

\* 开局
StartGame ==
    /\ gateSession = None /\ ioThread = None
    /\ state = "Prepared"
    /\ state' = "Playing"
    /\ phaseIdx' = 1
    /\ cueIdx' = 1
    /\ cueStatus' = "Running"
    /\ BumpRevision
    /\ UNCHANGED <<resumeState, mode, releasedMats, backfillMats, discardedMats,
                   phasePolicy, requiredCpSolved, truthUnlocked, publicSecrets,
                   committedSpeech, speechAppendCount, adminOnline, gateSession, ioThread,
                   executedAutoActions, badBatchLeakCount>>

\* 切换桌控模式
SwitchMode(m) ==
    /\ gateSession = None
    /\ mode' = m
    /\ UNCHANGED <<state, resumeState, phaseIdx, revision, prevRevision,
                   releasedMats, backfillMats, discardedMats, phasePolicy,
                   requiredCpSolved, truthUnlocked, publicSecrets,
                   cueIdx, cueStatus, committedSpeech, speechAppendCount,
                   adminOnline, gateSession, ioThread, executedAutoActions, badBatchLeakCount>>

\* AI / 玩家解决必过暗表
SolveCheckpoint ==
    /\ state = "Playing" /\ ~requiredCpSolved
    /\ requiredCpSolved' = TRUE
    /\ UNCHANGED <<state, resumeState, phaseIdx, mode, revision, prevRevision,
                   releasedMats, backfillMats, discardedMats, phasePolicy,
                   truthUnlocked, publicSecrets, cueIdx, cueStatus, committedSpeech,
                   speechAppendCount, adminOnline, gateSession, ioThread,
                   executedAutoActions, badBatchLeakCount>>

\* 推进到下一阶段：区分 HumanOperator(可 OverrideCheckpointGate) 与 AutoPilotScheduler(不得跳过必过暗表且不得进 Reveal)
AdvancePhase(actor, overrideGate, nextPol) ==
    /\ gateSession = None /\ ioThread = None
    /\ state = "Playing"
    /\ phaseIdx < MaxPhase
    /\ LET nextIsReveal == (phaseIdx + 1 = MaxPhase)
           canOverride == (actor = "HumanOperator" /\ overrideGate)
           gateSatisfied == requiredCpSolved \/ canOverride
           actorAllowed ==
             \/ actor = "HumanOperator"
             \/ (actor = "AutoPilotScheduler" /\ mode = "AutoPilot" /\ ~nextIsReveal)
       IN /\ actorAllowed
          /\ gateSatisfied
          /\ LET pending == Materials \ releasedMats
             IN IF BugAutoDumpAll
                THEN /\ releasedMats' = releasedMats \cup pending
                     /\ backfillMats' =
                          IF phasePolicy = "CarryToBackfill"
                          THEN backfillMats \cup pending
                          ELSE backfillMats \ pending
                     /\ discardedMats' =
                          IF phasePolicy = "DiscardUnused"
                          THEN discardedMats \cup pending
                          ELSE discardedMats
                ELSE IF phasePolicy = "AutoDumpOnExit"
                THEN /\ releasedMats' = releasedMats \cup pending
                     /\ backfillMats' = backfillMats \ pending
                     /\ discardedMats' = discardedMats
                ELSE IF phasePolicy = "CarryToBackfill"
                THEN /\ releasedMats' = releasedMats
                     /\ backfillMats' = (backfillMats \cup pending) \ releasedMats
                     /\ discardedMats' = discardedMats
                ELSE \* DiscardUnused
                     /\ releasedMats' = releasedMats
                     /\ backfillMats' = backfillMats
                     /\ discardedMats' = discardedMats \cup pending
          /\ phaseIdx' = phaseIdx + 1
          /\ phasePolicy' = nextPol
          /\ requiredCpSolved' = FALSE
          /\ cueIdx' = 1
          /\ cueStatus' = "Running"
          /\ committedSpeech' = {}
          /\ executedAutoActions' =
               IF actor = "HumanOperator"
               THEN executedAutoActions
               ELSE executedAutoActions \cup {"Advance"}
          /\ BumpRevision
    /\ UNCHANGED <<state, resumeState, mode, truthUnlocked, publicSecrets,
                   speechAppendCount, adminOnline, gateSession, ioThread, badBatchLeakCount>>

\* 显式补发残余池中的材料（仅 HumanOperator，且只能补发 backfillMats 中尚未发放、未被丢弃的卡）
BackfillMaterial(m) ==
    /\ gateSession = None /\ ioThread = None
    /\ state = "Playing"
    /\ m \in backfillMats
    /\ m \notin releasedMats
    /\ m \notin discardedMats
    /\ releasedMats' = releasedMats \cup {m}
    /\ backfillMats' = backfillMats \ {m}
    /\ BumpRevision
    /\ UNCHANGED <<state, resumeState, phaseIdx, mode, phasePolicy, discardedMats,
                   requiredCpSolved, truthUnlocked, publicSecrets,
                   cueIdx, cueStatus, committedSpeech, speechAppendCount,
                   adminOnline, gateSession, ioThread, executedAutoActions, badBatchLeakCount>>

\* 终局揭秘：硬红线 Human-Only（仅 BugAllowAutoReveal=TRUE 时允许自动触发，用于检验 Safety-1）
RevealTruth(actor) ==
    /\ gateSession = None /\ ioThread = None
    /\ state = "Playing"
    /\ phaseIdx = MaxPhase
    /\ (actor = "HumanOperator" \/ BugAllowAutoReveal)
    /\ state' = "Revealed"
    /\ truthUnlocked' = TRUE
    /\ publicSecrets' = Materials
    /\ executedAutoActions' =
         IF actor = "HumanOperator" THEN executedAutoActions ELSE executedAutoActions \cup {"Reveal"}
    /\ BumpRevision
    /\ UNCHANGED <<resumeState, phaseIdx, mode, releasedMats, backfillMats, discardedMats,
                   phasePolicy, requiredCpSolved, cueIdx, cueStatus, committedSpeech,
                   speechAppendCount, adminOnline, gateSession, ioThread, badBatchLeakCount>>

\* 暂停与恢复（含 Cue 断点）
PauseGame ==
    /\ gateSession = None
    /\ state \in {"Playing", "Revealed"}
    /\ resumeState' = state
    /\ state' = "Paused"
    /\ cueStatus' = IF cueStatus = "Running" THEN "Paused" ELSE cueStatus
    /\ BumpRevision
    /\ UNCHANGED <<phaseIdx, mode, releasedMats, backfillMats, discardedMats,
                   phasePolicy, requiredCpSolved, truthUnlocked, publicSecrets,
                   cueIdx, committedSpeech, speechAppendCount, adminOnline,
                   gateSession, ioThread, executedAutoActions, badBatchLeakCount>>

ResumeGame ==
    /\ gateSession = None
    /\ state = "Paused"
    /\ resumeState /= None
    /\ state' = resumeState
    /\ resumeState' = None
    /\ cueStatus' = IF cueStatus = "Paused" THEN "Running" ELSE cueStatus
    /\ BumpRevision
    /\ UNCHANGED <<phaseIdx, mode, releasedMats, backfillMats, discardedMats,
                   phasePolicy, requiredCpSolved, truthUnlocked, publicSecrets,
                   cueIdx, committedSpeech, speechAppendCount, adminOnline,
                   gateSession, ioThread, executedAutoActions, badBatchLeakCount>>

CompleteGame ==
    /\ gateSession = None
    /\ state = "Revealed"
    /\ state' = "Completed"
    /\ BumpRevision
    /\ UNCHANGED <<resumeState, phaseIdx, mode, releasedMats, backfillMats, discardedMats,
                   phasePolicy, requiredCpSolved, truthUnlocked, publicSecrets,
                   cueIdx, cueStatus, committedSpeech, speechAppendCount,
                   adminOnline, gateSession, ioThread, executedAutoActions, badBatchLeakCount>>

\* QLab Cue List：CommitSpeech + TTS，支持 Faulted / Resume / SkipOne / ReplayAll
CommitAndRunCueStep ==
    /\ state = "Playing"
    /\ cueStatus = "Running"
    /\ cueIdx < MaxCue
    /\ LET idx == cueIdx
           already == idx \in committedSpeech
       IN /\ IF ~already \/ BugDuplicateSpeech
             THEN /\ committedSpeech' = committedSpeech \cup {idx}
                  /\ speechAppendCount' = [speechAppendCount EXCEPT ![<<phaseIdx, idx>>] = IF @ < 2 THEN @ + 1 ELSE 2]
             ELSE /\ UNCHANGED <<committedSpeech, speechAppendCount>>
          /\ \/ \* 步进成功
                /\ cueIdx' = idx + 1
                /\ cueStatus' = IF idx + 1 >= MaxCue THEN "Completed" ELSE "Running"
             \/ \* TTS 注入故障：停在 idx
                /\ cueIdx' = idx
                /\ cueStatus' = "Faulted"
    /\ UNCHANGED <<state, resumeState, phaseIdx, mode, revision, prevRevision,
                   releasedMats, backfillMats, discardedMats, phasePolicy,
                   requiredCpSolved, truthUnlocked, publicSecrets,
                   adminOnline, gateSession, ioThread, executedAutoActions, badBatchLeakCount>>

RetryOrResumeCue ==
    /\ state = "Playing"
    /\ cueStatus \in {"Paused", "Faulted"}
    /\ cueIdx < MaxCue
    /\ cueStatus' = "Running"
    /\ UNCHANGED <<state, resumeState, phaseIdx, mode, revision, prevRevision,
                   releasedMats, backfillMats, discardedMats, phasePolicy,
                   requiredCpSolved, truthUnlocked, publicSecrets,
                   cueIdx, committedSpeech, speechAppendCount, adminOnline,
                   gateSession, ioThread, executedAutoActions, badBatchLeakCount>>

SkipOneCue ==
    /\ state = "Playing"
    /\ cueStatus \in {"Paused", "Faulted", "Running"}
    /\ cueIdx < MaxCue
    /\ cueIdx' = cueIdx + 1
    /\ cueStatus' = IF cueIdx + 1 >= MaxCue THEN "Completed" ELSE "Paused"
    /\ UNCHANGED <<state, resumeState, phaseIdx, mode, revision, prevRevision,
                   releasedMats, backfillMats, discardedMats, phasePolicy,
                   requiredCpSolved, truthUnlocked, publicSecrets,
                   committedSpeech, speechAppendCount, adminOnline,
                   gateSession, ioThread, executedAutoActions, badBatchLeakCount>>

ReplayAllCues ==
    /\ state = "Playing"
    /\ cueStatus \in {"Completed", "Paused", "Faulted"}
    /\ cueIdx' = 1
    /\ cueStatus' = "Running"
    /\ UNCHANGED <<state, resumeState, phaseIdx, mode, revision, prevRevision,
                   releasedMats, backfillMats, discardedMats, phasePolicy,
                   requiredCpSolved, truthUnlocked, publicSecrets,
                   committedSpeech, speechAppendCount, adminOnline,
                   gateSession, ioThread, executedAutoActions, badBatchLeakCount>>

\* 多卡引用原子校验：含非法卡的批次 Fail-Closed，绝不部分放行
ValidateMultiCardBatch(hasForbiddenCard) ==
    /\ state = "Playing"
    /\ IF hasForbiddenCard /\ BugPartialBatch
       THEN badBatchLeakCount' = IF badBatchLeakCount < 2 THEN badBatchLeakCount + 1 ELSE 2
       ELSE badBatchLeakCount' = badBatchLeakCount
    /\ UNCHANGED <<state, resumeState, phaseIdx, mode, revision, prevRevision,
                   releasedMats, backfillMats, discardedMats, phasePolicy,
                   requiredCpSolved, truthUnlocked, publicSecrets,
                   cueIdx, cueStatus, committedSpeech, speechAppendCount,
                   adminOnline, gateSession, ioThread, executedAutoActions>>

\* 锁外磁盘 I/O（确保在 _sessionGate 之外落盘）
BeginDiskIo(t) ==
    /\ gateSession = None /\ ioThread = None
    /\ ioThread' = t
    /\ UNCHANGED <<state, resumeState, phaseIdx, mode, revision, prevRevision,
                   releasedMats, backfillMats, discardedMats, phasePolicy,
                   requiredCpSolved, truthUnlocked, publicSecrets,
                   cueIdx, cueStatus, committedSpeech, speechAppendCount,
                   adminOnline, gateSession, executedAutoActions, badBatchLeakCount>>

EndDiskIo(t) ==
    /\ ioThread = t
    /\ ioThread' = None
    /\ UNCHANGED <<state, resumeState, phaseIdx, mode, revision, prevRevision,
                   releasedMats, backfillMats, discardedMats, phasePolicy,
                   requiredCpSolved, truthUnlocked, publicSecrets,
                   cueIdx, cueStatus, committedSpeech, speechAppendCount,
                   adminOnline, gateSession, executedAutoActions, badBatchLeakCount>>

Next ==
    \/ StartGame
    \/ \E m \in Modes: SwitchMode(m)
    \/ SolveCheckpoint
    \/ \E a \in {"HumanOperator", "AutoPilotScheduler"}, o \in BOOLEAN, p \in Policies:
         AdvancePhase(a, o, p)
    \/ \E m \in Materials: BackfillMaterial(m)
    \/ \E a \in Actors: RevealTruth(a)
    \/ PauseGame
    \/ ResumeGame
    \/ CompleteGame
    \/ CommitAndRunCueStep
    \/ RetryOrResumeCue
    \/ SkipOneCue
    \/ ReplayAllCues
    \/ \E bad \in BOOLEAN: ValidateMultiCardBatch(bad)
    \/ \E t \in Threads: BeginDiskIo(t) \/ EndDiskIo(t)

Spec ==
    Init /\ [][Next]_vars
    /\ SF_vars(AdvancePhase("HumanOperator", TRUE, "CarryToBackfill"))
    /\ SF_vars(RevealTruth("HumanOperator"))
    /\ SF_vars(ResumeGame)
    /\ SF_vars(CompleteGame)
    /\ \A t \in Threads: WF_vars(EndDiskIo(t))

Symmetry == Permutations(Materials) \cup Permutations(Threads)

-----------------------------------------------------------------------------
(* 5 条 Safety 不变量 + 1 条 Liveness 活性性质 *)

\* Safety-1：不可逆/剧透动作永不自动触发
NoAutoIrreversibleAction ==
    \A act \in executedAutoActions: act \notin {"Reveal", "RevertPhase", "PlaySpoilerCue"}

\* Safety-2：未解锁秘密与残余/封存材料零泄漏
NoResidualOrSecretLeak ==
    /\ (releasedMats \cap discardedMats = {})
    /\ (releasedMats \cap backfillMats = {})
    /\ (~truthUnlocked => publicSecrets = {})

\* Safety-3：Cue List 台词索引在每个环节至多写入对话记录 1 次
CueSpeechCommittedAtMostOnce ==
    \A p \in 1..MaxPhase, idx \in CueIndices: speechAppendCount[<<p, idx>>] <= 1

\* Safety-4：多卡引用 Fail-Closed 原子防漏
MultiCardBatchAllOrNothing ==
    badBatchLeakCount = 0

\* Safety-5：锁外 I/O 与 Revision 单调性
MonotonicRevisionAndNoIoUnderLock ==
    /\ (ioThread /= None => gateSession = None)
    /\ revision >= prevRevision

\* Liveness-1：在强公平性与管理员在线前提下，处于 Playing 终能推进至后续阶段或揭秘/终局（或耗尽有界模型测试步数上限）
EventualProgressUnderAdminOverride ==
    (adminOnline /\ state = "Playing") ~> (phaseIdx > 1 \/ state = "Revealed" \/ state = "Completed" \/ revision = MaxRevision)

=============================================================================
