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
- 存在任何未打通接口、失败/未跑的测试或未验真机项时，汇报首行必须写明「未完全搞定（卡在：…）」；只有零失败、零跳过才准报通过。
- 局部小修不用先出对比图，直接改完给用户看；**按设计稿改界面/多页重构**严禁留旧壳凑绿灯或自批豁免：先做 1–2 页样板跑 `node scripts/verify-design-oracle.mjs` 并直接贴出「左设计稿｜右真实运行画面」并排印样等用户签字，未获看图批准严禁批量铺开、合入 `main`、覆盖本机软件或打 ipa；谁改过代码谁无权自判通过，必须拉只读盲审子代理（屏蔽施工方自评说明）独立核验。已有手势、按钮和 `docs/INVARIANTS.md` 不能丢。
- 组织者手册、真相、全部线索卡对所有平板随时开放，不加门槛；角色本仍长按逐页翻开。
- 可以读 `stories/` 里的全部原件来核对，但汇报、提交和日志里不写剧情。
- 所有给用户看的文字都用中文，包括进度说明。

## 常用入口

- C# 定向测试（先构建再加 `--no-build`，勿用 `--project` 触发 MTP 报错）：`dotnet build tests/LocalDm.Tests -v q && dotnet test tests/LocalDm.Tests --no-build --filter "FullyQualifiedName~关键字"`。
- 只预览范围用 `pwsh -File scripts/check.ps1 -Plan`。去掉 `-Plan` 会验证当前工作区相对 HEAD 的改动，含已有的其他任务。小改动优先直接指定测试文件。
- `-StagedOnly` 只按暂存路径选取，`-Since <提交>` 检查到 HEAD 的差异，`-Branch` 按与 main 的共同基线选择。测试读取磁盘文件，部分暂存时要核对范围。
- 正式全量用 `pwsh -File scripts/check.ps1 -Full`。仅复用相同干净树的全量记录，`-ForceCheck` 可强制重跑。
- 开发部署用 `pwsh -File scripts/dev-deploy.ps1 -StopRunning -Launch`。默认只做必要构建，`-CheckPcUi` 另跑 PC 前端检查，`-RequireWalk` 只核对已有实本走查记录。
- 完整构建用 `dotnet build LocalDm.slnx`（已开启 `UseArtifactsOutput`，导入 `. scripts/workspace-env.ps1` 后构建产物、运行态与审计缓存统一落到树外 `LOCALDM_STATE_ROOT`，源码树内零堆积）。
- 前端单仓用 `pnpm`（`pnpm-workspace.yaml` + `pnpm-lock.yaml`，全局 CAS 存储与主库同卷硬链接，不重复拷贝 `node_modules`）；新开 worktree 会由 `.githooks/post-checkout` 自动触发 `scripts/provision-worktree.ps1` 完成离线初始化；清理已合入空 worktree 与超期树外产物用 `pwsh -File scripts/worktree-status.ps1 -PruneMerged` 和 `pwsh -File scripts/prune-artifacts.ps1`。
- 平板闪退先拉崩溃报告：`pwsh -File scripts/ipad-device.ps1 crashes`，同一脚本还能看原生日志、查和装 ipa。
- 交付 ipa 前按 `apps/tablet-rn/README.md` 的真机清单验收。文件名带「未验收」的只装一台试，不发给其他人。
- 开局时调线索卡图、查角色读到第几页：`python scripts/story-query.py --help`。
- Current state: `HANDOFF.md`
- 画稿、改界面、翻新页面前先读 `DESIGN.md`，先发它要求的三行再动手。
- UI/UX review & mockup-adaptation standards: `CODING_STANDARDS.md`

## Rules and what enforces them
| Rule | Enforced by |
|---|---|
| UI text has no ✓ → ← › | `scripts/check-app-source.mjs` (full check + CI) |
| No parity-only appearance switches in app code | same script; fixture entries in `scripts/parity-flags-allow.json` |
| Repo files are LF (tests and shebang scripts parse `\n`) | `.gitattributes` `* text=auto eol=lf`; same script checks `#!` files |
| Design numbers come from generated spec, not hand-copied | `apps/pc-ui/src/design-literal-guard.test.ts` |
| Widescreen layout, dark scrollbars, reduced-motion overlays & real-data invariants | `apps/pc-ui/src/widescreen-layout-guard.test.ts` + `npm --prefix apps/pc-ui run test:widescreen` (global overrides in `apps/pc-ui/src/styles/global-widescreen.css`) |
| Dependency change ships its lock file | `scripts/check.ps1` staged check |
| Fresh worktree builds .NET | `scripts/check.ps1` restores unrestored projects |
| Fast commit checks | `.githooks/pre-commit` checks staged whitespace and dependency lock files only. All worktrees share the main checkout's copy: `git config core.hooksPath D:/2/dev/dm/.githooks`. |
| Formal Windows release | `packaging/windows/Publish.ps1` requires `scripts/check.ps1 -Full` |
| Optional UI evidence | `scripts/story-walk.mjs` and `docs/ui-redesign/parity/tools/r7/regress-guard.mjs` when needed |
| Design oracle landmarks, legacy-shell zeroing, waiver ledger & stage-gate | `scripts/verify-design-oracle.mjs` + `scripts/design-waivers.json` (waiver schema checked by `scripts/check-app-source.mjs`) |
