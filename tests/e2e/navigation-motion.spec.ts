import { expect, test } from "@playwright/test";

for (const width of [1440, 320]) {
  test(
    "Search keeps the highlighted command, preview and viewport together at " + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      if (width === 320) await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto("/overview");
      await expect(page.getByRole("heading", { name: "Overview", exact: true })).toBeVisible();
      await page.keyboard.press("Control+k");
      const search = page.getByRole("combobox", { name: "Search or run a command" });
      const preview = page.locator(".command-preview");
      const active = page.getByRole("option", { selected: true });
      await expect(search).toBeFocused();
      await expect(preview).toHaveAttribute("data-command", "/overview");
      await search.press("ArrowDown");
      await expect(preview).toHaveAttribute("data-command", "/surfaces");
      if (width === 1440) {
        await page.getByRole("option", { name: /^Signals/ }).hover();
        await expect(preview).toHaveAttribute("data-command", "/signals");
      } else {
        await expect(preview.locator("path").last()).toHaveCSS("animation-name", "none");
      }
      await search.fill("impossiblematch");
      await expect(preview).toHaveCount(0);
      await search.clear();
      await search.press("ArrowUp");
      await expect
        .poll(() =>
          active.evaluate((node) => {
            const list = node.closest('[role="listbox"]')!.getBoundingClientRect();
            const row = node.getBoundingClientRect();
            return row.top >= list.top - 1 && row.bottom <= list.bottom + 1;
          }),
        )
        .toBe(true);
      await search.fill("growth strategy");
      await expect(preview.locator('[data-enabled="true"]')).toHaveCount(8);
      await search.fill("copilot");
      await expect(preview).toHaveAttribute("data-command", "expert");
      await expect(active).toContainText("Ask expert");
      await expect(preview).toBeInViewport({ ratio: 0.98 });
      await search.press("Enter");
      await expect(page.getByLabel("Ask product expert", { exact: true })).toBeVisible();
    },
  );
}

test("The directory's plotted stops are the original links, with keyboard and pointer travel", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/overview");
  const browse = page.getByRole("button", { name: "Browse pages" });
  await browse.click();
  const dialog = page.getByRole("dialog", { name: "Browse pages" });
  const map = dialog.locator(".page-route").first();
  await expect(dialog.getByRole("link")).toHaveCount(15);
  const stop = map.locator("svg > circle").nth(2);
  const point = await stop.evaluate((node) => {
    const { x, y, width, height } = node.getBoundingClientRect();
    return { x: x + width / 2, y: y + height / 2 };
  });
  await page.mouse.move(point.x, point.y);
  await expect(map).toHaveAttribute("data-index", "2");
  await page.mouse.click(point.x, point.y);
  await expect(page).toHaveURL(/\/surfaces/);
  await browse.click();
  await page.keyboard.press("g");
  await expect(dialog).toHaveAttribute("data-routing", "");
  await page.keyboard.press("s");
  await expect(dialog).toHaveCount(0);
  await expect(page).toHaveURL(/\/signals/);
});
