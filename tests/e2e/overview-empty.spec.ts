import { expect, test, type Page } from "@playwright/test";

const baseline = {
  active_users: 0,
  signal_count: 0,
  open_critical_issues: 0,
  arr_at_risk_usd: 0,
  m3_retention_pct: null,
  ai_margin_pct: null,
  eval_pass_rate: null,
  previous: { signal_count: 0 },
  sparklines: {},
  degraded: false,
};
const quiet = { items: [], total: 0, suppressed: 0 };
const surface = {
  id: "01950000-0000-7000-8000-000000000901",
  name: "New checkout",
  slug: "new-checkout",
  signal_count: 0,
  friction_count: 0,
  health_score: null,
  active_issues_count: 0,
  linked_bets_count: 0,
  firing_rules_count: 0,
  arr_at_risk_usd: 0,
  sparkline: Array(30).fill(0),
};

// GET-only fixtures keep the shared demo intact. The isolated account test
// covers creating a real workspace and submitting the add-surface form.
async function emptyWorkspace(page: Page, surfaces: (typeof surface)[] = []) {
  await page.route("**/v1/overview/summary?*", (r) => r.fulfill({ json: baseline }));
  await page.route("**/v1/overview/attention-feed?*", (r) => r.fulfill({ json: quiet }));
  await page.route(/\/v1\/surfaces(?:\?|$)/, (r) => r.fulfill({ json: surfaces }));
}

test("A fresh overview offers a single starting point and opens the add-surface dialog", async ({ page }) => {
  await emptyWorkspace(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/overview?theme=light");
  const main = page.getByRole("main");
  await expect(main.getByText("Add your first product surface")).toBeVisible();
  await expect(main.locator(".guidance")).toHaveCount(1);
  await expect(main.locator(".metric-tray, .feed-header, .surface-grid")).toHaveCount(0);
  await expect(main.getByRole("button", { name: "Import signals" })).toBeVisible();
  for (const width of [1024, 390, 320]) {
    await page.setViewportSize({ width, height: 760 });
    expect(await main.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
  await main.getByRole("button", { name: "Add a surface" }).press("Enter");
  await expect(page.getByRole("dialog", { name: "Add product surface" })).toBeVisible();
  await expect(page).toHaveURL(/\/sources\?/);
});

test("A surface without signals stays discoverable and is preselected for import", async ({ page }) => {
  await emptyWorkspace(page, [surface]);
  await page.goto("/overview");
  await expect(page.getByText("No signals in this period")).toBeVisible();
  await expect(page.locator(".surface-card")).toContainText("New checkout");
  await expect(page.locator(".surface-card")).toContainText("No score");
  await expect(page.locator(".surface-card")).not.toContainText("0 ms");
  await page.getByRole("button", { name: "Degraded", exact: true }).click();
  await expect(page.getByText("No degraded surfaces", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Show all surfaces" }).click();
  await expect(page.locator(".surface-card")).toBeVisible();
  await page.getByRole("button", { name: "All surfaces", exact: true }).click();
  await expect(page.getByText("1 product surface", { exact: true })).toBeVisible();
  await expect(page.locator(".surfaces-table")).toContainText("New checkout");
  await expect(page.getByRole("button", { name: /Compare 0/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Change dates" }).click();
  await page
    .getByRole("dialog", { name: "Time range" })
    .getByRole("button", { name: "Last 30 days" })
    .click();
  await expect(page).toHaveURL(/from=now-30d/);
  await page.getByRole("button", { name: "Import signals" }).click();
  await expect(page.getByRole("combobox", { name: "Product surface" })).toHaveValue(surface.slug);
  await expect(page).toHaveURL(/from=now-30d/);
});

test("An unmatched query recovers the real demo data without changing the date range", async ({ page }) => {
  for (const route of ["overview", "surfaces"]) {
    await page.goto("/" + route + "?pin=surface:no-such-surface&q=severity:critical&from=now-30d");
    const main = page.getByRole("main");
    await expect(main.getByText(/No (signals|surfaces) match these filters/)).toBeVisible();
    await expect(main.getByRole("button", { name: "Add a surface" })).toHaveCount(0);
    await main.getByRole("button", { name: "Clear filters" }).click();
    await expect(
      main.locator(route === "overview" ? ".surface-card" : ".surfaces-table").first(),
    ).toBeVisible();
    const query = new URL(page.url()).searchParams;
    expect(query.get("from")).toBe("now-30d");
    expect(query.has("pin") || query.has("q")).toBe(false);
  }
});

test("Empty states respect workspace permissions", async ({ page }) => {
  await emptyWorkspace(page);
  await page.route("**/v1/auth/me", async (r) => {
    const response = await r.fetch();
    await r.fulfill({ response, json: { ...(await response.json()), role: "viewer", read_only: true } });
  });
  await page.goto("/surfaces");
  const main = page.getByRole("main");
  await expect(main.getByText("No product surfaces yet")).toBeVisible();
  await expect(main.getByRole("button", { name: /Add a surface|Import signals/ })).toHaveCount(0);
  await expect(main.getByRole("table")).toHaveCount(0);
  await main.getByRole("button", { name: "View setup guide" }).click();
  await expect(page.getByRole("dialog", { name: "Getting started" })).toBeVisible();
});

test("Waiting for an access check never reads as zero surfaces and supports retry", async ({ page }) => {
  let release!: () => void;
  const pending = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    "**/v1/surfaces?*",
    async (r) => {
      await pending;
      await r.fulfill({ status: 403, json: { detail: "Forbidden" } });
    },
    { times: 1 },
  );
  await page.goto("/surfaces");
  try {
    await expect(page.getByRole("status", { name: "Loading product surfaces" })).toBeVisible();
    await expect(page.getByText("0 product surfaces")).toHaveCount(0);
  } finally {
    release();
  }
  await expect(page.getByRole("main").getByRole("alert")).toContainText(
    "Access required for product surfaces",
  );
  await page.getByRole("button", { name: "Check access" }).click();
  await expect(page.locator(".surfaces-table")).toBeVisible();
});

test("Sparse metrics and suppressed changes survive an empty signals window", async ({ page }) => {
  await page.route("**/v1/surfaces?*", (r) => r.fulfill({ json: [surface] }));
  await page.route("**/v1/overview/summary?*", (r) =>
    r.fulfill({
      json: { ...baseline, ai_margin_pct: 0, sparklines: { ai_margin_pct: [0] } },
    }),
  );
  await page.route("**/v1/overview/attention-feed?*", (r) =>
    r.fulfill({ json: { ...quiet, suppressed: 2 } }),
  );
  await page.goto("/overview?trend=ai_margin_pct");
  await expect(page.getByRole("button", { name: /^Gross margin 0\.0%/ })).toBeVisible();
  await expect(page.getByRole("slider", { name: "AI gross margin trend" })).toBeVisible();
  const feed = page.getByRole("region", { name: "Needs attention" });
  await expect(feed).toContainText("2 changes fall below the workspace threshold");
  await expect(feed.locator(".feed-header")).toHaveCount(0);
  await page.getByRole("button", { name: /^Eval pass rate / }).click();
  await expect(page.locator("#metric-history")).toContainText("evaluation results");
});

test("A failed attention feed retries without hiding healthy metrics", async ({ page }) => {
  await page.route(
    "**/v1/overview/attention-feed?*",
    (r) => r.fulfill({ status: 503, json: { detail: "Temporarily unavailable" } }),
    { times: 1 },
  );
  await page.goto("/overview");
  const feed = page.getByRole("region", { name: "Needs attention" });
  await expect(feed.getByRole("alert")).toContainText("Could not load the attention feed");
  await expect(page.locator(".metric-tray canvas")).toBeVisible();
  await feed.getByRole("button", { name: "Try again" }).click();
  await expect(feed.locator(".feed-row").first()).toBeVisible();
});

test("A failed second page preserves visible changes during recovery", async ({ page }) => {
  const changes = Array.from({ length: 11 }, (_, i) => ({
    id: "issue-" + i,
    kind: "issue",
    title: "Checkout regression " + (i + 1),
    severity: "critical",
    summary: "Checkout did not finish.",
    arr_at_risk_usd: 25000,
  }));
  let fail = true;
  await page.route("**/v1/overview/attention-feed?*", (r) => {
    const limit = Number(new URL(r.request().url()).searchParams.get("limit"));
    if (limit > 10 && fail) {
      fail = false;
      return r.fulfill({ status: 503, json: { detail: "Temporarily unavailable" } });
    }
    return r.fulfill({ json: { items: changes.slice(0, limit), total: changes.length, suppressed: 0 } });
  });
  await page.goto("/overview");
  const feed = page.getByRole("region", { name: "Needs attention" });
  await expect(feed.locator(".feed-row")).toHaveCount(10);
  await feed.getByRole("button", { name: "Show more changes" }).click();
  await expect(feed.getByRole("alert")).toContainText("Could not load more changes");
  await expect(feed.locator(".feed-row")).toHaveCount(10);
  await feed.getByRole("button", { name: "Try again" }).click();
  await expect(feed.locator(".feed-row")).toHaveCount(11);
  await expect(feed.getByRole("alert")).toHaveCount(0);
});
