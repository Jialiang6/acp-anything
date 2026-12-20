import type { Conversation } from "../../src/core/types.ts";
import { MockDriver, waitFor } from "../../src/drivers/mock-driver.ts";
import type { ConformanceHandle } from "./suite.ts";

const MOCK_CONVERSATIONS: Conversation[] = [
  { id: "dm-1", kind: "dm", title: "Alice" },
  { id: "group-1", kind: "group", title: "Team" },
];

export function createMockConformanceHandle(): ConformanceHandle {
  const mock = new MockDriver(MOCK_CONVERSATIONS);
  return {
    name: "mock",
    driver: mock,
    injectIncoming: (convId, text) => {
      mock.inject({ convId, text });
    },
    answerApproval: async (convId, prompt, optionId) => {
      await waitFor(
        () => (mock.pendingPrompts(convId).length > 0 ? true : undefined),
        "mock approval prompt",
      );
      const valid =
        optionId !== null && prompt.options.some((option) => option.id === optionId);
      mock.replyApproval(convId, valid ? optionId : null);
    },
    cleanup: async () => {
      await mock.dispose();
    },
  };
}
