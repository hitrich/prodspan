import { expect, test } from "@playwright/test";

const issue = "01950000-0000-7000-8000-000000000101";

test("Reopen completions and widen a filtered facet without losing the original selection", async ({
  page,
}) => {
  await page.goto("/signals?mode=raw_signals&facets=1&from=now-7d");
  const query = page.getByRole("combobox", { name: "Filter signals" });
  await query.fill("seve");
  await expect(query).toHaveAttribute("aria-expanded", "true");
  await query.press("Escape");
  await expect(query).toHaveAttribute("aria-expanded", "false");
  await query.press("ArrowDown");
  await expect(query).toHaveAttribute("aria-expanded", "true");
  await query.press("ArrowDown");
  await query.press("Enter");
  await expect(query).toHaveValue("severity:");
  await query.fill("severity:high");
  await query.press("Enter");
  await expect(page).toHaveURL(/q=severity%3Ahigh/);
  await page.getByRole("button", { name: "Choose severity values" }).click();
  const dialog = page.getByRole("dialog", { name: "Filter by severity" });
  await expect(dialog.getByRole("checkbox", { name: /high/ })).toBeChecked();
  await dialog.getByRole("checkbox", { name: /critical/ }).click();
  await dialog.getByRole("button", { name: "Apply filters" }).click();
  await expect(dialog).toHaveCount(0);
  expect(new URL(page.url()).searchParams.get("q")).toBe("severity:(high OR critical)");
});

test("Open cell actions from the keyboard and restore column defaults", async ({ page }) => {
  await page.goto("/signals?mode=raw_signals&from=now-7d");
  const grid = page.getByRole("grid", { name: "Raw signals" });
  const severity = grid.getByRole("separator", { name: "Resize Severity" });
  await severity.press("Home");
  await expect(severity).toHaveAttribute("aria-valuenow", "76");
  await page.getByRole("button", { name: "Visible columns" }).click();
  const columns = page.getByRole("dialog", { name: "Visible columns" });
  await columns.getByRole("button", { name: "Reset columns" }).click();
  await columns.getByRole("button", { name: "Done" }).click();
  await expect(severity).toHaveAttribute("aria-valuenow", "92");
  await grid.press("ArrowDown");
  await grid.press("Shift+F10");
  const menu = page.getByRole("dialog", { name: "Cell actions" });
  await menu.getByLabel("Cell field").selectOption("severity");
  await menu.getByRole("button", { name: "Include", exact: true }).click();
  await expect(page).toHaveURL(/q=severity%3A/);
  await expect(page.getByRole("dialog", { name: "Evidence drawer" })).toHaveCount(0);
});

test("Recover hidden series and undo a keyboard zoom back to live results", async ({ page }) => {
  await page.goto("/signals?mode=raw_signals&stack=severity&live=1&from=now-7d");
  const series = page.locator(".chart-key button").first();
  await expect(series).toBeVisible();
  await series.click({ modifiers: ["Shift"] });
  await series.click();
  await page.getByRole("button", { name: "Show all series" }).click();
  await expect(page).not.toHaveURL(/hiddenSeries=/);
  const plot = page.getByRole("slider", { name: /Zoom to a time range/ });
  await plot.press("Home");
  await plot.press("Shift+ArrowRight");
  await expect(plot).toHaveAttribute("aria-valuetext", /–/);
  await plot.press("Enter");
  await expect(page).toHaveURL(/live=0/);
  await page.getByRole("button", { name: "Undo zoom" }).click();
  await expect(page).toHaveURL(/live=1/);
  expect(new URL(page.url()).searchParams.get("from")).toBe("now-7d");
});

test("Navigate evidence tabs and clear an unmatched quote search on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/signals?drawer=issue:" + issue + "&tab=waterfall");
  const drawer = page.getByRole("dialog", { name: "Evidence drawer" });
  await drawer.getByRole("button", { name: "Timeline", exact: true }).press("ArrowRight");
  await expect(drawer.getByRole("button", { name: "Quotes", exact: true })).toHaveAttribute(
    "aria-current",
    "page",
  );
  const input = drawer.getByRole("searchbox", { name: "Search quotes" });
  await input.fill("absent-quote-491567");
  await expect(drawer.getByText("No customer quotes match this search.")).toBeVisible();
  await input.press("Escape");
  await expect(input).toHaveValue("");
  await expect(drawer.locator("blockquote").first()).toContainText("Okta");
  await drawer.getByRole("button", { name: "Close evidence" }).click();
  await expect(drawer).toHaveCount(0);
});
