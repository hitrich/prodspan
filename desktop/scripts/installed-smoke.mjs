import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";
import { verifyFullWorkspace } from "../tests/full.cjs";

// Only the installer tests enable a temporary loopback debugging endpoint.
// Use the real executable with its release fuses intact, in a fresh profile.
const [, , exe, profile, phase] = process.argv;
assert(phase === "first" || phase === "reopen");
const state = path.join(profile, "acceptance.json");
const portFile = path.join(profile, "DevToolsActivePort");
const readPort = async () => (await readFile(portFile, "utf8").catch(() => "")).trim();
if (phase === "first") await mkdir(profile);
else await readFile(state);
const previousPort = await readPort();
const child = spawn(exe, [
  "--user-data-dir=" + profile,
  "--remote-debugging-address=127.0.0.1",
  "--remote-debugging-port=0",
  "--disable-gpu",
], { stdio: ["ignore", "ignore", "pipe"] });
const exited = once(child, "exit");
let output = "";
child.stderr.on("data", (data) => { output += data; });
let browser;

async function localPage() {
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline && child.exitCode === null && !child.signalCode) {
    if (!browser) {
      // A Windows GUI executable may omit the startup message on stderr.
      const port = await readPort();
      const match = port !== previousPort && port.match(/^(\d+)\r?\n(\/devtools\/browser\/[\w-]+)$/);
      const url = output.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[\w-]+)/)?.[1]
        || (match && "ws://127.0.0.1:" + match[1] + match[2]);
      if (url) browser = await chromium.connectOverCDP(url, { timeout: 10000 });
    }
    const page = browser?.contexts().flatMap((context) => context.pages())
      .find((p) => p.url().startsWith("https://workspace.prodspan.invalid/overview"));
    if (page) return page;
    await delay(100);
  }
  throw new Error("Installed app did not open a local workspace. " + output.slice(-1200));
}

try {
  const page = await localPage();
  await verifyFullWorkspace(page, profile, phase);
  await page.close();
  if (process.platform === "darwin") child.kill("SIGTERM");
  if (process.platform !== "darwin") {
    await Promise.race([exited, delay(15000, null, { ref: false })]);
    assert.equal(child.exitCode, 0, "The installed app did not close normally.");
  }
} finally {
  if (process.platform === "darwin" && child.exitCode === null) {
    await Promise.race([exited, delay(15000, null, { ref: false })]);
  }
  await browser?.close().catch(() => {});
  if (child.exitCode === null && !child.signalCode) child.kill();
  const kill = setTimeout(() => child.kill("SIGKILL"), 5000);
  await exited;
  clearTimeout(kill);
}
