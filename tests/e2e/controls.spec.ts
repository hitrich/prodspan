import { test, expect } from "@playwright/test";

test("Inspect linked readings with the keyboard, pointer and precise sample values", async ({ page }) => {
  const samples = page.waitForResponse((r) => r.url().includes("/v1/overview/summary?"));
  await page.goto("/overview");
  const { sparklines, trend } = await (await samples).json();
  const root = page.locator(".metric-tray");
  const canvases = root.locator("canvas");
  const readings = root.locator("output");
  await expect(canvases).toHaveCount(1);
  const active = root.locator(".metric-trigger").first();
  await expect(active).toHaveAccessibleName(/Weekly active .* vs /);
  await expect(active).toHaveAccessibleDescription("Compared with the previous period");
  const plot = root.getByRole("slider", { name: "Active users per interval trend" });
  await plot.focus();
  await page.keyboard.press("ArrowRight");
  await expect(root.locator("output:visible")).toHaveCount(5);
  const value = (i: number) => Number(sparklines.active_users[i]).toLocaleString("en-US");
  await expect(readings.first()).toHaveText(value(0));
  await expect(root.locator(".trend-tip span")).toHaveText(
    Number(trend.previous.active_users[0]).toLocaleString("en-US"),
  );
  await page.keyboard.press("ArrowRight");
  await expect(readings.first()).toHaveText(value(1));
  await plot.press("End");
  await expect(readings.first()).toHaveText(value(29));
  await expect(plot).toHaveAttribute("aria-valuenow", "30");
  await page.keyboard.press("Escape");
  await expect(root.locator("output:visible")).toHaveCount(0);
  await root.getByRole("button", { name: "Show all trends" }).click();
  await expect(canvases).toHaveCount(5);
  await canvases.nth(3).hover();
  await expect(root.locator("output:visible")).toHaveCount(5);
  await expect(root.locator(".trend-guide:visible")).toHaveCount(5);
  await expect(root.locator(".trend-tip:visible")).toHaveCount(1);
  await page.mouse.move(10, 10);
  await expect(root.locator("output:visible")).toHaveCount(0);
  for (const width of [1440, 1024, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect
      .poll(() =>
        root.locator(".trend-chart").evaluateAll((items) =>
          items.every((el) => {
            const canvas = el.querySelector("canvas")!.getBoundingClientRect();
            const labels = Array.from(el.querySelectorAll(".trend-dates span"), (s) =>
              s.getBoundingClientRect(),
            ).filter((rect) => rect.width > 0);
            return (
              canvas.width > 0 &&
              canvas.height > 0 &&
              labels.length > 1 &&
              labels.every((rect, i) => rect.top > canvas.bottom && (!i || rect.left >= labels[i - 1]!.right))
            );
          }),
        ),
      )
      .toBe(true);
  }
});

test("Metric selection persists and the drill-down retains the scope and default dates", async ({ page }) => {
  await page.goto("/overview?pin=surface:ai-copilot&compare=none");
  const root = page.locator(".metric-tray");
  await root.getByRole("button", { name: /^Gross margin / }).click();
  await page.reload();
  await expect(root.getByRole("heading", { name: "AI gross margin" })).toBeVisible();
  await expect(root.locator(".trend-key.previous")).toHaveCount(0);
  await root.locator(".metric-trigger").nth(2).press("ArrowRight");
  await expect(root.getByRole("button", { name: /^ARR at risk / })).toHaveAttribute("aria-pressed", "true");
  await root.getByRole("button", { name: "Explore signals for ARR at risk" }).click();
  await expect(page).toHaveURL(/\/signals\?/);
  const query = new URL(page.url()).searchParams;
  expect(query.get("pin")).toBe("surface:ai-copilot");
  expect(query.get("q")).toBe("severity:(critical OR high)");
  expect(query.get("mode")).toBe("clustered_issues");
  expect(query.get("from")).toBe("now-7d");
});

test("A touch probe stays readable and clears on the next metric", async ({ browser, baseURL }) => {
  const page = await browser.newPage({
    baseURL,
    viewport: { width: 320, height: 680 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    await page.goto("/overview");
    const root = page.locator(".metric-tray");
    await root.getByRole("slider").tap();
    const tip = root.locator(".trend-tip");
    await expect(tip).toBeVisible();
    const box = await tip.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(320);
    await root.getByRole("button", { name: /^Eval pass rate / }).tap();
    await expect(root.getByRole("heading", { name: "Evaluations passed" })).toBeVisible();
    await expect(tip).toBeHidden();
    await expect(root.locator("output:visible")).toHaveCount(0);
  } finally {
    await page.close();
  }
});

test("Theme selection persists and controls stay usable in reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/overview");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "Switch to light theme" }).click();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.getByRole("button", { name: "Degraded", exact: true }).click();
  await expect(page).toHaveURL(/health=degraded/);
  await expect(page.locator(".surface-card[data-status=Healthy]")).toHaveCount(0);
  await page.getByRole("button", { name: "All", exact: true }).click();
  await expect(page.locator(".surface-card")).toHaveCount(3);
  await page.locator(".search-command").click();
  await expect(page.getByRole("dialog", { name: "Search or run a command" })).toBeVisible();
  await page.keyboard.press("Escape");
  const sweep = page.locator(".health-gauge path").first();
  await expect
    .poll(() => sweep.evaluate((el) => el.getAnimations().filter((a) => a.playState === "running").length))
    .toBe(0);
});

test("Surface selection drives the chart and comparison opens the filtered explorer", async ({ page }) => {
  await page.goto("/surfaces");
  const activity = page.getByRole("region", { name: "Surface activity" });
  await expect(activity).toContainText("All surfaces");
  const marks = page.locator(".surfaces-table [role=checkbox]");
  await expect(marks.first()).toBeVisible();
  await marks.first().click();
  await expect(activity).toContainText("Selected surfaces");
  const selected = page.locator(".surfaces-table tr[data-selected=true]");
  const count = await selected.first().locator("td").nth(3).innerText();
  await expect(activity.locator("strong").first()).toHaveText(count.trim());
  await marks.nth(1).click();
  await expect(marks.nth(2)).toBeDisabled();
  await page.getByRole("button", { name: "Compare 2 of 2" }).click();
  const dialog = page.getByRole("dialog", { name: "Compare surfaces" });
  await expect(dialog.locator(".surface-card")).toHaveCount(2);
  await dialog.getByRole("button", { name: "Compare signals" }).click();
  await expect(page.getByRole("grid", { name: "Raw signals" })).toBeVisible();
  const url = new URL(page.url());
  expect(url.searchParams.get("q")).toMatch(/^surface:\(.+ OR .+\)$/);
  expect(url.searchParams.get("triage")).toBe("1");
});

test("A tablet comparison opens surface evidence and keeps every column on screen", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto("/surfaces");
  const table = page.locator(".surfaces-table");
  const marks = table.getByRole("checkbox");
  await expect(marks.first()).toBeVisible();
  await expect.poll(() => table.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  const probe = table.locator(".probe").first();
  const plot = probe.locator("canvas");
  await expect(plot).toHaveCSS("height", "28px");
  await plot.hover();
  await expect(probe.getByRole("status")).toHaveText(/[0-9]/);
  await expect.poll(() => table.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await marks.first().click();
  await marks.nth(1).click();
  await page.getByRole("button", { name: "Compare 2 of 2" }).click();
  const dialog = page.getByRole("dialog", { name: "Compare surfaces" });
  const name = await dialog.locator(".surface-name b").first().innerText();
  await dialog.locator(".health").first().click();
  await expect(dialog).toHaveCount(0);
  const evidence = page.getByRole("dialog", { name: "Evidence drawer" });
  await expect(evidence).toBeVisible();
  await expect(evidence).toContainText(name);
});

test("Drilling into firing rules respects the selected surface across reloads", async ({ page }) => {
  await page.goto("/surfaces");
  const firing = page.getByRole("button", { name: /rules firing for Enterprise SSO$/ });
  const count = Number(await firing.innerText());
  expect(count).toBeGreaterThan(0);
  await firing.click();
  await expect(page).toHaveURL(/state=firing/);
  await page.reload();
  const rows = page.locator(".ps-checks tbody tr[data-state]");
  await expect(rows).toHaveCount(count);
  await expect(rows.first()).toHaveAttribute("data-state", "firing");
  await page.getByRole("button", { name: "Remove surface filter · Enterprise SSO" }).click();
  await expect(page).not.toHaveURL(/surfaceId=/);
  await expect(page).toHaveURL(/state=firing/);
  await expect.poll(() => rows.count()).toBeGreaterThan(count);
});

test("The time picker uses its visible text at each phone width", async ({ page }) => {
  await page.goto("/signals");
  const range = page.getByTitle("Time range (t)");
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(range).toHaveAccessibleName(width === 320 ? "24h" : "Last 24 hours");
    await expect(range).toHaveAccessibleDescription("Time range, Last 24 hours");
  }
  await range.click();
  await expect(page.getByRole("dialog", { name: "Time range" })).toBeVisible();
});

test("Rule columns stay fixed while the real incident log loads", async ({ page }) => {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/v1/alerts?*", async (route) => {
    await wait;
    await route.continue();
  });
  await page.goto("/rules");
  const row = page.locator(".ps-checks tbody tr").first();
  const positions = () =>
    row.locator("td").evaluateAll((cells) => cells.map((cell) => Math.round(cell.getBoundingClientRect().x)));
  let loading: number[];
  try {
    await expect(row).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    loading = await positions();
  } finally {
    release();
  }
  await expect(row.locator(".ps-incident-row > span")).toHaveText(/^\d+\+?$/);
  expect(await positions()).toEqual(loading);
  const chart = page.locator(".ps-incident-chart");
  await expect(chart).toHaveAccessibleName(/Daily incidents · 30d .* (?:incident[s]?|loaded)/);
  await chart.press("End");
  await expect(chart).toHaveAccessibleName(/UTC .* (?:incident[s]?|loaded)/);
});

test("Surface trends still draw when the chart color tokens are unavailable", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/surfaces");
  const plot = page.locator(".surfaces-table .probe canvas").first();
  await expect(plot).toBeVisible();
  await page.addStyleTag({
    content: ".surfaces-table .probe canvas { --probe-ink: initial; --chart-2: initial; width: 72px; }",
  });
  await expect
    .poll(() =>
      plot.evaluate((node: HTMLCanvasElement) => {
        if (node.width !== Math.round(72 * devicePixelRatio)) return false;
        return node
          .getContext("2d")!
          .getImageData(0, 0, node.width, node.height)
          .data.some((v) => v > 0);
      }),
    )
    .toBe(true);
  expect(errors).toEqual([]);
});
