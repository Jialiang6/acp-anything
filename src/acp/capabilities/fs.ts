import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type {
  ReadTextFileRequest,
  ReadTextFileResponse,
  WriteTextFileRequest,
  WriteTextFileResponse,
} from "@agentclientprotocol/sdk";
import type { Workspace } from "./workspace.ts";

export class FsCapability {
  private readonly workspace: Workspace;

  constructor(workspace: Workspace) {
    this.workspace = workspace;
  }

  async readTextFile(request: ReadTextFileRequest): Promise<ReadTextFileResponse> {
    const filePath = await this.workspace.resolveExisting(request.path);
    const content = await readFile(filePath, "utf8");
    if (request.line == null && request.limit == null) {
      return { content };
    }
    const lines = content.split("\n");
    const start = Math.max(0, (request.line ?? 1) - 1);
    const end = request.limit != null ? start + request.limit : lines.length;
    return { content: lines.slice(start, end).join("\n") };
  }

  async writeTextFile(request: WriteTextFileRequest): Promise<WriteTextFileResponse> {
    const filePath = await this.workspace.resolveForWrite(request.path);
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, request.content, "utf8");
    return {};
  }
}
