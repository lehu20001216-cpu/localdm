# HANDOFF · 2026-11-30 夜 · 仓库减法两轮已合入 main，待 iPad 真机验

## 现在
- main = origin/main = `6c786b6`（已推送）。平板第二轮修复 `7e19398`、验证技能 `6269961` 都在里面。
- 已验证（电脑上）：
  - 开本对照 `.local/design/reader-book-anim.html` 逐帧核过；大厅、下载、管理员、PC 设备列表与 `docs/preview/tablet-ui-20261128/design-demos/` 的 v7、v9 一致。并排图在 `.local/compare-1130/`。
  - 全量 `scripts/check.ps1` 通过。
- 未验证：iPad 真机上的模糊、翻页手感、离线秒开、白底启动页、空间不足提示。
- 技能：`.claude/skills/verify-tablet`（模拟 iPad 走一遍）、`verify-tablet-admins`、`verify-tablet-card-grants`（TLA+，`verification/*/run.ps1`，TLC 在 `.tools/tla/`）。

## 仓库减法（两轮，累计 -12,696 行，不改功能）
- `a0fca2e`：旧设计稿、`tools/overnight`、`tools/tablet-qr`、零散死代码，-9,428 行。`docs/preview` 下 `pc-ui-20261127`、`library-3d-20261128` 是当前 PC 界面的参考图，**故意没删**。
- `6c786b6`（合并 `43c4a02`）：旧 Blazor 平板页，-3,268 / +84 行。删了 `src/LocalDm.Tablet` 的 Razor 页面（`Home`、`RoleReader`、`LiveBoard`、`SpeechBar`、`App.razor`）、`wwwroot` 旧网页外壳（`reader.css`、`photo-viewer.js`、`reader-pagination.js` 等）、Blazor 脚本发布逻辑。
  - 平板二维码指向的 `/` 现在由 `TabletSessions.Issue` 发完会话 Cookie 后，服务端直接 302 到 `/app/`，不再经旧页面脚本跳转；`TabletAppTests` 里旧脚本断言改为 404。
  - 删掉的测试只测已删除的旧组件（`Home.ResolveSessionKey`、`RoleReader` 焦点保持），无其他行为丢失。
- 减法还剩两块没动，要单独派活：
  - 旧 WPF 界面（**没删**）：正式启动不经过它，但和正式路径共用输入控制器、主题配色、等宽网格控件；UI 测试约 6,400 行借它测，其中听写按钮 8 个用例只能经旧界面触发。拆干净估计 11～13 小时。
  - `LocalDm.Probe` 留在 `tools/`（有测试引用）；`scripts/mark-tasks-status.ps1`、`scripts/validate-planning.ps1` 已删。
- Flutter 平板端要等安卓和网页备用版都换成 RN 之后才能删。

## 已知发现（未修，用户没说修）
- `SaveAdmins`、`SaveGrants` 写盘失败只记日志、仍返回成功，重启后已撤销的权限会复活；
- `ResetAll` 不删授权文件。

## 其他
- 仓库已清理：分支只剩 4 个，副本只剩 8 个，删前的补丁在 `.local/patches/2026-11-30/`（看 README.txt）。钩子改为 `.githooks/pre-commit`。
- Pi（DeepSeek）不汇报进度：两台电脑都加了 `~/.pi/agent/APPEND_SYSTEM.md`（中文进度句 + bash 必带 timeout），T3 的 Pi launchArgs 都设了 `--approve`。本机一次性子线程实测有效；改动前开的老线程读不到（自报规则里没有这条），用户新开的学院电脑线程有中文汇报。已解决。

## 下一步
1. 用户在 iPad 上测：`pwsh -File apps/tablet-rn/scripts/dev-ipad.ps1`，然后用 Expo Go 打开。
2. 想继续减法就派旧 WPF 界面那一块（单独任务，要连 UI 测试一起改写）。

## 先读
- 记忆：`pi-progress-append-system`、`dispatch-via-t3-not-magpie`、`expo-token-saved`。
- LESSONS 最后一条：有 demo 时派活单抄数值、用并排截图验收。

## 等用户回答
- 两个「写盘失败仍报成功」要不要修？
- 主目录外 4 个 `dm-review-*` 临时副本要不要清？
