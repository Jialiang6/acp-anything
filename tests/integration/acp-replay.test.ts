import { test } from "node:test";
import assert from "node:assert/strict";
import * as acp from "@agentclientprotocol/sdk";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AcpClient } from "../../src/acp/client.ts";
import { createUpdateTransform } from "../../src/acp/transforms/index.ts";

interface Update {
  thought?: string;
  message?: string;
}

function createReplayAgent(updates: Update[]): acp.AgentApp {
  return acp
    .agent({ name: "replay-agent" })
    .onRequest(acp.methods.agent.initialize, () => ({
      protocolVersion: acp.PROTOCOL_VERSION,
      agentCapabilities: { loadSession: false },
      agentInfo: { name: "replay-agent", version: "0.1.0" },
    }))
    .onRequest(acp.methods.agent.session.new, () => ({ sessionId: "s-replay" }))
    .onRequest(acp.methods.agent.session.prompt, async ({ params, client }) => {
      for (const entry of updates) {
        if (entry.thought !== undefined) {
          await client.notify(acp.methods.client.session.update, {
            sessionId: params.sessionId,
            update: {
              sessionUpdate: "agent_thought_chunk",
              content: { type: "text", text: entry.thought },
            },
          });
        }
        if (entry.message !== undefined) {
          await client.notify(acp.methods.client.session.update, {
            sessionId: params.sessionId,
            update: {
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: entry.message },
            },
          });
        }
      }
      return { stopReason: "end_turn" };
    });
}

/** Emits one Saluzi-style assistant message: deltas, then replayed full blocks. */
function saluziMessage(thoughtChunks: string[], messageChunks: string[]): Update[] {
  const updates: Update[] = [];
  for (const thought of thoughtChunks) updates.push({ thought });
  for (const message of messageChunks) updates.push({ message });
  if (thoughtChunks.length > 0) updates.push({ thought: thoughtChunks.join("") });
  if (messageChunks.length > 0) updates.push({ message: messageChunks.join("") });
  return updates;
}

async function runUpdates(updates: Update[], dedupeReplayedChunk: boolean): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "acp-replay-"));
  const client = await AcpClient.fromAgentApp(createReplayAgent(updates), {
    workspaceRoot: root,
    onPermissionRequest: async () => ({ outcome: { outcome: "cancelled" } }),
    logAgentStderr: false,
    ...(dedupeReplayedChunk
      ? { updateTransform: createUpdateTransform("saluzi-replay") }
      : {}),
  });
  try {
    await client.initialize();
    const sessionId = await client.createSession(root);
    const result = await client.prompt(sessionId, "hello");
    return result.text;
  } finally {
    await client.close();
    await rm(root, { recursive: true, force: true });
  }
}

test("replayed final chunk is kept by default", async () => {
  const updates = saluziMessage(["thinking"], ["hel", "lo"]);
  assert.equal(await runUpdates(updates, false), "hellohello");
});

test("dedupeReplayedChunk drops Saluzi-style replays without corrupting deltas", async () => {
  assert.equal(
    await runUpdates(saluziMessage(["thinking"], ["PONG", "2"]), true),
    "PONG2",
  );
  assert.equal(
    await runUpdates(saluziMessage(["t"], ["PONG3"]), true),
    "PONG3",
  );
  assert.equal(
    await runUpdates(saluziMessage(["t"], ["哈", "哈", "哈", "哈"]), true),
    "哈哈哈哈",
  );
  assert.equal(
    await runUpdates(saluziMessage(["t"], ["`", "`", "`", "t", "s"]), true),
    "```ts",
  );
  assert.equal(
    await runUpdates(saluziMessage(["t"], ["-", "-", "-"]), true),
    "---",
  );
  assert.equal(
    await runUpdates(saluziMessage(["t"], ["a", "a", "a", "a"]), true),
    "aaaa",
  );
});

test("dedupeReplayedChunk handles multiple assistant messages in one turn", async () => {
  const updates = [
    ...saluziMessage(["thinking one"], ["Let me check"]),
    ...saluziMessage(["thinking two"], ["PONG"]),
  ];
  assert.equal(await runUpdates(updates, true), "Let me checkPONG");
});

test("repeated delta tokens without a thought replay are preserved", async () => {
  const updates: Update[] = [{ message: "ha" }, { message: "ha" }, { message: "ha" }];
  assert.equal(await runUpdates(updates, true), "hahaha");
});

test("an unmatched replay gate flushes buffered content instead of dropping it", async () => {
  const updates: Update[] = [
    { thought: "t" },
    { thought: "t" },
    { message: "ha" },
    { message: "ha" },
    { message: "ha" },
  ];
  assert.equal(await runUpdates(updates, true), "hahaha");
});
