import type {
  RequestPermissionRequest,
  RequestPermissionResponse,
} from "@agentclientprotocol/sdk";
import type { Workspace } from "../acp/capabilities/workspace.ts";
import { PermissionCapability } from "../acp/capabilities/permission.ts";
import type { ApprovalPresenter } from "../acp/capabilities/permission-presenter.ts";
import { chunkText } from "./chunker.ts";
import type { TargetDriver } from "./driver.ts";
import { EchoGuard } from "./echo-guard.ts";
import { SerialQueue } from "./serial-queue.ts";
import { SessionStore } from "./session-store.ts";
import { evaluateTrigger, type TriggerPolicy } from "./trigger.ts";
import type { Conversation, Message } from "./types.ts";

export interface AgentHost {
  initialize(): Promise<unknown>;
  createSession(cwd: string): Promise<string>;
  loadSession(sessionId: string, cwd: string): Promise<boolean>;
  prompt(sessionId: string, text: string): Promise<{ stopReason: string; text: string }>;
}

export type MessageClassifier = (input: {
  message: Message;
  conversation: Conversation;
  policy: TriggerPolicy;
}) => Promise<{ accepted: boolean; text: string } | null>;

export interface SessionManagerOptions {
  driver: TargetDriver;
  workspace: Workspace;
  trigger: TriggerPolicy;
  stateFile?: string;
  outputChunkChars?: number;
  queueLimit?: number;
  permissionTimeoutMs?: number;
  allowGroupApprovals?: boolean;
  permissionPresenter?: ApprovalPresenter;
  fallbackClassifier?: MessageClassifier;
  logger?: (message: string, error?: unknown) => void;
}

export class SessionManager {
  private readonly driver: TargetDriver;
  private readonly workspace: Workspace;
  private readonly trigger: TriggerPolicy;
  private readonly echoGuard = new EchoGuard();
  private readonly queues = new Map<string, SerialQueue>();
  private readonly store: SessionStore;
  private readonly permission: PermissionCapability;
  private readonly conversations = new Map<string, Conversation>();
  private readonly sessions: Record<string, string> = {};
  private readonly loadedSessions = new Set<string>();
  private readonly sessionToConv = new Map<string, string>();
  private readonly outputChunkChars: number;
  private readonly queueLimit: number;
  private readonly fallbackClassifier: MessageClassifier | undefined;
  private readonly logger: (message: string, error?: unknown) => void;

  private agent: AgentHost | null = null;
  private unsubscribe: (() => void) | null = null;
  private started = false;
  private pendingSeq = 0;

  constructor(options: SessionManagerOptions) {
    this.driver = options.driver;
    this.workspace = options.workspace;
    this.trigger = options.trigger;
    this.store = new SessionStore(options.stateFile);
    this.outputChunkChars = options.outputChunkChars ?? 1500;
    this.queueLimit = options.queueLimit ?? 20;
    this.fallbackClassifier = options.fallbackClassifier;
    this.logger = options.logger ?? ((message, error) => console.error(message, error ?? ""));
    this.permission = new PermissionCapability({
      driver: options.driver,
      timeoutMs: options.permissionTimeoutMs,
      allowGroupApprovals: options.allowGroupApprovals,
      ...(options.permissionPresenter ? { presenter: options.permissionPresenter } : {}),
    });
  }

  attachAgent(agent: AgentHost): void {
    if (this.agent) throw new Error("agent already attached");
    this.agent = agent;
  }

  async start(): Promise<void> {
    if (this.started) throw new Error("session manager already started");
    if (!this.agent) throw new Error("attachAgent must be called before start");
    await this.agent.initialize();

    const stored = await this.store.load();
    for (const [convId, sessionId] of Object.entries(stored)) {
      this.sessions[convId] = sessionId;
      this.sessionToConv.set(sessionId, convId);
    }
    await this.refreshConversations();

    this.unsubscribe = this.driver.onMessage((message) => {
      void this.handleIncoming(message);
    });
    this.started = true;
  }

  async stop(): Promise<void> {
    if (!this.started) return;
    this.started = false;
    this.unsubscribe?.();
    this.unsubscribe = null;
    await this.drain();
  }

  drain(): Promise<void> {
    return Promise.all([...this.queues.values()].map((queue) => queue.drain())).then(() => {});
  }

  sessionIdFor(convId: string): string | undefined {
    return this.sessions[convId];
  }

  async handlePermission(
    sessionId: string,
    request: RequestPermissionRequest,
  ): Promise<RequestPermissionResponse> {
    const convId = this.sessionToConv.get(sessionId);
    if (!convId) return { outcome: { outcome: "cancelled" } };
    let conversation = this.conversations.get(convId);
    if (!conversation) {
      await this.refreshConversations();
      conversation = this.conversations.get(convId);
    }
    if (!conversation) return { outcome: { outcome: "cancelled" } };
    return this.permission.request(conversation, request);
  }

  private async refreshConversations(): Promise<void> {
    const list = await this.driver.listConversations();
    this.conversations.clear();
    for (const conversation of list) {
      this.conversations.set(conversation.id, conversation);
    }
  }

  private async handleIncoming(message: Message): Promise<void> {
    if (!this.started) return;
    if (this.echoGuard.isEcho(message)) return;

    let conversation = this.conversations.get(message.convId);
    if (!conversation) {
      try {
        await this.refreshConversations();
      } catch (error) {
        this.logger(`failed to refresh conversations`, error);
        return;
      }
      conversation = this.conversations.get(message.convId);
    }
    if (!conversation) return;

    let decision = evaluateTrigger(message, conversation, this.trigger);
    if (!decision.accepted && decision.reason === "not-mentioned" && this.fallbackClassifier) {
      try {
        const fallback = await this.fallbackClassifier({
          message,
          conversation,
          policy: this.trigger,
        });
        if (fallback?.accepted && fallback.text.trim()) {
          decision = { accepted: true, text: fallback.text.trim() };
        }
      } catch (error) {
        this.logger("runtime AI fallback classifier failed", error);
      }
    }
    if (!decision.accepted) return;

    const queue = this.queueFor(conversation.id);
    const accepted = queue.enqueue(() => this.processMessage(conversation, decision.text));
    if (!accepted) {
      this.logger(`queue full for conversation ${conversation.id}, dropping message ${message.id}`);
    }
  }

  private queueFor(convId: string): SerialQueue {
    let queue = this.queues.get(convId);
    if (!queue) {
      queue = new SerialQueue(this.queueLimit, (error) => {
        this.logger(`message processing failed for ${convId}`, error);
      });
      this.queues.set(convId, queue);
    }
    return queue;
  }

  private async processMessage(conversation: Conversation, text: string): Promise<void> {
    const agent = this.requireAgent();
    const sessionId = await this.ensureSession(conversation.id);
    const result = await agent.prompt(sessionId, text);
    const reply = result.text.trim();
    if (!reply) return;

    for (const chunk of chunkText(reply, this.outputChunkChars)) {
      const cancelExpect = this.echoGuard.expect(chunk);
      let sent: { id: string };
      try {
        sent = await this.driver.sendMessage(conversation.id, chunk);
      } catch (error) {
        cancelExpect();
        throw error;
      }
      this.echoGuard.recordId(sent.id);
    }
  }

  private async ensureSession(convId: string): Promise<string> {
    const agent = this.requireAgent();
    let sessionId = this.sessions[convId];
    if (sessionId && this.loadedSessions.has(sessionId)) return sessionId;

    if (sessionId) {
      const loaded = await agent.loadSession(sessionId, this.workspace.root);
      if (loaded) {
        this.loadedSessions.add(sessionId);
        return sessionId;
      }
    }

    sessionId = await agent.createSession(this.workspace.root);
    this.sessions[convId] = sessionId;
    this.loadedSessions.add(sessionId);
    this.sessionToConv.set(sessionId, convId);
    await this.store.save(this.sessions);
    return sessionId;
  }

  private requireAgent(): AgentHost {
    if (!this.agent) throw new Error("agent not attached");
    return this.agent;
  }
}
