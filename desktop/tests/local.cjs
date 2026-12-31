const assert = require("node:assert/strict");
const { mkdirSync, mkdtempSync, readFileSync, realpathSync } = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { _electron } = require("playwright-core");
const { LOCAL, START, PERSONAL } = require("../src/policy.cjs");

// Existing 0.2 profiles retain access to all original data and export actions.
const scratch = realpathSync(mkdtempSync(path.join(tmpdir(), "prodspan-local-")));
const profile = path.join(scratch, "profile");
const backup = path.join(scratch, "products.json");
const shots = process.env.PRODSPAN_DESKTOP_SHOTS;
const product = "Fleet Notes";
const audience = "Drivers working in areas with poor reception";
const note = "I lose my delivery checklist every time the van goes through the tunnel.";
const idea = "Keep a delivery checklist available offline";
const defects = [];

function action(page, name) {
  return page.locator(`[data-action="${name}"]`);
}

async function visit(page, section) {
  const tab = page.locator(`nav [data-page="${section}"]`);
  await tab.click();
  assert.equal(await tab.getAttribute("aria-current"), "page");
  await page.locator("main h1").waitFor();
}

async function submit(page, values = {}) {
  const dialog = page.getByRole("dialog");
  for (const [name, value] of Object.entries(values)) {
    await dialog.locator(`[name="${name}"]`).fill(value);
  }
  await dialog.locator('button[type="submit"]').click();
  await dialog.waitFor({ state: "hidden" });
}

async function capture(page, name) {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  await page.mouse.move(0, 0);
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(Array.from(document.images, (image) => image.decode()));
  });
  await page.screenshot({ path: path.join(shots, name + ".png"), animations: "disabled" });
}

async function run(test) {
  const args = [path.resolve(__dirname, ".."), "--user-data-dir=" + profile, "--disable-gpu"];
  if (shots && process.platform === "linux") args.push("--force-device-scale-factor=2");
  const app = await _electron.launch({
    args,
    timeout: 65000,
  });
  try {
    const context = app.context();
    context.setDefaultTimeout(15000);
    context.on("weberror", (event) => defects.push(event.error().message));
    context.on("request", (request) => {
      if (/^https?:/.test(request.url()) && !request.url().startsWith(PERSONAL + "/")) defects.push(request.url());
    });
    context.on("response", (response) => {
      if (!response.ok() && response.url().startsWith("prodspan://")) defects.push(`${response.status()} ${response.url()}`);
    });
    const current = await app.firstWindow();
    await current.waitForURL(PERSONAL + "/overview", { timeout: 120000 });
    // Set network emulation before switching windows. Electron closes the first
    // webContents as soon as the archive loads, even on a slow test host.
    await context.setOffline(true);
    const opened = app.waitForEvent("window");
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu().items
      .flatMap((item) => item.submenu?.items || [])
      .find((item) => item.label === "Open 0.2 Projects").click());
    const page = await opened;
    await page.waitForURL(LOCAL);
    await page.getByTestId("local-ready").waitFor();
    await page.waitForFunction(() => !navigator.onLine);
    assert.equal(await app.evaluate(({ app }) => app.getPath("userData")), profile);
    assert.deepEqual(
      await page.evaluate(() => [
        typeof require,
        typeof process,
        typeof window.prodspanDesktop,
        typeof window.prodspanLocal.dispatch,
      ]),
      ["undefined", "undefined", "undefined", "function"],
    );
    const result = await test(app, page);
    assert.deepEqual(defects, [], "The offline workspace raised errors or attempted network access");
    return result;
  } finally {
    await app.close();
  }
}

async function example(app, page) {
  await page.locator("main h1").filter({ hasText: "Cutroom" }).waitFor();
  // Reload the entire workspace with the renderer offline, including bundled
  // images, fonts and stylesheets, even if the initial window opened quickly.
  await page.reload();
  await page.getByTestId("local-ready").waitFor();
  const windowHandle = await app.browserWindow(page);
  if (shots) await windowHandle.evaluate((window) => window.setContentSize(1280, 940));
  await capture(page, "overview");
  for (const section of ["feedback", "ideas", "brief", "launch"]) {
    await visit(page, section);
    await capture(page, section);
    if (section === "feedback" || section === "ideas") {
      await action(page.locator("main"), "suggest").click();
      const answer = page.getByTestId("answer");
      await answer.waitFor();
      assert.match(await answer.innerText(), /approv|sign-up/i);
      await capture(page, section === "feedback" ? "patterns" : "priority");
      await page.keyboard.press("Escape");
      await page.getByRole("dialog").waitFor({ state: "hidden" });
    }
  }
  await visit(page, "overview");
  if (shots) {
    await page.emulateMedia({ colorScheme: "dark" });
    await capture(page, "overview-dark");
    await page.emulateMedia({ colorScheme: "light" });
  }

  await windowHandle.evaluate((window) => window.setContentSize(840, 580));
  await windowHandle.dispose();
  await page.waitForFunction(() => innerWidth <= 860 && innerHeight <= 610);
  for (const section of ["overview", "feedback", "ideas", "brief", "launch"]) {
    await visit(page, section);
    const overflowing = await page.evaluate(() =>
      Array.from(document.querySelectorAll("html, body, aside, header, main"))
        .filter((node) => node.scrollWidth > node.clientWidth + 1)
        .map((node) => node.tagName),
    );
    assert.deepEqual(overflowing, [], section + " overflows at minimum window size");
  }
  await capture(page, "compact");
}

async function createProduct(page) {
  await action(page, "new-product").click();
  await submit(page, {
    name: product,
    description: "A checklist for van drivers on delivery routes.",
    audience,
  });
  await page.getByTestId("project-name").filter({ hasText: product }).waitFor();
  await visit(page, "feedback");
  await action(page, "new-feedback").click();
  await submit(page, { text: note, customer: "Lee" });
  await page.locator("main").getByText(note, { exact: false }).first().waitFor();
  await visit(page, "ideas");
  await action(page, "new-idea").click();
  await page.getByRole("dialog").locator('[name="feedbackIds"]').check();
  await submit(page, { title: idea });
  await page.locator("main").getByText(idea).first().waitFor();
}

function readWorkspace(page) {
  return page.evaluate(() => window.prodspanLocal.dispatch({ type: "get" }));
}

async function planAndLaunch(app, page) {
  const before = await readWorkspace(page);
  await visit(page, "brief");
  await page.locator('[data-action="suggest"][data-intent="brief"]').click();
  const answer = page.getByTestId("answer");
  await answer.waitFor();
  assert.match(await answer.innerText(), /checklist/i);
  assert.doesNotMatch(await answer.innerText(), /Cutroom/);
  await action(answer, "apply-brief").click();
  const problem = await page.getByRole("dialog").locator('[name="problem"]').inputValue();
  assert.match(problem, /tunnel|checklist/i);
  assert.deepEqual(await readWorkspace(page), before, "A draft must wait for review before saving");
  await submit(page, { success: "All five drivers can finish a route in airplane mode." });
  await page.locator("main").getByText("All five drivers").waitFor();

  // Exercise the real design handoff without replacing the user's clipboard.
  await app.evaluate(({ clipboard }) => {
    clipboard.writeText = (text) => {
      globalThis.copiedPrompt = text;
    };
  });
  await action(page, "copy-design").click();
  await page.locator("#notice").filter({ hasText: "Design prompt copied" }).waitFor();
  const prompt = await app.evaluate(() => globalThis.copiedPrompt);
  assert.match(prompt, /All five drivers/);
  assert.doesNotMatch(prompt, /Cutroom/);

  await visit(page, "launch");
  await page.locator('[data-action="suggest"][data-intent="launch"]').click();
  await action(answer, "apply-task").first().click();
  const task = await page.getByRole("dialog").locator('[name="title"]').inputValue();
  assert.ok(task.trim(), "The suggested launch task needs a title");
  await submit(page);
  await page.locator("main").getByText(task).waitFor();
  await action(page, "toggle").click();
  await page.locator('progress[value="1"]').waitFor();
  await action(page, "new-experiment").click();
  await submit(page, {
    title: "Tunnel field trial",
    metric: "Completed routes",
    target: "Five of five",
    result: "Four of five",
    decision: "Retest on the longest route",
  });
  await page.locator("main").getByText("Retest on the longest route").waitFor();

  await action(page.locator("header"), "ask").click();
  const dialog = page.getByRole("dialog");
  await dialog.locator('[name="question"]').fill("What were the results of our pilot?");
  await dialog.locator('button[type="submit"]').click();
  await answer.waitFor();
  assert.match(await answer.innerText(), /Four of five/);
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
}

async function firstRun(app, page) {
  await example(app, page);
  const initial = await readWorkspace(page);
  assert.equal(initial.projects.length, 1);
  assert.equal(initial.projects[0].example, true);
  await createProduct(page);
  await planAndLaunch(app, page);

  const saved = await readWorkspace(page);
  const own = saved.projects.find((entry) => entry.id === saved.activeProjectId);
  assert.equal(saved.projects.length, 2);
  assert.deepEqual(
    saved.projects.find((entry) => entry.example),
    initial.projects[0],
  );
  assert.equal(own.name, product);
  assert.equal(own.feedback[0].text, note);
  assert.deepEqual(own.ideas[0].feedbackIds, [own.feedback[0].id]);
  assert.equal(own.brief.ideaId, own.ideas[0].id);
  assert.equal(own.brief.audience, audience);
  assert.equal(own.tasks[0].done, true);
  assert.equal(own.experiments[0].result, "Four of five");

  // Route the native file pickers to the test directory. The backup and restore
  // use the real IPC handlers, filesystem and serializer across both launches.
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath });
  }, backup);
  await action(page, "backups").click();
  await action(page, "export").click();
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  assert.deepEqual(JSON.parse(readFileSync(backup, "utf8")), saved);
  console.log("Offline startup, compact layout, feedback, brief, launch and backup passed");
  return saved;
}

async function reopen(app, page, saved) {
  await page.locator("main h1").filter({ hasText: product }).waitFor();
  assert.deepEqual(await readWorkspace(page), saved);
  await visit(page, "feedback");
  await page.locator("main").getByText(note).first().waitFor();

  const nextWindow = app.waitForEvent("window");
  await action(page, "connect").click();
  const setup = await nextWindow;
  await setup.waitForURL(START);
  assert.equal(await setup.evaluate(() => typeof window.prodspanLocal), "undefined");
  const closed = setup.waitForEvent("close");
  await setup.click("#cancel").catch((error) => {
    if (!setup.isClosed()) throw error;
  });
  await closed;
  assert.deepEqual(await readWorkspace(page), saved);

  await app.evaluate(({ dialog }, file) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  }, backup);
  await action(page, "backups").click();
  await action(page, "import").click();
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  const restored = await readWorkspace(page);
  assert.equal(restored.projects.length, saved.projects.length * 2);
  assert.notEqual(restored.activeProjectId, saved.activeProjectId);
  const copy = restored.projects.find((entry) => entry.id === restored.activeProjectId);
  assert.equal(copy.feedback[0].text, note);
  assert.equal(copy.tasks[0].done, true);
  console.log("Restart, team setup isolation, cancellation and separate restored copies passed");
}

(async () => {
  console.log("Offline desktop test in", scratch);
  require("../local/store.cjs").createStore(profile).close();
  const saved = await run(firstRun);
  await run((app, page) => reopen(app, page, saved));
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
