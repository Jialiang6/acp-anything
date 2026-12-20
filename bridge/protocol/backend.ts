import type { ApprovalPrompt, Conversation, Message } from "../../src/core/types.ts";
import type { BridgeCapabilities } from "./protocol.ts";

export interface BridgeBackendFactoryOptions {
  profilePath?: string;
  flags: Record<string, string>;
}

export type BridgeBackendFactory = (
  options: BridgeBackendFactoryOptions,
) => Promise<BridgeBackend> | BridgeBackend;

export interface BridgeBackend {
  readonly backendId?: string;
  readonly manifestVersion?: number;
  readonly capabilities?: BridgeCapabilities;
  start(onEvent: (message: Message) => void): Promise<void>;
  stop(): Promise<void>;
  listConversations(): Promise<Conversation[]>;
  readMessages(convId: string, since?: string): Promise<Message[]>;
  sendMessage(convId: string, text: string): Promise<{ id: string }>;
  requestApproval(convId: string, prompt: ApprovalPrompt): Promise<string | null>;
}
