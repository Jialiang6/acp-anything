import type {
  RequestPermissionRequest,
  RequestPermissionResponse,
} from "@agentclientprotocol/sdk";
import type { TargetDriver } from "../../core/driver.ts";
import type { Conversation } from "../../core/types.ts";
import {
  resolveApprovalPresenter,
  type ApprovalPresenter,
} from "./permission-presenter.ts";

export interface PermissionCapabilityOptions {
  driver: TargetDriver;
  timeoutMs?: number;
  allowGroupApprovals?: boolean;
  presenter?: ApprovalPresenter;
}

const CANCELLED: RequestPermissionResponse = { outcome: { outcome: "cancelled" } };

export class PermissionCapability {
  private readonly driver: TargetDriver;
  private readonly timeoutMs: number;
  private readonly allowGroupApprovals: boolean;
  private readonly presenter: ApprovalPresenter;

  constructor(options: PermissionCapabilityOptions) {
    this.driver = options.driver;
    this.timeoutMs = options.timeoutMs ?? 120_000;
    this.allowGroupApprovals = options.allowGroupApprovals ?? false;
    this.presenter = options.presenter ?? resolveApprovalPresenter();
  }

  async request(
    conversation: Conversation,
    request: RequestPermissionRequest,
  ): Promise<RequestPermissionResponse> {
    if (conversation.kind === "group" && !this.allowGroupApprovals) {
      return CANCELLED;
    }
    if (request.options.length === 0) {
      return CANCELLED;
    }

    const prompt = this.presenter.present(request);

    const selected = await withTimeout(
      this.driver.requestApproval(conversation.id, prompt),
      this.timeoutMs,
      null,
    );
    if (selected === null) {
      return CANCELLED;
    }
    if (!request.options.some((option) => option.optionId === selected)) {
      return CANCELLED;
    }
    return { outcome: { outcome: "selected", optionId: selected } };
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}
