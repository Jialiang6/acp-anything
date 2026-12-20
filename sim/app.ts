import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import type { Conversation, Message } from "../src/core/types.ts";

export const DEFAULT_SIM_CONVERSATIONS: Conversation[] = [
  { id: "sim-dm", kind: "dm", title: "Sim DM" },
  { id: "sim-group", kind: "group", title: "Sim Group" },
];

export interface SimAppOptions {
  host?: string;
  port?: number;
  conversations?: Conversation[];
}

export interface SimAppHandle {
  url: string;
  port: number;
  injectIncoming(convId: string, text: string, sender?: "other" | "user"): Message;
  getMessages(convId: string): Message[];
  close(): Promise<void>;
}

export async function createSimApp(options: SimAppOptions = {}): Promise<SimAppHandle> {
  const conversations = new Map<string, Conversation>();
  for (const conversation of options.conversations ?? DEFAULT_SIM_CONVERSATIONS) {
    conversations.set(conversation.id, conversation);
  }
  const messages = new Map<string, Message[]>();
  for (const id of conversations.keys()) messages.set(id, []);
  let seq = 0;

  const createMessage = (
    convId: string,
    sender: "user" | "other",
    text: string,
  ): Message => {
    const list = messages.get(convId);
    if (!list) throw new Error(`unknown sim conversation: ${convId}`);
    const message: Message = {
      id: `sim-msg-${++seq}`,
      convId,
      sender,
      text,
      ts: Date.now(),
    };
    list.push(message);
    return message;
  };

  const injectIncoming = (convId: string, text: string, sender: "other" | "user" = "other"): Message =>
    createMessage(convId, sender, text);

  const server = createServer((request, response) => {
    void handleRequest(request, response).catch((error) => {
      sendJson(response, 500, {
        error: error instanceof Error ? error.message : String(error),
      });
    });
  });

  async function handleRequest(
    request: IncomingMessage,
    response: ServerResponse,
  ): Promise<void> {
    const url = new URL(request.url ?? "/", "http://localhost");
    const segments = url.pathname.split("/").filter(Boolean).map(decodeURIComponent);
    const method = request.method ?? "GET";

    if (method === "GET" && url.pathname === "/health") {
      sendJson(response, 200, { ok: true, service: "sim-chat-app" });
      return;
    }
    if (method === "GET" && url.pathname === "/conversations") {
      sendJson(response, 200, [...conversations.values()]);
      return;
    }
    if (segments[0] === "conversations" && segments[2] === "messages" && segments.length === 3) {
      const convId = segments[1] ?? "";
      const list = messages.get(convId);
      if (!list) {
        sendJson(response, 404, { error: `unknown conversation: ${convId}` });
        return;
      }
      if (method === "GET") {
        const since = url.searchParams.get("since");
        if (since === null) {
          sendJson(response, 200, [...list]);
          return;
        }
        const index = list.findIndex((message) => message.id === since);
        sendJson(response, 200, index < 0 ? [] : list.slice(index + 1));
        return;
      }
      if (method === "POST") {
        const body = await readJsonBody(request);
        const text = body.text;
        if (typeof text !== "string" || text.length === 0) {
          sendJson(response, 400, { error: "text must be a non-empty string" });
          return;
        }
        const message = createMessage(convId, "user", text);
        sendJson(response, 201, { id: message.id, message });
        return;
      }
    }
    if (method === "POST" && url.pathname === "/_control/incoming") {
      const body = await readJsonBody(request);
      const convId = body.convId;
      const text = body.text;
      if (typeof convId !== "string" || typeof text !== "string" || text.length === 0) {
        sendJson(response, 400, { error: "convId and text are required" });
        return;
      }
      if (!messages.has(convId)) {
        sendJson(response, 404, { error: `unknown conversation: ${convId}` });
        return;
      }
      const sender = body.sender === "user" ? "user" : "other";
      sendJson(response, 201, injectIncoming(convId, text, sender));
      return;
    }
    sendJson(response, 404, { error: "not found" });
  }

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(options.port ?? 0, options.host ?? "127.0.0.1", () => resolveListen());
  });
  const address = server.address() as AddressInfo;
  const host = options.host ?? "127.0.0.1";
  const url = `http://${host}:${address.port}`;

  return {
    url,
    port: address.port,
    injectIncoming,
    getMessages: (convId: string) => [...(messages.get(convId) ?? [])],
    close: () =>
      new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      }),
  };
}

function sendJson(response: ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
  });
  response.end(body);
}

async function readJsonBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of request) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > 1024 * 1024) throw new Error("request body too large");
    chunks.push(buffer);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text.trim()) return {};
  const parsed: unknown = JSON.parse(text);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("request body must be a JSON object");
  }
  return parsed as Record<string, unknown>;
}

function parseCliArgs(argv: string[]): { host: string; port: number } {
  const values = new Map<string, string>();
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg?.startsWith("--")) continue;
    const key = arg.slice(2);
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("--")) throw new Error(`missing value for --${key}`);
    values.set(key, next);
    index += 1;
  }
  const portText = values.get("port") ?? "9225";
  const port = Number.parseInt(portText, 10);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`invalid --port: ${portText}`);
  }
  return { host: values.get("host") ?? "127.0.0.1", port };
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(resolve(entry)).href) {
  const args = parseCliArgs(process.argv.slice(2));
  createSimApp(args)
    .then((app) => {
      console.log(`[sim-app] listening on ${app.url}`);
      const shutdown = async (): Promise<void> => {
        await app.close();
        process.exit(0);
      };
      process.on("SIGINT", () => void shutdown());
      process.on("SIGTERM", () => void shutdown());
    })
    .catch((error) => {
      console.error(`[sim-app] fatal: ${error instanceof Error ? error.stack : String(error)}`);
      process.exit(1);
    });
}
