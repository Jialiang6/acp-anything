import type { IntentDecision, IntentInput, RuntimeAiProvider } from "./provider.ts";

export interface OpenAiCompatOptions {
  baseUrl: string;
  apiKey?: string;
  model?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export class OpenAiCompatProvider implements RuntimeAiProvider {
  readonly name = "openai-compatible";
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly model: string;
  private readonly fetchImpl: typeof fetch;
  private readonly timeoutMs: number;

  constructor(options: OpenAiCompatOptions) {
    this.baseUrl = options.baseUrl.replace(/\/+$/, "");
    this.apiKey = options.apiKey;
    this.model = options.model ?? "gpt-4o-mini";
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.timeoutMs = options.timeoutMs ?? 8000;
  }

  async classifyIntent(input: IntentInput): Promise<IntentDecision> {
    const body = {
      model: this.model,
      temperature: 0,
      messages: [
        {
          role: "system",
          content:
            'Decide whether a chat message is addressed to an AI assistant. Reply with JSON only: {"accepted": boolean, "text": string}. If accepted, "text" is the message to forward to the assistant with any mention prefix removed. Never accept permission decisions.',
        },
        { role: "user", content: JSON.stringify(input) },
      ],
    };
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (this.apiKey) headers.authorization = `Bearer ${this.apiKey}`;

    const response = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!response.ok) {
      throw new Error(`runtime AI request failed: HTTP ${response.status}`);
    }
    const payload = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = payload.choices?.[0]?.message?.content;
    if (typeof content !== "string") {
      throw new Error("runtime AI response did not include message content");
    }
    const parsed = parseJsonObject(content);
    const text = typeof parsed.text === "string" ? parsed.text.trim() : "";
    const accepted = parsed.accepted === true && text.length > 0;
    return { accepted, text: accepted ? text : "" };
  }
}

function parseJsonObject(content: string): Record<string, unknown> {
  const trimmed = content.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const start = trimmed.indexOf("{");
  const end = trimmed.lastIndexOf("}");
  if (start < 0 || end <= start) {
    throw new Error("runtime AI response is not JSON");
  }
  const value: unknown = JSON.parse(trimmed.slice(start, end + 1));
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("runtime AI response must be a JSON object");
  }
  return value as Record<string, unknown>;
}
