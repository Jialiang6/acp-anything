# Access layers (capability ladder)

Pick the lowest-cost, most stable interaction surface that the target application
actually exposes. Do not start with screenshots if an API or DOM/debug port exists.

| Layer (`accessLayer`) | When to use | Typical implementation | Stability |
| --- | --- | --- | --- |
| `api` | Official bot API, HTTP/WS protocol, local socket, CLI, plugin SDK | `backend.ts` calls API; poll/event stream maps to `readMessages`/`onEvent` | Highest |
| `web` | Web client with stable DOM/test hooks; can inject or control a browser | DOM selectors / JS bridge; backend may run in browser context via bridge | Medium-high |
| `electron-cdp` | Electron/CEF client with remote debugging port | CDP `Runtime.evaluate` / DOM queries / Input events | Medium |
| `uia` | Native desktop app exposing UIA/AT-SPI/AX tree | Accessibility tree queries and invoke/type actions | Medium-low |
| `pixel-ocr` | Closed binary with no API/automation tree (e.g. legacy QQ) | Window capture + OCR + input simulation (`kits/win-pixel`) | Lowest; needs calibration |

## What every adapter still provides

Regardless of layer, implement `BridgeBackend` in `adapters/<id>/backend.ts`:

- `start(onEvent)` / `stop()` — lifecycle and event push; baseline history without replay.
- `listConversations()` / `readMessages(convId, since?)` / `sendMessage()` — the chat
  contract; message ids are the cursor.
- `requestApproval(convId, prompt)` — render the structured prompt in the target and
  consume the user's reply; never emit the reply as a normal message.
- Declare honest capabilities in `manifest.json` (`approvals`, `media`,
  `stableConversationIds`).

## Layer-specific notes

### API / protocol
- Prefer server-assigned message/conversation ids; `stableConversationIds: true`.
- Respect rate limits and long-poll/backoff; keep `readMessages(since)` idempotent.
- Use a loopback/HTTP test double like `sim/app.ts` for conformance if the real API
  needs credentials.

### Web / Electron CDP
- Confirm CDP is enabled (`--remote-debugging-port`, `--remote-allow-origins`); if not,
  check for a WebSocket/HTTP API before falling back to accessibility.
- Version selectors in an adapter-owned profile; prefer data-testid/aria over CSS classes.
- Sending input: use DOM events where possible; verify send returns a stable id.

### UIA / accessibility
- Dump the tree during recon; check element roles/automation ids per app version.
- UIA tree may be empty for custom-rendered apps (legacy QQ is an example); then move
  down to pixel-ocr rather than forcing UIA.

### Pixel / OCR
- Use `kits/win-pixel/scripts/*` (DPI-aware); profile stores physical-pixel regions.
- Keep window selection, ignore patterns, sender classification, and line joining in the
  adapter/profile — they are app-specific.
- Always run a read-only smoke first; only send in a self-chat or authorized test chat.
- See `re-tools/README.md` for the current QQ legacy calibration example and
  `references/pitfalls.md` for failure modes.

## Local simulated target

`sim/app.ts` provides a loopback fake chat app (conversations, messages, incoming
injection) and `adapters/sim-local/` shows a complete API-style backend. Use it to prove
the scaffold → doctor → conformance → e2e pipeline without external accounts.
