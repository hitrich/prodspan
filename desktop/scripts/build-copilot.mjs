import { execFileSync } from "node:child_process";
import path from "node:path";
const root = path.resolve(import.meta.dirname, "..");
execFileSync(process.execPath, [
  path.join(root, "embedded/copilot/prepare.mjs"), path.join(root, "runtime"),
], { stdio: "inherit" });
