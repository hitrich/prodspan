import { expect, test } from "@playwright/test";

test("Arrow navigation previews tabs and Escape dismisses one layer at a time", async ({ page }) => {
  await page.goto("/rules");
  const views = page.getByRole("group", { name: "Rule views" });
  const catalog = views.getByRole("button", { name: "Catalog" });
  const channels = views.getByRole("button", { name: "Channels" });
  await catalog.press("ArrowRight");
  await expect(views.getByRole("button", { name: "Firing log" })).toBeFocused();
  await page.keyboard.press("End");
  await expect(channels).toBeFocused();
  await expect(catalog).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Enter");
  await expect(channels).toHaveAttribute("aria-pressed", "true");

  const trigger = page.getByRole("button", { name: "Add channel" });
  await trigger.click();
  const editor = page.getByRole("dialog", { name: "New notification channel" });
  await expect(editor.locator("input[name=name]")).toBeFocused();
  const provider = editor.getByRole("combobox", { name: "Provider" });
  await expect(provider).toHaveCSS("appearance", "base-select");
  await provider.click();
  await expect(editor.locator("select:open")).toHaveCount(1);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(editor).toBeVisible();
  await expect(provider).toBeFocused();
  await expect(provider).toHaveValue("slack");
  await provider.click();
  await expect(editor.locator("select:open")).toHaveCount(1);
  await page.mouse.click(8, 8);
  await expect(editor.locator("select:open")).toHaveCount(0);
  await expect(editor).toBeVisible();
  await provider.press("g");
  await expect(provider).toHaveValue("github");
  await provider.selectOption("webhook");
  await expect(editor.getByLabel("Signing secret")).toBeVisible();
  await provider.press("Escape");
  await expect(editor).toHaveCount(0);
  await expect(trigger).toBeFocused();
});

test("Mobile editors keep native selects, accessible hints and form submission values", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/bets?theme=light");
  await page.getByRole("button", { name: "New bet" }).click();
  const editor = page.getByRole("dialog", { name: "New strategic bet" });
  const surface = editor.locator("select[name=surface]");
  await expect(surface).not.toHaveCSS("appearance", "base-select");
  await expect(surface).toHaveCSS("font-size", "16px");
  await expect(
    editor.getByRole("textbox", { name: "Out of scope", exact: true }),
  ).toHaveAccessibleDescription("One non-goal per line");
  const [selected] = await surface.selectOption({ label: "Enterprise SSO" });
  expect(
    await editor.locator("form").evaluate((form) => new FormData(form as HTMLFormElement).get("surface")),
  ).toBe(selected);
  await editor.getByRole("button", { name: "Close", exact: true }).click();
  await expect(editor).toHaveCount(0);
});

test("Inspector supports keyboard resizing and reset without losing the selected record", async ({
  page,
}) => {
  await page.goto("/bets");
  const row = page.getByRole("table", { name: "Strategic bets" }).locator("tbody tr[tabindex]").first();
  await row.press("Enter");
  const grip = page.getByRole("separator", { name: "Inspector width" });
  await expect(grip).toBeVisible();
  const initial = await grip.getAttribute("aria-valuenow");
  await grip.press("Home");
  await expect(grip).toHaveAttribute("aria-valuenow", "480");
  await grip.press("ArrowLeft");
  await expect(grip).toHaveAttribute("aria-valuetext", "504 pixels");
  await grip.press("Enter");
  await expect(grip).toHaveAttribute("aria-valuenow", String(initial));
  await expect(row).toHaveAttribute("data-active", "true");
  await grip.press("Escape");
  await expect(grip).toHaveCount(0);
  await expect(row).toBeFocused();
});

test("A threshold drag previews changes and Escape restores the saved position", async ({ page }) => {
  const writes: string[] = [];
  page.on("request", (r) => {
    const path = new URL(r.url()).pathname;
    if (r.method() !== "GET" && path.startsWith("/v1/rules") && path !== "/v1/rules/preview")
      writes.push(path);
  });
  await page.goto("/rules/new");
  const guide = page.locator(".ps-threshold [role=slider]").first();
  await guide.waitFor();
  await guide.scrollIntoViewIfNeeded();
  const initial = await guide.getAttribute("aria-valuenow");
  const rect = await guide.boundingBox();
  expect(rect).toBeTruthy();
  const x = rect!.x + rect!.width / 2,
    y = rect!.y + rect!.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x, y + 44, { steps: 12 });
  await expect(guide).not.toHaveAttribute("aria-valuenow", initial!);
  await page.keyboard.press("Escape");
  await page.mouse.up();
  await expect(guide).toHaveAttribute("data-dragging", "false");
  await expect(guide).toHaveAttribute("aria-valuenow", initial!);
  await guide.press("ArrowDown");
  await expect(guide).not.toHaveAttribute("aria-valuenow", initial!);
  expect(writes).toEqual([]);
});
