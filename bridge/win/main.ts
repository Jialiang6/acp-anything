import { runBridgeCli } from "../main.ts";

console.warn(
  "[bridge] bridge/win/main.ts is deprecated; use bridge/main.ts --backend qq-legacy --profile <path>",
);

runBridgeCli(process.argv.slice(2), { defaultBackend: "qq-legacy" }).catch((error) => {
  console.error(`[bridge] fatal: ${error instanceof Error ? error.stack : String(error)}`);
  process.exit(1);
});
