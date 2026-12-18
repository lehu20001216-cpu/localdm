# Blind Review Governance & Audit Boundary Policy

This policy defines the pre-merge blind-review controls, audited hotfix override procedure, and post-merge Git attribution boundary for `localdm`.

## 1. Pre-Merge Anonymization Boundary

To eliminate author and confirmation bias during code review, pre-merge review surfaces omit contributor and tool identities:

- **Pull Request Template (`.github/pull_request_template.md`)**: Uses neutral sections for change scope, verification, and risk notes with zero author or agent attribution.
- **Anonymized Blind Review Bundle (`.github/workflows/blind-review-bundle.yml` + `scripts/build-blind-review-bundle.mjs`)**: Deterministically builds a `blind-review-bundle` CI artifact containing:
  - `diff.patch` — stripped unified diff (`base...head`) with no commit author/committer headers (preserving source code identifiers and license headers).
  - `packet.md` — clean-room review summary listing changed files, inferred test scope, and reviewer checklist without self-assessment prose or contributor identity.
  - `manifest.json` — base/head SHAs, file inventory, SHA-256 checksums, and automated metadata leak-check results.
- **Local Pre-Commit Warning (`.githooks/pre-commit`)**: Prints a lightweight non-blocking warning if the local branch uses an identifying prefix or staged additions contain `Co-Authored-By:` / automated bot footers, while preserving existing `scripts/check.ps1 -StagedOnly -Quick` checks.

## 2. Audited Hotfix & Emergency Override Procedure

Production emergencies must never be blocked by pre-merge blind-review ceremony, while still maintaining a strict audit trail:

### Eligibility
An override is permitted only for time-critical production incidents, security hotfixes, or urgent release-blocking fixes.

### Required Steps
1. Apply the `hotfix` or `emergency-override` label to the pull request. All blind-review workflows (`blind-review-bundle.yml` and `blind-review-override.yml`) recognize only this canonical label set.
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

## 3. Immutable Post-Merge Git Attribution Boundary

Pre-merge anonymization applies **exclusively** to pre-merge review surfaces and artifacts. It must **never** alter Git history:

- Git commit `Author`, `AuthorDate`, `Committer`, `CommitDate`, and merge commit metadata on `main` remain completely authentic and unmasked.
- Neither CI workflows nor local blind-review scripts rewrite commits, strip Git author headers, or squash/amend history on `main`.
- Post-merge compliance audits can inspect `git log --merges` on `main` to verify authentic contributor and merger identities, alongside append-only override audit comments on any bypassed pull request.
