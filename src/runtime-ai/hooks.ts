import type { RuntimeAiConfig } from "../config/schema.ts";
import type { Conversation, Message } from "../core/types.ts";
import type { TriggerPolicy } from "../core/trigger.ts";
import { OpenAiCompatProvider } from "./openai-provider.ts";
import type { RuntimeAiProvider } from "./provider.ts";

export interface FallbackClassifierInput {
  message: Message;
  conversation: Conversation;
  policy: TriggerPolicy;
}

export type FallbackClassifier = (
  input: FallbackClassifierInput,
) => Promise<{ accepted: boolean; text: string } | null>;

export function createFallbackClassifier(
  config: RuntimeAiConfig,
  deps: { provider?: RuntimeAiProvider } = {},
): FallbackClassifier {
  if (!config.enabled) {
    throw new Error("runtime AI is not enabled");
  }
  if (!config.baseUrl && !deps.provider) {
    throw new Error("runtimeAi.baseUrl is required when runtime AI is enabled");
  }
  const provider =
    deps.provider ??
    new OpenAiCompatProvider({
      baseUrl: config.baseUrl ?? "",
      ...(config.apiKey ? { apiKey: config.apiKey } : {}),
      ...(config.model ? { model: config.model } : {}),
    });

  return async ({ message, conversation, policy }) => {
    try {
      const decision = await provider.classifyIntent({
        text: message.text,
        conversationTitle: conversation.title,
        kind: conversation.kind,
        prefixes: policy.mentionPrefixes ?? ["@ai"],
      });
      if (!decision.accepted) return null;
      const text = decision.text.trim();
      return text ? { accepted: true, text } : null;
    } catch (error) {
      console.error("[runtime-ai] classification failed", error);
      return null;
    }
  };
}
