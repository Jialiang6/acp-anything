import type { Conversation, Message } from "./types.ts";

export interface TriggerPolicy {
  /** Conversations allowed to drive the agent. */
  conversations: string[];
  /** Group conversations only respond when mentioned explicitly. */
  groupMode?: "disabled" | "mention";
  mentionPrefixes?: string[];
}

export interface TriggerDecision {
  accepted: boolean;
  text: string;
  reason?: string;
}

const DEFAULT_MENTION_PREFIXES = ["@ai"];

export function evaluateTrigger(
  message: Message,
  conversation: Conversation,
  policy: TriggerPolicy,
): TriggerDecision {
  if (message.sender !== "other") {
    return { accepted: false, text: "", reason: "not-from-other" };
  }
  if (!policy.conversations.includes(conversation.id)) {
    return { accepted: false, text: "", reason: "conversation-not-watched" };
  }

  const raw = message.text.trim();
  if (!raw) {
    return { accepted: false, text: "", reason: "empty" };
  }

  if (conversation.kind === "dm") {
    return { accepted: true, text: raw };
  }

  const groupMode = policy.groupMode ?? "disabled";
  if (groupMode === "disabled") {
    return { accepted: false, text: "", reason: "group-disabled" };
  }

  const prefixes = policy.mentionPrefixes ?? DEFAULT_MENTION_PREFIXES;
  for (const prefix of prefixes) {
    if (raw.toLowerCase().startsWith(prefix.toLowerCase())) {
      const text = raw.slice(prefix.length).replace(/^[\s:：,，]+/, "").trim();
      if (!text) {
        return { accepted: false, text: "", reason: "empty-mention" };
      }
      return { accepted: true, text };
    }
  }
  return { accepted: false, text: "", reason: "not-mentioned" };
}
