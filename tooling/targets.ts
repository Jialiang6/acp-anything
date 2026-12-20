import { listTargets } from "../src/targets/registry.ts";

const args = process.argv.slice(2);
if (args.includes("--help") || args.includes("-h")) {
  console.log("Usage: node tooling/targets.ts [--json]");
  process.exit(0);
}

const targets = listTargets();
if (args.includes("--json")) {
  console.log(
    JSON.stringify(
      targets.map((target) => ({
        id: target.id,
        aliases: target.aliases,
        displayName: target.displayName,
        driver: target.driver,
        kind: target.kind,
        accessLayer: target.accessLayer,
        platform: target.platform ?? null,
        capabilities: target.capabilities,
      })),
      null,
      2,
    ),
  );
  process.exit(0);
}

console.log("id\taliases\tdriver\tlayer\tplatform\tprofile\tname");
for (const target of targets) {
  console.log(
    [
      target.id,
      target.aliases.join(",") || "-",
      target.driver,
      target.accessLayer,
      target.platform ?? "-",
      target.manifest?.profile?.schema ?? "-",
      target.displayName,
    ].join("\t"),
  );
}
