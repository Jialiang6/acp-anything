import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { discoverAdapterManifests, findAdapter, REPO_ROOT } from "../src/targets/registry.ts";
import type { BridgeBackend, BridgeBackendFactory } from "./protocol/backend.ts";
import {
  BRIDGE_PROTOCOL_VERSION,
} from "./protocol/protocol.ts";
import { BridgeServer } from "./protocol/server.ts";

interface BridgeCliArgs {
  backend?: string;
  host: string;
  port: number;
  token?: string;
  profilePath?: string;
  flags: Record<string, string>;
  help: boolean;
}

export interface RunBridgeOptions {
  defaultBackend?: string;
}

export async function runBridgeCli(
  argv: string[],
  options: RunBridgeOptions = {},
): Promise<void> {
  const args = parseArgs(argv);
  if (args.help) {
    printUsage();
    return;
  }
  const backendId = args.backend ?? options.defaultBackend;
  if (!backendId) {
    printUsage();
    throw new Error("--backend <id> is required");
  }

  const manifest = findAdapter(backendId);
  if (!manifest) {
    const available = discoverAdapterManifests()
      .filter((entry) => entry.backend)
      .flatMap((entry) => [entry.id, ...entry.aliases]);
    throw new Error(
      `unknown backend "${backendId}"; available: ${available.join(", ")}`,
    );
  }
  if (!manifest.backend) {
    throw new Error(`adapter "${manifest.id}" does not expose a bridge backend`);
  }
  if (manifest.backend.protocolVersion !== BRIDGE_PROTOCOL_VERSION) {
    throw new Error(
      `adapter "${manifest.id}" requires bridge protocol ${manifest.backend.protocolVersion}, server supports ${BRIDGE_PROTOCOL_VERSION}`,
    );
  }

  const entryPath = resolve(REPO_ROOT, manifest.backend.entry);
  const module = (await import(pathToFileURL(entryPath).href)) as {
    createBridgeBackend?: BridgeBackendFactory;
  };
  if (typeof module.createBridgeBackend !== "function") {
    throw new Error(
      `adapter backend entry "${manifest.backend.entry}" must export createBridgeBackend()`,
    );
  }
  const backend: BridgeBackend = await module.createBridgeBackend({
    ...(args.profilePath ? { profilePath: args.profilePath } : {}),
    flags: args.flags,
  });

  const server = new BridgeServer({
    backend,
    host: args.host,
    port: args.port,
    ...(args.token ? { token: args.token } : {}),
    backendInfo: {
      id: manifest.id,
      manifestVersion: manifest.manifestVersion,
      capabilities: manifest.capabilities,
    },
  });
  const { url } = await server.start();
  console.log(`[bridge] ${manifest.id} bridge listening on ${url}`);
  if (!args.token) {
    console.warn("[bridge] no token configured; make sure the port is not exposed");
  }

  let stopping = false;
  const shutdown = async (): Promise<void> => {
    if (stopping) return;
    stopping = true;
    console.log("[bridge] shutting down");
    await server.stop();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

function parseArgs(argv: string[]): BridgeCliArgs {
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg || !arg.startsWith("--")) continue;
    const raw = arg.slice(2);
    const eq = raw.indexOf("=");
    if (eq >= 0) {
      values.set(raw.slice(0, eq), raw.slice(eq + 1));
      continue;
    }
    if (raw === "help") {
      return {
        host: "127.0.0.1",
        port: 9223,
        flags: {},
        help: true,
      };
    }
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("--")) {
      throw new Error(`missing value for --${raw}`);
    }
    values.set(raw, next);
    index += 1;
  }
  const portText = values.get("port") ?? "9223";
  const port = Number.parseInt(portText, 10);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`invalid --port: ${portText}`);
  }
  const token = values.get("token") ?? process.env.ACP_BRIDGE_TOKEN;
  const known = new Set(["backend", "profile", "host", "port", "token"]);
  const flags: Record<string, string> = {};
  for (const [key, value] of values) {
    if (!known.has(key)) flags[key] = value;
  }
  return {
    ...(values.get("backend") ? { backend: values.get("backend") } : {}),
    host: values.get("host") ?? "127.0.0.1",
    port,
    ...(token ? { token } : {}),
    ...(values.get("profile") ? { profilePath: values.get("profile") } : {}),
    flags,
    help: false,
  };
}

function printUsage(): void {
  console.log(
    [
      "Usage: node bridge/main.ts --backend <adapter-id> [options]",
      "  --profile <path>  adapter profile JSON (when the adapter uses one)",
      "  --host <addr>     listen address (default 127.0.0.1)",
      "  --port <port>     listen port (default 9223)",
      "  --token <secret>  shared secret (or ACP_BRIDGE_TOKEN)",
      "  --<key> <value>   extra adapter-specific backend flags",
    ].join("\n"),
  );
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(resolve(entry)).href) {
  runBridgeCli(process.argv.slice(2)).catch((error) => {
    console.error(`[bridge] fatal: ${error instanceof Error ? error.stack : String(error)}`);
    process.exit(1);
  });
}
