# 派活单（P0-2）：通用结构化提案协议（Mixed-Initiative HostProposal）

- **派给**：ChatGPT（远端开发）
- **日期**：2026-12-01
- **基线分支与 SHA**：`main` · `725f73b`（`725f73b799b0a8f218960baa9003c12992463f6f`）
- **目标分支**：`feat/dm-p0-structured-proposals`

---

## 一、任务目标与核心问题

当前 `CorrectionProposal` 仅支持 2 种无参纠错标签（`回到上一环节` / `重新录入票数`），AI 主持人无法向操作者结构化提议“推进到下一环节”“发放指定材料组”“开启倒计时”。
本批将 `CorrectionProposal` 演进为通用结构化提案协议 `HostProposal`，同时保持所有既有接口与乐观锁确认流 100% 向后兼容。

---

## 二、改动范围白名单与禁区

### 允许修改 / 新增的文件
- `src/LocalDm.Core/Hosting/CorrectionProposal.cs`（兼容保留 `CorrectionProposal`，新增 `HostProposal` / `HostProposalKind`）
- `src/LocalDm.Core/Hosting/HostNarration.cs`（仅扩展系统提示词中的提案标签格式说明，**严禁改动既有行为规则句子**）
- `src/LocalDm.App/ViewModels/SessionViewModel.cs`（如需公开 `AdvanceAsync` / 按 ID 发放指定材料的公开方法）
- `src/LocalDm.App/ViewModels/HostViewModel.cs`（统一提案确认条绑定，接入 `_pendingRevision` 乐观锁与 `CommandDispatcher`）
- `tests/LocalDm.Tests/CorrectionProposalTests.cs`
- `tests/LocalDm.Tests/HostConversationTests.cs`（仅当提案提示词或相关调用需要同步时）
- 新增 `tests/LocalDm.Tests/HostProposalProtocolTests.cs`

### 只读 / 严禁修改
- `stories/`、`.appdata/`、`.local/`（严禁读取、引用或提交任何剧本正文、卡面或真相）
- `.chatgpt-review.json`、`.github/workflows/`、`.githooks/`（触碰即 P1 打回）
- `apps/`、`src/LocalDm.Core/Game/GameEngine.cs`、`StreamingSentenceSplitter.cs`、`TtsSpokenText.cs`
- `HostNarrationFullContextTests.cs`、`HostNarrationSecretTests.cs`、`HostUncertaintyTests.cs`（保持全量上下文与既有断言 100% 通过）

---

## 三、核心设计与不可破坏不变量

### 1. 模型零直接写权限与向后兼容
- 保留 `CorrectionKind`、`CorrectionProposal.RevertTag`、`CorrectionProposal.CorrectVoteTag`、`CorrectionProposal.Extract(string)` 全部现有签名与行为，`CorrectionProposalTests` 必须 100% 原样通过。
- 新增 `HostProposalKind`（`RevertPhase`、`CorrectVote`、`AdvancePhase`、`ReleaseMaterial`、`StartCountdown`）与 `HostProposal(HostProposalKind Kind, string? MaterialId = null, int? Minutes = null)`，以及 `HostProposal.Extract(string reply)`：
  - 只认**单独一行**、整行匹配的写法（句子中间出现不算）；提取后该行从正文移除，不上屏、不进记忆。
  - 支持的 5 种整行标记：
    1. `〔提议：回到上一环节〕`
    2. `〔提议：重新录入票数〕`
    3. `〔提议：推进环节〕`
    4. `〔提议：发放材料|id=<materialId>〕`（`materialId` 须非空且不含空白/分隔符）
    5. `〔提议：倒计时|分钟=<minutes>〕`（`minutes` 须为 `1..120` 的正整数）

### 2. 参数校验与静默降级
- **揭秘后禁止退回**：当处于揭秘态（`Revealed` / 非 `Playing`）时，`RevertPhase` 提案不得进入可确认态。
- **材料归属校验**：`ReleaseMaterial` 必须校验 `materialId` 属于当前会话的待发放材料（`PendingMaterials`）且当前阶段允许发放材料；不属于当前阶段或已发放的 `materialId` 静默丢弃（不抛异常、不弹窗）。
- **非法参数静默丢弃**：格式错误、空 `id`、越界 `minutes`（`<= 0` 或 `> 120`）在解析阶段静默丢弃，不打断正常文字回复。

### 3. 乐观锁确认流（`HostViewModel.cs`）
- 提案必须经操作者点击确认按钮执行，**绝不能绕过确认流直接改 `Session`**。
- 继续沿用 `_pendingRevision` 乐观锁：一旦 `_session.Revision != _pendingRevision`（例如操作者已手动切了环节），待确认提案自动作废、安全拒绝，绝不误操作新阶段。
- 维持 `HasPendingCorrection`、`PendingCorrectionText`、`PendingCorrectionId`、`ConfirmCorrectionCommand` 等绑定属性兼容，PC UI 无需大改即可直接展示 5 类提案文本并确认执行。
- `StartCountdown` 确认后在 `HostViewModel` 维护轻量本地倒计时状态与提示（使用 `DispatcherTimer` 或可测试的时间抽象，不阻塞对局或语音）。

### 4. `HostNarration.cs` 保护要求
- `HostNarrationFullContextTests.Fixed_prompt_keeps_the_conduct_rules_that_came_out_of_acceptance` 逐字断言了多条既有约束（包含「这条例外优先于本条下面的所有限制」「说明改不了，再告诉对方现在能做什么」等），**严禁修改或删除任何既有行为规则文本**；仅在提案格式说明处增补新提案标记示例，且保持全量上下文不变。

---

## 四、可观察验收标准

1. **新增 `tests/LocalDm.Tests/HostProposalProtocolTests.cs`**：
   - 覆盖 5 类提案的合法整行解析与正文剥离（句子中间出现不解析）；
   - 覆盖非法参数（空 `id`、越界分钟数 `0` / `-5` / `999`、未知动作名）静默丢弃；
   - 覆盖状态校验：揭秘后禁止 `RevertPhase`、`ReleaseMaterial` 对非当前阶段/不存在的 `materialId` 拒绝执行；
   - 覆盖乐观锁冲突：`_session.Revision` 变化（与 `_pendingRevision` 不一致）时安全拒绝执行并清空待确认提案。
2. **既有测试与检查全绿**：
   - `.chatgpt-review.json` 全部 checks（`dotnet build`、`LocalDm.Tests`、`LocalDm.UiTests`、Flutter 检查）一次全绿；
   - 不删除或跳过任何既有测试；提交信息使用中文。

---

## 环境前提
- 你不能编译、不能跑测试。下面每一处都要做静态自查，做不到的写进交回说明的「没能验证」。
- 从 main 的 725f73b 拉分支；交回时写明你基于哪个 SHA。

## 静态自查清单（交回前逐条做，在说明里逐条打勾或写「没做到」）
1. 依赖：改了 apps/*/package.json，必须同时改 package-lock.json 里对应条目（版本、resolved、integrity）。
   改不了就不要加依赖，在说明里写「需要 Claude 补 lock：包名@版本」。
2. 联合类型和对照表：新增或引用 IconName、事件名之类的字面量时，rg 出类型定义和所有 Record<…> 对照表，
   确认表里每个值都在类型里、类型里每个成员都在表里。
3. .NET：仓库开了 TreatWarningsAsErrors，xUnit 分析器的警告就是编译错误。常见几条：
   Assert.Single(集合, 条件) 不要写成 Assert.Single(集合.Where(…))（xUnit2031）；
   集合判空用 Assert.Empty / Assert.NotEmpty；不在测试里 .Result / .Wait()。
4. 签名：用到的每个已有类型、方法、组件，先 rg 出定义核对参数；改了签名，rg 出全部调用方（含 tests/）一起改。
5. 自己写的测试，逐条核对它断言的值在代码里是否真的成立。

## 交回说明必须包含
- 分支 HEAD、每个提交的 SHA 和文件
- 静态自查 1–5 的结果
- 没能验证的东西（逐条写，没跑过的不许写成通过）
- 最没把握的 3 处
