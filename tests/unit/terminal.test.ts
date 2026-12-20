import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TerminalManager } from "../../src/acp/capabilities/terminal.ts";
import { Workspace } from "../../src/acp/capabilities/workspace.ts";
import { sleep } from "../../src/drivers/mock-driver.ts";

async function setup(): Promise<{ root: string; terminals: TerminalManager }> {
  const root = await mkdtemp(join(tmpdir(), "acp-term-"));
  const workspace = await Workspace.create(root);
  return { root, terminals: new TerminalManager(workspace) };
}

test("runs a command and captures output and exit code", async () => {
  const { root, terminals } = await setup();
  try {
    const created = await terminals.create({
      sessionId: "s",
      command: process.execPath,
      args: ["-e", "process.stdout.write('hello'); process.stderr.write('err')"],
    });
    const exited = await terminals.waitForExit({ sessionId: "s", terminalId: created.terminalId });
    assert.equal(exited.exitCode, 0);
    const output = await terminals.output({ sessionId: "s", terminalId: created.terminalId });
    assert.equal(output.output, "helloerr");
    assert.equal(output.truncated, false);
    assert.equal(output.exitStatus?.exitCode, 0);
    await terminals.release({ sessionId: "s", terminalId: created.terminalId });
  } finally {
    await terminals.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

test("truncates output from the front down to the byte limit", async () => {
  const { root, terminals } = await setup();
  try {
    const created = await terminals.create({
      sessionId: "s",
      command: process.execPath,
      args: ["-e", "process.stdout.write('abcdef')"],
      outputByteLimit: 3,
    });
    await terminals.waitForExit({ sessionId: "s", terminalId: created.terminalId });
    const output = await terminals.output({ sessionId: "s", terminalId: created.terminalId });
    assert.equal(output.output, "def");
    assert.equal(output.truncated, true);
  } finally {
    await terminals.dispose();
    await rm(root, { recursive: true, force: true });
  }
});

test("kills a running command", async () => {
  const { root, terminals } = await setup();
  try {
    const created = await terminals.create({
      sessionId: "s",
      command: process.execPath,
      args: ["-e", "setInterval(() => {}, 1000)"],
    });
    await sleep(20);
    await terminals.kill({ sessionId: "s", terminalId: created.terminalId });
    const exited = await terminals.waitForExit({ sessionId: "s", terminalId: created.terminalId });
    assert.ok(exited.signal === "SIGTERM" || exited.exitCode !== 0);
  } finally {
    await terminals.dispose();
    await rm(root, { recursive: true, force: true });
  }
});
