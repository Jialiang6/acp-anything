import { test } from "node:test";
import assert from "node:assert/strict";
import { EchoGuard } from "../../src/core/echo-guard.ts";
import type { Message } from "../../src/core/types.ts";

function incoming(overrides: Partial<Message>): Message {
  return { id: "x", convId: "c", sender: "other", text: "text", ts: 1, ...overrides };
}

test("matches sent ids and recent texts", () => {
  const guard = new EchoGuard();
  guard.expect("hello");
  assert.equal(guard.isEcho(incoming({ text: "hello" })), true);
  assert.equal(guard.isEcho(incoming({ text: "other" })), false);

  guard.recordId("sent-1");
  assert.equal(guard.isEcho(incoming({ id: "sent-1", text: "different" })), true);
  assert.equal(guard.isEcho(incoming({ id: "in-1", text: "different" })), false);
});

test("cancelling an expectation stops matching its text", () => {
  const guard = new EchoGuard();
  const cancel = guard.expect("hello");
  assert.equal(guard.isEcho(incoming({ text: "hello" })), true);
  cancel();
  assert.equal(guard.isEcho(incoming({ text: "hello" })), false);
});

test("text hashes fall out of the window", () => {
  const guard = new EchoGuard({ hashWindow: 2 });
  guard.expect("one");
  guard.expect("two");
  guard.expect("three");
  assert.equal(guard.isEcho(incoming({ text: "one" })), false);
  assert.equal(guard.isEcho(incoming({ text: "two" })), true);
  assert.equal(guard.isEcho(incoming({ text: "three" })), true);
});
