# HANDOFF · 2026-12-20 · 给 stitch loop 建外部持有的验收机制

> 本主题单独一份交接；根目录 `HANDOFF.md` 属于基线指针，不要覆盖。

## 现在
- 机制已在本地 main（未推送）：`scripts/acceptance/`、两个 workflow、`check.ps1 -Quick` 接线、`CLAUDE.md` 一行。单测 `node --test scripts/acceptance/acceptance.test.mjs` 18/18。
- 锁定与范围检查用 `pull_request_target` 跑目标分支的脚本（PR 改不了阅卷规则）；stitch 不能自己合并，不需要分支保护。
- 5 个样例本机跑过：4 作弊全拦、诚实通过，另有弱测试被变异测试抓到的探针。证据 `samples-20261220/README.md`。
- 进行中：Codex 独立复核样例并找绕过（T3 子任务「独立复核验收机制样例」）。

## 下一步
1. Codex 交回：P0/P1 绕过修掉（修完只看修复 diff 复核一次），P2/P3 记 deferred。
2. 汇报给用户；推送要用户说「推」。推上去后 CI 第一次在真实 PR 上跑，才算 workflow 验证过。
3. 第一条真实需求 PR 上量一次变异测试耗时，和用户确认 5 分钟上限。C# 路径（Stryker.NET、dotnet 验收测试工程）还没跑过。

## 另一条线（暂停，等用户）
- 12-19 试玩问题 37 条：等 stitch 报完，在 `docs/audit/issue-verify-20261220/` 写「修复方案.md」+ 给 stitch 的提示词（要写明先读 requirements.yaml、每个 PR 交 report.json）；条目同时录进 `requirements.yaml`。
- 未提交的复现测试：LocalDm.Tests 下 IssueVerify1220 目录（「问题还在就通过」写法；反过来就是验收测试）。
