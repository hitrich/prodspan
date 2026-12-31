import { expect, test, type Page } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";

const guide = (page: Page) => page.getByRole("dialog", { name: "Getting started" });
async function checkStep(page: Page, expected: string) {
  const panel = guide(page);
  const title = panel.getByRole("heading", { level: 1 });
  await expect(title).toContainText(expected);
  await expect(title).toBeFocused();
  await expect(panel.getByRole("button", { name: "Skip guide" })).toBeVisible();
  await expect.poll(() => panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
}

test("First launch can pause motion, personalize a helper, resume and open the correct setup", async ({
  page,
}) => {
  const writes: string[] = [];
  page.on("request", (req) => {
    if (new URL(req.url()).pathname.startsWith("/v1/") && req.method() === "POST") writes.push(req.url());
  });
  await page.goto("/overview?welcome=1");
  await checkStep(page, "Welcome");
  const panel = guide(page);
  await panel.getByRole("button", { name: "Pause helper motion" }).click();
  await expect(panel.locator(".portrait")).toHaveAttribute("data-still", "true");
  await panel.getByRole("button", { name: "Satin" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  const next = panel.getByRole("button", { name: "Continue" });
  await next.click();
  await checkStep(page, "Meet your helpers");
  await panel.getByRole("button", { name: "Pico · Unit economics" }).press("Enter");
  await panel.getByRole("button", { name: "Pin Pico" }).click();
  await page.reload();
  await checkStep(page, "Meet your helpers");
  await expect(panel.getByRole("button", { name: "Unpin Pico" })).toBeVisible();
  await panel.getByRole("button", { name: "Play helper motion" }).click();
  await panel.getByRole("button", { name: "Bloom · Discovery" }).click();
  const body = panel.locator(".portrait [data-figure=bloom] .helper-body");
  await body.waitFor();
  await panel.locator(".portrait").hover({ position: { x: 12, y: 60 } });
  await expect.poll(() => body.evaluate((el) => (el as HTMLElement).style.backgroundPosition)).not.toBe("");
  await next.click();
  await checkStep(page, "Where to start?");
  await panel.getByRole("button", { name: /Add a product surface/ }).click();
  await expect(page.getByRole("dialog", { name: "Add product surface" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.goto("/overview");
  await expect(page.getByRole("heading", { name: "Overview", level: 1 })).toBeVisible();
  await expect(page.getByTitle(/AI helpers · Pico/)).toBeVisible();
  expect(writes).toEqual([]);
});

test("Guide replay returns to the original view and leaves its filters intact", async ({ page }) => {
  await page.goto("/signals?q=source%3Agithub");
  await page.getByRole("heading", { name: "Signals", level: 1 }).waitFor();
  await page.keyboard.press("Control+k");
  await page.keyboard.type("Getting started");
  await page.keyboard.press("Enter");
  await checkStep(page, "Welcome");
  await page.keyboard.press("Control+k");
  await expect(page.getByRole("dialog", { name: "Search or run a command" })).toHaveCount(0);
  await guide(page).getByRole("button", { name: "Continue" }).click();
  await checkStep(page, "Meet your helpers");
  await page.keyboard.press("Escape");
  await checkStep(page, "Welcome");
  await page.keyboard.press("Escape");
  await expect(guide(page)).toHaveCount(0);
  expect(new URL(page.url()).searchParams.get("q")).toBe("source:github");
  await expect(page.getByRole("heading", { name: "Signals" })).toBeVisible();
});

test("Read-only setup stays navigable at 320 px with reduced motion", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/v1/auth/me", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), role: "viewer", read_only: true } });
  });
  await page.goto("/overview?welcome=1&theme=light");
  const panel = guide(page);
  for (const title of ["Welcome", "Meet your helpers", "Explore your workspace"]) {
    await checkStep(page, title);
    await expect(panel.locator(".portrait")).toHaveAttribute("data-still", "true");
    await expect(panel.getByRole("button", { name: /helper motion/ })).toHaveCount(0);
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(
      violations
        .filter((v) => ["serious", "critical"].includes(v.impact || ""))
        .map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.target) })),
    ).toEqual([]);
    if (title !== "Explore your workspace") await panel.getByRole("button", { name: "Continue" }).click();
  }
  await expect(
    panel.getByRole("button", { name: /Add a product|Import signals|example|Connect a source/ }),
  ).toHaveCount(0);
  await panel.getByRole("button", { name: /Browse surfaces/ }).click();
  await expect(page).toHaveURL(/\/surfaces/);
  await expect(guide(page)).toHaveCount(0);
});

test("A failed workspace check can recover without reloading the window", async ({ page }) => {
  await page.route(
    "**/v1/auth/me",
    (route) => route.fulfill({ status: 503, json: { detail: "Temporarily unavailable" } }),
    { times: 1 },
  );
  await page.goto("/overview");
  await expect(page.getByRole("heading", { name: "Can’t open your workspace" })).toBeVisible();
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Overview", level: 1 })).toBeVisible();
});
