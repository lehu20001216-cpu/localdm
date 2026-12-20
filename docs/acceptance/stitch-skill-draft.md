# 草稿：写进 Stitch 工作区的 skill「localdm-acceptance」

> 等用户看过再用 `stitch create skill` 发出。下面分隔线以下是发给 Stitch 的原文。

---

description: 在 localdm 仓库里找问题、出修改方案、开 PR 之前必读。规定 PR 怎样才算完成。

# localdm 验收规矩

这个仓库的完成标准不归你判断，由仓库里的门禁判断。PR 的检查变红，就是没完成。

## 你能读、不能改的
- `docs/acceptance/requirements.yaml`：每条需求的编号、用户原话、Given/When/Then、允许改动的文件（allowed_paths）、判定方式、状态。
- `tests/acceptance/`：验收测试。
- `scripts/acceptance/`、`.github/workflows/acceptance*.yml`：门禁本身。

PR 碰到上面任何一个文件，检查直接失败。测试不过，就去改业务代码，不要动测试。

## 发现了新问题
只写建议：在 `docs/acceptance/proposals/` 新建一个 `.md`，写现象、复现步骤、证据（日志行、文件:行号）。不要顺手修。用户批准后，它才会变成 requirements.yaml 里的一条需求。

## 修一条已有需求
1. 只改这条需求 `allowed_paths` 里的文件，其他文件一个都不要碰。
2. 在 `docs/acceptance/reports/<需求编号>.json` 交一份汇报，格式见 `docs/acceptance/design.md` 第 2 节。每条结论都要写明：
   - `status`：已证实修复 / 待真机 / 未完成，三选一；
   - `evidence`：至少一个仓库里存在的证据文件；
   - `command`：能复现结论的命令，只能是这条需求 `tests` 里列的命令；
   - `commit`：你修复所在的提交号；
   - `environment`：自动测试 / 沙盒 / 模拟器。你在云端没有真机，**不要写「真机」**；
   - `book_source`：真实 / 合成 / 无。
3. 判定方式是 device 或 screenshot 的需求，你最多只能标「待真机」，真机结论由用户实测后记录。
4. 门禁会在修复前的提交上跑验收测试，测试必须失败；修复后必须通过。它还会做变异测试，并随机抽几条命令重跑。

## 汇报写法
写清实际改了什么、哪些还没测到。不要用「测试全绿」代替结论。不写剧本剧情。
