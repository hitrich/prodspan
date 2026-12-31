import { execFileSync } from "node:child_process";
import { access } from "node:fs/promises";

const required = ["DATABASE_URL", "CLICKHOUSE_URL", "CLICKHOUSE_PASSWORD", "REDIS_URL"];
const [major, minor] = process.versions.node.split(".").map(Number);
if (!major || major < 22 || (major === 22 && (minor ?? 0) < 14))
  throw Error("ProdSpan needs Node 22.14 or newer.");
await access("pnpm-lock.yaml");
console.log(
  "Node",
  process.versions.node,
  "· pnpm",
  execFileSync("pnpm", ["--version"], { encoding: "utf8" }).trim(),
);
const missing = required.filter((key) => !process.env[key]);
if (missing.length) {
  console.error("Missing service configuration:", missing.join(", "));
  console.error("For an isolated development database, source infra/dev-env.sh and run pnpm run doctor again.");
  process.exitCode = 1;
} else {
  await import("../packages/db/src/doctor.ts");
}
