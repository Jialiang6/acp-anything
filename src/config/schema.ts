import { readFile } from "node:fs/promises";
import path from "node:path";
import type { TriggerPolicy } from "../core/trigger.ts";
import type { Conversation } from "../core/types.ts";
import { APPROVAL_PRESENTER_NAMES } from "../acp/capabilities/permission-presenter.ts";
import {
  availableTargetIds,
  resolveTargetDescriptor,
} from "../targets/registry.ts";

export interface AgentConfig {
  command: string;
  args: string[];
  env?: Record<string, string>;
  cwd?: string;
  dedupeReplayedChunk: boolean;
  updateTransform?: string;
}

export interface TargetConfig {
  driver: string;
  options: Record<string, unknown>;
}

export interface RuntimeAiConfig {
  enabled: boolean;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
}

export interface AdapterConfig {
  agent: AgentConfig;
  workspace: { root: string };
  stateFile: string;
  trigger: TriggerPolicy;
  permission: { timeoutMs: number; allowGroupApprovals: boolean; presenter?: string };
  output: { chunkChars: number; queueLimit: number };
  target: TargetConfig;
  runtimeAi: RuntimeAiConfig;
}

export class ConfigError extends Error {}

export function parseConfig(raw: unknown, baseDir: string): AdapterConfig {
  const root = expectRecord(raw, "config");

  const agentRaw = expectRecord(root.agent, "agent");
  const command = expectString(agentRaw.command, "agent.command");
  const args = agentRaw.args === undefined ? [] : expectStringArray(agentRaw.args, "agent.args");
  const env = agentRaw.env === undefined ? undefined : expectStringRecord(agentRaw.env, "agent.env");
  const agentCwd =
    agentRaw.cwd === undefined ? undefined : resolvePath(expectString(agentRaw.cwd, "agent.cwd"), baseDir);
  const dedupeReplayedChunk = optionalBoolean(
    agentRaw.dedupeReplayedChunk,
    "agent.dedupeReplayedChunk",
    false,
  );
  const configuredTransform =
    agentRaw.updateTransform === undefined
      ? undefined
      : expectString(agentRaw.updateTransform, "agent.updateTransform");
  const updateTransform =
    configuredTransform ?? (dedupeReplayedChunk ? "saluzi-replay" : undefined);

  const workspaceRaw = expectRecord(root.workspace, "workspace");
  const workspaceRoot = resolvePath(expectString(workspaceRaw.root, "workspace.root"), baseDir);

  const stateFile = resolvePath(
    root.stateFile === undefined ? "state/sessions.json" : expectString(root.stateFile, "stateFile"),
    baseDir,
  );

  const triggerRaw = expectRecord(root.trigger, "trigger");
  const trigger: TriggerPolicy = {
    conversations: expectStringArray(triggerRaw.conversations, "trigger.conversations"),
    groupMode: optionalEnum(triggerRaw.groupMode, ["disabled", "mention"], "trigger.groupMode"),
    mentionPrefixes:
      triggerRaw.mentionPrefixes === undefined
        ? undefined
        : expectStringArray(triggerRaw.mentionPrefixes, "trigger.mentionPrefixes"),
  };

  const permissionRaw = root.permission === undefined ? {} : expectRecord(root.permission, "permission");
  const presenter =
    permissionRaw.presenter === undefined
      ? undefined
      : expectEnum(
          permissionRaw.presenter,
          APPROVAL_PRESENTER_NAMES,
          "permission.presenter",
        );
  const permission = {
    timeoutMs: optionalPositiveInt(permissionRaw.timeoutMs, "permission.timeoutMs", 120_000),
    allowGroupApprovals: optionalBoolean(
      permissionRaw.allowGroupApprovals,
      "permission.allowGroupApprovals",
      false,
    ),
    ...(presenter ? { presenter } : {}),
  };

  const outputRaw = root.output === undefined ? {} : expectRecord(root.output, "output");
  const output = {
    chunkChars: optionalPositiveInt(outputRaw.chunkChars, "output.chunkChars", 1500),
    queueLimit: optionalPositiveInt(outputRaw.queueLimit, "output.queueLimit", 20),
  };

  const target = parseTarget(expectRecord(root.target, "target"));
  const runtimeAi = parseRuntimeAi(root.runtimeAi);

  return {
    agent: {
      command,
      args,
      ...(env ? { env } : {}),
      ...(agentCwd ? { cwd: agentCwd } : {}),
      dedupeReplayedChunk,
      ...(updateTransform ? { updateTransform } : {}),
    },
    workspace: { root: workspaceRoot },
    stateFile,
    trigger,
    permission,
    output,
    target,
    runtimeAi,
  };
}

export async function loadConfig(configPath: string): Promise<AdapterConfig> {
  const absolute = path.resolve(configPath);
  let raw: string;
  try {
    raw = await readFile(absolute, "utf8");
  } catch (error) {
    throw new ConfigError(`cannot read config ${absolute}: ${errorMessage(error)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new ConfigError(`invalid JSON in ${absolute}: ${errorMessage(error)}`);
  }
  return parseConfig(parsed, path.dirname(absolute));
}

function parseTarget(raw: Record<string, unknown>): TargetConfig {
  const requestedDriver = expectString(raw.driver, "target.driver");
  const descriptor = resolveTargetDescriptor(requestedDriver);
  if (!descriptor) {
    throw new ConfigError(
      `target.driver must be one of: ${availableTargetIds().join(", ")} (got "${requestedDriver}")`,
    );
  }

  const options =
    raw.options === undefined
      ? withoutDriver(raw)
      : expectRecord(raw.options, "target.options");

  if (descriptor.id === "mock") {
    return { driver: "mock", options: { conversations: parseMockConversations(options) } };
  }

  switch (descriptor.driver) {
    case "bridge-ws":
      return { driver: descriptor.id, options: { bridge: parseBridgeOptions(options) } };
    default:
      throw new ConfigError(
        `unsupported driver kind "${descriptor.driver}" for target "${descriptor.id}"`,
      );
  }
}

function parseMockConversations(options: Record<string, unknown>): Conversation[] {
  const conversationsRaw = options.conversations;
  if (!Array.isArray(conversationsRaw)) {
    throw new ConfigError("target.conversations must be an array for the mock driver");
  }
  return conversationsRaw.map((entry, index) => {
    const record = expectRecord(entry, `target.conversations[${index}]`);
    const kind = expectEnum(record.kind, ["dm", "group"], `target.conversations[${index}].kind`);
    return {
      id: expectString(record.id, `target.conversations[${index}].id`),
      title: expectString(record.title, `target.conversations[${index}].title`),
      kind,
    } satisfies Conversation;
  });
}

function parseBridgeOptions(options: Record<string, unknown>): { url: string; token?: string } {
  const bridge = expectRecord(options.bridge, "target.bridge");
  return {
    url: expectString(bridge.url, "target.bridge.url"),
    ...(bridge.token === undefined
      ? {}
      : { token: expectString(bridge.token, "target.bridge.token") }),
  };
}

function withoutDriver(raw: Record<string, unknown>): Record<string, unknown> {
  const rest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (key !== "driver") rest[key] = value;
  }
  return rest;
}

function parseRuntimeAi(raw: unknown): RuntimeAiConfig {
  if (raw === undefined) return { enabled: false };
  const record = expectRecord(raw, "runtimeAi");
  const enabled = optionalBoolean(record.enabled, "runtimeAi.enabled", false);
  const baseUrl = record.baseUrl === undefined ? undefined : expectString(record.baseUrl, "runtimeAi.baseUrl");
  if (enabled && !baseUrl) {
    throw new ConfigError("runtimeAi.baseUrl is required when runtimeAi.enabled is true");
  }
  return {
    enabled,
    ...(baseUrl === undefined ? {} : { baseUrl }),
    ...(record.apiKey === undefined
      ? {}
      : { apiKey: expectString(record.apiKey, "runtimeAi.apiKey") }),
    ...(record.model === undefined
      ? {}
      : { model: expectString(record.model, "runtimeAi.model") }),
  };
}

function resolvePath(value: string, baseDir: string): string {
  return path.isAbsolute(value) ? value : path.resolve(baseDir, value);
}

function expectRecord(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ConfigError(`${field} must be an object`);
  }
  return value as Record<string, unknown>;
}

function expectString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new ConfigError(`${field} must be a non-empty string`);
  }
  return value;
}

function expectStringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === "string")) {
    throw new ConfigError(`${field} must be an array of strings`);
  }
  return [...value];
}

function expectStringRecord(value: unknown, field: string): Record<string, string> {
  const record = expectRecord(value, field);
  for (const [key, entry] of Object.entries(record)) {
    if (typeof entry !== "string") {
      throw new ConfigError(`${field}.${key} must be a string`);
    }
  }
  return { ...(record as Record<string, string>) };
}

function expectEnum<T extends string>(value: unknown, allowed: readonly T[], field: string): T {
  if (typeof value !== "string" || !allowed.includes(value as T)) {
    throw new ConfigError(`${field} must be one of: ${allowed.join(", ")}`);
  }
  return value as T;
}

function optionalEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  field: string,
): T | undefined {
  if (value === undefined) return undefined;
  return expectEnum(value, allowed, field);
}

function optionalBoolean(value: unknown, field: string, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  if (typeof value !== "boolean") throw new ConfigError(`${field} must be a boolean`);
  return value;
}

function optionalPositiveInt(value: unknown, field: string, fallback: number): number {
  if (value === undefined) return fallback;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1) {
    throw new ConfigError(`${field} must be a positive integer`);
  }
  return value;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
