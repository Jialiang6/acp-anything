import { fileURLToPath } from "node:url";
import { sleep } from "../../src/drivers/mock-driver.ts";
import { createBridgeDrivenDriver } from "../../tests/conformance/bridge-handle.ts";
import type { ConformanceHandle } from "../../tests/conformance/suite.ts";
import type { OcrLine } from "./parse.ts";
import { loadProfile } from "./profile.ts";
import { QqLegacyBackend, type PowerShellRunner } from "./qq-legacy.ts";

const PROFILE_PATH = fileURLToPath(
  new URL("../../profiles/qq-9.7.20/profile.json", import.meta.url),
);

const WINDOW_LINE =
  "=== pid=1 ===\n" +
  "hwnd=0x100 pid=1 visible=True iconic=False class=[TXGuiFoundation] rect=100,200,916,762 title=[Conformance]";

export async function createConformanceHandle(
  _flags: Record<string, string>,
): Promise<ConformanceHandle> {
  const baseProfile = await loadProfile(PROFILE_PATH);
  const profile = { ...baseProfile, pollIntervalMs: 20, approvalTimeoutMs: 2000 };
  const state: { lines: OcrLine[]; sent: string[]; nextY: number } = {
    lines: [],
    sent: [],
    nextY: 180,
  };
  const runner: PowerShellRunner = async (script, args) => {
    switch (script) {
      case "enum-windows.ps1":
        return WINDOW_LINE;
      case "capture-window.ps1":
        return "printwindow=True";
      case "ocr.ps1":
        return JSON.stringify(state.lines);
      case "input.ps1": {
        const index = args.indexOf("-Text");
        state.sent.push(index >= 0 ? (args[index + 1] ?? "") : "");
        return "sent";
      }
      default:
        throw new Error(`unexpected script: ${script}`);
    }
  };
  const backend = new QqLegacyBackend(profile, { runPowerShell: runner });
  const bridge = await createBridgeDrivenDriver(backend, {
    backendInfo: {
      id: "qq-legacy",
      manifestVersion: 1,
      capabilities: backend.capabilities,
    },
  });
  const handledPromptTexts = new Set<string>();
  const pushIncomingLine = (text: string): void => {
    const y = state.nextY;
    state.nextY += 60;
    state.lines.push({
      x: 100,
      y,
      w: Math.min(400, Math.max(40, text.length * 10)),
      h: 18,
      text,
    });
  };
  return {
    name: "qq-legacy-fixture",
    driver: bridge.driver,
    injectIncoming: (_convId, text) => {
      pushIncomingLine(text);
    },
    answerApproval: async (_convId, prompt, optionId) => {
      const promptText = await waitForAsync(
        () =>
          state.sent.find(
            (text) => text.includes(prompt.title) && !handledPromptTexts.has(text),
          ),
        "qq approval prompt",
        3000,
      );
      handledPromptTexts.add(promptText);
      await sleep(20);
      const reply =
        optionId === null
          ? "0"
          : (() => {
              const index = prompt.options.findIndex((option) => option.id === optionId);
              return index >= 0 ? String(index + 1) : "9";
            })();
      pushIncomingLine(reply);
    },
    cleanup: async () => {
      await bridge.close();
    },
  };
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
