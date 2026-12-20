import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { AcpClient } from "../../src/acp/client.ts";
import { Workspace } from "../../src/acp/capabilities/workspace.ts";
import { SessionManager } from "../../src/core/session-manager.ts";
import { MockDriver, waitFor } from "../../src/drivers/mock-driver.ts";
import { CONVERSATIONS, sentText } from "../helpers/harness.ts";

const mockAgentPath = fileURLToPath(
  new URL("../../mock-agent/acp-mock-agent.ts", import.meta.url),
);

test("spawns an ACP agent over stdio and completes a prompt round trip", async () => {
  const root = await mkdtemp(join(tmpdir(), "acp-stdio-"));
  const driver = new MockDriver(CONVERSATIONS);
  const workspace = await Workspace.create(root);
  const manager = new SessionManager({
    driver,
    workspace,
    trigger: { conversations: ["dm-1"] },
    logger: () => {},
  });
  let client: AcpClient | undefined;
  try {
    client = await AcpClient.fromProcess(
      { command: process.execPath, args: [mockAgentPath] },
      {
        workspaceRoot: workspace.root,
        onPermissionRequest: (sessionId, request) => manager.handlePermission(sessionId, request),
        logAgentStderr: false,
      },
    );
    manager.attachAgent(client);
    await manager.start();
    driver.inject({ convId: "dm-1", text: "over stdio" });
    await waitFor(
      () => (sentText(driver) === "echo(turn 1): over stdio" ? true : undefined),
      "stdio reply",
    );
  } finally {
    await manager.stop();
    await client?.close();
    await rm(root, { recursive: true, force: true });
  }
});
