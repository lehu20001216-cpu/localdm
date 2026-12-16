# Coding & UI/UX Review Standards

Read during code review. Mechanical checks live in Vitest/ESLint/`scripts/check-app-source.mjs`; this file holds judgement calls a linter cannot substitute for.

## 1. Design Oracle & Waiver Governance
- PC 代码审查按 `docs/design-port.md` 核对原稿最终生效的模板、样式、SVG 和计算与生产实现的逐项对应。保留业务状态、命令、权限及无障碍。重点问清每一处偏离是否确因平台或真实数据需要。用旧布局叠样式、经验公式重画、截图充当界面或把原型整页嵌入均应退回。
- 平板 React Native 和 WPF 原生失败窗口按平台能力等效实现。未单画状态复用相邻控件和视觉层级。不得用设计样例扩大公开范围。设计稿缺素材与真实资源加载失败应分别核查。
- 代码审查先查来源、脱敏 diff 与行为（`scripts/prepare-blind-review.mjs --code` / `scripts/review-branch.ps1 -Blind`），视觉盲审另给只读审查者原稿、请求、行为底线和印样。施工方的自评和解释不进入盲审材料；完整规则与审计边界见 `docs/BLIND_REVIEW_POLICY.md`。
- Support arbitrary data cardinality (`0 / 1 / 3 / 5 / N` items), long real text (`200+` chars CJK + mixed ASCII), and desktop viewports (`1366px–1920px`) through elastic sizing within the design's layout — **never** by falling back to legacy v1 shells (`ported/` layouts, `<select>` voice pickers, inline voice-recording cards, sidebar clue-dispatch dropdowns, multi-row color-block spines, or wide pill primary CTAs where the oracle uses circular stamps/dials).
- Expose only actions backed by real host/server protocols. When a protocol capability does not exist yet, render a read-only preview instead of a disabled primary CTA.
- **Zero-Authority Waiver Rule**: Implementer and reviewer agents have zero authority to waive design components or author unilateral "cannot match mockup" tables. Any conflict between the design oracle and `docs/INVARIANTS.md`, privacy rules, or host capabilities must stop and surface as an explicit **Deviation Request** for user approval; approved waivers exist only in `scripts/design-waivers.json` with approval date and verbatim user quote.

## 2. Overlay & Focus Lifecycle
- Every non-modal overlay supports light dismiss (outside click + global `Esc` with focus return) and auto-dismisses on primary commit actions (such as advancing a phase).
- Under `prefers-reduced-motion: reduce`, remove transitions/animations while preserving closed-state invisibility (`opacity: 0`).
- Keep scroll containers full-width inside their layout track with an inner centered reading column (`max-width` + `margin-inline: auto`), and isolate header, scroll body, status text, composer, and timeline in non-overlapping tracks.

## 3. Touch, Safe Area & Accessibility (Tablet RN)
- Keep interactive touch targets at least `44pt` (iOS) / `48dp` (Android), expanding smaller visual controls with `hitSlop` rather than altering visual parity geometry.
- Apply safe-area insets on every full-screen route and keyboard inset handling on every text-entry screen.
- Give interactive `Pressable` controls explicit `accessibilityRole`, Chinese `accessibilityLabel`, and `accessibilityState` where stateful.

## 4. Regression & Honesty
- Account for every gesture, button and menu entry a diff removes: name where the user now finds it, or restore it.
- Behaviour owned by the OS or a native host (modals, orientation, permissions, WebView2 requests) counts as verified only in the packaged app. When the evidence comes from Expo Go, Jest or Vitest, the report says 「正式包未验证」.
- Show a value only when the data carries it; an unknown duration, player count or status is left out, never defaulted.
- Any floating panel that holds text sits on an opaque or fully blurred ground, so nothing behind it reads through.

## 5. Multi-Agent Acceptance, IV&V & Visual Proof-Sheet Gates
- **No Self-Referential Baselines**: Never record a branch's own output as its visual snapshot baseline. Visual and structural verification compares against the external design oracle via `node scripts/verify-design-oracle.mjs`.
- **Negative-Baseline Gate Qualification**: Any new visual or structural gate must fail (exit non-zero) against the unmigrated legacy UI before its pass verdict counts.
- **Hard Stage-Gate**: Multi-page UI work runs slice-by-slice (`--allow-pages`). Touching pages outside the active slice before human sign-off on the pilot proof sheet is rejected. Never merge to `main`, run `scripts/dev-deploy.ps1` onto the live install, or trigger IPA builds before explicit user sign-off on full visual proof sheets.
- **Separation of Duties & Clean-Room IV&V (Code + Visual)**: Any agent that edits code in a branch loses acceptance sign-off authority. Both code review and UI acceptance require a read-only clean-room reviewer blinded to author identity, branch/tool attribution, and implementer self-reports:
  - **Code diff blind review**: Generate an anonymized patch and Clean-Room IV&V prompt via `node scripts/prepare-blind-review.mjs --code --base <base> --head <head>`, `pwsh -File scripts/review-branch.ps1 -Ref <ref> -Blind`, or the CI `blind-review-bundle` artifact before pre-merge sign-off (`review-signoff` + `scripts/merge-gate.mjs`).
  - **Visual blind review**: Supply only the user request, design oracle HTML, `docs/INVARIANTS.md`, and rendered screenshots via `node scripts/prepare-blind-review.mjs --oracle-dir <dir>`.
  - **Hotfix Override & Post-Merge Audit Boundary**: Urgent production fixes may bypass pre-merge blind-review masking via the documented `hotfix` / `emergency-override` label with `Override-Reason:` (or `review-branch.ps1` without `-Blind` / `merge-gate.mjs --hotfix-override`). Post-merge Git history on `main` NEVER rewrites commit authors or merge attribution; see `docs/BLIND_REVIEW_POLICY.md`.
- **Mandatory Proof-Sheet Escalation**: Every UI acceptance report must present high-resolution `Left: Design Oracle | Right: Real Target Runtime` contact sheets (`proof-sheet-*.png`) up front, alongside the count of unapproved structural deviations. Text-only green reports are invalid.
