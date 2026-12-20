import type { BridgeBackend } from "../../bridge/protocol/backend.ts";
import type { BridgeCapabilities } from "../../bridge/protocol/protocol.ts";
import type { ApprovalPrompt, Conversation, Message } from "../../src/core/types.ts";

export interface SimLocalBackendOptions {
  appUrl: string;
  pollIntervalMs?: number;
  approvalTimeoutMs?: number;
}

interface ApprovalWaiter {
  convId: string;
  prompt: ApprovalPrompt;
  resolve: (optionId: string | null) => void;
  timer: NodeJS.Timeout;
}

/**
 * Bridge backend for the loopback simulated chat app (sim/app.ts). Used to
 * prove the adapter onboarding path without touching a real service.
 */
export class SimLocalBackend implements BridgeBackend {
  readonly backendId = "sim-local";
  readonly manifestVersion = 1;
  readonly capabilities: BridgeCapabilities = {
    approvals: "text",
    media: false,
    stableConversationIds: true,
  };
  private readonly appUrl: string;
  private readonly pollIntervalMs: number;
  private readonly approvalTimeoutMs: number;
  private readonly cursors = new Map<string, string>();
  private readonly initialized = new Set<string>();
  private readonly waiters: ApprovalWaiter[] = [];
  private onEvent: ((message: Message) => void) | null = null;
  private pollTimer: NodeJS.Timeout | null = null;
  private polling = false;

  constructor(options: SimLocalBackendOptions) {
    this.appUrl = options.appUrl.replace(/\/+$/, "");
    this.pollIntervalMs = options.pollIntervalMs ?? 100;
    this.approvalTimeoutMs = options.approvalTimeoutMs ?? 120_000;
  }

  async start(onEvent: (message: Message) => void): Promise<void> {
    this.onEvent = onEvent;
    await this.baseline();
    this.pollTimer = setInterval(() => {
      void this.poll();
    }, this.pollIntervalMs);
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

  async listConversations(): Promise<Conversation[]> {
    return this.fetchJson<Conversation[]>("/conversations");
  }

  async readMessages(convId: string, since?: string): Promise<Message[]> {
    return this.fetchMessages(convId, since);
  }

  async sendMessage(convId: string, text: string): Promise<{ id: string }> {
    const result = await this.fetchJson<{ id: string }>(
      `/conversations/${encodeURIComponent(convId)}/messages`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text }),
      },
    );
    return { id: result.id };
  }

  async requestApproval(convId: string, prompt: ApprovalPrompt): Promise<string | null> {
    await this.sendMessage(convId, formatApprovalPrompt(prompt));
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        resolve(null);
      }, this.approvalTimeoutMs);
      timer.unref?.();
      const waiter: ApprovalWaiter = { convId, prompt, resolve, timer };
      this.waiters.push(waiter);
    });
  }

  private async baseline(): Promise<void> {
    const conversations = await this.fetchJson<Conversation[]>("/conversations");
    for (const conversation of conversations) {
      if (this.initialized.has(conversation.id)) continue;
      const messages = await this.fetchMessages(conversation.id);
      this.initialized.add(conversation.id);
      this.cursors.set(conversation.id, messages[messages.length - 1]?.id ?? "");
    }
  }

  private async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      const conversations = await this.fetchJson<Conversation[]>("/conversations");
      for (const conversation of conversations) {
        if (!this.initialized.has(conversation.id)) {
          const all = await this.fetchMessages(conversation.id);
          this.initialized.add(conversation.id);
          this.cursors.set(conversation.id, all[all.length - 1]?.id ?? "");
          continue;
        }
        const cursor = this.cursors.get(conversation.id) ?? "";
        const messages = await this.fetchMessages(conversation.id, cursor || undefined);
        if (messages.length === 0) continue;
        const last = messages[messages.length - 1];
        if (last) this.cursors.set(conversation.id, last.id);
        for (const message of messages) {
          if (message.sender !== "other") continue;
          const waiterIndex = this.waiters.findIndex(
            (waiter) => waiter.convId === conversation.id,
          );
          if (waiterIndex >= 0) {
            const waiter = this.waiters[waiterIndex];
            if (!waiter) continue;
            this.waiters.splice(waiterIndex, 1);
            clearTimeout(waiter.timer);
            const selected = parseApprovalReply(message.text, waiter.prompt);
            waiter.resolve(
              typeof selected === "string" && selected !== "invalid" ? selected : null,
            );
            continue;
          }
          this.onEvent?.(message);
        }
      }
    } catch (error) {
      process.stderr.write(
        `[sim-local] poll failed: ${error instanceof Error ? error.message : String(error)}\n`,
      );
    } finally {
      this.polling = false;
    }
  }

  private async fetchMessages(convId: string, since?: string): Promise<Message[]> {
    const query = since === undefined ? "" : `?since=${encodeURIComponent(since)}`;
    return this.fetchJson<Message[]>(
      `/conversations/${encodeURIComponent(convId)}/messages${query}`,
    );
  }

  private async fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
    let response: Response;
    try {
      response = await fetch(`${this.appUrl}${path}`, init);
    } catch (error) {
      throw new Error(
        `sim app unreachable at ${this.appUrl}: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
    if (!response.ok) {
      throw new Error(`sim app HTTP ${response.status} for ${path}`);
    }
    return (await response.json()) as T;
  }
}

export function formatApprovalPrompt(prompt: ApprovalPrompt): string {
  const lines = [`Approval requested: ${prompt.title}`];
  if (prompt.detail) lines.push(prompt.detail);
  prompt.options.forEach((option, index) => {
    lines.push(`${index + 1}. ${option.label}`);
  });
  lines.push("Reply with the option number, or 0 to cancel");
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
