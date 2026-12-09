--------------------- MODULE SessionGenerationIsolation ---------------------
(***************************************************************************)
(* 跨局 ContentGeneration 隔离 + 角色认领/409 乐观锁 + 中途单席掉线活性     *)
(* 隐式不变量形式化规约。                                                  *)
(* 对应源码：                                                              *)
(*   src/LocalDm.Tablet/TabletSpikeState.cs                                *)
(*   src/LocalDm.Tablet/SwitchableTabletContent.cs                         *)
(*   src/LocalDm.Tablet/TabletVoteCoordinator.cs                           *)
(*   src/LocalDm.Tablet/TabletSubmissionService.cs                         *)
(*   src/LocalDm.Tablet/TabletWebHost.ActionsEndpoints.cs                  *)
(***************************************************************************)
EXTENDS FiniteSets, Naturals, TLC

CONSTANTS
    Seats,                      \* 平板设备席位集合（例如 {s1, s2, s3}）
    Roles,                      \* 剧本角色集合（例如 {r1, r2, r3}）
    None,
    MaxGen,                     \* 最大对局代次（例如 2）
    MaxEpoch,                   \* 单席位认领代次上界（例如 4）
    MaxViewVer,                 \* 共享线索卡乐观锁版本上界（例如 2）
    BugSkipGenCheckOnWrite,     \* 改坏开关：旧局客户端写入跳过 ContentGeneration 校验
    BugAllowDuplicateRoleClaim, \* 改坏开关：允许不同席位认领同一角色
    BugDoubleVoteAggregation,   \* 改坏开关：允许同一局重复触发投票汇总
    BugOfflineSeatBlocksTable   \* 改坏开关：任一席位离线即阻塞其他在线席位投票/提交

VARIABLES
    contentGen,         \* 当前权威 ContentGeneration (1..MaxGen)
    transitioning,      \* SwitchableTabletContent.IsTransitioning 切局窗口
    deviceRole,         \* [Seats -> Roles \cup {None}] 服务端当前认领角色
    claimEpoch,         \* [Seats -> 0..MaxEpoch] 每次角色变化自增
    online,             \* [Seats -> BOOLEAN] 席位在线状态（最多允许 1 席离线）
    disconnectCount,    \* 0..1 限制断线次数，防止无限断线重连 Zeno 循环
    cardViewVer,        \* 0..MaxViewVer 共享线索卡状态乐观锁版本
    clientGen,          \* [Seats -> 1..MaxGen] 客户端缓存的对局代次
    clientEpoch,        \* [Seats -> 0..MaxEpoch] 客户端缓存的认领代次
    clientViewVer,      \* [Seats -> 0..MaxViewVer] 客户端缓存的卡片版本号
    ballots,            \* [Roles -> BOOLEAN] 当前代次已投选票
    submissions,        \* [Roles -> BOOLEAN] 当前代次已提交私密提交
    voteAggCount,       \* 0..2 当前代次投票汇总提交次数
    crossGenLeakCount   \* 0..2 幽灵变量：跨局或过期身份绕过 409 拦截写入次数

vars == <<contentGen, transitioning, deviceRole, claimEpoch, online, disconnectCount,
          cardViewVer, clientGen, clientEpoch, clientViewVer,
          ballots, submissions, voteAggCount, crossGenLeakCount>>

TypeOK ==
    /\ contentGen \in 1..MaxGen
    /\ transitioning \in BOOLEAN
    /\ deviceRole \in [Seats -> Roles \cup {None}]
    /\ claimEpoch \in [Seats -> 0..MaxEpoch]
    /\ online \in [Seats -> BOOLEAN]
    /\ disconnectCount \in 0..1
    /\ cardViewVer \in 0..MaxViewVer
    /\ clientGen \in [Seats -> 1..MaxGen]
    /\ clientEpoch \in [Seats -> 0..MaxEpoch]
    /\ clientViewVer \in [Seats -> 0..MaxViewVer]
    /\ ballots \in [Roles -> BOOLEAN]
    /\ submissions \in [Roles -> BOOLEAN]
    /\ voteAggCount \in 0..2
    /\ crossGenLeakCount \in 0..2

Init ==
    /\ contentGen = 1
    /\ transitioning = FALSE
    /\ deviceRole = [s \in Seats |-> None]
    /\ claimEpoch = [s \in Seats |-> 0]
    /\ online = [s \in Seats |-> TRUE]
    /\ disconnectCount = 0
    /\ cardViewVer = 0
    /\ clientGen = [s \in Seats |-> 1]
    /\ clientEpoch = [s \in Seats |-> 0]
    /\ clientViewVer = [s \in Seats |-> 0]
    /\ ballots = [r \in Roles |-> FALSE]
    /\ submissions = [r \in Roles |-> FALSE]
    /\ voteAggCount = 0
    /\ crossGenLeakCount = 0

OfflineSeats == {s \in Seats : ~online[s]}

\* 切局窗口开始（BeginSessionTransition）：拦截在途写入，保留旧局状态直到切换完成
BeginGenerationSwitch ==
    /\ ~transitioning
    /\ contentGen < MaxGen
    /\ transitioning' = TRUE
    /\ UNCHANGED <<contentGen, deviceRole, claimEpoch, online, disconnectCount,
                   cardViewVer, clientGen, clientEpoch, clientViewVer,
                   ballots, submissions, voteAggCount, crossGenLeakCount>>

\* 切局完成（SwitchableTabletContent.Set + ResetAllAndRaiseChangedAsync）：
\* 递增 ContentGeneration，清空认领/卡片版本/投票/提交状态，客户端缓存保持旧代次直到同步
CompleteGenerationSwitch ==
    /\ transitioning
    /\ contentGen < MaxGen
    /\ contentGen' = contentGen + 1
    /\ transitioning' = FALSE
    /\ deviceRole' = [s \in Seats |-> None]
    /\ claimEpoch' = [s \in Seats |-> 0]
    /\ cardViewVer' = 0
    /\ ballots' = [r \in Roles |-> FALSE]
    /\ submissions' = [r \in Roles |-> FALSE]
    /\ voteAggCount' = 0
    /\ UNCHANGED <<online, disconnectCount, clientGen, clientEpoch, clientViewVer, crossGenLeakCount>>

\* 客户端拉取 /tablet/catalog + /tablet/ui 同步权威对局代次、认领代次与卡片版本号
SyncClient(s) ==
    /\ ~transitioning
    /\ online[s]
    /\ (clientGen[s] /= contentGen \/ clientEpoch[s] /= claimEpoch[s] \/ clientViewVer[s] /= cardViewVer)
    /\ clientGen' = [clientGen EXCEPT ![s] = contentGen]
    /\ clientEpoch' = [clientEpoch EXCEPT ![s] = claimEpoch[s]]
    /\ clientViewVer' = [clientViewVer EXCEPT ![s] = cardViewVer]
    /\ UNCHANGED <<contentGen, transitioning, deviceRole, claimEpoch, online, disconnectCount,
                   cardViewVer, ballots, submissions, voteAggCount, crossGenLeakCount>>

\* 角色认领：同一角色互斥不可抢占（除非开启 BugAllowDuplicateRoleClaim）
ClaimRole(s, r) ==
    /\ ~transitioning
    /\ online[s]
    /\ deviceRole[s] = None
    /\ claimEpoch[s] < MaxEpoch
    /\ IF BugAllowDuplicateRoleClaim
       THEN TRUE
       ELSE \A other \in Seats : deviceRole[other] /= r
    /\ deviceRole' = [deviceRole EXCEPT ![s] = r]
    /\ claimEpoch' = [claimEpoch EXCEPT ![s] = claimEpoch[s] + 1]
    /\ clientGen' = [clientGen EXCEPT ![s] = contentGen]
    /\ clientEpoch' = [clientEpoch EXCEPT ![s] = claimEpoch[s] + 1]
    /\ clientViewVer' = [clientViewVer EXCEPT ![s] = cardViewVer]
    /\ UNCHANGED <<contentGen, transitioning, online, disconnectCount,
                   cardViewVer, ballots, submissions, voteAggCount, crossGenLeakCount>>

\* 旧局或过期客户端发起写探测（切局窗口内、旧 ContentGeneration、旧 ClaimEpoch 或过期 cardViewVer）
\* 正常必须被 409 拦截；开启 BugSkipGenCheckOnWrite 时旧代次写入会穿透污染新局
StaleOrCrossGenWriteAttempt(s) ==
    /\ online[s]
    /\ (transitioning \/ clientGen[s] /= contentGen \/ clientEpoch[s] /= claimEpoch[s] \/ clientViewVer[s] /= cardViewVer)
    /\ IF BugSkipGenCheckOnWrite /\ clientGen[s] /= contentGen
       THEN crossGenLeakCount' = IF crossGenLeakCount < 2 THEN crossGenLeakCount + 1 ELSE 2
       ELSE crossGenLeakCount' = crossGenLeakCount
    /\ UNCHANGED <<contentGen, transitioning, deviceRole, claimEpoch, online, disconnectCount,
                   cardViewVer, clientGen, clientEpoch, clientViewVer,
                   ballots, submissions, voteAggCount>>

\* 合法客户端通过乐观锁更新全桌共享线索卡状态（cardViewVer + 1）
UpdateCardViewOptimistic(s) ==
    /\ ~transitioning
    /\ online[s]
    /\ deviceRole[s] /= None
    /\ clientGen[s] = contentGen
    /\ clientEpoch[s] = claimEpoch[s]
    /\ clientViewVer[s] = cardViewVer
    /\ cardViewVer < MaxViewVer
    /\ cardViewVer' = cardViewVer + 1
    /\ clientViewVer' = [clientViewVer EXCEPT ![s] = cardViewVer + 1]
    /\ UNCHANGED <<contentGen, transitioning, deviceRole, claimEpoch, online, disconnectCount,
                   clientGen, clientEpoch, ballots, submissions, voteAggCount, crossGenLeakCount>>

\* 单席中途掉线（最多同时 1 席离线，模拟真实局域网单平板休眠/断连）
DisconnectSeat(s) ==
    /\ online[s]
    /\ Cardinality(OfflineSeats) = 0
    /\ disconnectCount < 1
    /\ online' = [online EXCEPT ![s] = FALSE]
    /\ disconnectCount' = disconnectCount + 1
    /\ UNCHANGED <<contentGen, transitioning, deviceRole, claimEpoch,
                   cardViewVer, clientGen, clientEpoch, clientViewVer,
                   ballots, submissions, voteAggCount, crossGenLeakCount>>

\* 掉线席位重连
ReconnectSeat(s) ==
    /\ ~online[s]
    /\ online' = [online EXCEPT ![s] = TRUE]
    /\ UNCHANGED <<contentGen, transitioning, deviceRole, claimEpoch, disconnectCount,
                   cardViewVer, clientGen, clientEpoch, clientViewVer,
                   ballots, submissions, voteAggCount, crossGenLeakCount>>

\* 在线且同步后的席位投票：单席离线时其余在线席位不得被阻塞
CastBallot(s) ==
    /\ ~transitioning
    /\ online[s]
    /\ deviceRole[s] /= None
    /\ clientGen[s] = contentGen
    /\ clientEpoch[s] = claimEpoch[s]
    /\ ~ballots[deviceRole[s]]
    /\ IF BugOfflineSeatBlocksTable THEN OfflineSeats = {} ELSE TRUE
    /\ ballots' = [ballots EXCEPT ![deviceRole[s]] = TRUE]
    /\ UNCHANGED <<contentGen, transitioning, deviceRole, claimEpoch, online, disconnectCount,
                   cardViewVer, clientGen, clientEpoch, clientViewVer,
                   submissions, voteAggCount, crossGenLeakCount>>

\* 在线且同步后的席位提交私密提交：单席离线时其余在线席位不得被阻塞
SubmitSecret(s) ==
    /\ ~transitioning
    /\ online[s]
    /\ deviceRole[s] /= None
    /\ clientGen[s] = contentGen
    /\ clientEpoch[s] = claimEpoch[s]
    /\ ~submissions[deviceRole[s]]
    /\ IF BugOfflineSeatBlocksTable THEN OfflineSeats = {} ELSE TRUE
    /\ submissions' = [submissions EXCEPT ![deviceRole[s]] = TRUE]
    /\ UNCHANGED <<contentGen, transitioning, deviceRole, claimEpoch, online, disconnectCount,
                   cardViewVer, clientGen, clientEpoch, clientViewVer,
                   ballots, voteAggCount, crossGenLeakCount>>

\* 投齐后自动汇总：每局至多触发 1 次（除非开启 BugDoubleVoteAggregation）
AggregateVotes ==
    /\ ~transitioning
    /\ \A r \in Roles : ballots[r]
    /\ IF BugDoubleVoteAggregation THEN voteAggCount < 2 ELSE voteAggCount = 0
    /\ voteAggCount' = voteAggCount + 1
    /\ UNCHANGED <<contentGen, transitioning, deviceRole, claimEpoch, online, disconnectCount,
                   cardViewVer, clientGen, clientEpoch, clientViewVer,
                   ballots, submissions, crossGenLeakCount>>

Next ==
    \/ BeginGenerationSwitch
    \/ CompleteGenerationSwitch
    \/ \E s \in Seats :
         \/ SyncClient(s)
         \/ \E r \in Roles : ClaimRole(s, r)
         \/ StaleOrCrossGenWriteAttempt(s)
         \/ UpdateCardViewOptimistic(s)
         \/ DisconnectSeat(s)
         \/ ReconnectSeat(s)
         \/ CastBallot(s)
         \/ SubmitSecret(s)
    \/ AggregateVotes

Spec ==
    Init /\ [][Next]_vars
    /\ WF_vars(CompleteGenerationSwitch)
    /\ \A s \in Seats :
         /\ WF_vars(SyncClient(s))
         /\ WF_vars(\E r \in Roles : ClaimRole(s, r))
         /\ WF_vars(CastBallot(s))
         /\ WF_vars(SubmitSecret(s))
    /\ WF_vars(AggregateVotes)

Symmetry == Permutations(Seats) \cup Permutations(Roles)

-----------------------------------------------------------------------------
(* 核心隐式不变量：3 条 Safety + 2 条 Liveness *)

\* Safety-1：跨局与切局窗口写隔离（旧 ContentGeneration / 过期身份绝不穿透污染新局）
NoCrossGenerationLeak ==
    crossGenLeakCount = 0

\* Safety-2：角色认领绝对互斥（任意两台设备不得同时占有同一角色）
RoleClaimExclusive ==
    \A s1, s2 \in Seats : (s1 /= s2 /\ deviceRole[s1] /= None) => deviceRole[s1] /= deviceRole[s2]

\* Safety-3：单代次匿名投票汇总至多提交 1 次（且单席离线互斥不变）
VoteAggregatedAtMostOnce ==
    voteAggCount <= 1 /\ Cardinality(OfflineSeats) <= 1

\* Liveness-1：单席掉线不阻塞其余在线席位完成认领、投票与私密提交
OnlineSeatsProgressWhileOneOffline ==
    \A off \in Seats :
        (contentGen = MaxGen /\ ~transitioning /\ ~online[off])
        ~> ((\A s \in Seats \ {off} : deviceRole[s] /= None /\ ballots[deviceRole[s]] /\ submissions[deviceRole[s]])
            \/ online[off])

\* Liveness-2：全员在线且稳定于最终代次时终能投齐并完成单次汇总
EventualVoteAggregationWhenAllOnline ==
    (contentGen = MaxGen /\ ~transitioning /\ OfflineSeats = {})
    ~> (voteAggCount = 1 \/ OfflineSeats /= {})

=============================================================================
