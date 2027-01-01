const assert = require("node:assert/strict");
const { mkdtemp, readFile, realpath, writeFile } = require("node:fs/promises");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { _electron } = require("playwright-core");

const origin = "https://workspace.prodspan.invalid";
const diagnostics = process.env.PRODSPAN_DIAGNOSTICS === "1";
const routes = {
  "/overview": "Overview",
  "/surfaces": "Surfaces",
  "/signals": "Signals",
  "/strategy": "Strategy",
  "/bets": "Strategic bets",
  "/competitors": "Competitors",
  "/rules": "Check rules",
  "/briefing": "Product briefing",
  "/radar": "Idea Radar",
  "/pivot": "Pivot Studio",
  "/launch": "Launch",
  "/ai/inbox": "AI inbox",
  "/settings/ai": "AI connections",
  "/settings": "Settings",
  "/sources": "Data sources",
};
const question = "Which problems do customers report in Checkout?";
const reports = [
  "title,body,account_id",
  "Checkout freezes,The payment form stops responding after I change my address.,coast",
  "Checkout on mobile,After editing my delivery address I cannot tap Pay.,birch",
  "Checkout blocked,I changed the street name and the payment button stopped responding.,field",
  "Checkout problem,The pay button stays disabled after I update my address.,maple",
];
const button = (page, name) => page.getByRole("button", { name, exact: true });
const heading = (page, route) =>
  page.locator("#workspace-content").getByRole("heading", { level: 1, name: routes[route], exact: true });

// Read through the app's own private origin, never through a separate HTTP
// client. These reads use the same workspace, cookies and protocol as the UI.
async function read(page, url) {
  return page.evaluate(async (url) => {
    const response = await fetch(url, { cache: "no-store" });
    if (!response.ok) throw Error(url + " returned " + response.status);
    return response.json();
  }, url);
}

async function browse(page, sweep) {
  const directory = page.getByRole("dialog", { name: "Browse pages" });
  const browse = button(page, "Browse pages");
  await browse.click();
  await directory.waitFor();
  const links = await directory.getByRole("link").evaluateAll((items) => items.map((a) => a.pathname));
  assert.deepEqual(links.sort(), Object.keys(routes).sort(), "The desktop app must expose the full web app");
  for (const route of sweep ? Object.keys(routes).slice(1) : ["/sources"]) {
    if (!(await directory.isVisible())) await browse.click();
    await directory.locator(`a[href="${route}"], a[href^="${route}?"]`).click();
    await directory.waitFor({ state: "hidden" });
    await page.waitForURL((url) => url.origin === origin && url.pathname === route);
    await heading(page, route).waitFor();
    if (diagnostics) console.log("Opened", route);
  }
  console.log(sweep ? "All 15 workspace pages opened." : "All 15 workspace pages are available.");
}

async function startProduct(page) {
  await button(page, "Add surface").click();
  const form = page.getByRole("dialog", { name: "Add product surface" });
  await form.locator("input[name=name]").fill("Checkout");
  await button(form, "Create surface").click();
  await form.waitFor({ state: "hidden" });
  const checkout = (await read(page, "/v1/surfaces")).find((surface) => surface.slug === "checkout");
  assert.equal(checkout?.name, "Checkout");

  // Import independent customer voices through the ordinary editable form.
  // A fresh workspace should have no pre-authored evidence or canned answers.
  await button(page, "Try sample CSV").click();
  await page.getByLabel("Import content").fill(reports.join("\n"));
  await page.getByRole("combobox", { name: "Product surface" }).selectOption("checkout");
  const [receipt] = await Promise.all([
    page.waitForResponse((r) => r.url() === origin + "/v1/ingest/import" && r.request().method() === "POST"),
    button(page, "Import signals").click(),
  ]);
  assert.ok(receipt.ok(), "Import failed with HTTP " + receipt.status());
  assert.equal((await receipt.json()).accepted, reports.length - 1);
  await button(page, "View latest signals").click();
  await heading(page, "/signals").waitFor();
  const rows = page.getByRole("grid", { name: "Raw signals" }).locator(".row-title");
  await rows.filter({ hasText: "Checkout freezes" }).first().waitFor();
  await rows.first().click();
  const drawer = page.getByRole("dialog", { name: "Evidence drawer" });
  await drawer.waitFor();
  await button(drawer, "Close evidence").click();
  await drawer.waitFor({ state: "hidden" });
  console.log("Created a product surface and inspected the imported customer reports.");
  return checkout.id;
}

async function ask(page) {
  await page.locator(".expert-btn").click();
  const crew = page.getByRole("group", { name: "Choose a specialist" });
  await crew.waitFor();
  assert.equal(await crew.getByRole("button").count(), 10);
  await crew.getByRole("button", { name: /^Ask Scout about / }).click();
  await page.getByLabel("Ask product expert", { exact: true }).fill(question);
  const [stream] = await Promise.all([
    page.waitForResponse(
      (r) =>
        /^\/v1\/expert\/threads\/[^/]+\/messages$/.test(new URL(r.url()).pathname) &&
        r.request().method() === "POST",
      { timeout: 180000 },
    ),
    button(page, "Send").click(),
  ]);
  assert.equal(stream.status(), 200);
  assert.match(stream.headers()["content-type"], /^text\/event-stream/);
  const thread = new URL(stream.url()).pathname.split("/")[4];
  const answer = page.getByRole("region", { name: "Completed analysis" });
  await answer.waitFor({ timeout: 180000 });
  const { messages } = await read(page, "/v1/expert/threads/" + thread);
  assert.equal(messages[0].content_markdown, question);
  const response = messages.at(-1);
  assert.equal(response.role, "assistant");
  assert.equal(response.helper_id, "scout");
  assert.ok(response.content_markdown?.trim(), "Missing stored answer");
  assert.equal(
    response.model_id,
    "deterministic",
    "Unconfigured desktop workspace must use deterministic workspace evidence without a bundled model",
  );
  assert.equal(response.completion_tokens, 0, "Deterministic fallback must not report model tokens");
  assert.ok(Object.keys(response.citations).length > 0, "Missing evidence");
  assert.equal(response.structured_cards[0].verified, true);
  assert.equal(response.structured_cards[0].uiOrigin, "workspace");
  await answer.locator('[data-openui="answer"]').waitFor();
  console.log("Ask expert streamed a verified OpenUI workspace-evidence answer without a bundled model.");
  return thread;
}

// Used by the source check and both installed-app smoke tests. Only opaque
// identifiers are passed from first launch to the second process.
async function verifyFullWorkspace(page, profile, phase, sweep = false) {
  assert.ok(["first", "reopen"].includes(phase));
  assert.equal(new URL(page.url()).origin, origin);
  const record = path.join(profile, "acceptance.json");
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (/^https?:$/.test(url.protocol) && url.origin !== origin)
      errors.push("External request " + url.origin);
  });
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (diagnostics && response.status() >= 400) console.log(response.status(), url.pathname);
    if (response.status() >= 500) errors.push(response.status() + " " + url.pathname);
  });
  page.setDefaultTimeout(30000);
  try {
    await page.context().setOffline(true);
    await page.waitForFunction(() => !navigator.onLine);
    const skip = button(page, "Skip guide");
    const overview = heading(page, "/overview");
    await skip.or(overview).first().waitFor({ timeout: 120000 });
    if (await skip.isVisible()) await skip.click();
    await overview.waitFor();
    if (diagnostics) console.log("Opened /overview offline on", phase);
    assert.deepEqual(
      await page.evaluate(() => [typeof require, typeof process, typeof window.prodspanLocal]),
      ["undefined", "undefined", "undefined"],
    );
    const session = await read(page, "/v1/auth/me");
    assert.equal(session.role, "owner");
    assert.equal(session.read_only, false);
    assert.equal(session.demo, false);
    if (phase === "first") {
      const localClis = await read(page, "/v1/ai/local-clis");
      assert.equal(localClis.enabled, true, "Desktop must expose local AI CLI discovery");
      assert.deepEqual(
        localClis.agents.map((entry) => entry.agent).sort(),
        ["antigravity", "claude_code", "codex_cli", "cursor", "gemini_cli"],
        "Desktop must list all supported local AI CLIs",
      );
      await browse(page, sweep);
      const surface = await startProduct(page);
      const thread = await ask(page);
      await writeFile(record, JSON.stringify({ workspace: session.workspace_id, surface, thread }), {
        flag: "wx",
      });
    } else {
      const { workspace, surface, thread } = JSON.parse(await readFile(record, "utf8"));
      assert.equal(session.workspace_id, workspace);
      const found = (await read(page, "/v1/surfaces")).find((row) => row.id === surface);
      assert.equal(found?.name, "Checkout");
      await page.locator(".expert-btn").click();
      await button(page, "Thread history").click();
      await page.locator(".ps-history-row button").filter({ hasText: question }).click();
      await page.getByRole("region", { name: "Completed analysis" }).waitFor();
      assert.equal(new URL(page.url()).searchParams.get("threadId"), thread);
      console.log("Reopened the product and Copilot conversation from the same profile.");
    }
    assert.deepEqual(errors, []);
  } catch (error) {
    console.error("Workspace check failed on", new URL(page.url()).pathname, errors);
    throw error;
  }
}

async function run() {
  const profile = await realpath(await mkdtemp(path.join(tmpdir(), "prodspan-full-")));
  console.log("Testing standalone ProdSpan in", profile);
  for (const phase of ["first", "reopen"]) {
    const app = await _electron.launch({
      args: [path.resolve(__dirname, ".."), "--user-data-dir=" + profile, "--disable-gpu"],
      timeout: 120000,
    });
    if (diagnostics) app.process().stderr.on("data", (bytes) => process.stderr.write(bytes));
    try {
      const deadline = Date.now() + 120000;
      let page;
      while (Date.now() < deadline && !page) {
        page = app.windows().find((win) => !win.isClosed() && win.url().startsWith(origin + "/overview"));
        if (!page) await delay(100);
      }
      assert.ok(page, "Fresh profile did not open the embedded workspace");
      await verifyFullWorkspace(page, profile, phase, true);
    } finally {
      await app.close();
    }
  }
}

exports.verifyFullWorkspace = verifyFullWorkspace;
if (require.main === module) {
  run().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
