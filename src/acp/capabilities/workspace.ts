import { lstat, readlink, realpath } from "node:fs/promises";
import path from "node:path";

export class WorkspaceError extends Error {}

export class Workspace {
  readonly root: string;
  private readonly aliasRoot: string;

  private constructor(root: string, aliasRoot: string) {
    this.root = root;
    this.aliasRoot = aliasRoot;
  }

  static async create(rootInput: string): Promise<Workspace> {
    const aliasRoot = path.resolve(rootInput);
    const root = await realpath(aliasRoot);
    return new Workspace(root, aliasRoot);
  }

  async resolveExisting(input: string): Promise<string> {
    this.requireAbsolute(input);
    const real = await realpath(this.rebase(input));
    this.assertInside(real, input);
    return real;
  }

  async resolveForWrite(input: string): Promise<string> {
    this.requireAbsolute(input);
    return this.resolveWriteTarget(this.rebase(input), input, 0);
  }

  private async resolveWriteTarget(
    candidate: string,
    original: string,
    depth: number,
  ): Promise<string> {
    if (depth > 32) {
      throw new WorkspaceError(`too many symbolic links: ${original}`);
    }

    try {
      const info = await lstat(candidate);
      if (info.isSymbolicLink()) {
        const linkTarget = await readlink(candidate);
        const resolved = this.rebase(path.resolve(path.dirname(candidate), linkTarget));
        return this.resolveWriteTarget(resolved, original, depth + 1);
      }
      const real = await realpath(candidate);
      this.assertInside(real, original);
      return real;
    } catch (error) {
      if (!isMissing(error)) throw error;
    }

    let ancestor = path.dirname(candidate);
    for (;;) {
      try {
        const realAncestor = await realpath(ancestor);
        const target = path.join(realAncestor, path.relative(ancestor, candidate));
        this.assertInside(target, original);
        break;
      } catch (error) {
        if (!isMissing(error)) throw error;
        const parent = path.dirname(ancestor);
        if (parent === ancestor) break;
        ancestor = parent;
      }
    }

    this.assertInside(candidate, original);
    return candidate;
  }

  assertInside(candidate: string, original: string): void {
    const relative = path.relative(this.root, candidate);
    if (relative === "") return;
    if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      throw new WorkspaceError(`path escapes workspace root: ${original}`);
    }
  }

  private rebase(input: string): string {
    const normalized = path.resolve(input);
    if (this.aliasRoot === this.root) return normalized;
    const relative = path.relative(this.aliasRoot, normalized);
    if (relative === "" ) return this.root;
    if (relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
      return normalized;
    }
    return path.join(this.root, relative);
  }

  private requireAbsolute(input: string): void {
    if (!path.isAbsolute(input)) {
      throw new WorkspaceError(`path must be absolute: ${input}`);
    }
  }
}

function isMissing(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const code = (error as { code?: string }).code;
  return code === "ENOENT" || code === "ENOTDIR";
}
