# chatgpt-review v2 状态机方案（草案，待确认）

## 一句话

GPT 写代码，脚本跑测试，Claude 只做最终验收。人只在两处停下来：确认规则、批准合并。

## 和 v1 的区别

| | v1（现在） | v2 |
|---|---|---|
| 谁写代码 | 本地 agent | GPT（远端推 PR 分支） |
| 谁审查 | GPT 每轮审 | GPT 自审（不进状态机）；Claude 最终验收一次 |
| 谁跑测试 | 本地 agent | 脚本（零 token） |
| 人停几次 | 每条 GPT 回复都停（`WAITING_USER_DECISION`） | 2 次：规则确认、合并批准；外加熔断 |
| 本地 agent 在循环里 | 读回复、实施、测试、`record-work` | 不在循环里：后台启动 `loop`，脚本退出后汇报 |

## 状态图

```text
start
  │
  ▼
RULES_DRAFTING ──exchange──► GPT 回 RULES_READY（规则、不变量、不变量测试清单）
  │
  ▼
WAITING_RULES_APPROVAL  ◄── 人停 ①
  │ approve                 │ revise（带你的意见再发一次）   │ abort
  ▼                         └──► RULES_DRAFTING              └──► ABORTED
┌─────────────── loop（一个后台脚本，零 agent token）───────────────┐
│ GPT_WORKING ──exchange──► GPT 回 PUSHED + head_sha                │
│   ▲                          │                                   │
│   │                          ▼                                   │
│   │                      TESTING：fetch → 核对 SHA → 跑检查       │
│   │      失败：贴日志 ◄──────┤                                   │
│   └──────────────────────────┘ 通过 ──► 跳出 loop                 │
└───────────────────────────────────────────────────────────────────┘
  │ 熔断（见下）──► WAITING_USER  ◄── 人停
  ▼
WAITING_ACCEPTANCE ── Claude 最终验收
  │ 无 P0/P1               │ 有 P0/P1（第 1 次）
  │                        └──► 发给 GPT ──► loop ──► ACCEPTANCE_RECHECK（只看修复 diff）
  │                                                    │ 仍有 P0/P1 ──► WAITING_USER
  ▼                                                    │ 无
WAITING_MERGE_APPROVAL  ◄── 人停 ②  ◄──────────────────┘
  │ 你说合并
  ▼
DONE
```

## 各状态

| 状态 | 谁动 | 进入条件 | 离开条件 |
|---|---|---|---|
| `RULES_DRAFTING` | 脚本发、GPT 写 | `start` 或 revise | GPT 回 `RULES_READY` |
| `WAITING_RULES_APPROVAL` | 你 | 收到规则 | approve / revise / abort |
| `GPT_WORKING` | GPT | 批准规则、测试失败、验收有 P0/P1 | GPT 回 `PUSHED` + `head_sha` |
| `TESTING` | 脚本 | 收到 `PUSHED` | 全过 → 验收；失败 → 回 `GPT_WORKING` |
| `WAITING_USER` | 你 | 熔断或验收第二轮仍有 P0/P1 | 你给指令 |
| `WAITING_ACCEPTANCE` | Claude | 测试全过 | 写下验收结论 |
| `ACCEPTANCE_RECHECK` | Claude | 修复后测试全过 | 只看修复 diff，给结论 |
| `WAITING_MERGE_APPROVAL` | 你 | 验收通过 | 你说合并 → 本地合并 |

## GPT 回复契约（取代 v1 的 `CHANGES_REQUESTED` / `ACCEPTED`）

- `RULES_READY`：`rules`（整体规则）、`invariants`（不变量）、`invariant_tests`（每条不变量对应的失败先行测试名和文件）、`branch`。
- `PUSHED`：`head_sha`、`branch`、`changed_files`、`self_review`（GPT 自审要点，只存档）。
- `NEEDS_INPUT` / `BLOCKED`：直接进 `WAITING_USER`。

## TESTING 脚本做什么

1. `git fetch`，确认远端分支 HEAD 等于 GPT 报的 `head_sha`；不等 → 熔断。
2. 在独立 worktree 检出该 SHA（不碰你的工作区）。
3. 依次跑项目配置里的检查（本仓库：dotnet build、两套测试、flutter analyze/test），记录命令、退出码、`tested_sha`、时间。
4. 失败时生成精简日志：只留失败用例名、断言信息、编译错误行，限 200 行。
5. 精简日志**直接写进发给 GPT 的消息**，同时贴一份到 PR 评论存档。

> 和你的原设想有一处不同：你说让 GPT 去读 PR 评论。我改成日志直接写进消息，因为没有核实过 GPT 的 GitHub 连接能否读到 PR 评论；放进消息里，它一定看得到。PR 评论只作存档。

## 熔断（不用每圈问你，但出现这些就停）

- 同一个失败（失败用例集合相同）连续两次。
- GPT 报 `PUSHED`，但远端 SHA 没变，或者和它报的对不上。
- GPT 修了 N 圈还没全绿（N 待你定，见下）。
- 浏览器发送或接收失败两次。

## Claude 最终验收看什么

- `git diff --stat main...<sha>`。
- 规则确认时定下的不变量测试：都存在、都绿，而且 GPT 没有改弱它们。
- 动到敏感区域的代码段：真相和公开层门禁、存档格式、平板接口。
- finding 必须标 P0–P3，并附一行能证实它的代码；P2/P3 记 `deferred:`。

## 保留 / 删除

- **保留**：`active_transaction` 防重复发送、`TaskLock`、SHA 绑定、结构化测试证据、`reparse`、bsk 浏览器往返。
- **删除**：每条回复都要 `decide`、手动 `record-work`、`WAITING_REVIEW`，以及 GPT 审查本地代码这整条路径。
- **措辞**：去掉「Antigravity Desktop」专属表述，改成「本机任意 agent」。

## 授权边界

- 你批准规则时，同时授权 GPT 推送到这个任务的分支、开 Draft PR；不准合并到 `main`，不准强推。
- 合并由本地在你说「合并」后执行。

## 已定（2026-11-17）

1. GPT 修 6 圈后熔断（`.chatgpt-review.json` 的 `max_cycles`）。
2. v1 删除，备份在技能目录的 `backup_20261117_v1/`；v1 旧任务只能 `status` 和 `finish`。
3. 失败日志写进发给 GPT 的消息，PR 评论只存档。

## 实现与草案的差异

- 「abort」统一叫 `finish`，v1、v2 任务都能用。
- 浏览器往返连续失败两次、或 GPT 超过一小时没回完时，`loop` 报错退出，阶段保持不变，重跑就接着上次继续，不进 `WAITING_USER`。
- GPT 回复格式不对时，自动请它重发一次区块；第二次还不对才停下来。
- 测试前先检查分支是否包含 `main` 的最新提交，不包含就让 GPT 先把 main 合进来；`merge` 前再查一次。这是为了避开 PR #3 那种「合并 main 之后才冒出编译错误」的情况。
- 测试 worktree 放在项目旁边的 `D:\2\dev\.chatgpt-review-wt\`，不放 C 盘 Temp。检查超时按失败处理。
- 已核实本仓库的测试不读 `stories/`、`.appdata/`、`.local/` 里的剧本数据，只有 `DocumentToolContractTests` 引用了 `.appdata\mineru-home` 这个工具目录的路径字符串。所以失败日志可以发给 GPT，也可以贴到 PR 评论。
