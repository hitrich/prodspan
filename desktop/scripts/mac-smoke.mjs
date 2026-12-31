import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";

// Exercise the copied, fuse-protected app, with its own disposable user data.
// The local debugging endpoint exists only during this opt-in packaging test.
export async function smokeTest(app, profile) {
  const child = spawn(path.join(app, "Contents/MacOS/ProdSpan"), [
    "--user-data-dir=" + profile,
    "--remote-debugging-address=127.0.0.1",
    "--remote-debugging-port=0",
    "--disable-gpu",
  ], { stdio: ["ignore", "ignore", "pipe"] });
  let output = "";
  let browser;
  child.stderr.on("data", (data) => { output += data; });
  const exited = once(child, "exit");
  try {
    const deadline = Date.now() + 20000;
    while (Date.now() < deadline && child.exitCode === null && !child.signalCode) {
      const url = output.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:\d+\/devtools\/browser\/[\w-]+)/)?.[1];
      if (url && !browser) browser = await chromium.connectOverCDP(url, { timeout: 10000 });
      const page = browser?.contexts().flatMap((context) => context.pages())
        .find((p) => p.url() === "prodspan://setup/renderer/index.html");
      if (page) {
        await page.locator("#get-started").click({ timeout: 10000 });
        await page.locator("#server").waitFor({ timeout: 10000 });
        assert.equal(await page.locator("#server").inputValue(), "");
        console.log("Fresh install opened the welcome screen and workspace form.");
        return;
      }
      await delay(100);
    }
    throw new Error("The installed app never opened setup. " + output.slice(-1200));
  } finally {
    await browser?.close().catch(() => {});
    if (child.exitCode === null && !child.signalCode) child.kill();
    const kill = setTimeout(() => child.kill("SIGKILL"), 5000);
    await exited;
    clearTimeout(kill);
  }
}
