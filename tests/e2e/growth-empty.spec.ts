import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";
import { expectSignedOut } from "./isolated-account";

test("A new team can start in Launch, collect five reports and create a plan on a phone", async ({
  page,
  request,
  baseURL,
}) => {
  test.skip(
    process.env.PRODSPAN_ACCOUNT_TEST !== "isolated" ||
      !["127.0.0.1", "localhost"].includes(new URL(baseURL!).hostname),
    "Requires the isolated test instance",
  );
  test.setTimeout(90000);
  await expectSignedOut(request);
  await page.setViewportSize({ width: 390, height: 758 });
  await page.goto("/overview");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await page.locator("[name=name]").fill("Research owner");
  await page.locator("[name=workspace_name]").fill("First launch");
  await page.locator("[name=email]").fill("growth-" + randomUUID() + "@example.org");
  await page.locator("[name=password]").fill(randomUUID());
  await page.locator("form button[type=submit]").click();
  await page.getByRole("button", { name: "Skip guide" }).click();
  await page.goto("/launch");
  await page.getByRole("button", { name: "Create launch plan" }).click();
  await page.getByRole("button", { name: "Explore ideas" }).click();
  await page.getByRole("button", { name: "Review your first idea" }).click();
  const editor = page.getByRole("dialog", { name: "Review idea" });
  await editor.getByLabel("Idea name").fill("Preview directory changes");
  await editor.getByLabel("Category").fill("Developer tools");
  await editor
    .locator("textarea[name=whyNowCatalyst]")
    .fill("The new directory API allows validation before cutover.");
  await editor.locator("input[name=catalystDate]").fill(new Date().toISOString().slice(0, 10));
  const next = editor.getByRole("button", { name: "Continue", exact: true });
  await next.click();
  await editor.getByLabel("Report source").selectOption("file");
  await editor.locator("input[type=file]").setInputFiles({
    name: "reports.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      [
        "sourceUrl,text",
        ...Array.from(
          { length: 5 },
          (_, i) =>
            "https://" +
            (i ? "ops" : "sales") +
            ".example/check/" +
            i +
            ",We have to reconcile directory permissions by hand in office " +
            i +
            ".",
        ),
      ].join("\n"),
    ),
  });
  const hits = editor.getByRole("region", { name: "Eligible reports" });
  await expect(hits.getByRole("button")).toHaveCount(5);
  for (let i = 0; i < 5; i++) await hits.getByRole("button", { name: "Add", exact: true }).first().click();
  await expect(hits.getByRole("button", { name: "Added" })).toHaveCount(5);
  await next.click();
  await editor.getByLabel("Competitive advantage").selectOption("switching_costs");
  await editor.getByLabel("Barrier to entry").selectOption("demand_side_captivity");
  await editor
    .locator("textarea[name=asymmetricWedge]")
    .fill("Compare proposed changes with the last working permission model.");
  await editor.locator("input[name=buyerBudgetLine]").fill("Quarterly compliance audit labor");
  for (const [key, value] of Object.entries({
    estimatedAcvUsd: 7200,
    addressableAccountsCount: 35000,
    grossMarginEstimatePct: 80,
    estimatedCacPaybackMonths: 8,
  })) {
    await editor.locator("input[name=" + key + "]").fill(String(value));
  }
  await editor.getByRole("button", { name: "Save review" }).click();
  const evidence = page.getByRole("dialog", { name: "Idea review" });
  await expect(evidence.locator(".radar-citations figure")).toHaveCount(5);
  await evidence.getByRole("button", { name: "Promote to bet" }).click();
  await page.getByRole("button", { name: "Create bet and plan" }).click();
  await expect(page).toHaveURL(/\/launch\?.*blueprintId=/);
  await page.reload();
  await expect(page.getByRole("button", { name: "New campaign", exact: true }).first()).toBeVisible();
  await expect(page.getByText("Setup walkthroughs")).toHaveCount(0);
  expect(await page.locator("main").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  // A returning user should land on the same plan even if they started in Launch.
  const blueprint = new URL(page.url()).searchParams.get("blueprintId");
  expect(blueprint).toBeTruthy();
  await page.goto("/get-started?journey=idea");
  const checklist = page.locator(".product-setup");
  await expect(checklist).toContainText("3 of 3 complete");
  await expect(checklist).toContainText("Preview directory changes");
  await checklist.getByRole("button", { name: /Review your launch/ }).click();
  await checklist.getByRole("button", { name: "View launch", exact: true }).click();
  await expect.poll(() => new URL(page.url()).searchParams.get("blueprintId")).toBe(blueprint);
  await page.getByRole("button", { name: "Continue setup", exact: true }).click();
  await checklist.getByRole("button", { name: "Open Idea Radar" }).click();
  await expect(page.getByRole("dialog", { name: "Idea review" })).toContainText("Preview directory changes");
  await expect(page.getByRole("button", { name: "Continue setup" })).toHaveCount(0);
});
