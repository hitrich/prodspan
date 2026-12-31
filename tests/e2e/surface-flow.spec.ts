import { expect, test, type Page } from "@playwright/test";

const read = (value: string) => Number(value.replaceAll(",", ""));

async function checkVolume(page: Page) {
  const total = read(await page.locator(".flow-reading strong").innerText());
  const parts = await page.locator(".flow-key b").allInnerTexts();
  expect(parts.map(read).reduce((sum, n) => sum + n, 0)).toBe(total);
}

test("One interval reconciles the volume, legend and linked signal rows", async ({ page }) => {
  await page.goto("/surfaces?tz=UTC");
  const graph = page.getByRole("slider", { name: "Signal volume by interval" });
  const probes = page.locator(".surfaces-table .probe output");
  await expect(graph).toBeAttached();
  const total = await page.locator(".flow-reading strong").innerText();
  await checkVolume(page);
  await page.getByRole("button", { name: /^Peak [\d,]+ signals$/ }).click();
  await expect(graph).toHaveAttribute("aria-valuetext", /UTC.*signals/);
  await expect(probes.first()).toBeVisible();
  await checkVolume(page);
  const peak = read(await page.locator(".flow-reading strong").innerText());
  expect((await probes.allInnerTexts()).map(read).reduce((sum, n) => sum + n, 0)).toBe(peak);
  await graph.press("Home");
  await expect(graph).toHaveValue("0");
  await graph.press("ArrowRight");
  await expect(graph).toHaveValue("1");
  await graph.press("End");
  await expect(graph).toHaveValue("29");
  await expect(probes.first()).toHaveAccessibleName(/observation 30 of 30/);
  await graph.press("Escape");
  await expect(probes.first()).toBeHidden();
  await expect(page.locator(".flow-reading strong")).toHaveText(total);
  const row = page.locator('.surfaces-table td[data-field="Signals"] button').first();
  await row.press("Home");
  await expect(probes.last()).toHaveAccessibleName(/observation 1 of 30/);
  await row.press("ArrowRight");
  await expect(probes.first()).toHaveAccessibleName(/observation 2 of 30/);
  await row.press("End");
  await expect(probes.last()).toHaveAccessibleName(/observation 30 of 30/);
  await row.press("Escape");
  await expect(probes.first()).toBeHidden();
  await expect(row).toBeFocused();
});

test("Replay can be paused and cleared without changing the comparison", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/surfaces?theme=dark");
  const compare = page.locator(".surfaces-table").getByRole("checkbox");
  const offset = () =>
    compare
      .first()
      .evaluate((el) => el.getBoundingClientRect().top + document.querySelector("main")!.scrollTop);
  const initial = await offset();
  await compare.first().check();
  expect(Math.abs((await offset()) - initial)).toBeLessThanOrEqual(2);
  await compare.nth(1).check();
  expect(Math.abs((await offset()) - initial)).toBeLessThanOrEqual(2);
  const graph = page.getByRole("slider", { name: "Signal volume by interval" });
  const summary = page.locator(".flow-reading strong");
  const total = await summary.innerText();
  await page.getByRole("button", { name: "Replay signal volume" }).click();
  await expect(graph).toHaveValue("1");
  await page.getByRole("button", { name: "Pause signal replay" }).click();
  await checkVolume(page);
  await page.getByRole("button", { name: "Clear interval" }).click();
  await expect(summary).toHaveText(total);
  await expect(compare.first()).toBeChecked();
  await expect(compare.nth(1)).toBeChecked();
  await expect(page.getByRole("button", { name: "Compare 2 of 2" })).toBeEnabled();
});

for (const width of [1440, 390]) {
  test("Selected metrics use a single fill without an edge at " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 920 });
    await page.goto("/overview?theme=" + (width < 600 ? "dark" : "light"));
    const selected = page.locator('.metric-trigger[aria-pressed="true"]');
    await expect(selected).toBeEnabled();
    await selected.press("ArrowRight");
    await expect(selected).toBeFocused();
    for (const toggle of ["Show all trends", "Show one trend"]) {
      await expect(page.locator(".metric-selection")).toHaveCount(1);
      const edges = await selected.evaluate((element) =>
        [element, element.parentElement!, element.previousElementSibling!].map(
          (node) => getComputedStyle(node).boxShadow,
        ),
      );
      expect(edges).toEqual(["none", "none", "none"]);
      await page.getByRole("button", { name: toggle }).click();
    }
  });
}
