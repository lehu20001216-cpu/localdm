--------------------------- MODULE TabletCardGrants ---------------------------
(***************************************************************************)
(* 平板专属卡授权：内存授权集合 _cardGrants 与磁盘 tablet-card-grants.json  *)
(* 的并发及换局/换代模型。                                                   *)
(* 源码：src/LocalDm.Tablet/TabletSpikeState.cs                              *)
(*   SetCardGrant / HasCardGrant / SetSessionStarted /                       *)
(*   SaveGrants / ReadGrants / ForgetGrants / ResetAll / SyncSessionLocked。 *)
(* 一个动作 = 代码里同一把锁内连续执行的一段（或无锁的磁盘 I/O 段）。          *)
(***************************************************************************)
EXTENDS FiniteSets, Naturals, TLC

CONSTANTS
    Grants,           \* 合法的 (cardId, roleId) 专属卡授权键（模型值）
    Sessions,         \* 对局存档 sessionId（模型值）
    Threads,          \* 并发请求线程（模型值）
    None,
    MaxGen,           \* ContentGeneration 上界（至少 1 以覆盖换代）
    WriteCanFail,     \* TRUE：SaveGrants / ForgetGrants 可能因 IO 异常静默失败
    \* 下面各开关对应一种把代码改坏的写法，正常配置下全为 FALSE。
    BugSaveAfterGate,       \* SetCardGrant 把 SaveGrants 挪到 _grantPersistenceGate 外
    BugSaveUnderClaim,      \* SetCardGrant 把 SaveGrants 挪进 _claimGate 内
    BugReadIgnoresSession,  \* ReadGrants 去掉 saved?.SessionId == sessionId 校验
    BugSkipForgetOnStop,    \* SetSessionStarted(false) 去掉 ForgetGrants(sessionId)
    BugSkipGenCheckOnRead,  \* SetSessionStarted(true) 去掉 generation == ContentGeneration 校验。
                            \* 注意：当前界限下 TLC 抓不到这个变体（见 SKILL.md「已知局限」），
                            \* 它只是记录意图，不能当作「删掉代次复查会被抓到」的证据。
    \* 下面两个不是改坏变体，而是「已论证过的修法」开关，默认 FALSE = 描述当前代码。
    \* run.ps1 -FixPreview 会把两个都置 TRUE，用来验证修法本身站得住。
    ResetAllClearsDisk,     \* 修法：ResetAll 换代时一并清掉授权文件
    ResetAllTakesGrantGate  \* 修法：ResetAll 也持 _grantPersistenceGate，与 SaveGrants / ForgetGrants 串行

VARIABLES
    mem,              \* _cardGrants（内存 HashSet）
    fileSess,         \* 磁盘文件记录的 SessionId（None 表示文件不存在）
    fileGrants,       \* 磁盘文件记录的 Grants 集合
    activeSess,       \* _activeSessionId
    startedSess,      \* _startedSessionId
    gen,              \* ContentGeneration
    gateP,            \* _grantPersistenceGate 持有者
    gateC,            \* _claimGate 持有者（仅跨步持有时非 None）
    pc,               \* 线程程序计数器
    op,               \* 线程当前操作："grant" | "revoke" | "start" | "stop" | None
    argGrant,         \* grant/revoke 目标
    argSess,          \* start/stop 目标 sessionId
    snapSess,         \* SetCardGrant 拍下的 _activeSessionId 快照
    snapGrants,       \* SetCardGrant 拍下的 _cardGrants 快照
    localGen,         \* SetSessionStarted 捕获的 ContentGeneration
    localRead,        \* ReadGrants 读回的授权集合
    ok,               \* 返回值是否成功
    \* 幽灵变量：用于表达不变式，不对应真实状态
    revokedInSess,    \* [Sessions -> SUBSET Grants] 已在本局撤销成功且之后未重授的键
    sessGrants,       \* [Sessions -> SUBSET Grants] 各局当前仍有效（未被 stop 清除）的授权历史
    curGenGrants      \* 当前 ContentGeneration 内实际被 SetCardGrant 授出过的键

vars == <<mem, fileSess, fileGrants, activeSess, startedSess, gen,
          gateP, gateC, pc, op, argGrant, argSess, snapSess, snapGrants,
          localGen, localRead, ok, revokedInSess, sessGrants, curGenGrants>>

Ops == {"grant", "revoke", "start", "stop"}

TypeOK ==
    /\ mem \subseteq Grants
    /\ fileSess \in Sessions \cup {None}
    /\ fileGrants \subseteq Grants
    /\ (fileSess = None => fileGrants = {})
    /\ activeSess \in Sessions \cup {None}
    /\ startedSess \in Sessions \cup {None}
    /\ gen \in 0..MaxGen
    /\ gateP \in Threads \cup {None}
    /\ gateC \in Threads \cup {None}
    /\ pc \in [Threads -> {"idle", "waitP", "enterC", "relC", "diskWrite",
                           "diskRead", "readCommitC", "diskForget", "relP"}]
    /\ op \in [Threads -> Ops \cup {None}]
    /\ argGrant \in [Threads -> Grants \cup {None}]
    /\ argSess \in [Threads -> Sessions \cup {None}]
    /\ snapSess \in [Threads -> Sessions \cup {None}]
    /\ snapGrants \in [Threads -> SUBSET Grants]
    /\ localGen \in [Threads -> 0..MaxGen]
    /\ localRead \in [Threads -> SUBSET Grants]
    /\ ok \in [Threads -> BOOLEAN]
    /\ revokedInSess \in [Sessions -> SUBSET Grants]
    /\ sessGrants \in [Sessions -> SUBSET Grants]
    /\ curGenGrants \subseteq Grants

Init ==
    /\ mem = {}
    /\ fileSess = None /\ fileGrants = {}
    /\ activeSess = None /\ startedSess = None
    /\ gen = 0
    /\ gateP = None /\ gateC = None
    /\ pc = [t \in Threads |-> "idle"]
    /\ op = [t \in Threads |-> None]
    /\ argGrant = [t \in Threads |-> None]
    /\ argSess = [t \in Threads |-> None]
    /\ snapSess = [t \in Threads |-> None]
    /\ snapGrants = [t \in Threads |-> {}]
    /\ localGen = [t \in Threads |-> 0]
    /\ localRead = [t \in Threads |-> {}]
    /\ ok = [t \in Threads |-> FALSE]
    /\ revokedInSess = [s \in Sessions |-> {}]
    /\ sessGrants = [s \in Sessions |-> {}]
    /\ curGenGrants = {}

Done(t) ==
    /\ pc' = [pc EXCEPT ![t] = "idle"]
    /\ op' = [op EXCEPT ![t] = None]
    /\ argGrant' = [argGrant EXCEPT ![t] = None]
    /\ argSess' = [argSess EXCEPT ![t] = None]
    /\ snapSess' = [snapSess EXCEPT ![t] = None]
    /\ snapGrants' = [snapGrants EXCEPT ![t] = {}]
    /\ localGen' = [localGen EXCEPT ![t] = 0]
    /\ localRead' = [localRead EXCEPT ![t] = {}]
    /\ ok' = [ok EXCEPT ![t] = FALSE]

\* 发起一次接口调用：SetCardGrant(grant, true/false) 或 SetSessionStarted(sess, true/false)
Call(t) ==
    /\ pc[t] = "idle"
    /\ \/ \E o \in {"grant", "revoke"}, g \in Grants:
            /\ op' = [op EXCEPT ![t] = o]
            /\ argGrant' = [argGrant EXCEPT ![t] = g]
            /\ argSess' = [argSess EXCEPT ![t] = None]
       \/ \E o \in {"start", "stop"}, s \in Sessions:
            /\ op' = [op EXCEPT ![t] = o]
            /\ argSess' = [argSess EXCEPT ![t] = s]
            /\ argGrant' = [argGrant EXCEPT ![t] = None]
    /\ pc' = [pc EXCEPT ![t] = "waitP"]
    /\ UNCHANGED <<mem, fileSess, fileGrants, activeSess, startedSess, gen,
                   gateP, gateC, snapSess, snapGrants, localGen, localRead, ok,
                   revokedInSess, sessGrants, curGenGrants>>

\* lock (_grantPersistenceGate)（SetCardGrant L227, SetSessionStarted L292）
TakeP(t) ==
    /\ pc[t] = "waitP" /\ gateP = None
    /\ gateP' = t
    /\ pc' = [pc EXCEPT ![t] = "enterC"]
    /\ UNCHANGED <<mem, fileSess, fileGrants, activeSess, startedSess, gen,
                   gateC, op, argGrant, argSess, snapSess, snapGrants,
                   localGen, localRead, ok, revokedInSess, sessGrants, curGenGrants>>

\* SetCardGrant 内层 lock (_claimGate) { 校验; 修改 _cardGrants; 拍快照 }（L230-255）
MutateGrant(t) ==
    /\ pc[t] = "enterC" /\ op[t] \in {"grant", "revoke"} /\ gateC = None
    /\ LET g == argGrant[t]
           want == (op[t] = "grant")
           precond == activeSess /= None /\ startedSess = activeSess
           changed == IF want THEN g \notin mem ELSE g \in mem
       IN \E roleClaimed \in BOOLEAN:
          LET success == precond /\ roleClaimed /\ changed
              newMem == IF ~success THEN mem
                        ELSE IF want THEN mem \cup {g} ELSE mem \ {g}
          IN /\ ok' = [ok EXCEPT ![t] = success]
             /\ mem' = newMem
             /\ snapSess' = [snapSess EXCEPT ![t] = IF success THEN activeSess ELSE None]
             /\ snapGrants' = [snapGrants EXCEPT ![t] = IF success THEN newMem ELSE {}]
             /\ curGenGrants' = IF success /\ want THEN curGenGrants \cup {g} ELSE curGenGrants
             /\ sessGrants' =
                  IF success /\ want /\ activeSess \in Sessions
                  THEN [sessGrants EXCEPT ![activeSess] = @ \cup {g}]
                  ELSE sessGrants
             /\ revokedInSess' =
                  IF success /\ want /\ activeSess \in Sessions
                  THEN [revokedInSess EXCEPT ![activeSess] = @ \ {g}]
                  ELSE revokedInSess
             /\ IF ~success
                THEN /\ pc' = [pc EXCEPT ![t] = "relP"]  \* L246, L252 return false，不写盘
                     /\ gateC' = None
                ELSE IF BugSaveUnderClaim
                THEN /\ pc' = [pc EXCEPT ![t] = "diskWrite"]  \* 改坏：持着 _claimGate 调 SaveGrants
                     /\ gateC' = t
                ELSE /\ pc' = [pc EXCEPT ![t] = "relC"]
                     /\ gateC' = None
    /\ UNCHANGED <<fileSess, fileGrants, activeSess, startedSess, gen, gateP,
                   op, argGrant, argSess, localGen, localRead>>

\* 对齐 SyncSessionLocked(authoritativeSessionId)（L861-886）
SyncSessionValues(auth) ==
    IF auth = None
    THEN [a |-> None, s |-> None, m |-> {}]
    ELSE IF activeSess /= None /\ activeSess /= auth
    THEN [a |-> auth, s |-> None, m |-> {}]
    ELSE [a |-> auth, s |-> startedSess, m |-> mem]

\* SetSessionStarted 内层 lock (_claimGate)（L297-311）
EnterSessionStartedC(t) ==
    /\ pc[t] = "enterC" /\ op[t] \in {"start", "stop"} /\ gateC = None
    /\ \E auth \in Sessions \cup {None}:
       LET synced == SyncSessionValues(auth)
           s == argSess[t]
           valid == s = synced.a
           wasStarted == (synced.s = s)
       IN IF ~valid
          THEN /\ activeSess' = synced.a
               /\ startedSess' = synced.s
               /\ mem' = synced.m
               /\ ok' = [ok EXCEPT ![t] = FALSE]
               /\ pc' = [pc EXCEPT ![t] = "relP"]
               /\ UNCHANGED <<localGen, snapSess, sessGrants>>
          ELSE IF op[t] = "start"
          THEN /\ activeSess' = synced.a
               /\ startedSess' = s
               /\ mem' = synced.m
               /\ localGen' = [localGen EXCEPT ![t] = gen]  \* L304
               /\ ok' = [ok EXCEPT ![t] = TRUE]
               /\ snapSess' = [snapSess EXCEPT ![t] = s]
               /\ pc' = [pc EXCEPT ![t] = IF ~wasStarted THEN "diskRead" ELSE "relP"]  \* L308
               /\ UNCHANGED sessGrants
          ELSE \* op[t] = "stop"
               /\ activeSess' = synced.a
               /\ startedSess' = None  \* L303
               /\ mem' = IF wasStarted THEN {} ELSE synced.m  \* L310
               /\ ok' = [ok EXCEPT ![t] = TRUE]
               /\ snapSess' = [snapSess EXCEPT ![t] = s]
               /\ pc' = [pc EXCEPT ![t] = IF BugSkipForgetOnStop THEN "relP" ELSE "diskForget"]  \* L309, L324
               /\ UNCHANGED <<localGen, sessGrants>>
    /\ UNCHANGED <<fileSess, fileGrants, gen, gateP, gateC, op, argGrant, argSess,
                   snapGrants, localRead, revokedInSess, curGenGrants>>

\* 离开 _claimGate（仅给 BugSaveAfterGate 留对称出口）
RelC(t) ==
    /\ pc[t] = "relC"
    /\ pc' = [pc EXCEPT ![t] = IF BugSaveAfterGate THEN "relP" ELSE "diskWrite"]
    /\ UNCHANGED <<mem, fileSess, fileGrants, activeSess, startedSess, gen,
                   gateP, gateC, op, argGrant, argSess, snapSess, snapGrants,
                   localGen, localRead, ok, revokedInSess, sessGrants, curGenGrants>>

\* SaveGrants(saved)（L347-360）：写临时文件并 File.Move 原子覆盖，吞掉 IO 异常
DiskWrite(t) ==
    /\ pc[t] = "diskWrite"
    /\ \E written \in (IF WriteCanFail THEN BOOLEAN ELSE {TRUE}):
         /\ fileSess' = IF written THEN snapSess[t] ELSE fileSess
         /\ fileGrants' = IF written THEN snapGrants[t] ELSE fileGrants
    /\ gateC' = IF gateC = t THEN None ELSE gateC
    /\ IF BugSaveAfterGate
       THEN /\ revokedInSess' =
                 IF ok[t] /\ op[t] = "revoke" /\ snapSess[t] \in Sessions
                 THEN [revokedInSess EXCEPT ![snapSess[t]] = @ \cup {argGrant[t]}]
                 ELSE revokedInSess
            /\ Done(t)
       ELSE /\ pc' = [pc EXCEPT ![t] = "relP"]
            /\ UNCHANGED <<revokedInSess, op, argGrant, argSess, snapSess, snapGrants, localGen, localRead, ok>>
    /\ UNCHANGED <<mem, activeSess, startedSess, gen, gateP, sessGrants, curGenGrants>>

\* ReadGrants(sessionId)（L332-345）：无锁读盘，校验 SessionId
DiskRead(t) ==
    /\ pc[t] = "diskRead"
    /\ localRead' = [localRead EXCEPT ![t] =
         IF fileSess /= None /\ (BugReadIgnoresSession \/ fileSess = argSess[t])
         THEN fileGrants ELSE {}]
    /\ pc' = [pc EXCEPT ![t] = "readCommitC"]
    /\ UNCHANGED <<mem, fileSess, fileGrants, activeSess, startedSess, gen,
                   gateP, gateC, op, argGrant, argSess, snapSess, snapGrants,
                   localGen, ok, revokedInSess, sessGrants, curGenGrants>>

\* SetSessionStarted 回锁 _claimGate 合并 ReadGrants 结果（L316-322）
ReadCommitC(t) ==
    /\ pc[t] = "readCommitC" /\ gateC = None
    /\ LET s == argSess[t]
           genMatch == BugSkipGenCheckOnRead \/ (localGen[t] = gen)
       IN IF genMatch /\ activeSess = s /\ startedSess = s
          THEN mem' = mem \cup localRead[t]
          ELSE mem' = mem
    /\ pc' = [pc EXCEPT ![t] = "relP"]
    /\ UNCHANGED <<fileSess, fileGrants, activeSess, startedSess, gen,
                   gateP, gateC, op, argGrant, argSess, snapSess, snapGrants,
                   localGen, localRead, ok, revokedInSess, sessGrants, curGenGrants>>

\* ForgetGrants(sessionId)（L362-381）：无锁删文件（SessionId 匹配时删除）
DiskForget(t) ==
    /\ pc[t] = "diskForget"
    /\ \E deleted \in (IF WriteCanFail THEN BOOLEAN ELSE {TRUE}):
         IF deleted /\ fileSess = argSess[t]
         THEN /\ fileSess' = None /\ fileGrants' = {}
         ELSE UNCHANGED <<fileSess, fileGrants>>
    /\ IF argSess[t] \in Sessions
       THEN revokedInSess' = [revokedInSess EXCEPT ![argSess[t]] = {}]
       ELSE UNCHANGED revokedInSess
    /\ pc' = [pc EXCEPT ![t] = "relP"]
    /\ UNCHANGED <<mem, activeSess, startedSess, gen, gateP, gateC,
                   op, argGrant, argSess, snapSess, snapGrants, localGen, localRead, ok,
                   sessGrants, curGenGrants>>

\* 离开 _grantPersistenceGate，方法返回；此时撤销或关局返回 true 正式生效
RelP(t) ==
    /\ pc[t] = "relP"
    /\ gateP' = IF gateP = t THEN None ELSE gateP
    /\ IF BugSaveAfterGate /\ ok[t] /\ op[t] \in {"grant", "revoke"}
       THEN /\ pc' = [pc EXCEPT ![t] = "diskWrite"]
            /\ UNCHANGED <<revokedInSess, sessGrants, op, argGrant, argSess, snapSess, snapGrants, localGen, localRead, ok>>
       ELSE /\ revokedInSess' =
                 IF ~BugSaveAfterGate /\ ok[t] /\ op[t] = "revoke" /\ snapSess[t] \in Sessions
                 THEN [revokedInSess EXCEPT ![snapSess[t]] = @ \cup {argGrant[t]}]
                 ELSE revokedInSess
            /\ sessGrants' =
                 IF ok[t] /\ op[t] = "stop" /\ argSess[t] \in Sessions
                 THEN [sessGrants EXCEPT ![argSess[t]] = {}]
                 ELSE sessGrants
            /\ Done(t)
    /\ UNCHANGED <<mem, fileSess, fileGrants, activeSess, startedSess, gen, gateC, curGenGrants>>

\* 外部轮询/切局触发 SyncSession(auth)（只持 _claimGate，不持 _grantPersistenceGate，L853-859）
SyncSessionExt ==
    /\ gateC = None
    /\ \E auth \in Sessions \cup {None}:
       LET synced == SyncSessionValues(auth)
       IN /\ activeSess' = synced.a
          /\ startedSess' = synced.s
          /\ mem' = synced.m
    /\ UNCHANGED <<fileSess, fileGrants, gen, gateP, gateC, pc, op, argGrant, argSess,
                   snapSess, snapGrants, localGen, localRead, ok,
                   revokedInSess, sessGrants, curGenGrants>>

\* 换剧本/重新开局触发 SwitchableTabletContent.Changed -> ResetAll()（只持 _claimGate，L192-211）
ResetAll ==
    /\ gateC = None /\ gen < MaxGen
    /\ (ResetAllTakesGrantGate => gateP = None)
    /\ gen' = gen + 1
    /\ mem' = {}
    /\ activeSess' = None
    /\ startedSess' = None
    /\ curGenGrants' = {}
    /\ fileSess' = IF ResetAllClearsDisk THEN None ELSE fileSess
    /\ fileGrants' = IF ResetAllClearsDisk THEN {} ELSE fileGrants
    /\ UNCHANGED <<gateP, gateC, pc, op, argGrant, argSess,
                   snapSess, snapGrants, localGen, localRead, ok, revokedInSess, sessGrants>>

\* 电脑端重启：在途请求全丢，内存清空（新进程随后会走 SetSessionStarted 重新 ReadGrants）
Restart ==
    /\ mem' = {}
    /\ activeSess' = None /\ startedSess' = None
    /\ gen' = 0
    /\ gateP' = None /\ gateC' = None
    /\ pc' = [t \in Threads |-> "idle"]
    /\ op' = [t \in Threads |-> None]
    /\ argGrant' = [t \in Threads |-> None]
    /\ argSess' = [t \in Threads |-> None]
    /\ snapSess' = [t \in Threads |-> None]
    /\ snapGrants' = [t \in Threads |-> {}]
    /\ localGen' = [t \in Threads |-> 0]
    /\ localRead' = [t \in Threads |-> {}]
    /\ ok' = [t \in Threads |-> FALSE]
    /\ UNCHANGED <<fileSess, fileGrants, revokedInSess, sessGrants, curGenGrants>>

Next ==
    \/ \E t \in Threads:
         Call(t) \/ TakeP(t) \/ MutateGrant(t) \/ EnterSessionStartedC(t)
         \/ RelC(t) \/ DiskWrite(t) \/ DiskRead(t) \/ ReadCommitC(t)
         \/ DiskForget(t) \/ RelP(t)
    \/ SyncSessionExt
    \/ ResetAll
    \/ Restart

Spec == Init /\ [][Next]_vars

Symmetry == Permutations(Grants) \cup Permutations(Sessions) \cup Permutations(Threads)

-----------------------------------------------------------------------------
(* 要守住的承诺 *)

AllIdle == \A t \in Threads: pc[t] = "idle"

\* 1. 撤销授权返回成功后，软件重启或重新开始同一局，被撤销的卡不会复活。
RevocationSurvivesRestart ==
    \A s \in Sessions:
        (fileSess = s => revokedInSess[s] \cap fileGrants = {}) /\
        (activeSess = s /\ startedSess = s => revokedInSess[s] \cap mem = {})

\* 2. 换局（切到另一 sessionId）或关局（stop 后重开）时，上一局的授权不会漏进当前局。
NoCrossSessionGrantLeak ==
    \A s \in Sessions:
        (activeSess = s /\ startedSess = s) => (mem \subseteq sessGrants[s])

\* 3. 所有磁盘读写（SaveGrants / ReadGrants / ForgetGrants）都不持 _claimGate。
NoDiskWriteUnderClaimGate ==
    \A t \in Threads: pc[t] \in {"diskWrite", "diskRead", "diskForget"} => gateC /= t

\* 4. 所有请求空闲且未跨代时，已开始对局的内存与磁盘文件一致。
FileMatchesMemoryWhenIdle ==
    (AllIdle /\ activeSess /= None /\ startedSess = activeSess /\ fileSess = activeSess) => (fileGrants = mem)

\* 5. 内容换代（ResetAll 使 ContentGeneration 递增）后，旧代次的授权不能混进新代次内存。
NoStaleGenerationGrants ==
    mem \subseteq curGenGrants
=============================================================================
