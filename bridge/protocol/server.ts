import { timingSafeEqual } from "node:crypto";
import type { AddressInfo } from "node:net";
import { WebSocketServer, type WebSocket } from "ws";
import type { ApprovalPrompt } from "../../src/core/types.ts";
import type { BridgeBackend } from "./backend.ts";
import {
  BRIDGE_PROTOCOL_VERSION,
  DEFAULT_BRIDGE_CAPABILITIES,
  type BridgeCapabilities,
  type BridgeDescription,
  type BridgeHealth,
} from "./protocol.ts";

export interface BridgeServerOptions {
  backend: BridgeBackend;
  host?: string;
  port?: number;
  token?: string;
  backendInfo?: {
    id?: string;
    manifestVersion?: number;
    capabilities?: BridgeCapabilities;
  };
  logger?: (message: string, error?: unknown) => void;
}

interface RpcRequest {
  id?: string | number;
  method?: string;
  params?: Record<string, unknown>;
}

export class BridgeServer {
  private readonly backend: BridgeBackend;
  private readonly host: string;
  private readonly port: number;
  private readonly token: string | undefined;
  private readonly backendInfo: BridgeServerOptions["backendInfo"];
  private readonly logger: (message: string, error?: unknown) => void;
  private readonly sockets = new Set<WebSocket>();
  private wss: WebSocketServer | null = null;

  constructor(options: BridgeServerOptions) {
    this.backend = options.backend;
    this.host = options.host ?? "127.0.0.1";
    this.port = options.port ?? 9223;
    this.token = options.token;
    this.backendInfo = options.backendInfo;
    this.logger = options.logger ?? ((message, error) => console.error(message, error ?? ""));
  }

  async start(): Promise<{ port: number; url: string }> {
    const wss = new WebSocketServer({ host: this.host, port: this.port });
    await new Promise<void>((resolve, reject) => {
      wss.once("listening", () => resolve());
      wss.once("error", (error) => reject(error));
    });

    wss.on("connection", (socket, request) => {
      const url = new URL(request.url ?? "/", "http://localhost");
      const auth = request.headers.authorization;
      const bearer = auth?.startsWith("Bearer ") ? auth.slice("Bearer ".length) : undefined;
      const supplied = url.searchParams.get("token") ?? bearer;
      if (this.token && !tokensMatch(supplied, this.token)) {
        socket.close(1008, "unauthorized");
        return;
      }
      this.sockets.add(socket);
      socket.on("close", () => this.sockets.delete(socket));
      socket.on("message", (data) => {
        void this.handleMessage(socket, data.toString());
      });
    });

    await this.backend.start((message) => {
      this.broadcast({ method: "event:message", params: message });
    });

    this.wss = wss;
    const address = wss.address() as AddressInfo;
    return { port: address.port, url: `ws://${this.host}:${address.port}` };
  }

  async stop(): Promise<void> {
    await this.backend.stop();
    for (const socket of this.sockets) {
      socket.close(1001, "shutting down");
    }
    this.sockets.clear();
    const wss = this.wss;
    this.wss = null;
    if (wss) {
      await new Promise<void>((resolve) => wss.close(() => resolve()));
    }
  }

  private describeBackend(): BridgeDescription {
    const info = this.backendInfo;
    return {
      protocolVersion: BRIDGE_PROTOCOL_VERSION,
      backend: {
        id: info?.id ?? this.backend.backendId ?? "unknown",
        manifestVersion: info?.manifestVersion ?? this.backend.manifestVersion ?? 1,
      },
      capabilities:
        info?.capabilities ?? this.backend.capabilities ?? DEFAULT_BRIDGE_CAPABILITIES,
    };
  }

  private async handleMessage(socket: WebSocket, raw: string): Promise<void> {
    let request: RpcRequest;
    try {
      request = JSON.parse(raw) as RpcRequest;
    } catch {
      this.send(socket, { error: { message: "invalid JSON" } });
      return;
    }
    const id = request.id;
    const params = request.params ?? {};
    try {
      const result = await this.dispatch(request.method, params);
      if (id !== undefined) this.send(socket, { id, result });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (id !== undefined) this.send(socket, { id, error: { message } });
    }
  }

  private async dispatch(
    method: string | undefined,
    params: Record<string, unknown>,
  ): Promise<unknown> {
    switch (method) {
      case "health": {
        const health: BridgeHealth = {
          ok: true,
          service: "acp-anything-bridge",
          ...this.describeBackend(),
        };
        return health;
      }
      case "describe":
        return this.describeBackend();
      case "listConversations":
        return this.backend.listConversations();
      case "readMessages": {
        const convId = requireString(params.convId, "convId");
        const since = params.since === undefined ? undefined : requireString(params.since, "since");
        return this.backend.readMessages(convId, since);
      }
      case "sendMessage": {
        const convId = requireString(params.convId, "convId");
        const text = requireString(params.text, "text");
        return this.backend.sendMessage(convId, text);
      }
      case "requestApproval": {
        const convId = requireString(params.convId, "convId");
        const prompt = requireApprovalPrompt(params.prompt);
        return this.backend.requestApproval(convId, prompt);
      }
      default:
        throw new Error(`unknown method: ${String(method)}`);
    }
  }

  private broadcast(message: unknown): void {
    const payload = JSON.stringify(message);
    for (const socket of this.sockets) {
      if (socket.readyState === socket.OPEN) socket.send(payload);
    }
  }

  private send(socket: WebSocket, message: unknown): void {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(message));
  }
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`${field} must be a non-empty string`);
  }
  return value;
}

function requireApprovalPrompt(value: unknown): ApprovalPrompt {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("prompt must be an object");
  }
  const record = value as Record<string, unknown>;
  if (typeof record.title !== "string" || !Array.isArray(record.options)) {
    throw new Error("prompt must include title and options");
  }
  const options = record.options.map((entry, index) => {
    if (typeof entry !== "object" || entry === null || Array.isArray(entry)) {
      throw new Error(`prompt.options[${index}] must be an object`);
    }
    const option = entry as Record<string, unknown>;
    return {
      id: requireString(option.id, `prompt.options[${index}].id`),
      label: requireString(option.label, `prompt.options[${index}].label`),
    };
  });
  return {
    title: record.title,
    ...(typeof record.detail === "string" ? { detail: record.detail } : {}),
    options,
  };
}

function tokensMatch(supplied: string | undefined | null, expected: string): boolean {
  if (!supplied) return false;
  const a = Buffer.from(supplied, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}
