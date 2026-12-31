import { expect, test } from "@playwright/test";

// These expectations describe a newly seeded example at the end of its
// first launch week. The live funnel is a rolling seven-day window.
test.describe("Cutroom AI launch example", () => {
  test.skip(process.env.PRODSPAN_CUTROOM_TEST !== "1", "Requires a fresh Cutroom sample");
  test("The sample opens from a direct link and is isolated from Acme", async ({ page, request }) => {
    const unknown = await request.get("/v1/auth/me", {
      headers: { "X-ProdSpan-Workspace-Id": "01951111-0000-7000-8000-000000000001" },
    });
    expect(unknown.status()).toBe(403);
    await page.goto("/overview?sample=cutroom");
    await expect(page.locator("main")).toContainText("First vertical export stalls at 92%");
    await page.getByTitle("Select workspace").click();
    await page
      .locator("#workspace-list")
      .getByRole("button", { name: /Acme AI SaaS/ })
      .click();
    await expect(page.locator("main")).toContainText("Enterprise SSO");
    await expect(page.locator("main")).not.toContainText("First vertical export");
    await page.getByTitle("Select workspace").click();
    await page
      .locator("#workspace-list")
      .getByRole("button", { name: /Cutroom AI/ })
      .click();
    await expect(page.locator("main")).toContainText("First vertical export stalls at 92%");
    await page.reload();
    await expect(page.locator("main")).toContainText("AI clip finder");
  });

  test("Surface metrics open the relevant signals or issue ranking", async ({ page }) => {
    for (const [label, mode, sort] of [
      ["Open issues", "clustered_issues", "last_seen_at:desc"],
      ["Friction", "raw_signals", null],
      ["At risk", "clustered_issues", "arr_at_risk_usd:desc"],
    ] as const) {
      await page.goto("/overview?sample=cutroom");
      const stats = page.getByRole("group", { name: "First export", exact: true });
      await stats.getByRole("button", { name: new RegExp("^" + label) }).click();
      await expect(page).toHaveURL(/\/signals\?/);
      const params = new URL(page.url()).searchParams;
      expect(params.get("mode")).toBe(mode);
      expect(params.get("sort")).toBe(sort);
      expect(params.get("q")).toBe("surface:first-export" + (label === "Friction" ? " type:friction" : ""));
      await expect(page.locator("main")).not.toContainText("Invalid query");
    }
  });

  const technical =
    /\bev_[\w-]+|verified[_ ]pass|independent review|tool calls|field changes|JSON patch|audit log|evidence \d+/i;

  test("Expert shows the export problem, next step and sources on request, including after reload", async ({
    page,
  }) => {
    await page.goto("/overview?sample=cutroom&copilot=open");
    const input = page.getByLabel("Ask product expert");
    await input.fill("Why are our exports getting stuck at 92% and what should we do?");
    await input.press("Enter");
    const answer = page.getByRole("region", { name: "Completed analysis" });
    const issue = answer.getByRole("article", { name: "Issue recommendation" });
    for (const replay of [false, true]) {
      if (replay) await page.reload();
      await expect(issue.getByRole("heading")).toContainText("First vertical export stalls at 92%", {
        timeout: 20000,
      });
      await expect(issue).toContainText("waits for the preview to finish twice");
      await expect(issue.locator('[data-openui="answer"]')).toHaveCount(1);
      await expect(issue).toContainText("Ask the four studios which deadlines");
      const report = issue.getByRole("button", { name: "Customer report" });
      await report.click();
      await expect(issue.locator("blockquote")).not.toBeEmpty();
      await report.press("ArrowLeft");
      await expect(issue.locator("blockquote")).toHaveCount(0);
      await expect(issue).toContainText("Accounts affected");
      await issue.getByRole("button", { name: "Next playbook step" }).click();
      await expect(issue).toContainText("Preview · Step 2 of 4");
      await issue.getByRole("button", { name: "Previous playbook step" }).click();
      await expect(issue).toContainText("Ask the four studios which deadlines");
      await expect(issue.getByRole("button", { name: "Open issue" })).toBeInViewport();
      const bounds = await issue.evaluate((node) => ({
        width: node.getBoundingClientRect().width,
        header: node.querySelector("h3")!.getBoundingClientRect().width,
        overflow: node.scrollWidth - node.clientWidth,
      }));
      expect(bounds.header).toBeGreaterThan(bounds.width * 0.75);
      expect(bounds.overflow).toBeLessThanOrEqual(1);
      expect(await answer.innerText()).not.toMatch(technical);
      await expect(answer.locator(".plan-sources")).toBeHidden();
    }
    await answer.locator("summary").filter({ hasText: "View sources" }).click();
    await expect(answer.locator(".plan-sources li").first()).toBeVisible();
    expect(await answer.innerText()).not.toMatch(technical);
    await issue.getByRole("button", { name: "View playbook" }).click();
    await expect(page).toHaveURL(/issues\/.*tab=playbook/);
    await expect(page.locator(".playbook-focus")).toContainText("Review the affected shows");
  });

  test("A delivery simulation follows the first visible bet and keeps the saved plan separate", async ({
    page,
  }) => {
    const card = page.getByRole("article", { name: "Delivery estimate" });
    const titles = new Set<string>();
    for (const sort of ["confidence:desc", "title:asc"]) {
      await page.goto("/bets?sample=cutroom&copilot=open&sort=" + sort);
      const title = await page.locator(".impact-detail h3").innerText();
      titles.add(title);
      const input = page.getByLabel("Ask product expert");
      await input.fill("How long will the first bet take? Show the duration forecast.");
      await input.press("Enter");
      await expect(card).toContainText(title, { timeout: 20000 });
      await expect(card).toContainText("Your saved plan is unchanged");
      const typical = card.getByRole("button", { name: /Typical/ });
      await typical.click();
      await expect(card.getByRole("heading")).toContainText("Plan around");
      await typical.press("ArrowRight");
      await expect(card.getByRole("heading")).toContainText("safer commitment");
      await page.reload();
      await expect(card).toContainText(title);
    }
    expect(titles.size).toBe(2);
  });

  test("Inbox explains the 92% category change and supports a plain-language edit without applying it", async ({
    page,
  }) => {
    const writes: string[] = [];
    page.on("request", (r) => {
      if (r.method() !== "GET" && r.url().includes("/mutations/")) writes.push(r.url());
    });
    await page.goto("/ai/inbox?sample=cutroom");
    const row = page.getByRole("row").filter({ hasText: "Group the 92% stalls under render timeouts" });
    await row.getByRole("button", { name: "Review", exact: true }).click();
    const review = page.getByRole("dialog", { name: "Review change" });
    await expect(review).toContainText("The problem still needs a fix");
    await expect(review).toContainText("Uncategorized");
    await expect(review).toContainText("Render timeout");
    await expect(review).toContainText("I clicked Export four times");
    expect(await review.innerText()).not.toMatch(technical);
    await review.getByRole("button", { name: "Edit suggestion" }).click();
    const category = review.getByRole("textbox", { name: /New issue category/i });
    await category.fill("Preview timeout");
    await expect(category).toHaveValue("Preview timeout");
    await review.getByRole("button", { name: "Discard edits" }).click();
    await expect(review.getByText("Render timeout", { exact: true })).toBeVisible();
    expect(writes).toEqual([]);
  });

  test("Launch answers let a product lead explore a different activation target on a phone", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/launch?sample=cutroom&copilot=open");
    const input = page.getByLabel("Ask product expert");
    await input.fill("Where are people dropping off?");
    await input.press("Enter");
    const answer = page.getByRole("region", { name: "Completed analysis" });
    await expect(answer).toContainText("72 of 576 signups", { timeout: 20000 });
    await expect(answer).toContainText("44 more");
    await expect(answer.locator('[data-openui="answer"]')).toHaveCount(1);
    await answer.getByRole("button", { name: "Increase activation goal" }).click();
    await expect(answer).toContainText("49 more");
    await answer.getByRole("button", { name: "Decrease activation goal" }).click();
    await expect(answer).toContainText("44 more");
    const slider = answer.getByRole("slider", { name: "Activation goal" });
    await slider.press("ArrowRight");
    await expect(slider).toHaveAttribute("aria-valuetext", "21%");
    await expect(answer).toContainText("49 more");
    expect(await answer.innerText()).not.toMatch(technical);
    expect(await answer.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await page.reload();
    await expect(answer).toContainText("44 more");
  });

  test("Expert recommends one idea and lets me test it with a buyer without starting a launch", async ({
    page,
  }) => {
    await page.goto("/radar?sample=cutroom&copilot=open");
    const input = page.getByLabel("Ask product expert");
    await input.fill("Which idea is worth pursuing and why?");
    await input.press("Enter");
    const answer = page.getByRole("region", { name: "Completed analysis" });
    await expect(answer.getByRole("heading")).toHaveText("Follow the speaker in vertical clips", {
      timeout: 20000,
    });
    await expect(answer).toContainText("54 crop points");
    await expect(answer).toContainText("$900 a month");
    expect(await answer.innerText()).not.toMatch(technical);
    await answer.getByRole("button", { name: "Test with a buyer" }).click();
    await expect(answer.getByRole("listitem")).toHaveCount(3);
    await answer.getByRole("button", { name: "Manual fix" }).click();
    await expect(answer).toContainText("the last time you did this by hand");
    await answer.getByRole("button", { name: "No fix", exact: true }).click();
    await expect(answer).toContainText("What happened when you left it unresolved?");
    await expect(answer.getByRole("listitem")).toHaveCount(3);
    await expect(answer.getByRole("button", { name: "Copy interview questions" })).toBeVisible();
    await answer.getByRole("button", { name: "Close interview guide" }).click();
    await answer.locator("summary").filter({ hasText: "View sources" }).click();
    await expect(answer.locator(".plan-sources li")).toHaveCount(1);
    expect(await answer.innerText()).not.toMatch(/\b(?:ventur\w+_scale|shortlisted|[a-z]+_[a-z]+)\b/i);
    await answer.getByRole("button", { name: "Open idea" }).click();
    await expect(page.getByRole("dialog", { name: "Idea review" })).toContainText(
      "Follow the speaker in vertical clips",
    );
  });

  test("The idea dossier, rejection log and promoted bet agree", async ({ page }) => {
    await page.goto("/radar?sample=cutroom");
    const table = page.getByRole("table", { name: "Market opportunities" });
    await expect(table.locator("tbody tr")).toHaveCount(4);
    await table.getByRole("button", { name: /Inspect Follow the speaker/ }).click();
    await expect(page.locator(".radar-citations figure")).toHaveCount(7);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Needs revision" }).click();
    const rejected = page.getByRole("table", { name: "Rejected ideas" });
    await expect(rejected.locator("tbody tr")).toHaveCount(2);
    await expect(rejected).toContainText("One-click viral video generator");
    await page.getByRole("button", { name: "Promoted", exact: true }).click();
    await table.getByRole("button", { name: /Inspect Turn an interview/ }).click();
    await page.getByRole("button", { name: "Open bet" }).click();
    await expect(page).toHaveURL(/bets\?.*betId=01950001/);
    await expect(page.getByRole("dialog")).toContainText("Turn an interview into three shorts");
  });

  test("The pivot, launch, creator outcomes and briefing reconcile", async ({ page }) => {
    await page.goto("/pivot?sample=cutroom");
    const main = page.locator("main");
    await expect(main).toContainText("Weekly podcasts");
    await expect(main).toContainText("21 / 30");
    await expect(main).toContainText("12.5%");
    await expect(main).toContainText("53.3%");
    await page.getByRole("button", { name: "Open launch plan" }).click();
    await expect(page).toHaveURL(/launch\?.*blueprintId=01950001/);
    const funnel = page.locator(".launch-funnel");
    for (const reading of ["260,000", "3,840", "576", "72", "12.5%", "36", "18"])
      await expect(funnel).toContainText(reading);
    await expect(main).toContainText("53.3%");
    await expect(main).toContainText("44.2%");
    const rows = page.getByRole("table", { name: "Campaign performance" }).locator("tbody tr");
    await expect(rows).toHaveCount(4);
    await expect(rows.filter({ hasText: "One interview, three shorts" })).toContainText("$15.00 CAC");
    await expect(rows.filter({ hasText: "Podcast editor search ads" })).toContainText("$444.00 CAC");
    await page.getByRole("button", { name: "Clip studio" }).click();
    await expect(page.locator(".launch-hooks tbody tr")).toHaveCount(6);
    await page.goto("/briefing?sample=cutroom");
    await expect(page.locator(".ps-brief-launch")).toContainText("Cutroom AI");
    await expect(page.locator(".ps-brief-launch")).toContainText("$50.00");
    await page.getByRole("button", { name: "Open launch" }).click();
    await expect(funnel).toContainText("576");
  });
});
