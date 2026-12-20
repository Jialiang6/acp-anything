import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { randomBytes } from "node:crypto";

interface PersistedState {
  version: 1;
  sessions: Record<string, string>;
}

export class SessionStore {
  private saveChain: Promise<void> = Promise.resolve();
  private readonly filePath: string | undefined;

  constructor(filePath: string | undefined) {
    this.filePath = filePath;
  }

  async load(): Promise<Record<string, string>> {
    if (!this.filePath) return {};
    try {
      const raw = await readFile(this.filePath, "utf8");
      const parsed: unknown = JSON.parse(raw);
      if (!isPersistedState(parsed)) return {};
      return { ...parsed.sessions };
    } catch (error) {
      if (isMissingFile(error)) return {};
      throw error;
    }
  }

  save(sessions: Record<string, string>): Promise<void> {
    if (!this.filePath) return Promise.resolve();
    const path = this.filePath;
    const snapshot: PersistedState = { version: 1, sessions: { ...sessions } };
    this.saveChain = this.saveChain.then(async () => {
      await mkdir(dirname(path), { recursive: true });
      const temp = join(dirname(path), `.sessions-${randomBytes(4).toString("hex")}.tmp`);
      await writeFile(temp, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
      await rename(temp, path);
    });
    return this.saveChain;
  }
}

function isPersistedState(value: unknown): value is PersistedState {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  if (record.version !== 1) return false;
  const sessions = record.sessions;
  if (typeof sessions !== "object" || sessions === null) return false;
  return Object.values(sessions).every((v) => typeof v === "string");
}

function isMissingFile(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "ENOENT";
}
