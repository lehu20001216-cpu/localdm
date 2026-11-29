# HANDOFF · 2026-11-29 · 审查 GPT 交回的两个平板分支

分工：GPT 在远端一次写完（它不能编译），Claude 在本机统一构建、测试、审查，用户批准后合并。

## 现在
- 已验证：代码审查整改 16 项已合入 main（PR #12 `9043e39`、#13 `6536ea9`）；本机 PC 已 `dev-deploy`；iPad 用 Expo Go 连 `pwsh -File apps/tablet-rn/scripts/dev-ipad.ps1` 起的 Metro。
- 已验证：检查护栏已补（`e21214b`），`scripts/check.ps1` 全量通过：LocalDm.Tests 711、UiTests 213、PC 前端 37+38、Flutter 145、RN jest 50。现在 check.ps1 会跑 RN、跑完再汇总、dotnet test 10 分钟超时；产品代码禁止同步死等异步（VSTHRD002）；UI 测试漏传静音 TTS 会直接报错。
- 未验证：整改的 10 项真机清单（PR #13 描述末尾）；CI（`.github/workflows/full-check.yml`）已改好但从没跑过——私有仓库、工作流启用、历史运行 0 次，疑似账号 Actions 计费/额度限制。

## 下一步
1. GPT 交回 `feat/tablet-rn-android` 或 `feat/tablet-lobby` → `pwsh -File scripts/review-branch.ps1 -Ref <分支>`（可疑测试加 `-Flaky <测试类>`）。
2. 安卓分支额外：用 `.tools` 的 JDK/SDK 在 `apps/tablet-rn` 跑 `npx expo prebuild --platform android` + Gradle 出包，`scripts/android-install.ps1 -ApkPath <apk>` 装机，截图对照 `apps/tablet-rn/docs/shots/`。
3. 大厅分支重点审：首台自动管理员、`/tablet/packages` 公开列表字段白名单（不能带剧情）、回大厅后旧请求被拒；需求见 0017。
4. 两个分支都改 `apps/tablet-rn`，后合的先解决冲突再跑一遍。

## 先读
- `docs/decisions/0017-tablet-lobby-autonomy.md`（大厅需求，用户逐条确认）
- `CODING_STANDARDS.md` 第 5 条（用户数据和缓存分开）
- 旧版 iPad 实测反馈清单：`git show b3301a1:HANDOFF.md`

## 等用户回答
- CI 不跑的原因已查明（11-29）：`kyrieove` 账号被风控标记（未登录访问主页 404，API 报 "Actions has been disabled for this user"），不是计费问题。已提交恢复申诉工单 #5075670（旧的计费工单 #5023959 无人回复）。等 GitHub 回复；不想等就把 CI 挪到 `xburner23412`（未做）。
- 审查工具 `ocr` 仍配 Magpie 而 Magpie 已停，要换哪个 provider（见记忆 no-sol-for-ocr）。
