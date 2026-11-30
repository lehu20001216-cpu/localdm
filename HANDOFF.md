# HANDOFF · 2026-11-30 · 平板第二轮修复已合入 main，待 iPad 真机验

## 现在
- main 含 `7e19398`（平板第二轮修复，hydrogen 做、Claude 验收）和 `6269961`（两个验证技能），**未推送**。
- 已验证（电脑上）：
  - 开本与 `.local/design/reader-book-anim.html` 逐帧对过；大厅、下载页、管理员弹层、PC 平板设备列表与 `design-demos/v7`、`v9` 并排一致；
  - 缩图长边 2048：K16 每人约 24 MB，瑾园约 84 MB；
  - `rg "imageSource\("` 只剩统一入口；256 MB 上限已删。
  - 并排图在 `.local/compare-1130/`。
- 新技能（改到对应代码就用）：
  - `.claude/skills/verify-tablet`：单独起平板服务端 + 网页版，模拟 iPad 走一遍并截图，用合成剧本；
  - `.claude/skills/verify-tablet-admins`、`.claude/skills/verify-tablet-card-grants`：TLA+ 检查，脚本在 `verification/*/run.ps1`；TLC 在 `.tools/tla/`。
- 未验证（只能 iPad 上看）：
  - 模糊效果、翻页手感、白底启动页、空间不足提示、离线秒开；
  - 双指捏合进开本。
- 已知发现（代码未修，用户没说要修）：
  - `SaveAdmins`、`SaveGrants` 写盘失败只记日志、仍返回成功，重启后撤销的权限会复活；
  - `ResetAll` 换内容时不删授权文件，同一局重开会读回旧授权（推测影响很小：真实包卡面全开）。
- `TabletCardReadLockTests.Slow_admin_persistence…` 全量跑偶发超时（2 秒时限），单跑和连跑都通过。

## 下一步
1. 用户用 `pwsh -File apps/tablet-rn/scripts/dev-ipad.ps1` 起 Metro，iPad Expo Go 实测，并录屏对照 `reader-book-anim.html`。
2. 用户在电脑端导入向导确认瑾园人物公开简介后，看选角页有没有出图（`ApprovedForSelection` 门槛，不绕过）。
3. 小差异：大厅左上缺「你是管理员」，右上多了「刷新剧本」（对照 `design-demos/v7/01.png`）。
4. 清理 worktree：`t3-798a2caa…`、`t3-98cb0ae4…` 两个分支都已合并。

## 以前问题表里还没做的
- 2、3 大厅没出现 / 自动识别电脑：要真机按步骤测。
- 6 网格缩放、页签切换卡顿：要 iPad 帧率基线。
- `kyrieove` 账号风控申诉工单 #5075670；审查工具 `ocr` 仍配 Magpie，要换 provider。

## 先读
- LESSONS 最后一条（有 demo 时派活单抄数值、用并排截图验收）；派活单 `docs/briefs/2026-11-30-tablet-ipad-hydrogen.md`。
- 记忆：`dispatch-via-t3-not-magpie`、`expo-token-saved`、`tablet-no-skeuomorphic-props`。

## 等用户回答
- 推送 main？
- 两个「写盘失败仍报成功」要不要修？
