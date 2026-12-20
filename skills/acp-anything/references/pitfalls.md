# Adapter pitfalls

## Contract and lifecycle

- **Baseline, not replay**: the first poll/subscription must record the current history
  without emitting it. Otherwise restarting the adapter answers old messages.
- **Transient capture misses**: if a screenshot/OCR or API read temporarily returns empty,
  keep the previous baseline. Resetting the baseline re-emits history when it recovers.
- **Message ids are cursors**: `readMessages(convId, since)` returns messages strictly
  after `since`. Unknown cursor returns `[]`. Repeated identical texts (e.g. two `1`
  approval replies) must still be distinguishable by sequence, not by text hash alone.
- **Echo**: own `sendMessage` output must never come back through `onEvent` as an incoming
  message. Keep approval prompt/reply traffic out of normal events too.
- **Approval consumption**: `requestApproval` resolves option id or `null`; the matching
  reply message must be consumed by the driver/backend, not broadcast. Cancel (`0`/negative
  reply) and invalid replies resolve `null`; timeout resolves `null`. Simple chat-text
  approval protocols consume the next other-side message as the reply; if unrelated
  messages can interleave, tag prompts/replies or require an explicit structured prefix and
  document that policy.
- **Cleanup**: `stop()`/`dispose()` clears timers/listeners and resolves pending approvals
  with `null`; temp screenshots/files are deleted.

## Chat semantics

- **Group permission safety**: core only auto-approves DMs unless
  `permission.allowGroupApprovals` is true; groups default to disabled or mention-only.
  Never let runtime AI approve permissions.
- **Trigger policy**: adapter core accepts only `sender: "other"`. Don't emit your own
  messages as other just to trigger the agent.
- **Chunking**: long agent replies are chunked; echoes are tracked per chunk and cancelled
  on send failure.

## Windows pixel / OCR specifics (legacy QQ example)

- **DPI**: all PowerShell scripts call `SetProcessDPIAware()`. Profile rectangles and OCR
  coordinates are physical pixels (e.g. 150% scaling: 916x762 not 611x508).
- **Window state**: OCR needs the chat window visible and unobstructed. `PrintWindow`
  captures hidden/covered windows better than screen copy, but focus/input still matters.
- **Merged multi-session windows**: QQ title becomes `X等N个会话` and a left sidebar shifts
  the chat pane; derive active conversation id from the stripped title and shift x by the
  configured sidebar width (`multiSessionSidebarWidth` in profile).
- **Sender classification**: classify by bubble alignment (right margin vs left margin of
  the whole multi-line bubble), not a fixed x threshold; wide/multiline self bubbles start
  far left. Group OCR lines by vertical gap and left-x proximity.
- **Ignore patterns**: filter date/time/system text, but never filter bare digits `1/2/0`
  or approval replies break. Anchor patterns narrowly.
- **Temporary tooltips/overlays**: capture stability matters; poll should tolerate
  transient extra UI text where possible or ignore it in profile patterns.
- **Multi-line messages**: line spacing inside a bubble is much smaller than spacing
  between messages; calibrate `lineJoinGapPx` from raw OCR coordinates.

## Verification

- Always run `npm run conformance -- --driver <id>`; do not weaken checks to pass.
- Keep a deterministic fixture conformance harness (fake runner/API) for CI; treat live
  tests as a separate manual step.
- For real accounts: read-only first, then send/approval in a self-chat or explicitly
  authorized test conversation. Never message real contacts during verification.
