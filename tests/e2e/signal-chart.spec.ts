import { expect, test } from "@playwright/test";
import type { Explore } from "../../apps/web/src/core/models";

test("The signal probe and release labels agree with the live histogram buckets", async ({ page }) => {
  const response = page.waitForResponse((res) => new URL(res.url()).pathname === "/v1/signals/explore");
  await page.goto("/signals?from=now-90d&stack=severity&tz=UTC");
  const { histogram, releases } = (await (await response).json()) as Explore;
  const bars = page.locator(".bars");
  const tooltip = bars.locator(".volume-readout");
  await expect(bars.locator(".bin")).toHaveCount(histogram.length);
  await expect(bars.locator(".prior-line")).toBeVisible();
  const ticks = await page.locator(".histogram .signal-scale > span").allTextContents();
  const levels = ticks.map((tick) => Number(tick.replaceAll(",", "")));
  expect(levels[0]).toBe(0);
  expect(levels.at(-1)).toBeGreaterThan(Math.max(...histogram.map((bin) => bin.count)));
  for (const [i, level] of levels.entries()) expect(level).toBe(i * levels[1]!);
  const first = histogram[0]!;
  const second = histogram[1]!;
  const release = releases?.find((item) => item.version_tag);
  if (release) {
    const step = Date.parse(second.timestamp) - Date.parse(first.timestamp);
    const bucket = Math.floor((Date.parse(release.deployed_at) - Date.parse(first.timestamp)) / step);
    await bars.locator(".bin").nth(bucket).hover();
    await expect(tooltip.locator(".cursor-release")).toContainText(release.version_tag!);
  }
  await bars.press("Home");
  await expect(tooltip.locator("strong").first()).toHaveText(first.count.toLocaleString("en-US"));
  await expect(tooltip.locator(".cursor-time")).toContainText("UTC");
  await bars.press("Shift+ArrowRight");
  await expect(tooltip.locator("strong").first()).toHaveText(
    (first.count + second.count).toLocaleString("en-US"),
  );
  await expect(bars.locator(".brush")).toBeVisible();
  await bars.press("Escape");
  await expect(tooltip).toBeHidden();
  await expect(bars.locator(".brush")).toBeHidden();
  expect(new URL(page.url()).searchParams.get("from")).toBe("now-90d");
});

test("A keyboard probe follows the same scale as the issue volume plot", async ({ page }) => {
  const id = "01950000-0000-7000-8000-000000000101";
  await page.goto("/issues/" + id + "?from=now-30d&tz=UTC");
  const input = page.getByRole("slider", { name: "Inspect signal volume" });
  await input.press("End");
  await expect(input).toHaveAttribute("aria-valuetext", /UTC, [\d,]+ signals/);
  const graph = page.locator(".trigger-graph");
  const last = await graph.locator("polyline").evaluate((line: SVGPolylineElement) => {
    const point = line.points.getItem(line.points.length - 1);
    return { x: point.x, y: point.y };
  });
  const dot = await graph.locator(".volume-guide i").boundingBox();
  const frame = await graph.locator(".volume-grid").boundingBox();
  expect(Math.abs(dot!.x + dot!.width / 2 - (frame!.x + (frame!.width * last.x) / 100))).toBeLessThan(1);
  expect(Math.abs(dot!.y + dot!.height / 2 - (frame!.y + (frame!.height * last.y) / 100))).toBeLessThan(1);
  await input.press("Tab");
  await expect(graph.locator(".volume-guide")).toHaveCount(0);
});

test.describe("Signal volume touch inspection", () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test("Tap to inspect first, then zoom explicitly into that interval", async ({ page }) => {
    const response = page.waitForResponse((res) => new URL(res.url()).pathname === "/v1/signals/explore");
    await page.goto("/signals?from=now-7d&compare=none");
    const { histogram } = (await (await response).json()) as Explore;
    await page.locator(".bars .bin").nth(28).tap();
    await expect(page.locator(".volume-readout")).toBeVisible();
    expect(new URL(page.url()).searchParams.get("from")).toBe("now-7d");
    await page.getByRole("button", { name: "Zoom to interval" }).tap();
    await expect.poll(() => new URL(page.url()).searchParams.get("from")).toBe(histogram[28]!.timestamp);
    expect(new URL(page.url()).searchParams.get("to")).toBe(histogram[29]!.timestamp);
    await page.getByRole("button", { name: "Undo zoom" }).tap();
    await expect(page).toHaveURL(/from=now-7d/);
  });
});
