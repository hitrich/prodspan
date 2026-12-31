import { test, expect } from "@playwright/test";

const blueprint = "01950000-0000-7000-8000-000000004300";
const url = "/launch?blueprintId=" + blueprint;

test.describe("Launch command center", () => {
  test.skip(process.env.PRODSPAN_ACCOUNT_TEST === "isolated", "Requires the synthetic workspace");
  test("Opening a bet finds its existing plan and the first conversion leak", async ({ page }) => {
    await page.goto("/launch?new=strategic_bet&targetId=01950000-0000-7000-8000-000000000264");
    await expect(page).toHaveURL(new RegExp("blueprintId=" + blueprint));
    await expect(page.locator(".launch-insight")).toContainText("Fix onboarding before increasing spend");
    const grid = page.getByRole("table", { name: "Campaign performance" });
    await expect(grid.locator("tbody tr")).toHaveCount(3);
    const search = page.getByRole("searchbox", { name: "Find a campaign" });
    await search.fill("absent-campaign");
    await page.getByRole("button", { name: "Clear filters" }).click();
    await search.fill("walkthrough");
    const row = grid.locator("tbody tr").filter({ hasText: "Setup walkthroughs" });
    await expect(row).toContainText("80,000");
    await row.press("Enter");
    const drawer = page.getByRole("dialog", { name: "Setup walkthroughs" });
    await expect(drawer.getByText("sso-walkthrough")).toBeHidden();
    await drawer.locator("summary").filter({ hasText: "Tracking details" }).click();
    await expect(drawer.getByText("sso-walkthrough")).toBeVisible();
    await drawer.getByRole("button", { name: "Launch plan", exact: true }).click();
    await expect(drawer).toContainText("Trace the first step people abandon");
    await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
  });

  test("Clip studio responds to keyboard ranges, model changes and creator evidence", async ({ page }) => {
    await page.goto(url + "&tab=clips");
    const history = page.getByRole("slider", { name: "Daily clip history" });
    await expect(history).toHaveAttribute("aria-valuemax", "7");
    await page.getByLabel("Clip period").selectOption("30");
    await expect(history).toHaveAttribute("aria-valuemax", "30");
    await expect(history.locator("i")).toHaveCount(7);
    for (const key of ["End", "Enter", "ArrowLeft", "ArrowLeft", "Enter"]) await history.press(key);
    await expect(history).toHaveAttribute("aria-valuemax", "3");
    await page.locator(".launch-velocity").getByRole("button", { name: "Reset" }).click();
    await expect(history).toHaveAttribute("aria-valuemax", "30");
    await page.getByRole("button", { name: "Model costs" }).click();
    const model = page.getByRole("dialog", { name: "Clip economics" });
    await model.getByLabel("Monthly budget ($)").fill("1000");
    await expect(model.locator(".launch-preview")).toContainText("500,000");
    await model.getByLabel("Creator retainers ($)").fill("1500");
    await expect(model.getByRole("alert")).toContainText("Retainers exceed");
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Check a bounty" }).click();
    const review = page.getByRole("dialog", { name: "Check a creator bounty" });
    await review.getByLabel("Verified views").fill("5000");
    await review.getByLabel("Likes").fill("75");
    await review.getByLabel(/US, CA/).fill("60");
    for (const checkbox of await review.getByRole("checkbox").all()) await checkbox.check();
    await expect(review).toContainText("Eligible estimate · $10.00");
  });

  test("Readiness and timeline remain usable at 320 pixels", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 680 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(url);
    await expect(page.locator(".launch-board tbody tr")).toHaveCount(3);
    for (const width of [320, 390, 768, 1024]) {
      await page.setViewportSize({ width, height: 680 });
      expect(
        await page
          .locator(".launch-board tbody tr")
          .evaluateAll((rows) =>
            rows.every((row) =>
              Array.from(row.querySelectorAll("td")).every(
                (cell) => cell.getBoundingClientRect().bottom <= row.getBoundingClientRect().bottom + 1,
              ),
            ),
          ),
      ).toBe(true);
    }
    await page.setViewportSize({ width: 320, height: 680 });
    await page
      .getByRole("group", { name: "Launch views" })
      .getByRole("button", { name: /Readiness/ })
      .click();
    await expect(page.locator(".launch-check")).toHaveCount(18);
    await page.getByRole("checkbox", { name: /Only blockers/ }).check();
    await expect(page.locator(".launch-check")).toHaveCount(2);
    await page.getByRole("group", { name: "Launch views" }).getByRole("button", { name: "Timeline" }).click();
    await expect(page.locator(".launch-track")).toHaveCount(6);
    const first = page.locator(".launch-timeline details").first();
    await first.locator("summary").click();
    await expect(first.locator("p")).toBeVisible();
    expect(
      await page.locator(".ps-launch").evaluate((e) => e.scrollWidth - e.clientWidth),
    ).toBeLessThanOrEqual(1);
  });

  test("Create a launch and campaign, prevent conflicting writes, then archive the test plan", async ({
    page,
    request,
  }) => {
    test.skip(process.env.PRODSPAN_E2E_WRITES !== "acme-only", "Only on the disposable Acme test stack");
    expect(await (await request.get("/v1/auth/me")).json()).toMatchObject({
      demo: true,
      role: "owner",
      workspace_id: "01950000-0000-7000-8000-000000000001",
    });
    const endpoint = "/v1/gtm/blueprints";
    await page.goto(url);
    await page.getByRole("button", { name: "New launch", exact: true }).click();
    const form = page.getByRole("dialog", { name: "New launch" });
    const name = "Launch rehearsal " + Date.now();
    await form.getByLabel("Launch name").fill(name);
    const created = page.waitForResponse(
      (r) => r.url().endsWith(endpoint) && r.request().method() === "POST",
    );
    await form.getByRole("button", { name: "Create launch", exact: true }).click();
    const response = await created;
    expect(response.status(), await response.text()).toBe(201);
    const plan = await response.json();
    const path = endpoint + "/" + plan.id;
    try {
      await expect(page).toHaveURL(new RegExp("blueprintId=" + plan.id));
      await page.getByRole("button", { name: "New campaign", exact: true }).click();
      const campaign = page.getByRole("dialog", { name: "New campaign" });
      await campaign.getByLabel("Campaign name").fill("Setup test");
      const added = page.waitForResponse(
        (r) => r.url().endsWith("/v1/gtm/campaigns") && r.request().method() === "POST",
      );
      await campaign.getByRole("button", { name: "Create campaign", exact: true }).click();
      const entry = await added;
      expect(entry.status(), await entry.text()).toBe(201);
      const c = await entry.json();
      await expect(page.locator(".launch-board")).toContainText("Setup test");
      expect((await request.patch(path, { data: { status: "active_launch" } })).status()).toBe(422);
      expect(
        (await request.patch(path, { data: { checklist: { index: 0, status: "done" } } })).status(),
      ).toBe(200);
      expect(
        (
          await request.patch(path, { data: { expected_updated_at: plan.updated_at, title: "Outdated" } })
        ).status(),
      ).toBe(409);
      expect(
        (await request.patch("/v1/gtm/campaigns/" + c.id, { data: { status: "paused" } })).status(),
      ).toBe(200);
      await page.reload();
      await expect(page.locator(".launch-board")).toContainText("paused");
    } finally {
      expect((await request.patch(path, { data: { status: "archived" } })).status()).toBe(200);
    }
  });
});
