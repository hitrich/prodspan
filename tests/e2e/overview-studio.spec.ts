import { expect, test } from "@playwright/test";

test("Focusing the Briefing link leaves its data untouched until navigation", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 920 });
  let reads = 0;
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/v1/briefings")) reads++;
  });
  await page.goto("/overview");
  await expect(page.locator(".feed-row:visible .feed-title")).toBeVisible();
  const link = page.locator("#workspace-navigation a[href^='/briefing']");
  await link.focus();
  await page.waitForTimeout(220);
  await expect(page).toHaveURL(/\/overview/);
  expect(reads).toBe(0);
  await link.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Product briefing" })).toBeVisible();
  await expect.poll(() => reads).toBeGreaterThan(0);
});

test("A change keeps its identity when switching from dollars to volume", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 920 });
  await page.goto("/overview");
  const options = page.getByRole("group", { name: "Preview changes" }).getByRole("button");
  await options.first().press("ArrowDown");
  const title = page.locator(".feed-row:visible .feed-title");
  const before = await title.innerText();
  const first = options.first().locator("b");
  await expect(first).toHaveText(/^\$/);
  await page.getByRole("button", { name: "Signals by count" }).click();
  await expect(options.nth(1)).toHaveAttribute("aria-pressed", "true");
  await expect(title).toHaveText(before);
  await expect(first).toHaveText(/^[\d,]+$/);
  await expect(page.locator(".change-sketch")).toHaveCount(1);
  await page.getByRole("button", { name: "ARR, annual revenue at risk" }).click();
  await expect(first).toHaveText(/^\$/);
});

test("Touch browsing distinguishes vertical scroll from a swipe", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/overview?theme=dark");
  const title = page.locator(".feed-row:visible .feed-title");
  const lead = await title.innerText();
  const swipe = async (x: number, y: number) =>
    title.evaluate(
      (el, { x, y }) => {
        const start = new Touch({ identifier: 1, target: el, clientX: 228, clientY: 210 });
        const end = new Touch({ identifier: 1, target: el, clientX: x, clientY: y });
        el.dispatchEvent(new TouchEvent("touchstart", { touches: [start], bubbles: true }));
        el.dispatchEvent(new TouchEvent("touchend", { changedTouches: [end], bubbles: true }));
      },
      { x, y },
    );
  await swipe(190, 70);
  await expect(title).toHaveText(lead);
  await swipe(72, 205);
  await expect(title).not.toHaveText(lead);
  await expect(page.locator(".change-sketch .scene-object")).toHaveCSS("animation-name", "none");
  await swipe(349, 223);
  await expect(title).toHaveText(lead);
});

for (const width of [1440, 320]) {
  test("Lines and columns keep a linked interval and the current zoom at " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.goto("/overview?trend=ai_margin_pct&tz=UTC");
    const graph = page.locator(".trend-chart");
    await page.getByRole("button", { name: /Zoom to peak/ }).click();
    await page.getByRole("button", { name: "Show columns", exact: true }).click();
    await expect(graph).toHaveAttribute("data-style", "columns");
    const plot = graph.getByRole("slider");
    await plot.press("End");
    const reading = await plot.getAttribute("aria-valuetext");
    expect(reading).toContain("%");
    await page.getByRole("button", { name: "Show lines", exact: true }).click();
    await expect(graph).toHaveAttribute("data-style", "line");
    await plot.press("End");
    await expect(plot).toHaveAttribute("aria-valuetext", reading!);
    await expect(page.locator("#metric-history")).toHaveAttribute("data-zoomed", "true");
    expect(
      await page.locator(".metric-toolbar").evaluate((e) => e.scrollWidth - e.clientWidth),
    ).toBeLessThanOrEqual(1);
  });

  test(
    "Quick comparison follows the friction order and leaves the table alone at " + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: 870 });
      await page.goto("/surfaces");
      const list = page.locator(".surface-rank-name");
      await expect(list.first()).toBeVisible();
      const names = (await list.allTextContents()).slice(0, 2);
      const preview = page.getByRole("button", { name: "Compare top two" });
      await preview.click();
      const summary = page.locator(".surface-comparison");
      await expect(summary.locator(".friction-reading > span")).toHaveText(names);
      await summary.getByText("ARR at risk", { exact: true }).click();
      await expect(summary.locator(".friction-reading b").first()).toHaveText(/^\$/);
      await summary.getByText("Health", { exact: true }).click();
      await expect(summary.locator(".friction-reading b").first()).toHaveText(/^\d+$/);
      await page.keyboard.press("Escape");
      await expect(preview).toBeFocused();
      await expect(page.locator(".surfaces-table tr[data-selected=true]")).toHaveCount(0);
    },
  );
}
test("A compact link previews its destination, and Back returns to the reading position", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 610 });
  await page.goto("/overview");
  await expect(page.locator(".metric-mode")).toBeEnabled();
  const link = page.locator('#workspace-navigation a.rail-link[href^="/signals"]');
  await link.hover();
  await expect(page.locator(".rail-hint .command-illustration")).toBeVisible();
  const pane = page.locator("#workspace-content");
  const position = await pane.evaluate((el) => {
    el.scrollTop = 190;
    return el.scrollTop;
  });
  expect(position).toBeGreaterThan(0);
  await link.click();
  await expect(page).toHaveURL(/\/signals/);
  await expect(page.locator(".page")).toHaveAttribute("data-arrival", "open");
  await page.goBack();
  await expect(page.locator(".page")).toHaveAttribute("data-arrival", "return");
  await expect.poll(() => pane.evaluate((el) => el.scrollTop)).toBe(position);
});

test("Activating the selected expert again replays only when motion is enabled", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/overview");
  await page.getByRole("button", { name: "AI helpers", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "AI helpers" });
  const portrait = dialog.locator(".helper-portrait .helper-figure");
  const active = dialog.getByRole("radio", { checked: true });
  await expect(portrait).toHaveAttribute("data-reaction", "play");
  await expect(portrait).not.toHaveAttribute("data-reaction");
  await active.press("Enter");
  await expect(portrait).toHaveAttribute("data-reaction", "play");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(dialog.locator(".helper-replay")).toHaveCount(0);
  await active.press("Enter");
  await expect(portrait).not.toHaveAttribute("data-reaction");
});

test("A pending reading accepts a metric selection without enabling its drill-down", async ({ page }) => {
  let resume!: () => void;
  const wait = new Promise<void>((resolve) => {
    resume = resolve;
  });
  await page.route("**/v1/overview/summary?*", async (route) => {
    await wait;
    await route.continue();
  });
  await page.goto("/overview", { waitUntil: "domcontentloaded" });
  const metrics = page.locator(".metric-trigger");
  const history = page.locator("#metric-history");
  try {
    await expect(page.locator(".metric-tray")).toHaveAttribute("aria-busy", "true");
    await metrics.first().press("ArrowDown");
    await expect(metrics.nth(1)).toBeFocused();
    await expect(history).toHaveAttribute("data-metric", "m3_retention_pct");
    await expect(page.locator(".metric-drill").nth(1)).toBeDisabled();
  } finally {
    resume();
  }
  await expect(page.locator(".metric-drill").nth(1)).toBeEnabled();
  await expect(metrics.nth(1)).toBeFocused();
  await expect(history).toHaveAttribute("data-metric", "m3_retention_pct");
});
