import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SimLocalBackend } from "../../adapters/sim-local/backend.ts";
import { createMockAgent } from "../../mock-agent/acp-mock-agent.ts";
import { AcpClient } from "../../src/acp/client.ts";
import { Workspace } from "../../src/acp/capabilities/workspace.ts";
import { SessionManager } from "../../src/core/session-manager.ts";
import { waitFor } from "../../src/drivers/mock-driver.ts";
import { createSimApp } from "../../sim/app.ts";
import { createBridgeDrivenDriver } from "../conformance/bridge-handle.ts";

test("sim-local target runs a full ACP loop and permission round-trip without core changes", async () => {
  const root = await mkdtemp(join(tmpdir(), "acp-sim-e2e-"));
  const app = await createSimApp({ port: 0 });
  const backend = new SimLocalBackend({
    appUrl: app.url,
    pollIntervalMs: 20,
    approvalTimeoutMs: 5000,
  });
  const bridge = await createBridgeDrivenDriver(backend, {
    backendInfo: {
      id: "sim-local",
      manifestVersion: 1,
      capabilities: backend.capabilities,
    },
  });
  const workspace = await Workspace.create(root);
  const manager = new SessionManager({
    driver: bridge.driver,
    workspace,
    trigger: { conversations: ["sim-dm"] },
    stateFile: join(root, "state", "sessions.json"),
    permissionTimeoutMs: 5000,
    logger: () => {},
  });
  const client = await AcpClient.fromAgentApp(createMockAgent(), {
    workspaceRoot: workspace.root,
    onPermissionRequest: (sessionId, request) => manager.handlePermission(sessionId, request),
    logAgentStderr: false,
  });
  manager.attachAgent(client);
  await manager.start();
  try {
    app.injectIncoming("sim-dm", "hello from simulated app");
    await waitFor(
      () =>
        app
          .getMessages("sim-dm")
          .find(
            (message) =>
              message.sender === "user" &&
              message.text.includes("echo(turn 1): hello from simulated app"),
          )?.id,
      "agent reply to appear in simulated app",
      4000,
    );

    app.injectIncoming("sim-dm", "!perm run simulated command");
    const prompt = await waitFor(
      () =>
        app
          .getMessages("sim-dm")
          .find(
            (message) =>
              message.sender === "user" &&
              message.text.includes("Approval requested") &&
              message.text.includes("run simulated command"),
          )?.id,
      "approval prompt in simulated app",
      4000,
    );
    assert.ok(prompt);
    const promptMessage = app
      .getMessages("sim-dm")
      .find((message) => message.id === prompt);
    assert.ok(promptMessage);
    assert.match(promptMessage.text, /1\. Allow/);
    app.injectIncoming("sim-dm", "1");
    await waitFor(
      () =>
        app
          .getMessages("sim-dm")
          .find(
            (message) =>
              message.sender === "user" &&
              message.text.includes("permission:selected:allow"),
          )?.id,
      "permission result reply in simulated app",
      4000,
    );
  } finally {
    await manager.stop();
    await client.close();
    await bridge.close();
    await app.close();
    await rm(root, { recursive: true, force: true });
  }
});
