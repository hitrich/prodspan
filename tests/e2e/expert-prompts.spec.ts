import { expect, test } from "@playwright/test";
import { crew, ids } from "../../apps/web/src/helpers/crew";

test("Each specialist has three questions that can be browsed without replacing a draft", async ({
  page,
}) => {
  test.setTimeout(60000);
  await page.setViewportSize({ width: 320, height: 706 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const writes: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/v1/expert/") && r.method() === "POST") writes.push(r.url());
  });
  await page.goto("/overview?copilot=open");
  const draft = page.getByLabel("Ask product expert");
  const rail = page.getByRole("group", { name: "Choose a specialist" });
  const card = page.locator(".ps-helper-question");
  const text = card.locator(".ps-print-copy > [aria-hidden=false]");
  const scope = page.getByRole("button", { name: /Inspect expert context/ }).locator(".ps-cut");
  await expect(scope).toContainText("Last 7 days");
  await expect.poll(() => scope.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await draft.fill("Keep my notes.");
  const items = new Set<string>();
  for (const id of ids) {
    const member = crew[id];
    const target = rail.getByRole("button", {
      name: "Ask " + member.name + " about " + member.specialty.toLowerCase(),
    });
    await target.click();
    await expect(target).toHaveAttribute("aria-pressed", "true");
    await expect(card).toHaveAccessibleName(/1 of 3/);
    await expect(card).toHaveAccessibleName(/Draft question/);
    await expect(text.locator("strong")).toHaveText(member.question.split(/(?<=[?.]) /)[0]!);
    const height = await card.evaluate((el) => el.clientHeight);
    for (let i = 0; i < 3; i++) {
      await expect(card).toHaveAccessibleName(new RegExp(i + 1 + " of 3"));
      const question = await text.locator("strong").innerText();
      expect(items.has(question), member.name + " repeated " + question).toBe(false);
      items.add(question);
      const box = await card.evaluate((el) => [
        el.clientHeight,
        el.scrollWidth - el.clientWidth,
        el.getAnimations({ subtree: true }).length,
      ]);
      expect(box).toEqual([height, 0, 0]);
      await card.press("ArrowRight");
    }
    await expect(card).toHaveAccessibleName(/1 of 3/);
    await expect(draft).toHaveValue("Keep my notes.");
  }
  expect(items.size).toEqual(30);
  expect(writes).toEqual([]);
});

test("A swipe changes the question, undo restores whitespace and later edits stay safe", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/overview?copilot=open");
  const card = page.locator(".ps-helper-question");
  const draft = page.getByLabel("Ask product expert");
  const original = "Keep the north region. \n  ";
  await draft.fill(original);
  await expect(card).toBeInViewport();
  await page.evaluate(() => document.fonts.ready);
  const box = (await card.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.8, box.y + 48);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.3, box.y + 48, { steps: 6 });
  await page.mouse.up();
  await expect(card).toHaveAccessibleName(/2 of 3/);
  await expect(draft).toHaveValue(original);
  await page.getByRole("button", { name: "Previous question" }).click();
  await card.click();
  const appended = original.trimEnd() + "\n\n" + crew.orbit.question;
  await expect(draft).toHaveValue(appended);
  await expect(card).toHaveAccessibleName(/Undo/);
  await card.press("Enter");
  await expect(draft).toBeFocused();
  await expect(draft).toHaveValue(original);
  await card.press("Enter");
  const edit = appended + " Include last month.";
  await draft.fill(edit);
  await expect(card).not.toHaveAccessibleName(/Undo/);
  await expect(card).toHaveAttribute("aria-disabled", "true");
  await page.getByRole("button", { name: "Next question" }).click();
  await expect(card).toHaveAccessibleName(/Draft question/);
  await expect(draft).toHaveValue(edit);
  await expect(page.locator(".ps-turn")).toHaveCount(0);
});

test("The lens picker blocks background controls and restores focus and helper hints", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 880 });
  await page.goto("/overview?copilot=open");
  const lens = page.getByRole("combobox", { name: "Expert lens" });
  await lens.press("Enter");
  await expect(page.getByRole("option", { name: /^Auto/ })).toBeFocused();
  const nav = page.locator("#workspace-navigation");
  await expect.poll(() => nav.evaluate((el) => !!el.closest("[inert]"))).toBe(true);
  await page.keyboard.press("Escape");
  await expect(lens).toBeFocused();
  await expect.poll(() => nav.evaluate((el) => !!el.closest("[inert]"))).toBe(false);
  const forge = page.getByRole("button", { name: /Ask Forge about/ });
  await forge.hover();
  await expect(page.locator(".ps-expertise")).toHaveText("Test design");
  await page.mouse.move(0, 0);
  await expect(page.locator(".ps-expertise")).toHaveAttribute("data-visible", "false");
});
