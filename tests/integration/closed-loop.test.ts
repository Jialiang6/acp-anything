import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMockAgent } from "../../mock-agent/acp-mock-agent.ts";
import { sleep, waitFor } from "../../src/drivers/mock-driver.ts";
import { createHarness, sentText } from "../helpers/harness.ts";

test("message round trip and multi-turn session reuse", async () => {
  const h = await createHarness({ outputChunkChars: 12 });
  try {
    h.driver.inject({ convId: "dm-1", text: "hello" });
    await waitFor(
      () => (sentText(h.driver).includes("echo(turn 1): hello") ? true : undefined),
      "first reply",
    );
    const sessionId = h.manager.sessionIdFor("dm-1");
    assert.ok(sessionId);
    assert.ok(h.driver.sent.length > 1, "reply should be split into chunks");

    h.driver.inject({ convId: "dm-1", text: "second" });
    await waitFor(
      () => (sentText(h.driver).includes("echo(turn 2): second") ? true : undefined),
      "second reply",
    );
    assert.equal(sentText(h.driver), "echo(turn 1): helloecho(turn 2): second");
    assert.equal(h.manager.sessionIdFor("dm-1"), sessionId);
  } finally {
    await h.cleanup();
  }
});

test("keeps message order within a conversation", async () => {
  const h = await createHarness();
  try {
    h.driver.inject({ convId: "dm-1", text: "one" });
    h.driver.inject({ convId: "dm-1", text: "two" });
    await waitFor(
      () => (sentText(h.driver).includes("echo(turn 2): two") ? true : undefined),
      "both replies",
    );
    assert.equal(sentText(h.driver), "echo(turn 1): oneecho(turn 2): two");
  } finally {
    await h.cleanup();
  }
});

test("session survives adapter restart via session/load", async () => {
  const root = await mkdtemp(join(tmpdir(), "acp-restart-"));
  const agentApp = createMockAgent();
  try {
    const first = await createHarness({ root, agentApp });
    first.driver.inject({ convId: "dm-1", text: "one" });
    await waitFor(
      () => (sentText(first.driver).includes("echo(turn 1): one") ? true : undefined),
      "first reply before restart",
    );
    const sessionId = first.manager.sessionIdFor("dm-1");
    assert.ok(sessionId);
    await first.close();

    const second = await createHarness({ root, stateFile: first.stateFile, agentApp });
    assert.equal(second.manager.sessionIdFor("dm-1"), sessionId);
    second.driver.inject({ convId: "dm-1", text: "two" });
    await waitFor(
      () => (sentText(second.driver).includes("echo(turn 2): two") ? true : undefined),
      "reply after restart",
    );
    assert.equal(second.manager.sessionIdFor("dm-1"), sessionId);
    assert.equal(sentText(second.driver), "echo(turn 2): two");
    await second.close();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("ignores messages from unwatched conversations and non-other senders", async () => {
  const h = await createHarness();
  try {
    h.driver.inject({ convId: "dm-1", text: "from me", sender: "user" });
    h.driver.inject({ convId: "group-1", text: "group chatter" });
    await sleep(50);
    assert.equal(h.driver.sent.length, 0);
  } finally {
    await h.cleanup();
  }
});

test("echoed agent messages do not trigger another turn", async () => {
  const h = await createHarness({ driverOptions: { echoSentAs: "other" } });
  try {
    h.driver.inject({ convId: "dm-1", text: "hello" });
    await waitFor(
      () => (sentText(h.driver).includes("echo(turn 1): hello") ? true : undefined),
      "first reply",
    );
    await sleep(150);
    assert.equal(sentText(h.driver), "echo(turn 1): hello");
  } finally {
    await h.cleanup();
  }
});
