---
name: acp-anything
description: Onboard a new chat/IM application to the acp-anything ACP Client adapter. Use when the user wants to bridge another chat app, add a target adapter, migrate the QQ legacy workflow, or verify an adapter against a chat target. Covers access-layer selection, scaffolding, profile calibration, doctor/conformance checks, local simulated target, safe live smoke, and documenting limits.
metadata:
  version: "1"
---

# acp-anything adapter onboarding

Turn an arbitrary chat application into an ACP target without patching the generic core.
The engine is this repository (protocol, core, tooling, kits, templates); each target is an
**instance** under `adapters/<id>/` plus `profiles/<id>/`, `config/<id>-example.json`, and a
conformance harness.

Every step below is a normal CLI command: running without an AI works the same as running
with this skill. The skill only prescribes the order and the verification gates.

Read `references/access-layers.md` before choosing an integration method and
`references/pitfalls.md` before implementing message polling, OCR, or approvals.

## Engine vs. instance

- Generic engine: `src/core`, `src/acp`, `src/drivers`, `src/targets`, `bridge/protocol`,
  `bridge/main.ts`, `kits/`, `tooling/`, `tests/conformance/`.
- Instance for target `<id>`:
  - `adapters/<id>/manifest.json` — id, access layer, backend entry, driver kind, capabilities, conformance harness
  - `adapters/<id>/backend.ts` — target-specific `BridgeBackend` implementation
  - `adapters/<id>/main.ts` — `createBridgeBackend(options)` factory
  - `adapters/<id>/conformance.ts` — fixture/live harness exposing `createConformanceHandle()`
  - `adapters/<id>/profile.schema.json` + `profiles/<id>/...` if the adapter needs calibration
  - `config/<id>-example.json`
- Never add target names or UI assumptions to `src/core` or `src/acp`.

## Workflow

### 0. Recon (choose the cheapest reliable layer)

Inspect the target application for, in order:
1. Official API / bot protocol / local socket / CLI (most stable; `accessLayer: "api"`).
2. Electron/Web client with CDP or a DOM bridge (`web` / `electron-cdp`).
3. OS accessibility/automation tree, e.g. Windows UIA (`uia`).
4. Only as a last resort: window screenshot + OCR + input simulation (`pixel-ocr`).

For Windows pixel targets, use the calibration helpers documented in `re-tools/README.md`
and `kits/win-pixel/README.md`: enumerate windows, capture (`PrintWindow`), OCR with
`-Json`, and inspect physical-pixel coordinates (DPI-aware scripts). Never guess
coordinates; calibrate regions against a visible test conversation.

### 1. Scaffold the adapter

```bash
npm run new:target -- --id <id> --layer <layer> --name "<Display Name>" --platform <platform>
```

This writes `adapters/<id>/*`, `config/<id>-example.json`, an optional profile example, and
a skipped adapter test. Use `--dry-run` first to inspect the planned files. Existing
directories are never overwritten.

### 2. Implement the backend

Edit `adapters/<id>/backend.ts` and `adapters/<id>/main.ts`:

- `listConversations()` returns `{ id, kind: "dm"|"group", title }`. Prefer stable ids
  when the target provides them; set `capabilities.stableConversationIds` honestly.
- `readMessages(convId, since?)` uses message ids as a cursor (`since` returns messages
  strictly after that id; unknown cursor returns `[]`).
- `sendMessage(convId, text)` returns the sent message id.
- `start(onEvent)` establishes a baseline without replaying history, then pushes incoming
  `sender: "other"` messages. Approval replies must be consumed inside the backend and must
  not be emitted through `onEvent`.
- `requestApproval(convId, prompt)` renders the prompt for the target UI (or chat text),
  waits for a reply, and resolves the selected option id, or `null` on cancel/timeout.
- `stop()` clears timers/listeners and resolves pending approvals with `null`.

For pixel targets, reuse `kits/win-pixel/runner.ts` and `scripts/`; keep window selection,
OCR grouping, sender classification, and ignore rules inside the adapter/profile.

For API targets, keep polling/event logic in the backend and see `adapters/sim-local/`
for a complete minimal example.

### 3. Profile (only if needed)

If the target needs calibration (windows, regions, selectors), define
`adapters/<id>/profile.schema.json` and create `profiles/<id>/profile.json`. Declare the
schema in the manifest and export `validateProfile(raw)` from `adapters/<id>/main.ts` when
the adapter can do stronger validation than JSON parsing. Never force API targets to use
a pixel profile.

### 4. Implement the conformance harness

`adapters/<id>/conformance.ts` must export `createConformanceHandle(flags)` returning:

- `driver` — the adapter's `TargetDriver` (for bridge adapters, wrap the backend with
  `createBridgeDrivenDriver` from `tests/conformance/bridge-handle.ts`);
- `injectIncoming(convId, text)` — simulate an incoming message (fixture or test control);
- `answerApproval(convId, prompt, optionId)` — simulate the other side selecting/cancelling
  (unknown id should produce an invalid reply);
- `cleanup()` — close bridge/server/tmp resources.

Use fixture replay for deterministic CI runs; see `adapters/qq-legacy/conformance.ts` and
`adapters/sim-local/conformance.ts`.

### 5. Validate before touching a real account

```bash
npm run doctor -- --adapter <id> [--profile profiles/<id>/profile.json]
npm run conformance -- --driver <id>
node --test tests/integration/<id>-adapter.test.ts
```

If the adapter bridges a running process, also check live health/protocol:

```bash
npm run bridge -- --backend <id> --profile <profile> --port 9223 --token <secret>
npm run doctor -- --config config/<id>.json --live
```

`doctor` must print `[ok]` for config, manifest, profile, and bridge handshake.
`conformance` must pass all checks (conversation listing/stable ids, `readMessages`
cursor, incoming event, no send echo, approval allow/cancel/invalid reply with no event
leak). Do not skip failures by weakening the conformance suite.

### 6. Configure and run the adapter

Copy `config/<id>-example.json` to `config/<id>.json`, set:
- `agent` (ACP agent process, e.g. `saluzi --acp`),
- `workspace.root` (sandbox for fs/terminal),
- `trigger.conversations` (start with one safe DM/test conversation),
- `target.options.bridge` (URL/token matching `npm run bridge -- --backend <id>`),
- `permission.*` (timeout, group approval policy).

```bash
npm run start -- --config config/<id>.json
```

Use the local simulated target to sanity-check the whole wiring without an external
account:

```bash
npm run sim                                   # terminal 1: local fake chat app on :9225
npm run bridge -- --backend sim-local --port 9224 --token sim-token \
  --app-url http://127.0.0.1:9225            # terminal 2
npm run start -- --config config/sim-example.json
```

### 7. Safe live smoke

1. Read-only first: `npm run bridge -- --backend <id> ...` then
   `node --test` / doctor / a small listConversations+readMessages check. Confirm no
   messages are emitted for history.
2. Send/approval only in a self-chat or explicitly authorized test conversation.
3. Exercise: send message, wait for readback via OCR/API, approval prompt visible,
   cancel/timeout returns `null`. If another side is available, verify numeric/option reply
   resolves and never becomes a normal prompt.
4. Record limitations in `adapters/<id>/README.md` and `README.md`.

## Pure-code path

No AI or skill is required: the same commands (`new:target`, `doctor`, `conformance`,
`bridge`, `start`) are the workflow. The skill can be installed for convenience with:

```bash
npm run skill:install -- --dir <skills-dir>
```

## Removing an adapter

Delete `adapters/<id>/`, `profiles/<id>/`, `config/<id>-example.json`, and the generated
test. The generic core and other targets remain unaffected.

## Done checklist

- [ ] `adapters/<id>/manifest.json` validates and `npm run targets` lists it.
- [ ] `npm run doctor -- --adapter <id> [--profile ...]` prints `[ok]` for all static checks.
- [ ] `npm run conformance -- --driver <id>` passes all checks (no skipped/failed items).
- [ ] `npm test`, `npm run typecheck`, `npm run build` pass.
- [ ] `config/<id>-example.json` uses the generic `target.driver` + `options` shape.
- [ ] No target-specific names or UI assumptions leaked into `src/core` or `src/acp`.
- [ ] Live verification used a safe/authorized conversation; approval timeout/cancel was
      checked; read-only history baseline did not replay old messages.
- [ ] Known limitations are documented.
