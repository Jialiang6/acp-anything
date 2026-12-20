import { test } from "node:test";
import assert from "node:assert/strict";
import { evaluateTrigger } from "../../src/core/trigger.ts";
import type { Conversation, Message } from "../../src/core/types.ts";

const dm: Conversation = { id: "dm-1", kind: "dm", title: "Alice" };
const group: Conversation = { id: "group-1", kind: "group", title: "Team" };

function message(overrides: Partial<Message> = {}): Message {
  return { id: "m1", convId: "dm-1", sender: "other", text: "hello", ts: 1, ...overrides };
}

const policy = { conversations: ["dm-1", "group-1"] };

test("accepts messages from others in watched dm", () => {
  assert.deepEqual(evaluateTrigger(message({ text: "  hi  " }), dm, policy), {
    accepted: true,
    text: "hi",
  });
});

test("ignores own and agent messages", () => {
  assert.equal(evaluateTrigger(message({ sender: "user" }), dm, policy).accepted, false);
  assert.equal(evaluateTrigger(message({ sender: "agent" }), dm, policy).accepted, false);
});

test("ignores unwatched conversations and empty messages", () => {
  assert.equal(
    evaluateTrigger(message(), { id: "dm-2", kind: "dm", title: "Bob" }, policy).accepted,
    false,
  );
  assert.equal(evaluateTrigger(message({ text: "   " }), dm, policy).accepted, false);
});

test("group conversations are disabled by default", () => {
  const decision = evaluateTrigger(
    message({ convId: "group-1", text: "@ai hello" }),
    group,
    policy,
  );
  assert.equal(decision.accepted, false);
});

test("group conversations require a mention prefix and strip it", () => {
  const groupPolicy = { ...policy, groupMode: "mention" as const, mentionPrefixes: ["@ai", "/ai"] };
  const accepted = evaluateTrigger(message({ convId: "group-1", text: "@ai: do it" }), group, groupPolicy);
  assert.deepEqual(accepted, { accepted: true, text: "do it" });

  const synthetic = evaluateTrigger(
    message({ convId: "group-1", text: "/AI  hello" }),
    group,
    groupPolicy,
  );
  assert.deepEqual(synthetic, { accepted: true, text: "hello" });

  const notMentioned = evaluateTrigger(message({ convId: "group-1", text: "hello" }), group, groupPolicy);
  assert.equal(notMentioned.accepted, false);
  assert.equal(notMentioned.reason, "not-mentioned");

  const emptyMention = evaluateTrigger(message({ convId: "group-1", text: "@ai" }), group, groupPolicy);
  assert.equal(emptyMention.accepted, false);
});
