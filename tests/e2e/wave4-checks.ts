import { expect, test, type Page } from "@playwright/test";
import { join } from "node:path";

export function checkPageHealth() {
  const failures = new WeakMap<Page, string[]>();
  test.beforeEach(({ page }) => {
    const errors: string[] = [];
    failures.set(page, errors);
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (e) => {
      if (e.type() === "error") errors.push(e.text());
    });
  });
  test.afterEach(async ({ page }) => {
    expect(failures.get(page)).toEqual([]);
    await expect(
      page.locator("nextjs-portal [data-nextjs-dialog-overlay],#webpack-dev-server-client-overlay"),
    ).toHaveCount(0);
    expect((await page.locator("body").innerText()).length).toBeGreaterThan(70);
  });
}

export async function capture(page: Page, name: string) {
  if (process.env.PRODSPAN_SCREENSHOTS)
    await page.screenshot({
      path: join(process.env.PRODSPAN_SCREENSHOTS, name + ".png"),
      animations: "disabled",
    });
}
