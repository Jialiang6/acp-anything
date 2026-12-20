import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_BRIDGE_CAPABILITIES,
  type BridgeCapabilities,
} from "../../bridge/protocol/protocol.ts";
import {
  parseManifest,
  ManifestError,
  type AccessLayer,
  type AdapterManifest,
  type DriverKind,
  type Platform,
} from "./manifest.ts";

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export interface TargetDescriptor {
  id: string;
  displayName: string;
  driver: DriverKind;
  kind: "mock" | "adapter";
  accessLayer: AccessLayer | "sim";
  platform?: Platform;
  capabilities: BridgeCapabilities;
  aliases: string[];
  manifest?: AdapterManifest;
}

const MOCK_TARGET: TargetDescriptor = {
  id: "mock",
  displayName: "In-process mock target",
  driver: "mock",
  kind: "mock",
  accessLayer: "sim",
  capabilities: { ...DEFAULT_BRIDGE_CAPABILITIES },
  aliases: [],
};

export function discoverAdapterManifests(repoRoot = REPO_ROOT): AdapterManifest[] {
  const adaptersDir = resolve(repoRoot, "adapters");
  if (!existsSync(adaptersDir)) return [];
  const manifests: AdapterManifest[] = [];
  for (const entry of readdirSync(adaptersDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifestPath = resolve(adaptersDir, entry.name, "manifest.json");
    if (!existsSync(manifestPath)) continue;
    let raw: unknown;
    try {
      raw = JSON.parse(readFileSync(manifestPath, "utf8"));
    } catch (error) {
      throw new ManifestError(
        `invalid JSON in manifest ${manifestPath}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    const manifest = parseManifest(raw, manifestPath);
    if (manifest.id !== entry.name) {
      throw new ManifestError(
        `manifest id "${manifest.id}" does not match directory "${entry.name}"`,
      );
    }
    manifests.push(manifest);
  }
  return manifests.sort((left, right) => left.id.localeCompare(right.id));
}

export function listTargets(repoRoot = REPO_ROOT): TargetDescriptor[] {
  const adapters = discoverAdapterManifests(repoRoot).map(descriptorFromManifest);
  return [MOCK_TARGET, ...adapters];
}

export function findAdapter(idOrAlias: string, repoRoot = REPO_ROOT): AdapterManifest | undefined {
  return discoverAdapterManifests(repoRoot).find(
    (manifest) => manifest.id === idOrAlias || manifest.aliases.includes(idOrAlias),
  );
}

export function resolveTargetDescriptor(
  driver: string,
  repoRoot = REPO_ROOT,
): TargetDescriptor | undefined {
  if (driver === "mock") return MOCK_TARGET;
  const manifest = findAdapter(driver, repoRoot);
  return manifest ? descriptorFromManifest(manifest) : undefined;
}

export function availableTargetIds(repoRoot = REPO_ROOT): string[] {
  return listTargets(repoRoot).flatMap((target) => [target.id, ...target.aliases]);
}

function descriptorFromManifest(manifest: AdapterManifest): TargetDescriptor {
  return {
    id: manifest.id,
    displayName: manifest.displayName,
    driver: manifest.driver.kind,
    kind: "adapter",
    accessLayer: manifest.accessLayer,
    ...(manifest.platform ? { platform: manifest.platform } : {}),
    capabilities: manifest.capabilities,
    aliases: manifest.aliases,
    manifest,
  };
}
