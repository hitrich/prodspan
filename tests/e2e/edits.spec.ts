import { expect, test, type Page } from "@playwright/test";

test.describe("Writable synthetic tenant", () => {
  test.skip(process.env.PRODSPAN_E2E_WRITES !== "acme-only", "Opt in only on the disposable Acme stack");
  test.beforeEach(async ({ request }) => {
    const profile = await request.get("/v1/auth/me");
    expect(await profile.json()).toMatchObject({
      demo: true,
      role: "owner",
      workspace_id: "01950000-0000-7000-8000-000000000001",
    });
  });
  async function action(page: Page, path: RegExp, button: string) {
    const receipt = page.waitForResponse(
      (r) => r.request().method() === "POST" && path.test(new URL(r.url()).pathname),
      { timeout: 12000 },
    );
    await page.getByRole("button", { name: button, exact: true }).click();
    const reply = await receipt;
    expect(reply.ok(), reply.status() + " " + reply.url()).toBeTruthy();
    return reply.json();
  }
  test("A helper sends the edited question once and reopens its saved conversation", async ({
    page,
    request,
  }) => {
    const connections = await request.get("/v1/ai/connections");
    expect(connections.ok()).toBe(true);
    expect(
      (await connections.json()).filter((item: { status: string }) => item.status === "connected"),
    ).toEqual([]);
    const sends: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith("/messages")) sends.push(r.url());
    });
    await page.goto("/overview");
    await page.getByRole("button", { name: "AI helpers", exact: true }).click();
    await page.getByRole("radio", { name: /^Pico/ }).click();
    const initial = await page.locator(".helper-details p").innerText();
    await page.getByRole("button", { name: "Draft question" }).click();
    const editor = page.getByLabel("Ask product expert");
    await expect(editor).toHaveValue(initial);
    const edited = initial + " Include a breakdown of token usage.";
    await editor.fill(edited);
    expect(sends).toEqual([]);
    await page.getByRole("button", { name: "Send", exact: true }).click();
    await expect(page).toHaveURL(/threadId=/);
    await expect(page.locator(".ps-turn .ps-card").first()).toBeVisible({ timeout: 20000 });
    await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
    const threadId = new URL(page.url()).searchParams.get("threadId");
    const saved = await (await request.get("/v1/expert/threads/" + threadId)).json();
    expect(saved.lens).toBe("unit_economics_cfo");
    expect(saved.messages.map((m: { role: string }) => m.role)).toEqual(["user", "assistant"]);
    await page.reload();
    await expect(page.locator(".ps-question").first()).toHaveText(edited);
    await expect(page.locator(".ps-turn .ps-card").first()).toBeVisible();
    expect(sends).toHaveLength(1);
  });
  test("Review the proposed duration and restore it from the inbox", async ({ page }) => {
    await page.goto("/ai/inbox?status=all");
    const row = page
      .locator(".ps-inbox-table tbody tr")
      .filter({ hasText: /Conservative estimate/i })
      .first();
    await row.locator(".ps-description").click();
    const dialog = page.getByRole("dialog", { name: "Review change" });
    const approve = page.waitForResponse((r) => r.url().endsWith("/approve"));
    await dialog.getByRole("button", { name: "Approve", exact: true }).click();
    expect((await approve).ok()).toBeTruthy();
    const undo = page.waitForResponse((r) => r.url().endsWith("/rollback"));
    await dialog.getByRole("button", { name: "Undo", exact: true }).click();
    expect((await undo).ok()).toBeTruthy();
    await expect(page.getByText("Change rolled back", { exact: true })).toBeVisible();
  });
  test("Save a minimal draft and accept a product decision as owner", async ({ page }) => {
    await page.goto("/bets");
    await page.getByRole("button", { name: "New bet" }).click();
    const title = "Acme recovery drill " + Date.now();
    const editor = page.getByRole("dialog", { name: "New strategic bet" });
    await editor.locator("input[name=title]").fill(title);
    await editor.locator("select[name=surface]").selectOption({ label: "Enterprise SSO" });
    await editor
      .locator("textarea[name=hypothesis]")
      .fill("If we reuse the SSO session then fewer customers will see a second sign-in prompt.");
    const created = await action(page, /^\/v1\/bets$/, "Create draft");
    expect(created.status).toBe("draft");
    await page.getByText("Spec & decisions", { exact: true }).click();
    await page.getByRole("button", { name: "Log decision" }).click();
    await page
      .locator("textarea[name=context]")
      .fill("Four accounts report losing their session during checkout.");
    await page
      .locator("textarea[name=decision]")
      .fill("Test a single callback on the sample tenant before any rollout.");
    await page
      .locator("textarea[name=consequences]")
      .fill("Record the retry rate and revisit the guardrail in seven days.");
    await page.locator("input[name=accept]").check();
    const decision = await action(page, /^\/v1\/decisions$/, "Save document");
    expect(decision.status).toBe("accepted");
  });
  test("Queue a CSV and detect the same delivery twice", async ({ page }) => {
    await page.goto("/sources");
    const fixture = {
      name: "trial.csv",
      mimeType: "text/csv",
      buffer: Buffer.from(
        "title,body,surface_slug,account_id\nRecovery drill " +
          Date.now() +
          ",A second prompt appears after login,sso-enterprise,synthetic-acme\n",
      ),
    };
    for (const key of ["accepted", "deduplicated"]) {
      await page.locator("input[type=file]").setInputFiles(fixture);
      const receipt = await action(page, /^\/v1\/ingest\/import$/, "Import signals");
      expect(receipt[key]).toBe(1);
    }
  });
});
