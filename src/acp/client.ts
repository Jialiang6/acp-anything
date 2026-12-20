import * as acp from "@agentclientprotocol/sdk";
import { spawn, type ChildProcess } from "node:child_process";
import { Readable, Writable } from "node:stream";
import { FsCapability } from "./capabilities/fs.ts";
import { TerminalManager } from "./capabilities/terminal.ts";
import { Workspace } from "./capabilities/workspace.ts";
import type { SessionUpdateTransform } from "./update-transform.ts";

export interface AgentProcessConfig {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
}

export interface AcpClientOptions {
  workspaceRoot: string;
  onPermissionRequest: (
    sessionId: string,
    request: acp.RequestPermissionRequest,
  ) => Promise<acp.RequestPermissionResponse>;
  clientName?: string;
  clientVersion?: string;
  logAgentStderr?: boolean;
  /** Pluggable session/update transform (e.g. agent-specific replay dedupe). */
  updateTransform?: SessionUpdateTransform;
}

export interface PromptResult {
  stopReason: acp.StopReason;
  text: string;
}

interface ActiveTurn {
  text: string;
  segmentText: string;
  thoughtText: string;
  replayBuffer: string;
  replayGate: boolean;
  onAgentText?: (chunk: string) => void;
}

interface Runtime {
  fs: FsCapability;
  terminals: TerminalManager;
  turns: Map<string, ActiveTurn>;
  onPermissionRequest: AcpClientOptions["onPermissionRequest"];
  updateTransform?: SessionUpdateTransform;
}

export class AcpClient {
  private readonly connection: acp.ClientConnection;
  private readonly runtime: Runtime;
  private readonly clientName: string;
  private readonly clientVersion: string;
  private initializePromise: Promise<acp.InitializeResponse> | null = null;
  private closeChild: (() => void) | undefined;

  private constructor(
    connection: acp.ClientConnection,
    runtime: Runtime,
    clientName: string,
    clientVersion: string,
  ) {
    this.connection = connection;
    this.runtime = runtime;
    this.clientName = clientName;
    this.clientVersion = clientVersion;
  }

  static async fromAgentApp(
    agentApp: acp.AgentApp,
    options: AcpClientOptions,
  ): Promise<AcpClient> {
    const runtime = await createRuntime(options);
    const app = buildClientApp(options, runtime);
    const connection = app.connect(agentApp);
    return new AcpClient(connection, runtime, clientName(options), clientVersion(options));
  }

  static async fromProcess(
    agent: AgentProcessConfig,
    options: AcpClientOptions,
  ): Promise<AcpClient> {
    const runtime = await createRuntime(options);
    const app = buildClientApp(options, runtime);

    const child = spawn(agent.command, agent.args ?? [], {
      cwd: agent.cwd,
      env: { ...process.env, ...agent.env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    if (options.logAgentStderr ?? true) {
      child.stderr?.on("data", (data: Buffer) => {
        process.stderr.write(`[agent] ${data.toString("utf8")}`);
      });
    }

    const writable = Writable.toWeb(child.stdin) as WritableStream<Uint8Array>;
    const readable = Readable.toWeb(child.stdout) as ReadableStream<Uint8Array>;
    const connection = app.connect(acp.ndJsonStream(writable, readable));

    const client = new AcpClient(connection, runtime, clientName(options), clientVersion(options));
    client.closeChild = () => terminateChild(child);
    return client;
  }

  initialize(): Promise<acp.InitializeResponse> {
    if (!this.initializePromise) {
      this.initializePromise = this.connection.agent.request(acp.methods.agent.initialize, {
        protocolVersion: acp.PROTOCOL_VERSION,
        clientCapabilities: {
          fs: { readTextFile: true, writeTextFile: true },
          terminal: true,
        },
        clientInfo: { name: this.clientName, version: this.clientVersion },
      });
    }
    return this.initializePromise;
  }

  async createSession(cwd: string): Promise<string> {
    await this.initialize();
    const response = await this.connection.agent.request(acp.methods.agent.session.new, {
      cwd,
      mcpServers: [],
    });
    return response.sessionId;
  }

  async loadSession(sessionId: string, cwd: string): Promise<boolean> {
    const info = await this.initialize();
    if (!info.agentCapabilities?.loadSession) return false;
    try {
      await this.connection.agent.request(acp.methods.agent.session.load, {
        sessionId,
        cwd,
        mcpServers: [],
      });
      return true;
    } catch {
      return false;
    }
  }

  async prompt(
    sessionId: string,
    text: string,
    callbacks: { onAgentText?: (chunk: string) => void } = {},
  ): Promise<PromptResult> {
    if (this.runtime.turns.has(sessionId)) {
      throw new Error(`prompt already in progress for session ${sessionId}`);
    }
    const turn: ActiveTurn = {
      text: "",
      segmentText: "",
      thoughtText: "",
      replayBuffer: "",
      replayGate: false,
      onAgentText: callbacks.onAgentText,
    };
    this.runtime.turns.set(sessionId, turn);
    try {
      const response = await this.connection.agent.request(acp.methods.agent.session.prompt, {
        sessionId,
        prompt: [{ type: "text", text }],
      });
      return { stopReason: response.stopReason, text: turn.text };
    } finally {
      this.runtime.turns.delete(sessionId);
    }
  }

  async close(): Promise<void> {
    await this.runtime.terminals.dispose();
    this.connection.close();
    this.closeChild?.();
  }
}

async function createRuntime(options: AcpClientOptions): Promise<Runtime> {
  const workspace = await Workspace.create(options.workspaceRoot);
  return {
    fs: new FsCapability(workspace),
    terminals: new TerminalManager(workspace),
    turns: new Map<string, ActiveTurn>(),
    onPermissionRequest: options.onPermissionRequest,
    ...(options.updateTransform ? { updateTransform: options.updateTransform } : {}),
  };
}

function buildClientApp(options: AcpClientOptions, runtime: Runtime): acp.ClientApp {
  return acp
    .client({ name: clientName(options) })
    .onRequest(acp.methods.client.fs.readTextFile, async ({ params }) =>
      asRequestError(runtime.fs.readTextFile(params)),
    )
    .onRequest(acp.methods.client.fs.writeTextFile, async ({ params }) =>
      asRequestError(runtime.fs.writeTextFile(params)),
    )
    .onRequest(acp.methods.client.session.requestPermission, async ({ params }) =>
      runtime.onPermissionRequest(params.sessionId, params),
    )
    .onRequest(acp.methods.client.terminal.create, async ({ params }) =>
      asRequestError(runtime.terminals.create(params)),
    )
    .onRequest(acp.methods.client.terminal.output, async ({ params }) =>
      asRequestError(runtime.terminals.output(params)),
    )
    .onRequest(acp.methods.client.terminal.waitForExit, async ({ params }) =>
      asRequestError(runtime.terminals.waitForExit(params)),
    )
    .onRequest(acp.methods.client.terminal.kill, async ({ params }) =>
      asRequestError(runtime.terminals.kill(params)),
    )
    .onRequest(acp.methods.client.terminal.release, async ({ params }) =>
      asRequestError(runtime.terminals.release(params)),
    )
    .onNotification(acp.methods.client.session.update, ({ params }) => {
      routeSessionUpdate(runtime, params);
    });
}

async function asRequestError<T>(promise: Promise<T>): Promise<T> {
  try {
    return await promise;
  } catch (error) {
    if (error instanceof acp.RequestError) throw error;
    const message = error instanceof Error ? error.message : String(error);
    throw new acp.RequestError(-32602, message);
  }
}

function routeSessionUpdate(runtime: Runtime, notification: acp.SessionNotification): void {
  const turn = runtime.turns.get(notification.sessionId);
  if (!turn) return;
  const update = notification.update;

  if (update.sessionUpdate === "agent_thought_chunk") {
    if (update.content.type !== "text") return;
    const chunk = update.content.text;
    if (chunk.length === 0 || !runtime.updateTransform) return;
    runtime.updateTransform.onThoughtChunk?.(turn, chunk);
    return;
  }

  if (update.sessionUpdate !== "agent_message_chunk") return;
  if (update.content.type !== "text") return;
  const chunk = update.content.text;
  if (chunk.length === 0) return;

  const output = runtime.updateTransform
    ? runtime.updateTransform.onMessageChunk(turn, chunk)
    : chunk;
  if (output === null) return;
  appendMessageChunk(turn, output);
}

function appendMessageChunk(turn: ActiveTurn, chunk: string): void {
  turn.text += chunk;
  turn.segmentText += chunk;
  turn.onAgentText?.(chunk);
}

function clientName(options: AcpClientOptions): string {
  return options.clientName ?? "acp-anything";
}

function clientVersion(options: AcpClientOptions): string {
  return options.clientVersion ?? "0.1.0";
}

function terminateChild(child: ChildProcess): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
}
