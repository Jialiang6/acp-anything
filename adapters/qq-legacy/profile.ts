import { readFile } from "node:fs/promises";

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface QqLegacyProfile {
  version: string;
  processName: string;
  mainWindowTitle: string;
  chatWindowClassName: string;
  minChatWidth: number;
  minChatHeight: number;
  regions: {
    messages: Rect;
    input: Rect;
  };
  /**
   * Physical pixels of the session sidebar added when QQ merges chats into one
   * window (title suffix like "等2个会话"). Region coordinates stay relative to
   * the chat pane; the backend shifts them by this width for merged windows.
   */
  multiSessionSidebarWidth: number;
  /** Conversation ids (chat window titles) treated as private chats. */
  dmConversations: string[];
  ignorePatterns: string[];
  pollIntervalMs: number;
  approvalTimeoutMs: number;
  lineJoinGapPx: number;
  ocrLanguage: string;
}

export class ProfileError extends Error {}

export function parseProfile(raw: unknown): QqLegacyProfile {
  const record = expectRecord(raw, "profile");
  const regions = expectRecord(record.regions, "profile.regions");
  return {
    version: optionalString(record.version, "profile.version", "unknown"),
    processName: optionalString(record.processName, "profile.processName", "QQ"),
    mainWindowTitle: optionalString(record.mainWindowTitle, "profile.mainWindowTitle", "QQ"),
    chatWindowClassName: optionalString(
      record.chatWindowClassName,
      "profile.chatWindowClassName",
      "TXGuiFoundation",
    ),
    minChatWidth: optionalPositiveNumber(record.minChatWidth, "profile.minChatWidth", 400),
    minChatHeight: optionalPositiveNumber(record.minChatHeight, "profile.minChatHeight", 300),
    regions: {
      messages: parseRect(regions.messages, "profile.regions.messages"),
      input: parseRect(regions.input, "profile.regions.input"),
    },
    multiSessionSidebarWidth: optionalNonNegativeNumber(
      record.multiSessionSidebarWidth,
      "profile.multiSessionSidebarWidth",
      0,
    ),
    dmConversations:
      record.dmConversations === undefined
        ? []
        : expectStringArray(record.dmConversations, "profile.dmConversations"),
    ignorePatterns:
      record.ignorePatterns === undefined
        ? []
        : expectStringArray(record.ignorePatterns, "profile.ignorePatterns"),
    pollIntervalMs: optionalPositiveNumber(record.pollIntervalMs, "profile.pollIntervalMs", 1500),
    approvalTimeoutMs: optionalPositiveNumber(
      record.approvalTimeoutMs,
      "profile.approvalTimeoutMs",
      120_000,
    ),
    lineJoinGapPx: optionalNonNegativeNumber(record.lineJoinGapPx, "profile.lineJoinGapPx", 14),
    ocrLanguage: optionalString(record.ocrLanguage, "profile.ocrLanguage", "zh-Hans"),
  };
}

export async function loadProfile(profilePath: string): Promise<QqLegacyProfile> {
  let raw: string;
  try {
    raw = await readFile(profilePath, "utf8");
  } catch (error) {
    throw new ProfileError(`cannot read profile ${profilePath}: ${errorMessage(error)}`);
  }
  try {
    return parseProfile(JSON.parse(raw));
  } catch (error) {
    throw new ProfileError(`invalid profile ${profilePath}: ${errorMessage(error)}`);
  }
}

function parseRect(value: unknown, field: string): Rect {
  const record = expectRecord(value, field);
  return {
    x: expectNumber(record.x, `${field}.x`),
    y: expectNumber(record.y, `${field}.y`),
    w: expectPositiveNumber(record.w, `${field}.w`),
    h: expectPositiveNumber(record.h, `${field}.h`),
  };
}

function expectRecord(value: unknown, field: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ProfileError(`${field} must be an object`);
  }
  return value as Record<string, unknown>;
}

function expectNumber(value: unknown, field: string): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new ProfileError(`${field} must be a number`);
  }
  return value;
}

function expectPositiveNumber(value: unknown, field: string): number {
  const number = expectNumber(value, field);
  if (number <= 0) throw new ProfileError(`${field} must be positive`);
  return number;
}

function optionalPositiveNumber(value: unknown, field: string, fallback: number): number {
  if (value === undefined) return fallback;
  return expectPositiveNumber(value, field);
}

function optionalNonNegativeNumber(value: unknown, field: string, fallback: number): number {
  if (value === undefined) return fallback;
  const number = expectNumber(value, field);
  if (number < 0) throw new ProfileError(`${field} must be non-negative`);
  return number;
}

function optionalString(value: unknown, field: string, fallback: string): string {
  if (value === undefined) return fallback;
  if (typeof value !== "string" || value.length === 0) {
    throw new ProfileError(`${field} must be a non-empty string`);
  }
  return value;
}

function expectStringArray(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || !value.every((entry) => typeof entry === "string")) {
    throw new ProfileError(`${field} must be an array of strings`);
  }
  return [...value];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
