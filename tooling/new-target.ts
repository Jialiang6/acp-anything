import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ACCESS_LAYERS,
  PLATFORMS,
  type AccessLayer,
  type Platform,
} from "../src/targets/manifest.ts";
import { REPO_ROOT } from "../src/targets/registry.ts";

interface NewTargetArgs {
  id?: string;
  layer?: AccessLayer;
  name?: string;
  platform?: Platform;
  dryRun: boolean;
  help: boolean;
}

const TEMPLATE_DIR = fileURLToPath(new URL("./templates", import.meta.url));

function parseArgs(argv: string[]): NewTargetArgs {
  const args: NewTargetArgs = { dryRun: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      args.help = true;
      continue;
    }
    if (arg === "--dry-run") {
      args.dryRun = true;
      continue;
    }
    const next = argv[index + 1];
    if (!next || next.startsWith("--")) throw new Error(`missing value for ${arg}`);
    switch (arg) {
      case "--id":
        args.id = next;
        break;
      case "--layer":
        if (!ACCESS_LAYERS.includes(next as AccessLayer)) {
          throw new Error(`--layer must be one of: ${ACCESS_LAYERS.join(", ")}`);
        }
        args.layer = next as AccessLayer;
        break;
      case "--name":
        args.name = next;
        break;
      case "--platform":
        if (!PLATFORMS.includes(next as Platform)) {
          throw new Error(`--platform must be one of: ${PLATFORMS.join(", ")}`);
        }
        args.platform = next as Platform;
        break;
      default:
        throw new Error(`unknown option: ${arg}`);
    }
    index += 1;
  }
  return args;
}

function printUsage(): void {
  console.log(
    [
      "Usage: node tooling/new-target.ts --id <id> --layer <layer> [--name <name>] [--platform <platform>] [--dry-run]",
      "",
      `  --layer: ${ACCESS_LAYERS.join(" | ")}`,
      `  --platform: ${PLATFORMS.join(" | ")} (default: any)`,
    ].join("\n"),
  );
}

function render(templateName: string, values: Record<string, string>): string {
  let content = readFileSync(resolve(TEMPLATE_DIR, templateName), "utf8");
  for (const [key, value] of Object.entries(values)) {
    content = content.replaceAll(`{{${key}}}`, value);
  }
  return content;
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    return;
  }
  if (!args.id || !args.layer) {
    printUsage();
    throw new Error("--id and --layer are required");
  }
  const id = args.id;
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) {
    throw new Error("--id must match lowercase letters, digits, and dashes");
  }
  const layer = args.layer;
  const platform = args.platform ?? "any";
  const name = args.name ?? id;
  const stable = layer === "api" || layer === "web" || layer === "electron-cdp";
  const envPrefix = id.toUpperCase().replace(/[^A-Z0-9]+/g, "_");

  if (existsSync(resolve(REPO_ROOT, "adapters", id)) && !args.dryRun) {
    throw new Error(`adapter "${id}" already exists at adapters/${id}`);
  }

  const files = new Map<string, string>();
  const hasProfile = layer === "pixel-ocr";
  const manifest = {
    id,
    manifestVersion: 1,
    displayName: name,
    accessLayer: layer,
    platform,
    backend: {
      entry: `adapters/${id}/main.ts`,
      protocolVersion: 1,
    },
    driver: { kind: "bridge-ws" },
    profile: hasProfile
      ? { schema: `adapters/${id}/profile.schema.json` }
      : null,
    capabilities: {
      approvals: "text",
      media: false,
      stableConversationIds: stable,
    },
    conformance: {
      harness: `adapters/${id}/conformance.ts`,
    },
  };
  files.set(`adapters/${id}/manifest.json`, `${JSON.stringify(manifest, null, 2)}\n`);
  files.set(
    `adapters/${id}/backend.ts`,
    render("backend.ts.tmpl", {
      ID: id,
      LAYER: layer,
      STABLE: String(stable),
    }),
  );
  files.set(
    `adapters/${id}/main.ts`,
    render("main.ts.tmpl", { ENV_PREFIX: envPrefix }),
  );
  files.set(
    `adapters/${id}/conformance.ts`,
    render("conformance.ts.tmpl", { ID: id }),
  );
  files.set(
    `adapters/${id}/README.md`,
    [
      `# ${name} adapter`,
      "",
      `Access layer: \`${layer}\` (platform: \`${platform}\`).`,
      "",
      "Next steps:",
      "1. Implement `backend.ts` against the target application.",
      "2. Implement `conformance.ts` (fixture or live harness).",
      "3. `npm run doctor -- --adapter " + id + "`",
      "4. `npm run conformance -- --driver " + id + "`",
      "5. Start the bridge with `npm run bridge -- --backend " + id + " ...`.",
      "",
    ].join("\n"),
  );
  if (hasProfile) {
    files.set(
      `adapters/${id}/profile.schema.json`,
      `${JSON.stringify(
        {
          $schema: "http://json-schema.org/draft-07/schema#",
          title: `${id} target profile`,
          type: "object",
          required: [],
          properties: {},
        },
        null,
        2,
      )}\n`,
    );
    files.set(
      `profiles/${id}/profile.example.json`,
      `${JSON.stringify({ version: `${id}-example` }, null, 2)}\n`,
    );
  }
  files.set(
    `config/${id}-example.json`,
    `${JSON.stringify(
      {
        agent: {
          command: "node",
          args: ["mock-agent/acp-mock-agent.ts"],
          cwd: "..",
        },
        workspace: { root: `./workspace-${id}` },
        stateFile: `./state/${id}-sessions.json`,
        trigger: {
          conversations: [`${id}-dm`],
          groupMode: "mention",
          mentionPrefixes: ["@ai"],
        },
        permission: { timeoutMs: 120000, allowGroupApprovals: false },
        output: { chunkChars: 1500, queueLimit: 20 },
        target: {
          driver: id,
          options: {
            bridge: {
              url: "ws://127.0.0.1:9223",
              token: "replace-with-a-shared-secret",
            },
          },
        },
        runtimeAi: { enabled: false },
      },
      null,
      2,
    )}\n`,
  );
  files.set(
    `tests/integration/${id}-adapter.test.ts`,
    render("adapter-test.ts.tmpl", { ID: id }),
  );

  for (const [relativePath, content] of files) {
    const absolutePath = resolve(REPO_ROOT, relativePath);
    if (args.dryRun) {
      console.log(`[dry-run] would write ${relativePath}`);
      continue;
    }
    mkdirSync(dirname(absolutePath), { recursive: true });
    writeFileSync(absolutePath, content, "utf8");
    console.log(`wrote ${relativePath}`);
  }

  if (!args.dryRun) {
    console.log("");
    console.log(`Adapter "${id}" scaffolded. Next:`);
    console.log(`  implement adapters/${id}/backend.ts`);
    console.log(`  implement adapters/${id}/conformance.ts`);
    console.log(`  npm run doctor -- --adapter ${id}`);
    console.log(`  npm run conformance -- --driver ${id}`);
  }
}

try {
  main();
} catch (error) {
  console.error(`[new-target] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
