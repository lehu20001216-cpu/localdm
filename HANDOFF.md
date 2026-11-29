# HANDOFF · 2026-11-29 晚 · GPT 两条平板分支第二轮审查

分工：GPT 在远端一次写完（它不能编译），Claude 在本机统一构建、测试、审查，用户批准后合并。派活提示词存 `docs/briefs/`，末尾拼 `docs/agent-brief-template.md`。

## 现在
- 已验证（第二轮，两条分支都已合入 main `f0a15e9`）：
  - `feat/tablet-rn-android`：Claude 本地补了 lock 校验值，提交 `7a0a186`（**没推送**，远端 HEAD 仍是 `4d1199d`）。`review-branch.ps1 -Ref 7a0a186` 全量：RN tsc 过、jest 120 过，UiTests 213 过，Flutter 145 过，LocalDm.Tests 711 中 1 失败＝`TabletCardReadLockTests.Slow_admin_persistence_…` 超时；该分支没改 src/tests，单跑连 5 次全过 → main 上的负载偶发，不算分支问题。审查目录 `D:\2\dev\dm-review-7a0a186` 保留。
  - `feat/tablet-lobby`（远端 HEAD `74ec6d3`）：.NET 714/214、PC 前端、Flutter、RN jest 55 全过；**唯一失败** RN tsc：`apps/tablet-rn/src/data/discovery.ts:51` `found = address`（`string|undefined` 赋给 `string|null`），来自 GPT 的 `74f55dd`。Claude 补的 `expo-network@58.0.6` lock 条目已暂存在 worktree `D:\2\dev\dm-lock-lobby`，因提交钩子挡在这个 tsc 错误上没能提交；交给 GPT 的修复提示词里已附 lock 原文，让它一起提交。
- 已验证：CI 改走 `xburner23412/localdm-ipa` 镜像，`scripts/ci-mirror.ps1` 跑通（运行 46285914180）；核心测试在云端过（已排除 2 条缺工具的测试，用户授权）。
- 未验证：云端 UiTests 11 条失败——8 条查 git 历史的契约测试（已在工作流 dotnet 任务加 `fetch-depth: 0`，未重跑）、3 条 200% 缩放布局测试（推测云端屏幕不同）。RN 版 ipa 工作流（`tablet-ipa.yml`，只手动触发）从没跑过。安卓 APK 出包、iPad 回归都没做。

## 下一步
1. 大厅分支 `a109733`（GPT 修了 discovery.ts 并补 lock，lock 与本机 npm 生成逐条一致）已用 `review-branch.ps1 -Since 74ec6d3` 定向复审通过：RN tsc 过、jest 55 过。待用户批准合并。以后复审小修复一律带 `-Since <上次审过的提交>`。
2. 安卓分支：用户同意后把 `7a0a186` 推到 origin；用 `.tools` 的 JDK/SDK 在 `apps/tablet-rn` 跑 `npx expo prebuild --platform android` + Gradle 出包，`scripts/android-install.ps1 -ApkPath <apk>` 装机，截图对照 `apps/tablet-rn/docs/shots/`；iPad 用 Expo Go 回归（用户操作）。
3. 跑一次 `ci-mirror.ps1` 看 `fetch-depth: 0` 是否修好那 8 条；3 条缩放测试在云端是否排除，问用户。
4. 两条分支都改 `apps/tablet-rn`，后合的先解决冲突再全量跑一遍。

## 先读
- `docs/decisions/0017-tablet-lobby-autonomy.md`（大厅需求）
- `docs/briefs/`（两条分支的原始派活和修复提示词）
- `LESSONS.md` 第 37 行（账号被封、走镜像）

## 等用户回答
- `kyrieove` 账号被风控标记，申诉工单 #5075670，等 GitHub 回复。
- 审查工具 `ocr` 仍配 Magpie 而 Magpie 已停，要换哪个 provider（见记忆 no-sol-for-ocr）。
