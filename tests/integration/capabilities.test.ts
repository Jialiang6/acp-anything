import { test } from "node:test";
import assert from "node:assert/strict";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { waitFor } from "../../src/drivers/mock-driver.ts";
import { createHarness, sentText } from "../helpers/harness.ts";

test("agent fs requests read and write inside the workspace", async () => {
  const h = await createHarness();
  try {
    const file = join(h.workspaceRoot, "notes", "a.txt");
    h.driver.inject({ convId: "dm-1", text: `!write ${file} :: hello file` });
    await waitFor(
      () => (sentText(h.driver) === "written" ? true : undefined),
      "write acknowledgement",
    );
    assert.equal(await readFile(file, "utf8"), "hello file");

    h.driver.inject({ convId: "dm-1", text: `!read ${file}` });
    await waitFor(
      () => (sentText(h.driver) === "writtenhello file" ? true : undefined),
      "read response",
    );
  } finally {
    await h.cleanup();
  }
});

test("agent fs requests cannot escape the workspace", async () => {
  const h = await createHarness();
  const outsideDir = await mkdtemp(join(tmpdir(), "acp-out-"));
  const outsideFile = join(outsideDir, "escape.txt");
  try {
    h.driver.inject({ convId: "dm-1", text: `!write ${outsideFile} :: nope` });
    await waitFor(
      () =>
        (sentText(h.driver).includes("write-error") &&
        sentText(h.driver).includes("escapes workspace root")
          ? true
          : undefined),
      "write rejection",
    );
    await assert.rejects(access(outsideFile));

    const secret = join(outsideDir, "secret.txt");
    await writeFile(secret, "top secret", "utf8");
    h.driver.inject({ convId: "dm-1", text: `!read ${secret}` });
    await waitFor(
      () => (sentText(h.driver).includes("read-error") ? true : undefined),
      "read rejection",
    );
    assert.ok(!sentText(h.driver).includes("top secret"));
  } finally {
    await h.cleanup();
    await rm(outsideDir, { recursive: true, force: true });
  }
});

test("agent terminal requests run commands and return output", async () => {
  const h = await createHarness();
  try {
    h.driver.inject({ convId: "dm-1", text: "!term echo hello world" });
    await waitFor(
      () => (sentText(h.driver) === "hello world\nexit=0" ? true : undefined),
      "terminal output",
    );
  } finally {
    await h.cleanup();
  }
});

test("permission approval is surfaced and returns the selected option", async () => {
  const h = await createHarness();
  try {
    h.driver.inject({ convId: "dm-1", text: "!perm delete everything" });
    const prompts = await waitFor(
      () => (h.driver.pendingPrompts("dm-1").length > 0 ? h.driver.pendingPrompts("dm-1") : undefined),
      "approval prompt",
    );
    const prompt = prompts[0];
    assert.ok(prompt);
    assert.match(prompt.title, /delete everything/);
    assert.deepEqual(
      prompt.options.map((option) => option.label),
      ["1. Allow", "2. Deny"],
    );
    assert.equal(h.driver.replyApproval("dm-1", "allow"), true);
    await waitFor(
      () => (sentText(h.driver) === "permission:selected:allow" ? true : undefined),
      "permission result",
    );
  } finally {
    await h.cleanup();
  }
});

test("permission denial and cancellation are mapped to outcomes", async () => {
  const h = await createHarness();
  try {
    h.driver.inject({ convId: "dm-1", text: "!perm first" });
    await waitFor(() => (h.driver.pendingPrompts("dm-1").length > 0 ? true : undefined), "prompt 1");
    h.driver.replyApproval("dm-1", "deny");
    await waitFor(
      () => (sentText(h.driver).includes("permission:selected:deny") ? true : undefined),
      "deny result",
    );

    h.driver.inject({ convId: "dm-1", text: "!perm second" });
    await waitFor(() => (h.driver.pendingPrompts("dm-1").length > 0 ? true : undefined), "prompt 2");
    h.driver.replyApproval("dm-1", null);
    await waitFor(
      () => (sentText(h.driver).includes("permission:cancelled") ? true : undefined),
      "cancel result",
    );
  } finally {
    await h.cleanup();
  }
});

test("permission requests time out to cancelled", async () => {
  const h = await createHarness({ permissionTimeoutMs: 30 });
  try {
    h.driver.inject({ convId: "dm-1", text: "!perm slow" });
    await waitFor(
      () => (sentText(h.driver) === "permission:cancelled" ? true : undefined),
      "timeout result",
    );
  } finally {
    await h.cleanup();
  }
});

test("group conversations never prompt for permission unless explicitly allowed", async () => {
  const h = await createHarness({
    trigger: { conversations: ["group-1"], groupMode: "mention", mentionPrefixes: ["@ai"] },
  });
  try {
    h.driver.inject({ convId: "group-1", text: "@ai !perm do it" });
    await waitFor(
      () => (sentText(h.driver) === "permission:cancelled" ? true : undefined),
      "group cancellation",
    );
    assert.equal(h.driver.pendingPrompts("group-1").length, 0);
  } finally {
    await h.cleanup();
  }
});
