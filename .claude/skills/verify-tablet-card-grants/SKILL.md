---
name: verify-tablet-card-grants
description: 改平板专属卡授权（TabletSpikeState 里的 SetCardGrant、HasCardGrant、SetSessionStarted、SaveGrants、ReadGrants、ForgetGrants、ResetAll、SyncSessionLocked，或 _cardGrants / _grantPersistenceGate / _claimGate / ContentGeneration）之后，用 TLA+ 模型检查所有并发交错、重开与换代下：撤销不因重启复活、换局/关局不串授权、磁盘读写不占 _claimGate、内容换代不混入旧授权。改到这些代码、或审查改了它们的分支时使用。
---

# 平板专属卡授权的形式化检查

## 守的是什么

| 承诺（不变式） | 一句话 | 坏了伤到谁 |
|---|---|---|
| `RevocationSurvivesRestart` | 撤销授权返回成功后，软件重启或重新开始同一局，被撤销的卡不会复活 | 被收回专属卡的玩家重启后又能看见本不该看的卡 |
| `NoCrossSessionGrantLeak` | 换局（另一 `sessionId`）或关局（`SetSessionStarted(s, false)`）后，上一局的授权不会被读回到新局 | 新开一局的玩家直接看到上一局才授权过的专属卡 |
| `NoDiskWriteUnderClaimGate` | 读、写、删专属卡授权文件（`SaveGrants` / `ReadGrants` / `ForgetGrants`）时不持 `_claimGate` | 慢磁盘卡住所有平板的心跳、认领与看卡，导致全桌断线 |
| `FileMatchesMemoryWhenIdle` | 所有请求返回且未切局/换代时，已开始对局的磁盘文件与内存 `_cardGrants` 一致 | 重启后已发授权凭空丢失或已撤授权重新出现 |
| `NoStaleGenerationGrants` | 内容换代（`ResetAll` 使 `ContentGeneration` 递增）后，旧代次的授权不会混进新代次内存 | 换内容或同存档 ID 重开后，旧代次的专属卡授权串进新局 |

模型：[`verification/tablet-card-grants/TabletCardGrants.tla`](../../../verification/tablet-card-grants/TabletCardGrants.tla)。一个动作对应代码里同一把锁内连续执行的一段（或无锁磁盘 I/O 段）。

## 覆盖范围（同步提交：`8b574f9`）

在 `8b574f9` 复核过：模型描述的就是这些代码。复核办法是 `git diff --stat fb0cd6d..8b574f9 -- src/` 为空——从上一个同步点 `fb0cd6d` 到当前 HEAD，`src/` 一行没改（最后一个改 `TabletSpikeState.cs` 的提交是 `77607b4`，早于 `fb0cd6d`），所以这一次不需要改模型，只是把同步提交前移了。下面引用的行号已逐个对过当前文件。

下次复核先用这条把范围缩小：

```powershell
git log --oneline 8b574f9..HEAD -- src/LocalDm.Tablet/ src/LocalDm.App/ViewModels/TabletJoinViewModel.cs
```

- `src/LocalDm.Tablet/TabletSpikeState.cs`
  - 字段 `_cardGrants`、`_grantPersistenceGate`、`_claimGate`、`_activeSessionId`、`_startedSessionId`、`_contentGeneration`
  - `ContentGeneration`（L87）
  - `ResetAll`（L192-211，仅持 `_claimGate`）
  - `SetCardGrant`（L220-260，`op = "grant" | "revoke"`）
  - `HasCardGrant`（L262-280，只读，仅持 `_claimGate`）
  - `SetSessionStarted`（L290-327，`op = "start" | "stop"`）
  - `ReadGrants`（L332-345，动作 `DiskRead`）
  - `SaveGrants`（L347-360，动作 `DiskWrite`：临时文件 + `File.Move` 覆盖，吞掉 IO 异常）
  - `ForgetGrants`（L362-381，动作 `DiskForget`：比对 `SessionId` 后 `File.Delete`，吞掉 IO 异常）
  - `SyncSession` / `SyncSessionLocked`（L853-886，动作 `SyncSessionExt`）
- 另只读消费 `_cardGrants` 的方法（均仅持 `_claimGate`）：`CardsForSession`（L383）、`CanReadCard`（L401）、`TryUpdateCardView`（L969）、`TryGetCardImage`（L1018）。新增任何写入 `_cardGrants` 或持久化点，都必须进模型。

调用方（只转发，不在模型里）：
- `src/LocalDm.App/ViewModels/TabletJoinViewModel.cs`（`SetCardGrant`、`HasCardGrant`、`_content.Set`）
- `src/LocalDm.Tablet/TabletWebHost.cs`（L732 `SetSessionStarted`）

## 什么时候要跑

先看这次改动碰没碰覆盖范围：

```powershell
git diff --stat 8b574f9 -- src/LocalDm.Tablet/TabletSpikeState.cs
git diff 8b574f9 -- src/LocalDm.Tablet/TabletSpikeState.cs | Select-String '_cardGrants|_grantPersistenceGate|_claimGate|SetCardGrant|HasCardGrant|SetSessionStarted|SaveGrants|ReadGrants|ForgetGrants|ContentGeneration|ResetAll|SyncSession'
```

有命中就逐段读 diff，对照下面「代码形状 → 模型」。只改了日志文字或无关方法，就不用跑。

## 怎么跑

在仓库根目录：

```powershell
pwsh -File verification/tablet-card-grants/run.ps1                     # 正常模型（含已知发现 NoStaleGenerationGrants；其余 4 条须全量通过）
pwsh -File verification/tablet-card-grants/run.ps1 -Broken all         # 四个改坏变体逐个跑，每个都必须「违反」
pwsh -File verification/tablet-card-grants/run.ps1 -Broken WriteCanFail # 已知发现：必须「违反」
pwsh -File verification/tablet-card-grants/run.ps1 -FixPreview         # 评估还没落地的修法能不能满足全部 5 条
```

- 工具：TLC 1.8.0（`tla2tools-1.8.0.jar`，sha256 `DF7CEF5D37BCCA879817424C001696E07FD094D68A72690449AF3045FD972469`，放在主仓库 `.tools/tla/`，Java 17）。
- 规模：2 张专属卡 × 2 个对局 × 2 个并发线程，含 `ContentGeneration` 换代、外部 `SyncSession` 与电脑端重启。完整核心检查约 521.9 万生成状态（73.2 万去重状态），约 8 秒跑完。
- `-Broken all` 里只要有一个变体报「通过」，就说明模型检查失效，先修模型，别信结果。

**读结果一律用 `/statechart` 技能**：违反时它把最短反例讲成一步步的话，通过时它画出状态之间怎么走。别直接啃 TLC 的原始输出。

## 代码形状 → 模型

| 代码里 | 模型里 |
|---|---|
| `lock (_grantPersistenceGate)` 包住 `SetCardGrant` 与 `SetSessionStarted` | `TakeP` … `RelP`；锁变量 `gateP` |
| `SetCardGrant` 内层 `lock (_claimGate)` 校验、改 `_cardGrants`、拍 `SavedGrants` 快照（L230-255） | 原子动作 `MutateGrant` |
| `SetCardGrant` 返回 `false`（L246, L252） | `MutateGrant` 失败分支：不写盘，直接到 `relP` |
| `SaveGrants(saved)` 在 `_claimGate` 外、`_grantPersistenceGate` 内（L256） | `RelC` → `DiskWrite` |
| `SetSessionStarted` 内层 `lock (_claimGate)` 同步会话、切 `_startedSessionId`、捕获 `ContentGeneration`（L297-311） | 原子动作 `EnterSessionStartedC` |
| `ReadGrants(sessionId)`（L315, L332-345）与回锁校验 `generation == ContentGeneration && _activeSessionId == sessionId && _startedSessionId == sessionId`（L316-322） | `DiskRead` → `ReadCommitC` |
| `ForgetGrants(sessionId)`（L324, L362-381） | `DiskForget` |
| `SaveGrants` / `ForgetGrants` 吞掉 IO 异常只记日志 | 常量 `WriteCanFail` |
| `SwitchableTabletContent.Changed` 触发 `ResetAll()`（L192-211，仅持 `_claimGate`） | `ResetAll`（`gen` 加一、清 `_cardGrants`、`activeSess`/`startedSess` 置空；不动磁盘） |
| 修法候选：换代时清盘、并持 `_grantPersistenceGate` | 常量 `ResetAllClearsDisk` / `ResetAllTakesGrantGate`（默认 FALSE = 当前代码，只给 `-FixPreview` 用） |
| 外部轮询调用 `SyncSession` / `SyncSessionLocked`（L853-886，仅持 `_claimGate`） | `SyncSessionExt` |
| 电脑端重启，内存清空、重开后靠 `SetSessionStarted` 读盘 | `Restart` |

## 改动之后怎么判断

1. **改动正好命中某个改坏变体**：用 `-Broken <名字>` 确认后果，按真实 bug 修复代码：
   - `BugSaveAfterGate`：`SaveGrants` 被挪出 `_grantPersistenceGate`
   - `BugSaveUnderClaim`：`SaveGrants` 被挪进 `_claimGate`
   - `BugReadIgnoresSession`：`ReadGrants` 漏掉 `saved?.SessionId == sessionId` 校验
   - `BugSkipForgetOnStop`：`SetSessionStarted(..., false, ...)` 漏掉 `ForgetGrants(sessionId)`
2. **改动是有意的新设计**（例如让 `SavedGrants` 带上 `ContentGeneration`、在 `ResetAll` 清盘、或改动锁边界）：先同步修改 `TabletCardGrants.tla` 使每个动作仍对应一段不可分的代码，再重跑。
   - 若跑出违反，先用 `/statechart` 把最短反例翻译成代码步骤，逐行对照真实代码。
   - 真实代码能走出这条路径就是真 bug；走不出来说明模型放行了代码里不存在的交错（建模错误），修正模型约束。
   - 严禁通过删除不变式或收紧前置条件来让模型强行通过。
3. 确认模型与新代码一致后，将本文件「同步提交」更新为新提交号（本次从 `fb0cd6d` 前移到 `8b574f9`），并重跑 `run.ps1`、`run.ps1 -Broken all`、`run.ps1 -Broken WriteCanFail`。

## 已知发现（未修）

两个模式都会断言「必须报违反」：报不出来就说明代码已修或模型被改松，脚本退非零并提示更新技能。

### 发现 1：当前正常代码违反 `NoStaleGenerationGrants`（反例深度 20，48,665 个状态生成 / 7,988 去重）

`SavedGrants` 记录（L330）只保存了 `SessionId` 与 `Grants`，未保存 `ContentGeneration`；同时 `ResetAll`（L192-211）只清除了内存 `_cardGrants` 并递增 `_contentGeneration`，既没有调用 `ForgetGrants`，也没有持有 `_grantPersistenceGate`。最短反例步骤：

1. 对局 `s1` 调用 `SetSessionStarted("s1", true, "s1")` 启动，此时 `ContentGeneration = 0`；
2. 调用 `SetCardGrant(card, role, true)` 授权成功，`SaveGrants` 将 `{ SessionId: "s1", Grants: [card] }` 写入磁盘；
3. 内容换代触发 `SwitchableTabletContent.Changed` → `ResetAll()`：`ContentGeneration` 递增为 `1`，内存 `_cardGrants.Clear()`、`_activeSessionId = null`、`_startedSessionId = null`，但磁盘文件仍保留；
4. 新一代次仍沿用同一存档 `s1` 启动（`TabletSpikeState.cs` L84 注释明确存在同存档 ID 重开路径），调用 `SetSessionStarted("s1", true, "s1")`：`ReadGrants("s1")` 从磁盘读回第 0 代的授权，此时 L318 校验 `generation == ContentGeneration`（`1 == 1`）为真，旧代次的 `card` 被重新加回第 1 代的 `_cardGrants`。

（此外，若步骤 2 的 `SetCardGrant` 在刚释放 `_claimGate`、尚未执行 L256 `SaveGrants` 时并发插入步骤 3 的 `ResetAll()`，旧代次快照也会在换代后覆写磁盘。）

### 发现 2：`-Broken WriteCanFail` 报 `RevocationSurvivesRestart` 违反（反例 19 个状态、49,128 个状态生成 / 8,598 去重）

1. 对局 `s1` 已授权并落盘 `g1`；
2. 电脑端调用 `SetCardGrant(card, role, false)` 撤销，内存移除 `g1`，但 `SaveGrants` 写盘触发 `IOException` 或 `UnauthorizedAccessException`（L356-359 仅记日志），方法仍返回 `true`；
3. 电脑端重启后重新 `SetSessionStarted("s1", true, "s1")`，`ReadGrants` 读回旧文件，已撤销的专属卡在重启后复活。

（同类问题也发生在 `ForgetGrants` 删盘失败时。）要修复两处问题，需在 `SavedGrants` 纳入代次或 `ResetAll` 串行清盘，并让磁盘写入失败外显或回滚内存；修好后应重新运行确认 `NoStaleGenerationGrants` 与 `WriteCanFail` 均转绿。

## 已知局限

- **`BugSkipGenCheckOnRead` 抓不到**（实测：置 TRUE 后 5 条承诺全部通过，5,219,384 个状态生成 / 732,160 去重）。也就是说模型守不了 `SetSessionStarted` 里 `generation == ContentGeneration` 这句复查。原因：读盘整段都在 `_grantPersistenceGate` 内，唯一能把它变成旧代次数据的 `ResetAll` 本身违反 `NoStaleGenerationGrants`，反例已先撞在那条上，这句复查的贡献被掩盖；把线程加到 3 个（`Grants={g1}, Sessions={s1}, Threads={t1,t2,t3}`）并同时开启修法（`-FixPreview`）后重跑，去掉复查仍然全绿——说明在「ResetAll 与授权锁串行」的修法下这句是冗余防御，只能靠 code review 守。这个开关留在模型里只为记录意图，**不能**当作「删掉这句会被抓到」的证据。
- 写盘失败的两个已知发现都只用一个常量 `WriteCanFail` 描述「可能失败」，不区分「被占用一下」与「永远写不进去」（例如 `_grantStorePath` 为 null 时 `SaveGrants` 直接返回）：两种在模型里都是 file 不变，结果等价。

## 修法预览（`-FixPreview`，未落地）

在模型里加了两个常量描述一种候选修法：`ResetAllClearsDisk`（换代时清掉授权文件）与 `ResetAllTakesGrantGate`（`ResetAll` 也持 `_grantPersistenceGate`，与 `SaveGrants` / `ForgetGrants` 串行）。两个都关 = 当前代码。实测：

- 只开「清盘」不够——写盘与换代并发仍会让旧代次快照在换代后覆写磁盘，`NoStaleGenerationGrants` 仍违反（反例 19 个状态、49,133 个状态生成 / 8,037 去重）；
- 两个都开：5 条承诺全部通过（3,184,261 个状态生成 / 475,899 去重）。

所以真正落地时应同时做「换代清盘 + 与授权锁串行」（或把 `ContentGeneration` 写进 `SavedGrants` 一起比对）。修好代码后把 `-FixPreview` 的配置并进正常模型，并把发现 1 从「已知发现」移出。

## 不覆盖的

- 真实包目前卡面全公开（L305-307 `hasGrants` 为 `false` 时跳过读写盘）；模型按 `hasGrants = true`（合成内容与扩展实现）验证持久化契约。
- `SetCardGrant` 内部关于角色是否在线/是否认领/是否指定接收角色的业务校验，模型抽象为非确定性返回 `false`。
- `TabletWebHost.cs` L732 调用 `SetSessionStarted` 时外层还经过 `InvokeWithAuthoritativeSessionAsync`（WPF Dispatcher）；模型仅验证 `TabletSpikeState` 自身 `_grantPersistenceGate` 与 `_claimGate` 两把锁。
- 磁盘写到一半断电（模型按 `File.Move` 临时文件覆盖为原子操作）。
- 超过 2 张专属卡、2 个对局、2 个并发线程的规模。
