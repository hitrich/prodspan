import { expect, test } from "@playwright/test";

test("Strategy preserves an outcome selection and opens a linked opportunity on reload", async ({
  page,
  request,
}) => {
  const graph = await (await request.get("/v1/ost/graph?include_metrics=true")).json();
  const root = graph.nodes.find((n: { node_kind: string }) => n.node_kind === "desired_outcome");
  expect(root).toBeTruthy();
  await page.goto("/strategy?canvasMode=outline&outcomeId=" + root.id + "&ostNode=" + root.id);
  await expect(page.getByLabel("Filter tree by outcome")).toHaveValue(root.id);
  await expect(page.getByRole("dialog").getByRole("heading", { name: root.title })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.getByRole("button", { name: "Strategic bets", exact: true }).click();
  await expect(page).toHaveURL(new RegExp("outcomeId=" + root.id));
  await expect(page.getByLabel("Group bets by")).toBeVisible();
});

test("Bet group and sort URLs survive a reload, while Shift-click only drafts an expert prompt", async ({
  page,
}) => {
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().includes("/v1/expert/")) writes.push(r.url());
  });
  await page.goto("/strategy?view=bets&groupBy=lno&sort=title:asc");
  await expect(page.locator("th.ps-group").first()).toBeVisible();
  await page.getByLabel("Group bets by").selectOption("surface");
  await page.getByLabel("Reverse bet sort").click();
  await page.reload();
  await expect(page.getByLabel("Group bets by")).toHaveValue("surface");
  await expect(page.getByLabel("Reverse bet sort")).toHaveText("Descending");
  await page.getByRole("button", { name: "Audit portfolio" }).click({ modifiers: ["Shift"] });
  await expect(page.getByLabel("Ask product expert")).toHaveValue(/feature factory/);
  await expect(page.getByRole("combobox", { name: "Expert lens" })).toHaveAttribute(
    "value",
    "outcome_auditor",
  );
  await page.getByRole("button", { name: /Expert width/ }).click();
  await expect(page).toHaveURL(/cw=wide/);
  await page.getByRole("button", { name: "Close expert" }).click();
  await expect(page.getByLabel("Ask product expert")).toHaveCount(0);
  await page.keyboard.press("Control+j");
  await expect(page.getByLabel("Ask product expert")).toHaveValue("");
  expect(writes).toEqual([]);
});

test("Competitor comparison and diff links use the requested companies, evidence and filter state", async ({
  page,
  request,
}) => {
  const [a, b] = await (await request.get("/v1/competitors")).json();
  await page.goto("/competitors?compA=" + a.slug + "&compB=" + b.slug);
  const grid = page.getByRole("grid", { name: "Capability matrix" });
  await expect(grid.locator("thead th")).toHaveText(["Capability", "Us", a.name, b.name, "Exposed ARR"]);
  await page.keyboard.press("Shift+KeyA");
  await expect(page.getByLabel("ARR-backed only")).toBeChecked();
  const [change] = await (await request.get("/v1/competitors/diffs?include_noise=true&limit=200")).json();
  await page.goto("/competitors?drawer=diff:" + change.id + "&diffMode=raw");
  await expect(page.getByRole("heading", { name: change.title })).toBeVisible();
  await expect(page.getByRole("button", { name: "Raw text" })).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Summary", exact: true }).click();
  await expect(page).toHaveURL(/diffMode=semantic/);
});

test("Mutation search covers older cursor pages and inspector reload", async ({ page, request }) => {
  const head = await request.get("/v1/ai/mutations?limit=1&status=all");
  const cursor = head.headers()["x-next-cursor"];
  expect(cursor).toBeTruthy();
  const older = await request.get(
    "/v1/ai/mutations?limit=20&status=all&cursor=" + encodeURIComponent(cursor!),
  );
  const entries: { patch_ops: { path: string }[] }[] = await older.json();
  const pointer = entries.flatMap((entry) => entry.patch_ops).find((op) => op.path)?.path || "";
  expect(pointer).toBeTruthy();
  await page.goto("/ai/inbox?status=all");
  const row = page.locator(".ps-inbox-table tbody tr[tabindex]").first();
  await expect(row).toBeVisible();
  const filtered = page.waitForResponse((r) => {
    const path = new URL(r.url());
    return path.pathname === "/v1/ai/mutations" && path.searchParams.get("q") === pointer;
  });
  await page.getByLabel("Search changes").fill(pointer);
  const matching = await filtered;
  expect(matching.ok()).toBeTruthy();
  expect(Number(matching.headers()["x-total-count"])).toBeGreaterThan(0);
  const counts = JSON.parse(matching.headers()["x-status-counts"] || "{}");
  expect(counts).toHaveProperty("proposed");
  await expect(row).toBeVisible();
  await page.getByLabel("Search changes").fill("no-match-99999999");
  await expect(page.getByText("No changes match these filters")).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await row.press("Enter");
  await expect(page.getByRole("dialog", { name: "Review change" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("dialog", { name: "Review change" })).toBeVisible();
});

test("Conversation history searches saved messages with a separate lens filter", async ({ page }) => {
  await page.goto("/bets?copilot=open&lens=cpo");
  await page.getByRole("button", { name: "Thread history" }).click();
  await page.getByRole("combobox", { name: "Filter conversation lens" }).click();
  await page.getByRole("option", { name: /Results and targets/ }).click();
  const lookup = page.waitForResponse((r) => {
    const path = new URL(r.url());
    return path.pathname === "/v1/expert/threads" && path.searchParams.get("q") === "no-match-99999999";
  });
  await page.getByLabel("Search conversations").fill("no-match-99999999");
  const result = await lookup;
  expect(result.ok()).toBeTruthy();
  expect(new URL(result.url()).searchParams.get("lens")).toBe("outcome_auditor");
  await expect(page.getByText("No matching conversations")).toBeVisible();
  await page.getByRole("button", { name: "Clear search and lens" }).click();
  await expect(page.getByLabel("Search conversations")).toHaveValue("");
  await expect(page.getByRole("combobox", { name: "Filter conversation lens" })).toHaveAccessibleDescription(
    "All lenses",
  );
  await expect(page.getByText("No matching conversations")).toHaveCount(0);
  await expect(page.getByRole("combobox", { name: "Expert lens" })).toHaveAttribute("value", "cpo_skeptic");
});

test("Notification channel setup isolates interactive Slack secrets from incoming webhooks", async ({
  page,
}) => {
  await page.goto("/rules?tab=channels");
  await page.getByRole("button", { name: "Add channel" }).click();
  const dialog = page.getByRole("dialog", { name: "New notification channel" });
  await dialog.getByRole("combobox", { name: "Slack delivery" }).selectOption("interactive");
  await expect(dialog.getByLabel("Workspace member").locator("option").nth(1)).toBeAttached();
  await expect(dialog.getByLabel("Signing secret")).toHaveAttribute("type", "password");
  await dialog.getByRole("button", { name: "Add responder" }).click();
  await expect(dialog.getByLabel("Slack user ID")).toHaveCount(2);
  await dialog.getByRole("combobox", { name: "Slack delivery" }).selectOption("webhook");
  await expect(dialog.getByLabel("Webhook URL")).toBeVisible();
  await expect(dialog.getByLabel("Signing secret")).toHaveCount(0);
});

test.describe("Disposable Acme writes", () => {
  test.skip(process.env.PRODSPAN_E2E_WRITES !== "acme-only", "Needs isolated Acme seed");
  test.beforeEach(async ({ request }) => {
    expect(await (await request.get("/v1/auth/me")).json()).toMatchObject({
      demo: true,
      role: "owner",
      workspace_id: "01950000-0000-7000-8000-000000000001",
    });
  });
  test("Save briefing preferences and generate a surface-scoped report with exportable evidence", async ({
    page,
    request,
  }) => {
    const original = await (await request.get("/v1/briefings/schedule")).json();
    await page.goto("/briefing?cadence=weekly");
    await page.getByRole("button", { name: "Edit schedule" }).click();
    const schedule = page.getByRole("dialog", { name: "Briefing schedule" });
    await expect(schedule.getByRole("combobox", { name: "Generation hour" })).toHaveValue(
      String(original.hour),
    );
    const saved = page.waitForResponse(
      (r) => r.url().endsWith("/v1/briefings/schedule") && r.request().method() === "PUT",
    );
    await schedule.getByRole("button", { name: "Save schedule" }).click();
    expect(await (await saved).json()).toMatchObject(original);
    await page.getByRole("button", { name: "Generate briefing" }).click();
    const dialog = page.getByRole("dialog", { name: "Generate a briefing" });
    await dialog.getByLabel("Product surface").selectOption({ label: "Enterprise SSO" });
    const generated = page.waitForResponse((r) => r.url().endsWith("/v1/briefings/generate"));
    await dialog.getByRole("button", { name: "Generate briefing" }).click();
    const report = await (await generated).json();
    expect(report.id).toBeTruthy();
    await expect(page).toHaveURL(new RegExp("period=" + report.id));
    const exact = page.waitForResponse((r) => new URL(r.url()).searchParams.get("thread_id") === report.id);
    await page.reload();
    const archived = await exact;
    expect((await archived.json())[0].id).toBe(report.id);
    await expect(page.locator("article section")).toHaveCount(5);
    await expect(page.getByRole("heading", { name: "Launch & distribution" })).toBeVisible();
    await expect(page.getByLabel("Saved briefings")).toHaveValue(report.id);
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export for Slack" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/\.json$/);
    const { readFile } = await import("node:fs/promises");
    const bundle = JSON.parse(await readFile(await file.path(), "utf8"));
    expect(bundle.text).toEqual(report.title);
    expect(bundle.blocks.length).toBeGreaterThan(4);
    const search = page.waitForResponse((r) => {
      const path = new URL(r.url());
      return path.pathname === "/v1/briefings" && path.searchParams.get("q") === "no-match-99999999";
    });
    await page.getByLabel("Search briefings").fill("no-match-99999999");
    expect((await search).ok()).toBeTruthy();
    await expect(page.getByText("No saved briefing matches these filters")).toBeVisible();
  });

  test("Rule preview accepts a valid scope and blocks invalid PQL", async ({ page }) => {
    const ready = page.waitForResponse((r) => r.url().endsWith("/v1/rules/preview"));
    await page.goto("/rules/new?editorMode=pql&backtestDays=7");
    await expect(page.getByLabel("Describe a signal filter")).toHaveCount(0);
    const result = await ready;
    expect(result.ok()).toBeTruthy();
    expect(result.request().postDataJSON().lookback_days).toBe(7);
    const query = page.getByLabel("Signal query (PQL)");
    await query.fill("surface:(");
    await expect(page.getByRole("button", { name: "Save rule" })).toBeDisabled();
    const valid = page.waitForResponse((r) => r.url().endsWith("/v1/rules/preview"));
    await query.fill("surface:sso-enterprise");
    expect((await valid).ok()).toBeTruthy();
    await expect(page.getByRole("button", { name: "Save rule" })).toBeEnabled();
  });
});
