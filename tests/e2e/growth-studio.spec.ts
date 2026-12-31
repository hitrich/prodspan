import { expect, test } from "@playwright/test";

test.skip(process.env.PRODSPAN_ACCOUNT_TEST === "isolated", "Uses the seeded planning workspace");
const cutroom = process.env.PRODSPAN_CUTROOM_TEST === "1";
const launch = cutroom
  ? "/launch?sample=cutroom"
  : "/launch?blueprintId=01950000-0000-7000-8000-000000004300";
const sample = cutroom ? "?sample=cutroom" : "";

test("Playing and stopping a funnel preserves the selected stage", async ({ page }) => {
  await page.goto(launch);
  const chart = page.getByRole("region", { name: /Campaign funnel/ });
  const inspect = chart.getByRole("slider", { name: "Inspect funnel stage" });
  await inspect.press("End");
  await chart.getByRole("button", { name: "Replay funnel stages" }).click();
  await expect(chart.locator(".stream-reading")).toContainText("Impressions");
  await expect(inspect).toHaveValue("5");
  await chart.getByRole("button", { name: /stop funnel playback/i }).press("Escape");
  await expect(chart.locator(".stream-reading")).toContainText("Paid");
  await expect(chart.getByRole("button", { name: /^Paid/ })).toHaveAttribute("aria-pressed", "true");
});

test("A clip range previews its reported subtotal before the zoom is committed", async ({ page }) => {
  await page.goto(launch + "&tab=clips");
  const history = page.getByRole("slider", { name: "Daily clip history" });
  await expect(history).toHaveAttribute("aria-valuemax", "7");
  const counts = (await history.locator("i b").allTextContents()).map((s) => Number(s.replaceAll(",", "")));
  expect(counts).toHaveLength(7);
  const total = (n: number) =>
    counts
      .slice(-n)
      .reduce((a, b) => a + b)
      .toLocaleString("en-US");
  for (const key of ["End", "Enter", "ArrowLeft"]) await history.press(key);
  await expect(page.locator(".clip-reading strong")).toHaveText(total(2));
  await expect(page.locator(".clip-coverage")).toHaveText("2 of 2 days reported");
  await history.press("Escape");
  await expect(page.locator(".clip-reading strong")).toHaveText(total(7));
});

test("Readiness opens the corresponding check and the timeline cursor follows the day", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto(launch + "&tab=ops");
  const checks = page.getByRole("slider", { name: "Inspect readiness checks" });
  await checks.press("End");
  await checks.press("Enter");
  const focused = page.locator(".launch-check:focus-within");
  await expect(focused).toHaveCount(1);
  const check = await focused.locator("select").getAttribute("aria-label");
  expect(check).toBeTruthy();
  await expect(page.locator(".launch-check-link")).toContainText(check!);
  await page.getByRole("group", { name: "Launch views" }).getByRole("button", { name: "Timeline" }).click();
  const day = page.getByRole("slider", { name: "Inspect launch day" });
  await day.press("Home");
  await expect(day).toHaveValue("-30");
  await expect(page.locator(".launch-ruler i").first()).toHaveAttribute("data-current", "true");
  await day.press("End");
  await expect(page.locator(".launch-ruler i").last()).toHaveAttribute("data-current", "true");
  expect(await page.locator(".ps-launch").evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(
    1,
  );
});

test("Comparing idea scores updates the selected opportunity and its evidence", async ({ page }) => {
  await page.goto("/radar" + sample);
  const plot = page.getByRole("group", { name: "Compare idea scores" });
  const cells = plot.getByRole("button");
  await cells.first().press("ArrowRight");
  await expect(cells.nth(1)).toHaveAttribute("aria-pressed", "true");
  const idea = page.getByRole("table", { name: "Market opportunities" }).getByRole("button").nth(1);
  const name = await idea.innerText();
  await expect(page.locator(".idea-legend")).toContainText(name);
  await expect(page.getByRole("region", { name: "Idea preview" }).getByRole("heading")).toHaveText(name);
  await cells.nth(1).press("Home");
  await expect(cells.first()).toBeFocused();
});

test.describe("Touch planning", () => {
  test.use({ hasTouch: true, reducedMotion: "reduce", viewport: { width: 390, height: 800 } });
  test("The gauge and percent view preserve recorded totals", async ({ page }) => {
    await page.goto("/pivot" + sample);
    const diagnosis = page.getByRole("region", { name: "Traction diagnosis" });
    await expect(diagnosis.locator(".pv-share-mark")).toHaveCount(100);
    const duration = await diagnosis
      .locator(".pv-pin")
      .evaluate((pin) => Number.parseFloat(getComputedStyle(pin).transitionDuration));
    expect(duration).toBeLessThanOrEqual(0.00001);
    const smoke = page.getByRole("region", { name: "14-day smoke test" });
    const days = smoke.getByRole("progressbar", { name: "Elapsed test days" });
    await expect(days.locator(":scope > span")).toHaveCount(14);
    const totals = await smoke.locator("dd").allTextContents();
    const toggle = smoke.getByRole("button", { name: "% of target" });
    await toggle.tap();
    await expect(smoke.locator("dd").first()).toContainText("%");
    await toggle.tap();
    expect(await smoke.locator("dd").allTextContents()).toEqual(totals);
  });
});
