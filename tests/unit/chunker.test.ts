import { test } from "node:test";
import assert from "node:assert/strict";
import { chunkText } from "../../src/core/chunker.ts";

test("splits text into chunks of at most maxChars", () => {
  assert.deepEqual(chunkText("abcdefg", 3), ["abc", "def", "g"]);
  assert.deepEqual(chunkText("", 3), []);
});

test("does not split surrogate pairs", () => {
  const text = "a😀b😀c";
  const chunks = chunkText(text, 2);
  assert.equal(chunks.join(""), text);
  for (const chunk of chunks) {
    assert.ok(chunk.length <= 2);
    assert.equal(chunk.isWellFormed(), true);
  }
});

test("keeps surrogate pairs intact even when maxChars is 1", () => {
  const chunks = chunkText("a😀b", 1);
  assert.deepEqual(chunks, ["a", "😀", "b"]);
  for (const chunk of chunks) {
    assert.equal(chunk.isWellFormed(), true);
  }
});

test("rejects invalid maxChars", () => {
  assert.throws(() => chunkText("abc", 0));
  assert.throws(() => chunkText("abc", 1.5));
});
