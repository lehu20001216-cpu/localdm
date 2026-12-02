# Settings

Settings lets the host configure AI model providers, voice synthesis, context window length, dictation mode, and UI theme/width, persisting changes to `settings.json`.

## Sub-features

- `settings-open` navigates to the Settings page and renders model, voice, context-length, and theme controls.
- `settings-persist` stores configuration in `LOCALDM_DATA_ROOT/settings.json`.

## How to get to it (user POV)

- Click `设置` in the top navigation bar.

## Driving it with verify-localdm

Preconditions:

- `verify-localdm.ps1 doctor` passes.
- `artifacts/verify-localdm/data/settings.json` exists in the isolated data root.

- **Open settings.** Invoke `设置` via UIA `InvokePattern`. Wait for `上下文长度` to appear in the UIA tree (timeout 10s).
- **Inspect persisted state.** Run `verify-localdm.ps1 drive -Feature settings`.
- **Proof.** Verify `artifacts/verify-localdm/evidence/settings/01-settings.png`, `01-settings.uia.txt`, and the copied `settings.json` exist and match the isolated `AutoRead: false` / `LightTheme: false` baseline.

## Gotchas

- `检测语音` triggers Edge-TTS Python probing in the background; avoid asserting immediate completion without waiting.
- Never copy or inspect `%LOCALAPPDATA%\LocalDm\settings.json`; always read from `$rt.dataRoot`.
