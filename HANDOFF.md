# LocalDm 当前基线指针 · 2026-12-18

> 实时状态以 `git log -n 10` 与 `docs/audit/` 为单一真值，本文件只保留防遗漏的基线指针，不堆积历史过程快照。

- **本机基线提交**：`626b4d49`（`main`）
- **云端同步提醒**：发包或合入前先执行 `git fetch origin --prune && git rev-list --left-right --count HEAD...origin/main`。本机 `417e957c`（揭晓前按环节放出手册主持稿修复）在合入云端新代码出包时**必须保留**。
- **《请将我深埋》可追溯审计**：见 `docs/audit/buryme-traceability.md`；一键真实 AI 演练见 `scripts/host-rehearsal.ps1`。
- **Android 平板 SIL 工作流**：`scripts/dev-android-avd.ps1`（AEHD 预检 + 只读黄金快照）、`scripts/android-sil-build.ps1`（CNG + 原生指纹按需构壳）、`scripts/dev-sil.ps1 -Android`（树外隔离沙盒）、`scripts/android-sil-accept.mjs`（SIL 9 项自动化 + HIL 4 项真机盲区）。
- **现行设计真值**：`.local/design/第二版/`（`docs/ui-redesign/` 为已退役旧稿）。
