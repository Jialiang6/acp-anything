import type { TargetConfig } from "../config/schema.ts";
import type { TargetDriver } from "../core/driver.ts";
import type { Conversation } from "../core/types.ts";
import { resolveTargetDescriptor } from "../targets/registry.ts";
import { MockDriver } from "./mock-driver.ts";
import { WsDriver } from "./ws-driver.ts";

export interface TargetDriverHooks {
  onMockSend?: (convId: string, text: string) => void;
}

export async function createTargetDriver(
  target: TargetConfig,
  hooks: TargetDriverHooks = {},
): Promise<TargetDriver> {
  if (target.driver === "mock") {
    const conversations = target.options.conversations as Conversation[];
    return new MockDriver(conversations, {
      ...(hooks.onMockSend ? { onSend: hooks.onMockSend } : {}),
    });
  }

  const descriptor = resolveTargetDescriptor(target.driver);
  if (!descriptor || descriptor.kind !== "adapter") {
    throw new Error(`unknown target driver: ${target.driver}`);
  }

  switch (descriptor.driver) {
    case "bridge-ws": {
      const bridge = target.options.bridge as { url: string; token?: string } | undefined;
      if (!bridge) {
        throw new Error(`missing bridge options for target: ${target.driver}`);
      }
      const driver = new WsDriver(bridge);
      await driver.connect();
      return driver;
    }
    default:
      throw new Error(
        `unsupported driver kind "${descriptor.driver}" for target "${target.driver}"`,
      );
  }
}
