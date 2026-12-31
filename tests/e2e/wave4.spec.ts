import { expect, test } from "@playwright/test";
import { capture, checkPageHealth } from "./wave4-checks";

checkPageHealth();

test("Progressive navigation keeps hidden pages reachable and restores the workspace tier", async ({
  page,
}) => {
  await page.goto("/overview");
  const rail = page.getByRole("navigation", { name: "Workspace", exact: true }).getByRole("link");
  const tier = page.locator(".tier-switch select");
  await expect(rail).toHaveCount(4);
  await expect(page.locator(".feed-row").first()).toBeVisible();
  await capture(page, "overview");
  try {
    await tier.selectOption("growth_strategy");
    await expect(rail).toHaveCount(8);
    await page.goto("/radar");
    await page.getByRole("button", { name: "Show in navigation" }).click();
    await expect(rail).toHaveCount(12);
    await page.reload();
    await expect(rail).toHaveCount(12);
  } finally {
    await tier.selectOption("core_pulse");
    await expect(rail).toHaveCount(4);
  }
  await page.goto("/bets");
  await expect(page.locator(".tier-pin")).toBeVisible();
  await page.setViewportSize({ width: 320, height: 700 });
  await expect(page.locator("main .tier-pin")).toHaveCount(0);
  await page.getByLabel("Open navigation").click();
  await expect(page.getByRole("button", { name: "Show in navigation" })).toBeInViewport();
});
test("Code a held-out trace, keep keyboard focus scoped and export its benchmark", async ({ page }) => {
  await page.goto("/signals?mode=ai_traces&sampleMode=pass_pow_k_gap");
  const sample = page.getByRole("button", { name: "Sample for review" });
  await expect(sample).toBeEnabled();
  await capture(page, "traces");
  await sample.click();
  const coding = page.getByRole("group", { name: "Code trace" });
  await expect(coding).toBeVisible();
  const current = await page.locator(".trace-review").getAttribute("data-trace-id");
  expect(current).toBeTruthy();
  const split = page.getByLabel("Benchmark split");
  if (await split.isEnabled()) await split.selectOption("test_held_out");
  await coding.press("f");
  if ((await coding.getByRole("button", { name: /1 · Grounding/ }).getAttribute("aria-pressed")) !== "true")
    await coding.press("1");
  await coding.press("n");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Evidence is missing from the answer.");
  await expect(coding.locator("textarea")).toHaveValue("Evidence is missing from the answer.");
  await expect(coding.getByRole("button", { name: /1 · Grounding/ })).toHaveAttribute("aria-pressed", "true");
  await capture(page, "review");
  const response = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().includes("/evals/annotations"),
  );
  await coding.getByRole("button", { name: /Save and advance/ }).click();
  const saved = await response;
  expect(saved.status(), await saved.text()).toBe(200);
  await expect(page.locator(".trace-review")).not.toHaveAttribute("data-trace-id", current!);
  await page.locator(".trace-review").getByRole("button", { name: "Calibrate judge" }).click();
  await expect(page.getByText(/Reviewer agreement/)).toBeVisible();
  await expect(page.getByText(/Real traces/)).toContainText("0%");
  const pending = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export CI benchmark JSONL" }).click();
  const file = await pending;
  expect(file.suggestedFilename()).toMatch(/held_out.jsonl$/);
  const text = await (await file.createReadStream()).toArray();
  expect(Buffer.concat(text).toString("utf8")).toContain(current);
});
test("Stopping a paused plan cancels it on the server", async ({ page }) => {
  await page.goto("/overview?copilot=open");
  const editor = page.getByLabel("Ask product expert");
  await editor.fill("Review checkout evidence.");
  await page.getByLabel("Review plan").check();
  await editor.press("Enter");
  await expect(page.getByRole("region", { name: "Analysis plan" })).toBeVisible();
  const result = page.waitForResponse((r) => r.url().endsWith("/cancel"));
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  expect((await (await result).json()).checkpoint_status).toBe("cancelled");
  await expect(editor).toBeEnabled();
});
test("Forecast 12 months of capacity and compare discovery assumptions", async ({ page }) => {
  await page.goto("/overview?copilot=open&lens=unit_economics_cfo");
  const editor = page.getByLabel("Ask product expert");
  await editor.fill("How sensitive is gross margin to retries?");
  await editor.press("Enter");
  await page.getByText("Compare annual plans", { exact: true }).click();
  await page.getByRole("button", { name: "Forecast 12 months" }).click();
  const table = page.getByRole("table", { name: "12 month capacity forecast" });
  await expect(table.locator("tbody tr")).toHaveCount(12);
  await expect(table.getByRole("columnheader", { name: "PTU cost" })).toBeVisible();
  const forecast = page.getByText("Annual PayGo", { exact: false });
  await forecast.evaluate((el) => el.scrollIntoView({ block: "start" }));
  await capture(page, "capacity");
  await page.getByText("Capacity", { exact: true }).click();
  await expect(table.getByRole("columnheader", { name: "TPM" })).toBeVisible();
  await expect(table.locator("tbody tr")).toHaveCount(12);
  await page.goto("/bets?betId=01950000-0000-7000-8000-000000000264");
  await page.getByText(/Value of a discovery test/).click();
  await page.getByRole("button", { name: "Compare", exact: true }).click();
  await page.getByLabel("Test spend ($)").fill("99999999");
  await expect(page.getByText(/Skip this test/)).toBeVisible();
  await expect(page.getByText(/By net value/)).toBeVisible();
});
test("Lineage, charter and narrow review are reachable on existing routes", async ({ page }) => {
  await page.goto("/overview");
  await page.getByRole("button", { name: "Enterprise SSO redirect loop on Checkout", exact: true }).click();
  await page.getByRole("button", { name: "Related work", exact: true }).click();
  await expect(page.getByText("What this issue influenced")).toBeVisible();
  await expect(page.locator(".evidence-body summary").first()).toBeVisible();
  await page.goto("/settings/ai?tab=charter");
  await expect(page.getByText("Workspace charter", { exact: true })).toBeVisible();
  await capture(page, "charter");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/signals?mode=ai_traces");
  await page.getByRole("button", { name: "Sample for review" }).click();
  await expect(page.getByRole("group", { name: "Code trace" })).toBeVisible();
  await capture(page, "mobile");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
