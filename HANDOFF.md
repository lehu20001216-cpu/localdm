# HANDOFF · 2026-11-30 夜 · 仓库减法两轮已合入 main，待 iPad 真机验

## 现在
- 未合入 main 的 `t3/recording-race-fixes` 修复了平板录音与主动邀麦的窄竞态：每次 RN 录音有独立 `recordingId`，携带旧 ID 的 `/ended`、`/say` 或 `/audio` 请求不清除新录音状态；邀麦上屏和播音前共享 `TabletFloorQueue` 原子门禁。升级电脑与 RN 平板时应一起发布；旧客户端无 ID 时保留旧行为。
- 本分支验证：`dotnet build LocalDm.slnx`、`LocalDm.Tests`、`LocalDm.UiTests`、RN Jest 与 typecheck 均通过；RN Jest 168 项、UI 测试 214 项。
- main = origin/main = `ba47c97`（已推送）。平板第二轮修复 `7e19398`、验证技能 `6269961` 都在里面。
- 独立分支 `t3/add-whisper-channel` 已完成 Batch P1-2：按角色隔离私聊、私聊 SQLite 存档、定向 SSE、RN 面板；全套 PC/.NET/RN 自动测试已通过，尚未合入 main。要使用私聊，电脑与全部平板必须同步升级（`LESSONS.md` #46）；Flutter 备用端暂无私聊面板。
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

## 本轮工具与门禁（`b83e4ba`）
- 提交前检查改为按「暂存树」认通过记录：手动跑过 `check.ps1 -StagedOnly` 后，钩子直接沿用，不再重跑一遍全套（之前只在干净工作区生效，提交时永远用不上）。
- 新增 `pwsh -File scripts/worktree-status.ps1`：列出每个 worktree 的脏文件数、相对 main 多出的提交与增删行。接手第一件事就跑它——这次 3,268 行待合并工作就靠这个才没丢。
- `check.ps1` 新增交接一致性检查：HANDOFF 里的 `main` 指向不存在的提交算失败，落后 HEAD 两个以上提交起提示。
- `PcRebuildScopeContractTests` 修掉一个真问题：合并点之后的比对没开改名识别，一次文件改名被当成「删除测试文件」，合入后全量检查变红（提交时的钩子看不见，它比的是提交前的 HEAD）。现按 `R` 处理，直删测试仍拦。

- `PcRebuildScopeContractTests` 与 `scripts/test-pc-ui-scope.ps1` 修掉同一个真问题：合并点之后的比对没开改名识别，一次文件改名被当成「删除测试文件」。两处现都按 `R` 处理（`git diff -M`），直删测试仍拦。提交时的钩子看不见这类历史范围检查（它比的是提交前的 HEAD），只有合入后的全量才会报。

## 本机环境
- `.tools/flutter` 之前只有 107M、没有 `bin/`（解压半途中断）→ 已按 CI 钉的版本重装 **Flutter 3.47.8 / Dart 3.13.7**（`full-check.yml:100`），现在 `pwsh -File scripts/check.ps1` 全量能跑通。
- 全量检查的实测耗时：约 10 分钟（单测 716、UI 214、flutter analyze/145 测试/build web、RN 162、pc-ui 38）。

## 已修：授权写盘失败不再报成功
- 问题：`SaveAdmins`、`SaveGrants` 写盘失败只记日志、仍返回成功，重启后已撤销的权限会复活（用户 11-30 同意修）。
- 现在：两个保存方法返回布尔值，写盘失败就把内存改动回退，对外报失败；`SetDeviceAdmin` 还多带一个原因，平板收到 `STORAGE_FAILED`「保存失败，本次改动没有生效：电脑磁盘写不进去」，不再错报成「设备不在线」。
- 测试：`TabletCardViewStateTests` 两条（授权写不进、管理员写不进后回退），各自验证返回值、内存状态和授权数不变。

## 语音/听写现状（2026-11-30 查证，文档已同步）
- 电脑自己的听写：`AppComposition.cs:108` 在线引擎已配置就用 `OnlineDictationService`，否则用本地 `DictationService`（sherpa-onnx + Qwen3-ASR，ADR 0006）；生产界面里空格键/按钮触发（`apps/pc-ui/src/ProductionShell.tsx`），设置页选自动分段或手动按住。
- 平板说话两条路：① 系统键盘自带听写（零代码）；② RN App 内录音 PCM16k：开始时先发 `POST /tablet/say/started` 取消后台主动预判，松手后上传到 `POST /tablet/say/audio` 由**电脑本地** `DictationRecognizer` 识别；60 秒上限、并发 6 台、模型没备好 503。RN 端 `talkMode` 有按住/点击两档。
- **没有**做 iOS 26 App 内本机识别（SpeechAnalyzer）；`t3/ios-device-speech-transcription` 分支里的 Swift 从未编译，且挂在不主力的 Flutter 备份端。
- 文档修订：ADR 0007 加 11-28 录音上行修订；ADR 0012 加「主力端已换 RN」修订；新增 [ADR 0018](../docs/decisions/0018-tablet-rn-app.md)（RN 主力 + 语音两条路，兼记 ADR 0008 镜像被 0017 推翻）；`docs/user-guide.md` 平板段改写（删「平板不录音」与「镜像开发中」）。

## 已知发现（未修，用户没说修）
- `ResetAll` 不删授权文件。

## 其他
- 仓库已清理（11-30 夜第二轮，用户同意后执行）：删掉 6 个 worktree（cindy 后端、4 个 `dm-review-*`、chatgpt-review 副本）和 `cindy/backend-deferred` 分支，副本目录也一并删了。剩 2 个 worktree：主工作区 + `t3/ios-device-speech-transcription`。
- 删掉的 `cindy/backend-deferred`（`735ee2c`，10-29）是个过时方案：它要删 `PublicMessagePublisher.DiscardAsync`，而那方法现在 `HostViewModel.cs:788/841` 在用、`PcAuditRegressionTests` 在守，合进来会编译不过；同类问题 main 已用「代数 + 排干在途写盘」解完。需要找回看 reflog。
- 留着的 `t3/ios-device-speech-transcription`（`9a6315e`，11-28，9 文件 +636/-8）：Flutter 备份端的 iOS 系统语音插件（`AppleSpeechPlugin.swift` 292 行），Swift 从未编译过，也没在真机验过。要么抽成 RN 端参考文档后删，要么直接删，等用户定。
- 本地还剩两个非 main 分支：`materials/k16`（跟远端，审查用不合并）、`agent/minimax-backup-2026-10-22`（旧备份，要不要清待定）。
- 钩子改为 `.githooks/pre-commit`；删前的历史补丁在 `.local/patches/2026-11-30/`（看 README.txt）。
- Pi（DeepSeek）不汇报进度：两台电脑都加了 `~/.pi/agent/APPEND_SYSTEM.md`（中文进度句 + bash 必带 timeout），T3 的 Pi launchArgs 都设了 `--approve`。本机一次性子线程实测有效；改动前开的老线程读不到（自报规则里没有这条），用户新开的学院电脑线程有中文汇报。已解决。

## 下一步
1. 用户在 iPad 上测：`pwsh -File apps/tablet-rn/scripts/dev-ipad.ps1`，然后用 Expo Go 打开。
2. 想继续减法就派旧 WPF 界面那一块（单独任务，要连 UI 测试一起改写）。

## 先读
- 记忆：`pi-progress-append-system`、`dispatch-via-t3-not-magpie`、`expo-token-saved`。
- LESSONS 最后一条：有 demo 时派活单抄数值、用并排截图验收。

## 等用户回答
- `t3/ios-device-speech-transcription` 是抽成参考文档后删，还是直接删？
