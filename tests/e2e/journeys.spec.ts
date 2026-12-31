import { createHmac, randomUUID } from "node:crypto";
import { AxeBuilder } from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { expectSignedOut } from "./isolated-account";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const setup = (page: Page) => page.locator(".product-setup");
const isPrivate = process.env.PRODSPAN_ACCOUNT_TEST === "isolated";
// Keep disposable API tokens and signing secrets out of test artifacts.
test.use({ trace: "off", screenshot: "off", video: "off", actionTimeout: 10000 });

test("Pick a path, save an idea on this device and resume the right step", async ({ page }) => {
  test.skip(isPrivate, "Signed-in demo");
  await page.goto("/overview?welcome=1");
  await page.getByRole("button", { name: /I have an idea/ }).click();
  await expect(setup(page).getByRole("heading", { level: 1 })).toHaveText("Validate your idea");
  await button(page, "Describe my idea").click();
  const dialog = page.getByRole("dialog", { name: "Review idea" });
  await dialog.getByLabel("Idea name").fill("Caption a video");
  await dialog.getByLabel("Category").fill("Editing");
  await dialog.getByRole("button", { name: "Continue", exact: true }).click();
  await dialog.getByRole("button", { name: "Save for later" }).click();
  await page.reload();
  await button(page, "Continue setup").click();
  await expect(setup(page)).toContainText("Caption a video");
  await expect(setup(page)).toContainText("1 of 3 complete");
  await button(page, "Resume draft").click();
  await expect(dialog.getByLabel("Report source")).toBeVisible();
  await dialog.getByRole("button", { name: "Save for later" }).click();
  await button(page, "Continue setup").click();
  await button(page, "Change path").click();
  await page.getByRole("button", { name: /I already have customers/ }).click();
  await button(page, "Finish later").click();
  await expect(page.locator(".overview-setup")).toContainText(/of 5 complete/);
  await button(page, "Continue setup").click();
  await expect(setup(page)).toContainText("Understand your customers");
  await button(page, "Hide setup from toolbar").click();
  await expect(page).toHaveURL(/overview/);
  await page.reload();
  await expect(page.getByRole("heading", { name: "Overview", level: 1 })).toBeVisible();
  await expect(button(page, "Continue setup")).toHaveCount(0);
  await expect(page.locator(".overview-setup")).toHaveCount(0);
  await page.keyboard.press("Control+k");
  await page.keyboard.type("Product setup");
  await page.keyboard.press("Enter");
  await expect(setup(page)).toContainText("Understand your customers");
  await button(page, "Show setup in toolbar").click();
  await button(page, "Change path").click();
  await page.getByRole("button", { name: /I have an idea/ }).click();
  await expect(setup(page)).toContainText("Caption a video");
});

test("Three paths at 320px allow keyboard navigation, retry and reduced motion", async ({ page }) => {
  test.skip(isPrivate, "Signed-in demo");
  test.setTimeout(75000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.setViewportSize({ width: 320, height: 680 });
  const errors: string[] = [];
  page.on("pageerror", (err) => errors.push(err.message));
  await page.route(
    "**/v1/onboarding",
    (route) => route.fulfill({ status: 503, json: { detail: "unavailable" } }),
    { times: 1 },
  );
  await page.goto("/overview?welcome=1&theme=light");
  await page.getByRole("button", { name: /I’m building a product/ }).press("Enter");
  await setup(page).getByRole("button", { name: "Try again" }).click();
  for (const [index, title] of [
    "Plan your launch",
    "Understand your customers",
    "Validate your idea",
  ].entries()) {
    await expect(setup(page).getByRole("heading", { level: 1 })).toHaveText(title);
    await expect(setup(page).getByRole("list", { name: "Setup steps" })).toBeVisible();
    await button(page, "More integrations").press("Space");
    await expect(setup(page).getByRole("button", { name: /AI model for Ask expert/ })).toBeVisible();
    await expect
      .poll(() => page.locator("#workspace-content").evaluate((el) => el.scrollWidth - el.clientWidth))
      .toBeLessThanOrEqual(1);
    await expect(setup(page).locator(".setup-dial")).toHaveAttribute("data-still", "true");
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(
      violations
        .filter((v) => ["critical", "serious"].includes(v.impact ?? ""))
        .map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) })),
    ).toEqual([]);
    if (index < 2) {
      await button(page, "Change path").click();
      await page
        .getByRole("button", { name: index === 0 ? /I already have customers/ : /I have an idea/ })
        .press("Enter");
    }
  }
  expect(errors).toEqual([]);
});

test("A slow progress check keeps the mobile checklist in place", async ({ page }) => {
  test.skip(isPrivate, "Signed-in demo");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const journey of ["idea", "build", "customers"]) {
    let release!: () => void;
    const ready = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(
      "**/v1/onboarding",
      async (route) => {
        await ready;
        await route.continue();
      },
      { times: 1 },
    );
    const top = () =>
      setup(page)
        .locator(".setup-guide")
        .evaluate((node) => node.getBoundingClientRect().y);
    let before: number;
    try {
      await page.goto("/get-started?journey=" + journey);
      await expect(setup(page).getByText("Checking your workspace…")).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      before = await top();
    } finally {
      release();
    }
    await expect(setup(page).getByRole("list", { name: "Setup steps" })).toBeVisible();
    expect(Math.abs((await top()) - before)).toBeLessThanOrEqual(1);
  }
});

test("Returning to Overview reserves space for the mobile chart while readings load", async ({ page }) => {
  test.skip(isPrivate, "Signed-in demo");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/get-started?journey=customers");
  await expect(setup(page).getByRole("list", { name: "Setup steps" })).toBeVisible();
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    "**/v1/overview/summary**",
    async (route) => {
      await ready;
      await route.continue();
    },
    { times: 1 },
  );
  const chart = page.getByRole("region", { name: "Key metrics" });
  const height = () => chart.evaluate((node) => node.getBoundingClientRect().height);
  let before: number;
  try {
    await button(page, "Finish later").click();
    await expect(page.locator(".overview-setup")).toBeVisible();
    await expect(chart).toHaveAttribute("aria-busy", "true");
    await page.evaluate(() => document.fonts.ready);
    before = await height();
  } finally {
    release();
  }
  await expect(chart).toHaveAttribute("aria-busy", "false");
  expect(Math.abs((await height()) - before)).toBeLessThanOrEqual(1);
});

test("Setup is read only for viewers, including direct links", async ({ page }) => {
  test.skip(isPrivate, "Signed-in demo");
  let checks = 0;
  page.on("request", (r) => {
    if (r.url().includes("/v1/onboarding")) checks++;
  });
  await page.route("**/v1/auth/me", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), role: "viewer", read_only: true } });
  });
  await page.goto("/get-started?journey=build");
  await expect(page.getByRole("heading", { name: "Explore your workspace" })).toBeVisible();
  await expect(button(page, "Change path")).toHaveCount(0);
  await button(page, "Open tour").click();
  await expect(page.getByRole("group", { name: "Choose your starting point" })).toHaveCount(0);
  expect(checks).toBe(0);
});

test.describe("Isolated owner", () => {
  test("Launch a product, verify a signed GitHub event, switch paths, ingest and verify customer events", async ({
    page,
    baseURL,
    request,
  }) => {
    test.skip(
      !isPrivate || !["localhost", "127.0.0.1"].includes(new URL(baseURL!).hostname),
      "Requires disposable local test services",
    );
    test.setTimeout(130000);
    await expectSignedOut(request);
    await page.goto("/overview");
    await button(page, "Create workspace").click();
    await page.locator("[name=name]").fill("Sam Owner");
    await page.locator("[name=workspace_name]").fill("Video editor QA");
    await page.locator("[name=email]").fill("setup-" + randomUUID() + "@example.org");
    await page.locator("[name=password]").fill(randomUUID());
    await page.locator("form button[type=submit]").click();
    await page.getByRole("button", { name: /I’m building a product/ }).click();
    await expect(setup(page)).toContainText("0 of 5 complete");
    await button(page, "Add a surface").click();
    const surface = page.getByRole("dialog", { name: "Add product surface" });
    await surface.locator("[name=name]").fill("First export");
    await surface.getByRole("button", { name: "Create surface" }).click();
    await expect(setup(page)).toContainText("1 of 5 complete");
    await button(page, "Connect GitHub").click();
    const entry = page.getByRole("dialog", { name: "Add connector" });
    await expect(entry.locator("[name=surface]")).toHaveValue("first-export");
    await entry.locator("[name=name]").fill("Editor repository");
    await entry.locator("[name=repos]").fill("local/video");
    const signing = randomUUID();
    await entry.locator("[name=secret]").fill(signing);
    await entry.getByRole("button", { name: "Connect", exact: true }).click();
    const delivery = page.getByRole("dialog", { name: "Editor repository" });
    const endpoint = await delivery.getByLabel("webhook URL", { exact: true }).inputValue();
    expect(new URL(endpoint).origin).toBe(baseURL);
    const payload = JSON.stringify({
      action: "opened",
      issue: {
        id: 501,
        number: 1,
        title: "Check export",
        body: "Export drops the first frame",
        updated_at: new Date().toISOString(),
      },
      repository: { full_name: "local/video" },
    });
    const sent = await request.post(endpoint, {
      headers: {
        "Content-Type": "application/json",
        "X-Hub-Signature-256": "sha256=" + createHmac("sha256", signing).update(payload).digest("hex"),
      },
      data: payload,
    });
    expect(sent.status()).toBe(202);
    expect((await sent.json()).accepted).toBe(1);
    await delivery.getByRole("button", { name: "Check status" }).click();
    await expect(delivery.getByRole("heading", { name: "Webhook received" })).toBeVisible();
    await delivery.getByRole("button", { name: "Setup checklist" }).click();
    await expect(setup(page)).toContainText("2 of 5 complete");
    await button(page, "Plan a launch").click();
    const launch = page.getByRole("dialog", { name: "Plan a product launch" });
    await launch.getByLabel("Bet title").fill("Keep captions in sync");
    await launch.getByLabel("Hypothesis").fill("Keeping captions in sync will increase first exports.");
    await launch.getByRole("button", { name: "Continue", exact: true }).click();
    await launch.getByLabel("Success measure").selectOption("active_users");
    await launch.getByRole("spinbutton", { name: "Target", exact: true }).fill("30");
    await launch.getByRole("button", { name: "Save draft bet" }).click();
    await launch.getByLabel("Product category").selectOption({ index: 1 });
    await launch.getByLabel("Primary channel").selectOption("founder_build_in_public");
    await launch.getByLabel("Monthly budget").fill("0");
    await launch.getByRole("button", { name: "Review launch" }).click();
    await launch.getByRole("button", { name: "Save draft launch" }).click();
    await launch.getByRole("button", { name: "View timeline" }).click();
    await button(page, "Continue setup").click();
    await expect(setup(page)).toContainText("3 of 5 complete");
    await button(page, "Create campaign").click();
    const campaign = page.getByRole("dialog", { name: "New campaign" });
    await campaign.getByLabel("Campaign name").fill("Private studio");
    await campaign.getByRole("button", { name: "Create campaign" }).click();
    await expect(campaign).toHaveCount(0);
    await button(page, "Continue setup").click();
    await expect(setup(page)).toContainText("4 of 5 complete");
    await button(page, "Do this later").click();
    await expect(setup(page)).toContainText("1 saved for later");
    await page.reload();
    await expect(setup(page)).toContainText("1 saved for later");
    await button(page, "Change path").click();
    await page.getByRole("button", { name: /I already have customers/ }).click();
    await button(page, "Connect PostHog").click();
    await expect(entry.getByRole("combobox", { name: "Provider", exact: true })).toHaveValue("posthog");
    await page.keyboard.press("Escape");
    await button(page, "Continue setup").click();
    await button(page, "Send an event").click();
    const tracking = page.getByRole("dialog", { name: "Track product events" });
    await tracking.getByRole("button", { name: "Open API keys" }).click();
    await button(page, "Create key").first().click();
    const create = page.getByRole("dialog", { name: "Create API key" });
    await create.locator("[name=name]").fill("QA ingest");
    await expect(create.getByLabel("First export")).toBeChecked();
    await create.getByRole("button", { name: "Create key" }).click();
    const created = page.getByRole("dialog", { name: "API key created" });
    const secret = await created.getByLabel("API key", { exact: true }).inputValue();
    await created.getByRole("button", { name: "Return to tracking" }).click();
    await tracking.getByRole("button", { name: "I have a key" }).click();
    const snippet = await tracking.locator("pre code").innerText();
    // Send the rendered payload as data to this local server, never execute UI text.
    const json = snippet.split("<<HEADERS\n")[1]!.split("\nJSON\n")[0]!;
    const data = JSON.parse(json.replace(/\$\(date [^)]+\)/, new Date().toISOString()));
    const event = await request.post("/v1/ingest/signals", {
      data,
      headers: { Authorization: "Bearer " + secret },
    });
    expect(event.status()).toBe(202);
    await tracking.getByRole("button", { name: "Verify event" }).click();
    await expect(tracking.getByRole("heading", { name: "Event received" })).toBeVisible({ timeout: 22000 });
    await tracking.getByRole("button", { name: "Back to setup" }).click();
    await expect(setup(page)).toContainText("3 of 5 complete");
    await button(page, "Connect Stripe").click();
    await expect(entry.getByRole("combobox", { name: "Provider", exact: true })).toHaveValue("stripe");
    await page.keyboard.press("Escape");
    await button(page, "Continue setup").click();
    await button(page, "Do this later").click();
    await button(page, "Import feedback").click();
    await expect(page.getByRole("combobox", { name: "Product surface" })).toHaveValue("first-export");
    await page.locator("input[type=file]").setInputFiles({
      name: "reports.csv",
      mimeType: "text/csv",
      buffer: Buffer.from("title,body\nCaptions,Timing changes after my first export"),
    });
    await button(page, "Import signals").click();
    await expect(page.getByText("1 signal queued")).toBeVisible();
    await expect
      .poll(async () => (await (await page.request.get("/v1/onboarding")).json()).signals?.[0]?.imported)
      .toBe(1);
    await button(page, "Continue setup").click();
    await expect(setup(page)).toContainText("4 of 5 complete · 1 saved for later");
    await setup(page)
      .getByRole("button", { name: /Connect Stripe/ })
      .click();
    await button(page, "Restore step").click();
    await button(page, "Connect Stripe").click();
    await entry.locator("[name=name]").fill("Editor billing");
    await entry.getByRole("button", { name: "Connect", exact: true }).click();
    const billing = page.getByRole("dialog", { name: "Editor billing" });
    const hook = await billing.getByLabel("webhook URL", { exact: true }).inputValue();
    expect(new URL(hook).origin).toBe(baseURL);
    const token = "whsec_" + randomUUID();
    await billing.locator("[name=secret]").fill(token);
    await billing.getByRole("button", { name: "Save signing secret" }).click();
    await expect(billing.getByRole("button", { name: "Check status" })).toBeEnabled();
    const createdAt = Math.floor(Date.now() / 1000);
    const invoice = JSON.stringify({
      id: "evt_" + randomUUID(),
      type: "customer.subscription.updated",
      created: createdAt,
      data: {
        object: {
          id: "sub_video",
          customer: "cus_video",
          items: { data: [{ quantity: 1, price: { unit_amount: 1300, recurring: { interval: "month" } } }] },
        },
      },
    });
    const signature = createHmac("sha256", token)
      .update(createdAt + "." + invoice)
      .digest("hex");
    const received = await request.post(hook, {
      headers: {
        "Content-Type": "application/json",
        "Stripe-Signature": "t=" + createdAt + ",v1=" + signature,
      },
      data: invoice,
    });
    expect(received.status()).toBe(202);
    expect((await received.json()).accepted).toBe(1);
    await billing.getByRole("button", { name: "Check status" }).click();
    await expect(billing.getByRole("heading", { name: "Webhook received" })).toBeVisible();
    await billing.getByRole("button", { name: "Setup checklist" }).click();
    await expect(setup(page)).toContainText("5 of 5 complete");
    await button(page, "Change path").click();
    await page.getByRole("button", { name: /I’m building a product/ }).click();
    await expect(setup(page)).toContainText("5 of 5 complete");
    await button(page, "View launch").click();
    await expect(page).toHaveURL(/tab=ops/);
    await expect(button(page, "Continue setup")).toHaveCount(0);
  });
});
