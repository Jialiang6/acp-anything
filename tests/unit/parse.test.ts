import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildApprovalMessage,
  conversationFromWindow,
  conversationTitleFromWindowTitle,
  diffNewMessages,
  inputPoint,
  parseApprovalReply,
  parseEnumWindowsOutput,
  parseOcrJson,
  parseOcrMessages,
  selectChatWindows,
} from "../../bridge/win/parse.ts";
import type { Message } from "../../src/core/types.ts";
import { parseProfile, type QqLegacyProfile } from "../../bridge/win/profile.ts";

const profile: QqLegacyProfile = parseProfile({
  version: "test",
  regions: {
    messages: { x: 0, y: 40, w: 400, h: 300 },
    input: { x: 0, y: 380, w: 400, h: 80 },
  },
  ignorePatterns: ["^\\d{1,2}:\\d{2}$"],
  lineJoinGapPx: 10,
  dmConversations: ["Alice"],
});

test("parses enum-windows output including rectangles", () => {
  const output = [
    "=== pid=1 ===",
    "hwnd=0x606EE pid=19060 visible=True iconic=False class=[TXGuiFoundation] rect=100,200,500,400 title=[Alice]",
    "hwnd=0x1234 pid=19060 visible=False iconic=False class=[TXGuiFoundation] rect=0,0,315,600 title=[QQ]",
  ].join("\n");
  const windows = parseEnumWindowsOutput(output);
  assert.equal(windows.length, 2);
  assert.deepEqual(windows[0], {
    hwnd: 0x606ee,
    pid: 19060,
    visible: true,
    iconic: false,
    className: "TXGuiFoundation",
    rect: { x: 100, y: 200, w: 500, h: 400 },
    title: "Alice",
  });
});

test("selects only visible chat windows that match the profile", () => {
  const base = {
    pid: 1,
    visible: true,
    iconic: false,
    className: "TXGuiFoundation",
    rect: { x: 0, y: 0, w: 500, h: 400 },
  };
  const windows = [
    { ...base, hwnd: 1, title: "Alice" },
    { ...base, hwnd: 2, title: "QQ" },
    { ...base, hwnd: 3, title: "Hidden", visible: false },
    { ...base, hwnd: 4, title: "Small", rect: { x: 0, y: 0, w: 100, h: 100 } },
    { ...base, hwnd: 5, title: "OtherClass", className: "Other" },
  ];
  assert.deepEqual(
    selectChatWindows(windows, profile).map((window) => window.hwnd),
    [1],
  );
});

test("groups wide and multi-line self bubbles as user messages", () => {
  const lines = [
    { x: 120, y: 80, w: 250, h: 16, text: "long self first line" },
    { x: 120, y: 100, w: 180, h: 16, text: "continued" },
    { x: 10, y: 160, w: 220, h: 16, text: "wide other" },
  ];
  const messages = parseOcrMessages(lines, profile, "Alice", 1000);
  assert.deepEqual(
    messages.map((message) => ({ sender: message.sender, text: message.text })),
    [
      { sender: "user", text: "long self first line continued" },
      { sender: "other", text: "wide other" },
    ],
  );
});

test("groups OCR lines into messages and classifies sender by bubble alignment", () => {
  const lines = [
    { x: 10, y: 60, w: 80, h: 16, text: "hello" },
    { x: 10, y: 80, w: 60, h: 16, text: "world" },
    { x: 250, y: 140, w: 80, h: 16, text: "my reply" },
    { x: 10, y: 200, w: 90, h: 16, text: "12:30" },
    { x: 10, y: 250, w: 90, h: 16, text: "second" },
    { x: 10, y: 420, w: 90, h: 16, text: "input box text" },
  ];
  const messages = parseOcrMessages(lines, profile, "Alice", 1000);
  assert.deepEqual(
    messages.map((message) => ({ sender: message.sender, text: message.text })),
    [
      { sender: "other", text: "hello world" },
      { sender: "user", text: "my reply" },
      { sender: "other", text: "second" },
    ],
  );
  for (const message of messages) {
    assert.equal(message.convId, "Alice");
    assert.equal(message.ts, 1000);
  }
  assert.equal(new Set(messages.map((message) => message.id)).size, messages.length);

  const again = parseOcrMessages(lines, profile, "Alice", 2000);
  assert.deepEqual(
    again.map((message) => message.id),
    messages.map((message) => message.id),
  );
});

test("parses OCR JSON in array and single-object form", () => {
  assert.deepEqual(
    parseOcrJson('[{"x":1,"y":2,"w":3,"h":4,"text":"a"}]'),
    [{ x: 1, y: 2, w: 3, h: 4, text: "a" }],
  );
  assert.deepEqual(parseOcrJson('{"x":1,"y":2,"w":3,"h":4,"text":"a"}'), [
    { x: 1, y: 2, w: 3, h: 4, text: "a" },
  ]);
  assert.deepEqual(parseOcrJson(""), []);
});

test("diffNewMessages detects appended messages including repeated identical texts", () => {
  const message = (sender: "other" | "user", text: string): Message => ({
    id: "x",
    convId: "c",
    sender,
    text,
    ts: 1,
  });
  assert.deepEqual(
    diffNewMessages([], [message("other", "hello")]).map((entry) => entry.text),
    ["hello"],
  );
  assert.deepEqual(
    diffNewMessages(
      [message("other", "1")],
      [message("other", "1"), message("other", "1")],
    ).map((entry) => entry.text),
    ["1"],
  );
  assert.deepEqual(
    diffNewMessages(
      [message("other", "a"), message("user", "b")],
      [message("user", "b"), message("other", "c")],
    ).map((entry) => entry.text),
    ["c"],
  );
  assert.deepEqual(
    diffNewMessages([message("other", "a")], [message("other", "a")]),
    [],
  );
  assert.deepEqual(
    diffNewMessages([message("other", "a")], [message("other", "b")]).map(
      (entry) => entry.text,
    ),
    ["b"],
  );
});

test("builds and parses approval prompts", () => {
  const prompt = {
    title: "权限请求：run command",
    detail: "类型：execute",
    options: [
      { id: "allow", label: "1. Allow" },
      { id: "deny", label: "2. Deny" },
    ],
  };
  const text = buildApprovalMessage(prompt);
  assert.match(text, /权限请求/);
  assert.match(text, /1\. Allow/);
  assert.equal(parseApprovalReply("1", prompt), "allow");
  assert.equal(parseApprovalReply("2 确认", prompt), "deny");
  assert.equal(parseApprovalReply("0", prompt), null);
  assert.equal(parseApprovalReply("nope", prompt), "invalid");
  assert.equal(parseApprovalReply("9", prompt), "invalid");
});

test("computes input click point from window and profile", () => {
  const window = {
    hwnd: 1,
    pid: 1,
    visible: true,
    iconic: false,
    className: "TXGuiFoundation",
    title: "Alice",
    rect: { x: 100, y: 200, w: 400, h: 460 },
  };
  assert.deepEqual(inputPoint(window, profile), { x: 300, y: 620 });
});

test("profile parsing applies defaults and validates regions", () => {
  assert.equal(profile.pollIntervalMs, 1500);
  assert.equal(profile.multiSessionSidebarWidth, 0);
  const configured = parseProfile({
    regions: {
      messages: { x: 0, y: 40, w: 400, h: 300 },
      input: { x: 0, y: 380, w: 400, h: 80 },
    },
    multiSessionSidebarWidth: 292,
  });
  assert.equal(configured.multiSessionSidebarWidth, 292);
  assert.throws(
    () =>
      parseProfile({
        regions: { messages: { x: 0, y: 0, w: 0, h: 10 }, input: { x: 0, y: 0, w: 1, h: 1 } },
      }),
    /positive/,
  );
  assert.throws(
    () =>
      parseProfile({
        regions: {
          messages: { x: 0, y: 40, w: 400, h: 300 },
          input: { x: 0, y: 380, w: 400, h: 80 },
        },
        multiSessionSidebarWidth: -1,
      }),
    /non-negative/,
  );
});

test("handles merged multi-session chat windows", () => {
  assert.equal(conversationTitleFromWindowTitle("黄睿等2个会话"), "黄睿");
  assert.equal(conversationTitleFromWindowTitle("黄睿等2个会话 "), "黄睿");
  assert.equal(conversationTitleFromWindowTitle("Alice"), "Alice");
  assert.equal(conversationTitleFromWindowTitle("等2个会话"), "等2个会话");

  const mergedProfile: QqLegacyProfile = { ...profile, multiSessionSidebarWidth: 292 };
  const base = {
    hwnd: 9,
    pid: 1,
    visible: true,
    iconic: false,
    className: "TXGuiFoundation",
    rect: { x: 100, y: 200, w: 1213, h: 762 },
  };
  const single = { ...base, title: "黄睿" };
  const merged = { ...base, title: "黄睿等2个会话" };
  const mergedWithSpace = { ...base, title: "黄睿等2个会话 " };
  const mainTitleMerged = { ...base, title: "QQ等2个会话" };

  assert.deepEqual(inputPoint(single, mergedProfile), { x: 300, y: 620 });
  assert.deepEqual(inputPoint(merged, mergedProfile), { x: 592, y: 620 });
  assert.deepEqual(inputPoint(mergedWithSpace, mergedProfile), { x: 592, y: 620 });
  assert.deepEqual(
    selectChatWindows([merged, mainTitleMerged], mergedProfile).map((window) => window.title),
    ["黄睿等2个会话"],
  );
  assert.deepEqual(
    conversationFromWindow(merged, { ...mergedProfile, dmConversations: ["黄睿"] }),
    { id: "黄睿", kind: "dm", title: "黄睿" },
  );
});
