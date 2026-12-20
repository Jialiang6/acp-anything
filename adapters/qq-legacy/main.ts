import type {
  BridgeBackend,
  BridgeBackendFactoryOptions,
} from "../../bridge/protocol/backend.ts";
import { loadProfile, parseProfile } from "./profile.ts";
import { QqLegacyBackend } from "./qq-legacy.ts";

export function validateProfile(raw: unknown): void {
  parseProfile(raw);
}

export async function createBridgeBackend(
  options: BridgeBackendFactoryOptions,
): Promise<BridgeBackend> {
  if (!options.profilePath) {
    throw new Error("qq-legacy backend requires --profile <profile.json>");
  }
  const profile = await loadProfile(options.profilePath);
  return new QqLegacyBackend(profile);
}
