import { expect, test } from "@playwright/test";

test("Inspect a trend outside its peak, zoom around that observation and return", async ({ page }) => {
  await page.goto("/overview?tz=UTC");
  const tray = page.locator(".metric-tray");
  const plot = tray.getByRole("slider", { name: "Active users per interval trend" });
  await plot.press("End");
  const last = await plot.getAttribute("aria-valuenow");
  await expect(plot.locator(".interval-ruler")).toHaveCSS("opacity", "1");
  await plot.press("Enter");
  await expect(tray.getByRole("slider", { name: "Last interval" })).toHaveValue(last!);
  await expect(plot).toBeFocused();
  await plot.press("Enter");
  await expect(tray.locator(".trend-window")).toHaveCount(0);
  await plot.dblclick({ position: { x: 4, y: 30 } });
  await expect(tray.getByRole("slider", { name: "First interval" })).toHaveValue("1");
});

test("Surface peak and shares follow the highlighted surface through the replay timeline", async ({
  page,
}) => {
  await page.goto("/surfaces");
  const key = page.locator(".flow-key button").first();
  await key.press("Enter");
  const peak = page.getByRole("button", { name: /^Peak [\d,]+ signals for / });
  const label = await peak.getAttribute("aria-label");
  await peak.press("Enter");
  const count = await key.locator("b").innerText();
  expect(label).toContain("Peak " + count + " signals");
  await expect(page.locator(".flow-reading strong")).toHaveText(count);
  const chart = page.getByRole("slider", { name: "Signal volume by interval" });
  await chart.press("Home");
  await expect(page.locator(".flow-graph .interval-ruler")).toHaveCSS("opacity", "1");
  const counts = (await page.locator(".flow-count b").allInnerTexts()).map((n) => +n.replaceAll(",", ""));
  const total = counts.reduce((sum, n) => sum + n, 0);
  const offset = await key.locator("circle:last-child").getAttribute("stroke-dashoffset");
  expect(Number(offset)).toBeCloseTo(total ? 1 - counts[0]! / total : 1);
});

test("The latency chart opens the exact answer in the filtered review order", async ({ page }) => {
  const response = page.waitForResponse((res) => new URL(res.url()).pathname === "/v1/evals/traces");
  await page.goto("/signals?mode=ai_traces&from=now-7d");
  const { rows } = (await (await response).json()) as {
    rows: { user_outcome: string; trace_id: string; total_latency_ms: number }[];
  };
  const inspected = rows.filter((row) => row.user_outcome === "undone");
  await page.getByRole("button", { name: /^Undone / }).press("Enter");
  const marks = page.locator(".trace-marks i");
  await expect(marks).toHaveCount(inspected.length);
  const slider = page.getByRole("slider", { name: "Inspect answer response times" });
  await slider.press("End");
  await expect(marks.last()).toHaveAttribute("data-distance", "0");
  await slider.press("Escape");
  const peak = Math.max(...inspected.map((row) => row.total_latency_ms));
  await expect(slider).toHaveValue(String(inspected.findIndex((row) => row.total_latency_ms === peak)));
  await slider.press("Home");
  await slider.press("Enter");
  await expect
    .poll(() => new URL(page.url()).searchParams.get("drawer"))
    .toBe("trace:" + inspected[0]!.trace_id);
  expect(new URL(page.url()).searchParams.get("tab")).toBe("eval_review");
});

test("Issue stages navigate recorded events without toggling the disclosure", async ({ page }) => {
  await page.goto("/issues/01950000-0000-7000-8000-000000000101?from=now-30d&tz=UTC");
  const stage = page.locator(".stage-title[aria-keyshortcuts]").first();
  const expanded = await stage.getAttribute("aria-expanded");
  const marks = stage.locator(".event-ruler i");
  await stage.press("End");
  await expect(marks.last()).toHaveAttribute("data-current", "true");
  await stage.press("Home");
  await expect(marks.first()).toHaveAttribute("data-current", "true");
  await expect(stage.locator("time")).toContainText("UTC");
  await stage.press("Escape");
  await expect(stage.locator(".event-ruler output")).toBeEmpty();
  await expect(stage).toHaveAttribute("aria-expanded", expanded!);
});

test("A comparison follows the inspected bin, then uses the entire selected range", async ({ page }) => {
  await page.goto("/signals?from=now-90d&stack=severity&tz=UTC");
  const plot = page.locator(".bars");
  await expect(plot.locator(".prior-line")).toBeVisible();
  await plot.press("Home");
  await expect(plot.locator(".prior-marker")).toBeVisible();
  await plot.press("Shift+ArrowRight");
  await expect(plot.locator(".prior-marker")).toBeHidden();
  const tip = plot.locator(".volume-readout");
  const values = (await tip.locator("strong").allTextContents()).map((value) => +value.replaceAll(",", ""));
  const change = values[0]! - values[1]!;
  const sign = change > 0 ? "+" : change < 0 ? "−" : "±";
  await expect(tip.locator("em")).toHaveText(sign + Math.abs(change).toLocaleString("en-US"));
});

test.describe("Reduced motion on a touch device", () => {
  test.use({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce", hasTouch: true });
  test("Probe a response and open it directly in the review drawer", async ({ page }) => {
    await page.goto("/signals?mode=ai_traces&from=now-7d&theme=dark");
    const chart = page.getByRole("slider", { name: "Inspect answer response times" });
    await chart.tap();
    const index = Number(await chart.inputValue());
    const mark = page.locator(".trace-marks i").nth(index);
    await expect(mark).toHaveAttribute("data-distance", "0");
    await expect(mark).toHaveCSS("animation-name", "none");
    await page.getByRole("button", { name: "Review answer " + (index + 1) + "," }).tap();
    await expect.poll(() => new URL(page.url()).searchParams.get("tab")).toBe("eval_review");
  });
});
