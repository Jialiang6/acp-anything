import { test } from "node:test";
import assert from "node:assert/strict";
import { createConformanceHandle as createQqFixtureHandle } from "../../adapters/qq-legacy/conformance.ts";
import { createConformanceHandle as createSimHandle } from "../../adapters/sim-local/conformance.ts";
import { createMockConformanceHandle } from "../conformance/mock-handle.ts";
import { runConformanceSuite, type ConformanceHandle } from "../conformance/suite.ts";

async function assertConformance(handle: ConformanceHandle): Promise<void> {
  try {
    const results = await runConformanceSuite(handle);
    const failed = results.filter((result) => !result.ok);
    assert.deepEqual(
      failed,
      [],
      `conformance failed for ${handle.name}: ${JSON.stringify(failed)}`,
    );
    assert.ok(results.some((result) => result.name === "listConversations"));
  } finally {
    await handle.cleanup();
  }
}

test("mock driver passes the generic conformance suite", async () => {
  await assertConformance(createMockConformanceHandle());
});

test("sim-local adapter passes conformance through the real bridge protocol", async () => {
  await assertConformance(await createSimHandle({}));
});

test("qq-legacy fixture adapter passes conformance through the bridge protocol", async () => {
  await assertConformance(await createQqFixtureHandle({}));
});
