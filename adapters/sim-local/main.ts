import type {
  BridgeBackend,
  BridgeBackendFactoryOptions,
} from "../../bridge/protocol/backend.ts";
import { SimLocalBackend } from "./backend.ts";

export async function createBridgeBackend(
  options: BridgeBackendFactoryOptions,
): Promise<BridgeBackend> {
  const appUrl =
    options.flags["app-url"] ??
    options.flags["sim-url"] ??
    process.env.SIM_APP_URL ??
    "http://127.0.0.1:9225";
  const pollIntervalMs = parseIntFlag(options.flags["poll-interval-ms"], 100);
  const approvalTimeoutMs = parseIntFlag(options.flags["approval-timeout-ms"], 120_000);
  return new SimLocalBackend({ appUrl, pollIntervalMs, approvalTimeoutMs });
}

function parseIntFlag(value: string | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  const parsed = Number.parseInt(value, 10);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`invalid positive integer flag: ${value}`);
  }
  return parsed;
}
