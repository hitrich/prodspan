import { test, expect } from "@playwright/test";

for (const width of [1440, 320]) {
  test("Moving across the directory follows the visible page layout at " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/overview");
    if (width < 760) await page.getByLabel("Open navigation").first().click();
    const browse = page.getByRole("button", { name: "Browse pages" });
    await browse.click();
    const dialog = page.getByRole("dialog", { name: "Browse pages" });
    const link = (name: string) => dialog.getByRole("link", { name: new RegExp("^" + name) });
    await expect(dialog.getByRole("link")).toHaveCount(15);
    const map = dialog.locator(".page-route").first();
    await link("Overview").focus();
    await expect(map).toHaveAttribute("data-index", "0");
    await page.keyboard.press(width > 800 ? "ArrowDown" : "ArrowRight");
    await expect(link("Signals")).toBeFocused();
    await expect(map).toHaveAttribute("data-index", "1");
    await page.keyboard.press("End");
    await expect(link("Settings")).toBeFocused();
    await page.keyboard.press("Home");
    await expect(link("Overview")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(browse).toBeFocused();
  });
  test("Surface shares preserve volume, peak and current interval at " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 860 });
    await page.goto("/surfaces");
    const shares = page.getByRole("button", { name: "Show shares by interval" });
    await page.getByRole("button", { name: /^Peak [\d,]+ signals$/ }).click();
    const slider = page.locator(".flow-graph input");
    const at = await slider.inputValue();
    const total = Number((await page.locator(".flow-reading strong").innerText()).replaceAll(",", ""));
    await shares.click();
    await expect(shares).toHaveAttribute("aria-pressed", "true");
    await expect(slider).toHaveValue(at);
    await expect(slider).toHaveAccessibleName("Signal mix by interval");
    const rows = await page.locator(".flow-count").evaluateAll((nodes) =>
      nodes.map((node) => ({
        count: Number(node.querySelector("b")!.textContent?.replaceAll(",", "")),
        pct: Number(node.querySelector("span")!.textContent?.replace("%", "").replace("<", "")),
      })),
    );
    expect(rows.length).toBeGreaterThan(1);
    expect(rows.reduce((sum, row) => sum + row.count, 0)).toBe(total);
    for (const row of rows) expect(Math.abs(row.pct - (row.count * 100) / total)).toBeLessThan(0.101);
    await shares.click();
    await expect(slider).toHaveValue(at);
    await expect(slider).toHaveAccessibleName("Signal volume by interval");
    await expect(page.locator(".flow-count span")).toHaveCount(0);
  });
}
test("The proposed direction is visible before opening a decision", async ({ page }) => {
  await page.goto("/ai/inbox");
  const queue = page.getByRole("table", { name: "Suggestions and decisions" });
  await expect(queue.getByText("−4 pp", { exact: true })).toBeVisible();
  await expect(queue.getByText("+4 days", { exact: true })).toBeVisible();
  const decision = queue.getByRole("row").filter({ hasText: "Uncategorized" });
  await expect(decision.locator(".proposal-range")).toHaveCount(0);
  await decision.getByRole("button", { name: "Review", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Review change" })).toContainText("Authentication");
});
test("Provider filters keep the connection preview in sync without starting setup", async ({ page }) => {
  await page.goto("/settings/ai");
  const section = page.getByRole("region", { name: "Available providers" });
  const paths = page.locator(".provider-paths > g");
  await expect(paths).toHaveCount(4);
  await section.getByRole("button", { name: /^Models/ }).click();
  await expect(paths).toHaveCount(2);
  await section.getByRole("button", { name: "Ollama" }).focus();
  await expect(page.locator('.provider-paths [data-route="local_openai_compat"]')).toHaveCSS("opacity", "1");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await section.getByRole("button", { name: /^Agents/ }).click();
  await expect(section.getByRole("button", { name: "Ollama" })).toHaveCount(0);
  await expect(page.locator('.provider-paths [data-route="local_openai_compat"]')).toHaveCount(0);
});
