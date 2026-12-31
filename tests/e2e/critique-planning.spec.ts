import { expect, type Locator, test } from "@playwright/test";

test.skip(process.env.PRODSPAN_ACCOUNT_TEST === "isolated", "Uses the seeded planning workspace");

async function expectVisibleChoices(group: Locator) {
  await expect(group).toBeVisible();
  await group.evaluate(() => document.fonts.ready);
  await expect.poll(() => group.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
}

test.describe("Narrow planning workspace", () => {
  test.use({ viewport: { width: 320, height: 700 }, hasTouch: true, reducedMotion: "reduce" });

  test("All comparison views fit, with filters available above the first row", async ({ page }) => {
    await page.goto("/competitors?theme=light");
    const views = page.getByRole("group", { name: "Competitor views" });
    await expectVisibleChoices(views);
    const toolbar = page.locator(".ps-compare-tools");
    const toggle = toolbar.getByRole("button", { name: /^Compare/ });
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator(".ps-matrix-btn").first()).toBeInViewport();
    await toggle.tap();
    await toolbar.getByLabel("Position", { exact: true }).selectOption("behind");
    await expect(page).toHaveURL(/matrixFilter=behind/);
    await toggle.tap();
    await expect(toggle).toHaveAccessibleName(/filters active/);
    await toggle.tap();
    await toolbar.getByRole("button", { name: "Clear filters" }).tap();
    await expect(page).not.toHaveURL(/matrixFilter=/);
    await views.getByRole("button", { name: "Change feed" }).tap();
    const modes = page.getByRole("group", { name: "Compare changes" });
    await expectVisibleChoices(modes);
    await modes.getByRole("button", { name: "Playbook" }).tap();
    await expect(page).toHaveURL(/diffMode=playbook/);
  });

  test("Bet filters survive folding and every detail tab fits without scrolling", async ({ page }) => {
    await page.goto("/bets");
    const toolbar = page.locator(".ps-bet-toolbar");
    const toggle = toolbar.getByRole("button", { name: /^Filter and sort/ });
    await toggle.tap();
    await toolbar.getByLabel("Status", { exact: true }).selectOption("draft");
    await toggle.tap();
    await page.reload();
    await expect(toggle).toHaveAccessibleName(/filters active/);
    await toggle.tap();
    await expect(toolbar.getByLabel("Status", { exact: true })).toHaveValue("draft");
    await toolbar.getByRole("button", { name: "Clear filters" }).tap();
    await toggle.tap();
    await page.locator(".ps-bets-table tbody tr[tabindex]").first().tap();
    const tabs = page.getByRole("group", { name: "Bet details" });
    await expectVisibleChoices(tabs);
    await tabs.getByRole("button", { name: "Spec & decisions" }).press("End");
    await expect(tabs.getByRole("button", { name: "Playbook" })).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/tab=playbook/);
  });

  test("The canvas starts at reading size and Fit tree zooms out to the overview", async ({ page }) => {
    await page.goto("/strategy");
    await expect(page.getByRole("treegrid", { name: "Opportunity tree" })).toBeVisible();
    await page.getByRole("button", { name: "Canvas", exact: true }).tap();
    const root = page.locator(".react-flow__node").first();
    await expect(root).toBeInViewport();
    const scale = () =>
      page.locator(".ps-zoom-reset").evaluate((el) => Number.parseInt(el.textContent ?? "", 10));
    await expect.poll(scale).toBeGreaterThan(60);
    await page.getByRole("button", { name: "Fit tree", exact: true }).tap();
    await expect.poll(scale).toBeLessThan(60);
  });
});

test("Filtered check totals agree with the check list, and a day opens its UTC log", async ({ page }) => {
  await page.goto("/rules?ruleType=threshold_ratio");
  const firing = page.locator(".ps-readings-values").getByRole("button", { name: /^Firing/ });
  await expect(firing.locator("strong")).toHaveText(/^\d+$/);
  const count = Number(await firing.locator("strong").innerText());
  await firing.click();
  await expect(page).toHaveURL(/state=firing/);
  await expect(page.locator(".ps-checks tbody tr[data-state]")).toHaveCount(count);
  const incidents = page.locator(".ps-incident-chart");
  await incidents.press("Home");
  await expect(incidents).toHaveAccessibleName(/UTC/);
  await incidents.press("Enter");
  await expect(page).toHaveURL(/alertDate=\d{4}-\d{2}-\d{2}/);
});

test("Briefing targets share a baseline even when currency values are longer", async ({ page }) => {
  await page.goto("/briefing");
  const values = page.locator(".ps-trajectory .ps-kpi b");
  await expect(values.nth(3)).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const tops = await values.evaluateAll((items) =>
    items.slice(0, 4).map((el) => el.getBoundingClientRect().top),
  );
  expect(Math.max(...tops) - Math.min(...tops)).toBeLessThanOrEqual(1);
});
