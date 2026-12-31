const assert = require("node:assert/strict");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { _electron } = require("playwright-core");
const { serverAddress } = require("../src/policy.cjs");

// Run against a local demo with automatic sign-in. Never supply credentials.
async function run() {
  const { origin, insecure } = serverAddress(process.argv[2]);
  const folder = mkdtempSync(path.join(tmpdir(), "prodspan-live-"));
  console.log("Workspace smoke test in", folder);
  const app = await _electron.launch({
    args: [
      path.resolve(__dirname, ".."),
      "--user-data-dir=" + path.join(folder, "profile"),
      "--disable-gpu",
      "--dark-mode",
    ],
    colorScheme: null,
    timeout: 20000,
  });
  try {
    const local = await app.firstWindow();
    if (insecure) {
      // Confirm only the caller's explicitly specified demo host.
      await app.evaluate(({ dialog }, host) => {
        dialog.showMessageBox = async (_win, options) => ({
          response: options.message === "Connect to " + host + " over HTTP?" ? 0 : 1,
        });
      }, new URL(origin).host);
    }
    const connecting = app.waitForEvent("window", { timeout: 75000 });
    await local.waitForURL("https://workspace.prodspan.invalid/overview", { timeout: 60000 });
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items
      .flatMap((item) => item.submenu?.items || [])
      .find((item) => item.label === "Connect to a Team…").click());
    const setup = await connecting;
    await setup.fill("#server", origin);
    const opening = app.waitForEvent("window", { timeout: 15000 });
    await setup.click("#connect");
    const page = await opening;
    await page.waitForURL(origin + "/overview**");
    const capture = async (name) => {
      await page.waitForTimeout(950);
      const win = await app.browserWindow(page);
      const b64 = await win.evaluate(async (target) =>
        (await target.webContents.capturePage()).toPNG().toString("base64"),
      );
      await win.dispose();
      require("node:fs").writeFileSync(path.join(folder, name + ".png"), Buffer.from(b64, "base64"));
    };
    const skip = page.getByRole("button", { name: "Skip guide" });
    await skip.waitFor();
    await capture("guide");
    await skip.click();
    await page.locator('a.rail-link[href^="/overview"][aria-current="page"]').waitFor();
    await capture("overview");
    await page.click(".expert-btn");
    await page.waitForSelector("#product-expert");
    await capture("expert");
    await page.keyboard.press("Escape");
    await page.waitForSelector("#product-expert", { state: "hidden" });
    await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
    await page.waitForSelector(".chrome-command__input");
    await capture("commands");
    await page.keyboard.press("Escape");
    await page.click('a.rail-link[href^="/signals"]');
    await page.waitForURL(origin + "/signals**");
    await page.click('a.rail-link[href^="/overview"]');
    await page.waitForURL(origin + "/overview**");
    assert.equal(await skip.isVisible(), false);
    // Only navigate the signed-in demo. No credentials, uploads or mutations.
    await page.keyboard.press(process.platform === "darwin" ? "Meta+k" : "Control+k");
    const commands = page.getByRole("combobox", { name: "Search or run a command" });
    await commands.fill("Getting started");
    await commands.press("Enter");
    await skip.waitFor();
    const choices = page.getByRole("group", { name: "Choose your starting point" });
    if (await choices.count()) {
      for (const [path, title, name] of [
        [/I have an idea/, "Validate your idea", "idea"],
        [/I’m building a product/, "Plan your launch", "build"],
        [/I already have customers/, "Understand your customers", "customers"],
      ]) {
        await choices.getByRole("button", { name: path }).click();
        await page.getByRole("heading", { level: 1, name: title }).waitFor();
        await page.getByRole("list", { name: "Setup steps" }).waitFor();
        await capture("setup-" + name);
        if (name !== "customers") await page.getByRole("button", { name: "Change path" }).click();
      }
      await page.getByRole("button", { name: "Finish later" }).click();
      await page.locator(".overview-setup").waitFor();
      await page.getByRole("button", { name: "Continue setup" }).click();
      await page.getByRole("heading", { name: "Understand your customers" }).waitFor();
      console.log("All three setup paths, switching and resume passed");
    } else {
      await skip.click();
    }
    assert.equal(await page.evaluate(() => typeof window.prodspanDesktop), "undefined");
    console.log("Guide, Skip guide, Overview, Ask expert, command palette and Signals navigation passed");
  } finally {
    await app.close();
  }
}
run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
