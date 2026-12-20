import { loadProfile } from "../../bridge/win/profile.ts";
import { QqLegacyBackend } from "../../bridge/win/qq-legacy.ts";
import { BridgeServer } from "../../bridge/win/server.ts";
import { WsDriver } from "../../src/drivers/ws-driver.ts";

const profilePath = process.argv[2];
if (!profilePath) {
  console.error("usage: node re-tools/win/smoke-bridge.ts <profile.json>");
  process.exit(1);
}

const profile = await loadProfile(profilePath);
const backend = new QqLegacyBackend(profile);
const server = new BridgeServer({
  backend,
  host: "127.0.0.1",
  port: 0,
  token: "smoke-token",
});
const { url } = await server.start();
const driver = new WsDriver({ url, token: "smoke-token" });
await driver.connect();
try {
  const conversations = await driver.listConversations();
  console.log(`bridge ok at ${url}; conversations=${JSON.stringify(conversations)}`);
  for (const conversation of conversations) {
    const messages = await driver.readMessages(conversation.id);
    console.log(
      `messages(${conversation.id})=${messages.length} ${JSON.stringify(messages.slice(0, 5))}`,
    );
  }
} finally {
  await driver.dispose();
  await server.stop();
}
