# Blind Review Governance & Audit Boundary Policy

This policy defines the pre-merge blind-review controls, independent review sign-off gate, audited hotfix override procedure, and post-merge Git attribution boundary for `localdm`.

## 1. Pre-Merge Anonymization Boundary

To eliminate author and confirmation bias during code review, pre-merge review surfaces omit contributor and tool identities:

- **Pull Request Template (`.github/pull_request_template.md`)**: Uses neutral sections for change scope, verification, and risk notes with zero author or agent attribution.
- **PR Metadata Lint (`.github/workflows/pr-metadata-lint.yml`)**: Validates that pull request head branches avoid identifying prefixes (`stitch/`, `claude/`, `antigravity/`, `cloud/`), and that PR titles, PR bodies, and commit messages omit automated bot footers (`*Automated PR from Stitch Loop*`), personal email addresses, `@handle` attributions, and `Co-Authored-By:` trailers.
- **Anonymized Blind Review Bundle (`.github/workflows/blind-review-bundle.yml` + `scripts/build-blind-review-bundle.mjs`)**: Deterministically builds a `blind-review-bundle` CI artifact containing:
  - `diff.patch` — stripped unified diff (`base...head`) with no commit author/committer headers (preserving source code identifiers and license headers).
  - `packet.md` — clean-room review summary listing changed files, inferred test scope, and reviewer checklist without self-assessment prose or contributor identity.
  - `manifest.json` — base/head SHAs, file inventory, SHA-256 checksums, and automated metadata leak-check results.
- **Local Pre-Commit Warning (`.githooks/pre-commit`)**: Prints a lightweight non-blocking warning if the local branch uses an identifying prefix or staged additions contain `Co-Authored-By:` / automated bot footers, while preserving existing `scripts/check.ps1 -StagedOnly -Quick` checks.

## 2. Independent Review Sign-Off Rules

All standard pull requests must pass `.github/workflows/review-signoff.yml` before merge:

- Requires at least **one `APPROVED` review** from a **non-author human reviewer** on the **current head commit SHA**.
- Active `CHANGES_REQUESTED` reviews block sign-off until resolved and re-approved.
- Pushing a new commit after approval invalidates the previous sign-off until fresh approval is submitted for the new head SHA.
- Workflow step summaries report only neutral status and commit SHA information without printing author or reviewer handles.
- Because `review-signoff.yml` operates via portable GitHub Actions checks (`contents: read`, `pull-requests: read`), it works on private repositories without requiring GitHub Rulesets.

## 3. Audited Hotfix & Emergency Override Procedure

Production emergencies must never be blocked by pre-merge blind-review ceremony, while still maintaining a strict audit trail:

### Eligibility
An override is permitted only for time-critical production incidents, security hotfixes, or urgent release-blocking fixes.

### Required Steps
1. Apply the `hotfix` or `emergency-override` label to the pull request. All blind-review governance workflows (`pr-metadata-lint.yml`, `blind-review-bundle.yml`, `blind-review-override.yml`, and `review-signoff.yml`) recognize only this canonical label set.
2. Add a single non-empty line to the pull request body:
   ```text
   Override-Reason: <concise incident justification or ticket reference>
   ```
   Placeholder values (`TBD`, `TODO`, `N/A`, `none`) are rejected.
3. `.github/workflows/blind-review-override.yml` validates the `Override-Reason:` line and posts an **append-only audit comment** on the pull request recording:
   - Override label(s)
   - Actor login
   - UTC timestamp
   - Head commit SHA
   - Override reason

### Guardrails
- Emergency overrides **never** skip standard build, lint, or test CI workflows (`.github/workflows/full-check.yml`).
- Override audit comments are append-only and must not be deleted or edited to obscure history.

## 4. Immutable Post-Merge Git Attribution Boundary

Pre-merge anonymization applies **exclusively** to pre-merge review surfaces and artifacts. It must **never** alter Git history:

- Git commit `Author`, `AuthorDate`, `Committer`, `CommitDate`, and merge commit metadata on `main` remain completely authentic and unmasked.
- Neither CI workflows nor local blind-review scripts rewrite commits, strip Git author headers, or squash/amend history on `main`.
- Post-merge compliance audits can inspect `git log --merges` on `main` to verify authentic contributor and merger identities, alongside append-only override audit comments on any bypassed pull request.
