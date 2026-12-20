import { test } from "node:test";
import assert from "node:assert/strict";
import { sleep, waitFor } from "../../src/drivers/mock-driver.ts";
import { createHarness, sentText } from "../helpers/harness.ts";

const groupTrigger = {
  conversations: ["group-1"],
  groupMode: "mention" as const,
  mentionPrefixes: ["@ai"],
};

test("fallback classifier can accept a group message without a leading mention", async () => {
  const seen: Array<{ text: string; kind: string }> = [];
  const h = await createHarness({
    trigger: groupTrigger,
    fallbackClassifier: async ({ message, conversation }) => {
      seen.push({ text: message.text, kind: conversation.kind });
      if (message.text.includes("@ai")) {
        return {
          accepted: true,
          text: message.text.replace("@ai", "").replace(/\s+/g, " ").trim(),
        };
      }
      return null;
    },
  });
  try {
    h.driver.inject({ convId: "group-1", text: "hey @ai help me" });
    await waitFor(
      () => (sentText(h.driver).includes("echo(turn 1): hey help me") ? true : undefined),
      "fallback reply",
    );
    assert.deepEqual(seen, [{ text: "hey @ai help me", kind: "group" }]);
  } finally {
    await h.cleanup();
  }
});

test("fallback classifier is not called for deterministic accept/reject cases", async () => {
  let calls = 0;
  const h = await createHarness({
    trigger: groupTrigger,
    fallbackClassifier: async () => {
      calls += 1;
      return null;
    },
  });
  try {
    h.driver.inject({ convId: "group-1", text: "@ai accepted directly" });
    await waitFor(
      () => (sentText(h.driver).includes("accepted directly") ? true : undefined),
      "direct reply",
    );
    h.driver.inject({ convId: "dm-1", text: "unwatched conversation" });
    await sleep(30);
    assert.equal(calls, 0);
  } finally {
    await h.cleanup();
  }
});

test("a throwing fallback classifier does not break message handling", async () => {
  const h = await createHarness({
    trigger: groupTrigger,
    fallbackClassifier: async () => {
      throw new Error("classifier exploded");
    },
  });
  try {
    h.driver.inject({ convId: "group-1", text: "hey @ai help me" });
    await sleep(50);
    assert.equal(sentText(h.driver), "");
    h.driver.inject({ convId: "group-1", text: "@ai still works" });
    await waitFor(
      () => (sentText(h.driver).includes("still works") ? true : undefined),
      "subsequent direct reply",
    );
  } finally {
    await h.cleanup();
  }
});
