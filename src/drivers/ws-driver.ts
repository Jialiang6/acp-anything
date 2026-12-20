import WebSocket from "ws";
import {
  BRIDGE_PROTOCOL_VERSION,
  type BridgeDescription,
} from "../../bridge/protocol/protocol.ts";
import type { TargetDriver } from "../core/driver.ts";
import type { ApprovalPrompt, Conversation, Message } from "../core/types.ts";

export interface WsDriverOptions {
  url: string;
  token?: string;
  requestTimeoutMs?: number;
  expectedProtocolVersion?: number;
}

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout | null;
}

export class WsDriver implements TargetDriver {
  private readonly url: string;
  private readonly token: string | undefined;
  private readonly requestTimeoutMs: number;
  private readonly expectedProtocolVersion: number;
  private readonly pending = new Map<number, PendingRequest>();
  private readonly listeners = new Set<(message: Message) => void>();
  private ws: WebSocket | null = null;
  private nextId = 1;
  private info: BridgeDescription | null = null;

  constructor(options: WsDriverOptions) {
    this.url = options.url;
    this.token = options.token;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 30_000;
    this.expectedProtocolVersion = options.expectedProtocolVersion ?? BRIDGE_PROTOCOL_VERSION;
  }

  connect(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      const target = new URL(this.url);
      if (this.token) target.searchParams.set("token", this.token);
      const ws = new WebSocket(target);
      this.ws = ws;
      let settled = false;
      const fail = (error: Error): void => {
        if (settled) return;
        settled = true;
        reject(error);
      };
      ws.once("error", (error: Error) => fail(error));
      ws.on("message", (data) => this.handleMessage(data.toString()));
      ws.on("close", (code, reason) => {
        const error = new Error(`bridge connection closed (${code} ${reason.toString()})`);
        this.rejectAll(error);
        fail(error);
      });
      ws.once("open", () => {
        void (async () => {
          try {
            const info = await this.rpc<BridgeDescription>("describe", {});
            if (info.protocolVersion !== this.expectedProtocolVersion) {
              throw new Error(
                `bridge protocol version mismatch: expected ${this.expectedProtocolVersion}, got ${String(info.protocolVersion)}`,
              );
            }
            this.info = info;
            if (!settled) {
              settled = true;
              resolve();
            }
          } catch (error) {
            const failure = error instanceof Error ? error : new Error(String(error));
            if (!settled) {
              settled = true;
              reject(failure);
            }
            try {
              ws.close();
            } catch {
              // ignore close failures
            }
          }
        })();
      });
    });
  }

  async describe(): Promise<BridgeDescription> {
    if (this.info) return this.info;
    const info = await this.rpc<BridgeDescription>("describe", {});
    this.info = info;
    return info;
  }

  async listConversations(): Promise<Conversation[]> {
    return this.rpc<Conversation[]>("listConversations", {});
  }

  async readMessages(convId: string, since?: string): Promise<Message[]> {
    return this.rpc<Message[]>("readMessages", {
      convId,
      ...(since === undefined ? {} : { since }),
    });
  }

  async sendMessage(convId: string, text: string): Promise<{ id: string }> {
    return this.rpc<{ id: string }>("sendMessage", { convId, text });
  }

  onMessage(callback: (message: Message) => void): () => void {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  }

  requestApproval(convId: string, prompt: ApprovalPrompt): Promise<string | null> {
    return this.rpc<string | null>("requestApproval", { convId, prompt }, 0);
  }

  async dispose(): Promise<void> {
    this.listeners.clear();
    this.rejectAll(new Error("bridge driver disposed"));
    const ws = this.ws;
    this.ws = null;
    if (ws && ws.readyState !== WebSocket.CLOSED) {
      ws.close();
    }
  }

  private rpc<T>(method: string, params: unknown, timeoutMs = this.requestTimeoutMs): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const ws = this.ws;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        reject(new Error("bridge is not connected"));
        return;
      }
      const id = this.nextId++;
      let timer: NodeJS.Timeout | null = null;
      if (timeoutMs > 0) {
        timer = setTimeout(() => {
          this.pending.delete(id);
          reject(new Error(`bridge request timed out: ${method}`));
        }, timeoutMs);
        timer.unref?.();
      }
      this.pending.set(id, {
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      });
      ws.send(JSON.stringify({ id, method, params }), (error) => {
        if (!error) return;
        const entry = this.pending.get(id);
        if (!entry) return;
        this.pending.delete(id);
        if (entry.timer) clearTimeout(entry.timer);
        reject(error);
      });
    });
  }

  private handleMessage(raw: string): void {
    let message: unknown;
    try {
      message = JSON.parse(raw);
    } catch {
      return;
    }
    if (typeof message !== "object" || message === null) return;
    const record = message as Record<string, unknown>;
    if (typeof record.id === "number") {
      const entry = this.pending.get(record.id);
      if (!entry) return;
      this.pending.delete(record.id);
      if (entry.timer) clearTimeout(entry.timer);
      if (record.error !== undefined) {
        const error = record.error as { message?: unknown };
        entry.reject(new Error(typeof error.message === "string" ? error.message : "bridge error"));
      } else {
        entry.resolve(record.result);
      }
      return;
    }
    if (record.method === "event:message") {
      const event = record.params as Message;
      for (const listener of this.listeners) listener(event);
    }
  }

  private rejectAll(error: Error): void {
    for (const [id, entry] of [...this.pending]) {
      this.pending.delete(id);
      if (entry.timer) clearTimeout(entry.timer);
      entry.reject(error);
    }
  }
}
