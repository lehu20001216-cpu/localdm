# LocalDm
.NET 10 + WPF + React/RN monorepo.
## 验证原则（适用于主代理和子代理）

按变更风险选择能回答当前问题的最小验证。以下是可选范围，无须逐级执行。

- 文档、注释、简单文案只看 diff。尺寸、颜色等样式调整按需查看受影响页面。
- 局部功能、动画、交互只验证改动行为，优先指定用例或文件。手感与视觉效果需要实际观察，单测通过不能代替真机体验。
- 权限、投票、存档、状态机、跨端协议要覆盖关键分支、失败路径及受影响调用方。静态分析可能漏掉动态加载、原生模块和跨端依赖，按实际风险补专项验证。
- 全量仅用于正式发布、架构或基础依赖大改、有明确跨模块回归风险或用户明确要求。实本走查、全页面截图、视觉回归按需单独安排，日常修改和交接不默认执行。
- 共享已验证的代码范围、命令、结果和局限。输入与环境未变时复用结果，主代理审查证据即可。证据足够就停止，扩大验证前说明具体风险。新增永久检查前评估耗时和重复覆盖。

## 用户定的规矩

- 提交前只按路径暂存或 `git add -u`（禁止 `git add -A` 扫入参考/输出大目录），先汇报改了什么，等用户批准再 `git commit`。
- 存在任何未打通接口、失败/未跑的测试或未验真机项时，汇报首行必须写明「未完全搞定（卡在：…）」；只有零失败、零跳过才准报通过。机器可读版是验收汇报 report.json 的三种状态。
- 按稿改界面、接手或验收前读 `docs/design-port.md`。PC 直接移植原稿源码，平板原生适配。多页先做 1–2 页，独立盲审后贴并排图等用户签字再铺开。不得自批、丢失已有行为或未签字合入 main、打 IPA。覆盖本机安装不需要签字（12-19 用户定）。局部小修无需先出图。
- 组织者手册、真相、全部线索卡对所有平板随时开放，不加门槛；角色本仍长按逐页翻开。
- 可以读 `stories/` 里的全部原件来核对；剧本页图、原件截图可以提交并推到公开的 origin，不用再问。汇报、提交说明和日志的文字里不写剧情。

## 常用入口

- C# 定向测试（先构建再加 `--no-build`，勿用 `--project` 触发 MTP 报错）：`dotnet build tests/LocalDm.Tests -v q && dotnet test tests/LocalDm.Tests --no-build --filter "FullyQualifiedName~关键字"`。
- 只预览范围用 `pwsh -File scripts/check.ps1 -Plan`。去掉 `-Plan` 会验证当前工作区相对 HEAD 的改动，含已有的其他任务。小改动优先直接指定测试文件。
- `-StagedOnly` 只按暂存路径选取，`-Since <提交>` 检查到 HEAD 的差异，`-Branch` 按与 main 的共同基线选择。测试读取磁盘文件，部分暂存时要核对范围。
- 正式全量用 `pwsh -File scripts/check.ps1 -Full`。仅复用相同干净树的全量记录，`-ForceCheck` 可强制重跑。
- 平板 RN ESLint 检查：`pnpm run tablet:lint`；增量选测回退与跳过防护契约测试：`node --test scripts/check-selector.test.mjs`。
- 开发部署用 `pwsh -File scripts/dev-deploy.ps1 -StopRunning -Launch`。默认只做必要构建，`-CheckPcUi` 另跑 PC 前端检查，`-RequireWalk` 只核对已有实本走查记录。HEAD 不等于 origin/main（有未推送或未拉取的提交）时拒绝部署，`-AllowDrift` 仅应急。
- 完整构建用 `dotnet build LocalDm.slnx`（已开启 `UseArtifactsOutput`，导入 `. scripts/workspace-env.ps1` 后构建产物、运行态与审计缓存统一落到树外 `LOCALDM_STATE_ROOT`，源码树内零堆积）。
- 前端单仓用 `pnpm`（`pnpm-workspace.yaml` + `pnpm-lock.yaml`，全局 CAS 存储与主库同卷硬链接，不重复拷贝 `node_modules`）；新开 worktree 会由 `.githooks/post-checkout` 自动触发 `scripts/provision-worktree.ps1` 完成离线初始化；清理已合入空 worktree 与超期树外产物用 `pwsh -File scripts/worktree-status.ps1 -PruneMerged` 和 `pwsh -File scripts/prune-artifacts.ps1`。
- 平板闪退先拉崩溃报告：`pwsh -File scripts/ipad-device.ps1 crashes`，同一脚本还能看原生日志、查和装 ipa。
- 交付 ipa 前按 `apps/tablet-rn/README.md` 的真机清单验收。文件名带「未验收」的只装一台试，不发给其他人。
- 开局时调线索卡图、查角色读到第几页：`python scripts/story-query.py --help`。
- Android 平板 SIL 预览与声明式验收（黄金快照 / 指纹按需构壳 / 隔离沙盒 / T3 `agent-device` 验收）：`pwsh -File scripts/android-sil-build.ps1 -SaveGolden` → `pwsh -File scripts/dev-sil.ps1 -Android -Story 请将我深埋` → `node scripts/android-sil-accept.mjs --plan`。
- 真实 AI 主持隔离演练（不碰正式存档，日志落盘树外）：`pwsh -File scripts/host-rehearsal.ps1 -Story 请将我深埋 -Model claude/opus-5.5`。
- 发包或跨端同步核查前先比对云端漂移：`git fetch origin --prune && git rev-list --left-right --count HEAD...origin/main`。
- Current state: `HANDOFF.md`（仅作最新基线指针，详细实况以 `git log -n 10` 与 `docs/audit/` 为准）
- 画稿、改界面、翻新页面前先读 `DESIGN.md`，先发它要求的三行再动手。
- UI/UX review & mockup-adaptation standards: `CODING_STANDARDS.md`
- Active v2 UI design oracle (PC + Tablet HTML): `.local/design/第二版/` (the legacy ui-redesign drafts are retired; PC shares Chromium WebView2 and ports design HTML/CSS/SVG directly)
- Behavioral safety invariants & mutation probe: `docs/INVARIANTS.md` + `python scripts/invariants/mutate.py --check`

## Rules and what enforces them
| Rule | Enforced by |
|---|---|
| UI text has no ✓ → ← › | `scripts/check-app-source.mjs` (full check + CI) |
| Repo files are LF (tests and shebang scripts parse `\n`) & `.githooks/*` executable (`100755`) | `.gitattributes` `* text=auto eol=lf`; `scripts/check-app-source.mjs` checks `#!` LF and `git ls-files --stage -- .githooks` mode `100755` |
| Theme contrast & non-dangling CSS custom properties | `apps/pc-ui/src/design-literal-guard.test.ts` |
| Widescreen layout, dark scrollbars, reduced-motion overlays & real-data invariants | `apps/pc-ui/src/widescreen-layout-guard.test.ts` + `pnpm --filter localdm-pc-ui run build && pnpm --filter localdm-pc-ui run test:widescreen` (global overrides in `apps/pc-ui/src/styles/global-widescreen.css`) |
| Local paths in tracked docs exist (docs headed `> 历史快照` are skipped) | `scripts/check-doc-links.mjs` (`check.ps1` when a `.md` is staged, and `-Full`) |
| Dependency change ships its lock file | `scripts/check.ps1` staged check |
| Fresh worktree builds .NET | `scripts/check.ps1` restores unrestored projects |
| Fast commit checks | `.githooks/pre-commit` checks staged whitespace, locks, active design scope and changed gate tests. All worktrees share the main checkout's copy: `git config core.hooksPath D:/2/dev/dm/.githooks`. |
| Formal Windows release | `packaging/windows/Publish.ps1` requires `scripts/check.ps1 -Full`, emits `artifacts/SHA256SUMS.txt` + `artifacts/windows-build-record.json` (verify with `sha256sum -c artifacts/SHA256SUMS.txt` or `Get-FileHash -Algorithm SHA256`). Unsigned local publish smoke check: `dotnet restore src/LocalDm.App/LocalDm.App.csproj -r win-x64 && dotnet publish src/LocalDm.App/LocalDm.App.csproj -c Release -r win-x64 --self-contained true -p:PublishProfile=WinX64 -p:SkipPcUiBuild=true` |
| UI evidence & handoff | `docs/design-port.md` (current design, real books, isolated WebView2, review, sign-off) |
| Design oracle landmarks, legacy-shell zeroing, waiver ledger & stage-gate | `scripts/verify-design-oracle.mjs` + `scripts/design-waivers.json` (waiver schema checked by `scripts/check-app-source.mjs`) |
| Artifact HEAD provenance & merge-tree gate | `scripts/provenance.mjs` + `scripts/merge-gate.mjs` (provenance run by `dev-deploy.ps1`, merge gate by CI `full-check.yml`; the optional active-candidate pointer file is absent, so its lock is skipped; tested by `provenance-merge-gate.test.mjs`) |
| Real-book & visual evidence provenance hard gate (all PC & Tablet pages, zero synthetic/placeholder fallback, bookSource+HEAD watermarking, cache-busted PR URLs) | `scripts/real-book-guard.mjs` + `scripts/design-evidence.mjs` + `scripts/verify-design-oracle.mjs` + `scripts/prepare-blind-review.mjs` + `scripts/provenance.mjs` + `scripts/merge-gate.mjs` (tested by `design-evidence.test.mjs`, `provenance-merge-gate.test.mjs`, `blind-review.test.mjs`) |
| 验收文件锁定、范围、修前失败修后通过、变异测试、汇报溯源 | scripts/acceptance/*.mjs（pre-commit 经 check.ps1 -Quick 跑 guard；CI `.github/workflows/acceptance-guard.yml` 用目标分支的脚本跑 guard，`acceptance.yml` 跑其余）|
