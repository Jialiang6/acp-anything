[中文](README-zh.md)

<img src="assets/acp-anything-mark.svg" width="88" alt="acp-anything mark: a chat bubble linked by a two-way bridge to an agent node">

# acp-anything

Bridge any message-based app to an ACP agent (Saluzi, DeepSeekHarness) so you can give it tasks from that app's chat window.

**Run the mock loop now** (Node.js >= 24, from the repository root):

```bash
npm install
npm start -- --config config/example.json
```

Type a line such as `hello` and expect `[reply -> demo-dm] echo(turn 1): hello`; stop with `Ctrl+C`. Next: run the full adapter + bridge + agent path with the local simulated chat app in [Quick start](#quick-start).

**Sections:** [Quick start](#quick-start) · [See it work](#see-it-work) · [Security](#security-permissions-and-data) · [How it works](#how-it-works) · [What you get](#what-you-get) · [Configuration](#configuration-reference) · [Connect another app](#connect-another-chat-app) · [Legacy QQ](#legacy-qq-on-windows-97) · [Docs](#documentation) · [Limitations](#known-limitations) · [FAQ](#faq)

## Quick start

1. Install Node.js >= 24. No chat account or network access is needed for the mock loop.
2. Install dependencies and start the mock adapter:

   ```bash
   npm install
   npm start -- --config config/example.json
   ```

3. Type a message at the prompt. Expect:

   ```text
   [acp-anything] adapter started (driver=mock)
   [acp-anything] mock mode: type a message to inject into demo-dm
   [reply -> demo-dm] echo(turn 1): hello
   ```

   `config/example.json` spawns the mock ACP agent (`mock-agent/acp-mock-agent.ts`) and drives an in-process mock target.

   Next: validate the complete pipeline with the simulated chat app.

<details>
<summary>Full pipeline with the local simulated chat app (sim-local)</summary>

```bash
npm run sim                                    # terminal 1: local simulated chat app (default :9225)
npm run bridge -- --backend sim-local --port 9224 --token sim-token \
  --app-url http://127.0.0.1:9225              # terminal 2: generic bridge server
npm start -- --config config/sim-example.json  # terminal 3: adapter + mock agent

npm run conformance -- --driver sim
npm run doctor -- --config config/sim-example.json --live
```

</details>

## See it work

Mock loop output from an actual run (message injected into `demo-dm`):

```text
$ echo 'hello from readme test' | node src/cli.ts --config config/example.json
[acp-anything] adapter started (driver=mock)
[acp-anything] mock mode: type a message to inject into demo-dm
[reply -> demo-dm] echo(turn 1): hello from readme test
```

`sim-local` conformance output from an actual run:

```text
$ npm run conformance -- --driver sim
[conformance] target=sim-local
[ok] listConversations: 2 conversation(s): sim-dm, sim-group
[ok] readMessages: 0 message(s)
[ok] incoming event and cursor read: event id=sim-msg-1
[ok] sendMessage does not echo as incoming: id=sim-msg-2
[ok] approval Conformance approve: selected=allow
[ok] approval Conformance cancel: selected=null
[ok] approval Conformance invalid reply: selected=null
[conformance] PASS (7 checks)
```

## Security, permissions, and data

- Permission requests are never silently approved: `session/request_permission` is sent as a message to the matching conversation and consumes the next reply number. Timeouts deny by default, and group approvals are off by default (`permission.allowGroupApprovals` defaults to `false`). Only list trusted DMs in `dmConversations` and `trigger.conversations`.
- Agent file and terminal access is confined to `workspace.root`: `fs/*` rejects out-of-root paths and symlinks that resolve outside, while `terminal/*` is bounded by lifecycle and output truncation.
- The bridge listens on `127.0.0.1` by default, requires a shared token, and validates the protocol version. If the adapter runs under WSL, explicitly pass `--host 0.0.0.0`, configure the firewall, and point `target.options.bridge.url` at the Windows host address with the same token.
- `runtimeAi` is off by default. When enabled, it only classifies ambiguous group triggers and never participates in permission decisions.
- Session mapping is persisted in `stateFile` and restored with `session/load` after restart.
- The adapter spawns the agent configured in `agent.command` / `agent.args`; that agent can read and write files under `workspace.root` and run terminal commands there. Review the agent's own permissions before connecting a real chat account.

## How it works

```text
Chat app (legacy QQ / local simulator / your adapter)
   ↕ screenshot OCR / API / CDP / UIA (implemented by adapters/<id>)
Bridge backend (bridge/main.ts --backend <id>, WebSocket JSON-RPC + token)
   ↕ WebSocket (target.options.bridge)
src/ generic adapter core (WSL/Linux or Windows, Node >= 24)
   ├─ TargetDriver: mock-driver / ws-driver (registered from manifests)
   ├─ SessionManager: session map, serial queue, echo guard, trigger policy, chunked output
   ├─ ACP Client: stdio JSON-RPC, spawns the agent process
   └─ Capabilities: fs sandbox / terminal lifecycle / permission → chat approval
```

- The adapter plays the ACP Client: messages from target conversations are sent as `session/prompt`, and agent output is written back to the target.
- Every target is an instance under `adapters/<id>/` (manifest + backend + profile/fixtures). Core code in `src/core` and `src/acp` contains no target names or UI semantics.
- Backends implement one contract: conversation listing, id-cursor reads, sending, event push without replaying history, and approval round-trips.
- Choose the access layer by stability: official API/protocol → web/Electron CDP → UIA/AT-SPI → screenshot OCR.

## What you get

Built-in targets (actual `npm run targets` output):

| id | aliases | access layer | platform | description |
| --- | --- | --- | --- | --- |
| `mock` | - | sim | - | In-process mock target |
| `qq-legacy` | `qq` | pixel-ocr | win32 | QQ for Windows 9.7 legacy |
| `sim-local` | `sim` | api | any | Local simulated chat app |

Common commands:

| Command | What it does |
| --- | --- |
| `npm start -- --config config/example.json` | Start the adapter (mock mode injects a line from stdin) |
| `npm test` | Unit + integration + conformance tests |
| `npm run typecheck` / `npm run build` | TypeScript checks and build |
| `npm run targets` | List registered targets |
| `npm run doctor -- --config config/sim-example.json` | Validate config, manifest, profile, and bridge handshake |
| `npm run conformance -- --driver sim` | Run the shared conformance suite (`mock` / `sim` / `qq`) |
| `npm run bridge -- --backend sim-local --port 9224 --token sim-token --app-url http://127.0.0.1:9225` | Start the WebSocket JSON-RPC bridge |
| `npm run new:target -- --id demo --layer api --dry-run` | Scaffold a new adapter |
| `npm run skill:install -- --dir /tmp/skills-check` | Install the onboarding skill into a skills directory |

Single test: `npm run test:one -- tests/unit/chunker.test.ts`

## Configuration reference

Examples: `config/example.json` (mock), `config/sim-example.json` (sim-local), `config/qq-legacy-example.json` (QQ).

| Field | Meaning |
| --- | --- |
| `agent.command` / `agent.args` / `agent.cwd` / `agent.env` | ACP agent process to spawn; any agent speaking ACP over stdio works. Saluzi's entry point is `saluzi --acp` |
| `agent.dedupeReplayedChunk` / `agent.updateTransform` | Default `false`. Some agents (measured on Saluzi 0.8.25) replay the full thinking and reply blocks after streaming deltas; `dedupeReplayedChunk: true` is equivalent to `updateTransform: "saluzi-replay"` (a pluggable update transform, not hardcoded in the core) |
| `workspace.root` | Agent `cwd` and sandbox root for `fs/*` and `terminal/*` |
| `stateFile` | Persistent map of target conversation → ACP session, restored via `session/load` after restart |
| `trigger.conversations` | Allow-list of conversation ids that may drive the agent |
| `trigger.groupMode` / `mentionPrefixes` | Groups default to `disabled`; with `mention`, messages must start with a configured prefix |
| `permission.timeoutMs` / `allowGroupApprovals` / `presenter` | Timeout denies by default; group approvals are off by default; `presenter` accepts `zh-CN` (default) or `en` |
| `output.chunkChars` / `queueLimit` | Split long replies by length; cap the per-conversation queue |
| `target.driver` / `target.options` | Any registered target (`npm run targets`); `options` are validated by the target driver. Mock uses `options.conversations`; `bridge-ws` adapters use `options.bridge.{url,token}`. Legacy `{driver:"qq", bridge:{...}}` and `mock.conversations` remain compatible (`qq` is an alias for `qq-legacy`) |
| `runtimeAi` | Off by default; when enabled, only classifies ambiguous group triggers |

For the QQ driver, `trigger.conversations` uses chat window titles as conversation ids. DMs must be listed in the profile's `dmConversations`; anything else is treated as a group (mention required, approvals disallowed).

## Connect another chat app

Each target consists of `adapters/<id>/` with `manifest.json`, `backend.ts`, `main.ts`, `conformance.ts`, and an optional profile. Core code does not need changes. The onboarding flow is identical with or without the AI skill:

```bash
npm run targets
npm run new:target -- --id <id> --layer api|web|electron-cdp|uia|pixel-ocr --name "<display name>"
npm run doctor -- --adapter <id> [--profile profiles/<id>/profile.json]
npm run conformance -- --driver <id>
npm run bridge -- --backend <id> --profile <profile.json> --port 9223 --token <secret>
npm run start -- --config config/<id>.json
```

- Migration notes and the access-layer decision tree: `skills/acp-anything/SKILL.md`, `skills/acp-anything/references/access-layers.md`, `skills/acp-anything/references/pitfalls.md`.
- Conformance suite: `tests/conformance/suite.ts` verifies backends through a fixture harness in Linux CI or drives real targets through the bridge.
- `pixel-ocr` targets reuse `kits/win-pixel/`.

## Legacy QQ on Windows 9.7

On the tested QQ 9.7.20 build, the UIA tree is empty and the client is not Electron (no CDP), so the bridge uses the pixel and input layer:

1. Calibrate the profile. Open the target chat window, follow `re-tools/README.md` to capture the window and OCR coordinates, then fill `regions`, `dmConversations`, and `multiSessionSidebarWidth` in `profiles/qq-9.7.20/profile.json`. Runtime scripts and the runner live in `kits/win-pixel/`; capture, OCR, and input scripts are DPI-aware, profile coordinates are physical pixels, and at 150% scaling window rectangles and coordinates are actual screen pixels.
2. Start the bridge from Windows Node:

   ```powershell
   node <repo>\bridge\main.ts --backend qq-legacy --profile <repo>\profiles\qq-9.7.20\profile.json --token <secret> --port 9223
   ```

   The old command `node bridge\win\main.ts --profile ...` still works as a thin wrapper that points to the generic launcher. It listens on `127.0.0.1` by default; see "Security, permissions, and data" for WSL access.

3. On the adapter side, copy `config/qq-legacy-example.json` to `config/qq-legacy.json`, fill in `agent`, `trigger.conversations`, and `target.options.bridge`, then run:

   ```bash
   node src/cli.ts --config config/qq-legacy.json
   ```

   Set `agent.command` to your ACP agent (for example `saluzi` with `args: ["--acp"]`).

## Documentation

| I want to... | Read... |
| --- | --- |
| Connect a new chat app | [skills/acp-anything/SKILL.md](skills/acp-anything/SKILL.md) |
| Choose an access layer (API / CDP / UIA / OCR) | [skills/acp-anything/references/access-layers.md](skills/acp-anything/references/access-layers.md) |
| Avoid pitfalls in polling, OCR, and approval flows | [skills/acp-anything/references/pitfalls.md](skills/acp-anything/references/pitfalls.md) |
| Calibrate QQ legacy windows and OCR coordinates | [re-tools/README.md](re-tools/README.md) |
| Reuse Windows pixel/OCR/input scripts | [kits/win-pixel/README.md](kits/win-pixel/README.md) |
| See a minimal API adapter backend | [adapters/sim-local/backend.ts](adapters/sim-local/backend.ts) |
| See commands supported by the mock agent | [mock-agent/acp-mock-agent.ts](mock-agent/acp-mock-agent.ts) |
| Read the conformance suite | [tests/conformance/suite.ts](tests/conformance/suite.ts) |
| Review example configs | [config/example.json](config/example.json) · [config/sim-example.json](config/sim-example.json) · [config/qq-legacy-example.json](config/qq-legacy-example.json) |

## Known limitations

- OCR requires a visible, unobstructed window; font and theme changes may affect recognition. `readMessages` message ids are generated from text hashes, so identical text maps to the same id; the bridge aligns new messages by sequence diff, and consecutive identical approval replies still trigger.
- Text messages only; images, files, emoji, and recalls are not handled.
- Group detection relies on the `dmConversations` allow-list; unlisted conversations are treated as groups conservatively.
- Merged multi-session windows (titles like `X等N个会话`) expose only the active conversation; switching tabs in the sidebar changes the conversation id and rebuilds the message baseline. Sender classification uses bubble left/right alignment, so extreme full-width bubbles can be misclassified.
- No reconnect logic or concurrent multi-window polling optimization.
- Runtime AI only classifies triggers, never approves permissions, and is off by default.

## FAQ

**Which chat apps are supported?**<br> Built in: `mock`, `sim-local`, and `qq-legacy` (QQ for Windows 9.7.20). Other apps are connected through `adapters/<id>/` without changing core code.

**Do I need Windows?**<br> The core and simulated pipeline run on WSL/Linux/Windows with Node >= 24. Only the `qq-legacy` pixel/OCR bridge needs Windows Node and PowerShell.

**Can I use a real ACP agent?**<br> Yes. Any agent supporting ACP over stdio works, for example `saluzi --acp`. Verified with `initialize`, `session/new`, and `session/prompt` on Saluzi 0.8.25.

**Do group chats trigger the agent?**<br> `groupMode` defaults to `"disabled"`. With `"mention"`, only messages starting with a `mentionPrefixes` prefix trigger, and group approvals are disallowed by default.

**Do approval replies enter the normal conversation?**<br> No. Approval prompts and numeric replies are consumed by the bridge layer and never become ordinary trigger messages through `onEvent`; conformance covers allow, cancel, and invalid replies.

## Contributing and license

Test entry points: `npm test`, `npm run typecheck`, and `npm run conformance -- --driver mock|sim|qq`. When adding a target, keep target-specific names and UI assumptions out of `src/core` and `src/acp`, and include the manifest, profile, and conformance harness.

<!-- TODO(author): add a CONTRIBUTING.md or issue-tracker link once the repository is published -->

This project is licensed under the [MIT License](LICENSE).
