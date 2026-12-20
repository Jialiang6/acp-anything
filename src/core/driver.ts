import type { ApprovalPrompt, Conversation, Message } from "./types.ts";

/**
 * Interaction surface exposed by a target application.
 *
 * Approval replies are consumed by the driver itself: a message that answers
 * a pending `requestApproval` must not also be emitted through `onMessage`.
 */
export interface TargetDriver {
  listConversations(): Promise<Conversation[]>;
  readMessages(convId: string, since?: string): Promise<Message[]>;
  sendMessage(convId: string, text: string): Promise<{ id: string }>;
  onMessage(callback: (message: Message) => void): () => void;
  /**
   * Prompts the user for a decision and resolves with the selected option id,
   * or `null` when the user cancels or the prompt times out.
   */
  requestApproval(convId: string, prompt: ApprovalPrompt): Promise<string | null>;
  dispose?(): Promise<void> | void;
}
