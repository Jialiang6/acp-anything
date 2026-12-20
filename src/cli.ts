import { mkdir } from "node:fs/promises";
import readline from "node:readline";
import { AcpClient } from "./acp/client.ts";
import { resolveApprovalPresenter } from "./acp/capabilities/permission-presenter.ts";
import { Workspace } from "./acp/capabilities/workspace.ts";
import { createUpdateTransform } from "./acp/transforms/index.ts";
import { loadConfig, ConfigError, type AdapterConfig } from "./config/schema.ts";
import { SessionManager } from "./core/session-manager.ts";
import { MockDriver } from "./drivers/mock-driver.ts";
import { createTargetDriver } from "./drivers/target-driver.ts";
import { createFallbackClassifier } from "./runtime-ai/hooks.ts";

interface CliArgs {
  configPath?: string;
  help: boolean;
}

function parseArgs(argv: string[]): CliArgs {
  const args: CliArgs = { help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      args.help = true;
      continue;
    }
    if (arg === "start") continue;
    if (arg === "--config" || arg === "-c") {
      const next = argv[index + 1];
      if (!next) throw new Error("missing value for --config");
      args.configPath = next;
      index += 1;
      continue;
    }
    if (arg?.startsWith("--config=")) {
      args.configPath = arg.slice("--config=".length);
      continue;
    }
    if (arg?.startsWith("-")) {
      throw new Error(`unknown option: ${arg}`);
    }
  }
  return args;
}

function printUsage(): void {
  console.log(
    [
      "Usage: acp-anything start --config <config.json>",
      "",
      "Configures a registered TargetDriver, spawns an ACP agent and bridges messages.",
      "Run `npm run targets` to list available targets. See README.md for details.",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    return;
  }
  if (!args.configPath) {
    printUsage();
    throw new ConfigError("--config <path> is required");
  }

  const config = await loadConfig(args.configPath);
  const driver = await createTargetDriver(config.target, {
    onMockSend: (convId, text) => {
      console.log(`[reply -> ${convId}] ${text}`);
    },
  });
  await mkdir(config.workspace.root, { recursive: true });
  const workspace = await Workspace.create(config.workspace.root);

  const fallbackClassifier = config.runtimeAi.enabled
    ? createFallbackClassifier(config.runtimeAi)
    : undefined;
  const permissionPresenter = config.permission.presenter
    ? resolveApprovalPresenter(config.permission.presenter)
    : undefined;
  const updateTransform = config.agent.updateTransform
    ? createUpdateTransform(config.agent.updateTransform)
    : undefined;

  const manager = new SessionManager({
    driver,
    workspace,
    trigger: config.trigger,
    stateFile: config.stateFile,
    outputChunkChars: config.output.chunkChars,
    queueLimit: config.output.queueLimit,
    permissionTimeoutMs: config.permission.timeoutMs,
    allowGroupApprovals: config.permission.allowGroupApprovals,
    ...(permissionPresenter ? { permissionPresenter } : {}),
    ...(fallbackClassifier ? { fallbackClassifier } : {}),
  });

  const client = await AcpClient.fromProcess(config.agent, {
    workspaceRoot: workspace.root,
    onPermissionRequest: (sessionId, request) => manager.handlePermission(sessionId, request),
    logAgentStderr: true,
    ...(updateTransform ? { updateTransform } : {}),
  });

  manager.attachAgent(client);
  await manager.start();
  console.log(`[acp-anything] adapter started (driver=${config.target.driver})`);

  let mockInput: readline.Interface | null = null;
  if (config.target.driver === "mock" && driver instanceof MockDriver) {
    const conversations = await driver.listConversations();
    const convId = config.trigger.conversations[0] ?? conversations[0]?.id;
    if (convId) {
      mockInput = readline.createInterface({ input: process.stdin, terminal: false });
      console.log(`[acp-anything] mock mode: type a message to inject into ${convId}`);
      mockInput.on("line", (line) => {
        if (!line.trim()) return;
        driver.inject({ convId, text: line });
      });
    }
  }

  let stopping = false;
  const shutdown = async (): Promise<void> => {
    if (stopping) return;
    stopping = true;
    mockInput?.close();
    await manager.stop();
    await client.close();
    await driver.dispose?.();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

main().catch((error) => {
  if (error instanceof ConfigError) {
    console.error(`[acp-anything] config error: ${error.message}`);
  } else {
    console.error(`[acp-anything] fatal: ${error instanceof Error ? error.stack : String(error)}`);
  }
  process.exit(1);
});
