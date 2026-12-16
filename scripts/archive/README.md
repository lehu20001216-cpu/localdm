# Archived Historical & Diagnostic Scripts

本目录存放已不再被 CI（`.github/workflows/`）、`scripts/check.ps1`、`package.json`、`.githooks/`、`src/`、`tests/` 或日常工作流引用的历史一次性脚本、早期探针与临时诊断工具。

保留在此目录（而非直接删除）是为了方便需要时追溯或按需手动调用。

- 若某个脚本需要重新纳入日常流程，可用 `git mv scripts/archive/<文件名> scripts/<文件名>` 迁回，并同步登记到 `CLAUDE.md` 或对应工作流。
- 注意：部分脚本内含相对路径（例如指向仓库根目录），若需直接运行，请在仓库根目录执行或先确认路径。
