import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright-core";

// Only the installer tests enable a temporary loopback debugging endpoint.
// Use the real executable with its release fuses intact, in a fresh profile.
const [, , exe, profile, phase] = process.argv;
assert(phase === "first" || phase === "reopen");
const project = "Field notes";
const state = path.join(profile, "local-workspace", "state.json");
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
  const deadline = Date.now() + 30000;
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
      .find((p) => p.url() === "prodspan://setup/renderer/local.html");
    if (page) return page;
    await delay(100);
  }
  throw new Error("Installed app did not open a local workspace. " + output.slice(-1200));
}

try {
  const page = await localPage();
  page.setDefaultTimeout(15000);
  await page.getByTestId("local-ready").waitFor();
  await page.context().setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
  const title = page.getByTestId("project-name");
  if (phase === "first") {
    await title.filter({ hasText: "Cutroom" }).waitFor();
    await page.locator('nav [data-page="feedback"]').click();
    await page.locator('[data-action="suggest"][data-intent="themes"]').click();
    const answer = page.getByTestId("answer");
    await answer.waitFor();
    await answer.locator("details").first().waitFor();
    await page.keyboard.press("Escape");
    await answer.waitFor({ state: "hidden" });
    await page.locator('[data-action="new-product"]').click();
    const dialog = page.locator("dialog[open]");
    await dialog.locator('[name="name"]').fill(project);
    await dialog.locator('[name="description"]').fill("Record and organize field interviews.");
    await dialog.locator('[name="audience"]').fill("Design researchers");
    await dialog.locator('button[type="submit"]').click();
  }
  await title.filter({ hasText: project }).waitFor();
  const saved = JSON.parse(await readFile(state, "utf8"));
  const active = saved.projects.find((p) => p.id === saved.activeProjectId);
  assert.equal(active.name, project);
  assert.equal(active.example, false);
  console.log(phase === "first"
    ? "Analyzed sample feedback and saved a new product offline."
    : "Reopened the installed app and found the saved product.");
  await page.close();
  if (process.platform !== "darwin") {
    await Promise.race([exited, delay(15000, null, { ref: false })]);
    assert.equal(child.exitCode, 0, "The installed app did not close normally.");
  }
} finally {
  await browser?.close().catch(() => {});
  if (child.exitCode === null && !child.signalCode) child.kill();
  const kill = setTimeout(() => child.kill("SIGKILL"), 5000);
  await exited;
  clearTimeout(kill);
}
