const assert = require("node:assert/strict");
const { mkdtempSync, readFileSync, realpathSync } = require("node:fs");
const { createServer } = require("node:http");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { _electron } = require("playwright-core");
const { START, PERSONAL } = require("../src/policy.cjs");

// Electron canonicalizes the profile path, including /var → /private/var on macOS.
const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "prodspan-desktop-")));
const profile = path.join(scratch, "profile");
console.log("Desktop smoke test in", scratch);
let online = true;
let application;

function testServer() {
  const server = createServer((req, res) => {
    if (!online) return res.writeHead(503).end();
    if (req.url === "/v1/auth/options") {
      return res.writeHead(200, { "Content-Type": "application/json" }).end('{"signup":false,"oidc":false}');
    }
    res
      .writeHead(200, { "Content-Type": "text/html" })
      .end(
        '<!doctype html><h1>Overview</h1><a target="_blank" href="https://example.org/evidence">Evidence</a>',
      );
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () =>
      resolve({ origin: "http://127.0.0.1:" + server.address().port, server }),
    );
  });
}

async function start() {
  application = await _electron.launch({
    args: [path.resolve(__dirname, ".."), "--user-data-dir=" + profile, "--disable-gpu", "--dark-mode"],
    colorScheme: null,
    timeout: 65000,
  });
  if (process.env.PRODSPAN_DIAGNOSTICS === "1")
    application.process().stderr.on("data", (bytes) => process.stderr.write(bytes));
  application.context().setDefaultTimeout(35000);
  if (process.env.DESKTOP_DEBUG) application.on("console", (msg) => console.error(msg.text()));
  // Playwright can attach before the app's ready handler sets its launch theme.
  await application.evaluate(async ({ app }) => {
    await app.whenReady();
  });
  assert.equal(await application.evaluate(({ app }) => app.getPath("userData")), profile);
  assert.equal(await application.evaluate(({ nativeTheme }) => nativeTheme.themeSource), "dark");
}

async function findPage(url) {
  const deadline = Date.now() + 120000;
  while (Date.now() < deadline) {
    const page = application.windows().find((page) => !page.isClosed() && page.url() === url);
    if (page) return page;
    await new Promise((done) => setTimeout(done, 100));
  }
  throw Error(
    "Expected " +
      url +
      ", found " +
      application
        .windows()
        .map((page) => page.url())
        .join(", "),
  );
}

async function command(label) {
  await application.evaluate(({ Menu, BrowserWindow }, label) => {
    const item = Menu.getApplicationMenu()
      .items.flatMap((item) => item.submenu?.items || [])
      .find((item) => item.label === label);
    if (!item?.enabled) throw Error("No available menu command for " + label);
    item.click(undefined, BrowserWindow.getFocusedWindow());
  }, label);
}

async function capture(page, name) {
  await page.waitForTimeout(1000);
  assert.equal(await page.evaluate(() => matchMedia("(prefers-color-scheme: dark)").matches), true);
  assert.ok(
    await page.evaluate(async () => {
      await document.fonts.ready;
      return (
        document.fonts.check("15px Inter") &&
        Array.from(document.fonts).some((face) => face.family === "Inter" && face.status === "loaded")
      );
    }),
    "Inter failed to load",
  );
  const native = await application.browserWindow(page);
  const image = await native.evaluate(async (win) => {
    const capture = await win.webContents.capturePage();
    return { visible: win.isVisible(), size: capture.getSize(), data: capture.toPNG().toString("base64") };
  });
  console.log(name, image.visible, image.size);
  assert.ok(image.data && image.visible);
  require("node:fs").writeFileSync(path.join(scratch, name + ".png"), Buffer.from(image.data, "base64"));
  await native.dispose();
}

async function run(first, second) {
  const url = first + "/overview";
  await start();
  const fresh = await findPage(PERSONAL + "/overview");
  await fresh.waitForFunction(() => document.getElementById("workspace")?.innerText?.length > 30);
  await command("Connect to a Team…");
  const setup = await findPage(START);
  await setup.locator("#server").waitFor();
  assert.deepEqual(await setup.evaluate(() => Object.keys(window.prodspanDesktop).sort()), [
    "cancel",
    "connect",
    "forget",
    "openLocal",
    "state",
  ]);
  assert.deepEqual(await setup.evaluate(() => [typeof require, typeof window.prodspanLocal]), [
    "undefined",
    "undefined",
  ]);
  const mascot = setup.locator(".span-turn");
  await mascot.waitFor();
  const views = await mascot.evaluate(async (el) => {
    const image = new Image();
    image.src = getComputedStyle(el).backgroundImage.slice(5, -2);
    await image.decode();
    return image.naturalWidth / image.naturalHeight;
  });
  assert.equal(views, 13);
  await setup.emulateMedia({ reducedMotion: "no-preference" });
  const scout = setup.locator(".relay .scout");
  await scout.click();
  await setup.locator('.relay .scout[data-reaction="play"]').waitFor();
  await setup.emulateMedia({ reducedMotion: "reduce" });
  await setup.waitForFunction(() => !document.querySelector(".relay [data-reaction]"));
  await setup.emulateMedia({ reducedMotion: null });
  await setup.fill("#server", first + "/signals?q=onboarding");
  assert.equal(await setup.textContent("#use-origin"), "Use " + first);
  await setup.press("#server", "Enter");
  await setup.waitForSelector("#use-origin:focus");
  assert.match(await setup.textContent("#failure"), /workspace address/);
  await setup.keyboard.press("Enter");
  assert.equal(await setup.inputValue("#server"), first);
  assert.equal(await setup.textContent("#failure"), "");
  assert.equal(await setup.locator("#use-origin").isVisible(), false);
  await setup.fill("#server", "https://user:pass@demo.invalid/signals");
  assert.equal(await setup.locator("#use-origin").isVisible(), false);
  await setup.fill("#server", "http://bad.example.com/");
  await setup.click("#connect");
  await setup.locator('#server[aria-invalid="true"]').waitFor();
  await setup.fill("#server", first);
  await capture(setup, "connect");
  await setup.click("#connect");
  const page = await findPage(url + "?welcome=1");
  assert.deepEqual(
    await page.evaluate(() => [
      typeof window.prodspanDesktop,
      typeof window.prodspanLocal,
      typeof require,
      typeof process,
    ]),
    ["undefined", "undefined", "undefined", "undefined"],
  );
  assert.deepEqual(JSON.parse(readFileSync(path.join(profile, "connection.json"))), { server: first });
  await page.evaluate(() => localStorage.setItem("marker", "first"));
  if (process.platform === "linux" && process.env.PRODSPAN_TEST_CLIPBOARD === "1") {
    await page.bringToFront();
    await page.evaluate(() => navigator.clipboard.writeText("ProdSpan isolated clipboard test"));
    assert.equal(
      await application.evaluate(({ clipboard }) => clipboard.readText()),
      "ProdSpan isolated clipboard test",
    );
  }
  await application.evaluate(
    ({ BrowserWindow }, destination) => {
      const owner = BrowserWindow.getAllWindows().find((win) =>
        win.webContents.getURL().includes("/overview"),
      );
      globalThis.observedDownloads = [];
      owner.webContents.session.on("will-download", (event, item) => {
        const result = { name: item.getFilename(), blocked: event.defaultPrevented };
        globalThis.observedDownloads.push(result);
        if (!result.blocked) item.setSavePath(destination);
      });
    },
    path.join(scratch, "signals.csv"),
  );
  await page.evaluate(() => {
    for (const name of ["signals.csv", "forbidden.exe"]) {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(new Blob(["a,b"], { type: "text/csv" }));
      link.download = name;
      link.click();
    }
  });
  await page.waitForTimeout(650);
  const observed = await application.evaluate(() => globalThis.observedDownloads);
  assert.deepEqual(observed, [
    { name: "signals.csv", blocked: false },
    { name: "forbidden.exe", blocked: true },
  ]);
  console.log("Native file handling accepted a signal export and blocked an unsupported download");
  await application.evaluate(({ dialog, shell }) => {
    // Observe native decisions without opening a real browser or requiring UI input.
    dialog.showMessageBox = async (_, opts) => {
      globalThis.testPrompt = opts.message;
      return { response: 1 };
    };
    shell.openExternal = async () => {
      throw Error("External link was opened without confirmation");
    };
  });
  await page.click("a");
  await page.waitForTimeout(200);
  assert.match(await application.evaluate(() => globalThis.testPrompt), /example.org/);
  assert.equal(application.windows().length, 1);
  await command("Change Server…");
  const change = await findPage(START);
  await change.waitForSelector("#cancel");
  assert.equal(await change.inputValue("#server"), first);
  const closed = change.waitForEvent("close");
  await change.click("#cancel").catch((err) => {
    if (!change.isClosed()) throw err;
  });
  await closed;
  assert.equal(page.isClosed(), false);
  console.log("First connection, process isolation, external links and cancel passed");
  await application.close();

  await start();
  const reopened = await findPage(url);
  assert.equal(await reopened.evaluate(() => localStorage.getItem("marker")), "first");
  await command("Getting Started");
  await reopened.waitForURL(url + "?welcome=1");
  console.log("Server persistence, ordinary reopen and Getting Started passed");
  online = false;
  await reopened.reload().catch(() => {});
  const offline = await findPage(START);
  await offline.locator("#retry").waitFor();
  await capture(offline, "offline");
  await offline.click("#retry");
  await offline.locator("#retry:enabled").waitFor();
  online = true;
  // The new page can load before the setup window releases the File menu.
  const retried = offline.waitForEvent("close");
  await offline.click("#retry");
  await retried;
  const team = await findPage(url);
  const leftTeam = team.waitForEvent("close");
  await command("Open Local Workspace");
  await leftTeam;
  const personal = await findPage(PERSONAL + "/overview");
  await personal.waitForFunction(() => document.getElementById("workspace")?.innerText?.length > 30);
  assert.deepEqual(JSON.parse(readFileSync(path.join(profile, "connection.json"))), {
    server: first,
    local: true,
  });
  await application.close();
  await start();
  const personalAgain = await findPage(PERSONAL + "/overview");
  await personalAgain.waitForFunction(() => document.getElementById("workspace")?.innerText?.length > 30);
  await command("Connect to a Team…");
  const resume = await findPage(START);
  // The address form stays hidden while setup reads the saved connection.
  await resume.locator("#server").waitFor();
  assert.equal(await resume.inputValue("#server"), first);
  const resumed = resume.waitForEvent("close");
  await resume.click("#connect");
  await resumed;
  const restored = await findPage(url);
  assert.equal(await restored.evaluate(() => localStorage.getItem("marker")), "first");
  assert.deepEqual(JSON.parse(readFileSync(path.join(profile, "connection.json"))), { server: first });
  await command("Change Server…");
  const edit = await findPage(START);
  await edit.fill("#server", second);
  await edit.click("#connect");
  const switched = await findPage(second + "/overview?welcome=1");
  assert.equal(await switched.evaluate(() => localStorage.getItem("marker")), null);
  await switched.evaluate(() => localStorage.setItem("marker", "second"));
  await application.close();
  console.log("Mid-session disconnect, retry, switching and storage separation passed");

  online = false;
  await start();
  const retry = await findPage(START);
  await retry.locator("#retry").waitFor();
  await application.evaluate(({ dialog }) => {
    dialog.showMessageBox = async () => ({ response: 0 });
  });
  const leftOffline = retry.waitForEvent("close");
  await retry.click("#local");
  await leftOffline;
  const local = await findPage(PERSONAL + "/overview");
  await local.waitForFunction(() => document.getElementById("workspace")?.innerText?.length > 30);
  await command("Connect to a Team…");
  const forgetting = await findPage(START);
  const forgot = forgetting.waitForEvent("close");
  await forgetting.click("#forget");
  await forgot;
  await command("Connect to a Team…");
  const empty = await findPage(START);
  await empty.locator("#server").waitFor();
  assert.equal((await empty.evaluate(() => window.prodspanDesktop.state())).server, "");
  online = true;
  await empty.fill("#server", second);
  await empty.click("#connect");
  const cleared = await findPage(second + "/overview?welcome=1");
  assert.equal(await cleared.evaluate(() => localStorage.getItem("marker")), null);
  console.log("Offline startup, forgetting and clean reconnection passed");
}

(async () => {
  const first = await testServer();
  const second = await testServer();
  try {
    await run(first.origin, second.origin);
  } finally {
    await application?.close().catch(() => {});
    first.server.close();
    second.server.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
