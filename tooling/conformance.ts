import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  availableTargetIds,
  resolveTargetDescriptor,
  REPO_ROOT,
} from "../src/targets/registry.ts";
import { createMockConformanceHandle } from "../tests/conformance/mock-handle.ts";
import {
  runConformanceSuite,
  type ConformanceHandleFactory,
} from "../tests/conformance/suite.ts";

interface ConformanceCliArgs {
  driver?: string;
  flags: Record<string, string>;
  help: boolean;
}

function parseArgs(argv: string[]): ConformanceCliArgs {
  const args: ConformanceCliArgs = { flags: {}, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--help" || arg === "-h") {
      args.help = true;
      continue;
    }
    if (!arg?.startsWith("--")) continue;
    const raw = arg.slice(2);
    const eq = raw.indexOf("=");
    if (eq >= 0) {
      const key = raw.slice(0, eq);
      const value = raw.slice(eq + 1);
      if (key === "driver" || key === "adapter") args.driver = value;
      else args.flags[key] = value;
      continue;
    }
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("--")) {
      throw new Error(`missing value for --${raw}`);
    }
    if (raw === "driver" || raw === "adapter") args.driver = next;
    else args.flags[raw] = next;
    index += 1;
  }
  return args;
}

function printUsage(): void {
  console.log(
    [
      "Usage: node tooling/conformance.ts --driver <id> [--<flag> <value>]",
      "",
      "Runs the black-box adapter conformance suite against a target harness.",
      `Available targets: ${availableTargetIds().join(", ")}`,
    ].join("\n"),
  );
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    printUsage();
    return;
  }
  if (!args.driver) {
    printUsage();
    throw new Error("--driver <id> is required");
  }

  const handle =
    args.driver === "mock"
      ? createMockConformanceHandle()
      : await loadAdapterHandle(args.driver, args.flags);

  console.log(`[conformance] target=${handle.name}`);
  try {
    const results = await runConformanceSuite(handle);
    for (const result of results) {
      console.log(`${result.ok ? "[ok]" : "[FAIL]"} ${result.name}: ${result.detail}`);
    }
    const failures = results.filter((result) => !result.ok);
    if (failures.length > 0) {
      console.error(`[conformance] ${failures.length} check(s) failed`);
      process.exitCode = 1;
    } else {
      console.log(`[conformance] PASS (${results.length} checks)`);
    }
  } finally {
    await handle.cleanup();
  }
}

async function loadAdapterHandle(driver: string, flags: Record<string, string>) {
  const descriptor = resolveTargetDescriptor(driver);
  if (!descriptor || descriptor.kind !== "adapter" || !descriptor.manifest) {
    throw new Error(
      `unknown driver "${driver}"; available: ${availableTargetIds().join(", ")}`,
    );
  }
  const harness = descriptor.manifest.conformance?.harness;
  if (!harness) {
    throw new Error(
      `adapter "${descriptor.id}" declares no conformance harness; add manifest.conformance.harness`,
    );
  }
  const harnessPath = resolve(REPO_ROOT, harness);
  const module = (await import(pathToFileURL(harnessPath).href)) as {
    createConformanceHandle?: ConformanceHandleFactory;
  };
  if (typeof module.createConformanceHandle !== "function") {
    throw new Error(
      `conformance harness "${harness}" must export createConformanceHandle()`,
    );
  }
  return module.createConformanceHandle(flags);
}

main().catch((error) => {
  console.error(`[conformance] ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
});
