import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { BRIDGE_PROTOCOL_VERSION } from "../bridge/protocol/protocol.ts";
import { loadConfig } from "../src/config/schema.ts";
import { WsDriver } from "../src/drivers/ws-driver.ts";
import {
  resolveTargetDescriptor,
  REPO_ROOT,
  type TargetDescriptor,
} from "../src/targets/registry.ts";

interface DoctorArgs {
  configPath?: string;
  adapterId?: string;
  profilePath?: string;
  live: boolean;
  help: boolean;
}

interface CheckResult {
  ok: boolean;
  label: string;
  detail: string;
}

function parseArgs(argv: string[]): DoctorArgs {
  const args: DoctorArgs = { live: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      args.help = true;
      continue;
    }
    if (arg === "--live") {
      args.live = true;
      continue;
    }
    const next = argv[index + 1];
    if (arg === "--config" || arg === "-c") {
      if (!next) throw new Error("missing value for --config");
      args.configPath = next;
      index += 1;
      continue;
    }
    if (arg === "--adapter") {
      if (!next) throw new Error("missing value for --adapter");
      args.adapterId = next;
      index += 1;
      continue;
    }
    if (arg === "--profile") {
      if (!next) throw new Error("missing value for --profile");
      args.profilePath = next;
      index += 1;
      continue;
    }
    if (arg?.startsWith("-")) throw new Error(`unknown option: ${arg}`);
  }
  return args;
}

function printUsage(): void {
  console.log(
    [
      "Usage: node tooling/doctor.ts --config <config.json> [--profile <profile.json>] [--live]",
      "       node tooling/doctor.ts --adapter <id> [--profile <profile.json>] [--live]",
      "",
      "Validates adapter manifest, config, profile, and optionally bridge health/protocol.",
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    return;
  }
  if (!args.configPath && !args.adapterId) {
    printUsage();
    throw new Error("--config or --adapter is required");
  }

  const results: CheckResult[] = [];
  let descriptor: TargetDescriptor | undefined;
  let bridgeOptions: { url: string; token?: string } | undefined;

  if (args.configPath) {
    try {
      const config = await loadConfig(args.configPath);
      results.push({ ok: true, label: "config", detail: args.configPath });
      descriptor = resolveTargetDescriptor(config.target.driver);
      if (!descriptor) {
        results.push({
          ok: false,
          label: "target",
          detail: `unknown driver: ${config.target.driver}`,
        });
      } else {
        results.push({
          ok: true,
          label: "target",
          detail: `${descriptor.id} (driver=${descriptor.driver})`,
        });
        if (descriptor.driver === "bridge-ws") {
          const bridge = config.target.options.bridge as
            | { url: string; token?: string }
            | undefined;
          if (!bridge) {
            results.push({
              ok: false,
              label: "bridge-config",
              detail: "missing target.bridge options",
            });
          } else {
            bridgeOptions = bridge;
            results.push({ ok: true, label: "bridge-config", detail: bridge.url });
          }
        }
      }
    } catch (error) {
      results.push({
        ok: false,
        label: "config",
        detail: error instanceof Error ? error.message : String(error),
      });
    }
  } else if (args.adapterId) {
    descriptor = resolveTargetDescriptor(args.adapterId);
    if (!descriptor) {
      results.push({ ok: false, label: "target", detail: `unknown adapter: ${args.adapterId}` });
    } else {
      results.push({ ok: true, label: "target", detail: descriptor.id });
    }
  }

  if (descriptor?.manifest) {
    const manifest = descriptor.manifest;
    const entryExists = manifest.backend
      ? existsSync(resolve(REPO_ROOT, manifest.backend.entry))
      : true;
    results.push({
      ok: entryExists,
      label: "manifest.backend",
      detail: manifest.backend?.entry ?? "(no bridge backend)",
    });
    if (manifest.profile) {
      const schemaPath = resolve(REPO_ROOT, manifest.profile.schema);
      let schemaOk = false;
      try {
        const parsed = JSON.parse(await readFile(schemaPath, "utf8")) as unknown;
        schemaOk = typeof parsed === "object" && parsed !== null;
      } catch {
        schemaOk = false;
      }
      results.push({
        ok: schemaOk,
        label: "manifest.profile.schema",
        detail: manifest.profile.schema,
      });
    }
    if (args.profilePath) {
      results.push(await validateProfile(manifest, args.profilePath));
    }
  } else if (args.profilePath) {
    results.push({
      ok: true,
      label: "profile",
      detail: `${args.profilePath} (not validated: target has no manifest)`,
    });
  }

  if (args.live && bridgeOptions) {
    results.push(await probeBridge(bridgeOptions));
  } else if (args.live && descriptor && descriptor.driver === "bridge-ws") {
    results.push({
      ok: false,
      label: "bridge",
      detail: "--live requires --config with target.bridge options",
    });
  } else if (args.live && descriptor?.driver === "mock") {
    results.push({
      ok: true,
      label: "bridge",
      detail: "skipped (mock target has no bridge backend)",
    });
  }

  for (const result of results) {
    console.log(`${result.ok ? "[ok]" : "[FAIL]"} ${result.label}: ${result.detail}`);
  }
  if (results.some((result) => !result.ok)) {
    process.exitCode = 1;
  }
}

async function validateProfile(
  manifest: NonNullable<TargetDescriptor["manifest"]>,
  profilePath: string,
): Promise<CheckResult> {
  let raw: unknown;
  try {
    raw = JSON.parse(await readFile(profilePath, "utf8"));
  } catch (error) {
    return {
      ok: false,
      label: "profile",
      detail: error instanceof Error ? error.message : String(error),
    };
  }
  if (!manifest.backend) {
    return { ok: true, label: "profile", detail: `${profilePath} (schema only)` };
  }
  try {
    const entryPath = resolve(REPO_ROOT, manifest.backend.entry);
    const module = (await import(pathToFileURL(entryPath).href)) as {
      validateProfile?: (raw: unknown) => void;
    };
    if (typeof module.validateProfile === "function") {
      module.validateProfile(raw);
      return { ok: true, label: "profile", detail: `${profilePath} (adapter validator)` };
    }
    return { ok: true, label: "profile", detail: `${profilePath} (JSON parsed)` };
  } catch (error) {
    return {
      ok: false,
      label: "profile",
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}

async function probeBridge(bridge: {
  url: string;
  token?: string;
}): Promise<CheckResult> {
  const expected = BRIDGE_PROTOCOL_VERSION;
  const driver = new WsDriver({
    url: bridge.url,
    ...(bridge.token ? { token: bridge.token } : {}),
    requestTimeoutMs: 3000,
    expectedProtocolVersion: expected,
  });
  try {
    await driver.connect();
    const info = await driver.describe();
    return {
      ok: info.protocolVersion === expected,
      label: "bridge",
      detail: `${info.backend.id} protocol=${info.protocolVersion} manifest=${info.backend.manifestVersion} capabilities=${JSON.stringify(info.capabilities)}`,
    };
  } catch (error) {
    return {
      ok: false,
      label: "bridge",
      detail: error instanceof Error ? error.message : String(error),
    };
  } finally {
    await driver.dispose();
  }
}

main().catch((error) => {
  console.error(`[doctor] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
