import { expect, test } from "@playwright/test";

test.skip(process.env.PRODSPAN_ACCOUNT_TEST === "isolated", "Uses the seeded planning workspace");

test("Revenue marks preview the path without changing the URL, then narrow and restore the tree", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 840 });
  await page.goto("/strategy");
  const marks = page.getByRole("group", { name: /Revenue at risk by opportunity/ }).getByRole("button");
  const tree = page.getByRole("treegrid", { name: "Opportunity tree" });
  await expect(marks.nth(1)).toBeVisible();
  await expect(tree).toBeVisible();
  const rows = tree.locator("tr[data-node-id]");
  const count = await rows.count();
  await marks.first().press("ArrowRight");
  await expect(marks.nth(1)).toBeFocused();
  await expect(tree.locator('tr[data-kind="opportunity"][data-linked="true"]').first()).toBeVisible();
  await expect(page).not.toHaveURL(/outcomeId=/);
  await marks.nth(1).press("Enter");
  await expect(page).toHaveURL(/outcomeId=/);
  await expect(marks.nth(1)).toHaveAttribute("aria-pressed", "true");
  await expect.poll(() => rows.count()).toBeLessThan(count);
  await marks.nth(1).press("Enter");
  await expect(page).not.toHaveURL(/outcomeId=/);
  await expect(rows).toHaveCount(count);
});

test("The secondary forecast picker can reach overlapping estimates and follows the main plot", async ({
  page,
}) => {
  await page.goto("/bets");
  const marks = page.getByRole("group", { name: "Expected annual revenue by bet" }).getByRole("button");
  const points = page.getByRole("group", { name: "Bet estimates" }).getByRole("button");
  await marks.first().press("End");
  await expect(marks.last()).toBeFocused();
  await expect(points.last()).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("Compare returns by").selectOption("confidence");
  await expect(page.locator(".impact-band")).toHaveCount(0);
  await points.last().press("Home");
  await expect(marks.first()).toHaveAttribute("aria-pressed", "true");
});

test("The comparison keeps its focused row and opens the corresponding rating pair", async ({ page }) => {
  await page.goto("/competitors");
  const card = page.locator(".ps-gap-focus");
  await page.getByRole("button", { name: "Next capability gap" }).click();
  const heading = (await card.locator(".ps-gap-title").innerText()).trim();
  await expect(page.locator('.ps-matrix tr:has([data-preview="true"])')).toContainText(heading);
  const scores = await card.locator(".ps-gap-scores b").allTextContents();
  expect(scores).toHaveLength(2);
  await card.click();
  const drawer = page.getByRole("dialog");
  await expect(drawer).toContainText(heading);
  await expect(drawer.locator(".ps-gap-scores b")).toHaveText(scores);
});

test("Check selection and row tracing share the loaded incident timeline", async ({ page }) => {
  await page.goto("/rules");
  const chart = page.locator(".ps-incident-daily");
  const row = page.locator(".ps-checks tbody tr[data-state]").first();
  await expect(chart.locator('[data-loading="false"]').first()).toBeVisible();
  const count = await row.locator(".ps-incident-row > span").innerText();
  await row.hover();
  await expect(chart).toHaveAttribute("data-tracing", "true");
  await expect(chart).toContainText(await row.locator(".ps-description strong").first().innerText());
  await expect(chart).toContainText(count.replace("+", "") + " of ");
  await page.getByRole("heading", { name: "Check rules" }).first().hover();
  await expect(chart).toHaveAttribute("data-tracing", "false");
  const key = page.getByRole("group", { name: "Filter checks by state" }).getByRole("button");
  await key.first().press("ArrowRight");
  await expect(key.nth(1)).toBeFocused();
  await expect(page.locator(".ps-check-mix")).toContainText("Pending");
  await expect(page).not.toHaveURL(/state=/);
});

test("Deadline and checkpoint selection update the review before opening it", async ({ page }) => {
  await page.goto("/bets?sub=timeline");
  const deadlines = page.getByRole("group", { name: "Upcoming deadlines at risk" }).getByRole("button");
  await deadlines.first().press("ArrowRight");
  await expect(deadlines.nth(1)).toHaveAttribute("aria-pressed", "true");
  const selected = (await deadlines.nth(1).getAttribute("aria-description"))!.split(" · target ")[0]!;
  await expect(page.locator(".ps-follow-up strong").first()).toContainText(selected);
  await page.getByRole("button", { name: "Review scope" }).click();
  await expect(page.getByRole("dialog")).toContainText(selected);
  await page.goto("/bets?sub=ledger");
  const checks = page.getByRole("group", { name: "Reviewed checkpoints" }).getByRole("button");
  await checks.last().press("Home");
  await expect(checks.first()).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".ps-follow-up strong").first()).toContainText(
    (await checks.first().innerText()).trim(),
  );
});

test("Pricing details preserve recorded amounts for monitored pages and omit missing prices", async ({
  page,
}) => {
  await page.route("**/v1/competitors/diffs/*", async (route) => {
    const response = await route.fetch();
    const change = await response.json();
    await route.fulfill({
      response,
      json: {
        ...change,
        pricing_deltas: [
          { tier_name: "Pro", old_price_usd: 80, new_price_usd: 60, currency: "USD", billing_unit: "seat" },
          {
            tier_name: "Starter",
            old_price_usd: null,
            new_price_usd: 10,
            currency: "USD",
            billing_unit: "seat",
          },
        ],
      },
    });
  });
  await page.goto("/competitors?tab=diffs");
  await page.locator("button.ps-price-shift").click();
  await expect(page).toHaveURL(/diffMode=pricing/);
  const prices = page.locator(".ps-price-shift");
  await expect(prices).toHaveCount(2);
  await expect(prices.first()).toContainText("-25%");
  await expect(prices.first().locator(".ps-price-row strong")).toHaveText(["80", "60"]);
  await expect(prices.last().locator(".ps-price-row strong")).toHaveText(["—", "10"]);
  await expect(prices.last()).not.toContainText("%");
});
