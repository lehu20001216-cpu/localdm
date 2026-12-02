# Tablet sync

Tablet sync exposes the embedded HTTP/SSE server (preferred port `5188`) from `LocalDm.exe` so player tablets can discover the host, fetch the active synthetic catalog, and claim a role.

## Sub-features

- `tablet-identify` responds on `/tablet/identify` with `{"app":"localdm",...}`.
- `tablet-catalog` lists the active session's synthetic roles once the host starts a session.
- `tablet-claim` lets a client claim the first synthetic role and receive a session cookie.

## How to get to it (user POV)

- Start a session on the PC host; tablets on the LAN scan the QR code or connect to `http://<host-ip>:5188`.

## Driving it with verify-localdm

Preconditions:

- `verify-localdm.ps1 doctor` passes and a synthetic session is active (run `drive -Feature library` first if starting fresh).

- **Identify host.** Request `GET http://127.0.0.1:<tabletPort>/tablet/identify` and save `identify.json`.
- **Fetch catalog.** Request `GET http://127.0.0.1:<tabletPort>/tablet/catalog` and save `catalog.json`. Confirm synthetic roles are listed.
- **Claim role.** `POST http://127.0.0.1:<tabletPort>/tablet/claim?roleId=<firstRole>` and save HTTP status + response body to `claim.txt`.
- **Proof.** Run `verify-localdm.ps1 drive -Feature tablet` to produce `identify.json`, `catalog.json`, `claim.txt`, and `01-tablet-sync.png`.

## Gotchas

- If another `LocalDm.exe` is already holding port `5188`, parallel launches fall back to another port; `verify-localdm.ps1` discovers the actual listening port owned by its `pid`.
- Claiming a role mutates the session's claimed-role state until the session ends or the role is released from the PC host (`释放角色`).
