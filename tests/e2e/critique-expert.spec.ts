import { expect, test } from "@playwright/test";

test("A mistyped command can be corrected and the draft resumed after history", async ({ page }) => {
  await page.goto("/overview?copilot=open");
  const editor = page.getByLabel("Ask product expert");
  await editor.fill("/critiqe");
  await expect(page.getByText("No matching command")).toBeVisible();
  await expect(page.getByRole("button", { name: "Send", exact: true })).toBeDisabled();
  await editor.press("Enter");
  await expect(editor).toHaveValue("/critiqe");
  await page
    .locator(".ps-composer")
    .getByRole("button", { name: /Commands/ })
    .click();
  await page.getByRole("option", { name: /critique/ }).click();
  await expect(editor).toHaveValue(/^What are the value/);
  const draft = await editor.inputValue();
  await page.getByRole("button", { name: "Thread history" }).click();
  await expect(page.getByLabel("Search conversations")).toBeFocused();
  await expect(editor).toBeHidden();
  await page.getByRole("button", { name: "Resume draft" }).click();
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue(draft);
});

test("Reject requires confirmation and inbox shortcuts respect the letter key preference", async ({
  page,
}) => {
  let rejected = false;
  await page.route("**/reject", (route) => {
    rejected = true;
    return route.abort();
  });
  await page.goto("/ai/inbox?status=proposed");
  const row = page.locator(".ps-inbox-table tbody tr[tabindex]").first();
  const confirm = page.getByRole("dialog", { name: "Reject this proposal?" });
  await row.press("d");
  await expect(confirm).toBeVisible();
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await page.evaluate(() => localStorage.setItem("prodspan.shortcuts", "off"));
  await row.press("x");
  await expect(row.getByRole("checkbox")).toHaveAttribute("aria-checked", "false");
  await row.press("d");
  await expect(confirm).toBeHidden();
  await row.getByRole("button", { name: "Reject proposal" }).click();
  await expect(confirm).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(confirm).toBeHidden();
  expect(rejected).toBe(false);
});

test("Mobile inbox keeps the change visible and summarizes collapsed filters", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/ai/inbox?status=proposed");
  const filters = page.getByRole("button", { name: /^Filters/ });
  const tier = page.getByRole("combobox", { name: "Review policy", exact: true });
  await expect(page.locator(".ps-mobile-diff").first()).toBeVisible();
  await expect(tier).toBeHidden();
  await filters.click();
  await tier.selectOption("tier_0_suggest");
  await filters.click();
  await expect(tier).toBeHidden();
  await expect(filters).toHaveText(/Filters · 1/);
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(filters).toHaveText("Filters");
});

test("Switching AI settings tabs preserves routing edits until explicitly discarded", async ({ page }) => {
  await page.goto("/settings/ai?tab=routing");
  const timeout = page.getByLabel("Timeout in seconds for Fast extraction");
  const original = await timeout.inputValue();
  const changed = original === "19" ? "20" : "19";
  await timeout.fill(changed);
  const autonomy = page.getByRole("button", { name: "Autonomy policy" });
  await autonomy.click();
  const confirm = page.getByRole("dialog", { name: "Discard unsaved changes?" });
  await confirm.getByRole("button", { name: "Keep editing" }).click();
  await expect(timeout).toHaveValue(changed);
  await autonomy.click();
  await confirm.getByRole("button", { name: "Discard and switch" }).click();
  await expect(autonomy).toHaveAttribute("aria-pressed", "true");
  await page.getByRole("button", { name: "Capability routing" }).click();
  await expect(timeout).toHaveValue(original);
});
