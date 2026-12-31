import { expect, test } from "@playwright/test";

test.describe("Decision views", () => {
  test.skip(process.env.PRODSPAN_ACCOUNT_TEST === "isolated", "Uses the demo workspace");

  test("Changing the source updates the guide and clears credentials without losing the name", async ({
    page,
  }) => {
    await page.goto("/sources?setup=connector&provider=github");
    const form = page.getByRole("dialog", { name: "Add connector" });
    const source = form.getByRole("combobox", { name: "Provider", exact: true });
    await form.locator("[name=name]").fill("Production");
    await form.locator("[name=credentials]").fill("example-only");
    await form.locator("[name=secret]").fill("example-only-signature");
    await expect(form.getByText("Import schedule", { exact: false }).first()).toBeVisible();
    await source.selectOption("slack");
    await expect(form.getByRole("heading", { name: /Messages from people/ })).toBeVisible();
    await expect(form.locator("[name=channels]")).toBeVisible();
    await expect(form.locator("[name=repos]")).toHaveCount(0);
    await expect(form.locator("[name=credentials]")).toHaveValue("");
    await expect(form.locator("[name=secret]")).toHaveValue("");
    await expect(form.locator("[name=name]")).toHaveValue("Production");
    await source.selectOption("custom_webhook");
    await expect(form.locator("[name=credentials]")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(form).toHaveCount(0);
  });

  test("Stage selection, detailed campaign figures and ranking use the same campaign", async ({ page }) => {
    await page.goto("/launch?blueprintId=01950000-0000-7000-8000-000000004300");
    const funnel = page.getByRole("region", { name: /Campaign funnel/ });
    const paid = funnel.getByRole("button", { name: /^Paid/ });
    await paid.press("Enter");
    await expect(paid).toHaveAttribute("aria-pressed", "true");
    await expect(funnel.locator(".stream-reading")).toContainText("Paid");
    await page.getByLabel("Sort campaigns by").selectOption("spend");
    await page.getByRole("searchbox", { name: "Find a campaign" }).fill("walkthrough");
    const campaigns = page.getByRole("table", { name: "Campaign performance" });
    await expect(campaigns.locator("tbody tr")).toHaveCount(1);
    await expect(campaigns.locator(".campaign-scale")).toContainText("Spend");
    await page.getByRole("button", { name: "Show all metrics" }).click();
    await expect(campaigns.getByRole("columnheader", { name: "Assets" })).toBeVisible();
    await page.getByRole("button", { name: "Show comparisons" }).click();
    await expect(campaigns.locator("tbody tr")).toHaveCount(1);
    await expect(campaigns).toContainText("Setup walkthroughs");
    await page.getByRole("button", { name: "Clip studio" }).click();
    await expect(funnel).toHaveCount(0);
    await page.getByLabel("Rank hooks by").selectOption("cpi");
    const hook = page.getByRole("table", { name: "Hook performance" }).getByRole("button").first();
    await hook.click();
    await expect(page.getByRole("dialog").getByText("Cost per install", { exact: true })).toBeVisible();
  });

  test("Keyboard and touch previews keep the selected opportunity and its supporting evidence together", async ({
    page,
  }) => {
    test.skip(process.env.PRODSPAN_CUTROOM_TEST !== "1", "Requires the Cutroom sample");
    await page.goto("/radar?sample=cutroom");
    const panel = page.getByRole("region", { name: "Idea preview" });
    const ideas = page.getByRole("table", { name: "Market opportunities" }).getByRole("button");
    await ideas.nth(1).focus();
    await expect(panel.getByRole("heading")).toHaveText("Approve a cut at an exact frame");
    await panel.getByRole("button", { name: /Reach/ }).press("Enter");
    await expect(panel.locator(".idea-dial b")).toHaveText("67");
    await page.setViewportSize({ width: 390, height: 800 });
    await panel.getByRole("button", { name: "Preview previous idea" }).click();
    await expect(panel.locator(".idea-dial b")).toHaveText("100");
    await panel.getByRole("button", { name: "View recommendation" }).click();
    await expect(page.getByRole("dialog")).toContainText("Follow the speaker in vertical clips");
  });

  test("The selected forecast survives an axis change and opens the matching bet", async ({ page }) => {
    test.skip(process.env.PRODSPAN_CUTROOM_TEST !== "1", "Requires the Cutroom sample");
    await page.goto("/bets?sample=cutroom");
    const plot = page.getByRole("region", { name: "Compare expected returns" });
    const points = plot.getByRole("group", { name: "Bet estimates" }).getByRole("button");
    await points.first().press("ArrowRight");
    await expect(points.nth(1)).toBeFocused();
    await expect(points.nth(1)).toHaveAttribute("aria-pressed", "true");
    const title = plot.getByRole("heading", { level: 3 });
    const bet = await title.innerText();
    await plot.getByLabel("Compare returns by").selectOption("confidence");
    await expect(title).toHaveText(bet);
    await expect(points.nth(1)).toHaveAccessibleName(/%.*expected ARR/);
    await plot.getByRole("button", { name: "Review bet" }).click();
    await expect(page.getByRole("dialog")).toContainText(bet);
  });

  test("A metric, a customer quote and a manual measurement can be explored without saving", async ({
    page,
  }) => {
    test.skip(process.env.PRODSPAN_CUTROOM_TEST !== "1", "Requires the Cutroom sample");
    await page.goto("/pivot?sample=cutroom");
    await page.getByRole("button", { name: /Setup drop-off/ }).click();
    await expect(page.locator(".pv-meter")).toContainText("87.5%");
    const quote = page.locator(".pv-reader blockquote");
    const first = await quote.innerText();
    await page.getByRole("button", { name: "Next workaround" }).click();
    await expect(quote).not.toHaveText(first);
    await page.getByRole("button", { name: "New analysis" }).click();
    const panel = page.getByRole("dialog", { name: "New traction analysis" });
    const margin = panel.getByRole("spinbutton", { name: "AI gross margin (%)" });
    await margin.fill("0");
    await expect(panel.getByRole("status")).toContainText("1 manual");
    await margin.clear();
    await expect(panel.getByRole("status")).toContainText("0 manual");
    await panel.getByText(/Measured by ProdSpan/).click();
    await expect(panel.locator(".pv-breakdown")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(panel).toHaveCount(0);
  });
});
