import { expect, type Page, test } from "@playwright/test";
import { crew } from "../../apps/web/src/helpers/crew";

function observeWrites(page: Page) {
  const writes: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (/^\/v1\/(expert\/|ai\/mutations|briefings)/.test(path) && !["GET", "HEAD"].includes(request.method()))
      writes.push(request.method() + " " + path);
  });
  return writes;
}

test("Expert commands preserve drafts, update the lens and wait for Send", async ({ page }) => {
  const writes = observeWrites(page);
  await page.goto("/overview?copilot=open");
  const editor = page.getByLabel("Ask product expert");
  const commands = page.locator(".ps-composer").getByRole("button", { name: /Commands/ });
  const picker = page.getByRole("listbox", { name: "Commands" });
  await editor.fill("Keep the current scope.");
  await commands.click();
  await expect(picker).toBeVisible();
  await editor.press("Escape");
  await expect(picker).toBeHidden();
  await expect(editor).toHaveValue("Keep the current scope.");
  await commands.click();
  await editor.press("Home");
  await editor.press("ArrowDown");
  await expect(picker.getByRole("option", { selected: true })).toContainText("/dhm");
  await editor.press("Enter");
  await expect(editor).toHaveValue(/^Keep the current scope\.\n\nScore this change/);
  await expect(page.getByRole("combobox", { name: "Expert lens" })).toHaveAttribute(
    "value",
    "competitive_strategist",
  );
  await page.getByRole("button", { name: "Thread history" }).click();
  await expect(page.getByLabel("Search conversations")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue(/^Keep the current scope/);
  await editor.fill("/mar");
  await page.getByRole("button", { name: "Insert", exact: true }).click();
  await expect(editor).toHaveValue(/^Simulate the gross margin/);
  await expect(page.getByRole("combobox", { name: "Expert lens" })).toHaveAttribute(
    "value",
    "unit_economics_cfo",
  );
  expect(writes).toEqual([]);
});

test("Expert lens picker restores focus, keeps the draft and exposes the inherited context", async ({
  page,
}) => {
  const writes = observeWrites(page);
  await page.goto("/overview?copilot=open&from=now-30d&q=surface:checkout-billing");
  const lens = page.getByRole("combobox", { name: "Expert lens" });
  const editor = page.getByLabel("Ask product expert");
  await editor.fill("Keep this thought.");
  await lens.press("Enter");
  const menu = page.getByRole("listbox", { name: "Reasoning lenses" });
  await expect(menu.getByRole("option")).toHaveCount(8);
  await expect(menu.getByRole("option", { name: /Auto/ })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(lens).toBeFocused();
  await lens.press("Enter");
  await expect(menu.getByRole("option", { name: /Auto/ })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("option", { name: /Product risks/ })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(menu.getByRole("option", { name: /Customer discovery/ })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(lens).toContainText("Customer discovery");
  await expect(page).toHaveURL(/lens=discovery_coach/);
  await expect(editor).toHaveValue("Keep this thought.");
  const context = page.getByRole("button", { name: /Inspect expert context/ });
  await expect(context).toContainText("Last 30 days");
  await context.click();
  const details = page.getByRole("dialog", { name: "Expert context" });
  await expect(details).toContainText("surface:checkout-billing");
  await page.keyboard.press("Escape");
  await expect(context).toBeFocused();
  await page.getByRole("button", { name: /Draft question/ }).click();
  await expect(editor).toHaveValue("Keep this thought.\n\n" + crew.bloom.question);
  expect(writes).toEqual([]);
});

test("Commands keep their geometry on hover and the active shortcut is inserted once", async ({ page }) => {
  const writes = observeWrites(page);
  await page.goto("/overview?copilot=open");
  const editor = page.getByLabel("Ask product expert");
  await editor.fill("/");
  const options = page.getByRole("listbox", { name: "Commands" }).getByRole("option");
  await expect(options).toHaveCount(12);
  const row = options.filter({ hasText: "/counter" });
  const preview = page.locator(".ps-command-preview");
  await expect(preview).toContainText("Product risks");
  await expect(page.locator(".ps-prompts")).toHaveCount(0);
  const before = await row.boundingBox();
  await row.hover();
  await expect(row).toHaveAttribute("aria-selected", "true");
  await expect(preview).toContainText("Competitive analysis");
  await expect(preview).toContainText("Which competitor changes matter to our customers");
  await expect(row).toHaveCSS("box-shadow", "none");
  await expect(row).toHaveCSS("background-image", "none");
  expect(await row.boundingBox()).toEqual(before);
  await editor.press("Enter");
  await expect(editor).toHaveValue(
    "Which competitor changes matter to our customers, and how should we respond?",
  );
  await expect(options).toHaveCount(0);
  expect(writes).toEqual([]);
});

test("The Expert lens and command menus stay within a narrow phone", async ({ browser, baseURL }) => {
  const page = await browser.newPage({
    baseURL,
    viewport: { width: 320, height: 580 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce",
  });
  try {
    await page.goto("/overview?theme=light&copilot=open");
    const lens = page.getByRole("combobox", { name: "Expert lens" });
    await lens.tap();
    const menu = page.getByRole("listbox", { name: "Reasoning lenses" });
    await expect(menu).toBeVisible();
    const box = await menu.boundingBox();
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(320);
    await menu.getByRole("option", { name: /Specs and quality checks/ }).tap();
    await expect(lens).toContainText("Specs and quality checks");
    await page.getByRole("button", { name: "Commands", exact: true }).tap();
    await page.getByRole("option", { name: /\/sql/ }).tap();
    await expect(page.getByLabel("Ask product expert")).toHaveValue(/^What are customers reporting/);
    expect(
      await page.locator(".expert-panel").evaluate((node) => node.scrollWidth - node.clientWidth),
    ).toBeLessThanOrEqual(1);
  } finally {
    await page.close();
  }
});

test("Inbox selection, confirmation and patch validation stay reversible before a decision", async ({
  page,
}) => {
  const writes = observeWrites(page);
  // A new specification from Copilot may be first. Its patch is intentionally
  // locked, so exercise editing on an issue classification instead.
  await page.goto("/ai/inbox?status=proposed&entity=clustered_issue");
  const table = page.locator(".ps-inbox-table");
  const proposal = table.locator("tbody tr[tabindex]").first();
  const check = proposal.getByRole("checkbox");
  await proposal.press("x");
  await expect(check).toBeChecked();
  await page.getByRole("button", { name: "Reject selected" }).click();
  const review = page.getByRole("dialog", { name: "Reject 1 proposal?" });
  await expect(review.getByRole("listitem")).toHaveCount(1);
  await review.getByRole("button", { name: "Cancel" }).click();
  await expect(check).toBeChecked();
  await page.getByRole("button", { name: "Clear selection" }).click();
  await expect(check).not.toBeChecked();
  await proposal.press("Enter");
  const inspector = page.getByRole("dialog", { name: "Review change" });
  await expect(inspector.getByRole("button", { name: "Edit patch" })).toBeHidden();
  await inspector.locator("summary").filter({ hasText: "Technical details" }).click();
  await inspector.getByRole("button", { name: "Edit patch" }).click();
  const editor = inspector.getByLabel("Edited operations");
  await expect(editor).toBeFocused();
  await editor.fill('[{"op":"replace","path":12,"value":"test"}]');
  await expect(editor).toHaveAttribute("aria-invalid", "true");
  const approve = inspector.getByRole("button", { name: "Approve", exact: true });
  await expect(approve).toBeDisabled();
  await inspector.getByRole("button", { name: "Discard edits" }).click();
  await expect(approve).toBeEnabled();
  expect(writes).toEqual([]);
});

test("Briefing dialogs can be cancelled and require a valid surface scope", async ({ page }) => {
  const writes = observeWrites(page);
  await page.goto("/briefing?surface=unavailable-test-surface");
  await page.getByRole("button", { name: "Edit schedule" }).click();
  const schedule = page.getByRole("dialog", { name: "Briefing schedule" });
  const weekly = schedule.getByRole("switch", { name: "Weekly briefing" });
  if ((await weekly.getAttribute("aria-checked")) === "true") await weekly.click();
  await expect(schedule.getByLabel("Weekday")).toBeDisabled();
  await weekly.click();
  await expect(schedule.getByLabel("Weekday")).toBeEnabled();
  await schedule.getByRole("button", { name: "Cancel" }).click();
  await page.getByRole("button", { name: "Generate briefing" }).click();
  const form = page.getByRole("dialog", { name: "Generate a briefing" });
  await expect(form.getByText(/current selection is unavailable/)).toBeVisible();
  const submit = form.getByRole("button", { name: "Generate briefing" });
  await expect(submit).toBeDisabled();
  await form.getByLabel("Product surface").selectOption({ label: "Enterprise SSO" });
  await expect(submit).toBeEnabled();
  await form.getByRole("button", { name: "Cancel" }).click();
  expect(writes).toEqual([]);
});
