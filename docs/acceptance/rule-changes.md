# 已有规则改动清单（2026-12-20 用户已同意，第五节选 A）

> 历史快照：2026-12-20 用户同意的版本，路径是当时计划新建的。耗时一栏都是推测值，每道检查搭好后实测一次再回填。

## 一、新增（只加 brief 要求、且能对上真实绕过的）

| 新检查 | 防的是哪次真实绕过 | 位置 | 耗时 |
|---|---|---|---|
| 锁定 `tests/acceptance/`、`requirements.yaml`、门禁脚本 | #75 条件断言可能空过、#112 截图断言可绕过、滚动断言永真（总账 223、249 行）：两次都是写代码的人自己写的测试。**总账里没找到「执行者把测试改松让它通过」的直接记录**，这条主要按 brief 原文加 | 放进 `check.ps1 -StagedOnly -Quick`（pre-commit 已经调用它），CI 再跑一遍。本地钩子能被 `--no-verify` 跳过，真正挡人的是 CI | 推测 < 1 秒 |
| `fail-to-pass.mjs` 修前必须失败 | #46：测试筛选零命中时静默报绿（总账 514 行） | CI，只跑本次关联的验收测试 | 推测 dotnet 定向测试约 1–3 分钟 × 2 次 |
| 变异测试（只测改动行） | #75、#112 的永真/空过断言 | CI；超 5 分钟缩到关联文件，还超就只报警 | 未知，搭好后在真实 PR 上量一次再和你定 |
| `report.json` + `verify-report.mjs` 抽样重跑 | 12-20 核查：stitch 体检 21 条里原样成立 3 条，有数字复现不出来（brief 原文）。#49/#69：截图回退成合成样本（总账 385 行） | CI | 推测：取决于抽到的命令 |
| 环境写沙盒/模拟器的不准标「已证实修复」 | brief 原文说「有沙盒结果写成了实机」。仓库核查记录里没找到具体条目；用户 12-20 定：按 brief 原文加，不写成某次已发生的事 | `verify-report.mjs` 内一条规则 | < 1 秒 |
| 改动超出 yaml 允许范围就失败 | 第六道红线：后改的把对齐好的样式改坏（总账 392 行） | CI，列出越界文件 | < 1 秒 |
| 巡检只能写 `docs/acceptance/proposals/` | #110：巡检擅自开工加防剧透拦截（总账 112、322 行） | 同上范围检查：巡检分支允许范围只有 proposals 目录 | < 1 秒 |

## 二、合并（不叠新门禁）

| 现有 | 改成 |
|---|---|
| `design-task.mjs --check`（CI 里只在设了 `DESIGN_PAGES` 时跑，查越界文件） | 并进新的范围检查：设计页范围作为 `requirements.yaml` 允许范围的来源之一，CI 只留一个越界检查 |
| `device-acceptance.json` 13 条真机项 + `validate-device-acceptance.mjs` | 真机状态只记一处：仍以 `device-acceptance.json` 为准，`requirements.yaml` 里「待真机」的条目引用它的检查编号，不另存一份 |
| `provenance.mjs`（HEAD 溯源）、`real-book-guard.mjs`（真本溯源） | `verify-report.mjs` 直接调用它们核对提交号和剧本来源，不重写一套 |
| `CLAUDE.md`「未完全搞定」首行规矩 | 保留原话，加一句：机器可读版就是 `report.json` 的三种状态 |

## 三、删除

无。签字流残留查过：`blind-review-bundle.yml`、`blind-review-override.yml`、`merge-gate.mjs` 都还有调用方（CI、`check.ps1`、`review-branch.ps1`），不是死代码。它们不是 #13/#83 那套云端签字，本次不动。

## 四、保留不动

- 「Rules and what enforces them」表里其余各条：对号箭头、LF、主题对比度、宽屏、文档链接、锁文件、新 worktree 还原、正式发布、design-port、设计稿地标、合并门禁。
- `check-e2e-antigaming.mjs`：便宜的静态扫描，照旧跑；总账 6.2 说的 4 处缝隙不再补，验收测试改由变异测试兜底。

## 五、要你选一个：怎么区分「执行者分支」和「验收作者分支」

pre-commit 已经警告不要用 `stitch/`、`claude/` 这类暴露身份的分支前缀（为了盲审），所以不能靠前缀认执行者。两种办法：

- **A（推荐）**：改验收文件的 PR 只能改验收文件（`tests/acceptance/`、`requirements.yaml`、门禁脚本），和业务代码混在一个 PR 里就失败。不看是谁，只看改了什么。
- **B**：只有 `acceptance/*` 分支能改验收文件。简单，但等于又加了一个身份前缀。

## 六、用户 12-20 追加决定

- `report.json` 运行环境加「自动测试」一值，只用于 `verify=auto` 的需求。
