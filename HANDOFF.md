# HANDOFF · 2026-11-29 · 审查 GPT 交回的两个平板分支

分工：GPT 在远端一次写完（它不能编译），Claude 在本机统一构建、测试、审查，用户批准后合并。

## 现在
- 已验证：代码审查整改 16 项已合入 main（PR #12 `9043e39`、#13 `6536ea9`），本机全量通过（LocalDm.Tests 711、UiTests 213、Flutter 145、RN jest 50）；本机 PC 已 `dev-deploy`；iPad 用 Expo Go 连 `pwsh -File apps/tablet-rn/scripts/dev-ipad.ps1` 起的 Metro。
- 已验证：平板界面截图已按当前 main 重拍（`apps/tablet-rn/docs/shots/`，脚本 `apps/tablet-rn/scripts/shots.mjs`，`5e1d23d`）。
- 未验证：整改的 10 项真机清单（见 PR #13 描述末尾），iPad 原生 PDF、看图器、多平板换局都没上真机。
- 未提交：Magpie 残留文档（CLAUDE.md、PRODUCT.md、docs/user-guide.md 等）、`docs/decisions/0017`、LESSONS 两条、本文件——等用户说「提交」。

## 下一步
1. 用户说「提交」→ 提交上面这些未提交文件并推 main。
2. GPT 交回 `feat/tablet-rn-android`（安卓用同一套 RN 代码出 APK）→ 拉到独立 worktree，跑 `apps/tablet-rn` 的 tsc + jest（两个平台），用 `.tools` 的 JDK/SDK `npx expo prebuild --platform android` + Gradle 出包，`scripts/android-install.ps1 -ApkPath <apk>` 装机，截图对照 `docs/shots`。
3. GPT 交回 `feat/tablet-lobby`（需求见 0017）→ 同上建 worktree，跑 `pwsh -File scripts/check.ps1` 全量 + RN jest；重点审：首台自动管理员、`/tablet/packages` 公开列表的字段白名单（不能带剧情）、回大厅后旧请求被拒。
4. 两个分支都改 `apps/tablet-rn`，后合的那个要先解决冲突再测一遍。

## 先读
- `docs/decisions/0017-tablet-lobby-autonomy.md`（大厅需求，用户逐条确认）
- `LESSONS.md` 末尾三条（Magpie 旧名、切提交要重编译、check.ps1 失败即停）
- 旧版 iPad 实测反馈清单：`git show b3301a1:HANDOFF.md`

## 等用户回答
- 是否「提交」上面的未提交文件。
- 审查工具 `ocr` 仍配 Magpie 而 Magpie 已停，要换哪个 provider（见记忆 no-sol-for-ocr）。
