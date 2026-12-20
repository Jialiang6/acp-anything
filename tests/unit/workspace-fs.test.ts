import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FsCapability } from "../../src/acp/capabilities/fs.ts";
import { Workspace } from "../../src/acp/capabilities/workspace.ts";

async function setup(): Promise<{
  root: string;
  outside: string;
  workspace: Workspace;
  fs: FsCapability;
}> {
  const root = await mkdtemp(join(tmpdir(), "acp-ws-"));
  const outside = await mkdtemp(join(tmpdir(), "acp-out-"));
  const workspace = await Workspace.create(root);
  return { root: workspace.root, outside, workspace, fs: new FsCapability(workspace) };
}

test("writes and reads files inside the workspace", async () => {
  const { root, outside, fs } = await setup();
  try {
    const file = join(root, "nested", "note.txt");
    await fs.writeTextFile({ sessionId: "s", path: file, content: "hello" });
    assert.equal(await readFile(file, "utf8"), "hello");
    const read = await fs.readTextFile({ sessionId: "s", path: file });
    assert.equal(read.content, "hello");
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("supports line and limit parameters", async () => {
  const { root, outside, fs } = await setup();
  try {
    const file = join(root, "lines.txt");
    await writeFile(file, "a\nb\nc\nd", "utf8");
    const read = await fs.readTextFile({ sessionId: "s", path: file, line: 2, limit: 2 });
    assert.equal(read.content, "b\nc");
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("rejects paths outside the workspace", async () => {
  const { root, outside, fs } = await setup();
  try {
    await assert.rejects(
      fs.writeTextFile({ sessionId: "s", path: join(outside, "escape.txt"), content: "no" }),
      /escapes workspace root/,
    );
    const secret = join(outside, "secret.txt");
    await writeFile(secret, "secret", "utf8");
    await assert.rejects(fs.readTextFile({ sessionId: "s", path: secret }), /escapes workspace root/);
    await assert.rejects(
      fs.readTextFile({ sessionId: "s", path: "relative.txt" }),
      /must be absolute/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("rejects dangling symlinks that point outside the workspace", async () => {
  const { root, outside, fs } = await setup();
  try {
    const outsideTarget = join(outside, "evil.txt");
    const link = join(root, "dangling.txt");
    await symlink(outsideTarget, link);
    await assert.rejects(
      fs.writeTextFile({ sessionId: "s", path: link, content: "pwned" }),
      /escapes workspace root/,
    );
    await assert.rejects(readFile(outsideTarget, "utf8"));
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("allows dangling symlinks whose target stays inside the workspace", async () => {
  const { root, outside, fs } = await setup();
  try {
    const insideTarget = join(root, "real", "new.txt");
    await mkdir(join(root, "real"));
    const link = join(root, "internal-link.txt");
    await symlink(insideTarget, link);
    await fs.writeTextFile({ sessionId: "s", path: link, content: "ok" });
    assert.equal(await readFile(insideTarget, "utf8"), "ok");
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("rejects symlink chains that escape the workspace", async () => {
  const { root, outside, fs } = await setup();
  try {
    const outsideTarget = join(outside, "evil2.txt");
    const first = join(root, "first.txt");
    const second = join(root, "second.txt");
    await symlink(second, first);
    await symlink(outsideTarget, second);
    await assert.rejects(
      fs.writeTextFile({ sessionId: "s", path: first, content: "pwned" }),
      /escapes workspace root/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});

test("rejects symlinks that escape the workspace", async () => {
  const { root, outside, fs } = await setup();
  try {
    const secret = join(outside, "secret.txt");
    await writeFile(secret, "secret", "utf8");
    const link = join(root, "link.txt");
    await symlink(secret, link);
    await assert.rejects(fs.readTextFile({ sessionId: "s", path: link }), /escapes workspace root/);
    await assert.rejects(
      fs.writeTextFile({ sessionId: "s", path: link, content: "overwrite" }),
      /escapes workspace root/,
    );

    const linkDir = join(root, "linkdir");
    const outsideDir = join(outside, "dir");
    await mkdir(outsideDir);
    await symlink(outsideDir, linkDir);
    await assert.rejects(
      fs.writeTextFile({ sessionId: "s", path: join(linkDir, "new.txt"), content: "no" }),
      /escapes workspace root/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  }
});
