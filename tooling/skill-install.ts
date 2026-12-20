import { cpSync, existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { REPO_ROOT } from "../src/targets/registry.ts";

interface Args {
  dir?: string;
  force: boolean;
  dryRun: boolean;
  help: boolean;
}

function parseArgs(argv: string[]): Args {
  const args: Args = { force: false, dryRun: false, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      args.help = true;
      continue;
    }
    if (arg === "--force") {
      args.force = true;
      continue;
    }
    if (arg === "--dry-run") {
      args.dryRun = true;
      continue;
    }
    if (arg === "--dir") {
      const next = argv[index + 1];
      if (!next) throw new Error("missing value for --dir");
      args.dir = next;
      index += 1;
      continue;
    }
    if (arg?.startsWith("--dir=")) {
      args.dir = arg.slice("--dir=".length);
      continue;
    }
    throw new Error(`unknown option: ${arg}`);
  }
  return args;
}

function main(): void {
  const args = parseArgs(process.argv.slice(2));
  if (args.help || !args.dir) {
    console.log("Usage: node tooling/skill-install.ts --dir <skills-dir> [--force] [--dry-run]");
    if (args.help) return;
    throw new Error("--dir <skills-dir> is required");
  }
  const source = resolve(REPO_ROOT, "skills/acp-anything");
  if (!existsSync(source)) {
    throw new Error(`skill source not found: ${source}`);
  }
  const destination = resolve(args.dir, "acp-anything");
  if (existsSync(destination) && !args.force) {
    throw new Error(
      `destination already exists: ${destination} (use --force to replace)`,
    );
  }
  if (args.dryRun) {
    console.log(`[dry-run] would copy ${source} -> ${destination}`);
    return;
  }
  mkdirSync(args.dir, { recursive: true });
  cpSync(source, destination, { recursive: true, force: true });
  console.log(`installed skill to ${destination}`);
  console.log(`Set ACP_ANYTHING_HOME=${REPO_ROOT} when invoking its scripts outside the repo.`);
}

try {
  main();
} catch (error) {
  console.error(`[skill:install] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}
