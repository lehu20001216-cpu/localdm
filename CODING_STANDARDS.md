# Coding & UI/UX Review Standards

Read during code review. Mechanical checks live in Vitest/ESLint/`scripts/check-app-source.mjs`; this file holds judgement calls a linter cannot substitute for.

## 1. Design Mockup vs. Production Adaptation
- Treat design HTML (`docs/ui-redesign/`) as direction for visual hierarchy, tokens, and motion — adapt layout and interaction to real runtime data.
- Support arbitrary data cardinality (`0 / 1 / 3 / 5 / N` items), long real text (`200+` chars CJK + mixed ASCII), and wide desktop viewports (`1440px–1920px`).
- Expose only actions backed by real host/server protocols. When a protocol capability does not exist yet, render a read-only preview instead of a disabled primary CTA.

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
