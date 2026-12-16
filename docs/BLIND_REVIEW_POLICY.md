# Blind PR Review Policy & Audit Boundary

This policy defines how `localdm` enforces pre-merge blind code review to reduce author and confirmation bias while preserving immutable post-merge Git attribution and fast emergency incident response.

## 1. Pre-Merge Anonymized Surfaces

Before merge sign-off, all active review surfaces must omit contributor and coding-agent identity:

- **PR branch names**: Must use a neutral prefix (`feat/`, `fix/`, `chore/`, `refactor/`, `docs/`, `perf/`, `test/`). Identifying prefixes (`stitch/`, `claude/`, `antigravity/`, `cloud/`) are rejected by `.github/workflows/pr-metadata-lint.yml` and warned locally by `.githooks/pre-commit`.
- **PR titles & descriptions**: Use `.github/pull_request_template.md`. Omit contributor names, `@handles`, personal email addresses, self-assessment prose, and automated tool footers (such as `*Automated PR from Stitch Loop*`).
- **PR commit messages**: Omit `Co-Authored-By:` trailers and non-noreply personal email addresses in commit messages (`base..head`).
- **CI review bundles**: `.github/workflows/blind-review-bundle.yml` runs `scripts/build-blind-review-bundle.mjs` in parallel with `full-check.yml` and publishes the `blind-review-bundle` artifact (`diff.patch`, `packet.md`, `manifest.json`) after passing the automated metadata leak scanner.
- **Local blind code review**: Reviewers use `pwsh -File scripts/review-branch.ps1 -Ref <ref> -Blind` or `node scripts/prepare-blind-review.mjs --code --base <base> --head <head>` to generate a stripped patch and Clean-Room IV&V prompt card.
- **Automated review config**: `.chatgpt-review.json` must target the active `origin` repository slug, disable raw `post_comment` unless an explicit blind-diff mode is enabled, and include a blind-review rule in `notes` (enforced by `scripts/check-app-source.mjs`).

## 2. Review Sign-Off Enforcement (Portable Free-Tier Gate)

Because `localdm` is a private repository where GitHub `/rulesets` returns HTTP 403 on the current tier, sign-off is enforced portably by:

1. `.github/workflows/review-signoff.yml`: Requires at least one `APPROVED` review from a non-author reviewer on the current PR head commit SHA. Pushing a new commit after approval invalidates stale sign-off until re-approved.
2. `scripts/merge-gate.mjs`: Verifies `review-signoff` (via `--pr <number>` with `GITHUB_TOKEN`, `--review-signoff-file <json>`, or `--hotfix-override`) alongside `ssot`, `merge-tree`, `retired-shells`, and `artifact-provenance`.

## 3. Emergency Hotfix Override Rules

Emergency production fixes are never blocked by blind-review packaging:

- **Canonical override labels**: `hotfix`, `emergency-override` (legacy aliases `emergency-hotfix` and `hotfix-override` are also recognized consistently across all blind-review workflows).
- **Mandatory justification**: Any PR carrying an override label **must** include a non-empty `Override-Reason: <justification>` line in the PR description. Missing or placeholder reasons fail `.github/workflows/blind-review-override.yml` and `.github/workflows/review-signoff.yml`.
- **Append-only audit trail**: `.github/workflows/blind-review-override.yml` posts an append-only audit comment recording the label name, actor login, UTC timestamp, head commit SHA, and override reason (deduplicated per label + SHA + reason).
- **CI & merge-gate guardrails remain intact**: Overrides bypass only pre-merge blind-review masking/sign-off. All build, lint, and test jobs in `.github/workflows/full-check.yml` remain required, and `node scripts/merge-gate.mjs --branch <branch> --hotfix-override --override-reason "<reason>"` still enforces `merge-tree` conflict detection and `retired-shells` checks.
- **Local hotfix review**: Maintainers may run `pwsh -File scripts/review-branch.ps1 -Ref <ref>` without `-Blind` for urgent incident fixes.

## 4. Explicit Post-Merge Audit Boundary

**Git history on `main` is NEVER rewritten.**

- Pre-merge anonymization applies strictly to active review artifacts, PR templates/descriptions, branch naming, and local review banners.
- Real Git commit authors, committers, timestamps, and merge commit metadata on `main` are preserved verbatim for compliance, incident forensics, and audit trails (`git log --merges`).
- No workflow or script in this repository may rewrite commit author headers, force-push, or strip post-merge attribution.

## 5. GitHub Repository Label Provisioning

Maintainers should ensure the canonical labels defined in `.github/labels.yml` exist in GitHub repository settings (`Settings -> Labels`):

- `hotfix` (`#b60205`)
- `emergency-override` (`#d93f0b`)
