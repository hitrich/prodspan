import { test, expect } from "@playwright/test";

test("Keyboard selection stays on screen when searching a long list of commands", async ({ page }) => {
  await page.goto("/overview");
  await expect(page.locator(".feed-row").first()).toBeVisible();
  await page.keyboard.press("Control+k");
  const input = page.getByRole("combobox", { name: "Search or run a command" });
  await expect(input).toBeFocused();
  const selected = page.getByRole("option", { selected: true });
  await input.press("ArrowUp");
  await expect(selected).toBeInViewport({ ratio: 0.95 });
  await expect.poll(() => page.getByRole("listbox").evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  await input.fill("e");
  await expect(selected).toBeInViewport({ ratio: 0.95 });
  await expect.poll(() => page.getByRole("listbox").evaluate((el) => el.scrollTop)).toBe(0);
  await input.fill("zzzzzzzz");
  await expect(page.getByText(/No matching commands/)).toBeVisible();
  await input.fill("onboarding");
  await expect(selected).toContainText("Getting started");
  await input.press("Enter");
  const guide = page.getByRole("dialog", { name: "Getting started" });
  await guide.getByRole("button", { name: "Skip guide" }).click();
  await expect(guide).toHaveCount(0);
  await expect(input).toHaveCount(0);
});

test("Shortcut help supports immediate search, escape and persistent opt-out across pages", async ({
  page,
}) => {
  await page.goto("/strategy");
  await expect(page.getByRole("group", { name: "Tree view" })).toBeVisible();
  await page.keyboard.press("?");
  const input = page.getByRole("textbox", { name: "Find a shortcut" });
  await expect(input).toBeFocused();
  await input.fill("rule");
  await expect(page.locator(".shortcut-results dt").filter({ hasText: "Preview rule" })).toBeVisible();
  await input.fill("nonesuch");
  await expect(page.getByText(/No matching shortcuts/)).toBeVisible();
  await input.press("Escape");
  await expect(input).toHaveValue("");
  const toggle = page.getByRole("checkbox", { name: /Enable single-key/ });
  await toggle.uncheck();
  await expect(page.locator(".shortcut-results").getByText("Off").first()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(input).toHaveCount(0);
  await page.keyboard.press("2");
  await page.keyboard.press("g");
  await page.keyboard.press("s");
  await expect(page).toHaveURL(/\/strategy$/);
  await page.goto("/rules");
  await expect(page.locator(".ps-checks tbody tr").first()).toBeVisible();
  await page.keyboard.press("n");
  await page.keyboard.press("?");
  await expect(toggle).not.toBeChecked();
  await expect(page).toHaveURL(/\/rules$/);
  await toggle.check();
  await page.keyboard.press("Escape");
  await expect(toggle).toHaveCount(0);
  await page.keyboard.press("g");
  await page.keyboard.press("s");
  await expect(page.getByRole("grid")).toBeVisible();
});

test("The URL builder can remove pins from the current and return views without sharing expert state", async ({
  page,
}) => {
  const back = "/signals?pin=source%3Asdk&view=one&threadId=previous";
  const params = new URLSearchParams({
    from: "now-30d",
    pin: "source:sdk",
    copilot: "1",
    lens: "cpo",
    returnTo: back,
  });
  await page.goto("/signals?" + params);
  await expect(page.locator(".expert-panel")).toBeVisible();
  await page.keyboard.press("Control+Shift+d");
  const dialog = page.getByRole("dialog", { name: "Build a shareable URL" });
  const locked = dialog.getByLabel("Lock dates to UTC");
  await expect(locked).toBeFocused();
  const read = async () => new URL(await dialog.getByLabel("Shareable URL").inputValue()).searchParams;
  const initial = await read();
  expect(initial.get("from")).toMatch(/Z$/);
  expect(initial.get("pin")).toBe("source:sdk");
  expect(initial.has("copilot")).toBe(false);
  expect(initial.has("lens")).toBe(false);
  expect(initial.get("returnTo")).not.toContain("threadId");
  expect(new URL(initial.get("returnTo")!, page.url()).searchParams.get("from")).toBe(initial.get("from"));
  await dialog.getByLabel("Include pinned filters").uncheck();
  await locked.uncheck();
  const relative = await read();
  expect(relative.get("from")).toBe("now-30d");
  expect(relative.has("pin")).toBe(false);
  expect(relative.get("returnTo")).toBe("/signals");
  await dialog.getByLabel("Include expert context").check();
  expect((await read()).get("copilot")).toBe("1");
  await dialog.getByLabel("Include open details").uncheck();
  expect((await read()).has("returnTo")).toBe(false);
  await dialog.getByLabel("Include expert context").uncheck();
  const shared = await dialog.getByLabel("Shareable URL").inputValue();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".expert-panel")).toBeVisible();
  // Follow the generated URL. An unqualified route would restore session pins.
  await page.goto(shared);
  await expect(page).not.toHaveURL(/[?&]pin=/);
  await expect(page.getByRole("grid")).toBeVisible();
  await page.keyboard.press("Control+Shift+d");
  await expect(dialog.getByRole("checkbox")).toHaveCount(1);
});

test.describe("Phone controls", () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, reducedMotion: "reduce" });
  test("Navigation keeps touch space, restores focus and opens search without hidden hints", async ({
    page,
  }) => {
    await page.goto("/overview");
    const trigger = page.getByLabel("Open navigation");
    await trigger.tap();
    for (const selector of [
      ".rail .identity",
      ".rail .workspace-switch",
      ".rail .search-command",
      ".rail .rail-link",
    ]) {
      expect(
        await page
          .locator(selector)
          .first()
          .evaluate((e) => e.getBoundingClientRect().height),
      ).toBeGreaterThanOrEqual(44);
    }
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
    await trigger.tap();
    await page.locator(".rail .search-command").tap();
    const panel = page.getByRole("dialog", { name: "Search or run a command" });
    await expect(panel.getByRole("combobox")).toBeFocused();
    await expect(panel.locator(".chrome-menu__shortcut").first()).toBeHidden();
    await panel
      .getByRole("option", { name: /Signals/ })
      .first()
      .tap();
    await expect(page.getByRole("grid")).toBeVisible();
    await expect(trigger).toBeVisible();
  });
  test("Every API key scope has a touch-sized label", async ({ page }) => {
    await page.goto("/settings?tab=keys");
    await page.getByRole("button", { name: "Create key", exact: true }).first().tap();
    const panel = page.getByRole("dialog", { name: "Create API key" });
    await panel.locator("summary").tap();
    const labels = panel.locator('label:has(> input[type="checkbox"]):visible');
    await expect(labels.first()).toBeVisible();
    expect(
      await labels.evaluateAll((items) =>
        Math.min(...items.map((item) => item.getBoundingClientRect().height)),
      ),
    ).toBeGreaterThanOrEqual(44);
    await panel.getByLabel("Enterprise SSO", { exact: true }).tap();
    await expect(panel.getByLabel("Enterprise SSO", { exact: true })).toBeChecked();
  });
});

test("Growth shortcuts and the navigation drawer follow the active page on a short phone", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto("/overview");
  await expect(page.locator(".feed-row").first()).toBeVisible();
  for (const [key, title] of [
    ["i", "Idea Radar"],
    ["p", "Pivot Studio"],
    ["l", "Launch"],
  ] as const) {
    await page.keyboard.press("g");
    await page.keyboard.press(key);
    await expect(page.locator("main h1").first()).toHaveText(title);
    await page.getByLabel("Open navigation").click();
    const link = page.locator('.rail [aria-current="page"]');
    await expect(link).toContainText(title);
    await expect(link).toBeInViewport({ ratio: 0.95 });
    await page.keyboard.press("Escape");
    await expect(link).not.toBeVisible();
  }
  await page.keyboard.press("Control+k");
  const input = page.getByRole("combobox", { name: "Search or run a command" });
  await input.fill("distribution");
  await expect(page.getByRole("option", { selected: true })).toContainText("Launch");
  await input.press("Enter");
  await expect(input).toHaveCount(0);
  await expect(page).toHaveURL(/\/launch/);
});
