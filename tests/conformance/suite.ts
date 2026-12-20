import assert from "node:assert/strict";
import type { TargetDriver } from "../../src/core/driver.ts";
import type { ApprovalPrompt, Conversation, Message } from "../../src/core/types.ts";

export interface ConformanceHandle {
  name: string;
  driver: TargetDriver;
  /** Simulate an incoming (other-side) message in the target application. */
  injectIncoming(convId: string, text: string): Promise<void> | void;
  /**
   * Simulate the other side answering an approval prompt. `optionId === null`
   * cancels; an unknown id should produce an invalid reply that resolves null.
   */
  answerApproval(
    convId: string,
    prompt: ApprovalPrompt,
    optionId: string | null,
  ): Promise<void> | void;
  cleanup(): Promise<void> | void;
}

export type ConformanceHandleFactory = (
  flags: Record<string, string>,
) => Promise<ConformanceHandle> | ConformanceHandle;

export interface ConformanceOptions {
  timeoutMs?: number;
  settleMs?: number;
}

export interface ConformanceCheck {
  name: string;
  ok: boolean;
  detail: string;
}

export async function runConformanceSuite(
  handle: ConformanceHandle,
  options: ConformanceOptions = {},
): Promise<ConformanceCheck[]> {
  const timeoutMs = options.timeoutMs ?? 5000;
  const settleMs = options.settleMs ?? 250;
  const { driver } = handle;
  const results: ConformanceCheck[] = [];

  const check = async (name: string, run: () => Promise<string>): Promise<void> => {
    try {
      const detail = await run();
      results.push({ name, ok: true, detail });
    } catch (error) {
      results.push({
        name,
        ok: false,
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  };

  let conversations: Conversation[] = [];
  let convId = "";

  await check("listConversations", async () => {
    const first = await driver.listConversations();
    assert.ok(Array.isArray(first), "listConversations must return an array");
    assert.ok(first.length > 0, "no conversations available for conformance");
    const ids = first.map((conversation) => conversation.id);
    assert.equal(new Set(ids).size, ids.length, "conversation ids must be unique");
    for (const conversation of first) {
      assert.ok(conversation.id.length > 0, "conversation.id must be non-empty");
      assert.ok(conversation.title.length > 0, "conversation.title must be non-empty");
      assert.ok(
        conversation.kind === "dm" || conversation.kind === "group",
        "conversation.kind must be dm or group",
      );
    }
    const second = await driver.listConversations();
    assert.deepEqual(
      second.map((conversation) => conversation.id),
      ids,
      "conversation ids must be stable across calls",
    );
    conversations = first;
    convId = first[0]?.id ?? "";
    return `${first.length} conversation(s): ${ids.join(", ")}`;
  });

  if (!convId) {
    return results;
  }

  await check("readMessages", async () => {
    const messages = await driver.readMessages(convId);
    assert.ok(Array.isArray(messages), "readMessages must return an array");
    for (const message of messages) assertMessageShape(message);
    return `${messages.length} message(s)`;
  });

  await check("incoming event and cursor read", async () => {
    const events: Message[] = [];
    const unsubscribe = driver.onMessage((message) => events.push(message));
    try {
      const unique = `conformance-incoming-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      await handle.injectIncoming(convId, unique);
      const event = await waitForValue(
        () => events.find((message) => message.text.includes(unique)),
        "incoming event",
        timeoutMs,
      );
      assertMessageShape(event);
      assert.equal(event.convId, convId);
      assert.equal(event.sender, "other");

      const history = await driver.readMessages(convId);
      assert.ok(
        history.some((message) => message.id === event.id || message.text.includes(unique)),
        "incoming message missing from readMessages",
      );
      const after = await driver.readMessages(convId, event.id);
      assert.ok(
        !after.some((message) => message.id === event.id),
        "readMessages(since) returned the referenced message",
      );
      return `event id=${event.id}`;
    } finally {
      unsubscribe();
    }
  });

  await check("sendMessage does not echo as incoming", async () => {
    const events: Message[] = [];
    const unsubscribe = driver.onMessage((message) => events.push(message));
    try {
      const text = `conformance-send-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const sent = await driver.sendMessage(convId, text);
      assert.equal(typeof sent.id, "string");
      assert.ok(sent.id.length > 0, "sendMessage must return a non-empty id");
      await sleep(settleMs);
      assert.ok(
        !events.some((message) => message.text.includes(text)),
        "sent message was re-emitted as an incoming event",
      );
      return `id=${sent.id}`;
    } finally {
      unsubscribe();
    }
  });

  await runApprovalCheck(
    check,
    handle,
    driver,
    convId,
    {
      title: "Conformance approve",
      options: [
        { id: "allow", label: "Allow" },
        { id: "deny", label: "Deny" },
      ],
    },
    "allow",
    "allow",
    timeoutMs,
    settleMs,
  );

  await runApprovalCheck(
    check,
    handle,
    driver,
    convId,
    {
      title: "Conformance cancel",
      options: [{ id: "allow", label: "Allow" }],
    },
    null,
    null,
    timeoutMs,
    settleMs,
  );

  await runApprovalCheck(
    check,
    handle,
    driver,
    convId,
    {
      title: "Conformance invalid reply",
      options: [{ id: "allow", label: "Allow" }],
    },
    "not-an-option",
    null,
    timeoutMs,
    settleMs,
  );

  return results;
}

async function runApprovalCheck(
  check: (name: string, run: () => Promise<string>) => Promise<void>,
  handle: ConformanceHandle,
  driver: TargetDriver,
  convId: string,
  prompt: ApprovalPrompt,
  answer: string | null,
  expected: string | null,
  timeoutMs: number,
  settleMs: number,
): Promise<void> {
  await check(`approval ${prompt.title}`, async () => {
    const events: Message[] = [];
    const unsubscribe = driver.onMessage((message) => events.push(message));
    try {
      const pending = driver.requestApproval(convId, prompt);
      await handle.answerApproval(convId, prompt, answer);
      const selected = await withTimeout(pending, timeoutMs, "approval result");
      assert.equal(selected, expected);
      await sleep(settleMs);
      assert.equal(
        events.length,
        0,
        `approval traffic leaked as events: ${events.map((message) => message.text).join(" | ")}`,
      );
      return `selected=${String(selected)}`;
    } finally {
      unsubscribe();
    }
  });
}

function assertMessageShape(message: Message): void {
  assert.equal(typeof message.id, "string");
  assert.ok(message.id.length > 0, "message.id must be non-empty");
  assert.equal(typeof message.convId, "string");
  assert.ok(message.convId.length > 0, "message.convId must be non-empty");
  assert.ok(
    message.sender === "user" || message.sender === "other" || message.sender === "agent",
    "message.sender must be user, other, or agent",
  );
  assert.equal(typeof message.text, "string");
  assert.equal(typeof message.ts, "number");
}

async function waitForValue<T>(
  probe: () => T | undefined | null | false,
  label: string,
  timeoutMs: number,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = probe();
    if (value) return value;
    if (Date.now() >= deadline) throw new Error(`timed out waiting for ${label}`);
    await sleep(10);
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`timed out waiting for ${label}`)), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
