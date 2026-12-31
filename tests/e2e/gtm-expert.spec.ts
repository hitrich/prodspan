import { expect, test } from "@playwright/test";

const blueprint = "01950000-0000-7000-8000-000000004300";
const url = "/launch?blueprintId=" + blueprint + "&copilot=open";
test.describe("Growth director with the Acme workspace", () => {
  test.skip(process.env.PRODSPAN_ACCOUNT_TEST === "isolated", "Uses the seeded launch and briefing");
  test("Launch inherits the selected blueprint and changing director commands keeps a draft", async ({
    page,
  }) => {
    await page.goto(url);
    const lens = page.getByRole("combobox", { name: "Expert lens" });
    await expect(lens).toContainText("Auto");
    const context = page.getByRole("button", { name: /Inspect expert context/ });
    await expect(context).toContainText("Launch");
    await context.click();
    const details = page.getByRole("dialog", { name: "Expert context" });
    await expect(details.getByText("Current selection").first()).toBeVisible();
    await details.locator("summary").filter({ hasText: "View details" }).click();
    await expect(details).toContainText(blueprint);
    await page.keyboard.press("Escape");
    await expect(context).toBeFocused();
    const editor = page.getByLabel("Ask product expert");
    await page.getByRole("button", { name: /Draft question/ }).click();
    await expect(editor).toHaveValue(/^Where is this launch losing customers/);
    for (const [command, prompt] of [
      ["/radar", /^Which idea/],
      ["/pivot", /^Should we pivot/],
      ["/launch", /^Where is this launch/],
    ] as const) {
      await editor.fill(command);
      await expect(page.getByRole("listbox", { name: "Commands" }).getByRole("option")).toHaveCount(1);
      await editor.press("Enter");
      await expect(editor).toHaveValue(prompt);
      await expect(lens).toContainText("Launch strategy");
    }
    await expect(page).not.toHaveURL(/threadId=/);
  });
  test("Weekly report shows acquisition evidence and carries its question into the director", async ({
    page,
  }) => {
    await page.goto("/briefing?cadence=weekly");
    const section = page
      .locator(".ps-brief-section")
      .filter({ has: page.getByRole("heading", { name: "Launch & distribution" }) });
    const launch = section.locator(".ps-brief-launch").filter({ hasText: "Setup walkthroughs" });
    await expect(launch).toContainText("Cost per paid customer");
    await expect(launch).toContainText("Self-reported discovery");
    await expect(launch).toContainText("New users per user");
    await section.getByRole("button", { name: "Ask expert" }).click({ modifiers: ["Shift"] });
    await expect(page.getByRole("combobox", { name: "Expert lens" })).toContainText("Launch strategy");
    await expect(page.getByLabel("Ask product expert")).toHaveValue(/Launch & distribution.*weekly briefing/);
    await page.keyboard.press("Escape");
    await launch.getByRole("button", { name: "Open launch" }).click();
    await expect(page).toHaveURL(new RegExp("blueprintId=" + blueprint));
  });
  test("A streamed launch card opens a grounded review without dispatching to an agent", async ({
    page,
    request,
  }) => {
    test.skip(
      process.env.PRODSPAN_E2E_WRITES !== "acme-only",
      "Creates an Expert thread and a reviewable plan in the disposable workspace",
    );
    expect(await (await request.get("/v1/auth/me")).json()).toMatchObject({
      demo: true,
      role: "owner",
      workspace_id: "01950000-0000-7000-8000-000000000001",
    });
    const dispatch: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith("/v1/ai/handoff")) dispatch.push(r.url());
    });
    await page.goto(url + "&lens=gtm");
    await page.getByRole("button", { name: /Draft question/ }).click();
    await page.getByLabel("Ask product expert").press("Enter");
    const card = page.locator(".ps-card[data-kind='gtm_launch_blueprint_card']");
    await expect(card).toContainText("Fix onboarding before increasing spend", { timeout: 20000 });
    await expect(card).toContainText(/signups/);
    await expect(card.getByRole("button", { name: "Open launch" })).toBeVisible();
    expect(await card.evaluate((c) => c.scrollHeight <= c.clientHeight + 1)).toBeTruthy();
    await card.getByRole("button", { name: "Review agent plan" }).click();
    const dialog = page.getByRole("dialog", { name: "Send plan to a connected agent" });
    await expect(dialog).toContainText("Repair activation");
    await expect(dialog).toContainText("Wait for human approval");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    expect(dispatch).toEqual([]);
  });
});
