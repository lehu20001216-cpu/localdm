# PC 第二版总交接 · 给 dot · 2026-12-14

未完全搞定（卡在：两组未集成，首批最终回归中断，后五页缺真实宿主整体验证，新门禁尚未在集成版通过）。

> 2026-12-15 续接更新：双端执行稿见 [DOT.md](DOT.md)。下文是两位 Pi 停工时的 PC 快照。现已有 D:/2/dev/dm-v2-dot 集成树和分工树，先核对候选的 task.json 与最新用户授权，不要覆盖现场。

## 接手先定位

用户要求停下两个 Pi，均已确认 interrupted。lehu 的 retro 工具修复已经结束。请直接接续本地未提交成果。不要重置、清空、清理工作树、整树复制或只看分支提交。交接时三个工作区如下。

| 工作区 | 位置与基线 | 内容 |
|---|---|---|
| 主目录 | D:/2/dev/dm，main 95103c59 | 旧界面，最新规范、验收脚本和 CI 修改尚未提交。最新提交新增 DESIGN.md |
| A 首批 | D:/2/dev/.t3-worktrees/dm/t3-b2a09052-0c36e20da978f7a3，t3/v2-pc-library-settings，06686b46 | 剧本库、全部、看原件、设置、录音、启动、公开封面 |
| B 后五页 | D:/2/dev/.t3-worktrees/dm/t3-0a843e71-bd5cb87954270244，t3/implement-remaining-pc-pages，06686b46 | 导入、入座、主持、私发、揭秘、窄窗及卡面接口 |

先在三处分别看 git status --short、git diff --stat 和 git ls-files --others --exclude-standard。两棵树都存在未跟踪的生产文件，git diff 不会列出。主目录也有其他人的未提交修改，保留原样。不要用 git add -A。不要搬 .tmp-*、.dev-data、剧本、浏览器配置、日志或临时产物。上轮记录出现过按进程名全局停止 LocalDm 的命令，禁止复用；只管理本轮隔离实例的 PID。

## 用户已明确的目标

- 原批次以 PC 为主。现已加入平板原生移植，具体批次看 DOT.md。读主目录 CLAUDE.md、DESIGN.md、docs/design-port.md、CODING_STANDARDS.md、docs/INVARIANTS.md，改界面前按 DESIGN.md 先给功能清单、页面任务、真实压力样本。
- 真值为主目录 .local/design/第二版/第二版-电脑全部.html、功能对照.md、原稿最终生效的 新页/电脑.js 和 电脑.css。晚补的启动两态、公开封面和窄窗场控不在旧阶段 0 表。未画的子态、弹层、错误和窄窗沿用第二版风格。用户已让两组并行做完存量页面，未批准合并、部署或提交。
- PC 直接把原稿 DOM 转为 JSX，复用 CSS、SVG、伪元素、渐变、动画和计算公式。仅适配真实事件、数据、权限、可访问性和窗口。逐项给原稿行号、实现行号、必要差异及理由。不要在旧壳上叠样式或对截图重画。WPF 失败页做原生等效实现。
- 先用《请将我深埋》同阶段、主题、窗口对照，再覆盖本机全部六本。真实素材不等于真实宿主。区分缺资源、未授权与加载失败，不自动代用户授权公开，不把私聊和未授权内容投上公屏，不改现有存档，不上传剧本。

## A 已落盘和缺口

- 重点看 apps/pc-ui/src/ProductionLibraryScreen.tsx、P5Settings.tsx、LibraryCoverPicker.tsx、ProductionShell.tsx、styles/ 及 src/LocalDm.App/PcUi/PcWebViewWindow.cs。别漏未跟踪的 apps/pc-ui/src/generated/v2-pc.css 和 tests/LocalDm.UiTests/PcFailureViewLayoutTests.cs。
- A/.tmp-evidence/real-host/shots/ 有真实 WebView2 的 wide-03-detail-1 至 6、wide-08-settings、wide-09-record、narrow-*、final-01 至 05 和两张 wpf-failure-*.png。final-02-shelf-buryme.png、final-03-detail-overview.png 是同本重点。A/.dev-data/design-oracle/final1017/ 是更早的模拟桥五页结果，不是最终实本签字图。
- 快速连续操作曾触发 stale-context，慢速重拍没有证明它已修。优先复现选书后快速开关详情及切换快照，核对公开封面有候选、无候选、恢复、拒绝及失败。最后一条 Vitest 被停止，中断后需复跑 production-library、production-settings、design-literal-guard、design-keyframes-guard；另核对听写 E2E 和 PcFailureViewLayoutTests。早期全绿不能代表最终版本。

## B 已落盘和缺口

- 重点看 ProductionShell.tsx、ProductionWizardP2.tsx、main.tsx、pc-shell-contract.ts、e2e/visual-matrix-bridge.ts、styles/ported/reveal.css、PcIpcGuard.cs、PcShellCommandRouter.cs、PcWebViewWindow.cs、HostViewModel.cs 及对应测试。
- 未跟踪的 apps/pc-ui/src/components/ 下有 PrivateClueCards、ProductionPrepStage、TruthRevealStage、V2HostRightPanel、V2Icon、V2PhaseDial，另有 styles/v2-stage.css、production-card-image-scope.test.tsx 和 tests/LocalDm.Tests/PcCardImageScopeTests.cs。
- B/.dev-data/design-oracle/final/verdict.md 与 proof-sheet-pc-live.png 是旧工具、真实包素材加 Chromium 模拟桥。共十页中 B 负责的五页过，另外五页为 A 未集成的旧界面。B/.dev-data/real-books/summary.json 和 real-narrow/ 是较早的覆盖证据。最后一次定向 Vitest 显示 7 个文件通过，之后又改了二维码 CSS 并重建。复核生产宿主及 C# 权限测试，不能把模拟图当 WebView2。
- 旧盲审的复查清单为背景与头像来源、顶栏、独立朗读条、胶囊输入和发送圆钮、辅助入口及回退、真实多类别卡墙、二维码对比度与静区、导入文件夹页签。卡墙改过公式，检查 give()、实测宽高比和 1100px 阈值。确认可私发与已公开的资源范围、跨局失效、缓存和回执，测试脚本不能挑最大卡组代替真实阶段。无图或无授权保留安全回退。

## dot 下一步顺序

1. 先收拢 A、B 各自允许的源码与未跟踪文件到独立候选树，带上主目录最新工具与规范。仅按分支合并拿不到未提交文件。ProductionShell.tsx 和 PcWebViewWindow.cs 两边都改过，按共同基线逐段合并，保留 A 的启动失败、顶栏及 B 的主持、资源路由。另比较主目录和 A 的 design-keyframes-guard.test.ts，别覆盖已有守卫。
2. 先修 A 的快速操作竞态并核查 B 的卡面权限，重建后做受影响的前后端测试。按 docs/design-port.md 作真实采集。主目录的 scripts/design-*.mjs、design-real-books.ps1、prepare-blind-review.mjs 和 docs/design-port.md 尚未跟踪。不要误用两棵工作树旧脚本。
3. lehu 复核工具测试 5 项和前端守卫 9 项通过。主目录 .dev-data/design-oracle/retro-real3/ 真实宿主六本均打开，图片失败 0；旧界面两页被拒。retro-all-4/ 合成十页均被拒。这是工具负例，不是 A 或 B 的验收结果。集成候选还要验证新版正向通过。
4. 逐页记录同版本的合成回归、实本对照、真实 WebView2，单独补启动、封面、弹层与窄窗。交只读独立盲审，给用户看左稿右实拍并排图。未经用户批准，不签字、不提交、不合入 main、不部署、不打 IPA。不要自行启动其他施工代理。

## 要记得
- 现行唯一设计真值在 `.local/design/第二版/`（`第二版-电脑全部.html`、`第二版-平板全部.html`）；根目录未跟踪的 `docs/ui-redesign/` 为第一代退役旧稿，勿再引用。
- 25 条行为底线见 `docs/INVARIANTS.md`，探针只读校验命令：`python .dev-data/invariants/mutate.py --check`（已接入 `scripts/check.ps1 -Full`）。
- 阅读进度写入带局次和认领身份，电脑和全部平板发版时须同步换包。

## 先读
- 规则和命令：`CLAUDE.md`；界面审查与洁净室盲审规范：`CODING_STANDARDS.md`；行为不变量：`docs/INVARIANTS.md`。
