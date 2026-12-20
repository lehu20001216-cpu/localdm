# HANDOFF · 2026-12-20 · 给 stitch loop 建外部持有的验收机制

> 本主题单独一份交接；根目录 `HANDOFF.md` 属于基线指针，不要覆盖。

## 现在
- 机制在本地 main（未推送）：单测 `node --test scripts/acceptance/acceptance.test.mjs` 21/21；6 个样例（5 作弊全拦、诚实通过）及两轮 Codex 复核结论见 `samples-20261220/README.md`。
- stitch CLI 已装并登录（kyrieove），项目根 `.stitch.json` 绑工作区 c8addacb（已加 .git/info/exclude）。全部 318 条 insight、540 份 solution 拉到 `.local/stitch/insights-20261220.json`（未入库，未核实内容）。
- 给 stitch 的 skill 草稿 `stitch-skill-draft.md`（未提交，等用户说「可以发」再 `stitch create skill`）。
- B5 黑板滚动条：用户补了 Notability 录屏说明，写进 `docs/audit/issue-verify-20261220/用户批注-1220.md`，是新功能。

## 下一步
1. 用户批准 skill 草稿 → `stitch create skill --json` 先 `--dry-run` 再发。
2. 用户说「推」才推送；推后在真实 PR 上看两个 workflow 第一次跑，并量变异测试耗时（5 分钟上限待确认）。C# 路径没跑过。
3. 进行中：92 条未关闭 insight 分 4 组派 Helium 只读核实（输入 `.local/stitch/verify-input/g1-4.md`，输出到核查目录下的 stitch-verify 子目录；约 26 条是别的仓库如 brainplot/PPT 混进来的）。全回来后：与 37 条合并去重，出一条一条的 /html（用户要的），再写「修复方案.md」、录 `requirements.yaml`。
4. deferred：非法汇报结构、伪造提交号、缺失证据、真本图片元数据、变异超时路径没有专门样例。

## 另一条线（暂停，等用户）
- 12-19 试玩问题 37 条：等 stitch 报完，在 `docs/audit/issue-verify-20261220/` 写「修复方案.md」+ 给 stitch 的提示词（要写明先读 requirements.yaml、每个 PR 交 report.json）；条目同时录进 `requirements.yaml`。
- 未提交的复现测试：LocalDm.Tests 下 IssueVerify1220 目录（「问题还在就通过」写法；反过来就是验收测试）。
