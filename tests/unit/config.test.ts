import { test } from "node:test";
import assert from "node:assert/strict";
import { loadConfig, parseConfig } from "../../src/config/schema.ts";

test("parses a minimal config with defaults and resolved paths", () => {
  const config = parseConfig(
    {
      agent: { command: "node", args: ["agent.ts"] },
      workspace: { root: "./ws" },
      trigger: { conversations: ["dm-1"] },
      target: { driver: "mock", conversations: [{ id: "dm-1", kind: "dm", title: "A" }] },
    },
    "/base",
  );
  assert.equal(config.workspace.root, "/base/ws");
  assert.equal(config.stateFile, "/base/state/sessions.json");
  assert.deepEqual(config.output, { chunkChars: 1500, queueLimit: 20 });
  assert.deepEqual(config.permission, { timeoutMs: 120_000, allowGroupApprovals: false });
  assert.equal(config.runtimeAi.enabled, false);
  assert.equal(config.agent.dedupeReplayedChunk, false);
});

test("parses agent.dedupeReplayedChunk", () => {
  const config = parseConfig(
    {
      agent: { command: "saluzi", args: ["--acp"], dedupeReplayedChunk: true },
      workspace: { root: "/ws" },
      trigger: { conversations: ["dm-1"] },
      target: { driver: "mock", conversations: [] },
    },
    "/base",
  );
  assert.equal(config.agent.dedupeReplayedChunk, true);
  assert.equal(config.agent.updateTransform, "saluzi-replay");
});

test("parses agent.updateTransform and permission.presenter", () => {
  const config = parseConfig(
    {
      agent: { command: "node", updateTransform: "saluzi-replay" },
      workspace: { root: "/ws" },
      trigger: { conversations: [] },
      permission: { presenter: "en" },
      target: { driver: "mock", conversations: [] },
    },
    "/base",
  );
  assert.equal(config.agent.updateTransform, "saluzi-replay");
  assert.equal(config.permission.presenter, "en");
  assert.throws(
    () =>
      parseConfig(
        {
          agent: { command: "node" },
          workspace: { root: "/ws" },
          trigger: { conversations: [] },
          permission: { presenter: "fr" },
          target: { driver: "mock", conversations: [] },
        },
        "/base",
      ),
    /permission\.presenter/,
  );
});

test("requires a bridge url for the qq target", () => {
  assert.throws(
    () =>
      parseConfig(
        {
          agent: { command: "node" },
          workspace: { root: "/ws" },
          trigger: { conversations: [] },
          target: { driver: "qq", profilePath: "p.json" },
        },
        "/base",
      ),
    /target\.bridge must be an object/,
  );
});

test("reports invalid fields clearly", () => {
  assert.throws(
    () =>
      parseConfig(
        {
          agent: {},
          workspace: { root: "/ws" },
          trigger: { conversations: [] },
          target: { driver: "mock", conversations: [] },
        },
        "/base",
      ),
    /agent\.command/,
  );
  assert.throws(
    () =>
      parseConfig(
        {
          agent: { command: "node" },
          workspace: { root: "/ws" },
          trigger: { conversations: [] },
          target: { driver: "other", conversations: [] },
        },
        "/base",
      ),
    /target\.driver/,
  );
});

test("loads the example config", async () => {
  const config = await loadConfig(new URL("../../config/example.json", import.meta.url).pathname);
  assert.equal(config.target.driver, "mock");
  assert.equal(config.agent.command, "node");
  assert.deepEqual(config.trigger.conversations, ["demo-dm"]);
});
