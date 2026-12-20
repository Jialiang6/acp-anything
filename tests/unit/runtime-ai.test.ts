import { test } from "node:test";
import assert from "node:assert/strict";
import { createFallbackClassifier } from "../../src/runtime-ai/hooks.ts";
import { OpenAiCompatProvider } from "../../src/runtime-ai/openai-provider.ts";
import { HeuristicIntentProvider } from "../../src/runtime-ai/provider.ts";

test("heuristic provider accepts a mention anywhere and strips it", async () => {
  const provider = new HeuristicIntentProvider();
  const input = { conversationTitle: "Team", kind: "group" as const, prefixes: ["@ai"] };
  assert.deepEqual(await provider.classifyIntent({ ...input, text: "please @AI check this" }), {
    accepted: true,
    text: "please check this",
  });
  assert.deepEqual(await provider.classifyIntent({ ...input, text: "@ai:   run tests" }), {
    accepted: true,
    text: "run tests",
  });
  assert.deepEqual(await provider.classifyIntent({ ...input, text: "plain chatter" }), {
    accepted: false,
    text: "",
  });
});

test("openai-compatible provider sends a chat completion request and parses JSON", async () => {
  let captured: { url: string; init: RequestInit | undefined } | undefined;
  const fakeFetch: typeof fetch = async (input, init) => {
    captured = { url: String(input), init };
    return new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: '```json\n{"accepted": true, "text": "do the thing"}\n```',
            },
          },
        ],
      }),
      { status: 200, headers: { "content-type": "application/json" } },
    );
  };
  const provider = new OpenAiCompatProvider({
    baseUrl: "http://localhost:9999/v1/",
    apiKey: "key-123",
    model: "test-model",
    fetchImpl: fakeFetch,
  });
  const decision = await provider.classifyIntent({
    text: "hey assistant do the thing",
    conversationTitle: "Team",
    kind: "group",
    prefixes: ["@ai"],
  });
  assert.deepEqual(decision, { accepted: true, text: "do the thing" });
  assert.equal(captured?.url, "http://localhost:9999/v1/chat/completions");
  const headers = captured?.init?.headers as Record<string, string>;
  assert.equal(headers.authorization, "Bearer key-123");
  const body = JSON.parse(String(captured?.init?.body)) as { model: string };
  assert.equal(body.model, "test-model");
});

test("openai-compatible provider rejects non-ok responses and malformed content", async () => {
  const notOk: typeof fetch = async () => new Response("nope", { status: 500 });
  const provider = new OpenAiCompatProvider({ baseUrl: "http://x", fetchImpl: notOk });
  await assert.rejects(
    provider.classifyIntent({ text: "hi", conversationTitle: "T", kind: "group", prefixes: [] }),
    /HTTP 500/,
  );
  const malformed: typeof fetch = async () =>
    new Response(JSON.stringify({ choices: [{ message: { content: "not json" } }] }), { status: 200 });
  const provider2 = new OpenAiCompatProvider({ baseUrl: "http://x", fetchImpl: malformed });
  await assert.rejects(
    provider2.classifyIntent({ text: "hi", conversationTitle: "T", kind: "group", prefixes: [] }),
    /not JSON/,
  );
});

test("fallback classifier returns null on provider errors", async () => {
  const classifier = createFallbackClassifier(
    { enabled: true, baseUrl: "http://unused" },
    {
      provider: {
        name: "broken",
        async classifyIntent() {
          throw new Error("upstream down");
        },
      },
    },
  );
  const originalError = console.error;
  console.error = () => {};
  try {
    const result = await classifier({
      message: { id: "1", convId: "g", sender: "other", text: "hi", ts: 1 },
      conversation: { id: "g", kind: "group", title: "Team" },
      policy: { conversations: ["g"], groupMode: "mention", mentionPrefixes: ["@ai"] },
    });
    assert.equal(result, null);
  } finally {
    console.error = originalError;
  }
});
