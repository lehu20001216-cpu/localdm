# Library and launch

Library and launch lets a host browse prepared story packages on the bookshelf and start a game session into the host workspace.

## Sub-features

- `library-shelf` renders the seeded synthetic story card on the `剧本架` region.
- `library-start` transitions from the library view to the active host workspace when clicking `开局`.

## How to get to it (user POV)

- Launch `LocalDm.exe`; the app opens on the `剧本库` tab by default.
- Choose `剧本库` in the top navigation bar from any other tab.
- Click `开局` on the selected story card to start or resume the session.

## Driving it with verify-localdm

Preconditions:

- `verify-localdm.ps1 doctor` passes against the isolated synthetic data root.
- `scripts/visual/mkdemo.cs` has seeded a ready synthetic package in `artifacts/verify-localdm/data/packages`.

- **Open library.** Activate the `剧本库` navigation button via UIA `InvokePattern` and wait for `开局`. Capture `artifacts/verify-localdm/evidence/library/01-library.png` and `01-library.uia.txt`.
- **Start session.** Invoke `开局` via UIA `InvokePattern`. Wait for the `记录` pill button to appear (timeout 20s), proving transition to the host workspace.
- **Proof.** Capture `artifacts/verify-localdm/evidence/library/02-host-started.png` and `02-host-started.uia.txt` via `verify-localdm.ps1 drive -Feature library`. Both `剧本架` -> `开局` (before) and `记录` (after) are present in the UIA snapshots.

## Gotchas

- Clicking `开局` initializes the host session and starts/updates the tablet catalog; allow up to 20s for WebView2 UIA elements to settle.
- If `LocalDm` was launched with an empty `packages` folder (without `mkdemo.cs`), the empty state shows `导入剧本` instead of `开局`.
