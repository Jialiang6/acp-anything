import type { TargetDriver } from "../core/driver.ts";
import type { ApprovalPrompt, Conversation, Message, Sender } from "../core/types.ts";

interface PendingApproval {
  prompt: ApprovalPrompt;
  resolve: (optionId: string | null) => void;
}

export interface MockDriverOptions {
  echoSentAs?: Sender | null;
  onSend?: (convId: string, text: string) => void;
}

export class MockDriver implements TargetDriver {
  private readonly conversations = new Map<string, Conversation>();
  private readonly messages = new Map<string, Message[]>();
  private readonly listeners = new Set<(message: Message) => void>();
  private readonly approvals = new Map<string, PendingApproval[]>();
  private seq = 0;
  private readonly options: MockDriverOptions;
  readonly sent: Array<{ convId: string; text: string; id: string }> = [];

  constructor(conversations: Conversation[], options: MockDriverOptions = {}) {
    this.options = options;
    for (const conversation of conversations) {
      this.conversations.set(conversation.id, conversation);
      this.messages.set(conversation.id, []);
    }
  }

  async listConversations(): Promise<Conversation[]> {
    return [...this.conversations.values()];
  }

  async readMessages(convId: string, since?: string): Promise<Message[]> {
    const messages = this.messages.get(convId) ?? [];
    if (since === undefined) return [...messages];
    const index = messages.findIndex((message) => message.id === since);
    return index < 0 ? [] : messages.slice(index + 1);
  }

  async sendMessage(convId: string, text: string): Promise<{ id: string }> {
    if (!this.conversations.has(convId)) {
      throw new Error(`unknown conversation: ${convId}`);
    }
    const id = `sent-${++this.seq}`;
    const message: Message = { id, convId, sender: "agent", text, ts: Date.now() };
    this.messages.get(convId)?.push(message);
    this.sent.push({ convId, text, id });
    this.options.onSend?.(convId, text);

    const echoAs = this.options.echoSentAs;
    if (echoAs) {
      this.emit({ ...message, id: `${id}-echo`, sender: echoAs });
    }
    return { id };
  }

  onMessage(callback: (message: Message) => void): () => void {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  }

  requestApproval(convId: string, prompt: ApprovalPrompt): Promise<string | null> {
    return new Promise((resolve) => {
      const queue = this.approvals.get(convId) ?? [];
      queue.push({ prompt, resolve });
      this.approvals.set(convId, queue);
    });
  }

  async dispose(): Promise<void> {
    this.listeners.clear();
  }

  inject(input: {
    convId: string;
    text: string;
    sender?: Sender;
    id?: string;
  }): Message {
    const message: Message = {
      id: input.id ?? `in-${++this.seq}`,
      convId: input.convId,
      sender: input.sender ?? "other",
      text: input.text,
      ts: Date.now(),
    };
    this.messages.get(input.convId)?.push(message);
    this.emit(message);
    return message;
  }

  pendingPrompts(convId: string): ApprovalPrompt[] {
    return (this.approvals.get(convId) ?? []).map((entry) => entry.prompt);
  }

  replyApproval(convId: string, optionId: string | null): boolean {
    const queue = this.approvals.get(convId);
    const entry = queue?.shift();
    if (!entry) return false;
    entry.resolve(optionId);
    return true;
  }

  private emit(message: Message): void {
    for (const listener of this.listeners) listener(message);
  }
}

export async function waitFor<T>(
  probe: () => T | undefined | null | false,
  label: string,
  timeoutMs = 3000,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = probe();
    if (value) return value;
    if (Date.now() >= deadline) {
      throw new Error(`timed out waiting for ${label}`);
    }
    await sleep(5);
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
