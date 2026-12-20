import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import type { OcrLine } from "../../bridge/win/parse.ts";
import { parseProfile, type QqLegacyProfile } from "../../bridge/win/profile.ts";
import {
  QqLegacyBackend,
  type PowerShellRunner,
} from "../../bridge/win/qq-legacy.ts";
import type { Message } from "../../src/core/types.ts";
import { waitFor } from "../../src/drivers/mock-driver.ts";

const profilePath = fileURLToPath(
  new URL("../../profiles/qq-9.7.20/profile.json", import.meta.url),
);

const WINDOW_LINE =
  "=== pid=1 ===\n" +
  "hwnd=0x190EBE pid=1 visible=True iconic=False class=[TXGuiFoundation] rect=822,309,916,762 title=[八月十五]";

async function loadShippedProfile(): Promise<QqLegacyProfile> {
  return parseProfile(JSON.parse(await readFile(profilePath, "utf8")));
}

function setup(
  profile: QqLegacyProfile,
  windowLine = WINDOW_LINE,
): {
  state: { lines: OcrLine[] };
  inputCalls: string[][];
  backend: QqLegacyBackend;
} {
  const state: { lines: OcrLine[] } = { lines: [] };
  const inputCalls: string[][] = [];
  const runner: PowerShellRunner = async (script, args) => {
    switch (script) {
      case "enum-windows.ps1":
        return windowLine;
      case "capture-window.ps1":
        return "printwindow=True";
      case "ocr.ps1":
        return JSON.stringify(state.lines);
      case "input.ps1":
        inputCalls.push(args);
        return "sent";
      default:
        throw new Error(`unexpected script: ${script}`);
    }
  };
  return { state, inputCalls, backend: new QqLegacyBackend(profile, { runPowerShell: runner }) };
}

function getArg(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

test("enumerates conversations, parses messages, and computes send coordinates", async () => {
  const profile = await loadShippedProfile();
  const { state, inputCalls, backend } = setup(profile);
  const events: Message[] = [];
  try {
    await backend.start((message) => events.push(message));
    assert.deepEqual(await backend.listConversations(), [
      { id: "八月十五", kind: "group", title: "八月十五" },
    ]);

    state.lines = [
      { x: 100, y: 180, w: 60, h: 16, text: "hello" },
      { x: 600, y: 260, w: 80, h: 16, text: "self note" },
    ];
    await backend.pollOnce();
    assert.deepEqual(
      events.map((message) => message.text),
      ["hello"],
    );

    const messages = await backend.readMessages("八月十五");
    assert.deepEqual(
      messages.map((message) => ({ sender: message.sender, text: message.text })),
      [
        { sender: "other", text: "hello" },
        { sender: "user", text: "self note" },
      ],
    );

    const sent = await backend.sendMessage("八月十五", "bridge -> qq");
    assert.equal(sent.id, "qq-sent-1");
    assert.equal(inputCalls.length, 1);
    const args = inputCalls[0];
    assert.ok(args);
    assert.equal(getArg(args, "-Action"), "send");
    assert.equal(getArg(args, "-Hwnd"), String(0x190ebe));
    assert.equal(getArg(args, "-X"), "1212");
    assert.equal(getArg(args, "-Y"), "982");
    assert.equal(getArg(args, "-Text"), "bridge -> qq");
  } finally {
    await backend.stop();
  }
});

test("supports merged multi-session windows by active title and sidebar offset", async () => {
  const shipped = await loadShippedProfile();
  const profile: QqLegacyProfile = { ...shipped, dmConversations: ["Alice"] };
  const mergedWindow =
    "=== pid=1 ===\n" +
    "hwnd=0x190EBE pid=1 visible=True iconic=False class=[TXGuiFoundation] rect=635,97,1213,762 title=[Alice等2个会话]";
  const { state, inputCalls, backend } = setup(profile, mergedWindow);
  const events: Message[] = [];
  try {
    await backend.start((message) => events.push(message));
    assert.deepEqual(await backend.listConversations(), [
      { id: "Alice", kind: "dm", title: "Alice" },
    ]);

    state.lines = [
      { x: 50, y: 180, w: 100, h: 16, text: "sidebar noise" },
      { x: 392, y: 180, w: 60, h: 16, text: "hello" },
      { x: 892, y: 260, w: 80, h: 16, text: "self note" },
    ];
    await backend.pollOnce();
    assert.deepEqual(
      events.map((message) => message.text),
      ["hello"],
    );

    const messages = await backend.readMessages("Alice");
    assert.deepEqual(
      messages.map((message) => ({ sender: message.sender, text: message.text })),
      [
        { sender: "other", text: "hello" },
        { sender: "user", text: "self note" },
      ],
    );

    await backend.sendMessage("Alice", "merged -> qq");
    const args = inputCalls[0];
    assert.ok(args);
    assert.equal(getArg(args, "-X"), "1317");
    assert.equal(getArg(args, "-Y"), "770");
    assert.equal(getArg(args, "-Text"), "merged -> qq");
  } finally {
    await backend.stop();
  }
});

test("transient empty or partial OCR captures do not re-emit old messages", async () => {
  const profile = await loadShippedProfile();
  const { state, backend } = setup(profile);
  const events: Message[] = [];
  const line = (text: string, y: number): OcrLine => ({
    x: 100,
    y,
    w: 40,
    h: 16,
    text,
  });
  try {
    await backend.start((message) => events.push(message));
    const abc = [line("A", 180), line("B", 260), line("C", 340)];
    state.lines = abc;
    await backend.pollOnce();
    assert.deepEqual(
      events.map((message) => message.text),
      ["A", "B", "C"],
    );

    state.lines = [];
    await backend.pollOnce();
    state.lines = abc;
    await backend.pollOnce();
    assert.deepEqual(
      events.map((message) => message.text),
      ["A", "B", "C"],
      "transient empty capture must not reset the baseline",
    );

    state.lines = abc.slice(0, 2);
    await backend.pollOnce();
    state.lines = abc;
    await backend.pollOnce();
    assert.deepEqual(
      events.map((message) => message.text),
      ["A", "B", "C"],
      "partial capture must not re-emit recovered messages",
    );

    state.lines = [line("A", 180), line("B", 260), line("C", 340), line("D", 420)];
    await backend.pollOnce();
    assert.deepEqual(
      events.map((message) => message.text),
      ["A", "B", "C", "D"],
    );
  } finally {
    await backend.stop();
  }
});

test("approval prompts wait for numeric replies and consume them", async () => {
  const profile = await loadShippedProfile();
  const { state, inputCalls, backend } = setup(profile);
  const events: Message[] = [];
  try {
    await backend.start((message) => events.push(message));
    const prompt = {
      title: "权限请求：run command",
      detail: "类型：execute",
      options: [
        { id: "allow", label: "1. Allow" },
        { id: "deny", label: "2. Deny" },
      ],
    };

    const approval = backend.requestApproval("八月十五", prompt);
    await waitFor(
      () => (inputCalls.length > 0 ? true : undefined),
      "approval prompt to be sent",
    );
    const sentText = getArg(inputCalls[0] ?? [], "-Text") ?? "";
    assert.match(sentText, /\[ACP 权限请求\]/);
    assert.match(sentText, /1\. Allow/);
    assert.match(sentText, /回复对应编号确认/);

    state.lines = [
      { x: 600, y: 180, w: 300, h: 16, text: "[ACP 权限请求] 权限请求：run command" },
      { x: 100, y: 260, w: 20, h: 16, text: "1" },
    ];
    await backend.pollOnce();
    assert.equal(await approval, "allow");
    assert.equal(events.length, 0, "approval reply must not be emitted as a normal message");

    const repeat = backend.requestApproval("八月十五", prompt);
    await waitFor(
      () => (inputCalls.length > 1 ? true : undefined),
      "second approval prompt to be sent",
    );
    state.lines = [
      { x: 600, y: 180, w: 300, h: 16, text: "[ACP 权限请求] 权限请求：run command" },
      { x: 100, y: 260, w: 20, h: 16, text: "1" },
      { x: 600, y: 340, w: 300, h: 16, text: "[ACP 权限请求] 权限请求：run command" },
      { x: 100, y: 420, w: 20, h: 16, text: "1" },
    ];
    await backend.pollOnce();
    assert.equal(await repeat, "allow");

    const cancel = backend.requestApproval("八月十五", prompt);
    await waitFor(
      () => (inputCalls.length > 2 ? true : undefined),
      "third approval prompt to be sent",
    );
    state.lines = [
      { x: 600, y: 180, w: 300, h: 16, text: "[ACP 权限请求] 权限请求：run command" },
      { x: 100, y: 260, w: 20, h: 16, text: "1" },
      { x: 600, y: 340, w: 300, h: 16, text: "[ACP 权限请求] 权限请求：run command" },
      { x: 100, y: 420, w: 20, h: 16, text: "1" },
      { x: 600, y: 470, w: 300, h: 16, text: "[ACP 权限请求] 权限请求：run command" },
      { x: 100, y: 520, w: 20, h: 16, text: "0" },
    ];
    await backend.pollOnce();
    assert.equal(await cancel, null);

    state.lines = [{ x: 100, y: 400, w: 80, h: 16, text: "after approval" }];
    await backend.pollOnce();
    assert.deepEqual(
      events.map((message) => message.text),
      ["after approval"],
    );
  } finally {
    await backend.stop();
  }
});

test("approval requests time out to null", async () => {
  const base = await loadShippedProfile();
  const profile: QqLegacyProfile = { ...base, approvalTimeoutMs: 30 };
  const { backend } = setup(profile);
  try {
    await backend.start(() => {});
    const keepAlive = setTimeout(() => {}, 200);
    try {
      const result = await backend.requestApproval("八月十五", {
        title: "权限请求：slow",
        options: [{ id: "allow", label: "1. Allow" }],
      });
      assert.equal(result, null);
    } finally {
      clearTimeout(keepAlive);
    }
  } finally {
    await backend.stop();
  }
});
