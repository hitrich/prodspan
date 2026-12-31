import { expect, test } from "@playwright/test";

test.skip(process.env.PRODSPAN_ACCOUNT_TEST === "isolated", "Uses seeded planning data");

test("Hovering a funnel stage previews it without changing the selected stage", async ({ page }) => {
  const path =
    process.env.PRODSPAN_CUTROOM_TEST === "1"
      ? "/launch?sample=cutroom"
      : "/launch?blueprintId=01950000-0000-7000-8000-000000004300";
  await page.goto(path);
  const funnel = page.getByRole("region", { name: /Campaign funnel/ });
  const slider = funnel.getByRole("slider", { name: "Inspect funnel stage" });
  const reading = funnel.locator(".stream-reading");
  await slider.press("End");
  await expect(reading).toContainText("Paid");
  await slider.hover({ position: { x: 6, y: 12 } });
  await expect(reading).toContainText("Impressions");
  await expect(slider).toHaveValue("5");
  await expect(slider).toHaveAttribute("aria-valuetext", /^Paid/);
  await funnel.getByRole("button", { name: /^Paid/ }).hover();
  await expect(reading).toContainText("Paid");
  await funnel.getByRole("button", { name: /^Signups/ }).hover();
  await expect(reading).toContainText("Signups");
  await funnel.getByRole("heading").hover();
  await expect(reading).toContainText("Paid");
});

test("The comparison marks and their keyboard legend control the same filter", async ({ page }) => {
  await page.goto("/competitors");
  const strip = page.locator(".ps-position-strip");
  const segment = strip.locator('[data-position="behind"]');
  const legend = page.locator('.ps-position-key button[data-position="behind"]');
  await segment.hover();
  await expect(page.locator(".ps-positions small")).toContainText(/Behind .* of .*%/);
  await expect(legend).toHaveAttribute("aria-pressed", "false");
  await segment.click();
  await expect(page).toHaveURL(/matrixFilter=behind/);
  await expect(legend).toHaveAttribute("aria-pressed", "true");
  await legend.press("Enter");
  await expect(page).not.toHaveURL(/matrixFilter=/);
});

test("Briefing ratios use a shared scale, preserve the original gaps and respect reduced motion", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/briefing");
  const goals = page.locator(".ps-trajectory");
  const mode = page.getByRole("group", { name: "Compare goals" });
  const values = goals.locator(".ps-kpi b");
  const differences = goals.locator(".ps-brief-gap");
  await expect(values.nth(3)).toBeVisible();
  const original = await values.allTextContents();
  const gaps = await differences.allTextContents();
  await mode.getByRole("button", { name: "% of target" }).click();
  await expect(values.first()).toHaveText(/%$/);
  await expect(differences).toHaveText(gaps);
  const markers = goals.locator(".ps-kpi-rail > i:last-child");
  const stops = await markers.evaluateAll((marks) =>
    marks.map((el) => (el as HTMLElement).style.insetInlineStart),
  );
  expect(stops.length).toBeGreaterThan(1);
  expect(new Set(stops).size).toBe(1);
  await expect(values.locator(".planning-wheel > span").first()).toHaveCSS("animation-name", "none");
  await mode.getByRole("button", { name: "Values" }).click();
  await expect(values).toHaveText(original);
});

test("The incident ruler follows the keyboard and keeps the measured bars intact", async ({ page }) => {
  await page.goto("/rules");
  const chart = page.locator(".ps-incident-chart");
  const days = chart.locator(".ps-incidents > span");
  await expect(chart.locator('[data-loading="false"]').first()).toBeVisible();
  await expect(days).toHaveCount(30);
  const bars = () => days.locator("i").evaluateAll((items) => items.map((el) => el.style.height));
  const heights = await bars();
  await chart.press("Home");
  await expect(days.first()).toHaveAttribute("data-current", "true");
  await chart.press("ArrowRight");
  await expect(days.nth(1)).toHaveAttribute("data-current", "true");
  await expect(days.first()).toHaveAttribute("data-distance", "1");
  await expect(days.nth(2)).toHaveAttribute("data-distance", "1");
  await expect(chart).toHaveAccessibleName(/UTC/);
  expect(await bars()).toEqual(heights);
});

test("The mobile outline highlights the same ancestors navigated by keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 830 });
  await page.goto("/strategy");
  const tree = page.getByRole("treegrid", { name: "Opportunity tree" });
  const end = tree.locator("tr[data-node-id]:not([aria-expanded])").first();
  await end.focus();
  await expect(end).toHaveAttribute("data-linked", "true");
  await expect(tree.locator('tr[aria-expanded][data-linked="true"]').first()).toBeVisible();
  await end.press("ArrowLeft");
  await expect(tree.locator("tr[aria-expanded]:focus")).toHaveAttribute("data-linked", "true");
  await expect(end).toHaveAttribute("data-linked", "true");
});
