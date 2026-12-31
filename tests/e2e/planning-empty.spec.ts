import { randomUUID } from "node:crypto";
import { expectSignedOut } from "./isolated-account";
import { expect, test } from "@playwright/test";

const isolated = process.env.PRODSPAN_ACCOUNT_TEST === "isolated";

test.describe("Planning filters with the seeded workspace", () => {
  test.skip(isolated, "These checks use the populated Acme workspace");

  test("Recover a tree and portfolio without losing mode, grouping or unrelated pins", async ({ page }) => {
    const id = randomUUID();
    await page.goto("/strategy?canvasMode=outline&outcomeId=" + id);
    await page.getByRole("button", { name: "Show all opportunities" }).click();
    await expect(page.getByRole("treegrid", { name: "Opportunity tree" })).toBeVisible();
    await expect(page).not.toHaveURL(/outcomeId=/);
    await page.goto(
      "/bets?groupBy=surface&sort=title:asc&pin=" + encodeURIComponent("status:missing;type:friction"),
    );
    await page.getByRole("button", { name: "Show all bets", exact: true }).click();
    await expect(page.getByRole("table", { name: "Strategic bets" })).toBeVisible();
    await expect(page.getByLabel("Group bets by")).toHaveValue("surface");
    await expect(page.getByLabel("Sort bets")).toHaveValue("title");
    expect(new URL(page.url()).searchParams.get("pin")).toBe("type:friction");
  });

  test("Clear unavailable comparison, check and briefing scopes on a narrow display", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const scope = randomUUID();
    await page.goto("/competitors?theme=light&surfaceId=" + scope);
    await page.getByRole("button", { name: "Clear matrix filters" }).click();
    await expect(page.getByRole("grid", { name: "Capability matrix" })).toBeVisible();
    await page.goto("/rules?surfaceId=" + scope);
    await page.getByRole("button", { name: "Show all checks" }).click();
    await expect(page.locator(".ps-checks tbody tr").first()).toBeVisible();
    const datedLog = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.pathname === "/v1/alerts" && url.searchParams.get("from") === "2000-01-01T00:00:00Z";
    });
    await page.goto("/rules?tab=alerts&alertDate=2000-01-01");
    const response = await datedLog;
    expect(response.ok()).toBeTruthy();
    expect(new URL(response.url()).searchParams.get("to")).toBe("2000-01-02T00:00:00.000Z");
    await page.getByRole("button", { name: "Show all dates", exact: true }).click();
    await expect(page).not.toHaveURL(/alertDate=/);
    await page.goto("/briefing?surface=" + scope);
    await expect(page.getByText("This surface is unavailable", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Show latest briefing" }).click();
    await expect(page.locator("article.ps-brief")).toBeVisible();
    await expect(page.getByLabel("Briefing scope")).toHaveValue("");
  });
});

test("First planning session connects real setup, creation and review screens", async ({
  page,
  request,
  baseURL,
}) => {
  test.skip(
    !isolated || !["127.0.0.1", "localhost"].includes(new URL(baseURL!).hostname),
    "Only create accounts on an isolated local instance",
  );
  test.setTimeout(90_000);
  await expectSignedOut(request);
  await page.goto("/overview");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await page.locator("[name=name]").fill("QA Owner");
  await page.locator("[name=workspace_name]").fill("Planning verification");
  await page.locator("[name=email]").fill("planning-" + randomUUID() + "@example.org");
  await page.locator("[name=password]").fill(randomUUID());
  await page.locator("form button[type=submit]").click();
  await page.getByRole("button", { name: "Skip guide" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();

  await page.goto("/briefing");
  await expect(page.getByText("No activity for this briefing yet")).toBeVisible();
  await expect(page.locator("article.ps-brief")).toHaveCount(0);
  await page.getByRole("button", { name: "Import signals", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Data sources" })).toBeVisible();

  await page.goto("/competitors");
  await expect(page.locator(".ps-readings")).toHaveCount(0);
  await page.getByRole("button", { name: "Add the first competitor" }).click();
  const company = page.getByRole("dialog", { name: "Track a competitor" });
  await company.getByLabel("Company name").fill("Example");
  await company.getByLabel("Website").fill("https://example.org");
  await company.getByRole("button", { name: "Add competitor" }).click();
  await page.getByRole("button", { name: "Monitor a URL" }).click();
  await page
    .getByRole("dialog", { name: /Monitor a URL/ })
    .getByRole("button", { name: "Cancel" })
    .click();
  await page.getByRole("button", { name: "Capability matrix" }).click();
  await expect(page.getByText("Choose a surface to compare")).toBeVisible();
  await page.getByRole("button", { name: "View changes" }).click();
  await page.getByRole("button", { name: "Review sources" }).click();
  await expect(page.getByText("No monitored URLs")).toBeVisible();

  await page.goto("/rules");
  await expect(page.getByText("Set up your first check")).toBeVisible();
  await page.getByRole("button", { name: "View channels" }).click();
  await page.getByRole("button", { name: "Add channel" }).click();
  await expect(page.getByRole("dialog", { name: "New notification channel" })).toBeVisible();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "View firing log" }).click();
  await page.getByRole("button", { name: "Review checks" }).click();
  await page.getByRole("button", { name: "Create a rule" }).click();
  await expect(page.getByLabel("Rule name")).toHaveValue("Friction spike");

  await page.goto("/strategy?canvasMode=outline");
  await page.getByRole("button", { name: "Add a desired outcome" }).click();
  const tree = page.getByRole("dialog", { name: "Add to opportunity tree" });
  await expect(tree.getByLabel("Node type")).toHaveValue("desired_outcome");
  await tree.locator("input[name=title]").fill("More teams complete setup");
  await tree.getByRole("button", { name: "Add node" }).click();
  await expect(
    page.getByRole("dialog").getByRole("heading", { name: "More teams complete setup" }),
  ).toBeVisible();

  await page.goto("/bets?create=1");
  const firstBet = page.getByRole("dialog", { name: "New strategic bet" });
  await firstBet.getByRole("button", { name: "Add a surface" }).click();
  const surface = page.getByRole("dialog", { name: "Add product surface" });
  await surface.locator("input[name=name]").fill("Installation");
  await surface.locator("input[name=slug]").fill("installation");
  await surface.getByRole("button", { name: "Create surface" }).click();
  await expect(surface).toHaveCount(0);
  await page.getByRole("button", { name: "Continue to bets" }).click();
  await expect(firstBet.locator("select[name=surface] option:checked")).toHaveText("Installation");
  await firstBet.locator("input[name=title]").fill("Simplify setup");
  await firstBet.locator("textarea[name=hypothesis]").fill("Clearer help will reduce failed installations.");
  await firstBet.getByRole("button", { name: "Create draft" }).click();
  await expect(page.getByRole("dialog").getByRole("heading", { name: "Simplify setup" })).toBeVisible();
  await page.goto("/bets?sub=ledger");
  await page.getByRole("button", { name: "Review planned bets" }).click();
  await expect(page.getByRole("table", { name: "Strategic bets" })).toContainText("Simplify setup");
});
