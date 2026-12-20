import { randomBytes } from "node:crypto";
import { unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { BridgeCapabilities } from "../../bridge/protocol/protocol.ts";
import type { BridgeBackend } from "../../bridge/protocol/backend.ts";
import type { ApprovalPrompt, Message } from "../../src/core/types.ts";
import {
  buildApprovalMessage,
  conversationFromWindow,
  conversationTitleFromWindowTitle,
  diffNewMessages,
  findAppendOverlap,
  inputPoint,
  parseApprovalReply,
  parseEnumWindowsOutput,
  parseOcrJson,
  parseOcrMessages,
  selectChatWindows,
  windowContentOffsetX,
  type WindowInfo,
} from "./parse.ts";
import type { QqLegacyProfile } from "./profile.ts";
import { runPowerShellScript, type PowerShellOptions } from "./ps.ts";

export type PowerShellRunner = (
  script: string,
  args: string[],
  options?: PowerShellOptions,
) => Promise<string>;

export interface QqLegacyBackendOptions {
  runPowerShell?: PowerShellRunner;
}

interface ApprovalWaiter {
  convId: string;
  prompt: ApprovalPrompt;
  resolve: (optionId: string | null) => void;
  timer: NodeJS.Timeout;
}

/**
 * Screenshot + OCR + input-simulation backend for the legacy (non-Electron)
 * QQ Windows client. Legacy QQ exposes no UI Automation tree and no remote
 * debugging port, so the bridge works from the rendered pixels of chat windows.
 */
export class QqLegacyBackend implements BridgeBackend {
  readonly backendId = "qq-legacy";
  readonly manifestVersion = 1;
  readonly capabilities: BridgeCapabilities = {
    approvals: "text",
    media: false,
    stableConversationIds: false,
  };
  private readonly profile: QqLegacyProfile;
  private readonly runner: PowerShellRunner;
  private readonly lastMessages = new Map<string, Message[]>();
  private readonly waiters: ApprovalWaiter[] = [];
  private readonly capturedWindows = new Map<string, WindowInfo>();
  private onEvent: ((message: Message) => void) | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private polling = false;
  private sentSeq = 0;

  constructor(profile: QqLegacyProfile, options: QqLegacyBackendOptions = {}) {
    this.profile = profile;
    this.runner = options.runPowerShell ?? runPowerShellScript;
  }

  async start(onEvent: (message: Message) => void): Promise<void> {
    this.onEvent = onEvent;
    await this.poll();
    this.pollTimer = setInterval(() => {
      void this.poll();
    }, this.profile.pollIntervalMs);
    this.pollTimer.unref?.();
  }

  async stop(): Promise<void> {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    for (const waiter of this.waiters.splice(0)) {
      clearTimeout(waiter.timer);
      waiter.resolve(null);
    }
    this.onEvent = null;
  }

  async listConversations() {
    const windows = await this.chatWindows();
    return windows.map((window) => conversationFromWindow(window, this.profile));
  }

  async readMessages(convId: string, since?: string): Promise<Message[]> {
    const window = await this.findWindow(convId);
    if (!window) return [];
    const messages = await this.captureMessages(window, convId);
    if (since === undefined) return messages;
    const index = messages.findIndex((message) => message.id === since);
    return index < 0 ? [] : messages.slice(index + 1);
  }

  async sendMessage(convId: string, text: string): Promise<{ id: string }> {
    const window = await this.findWindow(convId);
    if (!window) {
      throw new Error(`QQ chat window not found for conversation: ${convId}`);
    }
    const point = inputPoint(window, this.profile);
    await this.runner(
      "input.ps1",
      [
        "-Action",
        "send",
        "-Hwnd",
        String(window.hwnd),
        "-X",
        String(point.x),
        "-Y",
        String(point.y),
        "-Text",
        text,
      ],
      { sta: true, timeoutMs: 20_000 },
    );
    return { id: `qq-sent-${++this.sentSeq}` };
  }

  requestApproval(convId: string, prompt: ApprovalPrompt): Promise<string | null> {
    return this.sendApprovalPrompt(convId, prompt);
  }

  async pollOnce(): Promise<void> {
    await this.poll();
  }

  private async sendApprovalPrompt(
    convId: string,
    prompt: ApprovalPrompt,
  ): Promise<string | null> {
    await this.sendMessage(convId, buildApprovalMessage(prompt));
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        resolve(null);
      }, this.profile.approvalTimeoutMs);
      timer.unref?.();
      const waiter: ApprovalWaiter = { convId, prompt, resolve, timer };
      this.waiters.push(waiter);
    });
  }

  private async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      const windows = await this.chatWindows();
      const currentTitles = new Set(
        windows.map((window) => conversationTitleFromWindowTitle(window.title)),
      );
      for (const title of [...this.capturedWindows.keys()]) {
        if (!currentTitles.has(title)) {
          this.capturedWindows.delete(title);
          this.lastMessages.delete(title);
        }
      }
      for (const window of windows) {
        const conversationId = conversationTitleFromWindowTitle(window.title);
        this.capturedWindows.set(conversationId, window);
        const messages = await this.captureMessages(window, conversationId);
        const previous = this.lastMessages.get(conversationId);
        if (!previous) {
          this.lastMessages.set(conversationId, messages);
          continue;
        }
        if (messages.length === 0) {
          // Transient OCR miss: keep the baseline so recovery cannot re-emit history.
          continue;
        }
        const overlap = findAppendOverlap(previous, messages);
        const fresh = diffNewMessages(previous, messages);
        if (fresh.length > 0 || overlap === previous.length) {
          this.lastMessages.set(conversationId, messages);
        }
        for (const message of fresh) {
          if (message.sender !== "other") continue;
          const waiterIndex = this.waiters.findIndex(
            (waiter) => waiter.convId === conversationId,
          );
          if (waiterIndex >= 0) {
            const waiter = this.waiters[waiterIndex];
            if (!waiter) continue;
            this.waiters.splice(waiterIndex, 1);
            clearTimeout(waiter.timer);
            const selected = parseApprovalReply(message.text, waiter.prompt);
            waiter.resolve(typeof selected === "string" && selected !== "invalid" ? selected : null);
            continue;
          }
          this.onEvent?.(message);
        }
      }
    } catch (error) {
      process.stderr.write(
        `[qq-legacy] poll failed: ${error instanceof Error ? error.message : String(error)}\n`,
      );
    } finally {
      this.polling = false;
    }
  }

  private async chatWindows(): Promise<WindowInfo[]> {
    const output = await this.runner("enum-windows.ps1", [
      "-ProcessName",
      this.profile.processName,
    ]);
    return selectChatWindows(parseEnumWindowsOutput(output), this.profile);
  }

  private async findWindow(convId: string): Promise<WindowInfo | null> {
    const cached = this.capturedWindows.get(convId);
    if (cached) {
      const windows = await this.chatWindows();
      const fresh =
        windows.find((window) => conversationTitleFromWindowTitle(window.title) === convId) ??
        null;
      if (fresh) this.capturedWindows.set(convId, fresh);
      else this.capturedWindows.delete(convId);
      return fresh;
    }
    const windows = await this.chatWindows();
    const found =
      windows.find((window) => conversationTitleFromWindowTitle(window.title) === convId) ?? null;
    if (found) this.capturedWindows.set(convId, found);
    return found;
  }

  private async captureMessages(window: WindowInfo, convId: string): Promise<Message[]> {
    const imagePath = join(
      tmpdir(),
      `acp-qq-${process.pid}-${Date.now()}-${randomBytes(3).toString("hex")}.png`,
    );
    try {
      await this.runner(
        "capture-window.ps1",
        ["-Hwnd", String(window.hwnd), "-OutFile", imagePath, "-PrintWindow"],
        { timeoutMs: 15_000 },
      );
      const ocrOutput = await this.runner(
        "ocr.ps1",
        ["-ImagePath", imagePath, "-Language", this.profile.ocrLanguage, "-Json"],
        { timeoutMs: 30_000 },
      );
      const lines = parseOcrJson(ocrOutput);
      const offsetX = windowContentOffsetX(window, this.profile);
      const paneLines =
        offsetX > 0 ? lines.map((line) => ({ ...line, x: line.x - offsetX })) : lines;
      return parseOcrMessages(paneLines, this.profile, convId);
    } finally {
      await unlink(imagePath).catch(() => {});
    }
  }
}
