import type { RequestPermissionRequest } from "@agentclientprotocol/sdk";
import type { ApprovalPrompt } from "../../core/types.ts";

export interface ApprovalPresenter {
  readonly name: string;
  present(request: RequestPermissionRequest): ApprovalPrompt;
}

export const APPROVAL_PRESENTER_NAMES = ["zh-CN", "en"] as const;

const CHINESE_PRESENTER: ApprovalPresenter = {
  name: "zh-CN",
  present(request) {
    return {
      title: `权限请求：${toolTitle(request)}`,
      detail: describeToolCall(request, "类型：", "参数："),
      options: numberedOptions(request),
    };
  },
};

const ENGLISH_PRESENTER: ApprovalPresenter = {
  name: "en",
  present(request) {
    return {
      title: `Permission request: ${toolTitle(request)}`,
      detail: describeToolCall(request, "Kind: ", "Arguments: "),
      options: numberedOptions(request),
    };
  },
};

export function resolveApprovalPresenter(name?: string): ApprovalPresenter {
  switch (name) {
    case undefined:
    case "zh-CN":
      return CHINESE_PRESENTER;
    case "en":
      return ENGLISH_PRESENTER;
    default:
      throw new Error(
        `unknown permission presenter "${name}"; available: ${APPROVAL_PRESENTER_NAMES.join(", ")}`,
      );
  }
}

function toolTitle(request: RequestPermissionRequest): string {
  return request.toolCall.title ?? request.toolCall.toolCallId;
}

function numberedOptions(request: RequestPermissionRequest): ApprovalPrompt["options"] {
  return request.options.map((option, index) => ({
    id: option.optionId,
    label: `${index + 1}. ${option.name}`,
  }));
}

function describeToolCall(
  request: RequestPermissionRequest,
  kindLabel: string,
  rawLabel: string,
): string | undefined {
  const parts: string[] = [];
  if (request.toolCall.kind) parts.push(`${kindLabel}${request.toolCall.kind}`);
  if (request.toolCall.rawInput !== undefined && request.toolCall.rawInput !== null) {
    try {
      const raw = JSON.stringify(request.toolCall.rawInput);
      if (raw.length <= 800) parts.push(`${rawLabel}${raw}`);
    } catch {
      // ignore non-serializable raw input
    }
  }
  return parts.length > 0 ? parts.join("\n") : undefined;
}
