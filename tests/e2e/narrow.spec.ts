import { test, expect } from "@playwright/test";
for (const width of [320, 390])
  test("Workspace pages contain their scroll regions at " + width + " px", async ({ page }) => {
    test.setTimeout(90000);
    await page.setViewportSize({ width, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const failures: string[] = [];
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    for (const path of [
      "overview",
      "signals",
      "surfaces",
      "issues/01950000-0000-7000-8000-000000000101",
      "strategy",
      "bets",
      "competitors",
      "rules",
      "radar",
      "pivot",
      "launch",
      "briefing",
      "settings/ai",
      "ai/inbox",
      "sources",
      "settings",
    ]) {
      await page.goto("/" + path);
      await expect(page.locator("main h1").first()).toBeVisible();
      await page.waitForLoadState("networkidle");
      const excess = await page
        .locator("main")
        .evaluate((el) =>
          Math.max(el.scrollWidth - el.clientWidth, document.documentElement.scrollWidth - innerWidth),
        );
      if (excess > 1) failures.push(path + " overflows by " + excess + "px");
    }
    expect(errors).toEqual([]);
    expect(failures).toEqual([]);
  });
