import { expect, test } from "@playwright/test";

test("Backtest scrubbing works by keyboard at both daily and raw resolutions", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const preview = page.waitForResponse(
    (r) => r.url().endsWith("/v1/rules/preview") && r.request().method() === "POST" && r.ok(),
  );
  await page.goto("/rules/new?backtestDays=30");
  const data = await (await preview).json();
  const series = data.groups?.[0]?.series ?? data.series;
  const days = new Set(series.map((p: { timestamp: string }) => p.timestamp.slice(0, 10)));
  const detail = page.getByRole("group", { name: "Chart detail" });
  const cursor = page.getByRole("slider", { name: "Inspect backtest" });
  await expect(cursor).toHaveAttribute("aria-valuemax", String(days.size - 1));
  await cursor.press("Home");
  await expect(cursor).toHaveAttribute("aria-valuenow", "0");
  await cursor.press("ArrowRight");
  await expect(cursor).toHaveAttribute("aria-valuenow", "1");
  await expect(cursor).toHaveAttribute("aria-valuetext", /Median/);
  await cursor.press("Escape");
  await expect(page.locator(".ps-rule-crosshair")).toHaveCount(0);
  await detail.getByRole("button", { name: "Raw" }).click();
  await expect(cursor).toHaveAttribute("aria-valuemax", String(series.length - 1));
  await cursor.press("End");
  await expect(cursor).toHaveAttribute("aria-valuenow", String(series.length - 1));
  await expect(cursor).toHaveAttribute("aria-valuetext", /Observed/);
});

test("Opportunity outline supports keyboard traversal and collapse without opening the inspector", async ({
  page,
}) => {
  await page.goto("/strategy?canvasMode=outline");
  const grid = page.getByRole("treegrid", { name: "Opportunity tree" });
  const root = grid.locator('tbody tr[aria-expanded="true"][aria-level="1"]').first();
  await expect(root).toBeVisible();
  const id = await root.getAttribute("data-node-id");
  const branch = grid.locator('tr[data-node-id="' + id + '"]');
  await branch.focus();
  await page.keyboard.press("ArrowLeft");
  await expect(branch).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("ArrowRight");
  await expect(branch).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("ArrowRight");
  await expect(grid.locator('tr[aria-level="2"]:focus')).toHaveCount(1);
  await page.keyboard.press("ArrowLeft");
  if (await grid.locator('tr[aria-level="2"]:focus').count()) await page.keyboard.press("ArrowLeft");
  await expect(branch).toBeFocused();
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("Bets keeps one placeholder until portfolio annotations arrive", async ({ page }) => {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/v1/ai/mutations", async (route) => {
    await ready;
    await route.continue();
  });
  const summary = page.locator(".ps-portfolio-summary");
  try {
    await page.goto("/bets");
    await expect(page.getByRole("button", { name: "Audit portfolio" })).toBeEnabled();
    await expect(page.locator(".ps-portfolio [aria-label='Loading data']")).toBeVisible();
    await expect(summary).toHaveCount(0);
  } finally {
    release();
  }
  await expect(summary).toBeVisible();
  await expect(page.getByRole("table", { name: "Strategic bets" })).toBeVisible();
});

test("Bet filters clear without losing sort or grouping", async ({ page }) => {
  await page.goto("/bets?groupBy=surface&sort=title:asc&status=draft&risk=high");
  await page.locator(".ps-bet-toolbar").getByRole("button", { name: "Clear filters" }).click();
  await expect(page.getByLabel("Group bets by")).toHaveValue("surface");
  await expect(page.getByLabel("Sort bets")).toHaveValue("title");
  await expect(page.locator(".ps-bet-toolbar").getByLabel("Status", { exact: true })).toHaveValue("");
  await expect(page).not.toHaveURL(/(?:risk|status)=/);
});

test("Competitor assessments keep unsaved evidence when switching to the playbook and back", async ({
  page,
  request,
}) => {
  const session = await (await request.get("/v1/auth/me")).json();
  test.skip(
    session.read_only || !["owner", "product_lead"].includes(session.role),
    "Editing requires a writable planning role",
  );
  await page.goto("/competitors");
  await page.locator(".ps-matrix-btn").first().click();
  const drawer = page.getByRole("dialog");
  const evidence = drawer.getByRole("textbox", { name: "Assessment notes" });
  await evidence.fill("Unsaved note");
  await drawer.getByRole("button", { name: "Playbook", exact: true }).click();
  await expect(evidence).toHaveCount(0);
  await drawer.getByRole("button", { name: "Assessment", exact: true }).click();
  await expect(evidence).toHaveValue("Unsaved note");
  await drawer.getByRole("button", { name: "Cancel" }).click();
  await expect(drawer).toHaveCount(0);
});

test("Bet section controls retain values and move focus in a narrow editor", async ({ page, request }) => {
  const session = await (await request.get("/v1/auth/me")).json();
  test.skip(
    session.read_only || !["owner", "product_lead"].includes(session.role),
    "Editing requires a writable planning role",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/bets");
  await page.getByRole("button", { name: "New bet", exact: true }).click();
  const editor = page.getByRole("dialog", { name: "New strategic bet" });
  const nav = editor.getByRole("group", { name: "Jump to bet section" });
  await editor.locator('input[name="title"]').fill("Unsaved test title");
  await nav.getByRole("button", { name: "Risks" }).click();
  await expect(editor.locator('select[name="value"]')).toBeFocused();
  await nav.getByRole("button", { name: "Basics" }).click();
  await expect(editor.locator('input[name="title"]')).toHaveValue("Unsaved test title");
  await editor.getByRole("button", { name: "Cancel" }).click();
  await expect(editor).toHaveCount(0);
});
