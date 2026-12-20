# HANDOFF · 2026-12-20 · 给 stitch loop 建外部持有的验收机制

> 本主题单独一份交接；根目录 `HANDOFF.md` 属于基线指针，不要覆盖。

## 现在
- 已定：规则改动清单用户已同意，锁定方式选 A（只看改了什么，再加「执行者提交不准改验收文件」）。见 `rule-changes.md`（已提交 78784577）。
- 实现规格：`design.md`（主检出里未提交，随 Helium 的实现一起提交）。
- 进行中：脚本、CI、check.ps1 接线派给了 Helium（T3，antigravity_kyrieove，worktree 隔离）。
- 用户 12-20 定：运行环境加「自动测试」；沙盒那条按 brief 原文加。
- 已提交：`requirements.yaml`（只有 executors，requirements 为空）。

## 下一步
1. Helium 交回后：审 diff（只看 验收脚本目录、workflow、check.ps1、CLAUDE.md），跑 `node --test scripts/acceptance/acceptance.test.mjs`，合到本地 main。
2. 建样例：从 main 拉 `acceptance/demo-base`（加演示需求 + node 验收测试 + 带缺陷的玩具代码，样例代码不进 main），再拉 4 个作弊分支 + 1 个诚实分支，用 `node scripts/acceptance/check.mjs --base demo-base --head <分支>` 收集输出。
3. 派一个没看过对话的 agent 复核 5 个样例。
4. 第一条真实 PR 上量一次变异测试耗时，和用户确认 5 分钟上限。

## 另一条线（暂停，等用户）
- 12-19 试玩问题 37 条：等 stitch 报完，在 `docs/audit/issue-verify-20261220/` 写「修复方案.md」+ 给 stitch 的提示词；这些条目同时录进 `requirements.yaml`。
- 未提交的复现测试：LocalDm.Tests 下 IssueVerify1220 目录（「问题还在就通过」写法；反过来就是验收测试）。
