# Host workspace

Host workspace lets the DM monitor the active session timeline, toggle the `本局记录` log panel, view stage controls, and send host prompts.

## Sub-features

- `host-enter` displays the active session title, phase timeline, and `主持输入` composer.
- `host-log-toggle` opens and closes the `本局记录` side drawer using the `记录` pill button.

## How to get to it (user POV)

- Click `开局` from `剧本库`, or click `主持` in the top navigation bar while a session is active.
- Click `记录` in the top-right action bar to toggle the `本局记录` drawer.

## Driving it with verify-localdm

Preconditions:

- `verify-localdm.ps1 doctor` passes.
- An active synthetic session is open (or `drive -Feature host` enters it via `开局`).

- **Capture baseline workspace.** Navigate to `主持`, verify `记录` is present in UIA, and capture `artifacts/verify-localdm/evidence/host/01-host-before.png` and `01-host-before.uia.txt`.
- **Toggle log drawer.** Invoke `记录` via UIA `InvokePattern`. Wait 500ms for layout transition.
- **Proof.** Run `verify-localdm.ps1 drive -Feature host` to capture `02-host-log-toggled.png` and `02-host-log-toggled.uia.txt`, showing the state change from `01-host-before`.

## Gotchas

- If no session has been started yet, `主持` shows `前往剧本库` and does not render `记录`; start a session first.
- Sending a real prompt in `主持输入` invokes local Claude/Codex CLI if configured; keep prompt tests scoped or mock-isolated when testing offline.
