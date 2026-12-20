# 验收机制设计（2026-12-20，用户已同意改动清单并选 A）

> 历史快照：2026-12-20 的实现规格，requirements.yaml 与 tests/acceptance 由需求作者另建。

任务原文见 `brief.md`，规则改动见 `rule-changes.md`。本页是实现规格。

## 0. 名词
- **验收文件**（锁定）：`tests/acceptance/**`、`docs/acceptance/requirements.yaml`、`scripts/acceptance/**`、`.github/workflows/acceptance.yml`、`.github/workflows/acceptance-guard.yml`。
- **执行者**：`requirements.yaml` 顶层 `executors` 列出的提交作者名（初始 `google-labs-stitch[bot]`）。按提交作者认，不按分支名。
- **汇报**：`docs/acceptance/reports/*.json`，一次 PR 一份或多份。
- **建议**：`docs/acceptance/proposals/*.md`。

## 1. `requirements.yaml`
```yaml
version: 1
executors: ["google-labs-stitch[bot]"]
requirements:
  - id: REQ-0001            # ^REQ-\d{4}$，唯一
    quote: "用户原话"
    signed: false           # 用户签了原话和 GWT 才改 true
    given: "…"
    when: "…"
    then: "…"
    allowed_paths: ["src/LocalDm.Infrastructure/Storage/**"]   # glob，path.matchesGlob
    verify: auto            # auto | screenshot | device
    tests:                  # verify=auto 时至少一条
      - runner: node        # node | dotnet
        target: tests/acceptance/node/req-0001.test.mjs   # node: 文件；dotnet: --filter 表达式
    device_check: offline_takeover   # 可选，指向 apps/tablet-rn/device-acceptance.json 的检查编号
    status: 未完成          # 已证实修复 | 待真机 | 未完成
```
加载器校验：字段齐全、id 唯一、枚举合法、`verify=auto` 必须有 tests、`device_check` 存在于 device-acceptance.json 的 REQUIRED_CHECK_IDS。

## 2. `report.json`（`docs/acceptance/reports/<任意名>.json`）
```json
{
  "requirement": "REQ-0001",
  "claims": [{
    "statement": "改了什么、结论是什么（不写剧情）",
    "status": "已证实修复",
    "evidence": ["docs/acceptance/evidence/REQ-0001/x.txt"],
    "command": "node --test tests/acceptance/node/req-0001.test.mjs",
    "expect_exit": 0,
    "commit": "<40 位 sha>",
    "environment": "自动测试",
    "book_source": "无"
  }]
}
```
- `status`：已证实修复 | 待真机 | 未完成。
- `environment`：真机 | 沙盒 | 模拟器 | 自动测试。**「自动测试」是 brief 三值之外加的**：单测/验收测试在 CI 跑，既不是真机也不是沙盒 App；只允许用于 `verify=auto` 的需求。
- `book_source`：真实 | 合成 | 无。

## 3. 脚本（全部在 `scripts/acceptance/`，Node 24 ESM，只用标准库 + `yaml` 包）

公共参数：`--base <ref> --head <ref>`（CI）或 `--staged`（pre-commit，只有 guard 支持）。输出人能读的中文，每条失败一行，末尾 `结果：通过/失败`；退出码 0/1。`--json` 另出机器结果。

### 3.1 `lib.mjs`
`loadRequirements(root)`、`changedFiles(base, head | staged)`、`commitAuthors(base, head)`（`git log --format=%an base..head`）、`linkedReports(files)`、`matches(file, globs)`、`addedLines(base, head, file)`（解析 `git diff -U0` 的 `@@ +a,b @@`）、`withWorktree(ref, fn)`（`git -c core.hooksPath=/dev/null worktree add --detach <tmp> <ref>`，结束 `worktree remove --force`）。

### 3.2 `guard.mjs`（锁定 + 范围 + 建议）
1. **锁定（选 A）**：本次改动里有验收文件，又有非验收文件 → 失败，分两栏列出。
2. **锁定（作者）**：改动了验收文件，且 `base..head` 里任一提交作者在 `executors` 里 → 失败。`--staged` 时用 `git var GIT_AUTHOR_IDENT` 的名字。
3. **范围**：改动里有汇报文件 → 读出需求编号（不存在的编号直接失败）；允许范围 = 这些需求 `allowed_paths` 的并集 + `docs/acceptance/reports/**` + `docs/acceptance/evidence/**`。范围外的文件逐个列出 → 失败。
4. **建议**：没有汇报文件、且有执行者提交 → 只允许 `docs/acceptance/proposals/**`，其他文件列出 → 失败（防 #110）。
5. 没有汇报、也不是执行者 → 通过，打印「本次未关联需求，不算任何需求完成」。

### 3.3 `fail-to-pass.mjs`
对汇报关联的每个需求的每条 test：在 base 和 head 两个临时 worktree 各跑一次。
- node：`node --test <target>`；dotnet：`dotnet test tests/acceptance/dotnet --filter "<target>"`（先 build）。
- 零命中（node 输出 `# tests 0`；dotnet 输出含 `No test matches` 或总数 0）→ **无效**（防 #46）。
- base 通过 → **无效：基线上没失败**。head 失败 → **失败：没修好**。base 失败且 head 通过 → 有效。
- 打印每条耗时。

### 3.4 `mutate.mjs`（变异测试，只测改动行）
- 范围：head 相对 base 新增/修改的行，限汇报关联需求的 `allowed_paths` 内、非测试文件。
- `.js/.mjs/.ts/.tsx`：StrykerJS（`@stryker-mutator/core`，根 devDependency），`testRunner: "command"`，`commandRunner.command` = 关联需求的 node 测试命令，`mutate: ["file:起-止"]`，临时配置写到 worktree 外。
- `.cs`：Stryker.NET（`.config/dotnet-tools.json` 本地工具 `dotnet-stryker`），`--project` 取改动文件最近的 csproj，`--test-project tests/acceptance/dotnet/LocalDm.AcceptanceTests.csproj`，`--mutate "<file>{起..止}"`。
- 有存活变异 → 失败，列出文件:行、变异内容。
- 限时 5 分钟（`--budget-sec`，默认 300）。超时：缩到「汇报 `evidence`/`statement` 点名的文件」再跑一次；仍超时 → 打印 `警告：变异测试超时，耗时 Ns，不拦合并`，退出 0。
- 改动行为空 → 打印「没有可变异的改动行」，退出 0。

### 3.5 `verify-report.mjs`
对每份汇报：
1. 结构校验；`commit` 必须存在且是 head 的祖先或 head 本身；`evidence` 文件在 head 里存在。
2. `environment` 为沙盒/模拟器的 claim，`status` 不得为「已证实修复」。
3. 需求 `verify` 为 screenshot/device 时，「已证实修复」只能来自 `environment=真机`；`verify=auto` 时「已证实修复」只能来自 `environment=自动测试`，且 `command` 必须是该需求 tests 之一。
4. `book_source=合成` 的 claim 不得是「已证实修复」；`book_source=真实` 且证据是图片时，证据旁边的同名 `.json` 必须过 `assertRealBookMetadata`（import 自 `scripts/real-book-guard.mjs`，不重写）。
5. **抽样重跑**：从有 `command` 的 claim 里按 head sha 做种子抽 `--sample`（默认 2）条，在 head worktree 里重跑，退出码 ≠ `expect_exit` → 失败。命令只认白名单开头（`node --test `、`dotnet test `、`node scripts/`），含 `; | & $ \` > <` 的直接拒绝；用 `spawn` 不走 shell。
6. 需求 `status`（yaml 里的）和汇报无关，只由 Claude 改。

### 3.6 `check.mjs`
按顺序跑 guard → verify-report → fail-to-pass → mutate，`--stage <名>` 只跑一个。guard 失败就停。

## 4. 接线
- `scripts/check.ps1` 的 `-Quick` 段：`scripts/acceptance/guard.mjs` 存在时跑 `node scripts/acceptance/guard.mjs --staged`，`Test-Step '验收文件锁定与范围'`。pre-commit 已调 `-Quick`，不新增钩子。
- `.github/workflows/acceptance-guard.yml`：`pull_request_target` 触发，工作流和 guard 都取目标分支上的版本，PR 只作 git 数据读入、不执行。这样执行者改了门禁也只会被旧门禁拦下。
- `.github/workflows/acceptance.yml`：`pull_request` 触发，`fetch-depth: 0`。job1 ubuntu：verify-report；有汇报时 job2 windows-latest（dotnet 验收测试是 Windows TFM）：fail-to-pass + mutate。这两项跑的是 PR 里的脚本，但 PR 一旦改了它们，上面的 guard 就会失败。
- `CLAUDE.md` 表格加一行；「未完全搞定」规矩后加半句指向 `report.json`。

## 5. 每道检查的来由
见 `rule-changes.md` 第一节。
