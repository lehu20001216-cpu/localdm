---
name: verify-tablet-admins
description: 改平板管理员授权（TabletSpikeState 里的 TryGrantFirstAdmin、SetDeviceAdmin、SetRoleAdmin、ClearAdmins、SaveAdmins、LoadAdmins，或 _adminPersistenceGate / _claimGate 的加锁方式）之后，用 TLA+ 模型检查所有并发交错下：撤销不会因重启复活、文件和内存一致、写盘不占 _claimGate、自动管理员最多一个。改到这些代码、或审查改了它们的分支时使用。
---

# 平板管理员授权的形式化检查

## 守的是什么

| 承诺（不变式） | 一句话 | 坏了伤到谁 |
|---|---|---|
| `RevocationSurvivesRestart` | 撤销返回成功后，那台平板不会因电脑端重启又变回管理员 | 被撤掉的玩家重启后又能推进环节、选剧本 |
| `FileMatchesMemoryWhenIdle` | 所有请求都返回后，`admins` 文件和内存名单一样 | 重启后授权凭空多出或丢失 |
| `NoDiskWriteUnderClaimGate` | 写管理员文件时不持 `_claimGate` | 慢磁盘卡住所有平板的心跳、认领（平板掉线的老根因） |
| `AtMostOneAutoAdmin` | 几台平板同时加入，自动指定的管理员最多一个（ADR 0017） | 出现多个没人授权的管理员 |

模型：`verification/tablet-admins/TabletAdmins.tla`。一个动作对应代码里同一把锁内连续执行的一段。

## 覆盖范围（同步提交：`8b574f9`）

在 `8b574f9` 复核过：模型描述的就是这些代码。复核办法是 `git diff --stat fb0cd6d..8b574f9 -- src/` 为空——从上一个同步点 `fb0cd6d` 到当前 HEAD，`src/` 一行没改（最后一个改 `TabletSpikeState.cs` 的提交是 `77607b4`，早于 `fb0cd6d`），所以这一次不需要改模型，只是把同步提交前移了。

下次复核先用这条把范围缩小：

```powershell
git log --oneline 8b574f9..HEAD -- src/LocalDm.Tablet/ src/LocalDm.App/PcUi/PcShellCommandRouter.cs src/LocalDm.App/ViewModels/TabletJoinViewModel.cs src/LocalDm.App/TabletAdministrationBridge.cs
```

- `src/LocalDm.Tablet/TabletSpikeState.cs`
  - 字段 `_adminCredentials`、`_adminPersistenceGate`、`_claimGate`
  - `TryGrantFirstAdmin`（模型 `op = "first"`）
  - `SetDeviceAdmin`、`SetRoleAdmin`（`"grant"` / `"revoke"`）
  - `ClearAdmins`（`"clear"`）
  - `SaveAdmins`（动作 `Write`：先写临时文件再 `File.Move` 覆盖，吞掉 IO 异常）
  - `LoadAdmins`（动作 `Restart`）
  - `IsAdmin`（只读，只拿 `_claimGate`）
- 改 `_adminCredentials` 的地方只有上面这几个方法和构造时的 `LoadAdmins`。新增任何写入点，都必须进模型。

调用方（只转发，不在模型里）：
- `src/LocalDm.App/PcUi/PcShellCommandRouter.cs`（`grant-admin` / `revoke-admin` / `clear-admins`）
- `src/LocalDm.App/ViewModels/TabletJoinViewModel.cs`
- `src/LocalDm.App/TabletAdministrationBridge.cs`

## 什么时候要跑

先看这次改动碰没碰覆盖范围：

```powershell
git diff --stat 8b574f9 -- src/LocalDm.Tablet/TabletSpikeState.cs
git diff 8b574f9 -- src/LocalDm.Tablet/TabletSpikeState.cs | Select-String '_adminCredentials|_adminPersistenceGate|SaveAdmins|LoadAdmins|AdminCount|TryGrantFirstAdmin|SetDeviceAdmin|SetRoleAdmin|ClearAdmins|IsAdmin'
```

有命中就逐段读 diff，对照下面「代码形状 → 模型」。只改了日志文字、改了别的方法，就不用跑。

## 怎么跑

在仓库根目录：

```powershell
pwsh -File verification/tablet-admins/run.ps1                     # 正常模型，必须「通过」
pwsh -File verification/tablet-admins/run.ps1 -Broken all         # 三个改坏变体，每个都必须「违反」
pwsh -File verification/tablet-admins/run.ps1 -Broken WriteCanFail # 已知发现：两条后果都必须「违反」
```

- 工具：TLC 1.8.0（`tla2tools.jar`，sha256 写在 `run.ps1` 里）。放在主仓库 `.tools/tla/`，缺了会自动下载，要 Java 17（本机 `C:\Program Files\Zulu\zulu-17`）。
- 规模：3 台平板 × 3 个并发请求，外加任意时刻的电脑端重启。约 3.4 万个状态，几秒跑完。
- `-Broken all` 里有一个变体没报「违反」，就说明检查失效了，先修模型，别信「通过」。

**读结果一律用 `/statechart` 技能**：违反时它把最短反例讲成一步步的话，通过时它画出状态之间怎么走。别直接啃 TLC 的原始输出。

## 代码形状 → 模型

| 代码里 | 模型里 |
|---|---|
| `lock (_adminPersistenceGate)` 包住「改名单 + `SaveAdmins`」 | `TakeP` … `Write` … `RelP`；`gateP` |
| 内层 `lock (_claimGate) { 检查; 改 _adminCredentials; 拍快照 }` | 一个动作 `Mutate`（整段原子） |
| `lock (_claimGate)` 里 `return false` | `Mutate` 的失败分支：不写盘，直接到 `relP` |
| `SaveAdmins(snapshot)` 在 `_claimGate` 外、`_adminPersistenceGate` 内 | `RelC` → `Write` |
| `SaveAdmins` 失败只记日志 | 常量 `WriteCanFail` |
| 电脑端重启后构造函数 `LoadAdmins()` | `Restart`：在途请求全丢，`mem := file` |

## 改动之后怎么判断

1. **改动正好是某个改坏变体**：用 `-Broken <名字>` 看后果，这就是 bug，要改代码。
   - `BugSaveAfterGate`：`SaveAdmins` 挪出 `_adminPersistenceGate`
   - `BugSaveUnderClaim`：`SaveAdmins` 挪进 `_claimGate`
   - `BugFirstCheckOutsideGate`：`TryGrantFirstAdmin` 在进 `_adminPersistenceGate` 前用 `AdminCount` 判断
2. **改动是有意的新设计**（比如换锁、加写入点、改成异步写盘）：先改模型，让每个动作仍对应一段不可分的代码，再跑。
   - 跑出违反时，先用 `/statechart` 把反例翻成代码步骤，到真实代码里逐步对一遍。
   - 代码确实能走出这条路径，就是真 bug。走不出来，是模型多放了一种代码里不存在的交错，这才是建模错误，修模型。
   - 不许为了通过而删不变式或收紧前提。
3. 确认模型描述的就是新代码后，再把上面的同步提交改成新的提交号（本次从 `fb0cd6d` 前移到 `8b574f9`），`-Broken all` 和 `-Broken WriteCanFail` 也要重跑一遍。

## 已知发现（未修）

`-Broken WriteCanFail` 用两份配置分别找反例（`FileMatchesMemoryWhenIdle` 排在 cfg 前面，会把第一条挡住，所以撤销那条要用不带该不变式的配置跑），两条都必须报「违反」，报不出来就说明代码或模型变了、脚本会退非零并提示：

1. **撤销重启后复活**（`RevocationSurvivesRestart`，反例 13 个状态：Call→TakeP→Mutate→RelC→Write→RelP 跑两轮，授权那轮写盘成功、撤销那轮写盘失败；46,336 个状态生成 / 10,700 去重）：d1 是管理员，文件里也有 d1；电脑端点「撤销」，`SaveAdmins` 写盘失败（被占用、没权限），只记日志「保存平板管理员授权失败」，`SetDeviceAdmin` 仍返回 true，界面显示已撤销；电脑端重启，`LoadAdmins` 读回旧文件，d1 又成了管理员。
2. **文件与内存不一致**（`FileMatchesMemoryWhenIdle`，反例 7 个状态：Call(`first`)→TakeP→Mutate→RelC→Write 写盘失败→RelP；3,891 个状态生成 / 948 去重）：授权时写盘失败，内存里多了管理员、文件里没有，重启后授权丢失。

要修，就让 `SaveAdmins` 把失败往外报（返回 false，或回滚内存），修好后把 `WriteCanFail` 并进 `TabletAdmins.cfg` 正常配置，并把 `-Broken WriteCanFail` 这条模式改成「并入正常配置后仍应通过」。

## 不覆盖的

- 平板端用 `isAdmin` 显示什么、PC 界面按钮，以及 `IsAdministrativeIdentityCurrent` 的身份校验细节（模型里只是「可能失败」）。
- 在线判断（45 秒 `PresenceTimeout`）：抽象成「可能失败」。
- 磁盘写到一半断电：模型按 `File.Move` 覆盖是原子的来算。
- 专属卡授权 `_cardGrants` / `SaveGrants`：同样的两把锁写法，但没进这个模型。
- 超过 3 台平板、3 个并发请求的情况。
