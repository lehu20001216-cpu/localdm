# Tablet Red-Green Verification & Device Acceptance Guide

This guide documents how `apps/tablet-rn` is verified in automated Linux CI (Expo Web + Playwright) and how native-only hardware checks are signed off before release.

## 1. Automated CI Gate (Expo Web + Playwright)

Every PR touching `apps/tablet-rn` runs:

1. **Anti-gaming static check**: `node scripts/check-e2e-antigaming.mjs` and `pnpm run lint` block `waitForTimeout`, direct `scrollTop`/`scrollLeft` writes, `scrollIntoView*`, inline `style.minHeight` mutations, `{ force: true }` Playwright actions, raw DOM `.click()` inside `evaluate()`, and unasserted `screenshot()` calls.
2. **Device acceptance schema check**: `node scripts/validate-device-acceptance.mjs` ensures `apps/tablet-rn/device-acceptance.json` retains all 13 required check IDs, valid statuses (`pending` | `passed` | `failed`), and requires non-empty `evidence` + `tested_at` for any check marked `passed`.
3. **Expo Web Playwright E2E (`768x1024` portrait & `1180x820` landscape)**:
   ```bash
   cd apps/tablet-rn
   pnpm run build:web
   pnpm run test:e2e:web
   ```
   Covers lobby rendering (populated and empty), modal open/close without clipping or overlay collision, reader spread rendering, and real `page.mouse.wheel(...)` scrolling.

## 2. Red-Green Protocol

Before merging any layout, scroll, or modal fix:

1. **Red**: Confirm the failure reproduces before the fix (or confirm that injecting a banned shortcut like `waitForTimeout(200)` or `el.scrollTop = 100` fails `node scripts/check-e2e-antigaming.mjs` and `pnpm run lint`, and a broken scroll container fails the `mouse.wheel` `scrollTop` delta assertion).
2. **Green**: Apply the fix and re-run `node scripts/check-e2e-antigaming.mjs`, `pnpm run lint`, `pnpm run typecheck`, `pnpm run test:ci`, and `pnpm run test:e2e:web`. All checks must pass with `retries: 0`.

## 3. Native-Only Hardware Checks (Release Sign-Off)

Native iOS/Android hardware behaviors cannot be verified in Expo Web and remain tracked in `apps/tablet-rn/device-acceptance.json`:

- Camera QR code scanning (`scan_join_empty_lobby`)
- Tactile haptics and multi-finger gesture rollback (`second_finger_rollback`, `rite_unaided`)
- OS force-quit and cold reopen lifecycle (`force_quit_reopen`, `upgrade_from_faulty_build`)
- Native crash delta and signed IPA/APK export (`experience_export`, `crash_delta`)

Before cutting a release build, fill all 13 checks with real device evidence and run the strict release gate:

```bash
node scripts/validate-device-acceptance.mjs --release
```

This command exits non-zero until every check is marked `passed` with non-empty `evidence`, valid SHA-256 hashes, `signed_bundle_id`, `tested_at`, and `new_crashes === 0`.
