export interface IntentInput {
  text: string;
  conversationTitle: string;
  kind: "dm" | "group";
  prefixes: string[];
}

export interface IntentDecision {
  accepted: boolean;
  text: string;
}

export interface RuntimeAiProvider {
  readonly name: string;
  classifyIntent(input: IntentInput): Promise<IntentDecision>;
}

/**
 * Deterministic fallback used when no model provider is configured: a group
 * message counts as addressing the agent if a mention prefix appears anywhere.
 */
export class HeuristicIntentProvider implements RuntimeAiProvider {
  readonly name = "heuristic";

  async classifyIntent(input: IntentInput): Promise<IntentDecision> {
    const lower = input.text.toLowerCase();
    for (const prefix of input.prefixes) {
      const index = lower.indexOf(prefix.toLowerCase());
      if (index < 0) continue;
      const text = `${input.text.slice(0, index)} ${input.text.slice(index + prefix.length)}`
        .replace(/\s+/g, " ")
        .replace(/^[\s:：,，]+|[\s:：,，]+$/g, "")
        .trim();
      if (text) return { accepted: true, text };
    }
    return { accepted: false, text: "" };
  }
}
