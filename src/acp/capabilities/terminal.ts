import { spawn, type ChildProcess } from "node:child_process";
import { stat } from "node:fs/promises";
import type {
  CreateTerminalRequest,
  CreateTerminalResponse,
  KillTerminalRequest,
  KillTerminalResponse,
  ReleaseTerminalRequest,
  ReleaseTerminalResponse,
  TerminalExitStatus,
  TerminalOutputRequest,
  TerminalOutputResponse,
  WaitForTerminalExitRequest,
  WaitForTerminalExitResponse,
} from "@agentclientprotocol/sdk";
import type { Workspace } from "./workspace.ts";

const DEFAULT_OUTPUT_LIMIT = 1024 * 1024;

interface TerminalEntry {
  child: ChildProcess;
  output: string;
  truncated: boolean;
  limit: number;
  exitStatus: TerminalExitStatus | null;
  exitPromise: Promise<TerminalExitStatus>;
  released: boolean;
}

export class TerminalManager {
  private readonly terminals = new Map<string, TerminalEntry>();
  private nextId = 1;

  private readonly workspace: Workspace;

  constructor(workspace: Workspace) {
    this.workspace = workspace;
  }

  async create(request: CreateTerminalRequest): Promise<CreateTerminalResponse> {
    const cwd = request.cwd
      ? await this.workspace.resolveExisting(request.cwd)
      : this.workspace.root;
    const info = await stat(cwd);
    if (!info.isDirectory()) {
      throw new Error(`terminal cwd is not a directory: ${request.cwd ?? cwd}`);
    }

    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const variable of request.env ?? []) {
      env[variable.name] = variable.value;
    }

    const child = spawn(request.command, request.args ?? [], {
      cwd,
      env,
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });

    const limit = request.outputByteLimit ?? DEFAULT_OUTPUT_LIMIT;
    const terminalId = `term-${this.nextId++}`;
    let resolveExit: (status: TerminalExitStatus) => void = () => {};
    const exitPromise = new Promise<TerminalExitStatus>((resolve) => {
      resolveExit = resolve;
    });
    const entry: TerminalEntry = {
      child,
      output: "",
      truncated: false,
      limit,
      exitStatus: null,
      exitPromise,
      released: false,
    };

    const finish = (status: TerminalExitStatus): void => {
      if (entry.exitStatus) return;
      entry.exitStatus = status;
      resolveExit(status);
    };

    child.stdout?.on("data", (data: Buffer) => this.append(entry, data.toString("utf8")));
    child.stderr?.on("data", (data: Buffer) => this.append(entry, data.toString("utf8")));
    child.on("error", (error) => {
      this.append(entry, `${error.message}\n`);
      finish({ exitCode: null, signal: null });
    });
    child.on("exit", (code, signal) => {
      finish({ exitCode: code, signal: signal ?? null });
    });

    this.terminals.set(terminalId, entry);
    return { terminalId };
  }

  async output(request: TerminalOutputRequest): Promise<TerminalOutputResponse> {
    const entry = this.get(request.terminalId);
    return {
      output: entry.output,
      truncated: entry.truncated,
      exitStatus: entry.exitStatus,
    };
  }

  async waitForExit(request: WaitForTerminalExitRequest): Promise<WaitForTerminalExitResponse> {
    const entry = this.get(request.terminalId);
    const status = await entry.exitPromise;
    return { exitCode: status.exitCode ?? null, signal: status.signal ?? null };
  }

  async kill(request: KillTerminalRequest): Promise<KillTerminalResponse> {
    const entry = this.get(request.terminalId);
    if (!entry.exitStatus) {
      entry.child.kill("SIGTERM");
    }
    return {};
  }

  async release(request: ReleaseTerminalRequest): Promise<ReleaseTerminalResponse> {
    const entry = this.terminals.get(request.terminalId);
    if (!entry) return {};
    if (!entry.exitStatus) {
      entry.child.kill("SIGTERM");
    }
    entry.released = true;
    this.terminals.delete(request.terminalId);
    return {};
  }

  async dispose(): Promise<void> {
    for (const id of [...this.terminals.keys()]) {
      await this.release({ terminalId: id, sessionId: "" });
    }
  }

  private get(terminalId: string): TerminalEntry {
    const entry = this.terminals.get(terminalId);
    if (!entry) throw new Error(`unknown terminal: ${terminalId}`);
    return entry;
  }

  private append(entry: TerminalEntry, chunk: string): void {
    if (!chunk) return;
    entry.output += chunk;
    if (Buffer.byteLength(entry.output, "utf8") <= entry.limit) return;
    entry.truncated = true;
    const codePoints = Array.from(entry.output);
    let total = Buffer.byteLength(entry.output, "utf8");
    let start = 0;
    while (total > entry.limit && start < codePoints.length) {
      total -= Buffer.byteLength(codePoints[start] ?? "", "utf8");
      start += 1;
    }
    entry.output = codePoints.slice(start).join("");
  }
}
