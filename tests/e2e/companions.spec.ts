import { expect, test } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";
import { crew, ids } from "../../apps/web/src/helpers/crew";

test("All ten helpers load, choose a lens and append to a draft without sending", async ({ page }) => {
  const writes: string[] = [];
  page.on("request", (r) => {
    if (!["HEAD", "GET"].includes(r.method()) && /\/v1\/(expert|ai)\//.test(r.url())) writes.push(r.url());
  });
  await page.goto("/overview");
  const launch = page.getByRole("button", { name: "AI helpers", exact: true });
  const editor = page.getByLabel("Ask product expert");
  const dialog = page.getByRole("dialog", { name: "AI helpers" });
  await launch.click();
  await expect(dialog.getByRole("radio")).toHaveCount(10);
  expect(
    await dialog.locator(".helper-grid .helper-body").evaluateAll(async (bodies) =>
      Promise.all(
        bodies.map(async (el) => {
          const image = new Image();
          image.src = getComputedStyle(el).backgroundImage.slice(5, -2);
          await image.decode();
          return image.naturalWidth / image.naturalHeight;
        }),
      ),
    ),
  ).toEqual(Array(10).fill(13));
  let draft = "";
  for (const id of ids) {
    const item = crew[id];
    await dialog.getByRole("radio", { name: new RegExp("^" + item.name + " ") }).click();
    await expect(dialog.getByRole("radio", { checked: true })).toHaveText(item.name);
    await expect(dialog.locator(".helper-details p")).toHaveText(item.question);
    await dialog.getByRole("button", { name: "Draft question" }).click();
    draft += (draft ? "\n\n" : "") + item.question;
    await expect(editor).toHaveValue(draft);
    await expect(editor).toBeFocused();
    await expect(page.getByRole("combobox", { name: "Expert lens" })).toHaveAttribute("value", item.lens);
    const avatar = page.locator(".ps-lens .expert-helper");
    await expect(avatar).toHaveAccessibleName(new RegExp("^" + item.name + " "));
    if (id !== ids.at(-1)) await avatar.click();
  }
  expect(writes).toEqual([]);
});

test("Picker supports keyboard selection, pinning, focus return and pausing motion", async ({ page }) => {
  await page.goto("/overview");
  const button = page.getByRole("button", { name: "AI helpers", exact: true });
  const dialog = page.getByRole("dialog", { name: "AI helpers" });
  await button.press("Enter");
  await expect(dialog.getByRole("radio", { name: /^Orbit/ })).toBeFocused();
  await page.keyboard.press("Home");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await expect(dialog.getByRole("radio", { checked: true })).toHaveText("Scout");
  await expect(dialog.getByRole("radio", { name: /^Scout/ })).toBeFocused();
  await dialog.getByRole("button", { name: "Pin Scout" }).click();
  await dialog.getByRole("button", { name: "Pause character motion" }).click();
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog", { name: "Search or run a command" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(button).toBeFocused();
  await page.goto("/bets?theme=light");
  await button.click();
  await expect(dialog.getByRole("radio", { checked: true })).toHaveText("Scout");
  await expect(dialog.getByRole("button", { name: "Pause character motion" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  const { violations } = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(
    violations
      .filter((v) => ["serious", "critical"].includes(v.impact || ""))
      .map((v) => [v.id, v.nodes.map((n) => n.target)]),
  ).toEqual([]);
  await dialog.getByRole("button", { name: "Unpin Scout" }).click();
  await page.keyboard.press("Escape");
  await button.click();
  await expect(dialog.getByRole("radio", { checked: true })).toHaveText("Regent");
});

test("Characters respond to nearby movement and come to rest", async ({ page }) => {
  await page.goto("/signals");
  const launcher = page.getByRole("button", { name: "AI helpers", exact: true });
  await launcher.click();
  const first = page.locator(".helper-grid .helper-body").first();
  await page.getByRole("radio", { name: /Volt/ }).hover();
  await expect(first).toHaveCSS("background-position", "100% 50%");
  await page.mouse.move(1, 1);
  await expect(first).toHaveCSS("background-position", "50% 50%");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.getByRole("button", { name: "Pause character motion" })).toBeDisabled();
  await page.getByRole("radio", { name: /Orbit/ }).hover();
  await expect(first).toHaveCSS("background-position", "50% 50%");
  await expect(page.locator(".helper-stage")).toHaveAttribute("data-still", "true");
});

test("Phone helper selection is usable with touch and fits a narrow screen", async ({ browser, baseURL }) => {
  const page = await browser.newPage({
    baseURL,
    viewport: { width: 320, height: 580 },
    isMobile: true,
    hasTouch: true,
    reducedMotion: "reduce",
  });
  try {
    await page.goto("/overview");
    await page.getByRole("button", { name: "AI helpers", exact: true }).tap();
    const dialog = page.getByRole("dialog", { name: "AI helpers" });
    await dialog.getByRole("radio", { name: /^Volt/ }).tap();
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await dialog.getByRole("button", { name: "Draft question" }).tap();
    await expect(page.getByLabel("Ask product expert")).toHaveValue(crew.volt.question);
    await page.locator(".ps-lens .expert-helper").tap();
    await expect(dialog.getByRole("radio", { checked: true })).toHaveText("Volt");
    await dialog.getByRole("button", { name: "Close dialog" }).tap();
    await expect(page.getByLabel("Ask product expert")).toHaveValue(crew.volt.question);
  } finally {
    await page.close();
  }
});

test("Workspace and account options support arrows, focus return, Tab and dismissal", async ({ page }) => {
  await page.goto("/overview");
  const workspace = page.getByTitle("Select workspace", { exact: true });
  const account = page.getByTitle("Account menu", { exact: true });
  await workspace.press("ArrowDown");
  await expect(page.locator("#workspace-list button").first()).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(page.getByRole("button", { name: "Workspace settings" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(workspace).toBeFocused();
  await account.press("ArrowUp");
  await expect(page.getByRole("button", { name: "Keyboard shortcuts" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(account).toBeFocused();
  await workspace.click();
  await page.keyboard.press("End");
  await page.keyboard.press("Tab");
  await expect(page.locator("#workspace-list")).toHaveCount(0);
  // The picker stays with the workspace controls, even when the rail collapses.
  await expect(page.locator(".rail .tier-switch select")).toBeFocused();
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.locator(".rail .workspace-switch").click();
  await page.keyboard.press("End");
  await page.keyboard.press("Tab");
  await expect(page.locator("#workspace-list")).toHaveCount(0);
  await expect(page.locator(".rail .tier-switch select")).toBeFocused();
});
