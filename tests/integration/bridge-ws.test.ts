import { test } from "node:test";
import assert from "node:assert/strict";
import { BridgeServer } from "../../bridge/protocol/server.ts";
import type { BridgeBackend } from "../../bridge/protocol/backend.ts";
import { MockDriver, waitFor } from "../../src/drivers/mock-driver.ts";
import { WsDriver } from "../../src/drivers/ws-driver.ts";
import { CONVERSATIONS } from "../helpers/harness.ts";

function backendFromMock(mock: MockDriver): BridgeBackend {
  let unsubscribe: (() => void) | null = null;
  return {
    async start(onEvent) {
      unsubscribe = mock.onMessage(onEvent);
    },
    async stop() {
      unsubscribe?.();
    },
    listConversations: () => mock.listConversations(),
    readMessages: (convId, since) => mock.readMessages(convId, since),
    sendMessage: (convId, text) => mock.sendMessage(convId, text),
    requestApproval: (convId, prompt) => mock.requestApproval(convId, prompt),
  };
}

test("ws driver round-trips commands, events, and approvals through the bridge server", async () => {
  const mock = new MockDriver(CONVERSATIONS);
  const server = new BridgeServer({
    backend: backendFromMock(mock),
    host: "127.0.0.1",
    port: 0,
    token: "secret",
    logger: () => {},
  });
  const { url } = await server.start();
  const driver = new WsDriver({ url, token: "secret" });
  await driver.connect();

  try {
    const conversations = await driver.listConversations();
    assert.deepEqual(conversations.map((conversation) => conversation.id), ["dm-1", "group-1"]);

    const sent = await driver.sendMessage("dm-1", "from adapter");
    assert.equal(sent.id, "sent-1");
    assert.equal(mock.sent[0]?.text, "from adapter");

    const received: string[] = [];
    driver.onMessage((message) => received.push(message.text));
    mock.inject({ convId: "dm-1", text: "incoming message" });
    await waitFor(() => (received.length > 0 ? true : undefined), "bridged event");
    assert.deepEqual(received, ["incoming message"]);

    const approval = driver.requestApproval("dm-1", {
      title: "权限请求：test",
      options: [{ id: "allow", label: "1. Allow" }],
    });
    await waitFor(
      () => (mock.pendingPrompts("dm-1").length > 0 ? true : undefined),
      "approval prompt at backend",
    );
    assert.equal(mock.replyApproval("dm-1", "allow"), true);
    assert.equal(await approval, "allow");

    await assert.rejects(driver.sendMessage("missing", "x"), /unknown conversation/);
  } finally {
    await driver.dispose();
    await server.stop();
  }
});

test("bridge describes protocol metadata and rejects a mismatched protocol version", async () => {
  const mock = new MockDriver(CONVERSATIONS);
  const backend: BridgeBackend = {
    ...backendFromMock(mock),
    backendId: "test-backend",
    manifestVersion: 2,
    capabilities: { approvals: "text", media: false, stableConversationIds: true },
  };
  const server = new BridgeServer({
    backend,
    host: "127.0.0.1",
    port: 0,
    token: "secret",
    logger: () => {},
  });
  const { url } = await server.start();
  try {
    const wrong = new WsDriver({ url, token: "secret", expectedProtocolVersion: 999 });
    await assert.rejects(wrong.connect(), /protocol version mismatch/);
    await wrong.dispose();

    const driver = new WsDriver({ url, token: "secret" });
    await driver.connect();
    try {
      const info = await driver.describe();
      assert.equal(info.protocolVersion, 1);
      assert.equal(info.backend.id, "test-backend");
      assert.equal(info.backend.manifestVersion, 2);
      assert.deepEqual(info.capabilities, {
        approvals: "text",
        media: false,
        stableConversationIds: true,
      });
    } finally {
      await driver.dispose();
    }
  } finally {
    await server.stop();
  }
});

test("bridge rejects connections with an invalid token", async () => {
  const mock = new MockDriver(CONVERSATIONS);
  const server = new BridgeServer({
    backend: backendFromMock(mock),
    host: "127.0.0.1",
    port: 0,
    token: "secret",
    logger: () => {},
  });
  const { url } = await server.start();
  const driver = new WsDriver({ url, token: "wrong" });
  try {
    await driver.connect().catch(() => {});
    await assert.rejects(driver.listConversations(), /closed|not connected/);
  } finally {
    await driver.dispose();
    await server.stop();
  }
});
