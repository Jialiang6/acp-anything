import { readFile } from "node:fs/promises";
import {
  DEFAULT_BRIDGE_CAPABILITIES,
  type BridgeCapabilities,
} from "../../bridge/protocol/protocol.ts";

export const ADAPTER_MANIFEST_VERSION = 1;

export const ACCESS_LAYERS = ["api", "web", "electron-cdp", "uia", "pixel-ocr"] as const;
export type AccessLayer = (typeof ACCESS_LAYERS)[number];

export const PLATFORMS = ["win32", "linux", "darwin", "any"] as const;
export type Platform = (typeof PLATFORMS)[number];

export const DRIVER_KINDS = ["bridge-ws", "mock"] as const;
export type DriverKind = (typeof DRIVER_KINDS)[number];

export interface AdapterManifest {
  id: string;
  manifestVersion: number;
  displayName: string;
  accessLayer: AccessLayer;
  platform?: Platform;
  backend: { entry: string; protocolVersion: number } | null;
  driver: { kind: DriverKind };
  profile: { schema: string } | null;
  capabilities: BridgeCapabilities;
  aliases: string[];
  conformance?: { harness: string };
}

export class ManifestError extends Error {}

export function parseManifest(raw: unknown, source = "manifest"): AdapterManifest {
  const record = expectRecord(raw, source);
  const id = expectString(record.id, `${source}.id`);
  if (!/^[a-z0-9][a-z0-9-]*$/.test(id)) {
    throw new ManifestError(`${source}.id must match lowercase letters, digits, and dashes`);
  }
  const manifestVersion = expectPositiveInt(
    record.manifestVersion ?? ADAPTER_MANIFEST_VERSION,
    `${source}.manifestVersion`,
  );
  if (manifestVersion !== ADAPTER_MANIFEST_VERSION) {
    throw new ManifestError(
      `${source}.manifestVersion must be ${ADAPTER_MANIFEST_VERSION} (got ${manifestVersion})`,
    );
  }
  const driverRaw = expectRecord(record.driver, `${source}.driver`);
  const driverKind = expectEnum(driverRaw.kind, DRIVER_KINDS, `${source}.driver.kind`);

  const backend = record.backend === undefined || record.backend === null
    ? null
    : parseBackend(record.backend, `${source}.backend`);
  const profile = record.profile === undefined || record.profile === null
    ? null
    : parseProfileRef(record.profile, `${source}.profile`);
  const capabilities = parseCapabilities(record.capabilities, `${source}.capabilities`);
  const aliases =
    record.aliases === undefined ? [] : expectStringArray(record.aliases, `${source}.aliases`);
  const conformance =
    record.conformance === undefined || record.conformance === null
      ? undefined
      : parseConformance(record.conformance, `${source}.conformance`);

  return {
    id,
    manifestVersion,
    displayName: optionalString(record.displayName, `${source}.displayName`, id),
    accessLayer: expectEnum(record.accessLayer, ACCESS_LAYERS, `${source}.accessLayer`),
    ...(record.platform === undefined
      ? {}
      : { platform: expectEnum(record.platform, PLATFORMS, `${source}.platform`) }),
    backend,
    driver: { kind: driverKind },
    profile,
    capabilities,
    aliases,
    ...(conformance ? { conformance } : {}),
  };
}

export async function loadManifest(path: string): Promise<AdapterManifest> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    throw new ManifestError(`cannot read manifest ${path}: ${errorMessage(error)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new ManifestError(`invalid JSON in manifest ${path}: ${errorMessage(error)}`);
  }
  return parseManifest(parsed, path);
}

function parseBackend(value: unknown, field: string): { entry: string; protocolVersion: number } {
  const record = expectRecord(value, field);
  return {
    entry: expectString(record.entry, `${field}.entry`),
    protocolVersion: expectPositiveInt(
      record.protocolVersion ?? 1,
      `${field}.protocolVersion`,
    ),
  };
}

function parseProfileRef(value: unknown, field: string): { schema: string } {
  const record = expectRecord(value, field);
  return { schema: expectString(record.schema, `${field}.schema`) };
}

function parseConformance(value: unknown, field: string): { harness: string } {
  const record = expectRecord(value, field);
  return { harness: expectString(record.harness, `${field}.harness`) };
}

function parseCapabilities(value: unknown, field: string): BridgeCapabilities {
  if (value === undefined) return { ...DEFAULT_BRIDGE_CAPABILITIES };
  const record = expectRecord(value, field);
  return {
    approvals:
      record.approvals === undefined
        ? DEFAULT_BRIDGE_CAPABILITIES.approvals
        : expectEnum(record.approvals, ["text", "none"], `${field}.approvals`),
    media: optionalBoolean(record.media, `${field}.media`, DEFAULT_BRIDGE_CAPABILITIES.media),
    stableConversationIds: optionalBoolean(
      record.stableConversationIds,
      `${field}.stableConversationIds`,
      DEFAULT_BRIDGE_CAPABILITIES.stableConversationIds,
    ),
  };
}

function expectRecord(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ManifestError(`${field} must be an object`);
  }
  return value as Record<string, unknown>;
}

function expectString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new ManifestError(`${field} must be a non-empty string`);
  }
  return value;
}

function optionalString(value: unknown, field: string, fallback: string): string {
  if (value === undefined) return fallback;
  return expectString(value, field);
}

function expectStringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === "string")) {
    throw new ManifestError(`${field} must be an array of strings`);
  }
  return [...value];
}

function expectPositiveInt(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) {
    throw new ManifestError(`${field} must be a positive integer`);
  }
  return value;
}

function optionalBoolean(value: unknown, field: string, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") {
    throw new ManifestError(`${field} must be a boolean`);
  }
  return value;
}

function expectEnum<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new ManifestError(`${field} must be one of: ${allowed.join(", ")}`);
  }
  return value as T;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
