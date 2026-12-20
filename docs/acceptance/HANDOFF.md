# HANDOFF · 2026-12-20 · 给 stitch loop 建外部持有的验收机制

> 本主题单独一份交接；根目录 `HANDOFF.md` 属于基线指针，不要覆盖。

## 现在
- 已定：任务原文和两个问题的答复都在 `docs/acceptance/brief.md`，用户已批准，可以直接开工。
- 已验证：stitch 体检 21 条里原样成立 3 条，证据在 `docs/audit/issue-verify-20261220/`（核查总表 + g1–g4 + 独立复核）。
- 未开始：机制的代码、yaml、脚本一行都还没写。

## 下一步
1. 读 `docs/acceptance/brief.md`，再读 `docs/project-history-ledger.md` 第五、六节，和 `CLAUDE.md` 的「Rules and what enforces them」。
2. 先交给用户一份「已有规则改动清单」：哪些合并、哪些删、哪些保留，以及每一道新检查防的是总账里哪一次绕过。等用户同意。
3. 再按 brief 的五样东西搭，最后跑 4 个作弊样例分支和 1 个诚实样例分支，交给没看过对话的 agent 复核。

## 另一条线（暂停，等用户）
- 12-19 试玩问题修复：37 条已经复述，用户确认了，见 `docs/audit/issue-verify-20261220/核查总表.html` 和 `用户批注-1220.md`。
- 用户在等 stitch loop 报更多问题，全部确认后，要 Claude 在核查总表同目录新建「修复方案.md」（每条：根因、改法、涉及文件、验收标准、批次、是否要签字或真机），再加一段交给 stitch loop 的提示词。
- 那 37 条正好可以作为 `requirements.yaml` 的第一批条目。
- 架构梳理（导入、游玩记录、PC 和平板分工）用户说先放一边；已完成的 `docs/architecture-review-20261220/02-records-export.md` 留着。

## 先读
- `docs/acceptance/brief.md`
- `docs/audit/issue-verify-20261220/用户批注-1220.md`
- 未提交的复现测试：LocalDm.Tests 下的 IssueVerify1220 目录（按「问题还在就通过」写的，要不要入库还没定）
