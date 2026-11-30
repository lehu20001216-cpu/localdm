------------------------------ MODULE TabletAdmins ------------------------------
(***************************************************************************)
(* 平板管理员授权：内存名单 _adminCredentials 与磁盘 admins 文件的并发模型。   *)
(* 源码：src/LocalDm.Tablet/TabletSpikeState.cs                               *)
(*   TryGrantFirstAdmin / SetDeviceAdmin / SetRoleAdmin / ClearAdmins /       *)
(*   SaveAdmins / LoadAdmins / IsAdmin。                                     *)
(* 一个动作 = 代码里一段不可分的区间（同一把锁里连续执行的代码）。             *)
(***************************************************************************)
EXTENDS FiniteSets, Naturals, TLC

CONSTANTS
    Devices,          \* 平板设备（模型值）
    Threads,          \* 同时调用管理员接口的请求线程（模型值）
    None,
    WriteCanFail,     \* TRUE：写 admins 文件可能失败（杀毒占用、磁盘满、没权限）
    \* 下面三个开关只用来证明检查能失败：每个都对应一种把代码改坏的写法，正常为 FALSE。
    BugSaveAfterGate, \* SaveAdmins 挪到 lock(_adminPersistenceGate) 外面
    BugSaveUnderClaim,\* SaveAdmins 挪进 lock(_claimGate) 里面
    BugFirstCheckOutsideGate \* TryGrantFirstAdmin 在进 _adminPersistenceGate 之前先用 AdminCount 判断「还没有管理员」

Ops == {"first", "grant", "revoke", "clear"}
\* first  = TryGrantFirstAdmin(key)          第一台加入的平板自动成为管理员（ADR 0017）
\* grant  = SetDeviceAdmin(id, true) / SetRoleAdmin(role, true)
\* revoke = SetDeviceAdmin(id, false) / SetRoleAdmin(role, false)
\* clear  = ClearAdmins()

VARIABLES
    mem,        \* _adminCredentials 的键集合
    file,       \* 磁盘上 admins 文件里的键集合（File.Move 覆盖是原子的）
    gateP,      \* _adminPersistenceGate 的持有者
    gateC,      \* _claimGate 的持有者（只在跨步持有时非 None）
    pc, op, dev, snap, ok,
    revokedDone,\* 幽灵变量：撤销已返回 true、之后没被重新授权的设备
    auto        \* 幽灵变量：当前靠 first 自动成为管理员、且没被改动过的设备

vars == <<mem, file, gateP, gateC, pc, op, dev, snap, ok, revokedDone, auto>>

TypeOK ==
    /\ mem \subseteq Devices /\ file \subseteq Devices
    /\ gateP \in Threads \cup {None} /\ gateC \in Threads \cup {None}
    /\ pc \in [Threads -> {"idle", "waitP", "waitC", "checked", "relC", "write", "relP"}]
    /\ op \in [Threads -> Ops \cup {None}] /\ dev \in [Threads -> Devices \cup {None}]
    /\ snap \in [Threads -> SUBSET Devices] /\ ok \in [Threads -> BOOLEAN]
    /\ revokedDone \subseteq Devices /\ auto \subseteq Devices

Init ==
    /\ mem = {} /\ file = {}
    /\ gateP = None /\ gateC = None
    /\ pc = [t \in Threads |-> "idle"]
    /\ op = [t \in Threads |-> None] /\ dev = [t \in Threads |-> None]
    /\ snap = [t \in Threads |-> {}] /\ ok = [t \in Threads |-> FALSE]
    /\ revokedDone = {} /\ auto = {}

\* 方法返回：局部变量随栈帧消失。
Done(t) ==
    /\ pc' = [pc EXCEPT ![t] = "idle"]
    /\ op' = [op EXCEPT ![t] = None] /\ dev' = [dev EXCEPT ![t] = None]
    /\ snap' = [snap EXCEPT ![t] = {}] /\ ok' = [ok EXCEPT ![t] = FALSE]

\* 请求进来：选一个接口和目标设备。
Call(t) ==
    /\ pc[t] = "idle"
    /\ \E o \in Ops, d \in Devices:
        /\ op' = [op EXCEPT ![t] = o] /\ dev' = [dev EXCEPT ![t] = d]
    /\ pc' = [pc EXCEPT ![t] = "waitP"]
    /\ UNCHANGED <<mem, file, gateP, gateC, snap, ok, revokedDone, auto>>

\* 改坏的写法：进 _adminPersistenceGate 之前先读 AdminCount（只拿 _claimGate），结果存进局部变量。
\* 正常代码不走这里：「还没有管理员」的判断和写入在同一个 lock(_claimGate) 里（TabletSpikeState.cs:580-586），
\* 而且外面还套着 _adminPersistenceGate。
EarlyCheck(t) ==
    /\ BugFirstCheckOutsideGate
    /\ pc[t] = "waitP" /\ op[t] = "first" /\ ~ok[t] /\ gateC = None
    /\ ok' = [ok EXCEPT ![t] = (mem = {})]
    /\ pc' = [pc EXCEPT ![t] = "checked"]
    /\ UNCHANGED <<mem, file, gateP, gateC, op, dev, snap, revokedDone, auto>>

\* lock (_adminPersistenceGate)
TakeP(t) ==
    /\ IF BugFirstCheckOutsideGate /\ op[t] = "first" THEN pc[t] = "checked" ELSE pc[t] = "waitP"
    /\ gateP = None
    /\ gateP' = t
    /\ pc' = [pc EXCEPT ![t] = "waitC"]
    /\ UNCHANGED <<mem, file, gateC, op, dev, snap, ok, revokedDone, auto>>

\* lock (_claimGate) { 检查 + 改 _adminCredentials + 拍快照 }，整段原子。
\* nondeterministic 失败（目标设备离线、没有凭据、角色没人认领）＝ 代码里的 return false。
Mutate(t) ==
    /\ pc[t] = "waitC" /\ gateC = None
    /\ LET d == dev[t]
           o == op[t]
           firstOk == IF BugFirstCheckOutsideGate THEN ok[t] ELSE mem = {}
       IN \E reachable \in BOOLEAN:
          LET success == CASE o = "first"  -> firstOk
                           [] o = "clear"  -> mem /= {}
                           [] OTHER        -> reachable
              newMem  == CASE ~success     -> mem
                           [] o = "first"  -> mem \cup {d}
                           [] o = "grant"  -> mem \cup {d}
                           [] o = "revoke" -> mem \ {d}
                           [] o = "clear"  -> {}
          IN /\ ok' = [ok EXCEPT ![t] = success]
             /\ mem' = newMem
             /\ snap' = [snap EXCEPT ![t] = newMem]
             /\ revokedDone' = IF success /\ o \in {"first", "grant"} THEN revokedDone \ {d} ELSE revokedDone
             /\ auto' = CASE ~success     -> auto
                          [] o = "first"  -> auto \cup {d}
                          [] o = "clear"  -> {}
                          [] OTHER        -> auto \ {d}
             /\ IF ~success
                   THEN /\ pc' = [pc EXCEPT ![t] = "relP"]   \* return false：两把锁都放掉，不写盘
                        /\ gateC' = None
                   ELSE IF BugSaveUnderClaim
                   THEN /\ pc' = [pc EXCEPT ![t] = "write"]  \* 改坏：持着 _claimGate 写盘
                        /\ gateC' = t
                   ELSE /\ pc' = [pc EXCEPT ![t] = "relC"]
                        /\ gateC' = None
    /\ UNCHANGED <<file, gateP, op, dev>>

\* 正常代码的 lock(_claimGate) 在 Mutate 里一步结束；这里只是给改坏的写法一个对称的出口。
RelC(t) ==
    /\ pc[t] = "relC"
    /\ pc' = [pc EXCEPT ![t] = IF BugSaveAfterGate THEN "relP" ELSE "write"]
    /\ UNCHANGED <<mem, file, gateP, gateC, op, dev, snap, ok, revokedDone, auto>>

\* SaveAdmins(snapshot)：写临时文件再 File.Move 覆盖，读者只会看到旧文件或新文件。
Write(t) ==
    /\ pc[t] = "write"
    \* SaveAdmins 吞掉 IOException / UnauthorizedAccessException 只记日志（TabletSpikeState.cs:763-766），方法照样返回 true。
    /\ \E written \in (IF WriteCanFail THEN BOOLEAN ELSE {TRUE}):
          file' = IF written THEN snap[t] ELSE file
    /\ gateC' = IF gateC = t THEN None ELSE gateC
    /\ IF BugSaveAfterGate
          THEN /\ Done(t)
               /\ revokedDone' = IF ok[t] /\ op[t] = "revoke" THEN revokedDone \cup {dev[t]}
                                 ELSE IF ok[t] /\ op[t] = "clear" THEN Devices ELSE revokedDone
          ELSE /\ pc' = [pc EXCEPT ![t] = "relP"]
               /\ UNCHANGED <<revokedDone, op, dev, snap, ok>>
    /\ UNCHANGED <<mem, gateP, auto>>

\* 退出 lock(_adminPersistenceGate)，方法返回。撤销返回 true 之后才算「已撤销」。
RelP(t) ==
    /\ pc[t] = "relP"
    /\ gateP' = IF gateP = t THEN None ELSE gateP
    /\ IF BugSaveAfterGate /\ ok[t]
          THEN /\ pc' = [pc EXCEPT ![t] = "write"]
               /\ UNCHANGED <<op, dev, snap, ok>>
          ELSE Done(t)
    /\ revokedDone' = IF BugSaveAfterGate \/ ~ok[t] THEN revokedDone
                      ELSE IF op[t] = "revoke" THEN revokedDone \cup {dev[t]}
                      ELSE IF op[t] = "clear" THEN Devices
                      ELSE revokedDone
    /\ UNCHANGED <<mem, file, gateC, auto>>

\* 电脑端 LocalDm 退出或崩溃再开：进行中的请求全丢，LoadAdmins 从文件读回名单。
Restart ==
    /\ mem' = file
    /\ gateP' = None /\ gateC' = None
    /\ pc' = [t \in Threads |-> "idle"]
    /\ auto' = auto \cap file
    /\ op' = [t \in Threads |-> None] /\ dev' = [t \in Threads |-> None]
    /\ snap' = [t \in Threads |-> {}] /\ ok' = [t \in Threads |-> FALSE]
    /\ UNCHANGED <<file, revokedDone>>

Next ==
    \/ \E t \in Threads: Call(t) \/ TakeP(t) \/ EarlyCheck(t) \/ Mutate(t) \/ RelC(t) \/ Write(t) \/ RelP(t)
    \/ Restart

Spec == Init /\ [][Next]_vars

\* 设备之间、请求线程之间互换名字不影响结论，用来压缩状态数。
Symmetry == Permutations(Devices) \cup Permutations(Threads)

-----------------------------------------------------------------------------
(* 要守住的承诺 *)

\* 1. 所有请求都返回之后，磁盘上的文件和内存一致：此刻重启不会丢授权也不会多出授权。
AllIdle == \A t \in Threads: pc[t] = "idle"
FileMatchesMemoryWhenIdle == AllIdle => file = mem

\* 2. 撤销返回成功后，被撤销的平板不会因为电脑重启而重新变成管理员。
RevocationSurvivesRestart == revokedDone \cap file = {}

\* 3. 写盘时不占 _claimGate：心跳、认领、IsAdmin 不会被慢磁盘卡住（平板断开的旧根因）。
NoDiskWriteUnderClaimGate == \A t \in Threads: pc[t] = "write" => gateC /= t

\* 4. 几台平板同时加入时，自动指定的管理员最多一个（ADR 0017）。
AtMostOneAutoAdmin == Cardinality(auto) <= 1
=============================================================================
