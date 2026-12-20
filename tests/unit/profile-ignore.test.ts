import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { parseApprovalReply, parseOcrMessages } from "../../bridge/win/parse.ts";
import { parseProfile, type QqLegacyProfile } from "../../bridge/win/profile.ts";

const profilePath = fileURLToPath(
  new URL("../../profiles/qq-9.7.20/profile.json", import.meta.url),
);

async function loadShippedProfile(): Promise<QqLegacyProfile> {
  return parseProfile(JSON.parse(await readFile(profilePath, "utf8")));
}

test("shipped profile filters OCR date/time noise but keeps numeric replies", async () => {
  const profile = await loadShippedProfile();
  const patterns = profile.ignorePatterns.map((pattern) => new RegExp(pattern));
  const ignored = (text: string): boolean => patterns.some((pattern) => pattern.test(text));

  assert.equal(ignored("2026 / 1 2 / 19 23 ： 53 ： 52"), true);
  assert.equal(ignored("23 ： 53 ： 52"), true);
  assert.equal(ignored("2025/12/19"), true);
  assert.equal(ignored("2025-12-19"), true);
  assert.equal(ignored("口 0"), true);
  assert.equal(ignored("关闭旧"), true);
  assert.equal(ignored("广 消 息 漫 游"), true);
  assert.equal(ignored("可 查 看 在 其 他 设 备 产 生 的 聊 天 记 录 。"), true);

  for (const text of ["1", "2", "0", "666", "12-30", "hello", "你好"]) {
    assert.equal(ignored(text), false, `unexpectedly ignored: ${text}`);
  }
});

test("shipped profile OCR parsing keeps approval replies and drops noise", async () => {
  const profile = await loadShippedProfile();
  const lines = [
    { x: 369, y: 144, w: 176, h: 14, text: "2026 / 1 2 / 19 23 ： 53 ： 52" },
    { x: 767, y: 170, w: 119, h: 40, text: "口 0" },
    { x: 400, y: 200, w: 20, h: 14, text: "1" },
    { x: 400, y: 270, w: 20, h: 14, text: "0" },
    { x: 400, y: 340, w: 30, h: 14, text: "666" },
  ];
  const messages = parseOcrMessages(lines, profile, "八月十五", 1000);
  assert.deepEqual(
    messages.map((message) => ({ sender: message.sender, text: message.text })),
    [
      { sender: "other", text: "1" },
      { sender: "other", text: "0" },
      { sender: "other", text: "666" },
    ],
  );

  const prompt = {
    title: "权限请求：run command",
    options: [
      { id: "allow", label: "1. Allow" },
      { id: "deny", label: "2. Deny" },
    ],
  };
  const first = messages[0];
  const second = messages[1];
  assert.ok(first && second);
  assert.equal(parseApprovalReply(first.text, prompt), "allow");
  assert.equal(parseApprovalReply(second.text, prompt), null);
});

test("shipped profile joins wide multi-line self bubbles into one user message", async () => {
  const profile = await loadShippedProfile();
  const lines = [
    { x: 430, y: 100, w: 381, h: 19, text: "[ACP 权 限 请 求 ] 权 限 请 求 ： live" },
    { x: 430, y: 140, w: 109, h: 20, text: "类 型 ： live" },
    { x: 430, y: 180, w: 88, h: 19, text: "1 ． Allow" },
    { x: 430, y: 220, w: 86, h: 25, text: "2 ． Deny" },
    { x: 430, y: 260, w: 337, h: 22, text: "回 复 对 应 编 号 确 认 ， 回 复 0 取 消" },
  ];
  const messages = parseOcrMessages(lines, profile, "Alice", 1000);
  assert.equal(messages.length, 1);
  assert.equal(messages[0]?.sender, "user");
  assert.match(messages[0]?.text ?? "", /ACP 权 限 请 求/);
  assert.match(messages[0]?.text ?? "", /2 ． Deny/);
});
