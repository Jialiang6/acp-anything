import { test } from "node:test";
import assert from "node:assert/strict";
import { parseManifest, ManifestError } from "../../src/targets/manifest.ts";
import {
  availableTargetIds,
  findAdapter,
  listTargets,
  resolveTargetDescriptor,
} from "../../src/targets/registry.ts";
import { parseConfig } from "../../src/config/schema.ts";

test("discovers built-in and adapter manifests", () => {
  const targets = listTargets();
  assert.deepEqual(
    targets.map((target) => target.id),
    ["mock", "qq-legacy", "sim-local"],
  );
  const qq = findAdapter("qq");
  assert.ok(qq);
  assert.equal(qq.id, "qq-legacy");
  assert.equal(qq.accessLayer, "pixel-ocr");
  assert.equal(qq.driver.kind, "bridge-ws");
  assert.equal(qq.backend?.entry, "adapters/qq-legacy/main.ts");
  assert.ok(qq.profile?.schema.endsWith("profile.schema.json"));
  assert.deepEqual(qq.capabilities, {
    approvals: "text",
    media: false,
    stableConversationIds: false,
  });
  assert.equal(resolveTargetDescriptor("qq-legacy")?.driver, "bridge-ws");
  assert.ok(availableTargetIds().includes("qq"));
});

test("validates manifest fields", () => {
  const raw = {
    id: "demo-app",
    manifestVersion: 1,
    displayName: "Demo",
    accessLayer: "api",
    platform: "linux",
    backend: { entry: "adapters/demo-app/main.ts", protocolVersion: 1 },
    driver: { kind: "bridge-ws" },
    profile: null,
    capabilities: { approvals: "text", media: false, stableConversationIds: true },
  };
  const manifest = parseManifest(raw);
  assert.equal(manifest.id, "demo-app");
  assert.deepEqual(manifest.aliases, []);
  assert.throws(
    () => parseManifest({ ...raw, id: "Bad Id" }),
    /lowercase letters/,
  );
  assert.throws(
    () => parseManifest({ ...raw, manifestVersion: 2 }),
    /manifestVersion must be 1/,
  );
  assert.throws(
    () => parseManifest({ ...raw, accessLayer: "carrier-pigeon" }),
    /accessLayer/,
  );
  assert.throws(
    () => parseManifest({ ...raw, capabilities: { approvals: "telepathy" } }),
    /capabilities.approvals/,
  );
  assert.throws(() => parseManifest(null), ManifestError);
});

test("config accepts canonical and legacy target forms and rejects unknown drivers", () => {
  const base = {
    agent: { command: "node" },
    workspace: { root: "/ws" },
    trigger: { conversations: ["dm-1"] },
  };
  const legacy = parseConfig(
    { ...base, target: { driver: "qq", bridge: { url: "ws://127.0.0.1:9" } } },
    "/base",
  );
  assert.equal(legacy.target.driver, "qq-legacy");
  assert.deepEqual(legacy.target.options, {
    bridge: { url: "ws://127.0.0.1:9" },
  });

  const canonical = parseConfig(
    {
      ...base,
      target: {
        driver: "qq-legacy",
        options: { bridge: { url: "ws://127.0.0.1:10", token: "t" } },
      },
    },
    "/base",
  );
  assert.deepEqual(canonical.target.options, {
    bridge: { url: "ws://127.0.0.1:10", token: "t" },
  });

  assert.throws(
    () =>
      parseConfig(
        { ...base, target: { driver: "unknown-chat", options: {} } },
        "/base",
      ),
    /target\.driver must be one of: .*qq-legacy/,
  );
});
