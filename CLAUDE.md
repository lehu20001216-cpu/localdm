# LocalDm
.NET 10 + WPF + React/RN monorepo.
- Build: `dotnet build LocalDm.slnx`
- Test: `dotnet test tests/LocalDm.Tests`
- Full check: `pwsh -File scripts/check.ps1`
- Current state: `HANDOFF.md`

## Rules and what enforces them
| Rule | Enforced by |
|---|---|
| UI text has no ✓ → ← › | `scripts/check-app-source.mjs` (check.ps1 + CI) |
| No parity-only appearance switches in app code | same script; fixture entries in `scripts/parity-flags-allow.json` |
| Repo files are LF (tests and shebang scripts parse `\n`) | `.gitattributes` `* text=auto eol=lf`; same script checks `#!` files |
| Design numbers come from generated spec, not hand-copied | `apps/pc-ui/src/design-literal-guard.test.ts` |
| Dependency change ships its lock file | `scripts/check.ps1` staged check |
| Fresh worktree builds .NET | `scripts/check.ps1` restores unrestored projects |
| Nothing is committed unchecked | `.githooks/pre-commit` |
| Parity scenes never regress | `docs/ui-redesign/parity/tools/r7/regress-guard.mjs` (local, run per handoff) |
