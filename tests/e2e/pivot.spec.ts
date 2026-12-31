import { randomUUID } from "node:crypto";
import { expectSignedOut } from "./isolated-account";
import { test, expect } from "@playwright/test";

const isolated = process.env.PRODSPAN_ACCOUNT_TEST === "isolated";
const pilot = "01950000-0000-7000-8000-000000904002";
test.describe("Pivot Studio on the demonstration pilot", () => {
  test.skip(isolated, "Requires the demo tenant");
  test("The keyboard shortcut opens three paths, a running test and its measured cohort", async ({
    page,
  }) => {
    await page.goto("/overview");
    await expect(page.locator(".feed-row").first()).toBeVisible();
    await page.keyboard.press("g");
    await page.keyboard.press("p");
    await expect(page).toHaveURL(/\/pivot/);
    const paths = page.getByRole("region", { name: "Ranked pivot paths" });
    await expect(paths.getByRole("article")).toHaveCount(3);
    await paths.getByRole("button", { name: "How paths rank" }).click();
    for (const path of await paths.getByRole("article").all()) {
      for (const label of ["Demand", "Reach", "Code reuse"]) {
        await expect(path.getByText(label, { exact: true })).toBeVisible();
      }
    }
    await expect(
      page.getByRole("table").getByText("Implementation partners", { exact: false }),
    ).toBeVisible();
    await expect(page.getByRole("region", { name: "Traction diagnosis" })).toContainText("54.1%");
    await page.getByRole("button", { name: "Log results" }).click();
    const modal = page.getByRole("dialog", { name: "Log results" });
    const installs = modal.getByRole("spinbutton", { name: /Active installs/ });
    await expect(installs).toHaveValue("43");
    await installs.fill("0");
    await expect(modal.getByText(/Below the minimum/)).toBeVisible();
    await modal.getByRole("button", { name: "Cancel" }).click();
    await expect(modal).toHaveCount(0);
    await expect(page.getByRole("region", { name: "14-day smoke test" })).toContainText("43");
    await page.getByRole("button", { name: "Plan distribution" }).click();
    await expect(page).toHaveURL(/\/launch/);
  });
  test("A phone keeps every criterion readable and the event log reachable", async ({ browser, baseURL }) => {
    const page = await browser.newPage({
      baseURL,
      hasTouch: true,
      reducedMotion: "reduce",
      viewport: { width: 320, height: 680 },
    });
    try {
      await page.goto("/pivot?theme=light&analysisId=" + pilot);
      await expect(page.getByRole("heading", { name: "Strong retention, limited reach" })).toBeVisible();
      await expect(page.getByRole("progressbar", { name: "Elapsed test days" })).toBeVisible();
      const buttons = page.getByRole("button", { name: /Pass and stop criteria for/ });
      await expect(buttons).toHaveCount(3);
      for (const button of await buttons.all()) {
        expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
        await button.tap();
        const dialog = page.getByRole("dialog", { name: "Pass and stop criteria" });
        await expect(dialog.getByText("Stop", { exact: true })).toBeVisible();
        expect(await dialog.evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
        await page.keyboard.press("Escape");
        await expect(button).toBeFocused();
      }
      for (const width of [320, 390, 768, 1024]) {
        await page.setViewportSize({ width, height: 780 });
        expect(await page.locator(".pv").evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(
          1,
        );
      }
      await page.getByRole("button", { name: "New analysis" }).tap();
      await expect(page.getByRole("dialog").getByRole("button", { name: "Save analysis" })).toBeVisible();
      await page.keyboard.press("Escape");
    } finally {
      await page.close();
    }
  });
});

test("A new workspace can run a pivot test and record an explicit human exception without skipping the bet review", async ({
  page,
  baseURL,
  request,
}) => {
  test.skip(
    !isolated || !["127.0.0.1", "localhost"].includes(new URL(baseURL!).hostname),
    "Isolated local test accounts only",
  );
  test.setTimeout(90000);
  await expectSignedOut(request);
  await page.goto("/overview");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await page.locator("[name=name]").fill("Pivot reviewer");
  await page.locator("[name=workspace_name]").fill("Pivot verification");
  await page.locator("[name=email]").fill("pivot-" + randomUUID() + "@example.org");
  await page.locator("[name=password]").fill(randomUUID());
  await page.locator("form button[type=submit]").click();
  await page.getByRole("button", { name: "Skip guide" }).click();
  await page.goto("/pivot");
  await page.getByRole("button", { name: "Add a surface" }).click();
  const surface = page.getByRole("dialog", { name: "Add product surface" });
  await surface.locator("input[name=name]").fill("Collector");
  await surface.getByRole("button", { name: "Create surface" }).click();
  await expect(surface).toHaveCount(0);
  await page.goto("/pivot");
  await page.getByRole("button", { name: "Analyze a surface" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: "Save analysis" })).toBeDisabled();
  for (const [key, value] of Object.entries({
    weeklySignups: 14,
    activatedUsers90d: 38,
    m3CohortSize: 37,
    m3CohortRetentionPct: 54,
    aiGrossMarginPct: 71,
  })) {
    await dialog.locator("input[name=" + key + "]").fill(String(value));
  }
  await dialog.getByRole("button", { name: "Save analysis" }).click();
  await expect(page.getByRole("heading", { name: "Strong retention, limited reach" })).toBeVisible();
  await page.getByRole("button", { name: "Start 14-day test" }).click();
  await dialog.getByRole("button", { name: "Start test" }).click();
  await page.getByRole("button", { name: "Log results" }).click();
  await dialog.getByRole("spinbutton", { name: /GitHub stars/ }).fill("300");
  await dialog.getByRole("spinbutton", { name: /Active installs/ }).fill("80");
  await dialog.getByRole("spinbutton", { name: /Paid team inquiries/ }).fill("5");
  await dialog.getByRole("button", { name: "Save results" }).click();
  await expect(page.getByText("Targets met", { exact: true })).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Review decision" }).click();
  await dialog.getByRole("button", { name: "Record an exception" }).click();
  const commit = dialog.getByRole("button", { name: "Create draft bet" });
  await expect(commit).toBeDisabled();
  await dialog
    .getByRole("textbox")
    .fill("The paid pilots were signed before the test and we have documented written approval.");
  await commit.click();
  await page.getByRole("button", { name: "Open draft bet" }).click();
  await expect(page).toHaveURL(/\/bets.*betId=/);
});
