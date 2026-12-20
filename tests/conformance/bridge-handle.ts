import { BridgeServer, type BridgeServerOptions } from "../../bridge/protocol/server.ts";
import type { BridgeBackend } from "../../bridge/protocol/backend.ts";
import type { TargetDriver } from "../../src/core/driver.ts";
import { WsDriver } from "../../src/drivers/ws-driver.ts";

export interface BridgeDrivenHandle {
  driver: TargetDriver;
  close(): Promise<void>;
}

export async function createBridgeDrivenDriver(
  backend: BridgeBackend,
  options: { token?: string; backendInfo?: BridgeServerOptions["backendInfo"] } = {},
): Promise<BridgeDrivenHandle> {
  const token = options.token ?? "conformance-token";
  const server = new BridgeServer({
    backend,
    host: "127.0.0.1",
    port: 0,
    token,
    logger: () => {},
    ...(options.backendInfo ? { backendInfo: options.backendInfo } : {}),
  });
  const { url } = await server.start();
  const driver = new WsDriver({ url, token });
  try {
    await driver.connect();
  } catch (error) {
    await server.stop();
    throw error;
  }
  return {
    driver,
    close: async () => {
      await driver.dispose();
      await server.stop();
    },
  };
}
