import { expect, test } from "@playwright/test";

for (const width of [1440, 390]) {
  test("Browse a page without changing workspace navigation at " + width + "px", async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.goto("/overview");
    const menu = page.getByRole("button", { name: "Open navigation" });
    if (width < 760) await menu.click();
    const rail = page.getByRole("navigation", { name: "Workspace", exact: true });
    const browse = rail.getByRole("button", { name: "Browse pages" });
    await expect(browse).toBeVisible();
    const links = await rail.getByRole("link").allTextContents();
    await browse.click();
    const dialog = page.getByRole("dialog", { name: "Browse pages" });
    await expect(dialog.getByRole("link")).toHaveCount(15);
    await page.keyboard.press("Escape");
    await expect(browse).toBeFocused();
    await browse.click();
    await dialog.getByRole("link", { name: /^Bets/ }).click();
    await expect(page.locator("main h1")).toHaveText("Strategic bets");
    await expect(dialog).toHaveCount(0);
    if (width < 760) await menu.click();
    await expect(rail.getByRole("link")).toHaveText(links);
  });
  test("Preview changes and return to the leading issue at " + width + "px", async ({ page }) => {
    await page.setViewportSize({ width, height: 850 });
    await page.goto("/overview");
    const row = page.locator(".feed-row:visible");
    const title = row.locator(".feed-title");
    await expect(title).toBeVisible();
    const lead = await title.innerText();
    if (width === 1440) {
      const previews = page.getByRole("group", { name: "Preview changes" }).getByRole("button");
      await previews.first().press("ArrowDown");
      await expect(previews.nth(1)).toBeFocused();
      await expect(previews.nth(1)).toHaveAttribute("aria-pressed", "true");
    } else {
      const next = page.getByRole("button", { name: "Next change" });
      await next.click();
      await expect(next).toBeFocused();
    }
    await expect(title).not.toHaveText(lead);
    await expect(row.locator(".btn.primary")).toHaveAttribute("aria-description", await title.innerText());
    await page.getByRole("button", { name: "Show more changes" }).click();
    await page.getByRole("button", { name: "Show top change", exact: true }).first().click();
    await expect(title).toHaveText(lead);
  });
}

test("Move down the metric list without changing issue selection", async ({ page }) => {
  await page.goto("/overview");
  const metrics = page.locator(".metric-trigger");
  await metrics.first().press("ArrowDown");
  await expect(metrics.nth(1)).toBeFocused();
  await expect(metrics.nth(1)).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".feed-row:visible")).toHaveCount(1);
  await metrics.nth(1).press("ArrowUp");
  await expect(metrics.first()).toHaveAttribute("aria-pressed", "true");
});

test("Switch friction units without changing the surface under review", async ({ page }) => {
  await page.goto("/surfaces");
  const activity = page.getByRole("region", { name: "Surface activity" });
  const mark = page.locator(".surfaces-table").getByRole("checkbox", { name: "Compare AI Copilot" });
  await mark.check();
  const value = activity.locator(".chrome-bar-list__value");
  await expect(value).toHaveText(/%/);
  const share = await value.innerText();
  await activity.getByText("Count", { exact: true }).click();
  await expect(value).toHaveText(/^[\d,]+$/);
  await expect(mark).toBeChecked();
  await activity.getByText("Rate", { exact: true }).click();
  await expect(value).toHaveText(share);
});

test("An alert destination opens the matching provider form", async ({ page }) => {
  await page.goto("/rules?tab=channels");
  const choices = page.getByRole("group", { name: "Alert destination" });
  const linear = choices.getByRole("button", { name: /Linear/ });
  await linear.click();
  await expect(linear).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { name: "Connect Linear" })).toBeVisible();
  await page.getByRole("button", { name: "Add channel" }).click();
  const dialog = page.getByRole("dialog", { name: "New notification channel" });
  await expect(dialog.getByRole("combobox", { name: "Provider" })).toHaveValue("linear");
  await expect(dialog.locator("input[name=team_id]")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(linear).toHaveAttribute("aria-pressed", "true");
});

test("Pinned bet stays fixed while estimates change", async ({ page }) => {
  await page.goto("/bets");
  const study = page.getByRole("region", { name: "Compare expected returns" });
  await study.getByRole("button", { name: "Compare bets", exact: true }).click();
  const reference = study.getByText(/^Compared with /);
  await expect(reference).toBeVisible();
  const label = await reference.innerText();
  await study.getByRole("button", { name: "Next estimate" }).click();
  await expect(reference).toHaveText(label);
  await study.getByRole("button", { name: "End comparison" }).click();
  await expect(reference).toHaveCount(0);
});

test("Inspect a signal peak and zoom without leaving the keyboard", async ({ page }) => {
  await page.goto("/signals");
  const peak = page.getByRole("button", { name: /^Inspect peak / });
  await peak.press("Enter");
  await page.keyboard.press("Enter");
  const undo = page.getByRole("button", { name: "Undo zoom" });
  await expect(undo).toBeVisible();
  await undo.click();
  await expect(peak).toBeVisible();
});
