import { expect, test } from "@playwright/test";

const issue = "01950000-0000-7000-8000-000000000101";

test("Keep the most useful context in view as issue and raw grids narrow", async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto("/signals?from=now-7d");
  const grid = page.getByRole("grid");
  const row = grid.locator(".virtual-row").first();
  const fits = () => grid.evaluate((node) => node.scrollWidth - node.clientWidth);
  await expect(row.locator('[data-field="arr_at_risk_usd"]')).toBeVisible();
  await expect.poll(fits).toBeLessThanOrEqual(1);
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(row.locator(".row-identity small")).toContainText("at risk");
    await expect.poll(fits).toBeLessThanOrEqual(1);
  }
  await page.goto("/signals?from=now-7d&mode=raw_signals&tz=UTC");
  await expect(row.locator(".row-identity small")).toContainText(/\d\d:\d\d:\d\d UTC/);
  await expect.poll(fits).toBeLessThanOrEqual(1);
  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(row.locator('[data-field="source"]')).toBeVisible();
  await expect(row.locator('[data-field="timestamp"]')).toBeVisible();
  await expect(row.locator(".row-identity small")).toHaveCount(0);
});

test("Keep the comparison key visible and allow a partial series selection to reset", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/signals?from=now-7d&stack=severity&compare=prev_period");
  const label = page.locator(".volume-label");
  await expect(label).toContainText("Signal volume");
  await expect(page.locator(".previous-label")).toBeVisible();
  await expect(page.locator(".prior-line")).toBeVisible();
  const series = page.locator(".chart-key button").first();
  await series.click();
  await expect(series).toHaveAttribute("aria-pressed", "false");
  await expect(label).toContainText("Visible volume");
  await page.getByRole("button", { name: "Show 1 hidden series" }).click();
  await expect(series).toHaveAttribute("aria-pressed", "true");
  await expect(label).toContainText("Signal volume");
  await expect(page).not.toHaveURL(/hiddenSeries=/);
});

test("Clear a question without erasing the filters underneath it", async ({ page }) => {
  await page.goto("/signals?q=severity:critical&from=now-7d");
  const remove = page.getByRole("button", { name: "Remove severity:critical", exact: true });
  await expect(remove).toBeVisible();
  await page.getByRole("button", { name: "Ask a question", exact: true }).click();
  const question = page.getByLabel("Ask in natural language");
  await question.fill("Show critical enterprise errors");
  await page.getByRole("button", { name: "Clear question" }).click();
  await expect(question).toHaveValue("");
  await expect(question).toBeFocused();
  await expect(remove).toBeVisible();
  expect(new URL(page.url()).searchParams.get("q")).toBe("severity:critical");
  await page.getByRole("button", { name: "Clear filters", exact: true }).click();
  await expect(remove).toHaveCount(0);
  expect(new URL(page.url()).searchParams.has("q")).toBe(false);
});

test("Label a one-hour UTC zoom and identify the invalid custom date field", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/signals?from=2026-06-10T12:00:00Z&to=2026-06-10T13:00:00Z&tz=UTC");
  const range = page.getByTitle("Time range (t)");
  await expect(range).toHaveAccessibleName("12:00–13:00");
  await expect(range).toHaveAccessibleDescription(/Jun 10 12:00 .*Jun 10 13:00 UTC/);
  await range.click();
  const dialog = page.getByRole("dialog", { name: "Time range" });
  const previous = dialog.getByRole("button", { name: "Previous window" });
  const next = dialog.getByRole("button", { name: "Next window" });
  await next.click();
  const from = dialog.getByLabel("From", { exact: true });
  await expect(from).toHaveValue("2026-06-10T13:00");
  await from.fill("2026-06-10T15:00");
  await expect(from).toHaveAccessibleDescription("The end must be after the start.");
  await expect(next).toBeDisabled();
  await expect(previous).toBeDisabled();
});

test("Reading a culprit record with the arrow keys keeps the same evidence open", async ({ page }) => {
  await page.goto("/signals?drawer=issue:" + issue + "&tab=culprit");
  const drawer = page.getByRole("dialog", { name: "Evidence drawer" });
  const culprit = drawer.getByRole("button", { name: "Release", exact: true });
  const details = drawer.getByText("Technical release details");
  await expect(details).toBeVisible();
  await expect(drawer.locator(".properties")).toBeHidden();
  await details.click();
  await expect(drawer.locator('dt[title="pr_number"]')).toHaveText("PR number");
  await expect(drawer.locator('dt[title="pr_url"]')).toHaveText("PR URL");
  await expect(page.locator(".virtual-row").first()).toBeVisible();
  await culprit.press("ArrowDown");
  await expect(culprit).toBeFocused();
  await expect(culprit).toHaveAttribute("aria-current", "page");
  expect(new URL(page.url()).searchParams.get("drawer")).toBe("issue:" + issue);
});

test("Small triage views show complete findings with named actions", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await page.goto("/signals?mode=raw_signals&stack=severity&from=now-7d&triage=1");
  const report = page.getByRole("region", { name: "Comparative triage" });
  await expect(report.getByRole("button", { name: /Filter by/ }).first()).toBeVisible();
  await expect(report.getByRole("button", { name: /Exclude / }).first()).toBeVisible();
  const findings = report.locator(".triage-items");
  expect(await findings.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await expect(findings).not.toContainText("+0.0 pp");
});
