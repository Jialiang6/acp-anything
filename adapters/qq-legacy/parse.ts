import { createHash } from "node:crypto";
import type { ApprovalPrompt, Conversation, Message } from "../../src/core/types.ts";
import type { QqLegacyProfile, Rect } from "./profile.ts";

export interface OcrLine {
  x: number;
  y: number;
  w: number;
  h: number;
  text: string;
}

export interface WindowInfo {
  hwnd: number;
  pid: number;
  visible: boolean;
  iconic: boolean;
  className: string;
  title: string;
  rect: Rect;
}

const MULTI_SESSION_TITLE = /^(.*)等\d+个会话$/;

function isMultiSessionTitle(title: string): boolean {
  return MULTI_SESSION_TITLE.test(title.trim());
}

export function conversationTitleFromWindowTitle(title: string): string {
  const match = title.trim().match(MULTI_SESSION_TITLE);
  const active = match?.[1]?.trim();
  return active ? active : title;
}

export function windowContentOffsetX(window: WindowInfo, profile: QqLegacyProfile): number {
  return isMultiSessionTitle(window.title) ? profile.multiSessionSidebarWidth : 0;
}

export function selectChatWindows(windows: WindowInfo[], profile: QqLegacyProfile): WindowInfo[] {
  return windows.filter((window) => {
    const title = conversationTitleFromWindowTitle(window.title);
    return (
      window.visible &&
      !window.iconic &&
      window.className === profile.chatWindowClassName &&
      title.length > 0 &&
      window.title !== profile.mainWindowTitle &&
      title !== profile.mainWindowTitle &&
      window.rect.w >= profile.minChatWidth &&
      window.rect.h >= profile.minChatHeight
    );
  });
}

export function conversationFromWindow(
  window: WindowInfo,
  profile: QqLegacyProfile,
): Conversation {
  const title = conversationTitleFromWindowTitle(window.title);
  return {
    id: title,
    kind: profile.dmConversations.includes(title) ? "dm" : "group",
    title,
  };
}

export function parseOcrMessages(
  lines: OcrLine[],
  profile: QqLegacyProfile,
  convId: string,
  now = Date.now(),
): Message[] {
  const { messages: region, input: inputRegion } = profile.regions;
  const matchers = profile.ignorePatterns.map((pattern) => new RegExp(pattern));
  const relevant = lines
    .map((line) => ({ ...line, text: line.text.trim() }))
    .filter((line) => line.text.length > 0)
    .filter((line) => !matchers.some((pattern) => pattern.test(line.text)))
    .filter((line) => {
      const cx = line.x + line.w / 2;
      const cy = line.y + line.h / 2;
      return inside(region, cx, cy) && !inside(inputRegion, cx, cy);
    })
    .sort((a, b) => a.y - b.y || a.x - b.x);

  interface Group {
    lines: OcrLine[];
    left: number;
    right: number;
    bottom: number;
  }
  const groups: Group[] = [];
  const joinXTolerancePx = 24;

  for (const line of relevant) {
    const previous = groups[groups.length - 1];
    if (
      previous &&
      Math.abs(line.x - previous.left) <= joinXTolerancePx &&
      line.y - previous.bottom <= profile.lineJoinGapPx
    ) {
      previous.lines.push(line);
      previous.left = Math.min(previous.left, line.x);
      previous.right = Math.max(previous.right, line.x + line.w);
      previous.bottom = Math.max(previous.bottom, line.y + line.h);
    } else {
      groups.push({
        lines: [line],
        left: line.x,
        right: line.x + line.w,
        bottom: line.y + line.h,
      });
    }
  }

  const regionRight = region.x + region.w;
  const result: Message[] = [];
  for (const group of groups) {
    const text = group.lines
      .map((line) => line.text)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (!text) continue;
    // QQ aligns own bubbles to the right of the pane and others to the left, so
    // compare margins instead of a fixed x threshold that breaks on wide bubbles.
    const leftGap = group.left - region.x;
    const rightGap = regionRight - group.right;
    const sender = rightGap < leftGap ? "user" : "other";
    result.push({
      id: messageId(convId, sender, text),
      convId,
      sender,
      text,
      ts: now,
    });
  }
  return result;
}

export function parseEnumWindowsOutput(output: string): WindowInfo[] {
  const windows: WindowInfo[] = [];
  for (const line of output.split(/\r?\n/)) {
    const match = line.match(
      /^hwnd=0x([0-9A-Fa-f]+) pid=(\d+) visible=(True|False) iconic=(True|False) class=\[(.*?)\] rect=(-?\d+),(-?\d+),(\d+),(\d+) title=\[(.*)\]$/,
    );
    if (!match) continue;
    windows.push({
      hwnd: Number.parseInt(match[1] ?? "0", 16),
      pid: Number.parseInt(match[2] ?? "0", 10),
      visible: match[3] === "True",
      iconic: match[4] === "True",
      className: match[5] ?? "",
      rect: {
        x: Number.parseInt(match[6] ?? "0", 10),
        y: Number.parseInt(match[7] ?? "0", 10),
        w: Number.parseInt(match[8] ?? "0", 10),
        h: Number.parseInt(match[9] ?? "0", 10),
      },
      title: match[10] ?? "",
    });
  }
  return windows;
}

export function parseOcrJson(output: string): OcrLine[] {
  const trimmed = output.trim();
  if (!trimmed) return [];
  const parsed: unknown = JSON.parse(trimmed);
  const entries = Array.isArray(parsed) ? parsed : [parsed];
  const lines: OcrLine[] = [];
  for (const entry of entries) {
    if (typeof entry !== "object" || entry === null) continue;
    const record = entry as Record<string, unknown>;
    if (
      typeof record.x === "number" &&
      typeof record.y === "number" &&
      typeof record.w === "number" &&
      typeof record.h === "number" &&
      typeof record.text === "string"
    ) {
      lines.push({ x: record.x, y: record.y, w: record.w, h: record.h, text: record.text });
    }
  }
  return lines;
}

export function findAppendOverlap(previous: Message[], current: Message[]): number {
  const maxOverlap = Math.min(previous.length, current.length);
  for (let overlap = maxOverlap; overlap >= 1; overlap -= 1) {
    let matches = true;
    for (let index = 0; index < overlap; index += 1) {
      const old = previous[previous.length - overlap + index];
      const next = current[index];
      if (!old || !next || old.sender !== next.sender || old.text !== next.text) {
        matches = false;
        break;
      }
    }
    if (matches) return overlap;
  }
  return 0;
}

/**
 * Returns messages appended to a chat log since the previous capture.
 * Aligns the longest suffix of `previous` with a prefix of `current` so
 * repeated identical texts (e.g. two `1` approval replies) are still detected.
 */
export function diffNewMessages(previous: Message[], current: Message[]): Message[] {
  if (current.length === 0) return [];
  const overlap = findAppendOverlap(previous, current);
  if (overlap > 0) return current.slice(overlap);
  return current.filter(
    (message) =>
      !previous.some(
        (old) => old.sender === message.sender && old.text === message.text,
      ),
  );
}

export function buildApprovalMessage(prompt: ApprovalPrompt): string {
  const lines = [`[ACP 权限请求] ${prompt.title}`];
  if (prompt.detail) lines.push(prompt.detail);
  lines.push(prompt.options.map((option) => option.label).join("\n"));
  lines.push("回复对应编号确认，回复 0 取消");
  return lines.join("\n");
}

export function parseApprovalReply(
  text: string,
  prompt: ApprovalPrompt,
): string | null | "invalid" {
  const match = text.trim().match(/^(\d+)/);
  if (!match) return "invalid";
  const index = Number.parseInt(match[1] ?? "", 10);
  if (index === 0) return null;
  const option = prompt.options[index - 1];
  return option ? option.id : "invalid";
}

export function inputPoint(window: WindowInfo, profile: QqLegacyProfile): { x: number; y: number } {
  const region = profile.regions.input;
  return {
    x: Math.round(
      window.rect.x + windowContentOffsetX(window, profile) + region.x + region.w / 2,
    ),
    y: Math.round(window.rect.y + region.y + region.h / 2),
  };
}

function inside(rect: Rect, x: number, y: number): boolean {
  return x >= rect.x && x < rect.x + rect.w && y >= rect.y && y < rect.y + rect.h;
}

function messageId(convId: string, sender: string, text: string): string {
  const hash = createHash("sha1").update(`${sender}\u0000${text}`).digest("hex").slice(0, 12);
  return `${convId}:${sender}:${hash}`;
}
