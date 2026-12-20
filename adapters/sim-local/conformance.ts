import { createSimApp, type SimAppHandle } from "../../sim/app.ts";
import { sleep } from "../../src/drivers/mock-driver.ts";
import { createBridgeDrivenDriver } from "../../tests/conformance/bridge-handle.ts";
import type { ConformanceHandle } from "../../tests/conformance/suite.ts";
import { SimLocalBackend } from "./backend.ts";

export async function createConformanceHandle(
  _flags: Record<string, string>,
): Promise<ConformanceHandle> {
  const app = await createSimApp({ port: 0 });
  const backend = new SimLocalBackend({
    appUrl: app.url,
    pollIntervalMs: 20,
    approvalTimeoutMs: 5000,
  });
  const bridge = await createBridgeDrivenDriver(backend, {
    backendInfo: {
      id: "sim-local",
      manifestVersion: 1,
      capabilities: backend.capabilities,
    },
  });
  const handledPromptIds = new Set<string>();
  return {
    name: "sim-local",
    driver: bridge.driver,
    injectIncoming: (convId, text) => {
      app.injectIncoming(convId, text);
    },
    answerApproval: async (convId, prompt, optionId) => {
      const promptMessageId = await waitForAsync(
        () => findPromptMessage(app, convId, prompt.title, handledPromptIds),
        "sim approval prompt",
        3000,
      );
      handledPromptIds.add(promptMessageId);
      await sleep(20);
      const reply =
        optionId === null
          ? "0"
          : optionNumber(prompt, optionId) ?? "9";
      app.injectIncoming(convId, reply);
    },
    cleanup: async () => {
      await bridge.close();
      await app.close();
    },
  };
}

function findPromptMessage(
  app: SimAppHandle,
  convId: string,
  title: string,
  handled: Set<string>,
): string | undefined {
  return app
    .getMessages(convId)
    .find(
      (message) =>
        message.sender === "user" &&
        message.text.includes(title) &&
        !handled.has(message.id),
    )?.id;
}

function optionNumber(
  prompt: { options: Array<{ id: string }> },
  optionId: string,
): string | undefined {
  const index = prompt.options.findIndex((option) => option.id === optionId);
  return index >= 0 ? String(index + 1) : undefined;
}

async function waitForAsync<T>(
  probe: () => T | undefined,
  label: string,
  timeoutMs: number,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = probe();
    if (value) return value;
    if (Date.now() >= deadline) throw new Error(`timed out waiting for ${label}`);
    await sleep(10);
  }
}
