import type * as acp from "@agentclientprotocol/sdk";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMockAgent } from "../../mock-agent/acp-mock-agent.ts";
import { AcpClient } from "../../src/acp/client.ts";
import { Workspace } from "../../src/acp/capabilities/workspace.ts";
import { SessionManager, type MessageClassifier } from "../../src/core/session-manager.ts";
import type { TriggerPolicy } from "../../src/core/trigger.ts";
import type { Conversation } from "../../src/core/types.ts";
import { MockDriver, type MockDriverOptions } from "../../src/drivers/mock-driver.ts";

export const CONVERSATIONS: Conversation[] = [
  { id: "dm-1", kind: "dm", title: "Alice" },
  { id: "group-1", kind: "group", title: "Team" },
];

export interface HarnessOptions {
  conversations?: Conversation[];
  trigger?: TriggerPolicy;
  outputChunkChars?: number;
  queueLimit?: number;
  permissionTimeoutMs?: number;
  allowGroupApprovals?: boolean;
  fallbackClassifier?: MessageClassifier;
  driverOptions?: MockDriverOptions;
  root?: string;
  stateFile?: string;
  agentApp?: acp.AgentApp;
}

export interface Harness {
  driver: MockDriver;
  client: AcpClient;
  manager: SessionManager;
  workspaceRoot: string;
  stateFile: string;
  agentApp: acp.AgentApp;
  close(): Promise<void>;
  cleanup(): Promise<void>;
}

export async function createHarness(options: HarnessOptions = {}): Promise<Harness> {
  const ownsRoot = options.root === undefined;
  const root = options.root ?? (await mkdtemp(join(tmpdir(), "acp-anything-")));
  const stateFile = options.stateFile ?? join(root, ".state", "sessions.json");
  const workspace = await Workspace.create(root);
  const driver = new MockDriver(options.conversations ?? CONVERSATIONS, options.driverOptions);
  const agentApp = options.agentApp ?? createMockAgent();

  const manager = new SessionManager({
    driver,
    workspace,
    trigger: options.trigger ?? { conversations: ["dm-1"], groupMode: "mention" },
    stateFile,
    outputChunkChars: options.outputChunkChars,
    queueLimit: options.queueLimit,
    permissionTimeoutMs: options.permissionTimeoutMs,
    allowGroupApprovals: options.allowGroupApprovals,
    fallbackClassifier: options.fallbackClassifier,
    logger: () => {},
  });
  const client = await AcpClient.fromAgentApp(agentApp, {
    workspaceRoot: workspace.root,
    onPermissionRequest: (sessionId, request) => manager.handlePermission(sessionId, request),
    logAgentStderr: false,
  });
  manager.attachAgent(client);
  await manager.start();

  const close = async (): Promise<void> => {
    await manager.stop();
    await client.close();
  };

  return {
    driver,
    client,
    manager,
    workspaceRoot: workspace.root,
    stateFile,
    agentApp,
    close,
    cleanup: async () => {
      await close();
      if (ownsRoot) await rm(root, { recursive: true, force: true });
    },
  };
}

export function sentText(driver: MockDriver): string {
  return driver.sent.map((entry) => entry.text).join("");
}
