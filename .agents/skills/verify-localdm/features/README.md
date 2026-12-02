# LocalDm desktop verification map

This directory is the maintained source for verifying the user-facing behavior of the LocalDm Windows desktop host (`LocalDm.exe` + embedded WebView2 `apps/pc-ui` + local tablet HTTP server). Read this index before driving the app, then use the matching feature file as the recipe.

## Baseline preconditions

- Launch `LocalDm.exe` with `LOCALDM_DATA_ROOT` set to `artifacts/verify-localdm/data` (disposable, seeded by `scripts/visual/mkdemo.cs`).
- Ensure no other `LocalDm.exe` instance is running unless `-AllowParallel` is explicitly required.
- Run `pwsh -NoProfile -File .agents/skills/verify-localdm/scripts/verify-localdm.ps1 doctor` and require valid PID, HWND, UIA root, and `/tablet/identify` returning `app: "localdm"`.
- Never point `LOCALDM_DATA_ROOT` at `%LOCALAPPDATA%\LocalDm` or load `stories/` / `.appdata/`.

## Driving conventions

- Start every recipe from the baseline state unless its preconditions say otherwise.
- Prefer UIA accessible names and control patterns (`InvokePattern` / `SelectionItemPattern`) over screen coordinates.
- Drive UI actions through `.agents/skills/verify-localdm/scripts/verify-localdm.ps1` or Windows `UIAutomationClient`.
- Capture window screenshots with `scripts/ui-shot.ps1` (`PrintWindow`) so occluded windows still render cleanly.
- Do not remove `artifacts/verify-localdm/evidence/` during cleanup.

## Proof and skip reporting

- Capture both the user action and the resulting state, not only the final screen.
- UI proof includes a `.png` screenshot and a `.uia.txt` control-tree snapshot.
- Tablet-sync proof includes `/tablet/identify` and `/tablet/catalog` JSON responses plus the HTTP status of `/tablet/claim`.
- Settings proof includes a read-only copy of `settings.json` from `LOCALDM_DATA_ROOT`.
- Report any unreachable path with the attempted command and unmet precondition; never weaken a journey to pass.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior, followed by four H2 sections in order:
1. `Sub-features`
2. `How to get to it (user POV)`
3. `Driving it with verify-localdm`
4. `Gotchas`

## Features

- [Library & launch](./library-launch.md) covers viewing the synthetic bookshelf and starting a session from the library.
- [Host workspace](./host-workspace.md) covers entering the host workspace, toggling the session log drawer, and checking stage controls.
- [Settings](./settings.md) covers opening settings, inspecting model/voice/theme/context-length controls, and verifying `settings.json` persistence.
- [Tablet sync](./tablet-sync.md) covers verifying the embedded tablet HTTP service (`/tablet/identify`, `/tablet/catalog`) and claiming a synthetic role.
