import { expect, type Page, test } from "@playwright/test";

test.skip(process.env.PRODSPAN_ACCOUNT_TEST === "isolated", "Requires the seeded workspace");
test.use({ reducedMotion: "reduce" });

const trigger = (page: Page) => page.getByRole("button", { name: "AI helpers", exact: true });
const picker = (page: Page) => page.getByRole("dialog", { name: "AI helpers" });
const preferences = (page: Page) =>
  page.evaluate(() => {
    const item = Object.entries(localStorage).find(([key]) => key.endsWith(".suggestions"));
    return item ? JSON.parse(item[1]) : null;
  });

test("A quiet toolbar suggestion only drafts a question after two explicit choices", async ({ page }) => {
  const writes: string[] = [];
  await page.route("**/v1/expert/**", (route) => {
    if (route.request().method() === "GET") return route.continue();
    writes.push(route.request().url());
    return route.abort();
  });
  await page.goto("/overview?health=degraded");
  await expect(trigger(page)).toBeVisible();
  await expect(page.locator(".helper-note-dot")).toHaveCount(0);
  await expect(trigger(page)).toHaveAttribute("aria-description", /Suggestion from Orbit/, {
    timeout: 20000,
  });
  await expect(picker(page)).toHaveCount(0);
  await expect(page.getByLabel("Ask product expert")).toHaveCount(0);
  expect(await preferences(page)).toEqual({
    muted: false,
    quietUntil: 0,
    seen: [{ topic: "overview-degraded", at: expect.any(Number) }],
  });
  await page.getByRole("button", { name: /which health dip reaches/ }).click();
  await expect(picker(page).getByRole("radio", { checked: true })).toHaveAccessibleName(/^Orbit/);
  const preview = picker(page).locator(".helper-details p");
  await expect(preview).toContainText("Which degraded surface deserves attention first?");
  const question = await preview.innerText();
  await picker(page).getByRole("button", { name: "Draft question" }).click();
  await expect(page.getByLabel("Ask product expert")).toHaveValue(question);
  await expect(page.locator(".ps-lens .expert-helper .helper-figure")).toHaveAttribute(
    "data-figure",
    "orbit",
  );
  await expect(page.locator(".helper-note-dot")).toHaveCount(0);
  await page.getByRole("button", { name: "Close expert" }).click();
  await expect(trigger(page)).toBeFocused();
  expect(writes).toEqual([]);
});

test.describe("Narrow toolbar", () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true });
  test("An activation gap points to Ember, with separate snooze and mute controls", async ({ page }) => {
    await page.goto("/launch?sample=cutroom");
    await expect(trigger(page)).toHaveAttribute("aria-description", /Suggestion from Ember.*activation/, {
      timeout: 20000,
    });
    await expect(page.locator(".helper-note-open")).not.toBeVisible();
    await trigger(page).tap();
    const dialog = picker(page);
    await expect(dialog.getByRole("radio", { checked: true })).toHaveAccessibleName(/^Ember/);
    await expect(dialog.locator(".helper-details p")).toContainText("Signups to Activated");
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await expect(dialog.getByRole("button", { name: "Draft question" })).toBeInViewport({ ratio: 0.98 });
    const toggle = dialog.getByRole("switch", { name: "Suggestions" });
    await dialog.getByRole("button", { name: "Hide suggestions for today" }).tap();
    await expect(toggle).toBeChecked();
    expect((await preferences(page)).quietUntil).toBeGreaterThan(await page.evaluate(() => Date.now()));
    await toggle.tap();
    await expect(toggle).not.toBeChecked();
    await page.reload();
    await trigger(page).tap();
    await expect(toggle).not.toBeChecked();
    await toggle.tap();
    expect(await preferences(page)).toMatchObject({ muted: false, quietUntil: 0 });
    await expect(dialog.getByRole("button", { name: "Hide suggestions for today" })).toHaveCount(0);
  });
});

test("No proactive offer while the user is composing a question or browsing the picker", async ({ page }) => {
  await page.clock.install();
  await page.goto("/overview?health=degraded&copilot=open");
  const editor = page.getByLabel("Ask product expert");
  await editor.fill("Review the current cohort.");
  await page.clock.fastForward(12000);
  await expect(editor).toHaveValue("Review the current cohort.");
  expect(await preferences(page)).toBeNull();
  await page.locator(".ps-lens .expert-helper").click();
  await expect(picker(page)).toBeVisible();
  await page.clock.fastForward(12000);
  await expect(picker(page).locator(".helper-today")).toHaveCount(0);
  expect(await preferences(page)).toBeNull();
});
