import { expect, test } from "@playwright/test";

test("Peak zoom keeps absolute readings, comparison and keyboard focus in sync", async ({ page }) => {
  const summary = page.waitForResponse((r) => r.url().includes("/v1/overview/summary?"));
  await page.goto("/overview?tz=UTC");
  const { trend } = await (await summary).json();
  const values = trend.current.active_users as number[];
  const previous = trend.previous.active_users as number[];
  const peak = values.indexOf(Math.max(...values));
  const root = page.locator(".metric-tray");
  const chart = root.getByRole("slider", { name: "Active users per interval trend" });
  const zoom = root.getByRole("button", { name: "Zoom to peak" });
  await expect(zoom).toBeVisible();
  const height = await root.evaluate((el) => el.clientHeight);
  await zoom.press("Enter");
  const first = root.getByRole("slider", { name: "First interval" });
  const last = root.getByRole("slider", { name: "Last interval" });
  const start = Number(await first.inputValue()) - 1;
  const end = Number(await last.inputValue());
  expect(await root.evaluate((el) => el.clientHeight)).toBe(height);
  expect(start).toBeLessThanOrEqual(peak);
  expect(end).toBeGreaterThan(peak);
  expect(end - start).toBeLessThan(values.length);
  await first.press("ArrowRight");
  await expect(chart).toHaveAttribute("aria-valuemin", String(start + 2));
  await chart.press("Home");
  await expect(root.locator("output").first()).toHaveText(values[start + 1]!.toLocaleString("en-US"));
  await expect(root.locator(".trend-tip span")).toHaveText(previous[start + 1]!.toLocaleString("en-US"));
  const delta = values[start + 1]! - previous[start + 1]!;
  await expect(root.locator(".trend-tip small")).toHaveText(
    (delta < 0 ? "−" : delta > 0 ? "+" : "") + Math.abs(delta).toLocaleString("en-US"),
  );
  await expect(chart).toHaveAttribute("aria-valuetext", /UTC/);
  await chart.press("End");
  await expect(root.locator("output").first()).toHaveText(values[end - 1]!.toLocaleString("en-US"));
  await chart.press("Escape");
  await expect(root.locator("output:visible")).toHaveCount(0);
  await last.press("Escape");
  await expect(first).toHaveCount(0);
  await expect(zoom).toBeFocused();
  await expect(chart).toHaveAttribute("aria-valuemax", String(values.length));
});

test("Drag a zoomed trend at phone width and switch metrics without keeping a stale range", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 690 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/overview");
  const tray = page.locator(".metric-tray");
  await tray.getByRole("button", { name: "Zoom to peak" }).click();
  const selection = tray.locator(".trend-window");
  await expect(selection).toBeInViewport({ ratio: 1 });
  const start = tray.getByRole("slider", { name: "First interval" });
  const end = tray.getByRole("slider", { name: "Last interval" });
  const initial = Number(await start.inputValue());
  const count = Number(await end.inputValue()) - initial;
  const rect = (await selection.boundingBox())!;
  const x = rect.x + rect.width / 2;
  const y = rect.y + rect.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + (initial > 6 ? -32 : 32), y, { steps: 4 });
  await page.mouse.up();
  await expect(start).not.toHaveValue(String(initial));
  expect(Number(await end.inputValue()) - Number(await start.inputValue())).toBe(count);
  expect(await tray.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await tray.locator(".metric-trigger").nth(1).click();
  await expect(selection).toHaveCount(0);
  await expect(tray.getByRole("slider", { name: "Accounts returning on day 60 trend" })).toHaveAttribute(
    "aria-valuemin",
    "1",
  );
});
