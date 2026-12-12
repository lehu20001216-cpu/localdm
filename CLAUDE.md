# LocalDm
.NET 10 + WPF + React/RN monorepo.
- Build: `dotnet build LocalDm.slnx`
- Test: `dotnet test tests/LocalDm.Tests`
- Full check: `pwsh -File scripts/check.ps1`
- PC hot-deploy: `pwsh -File scripts/dev-deploy.ps1 -SkipChecks -StopRunning -Launch`
- UI acceptance on a real story (full game, screenshots, overlap + gesture checks): `node scripts/story-walk.mjs --story 年轮`; look at the screenshots, not only the report
- Current state: `HANDOFF.md`
- UI/UX review & mockup-adaptation standards: `CODING_STANDARDS.md`

## Rules and what enforces them
| Rule | Enforced by |
|---|---|
| UI text has no ✓ → ← › | `scripts/check-app-source.mjs` (check.ps1 + CI) |
| No parity-only appearance switches in app code | same script; fixture entries in `scripts/parity-flags-allow.json` |
| Repo files are LF (tests and shebang scripts parse `\n`) | `.gitattributes` `* text=auto eol=lf`; same script checks `#!` files |
| Design numbers come from generated spec, not hand-copied | `apps/pc-ui/src/design-literal-guard.test.ts` |
| Widescreen layout, dark scrollbars, reduced-motion overlays & real-data invariants | `apps/pc-ui/src/widescreen-layout-guard.test.ts` + `npm --prefix apps/pc-ui run test:widescreen` (global overrides in `apps/pc-ui/src/styles/global-widescreen.css`) |
| Dependency change ships its lock file | `scripts/check.ps1` staged check |
| Fresh worktree builds .NET | `scripts/check.ps1` restores unrestored projects |
| Nothing is committed unchecked | `.githooks/pre-commit` |
| UI is walked on a real story before it ships | `scripts/dev-deploy.ps1` refuses without a passing `story-walk` of the same UI code |
| Parity scenes never regress | `docs/ui-redesign/parity/tools/r7/regress-guard.mjs` (local, run per handoff) |
