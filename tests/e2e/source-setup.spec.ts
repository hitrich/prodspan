import { randomUUID } from "node:crypto";
import { expectSignedOut } from "./isolated-account";
import { expect, test } from "@playwright/test";

const isolated = process.env.PRODSPAN_ACCOUNT_TEST === "isolated";

test.describe("Source setup in Acme", () => {
  test.skip(isolated, "Requires the Acme workspace");

  test("A setup link opens the intended dialog once and keeps display preferences", async ({ page }) => {
    await page.goto("/sources?setup=surface&density=brief");
    const surface = page.getByRole("dialog", { name: "Add product surface" });
    await expect(surface).toBeVisible();
    await expect(page).not.toHaveURL(/setup=/);
    await expect(page).toHaveURL(/density=brief/);
    const name = surface.locator("[name=name]");
    const slug = surface.locator("[name=slug]");
    await name.fill("Billing & Plans");
    await expect(slug).toHaveValue("billing-plans");
    await slug.fill("invoices");
    await name.fill("Monthly invoices");
    await expect(slug).toHaveValue("invoices");
    await page.keyboard.press("Escape");
    await page.reload();
    await expect(page.getByRole("heading", { name: "Data sources", level: 1 })).toBeVisible();
    await expect(surface).toHaveCount(0);
    await page.goto("/sources?setup=connector");
    const connector = page.getByRole("dialog", { name: "Add connector" });
    await expect(connector.getByRole("combobox", { name: "Provider", exact: true })).toHaveValue("github");
    await expect(page).not.toHaveURL(/setup=/);
    await connector.locator("[name=name]").fill("Product releases");
    await connector.locator("[name=secret]").fill("test-only-signing-secret");
    await connector.locator("[name=repos]").fill("missing-owner");
    let sent = false;
    await page.route("**/v1/connectors", async (route) => {
      if (route.request().method() === "GET") return route.continue();
      sent = true;
      await route.abort();
    });
    await connector.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(connector.getByRole("alert")).toContainText("owner/repository");
    expect(sent).toBe(false);
  });

  test("Surface-specific import links focus the picker and keep the draft editable", async ({ page }) => {
    await page.goto("/sources?setup=import&surface=sso-enterprise");
    await expect(page.locator('input[type="file"]')).toBeFocused();
    await expect(page).not.toHaveURL(/setup=|surface=/);
    const picker = page.getByRole("combobox", { name: "Product surface" });
    await expect(picker).toHaveValue("sso-enterprise");
    await page.getByRole("button", { name: "Try sample CSV" }).click();
    const content = page.getByLabel("Import content");
    await expect(content).toBeFocused();
    await expect(content).toHaveValue(/^title,body\n\[Sample\]/);
    await page.getByRole("button", { name: "Clear sample" }).click();
    await expect(content).toHaveValue("");
    await expect(picker).toHaveValue("sso-enterprise");
    await expect(page.getByRole("button", { name: "Import signals", exact: true })).toBeDisabled();
  });

  test("Sample setup waits for consent and preserves editable rows through partial failure", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 800 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const requests: { content: string; format: string; surface_slug: string }[] = [];
    await page.route("**/v1/ingest/import", async (route) => {
      requests.push(route.request().postDataJSON());
      if (requests.length === 1)
        return route.fulfill({
          status: 207,
          json: {
            accepted: 1,
            deduplicated: 0,
            rejected: 1,
            errors: [{ index: 1, message: "Missing title" }],
          },
        });
      return route.fulfill({ status: 202, json: { accepted: 1, deduplicated: 1, rejected: 0, errors: [] } });
    });
    await page.goto("/sources?setup=sample&surface=sso-enterprise&pin=severity%3Acritical");
    const content = page.getByLabel("Import content");
    await expect(content).toBeFocused();
    await expect(content).toHaveValue(/^title,body\n\[Sample\]/);
    await expect(page.getByText(/Importing saves these records/)).toBeVisible();
    await expect(page).not.toHaveURL(/setup=/);
    expect(await page.locator("main").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(
      1,
    );
    const edited = "title,body\nSlow page,Loading takes a minute.\n,Filters were lost.";
    await content.fill(edited);
    expect(requests).toEqual([]);
    await page.getByRole("button", { name: "Import signals", exact: true }).click();
    await expect(page.getByText("Record 2 · Missing title")).toBeVisible();
    await expect(content).toHaveValue(edited);
    await expect(page.getByRole("button", { name: "Retry import" })).toBeEnabled();
    expect(requests).toEqual([{ format: "csv", content: edited, surface_slug: "sso-enterprise" }]);
    const corrected = edited.replace("\n,", "\nLost filters,");
    await content.fill(corrected);
    await page.getByRole("button", { name: "Import signals", exact: true }).click();
    await expect(page.getByText("1 duplicate skipped.")).toBeVisible();
    expect(requests[1]?.content).toBe(corrected);
    await page.getByRole("button", { name: "View latest signals" }).click();
    await expect(page).toHaveURL(/\/signals\?/);
    const query = new URL(page.url()).searchParams;
    expect(query.get("q")).toBe("surface:sso-enterprise");
    expect(query.get("mode")).toBe("raw_signals");
    expect(query.has("pin")).toBe(false);
  });

  test("Subtitle uploads use the transcript parser and can retry a failed transfer", async ({ page }) => {
    const uploads: string[] = [];
    await page.route("**/v1/ingest/import", async (route) => {
      uploads.push(route.request().postDataBuffer()?.toString() ?? "");
      if (uploads.length === 1) return route.fulfill({ status: 503, json: { detail: "Try again later" } });
      return route.fulfill({ status: 202, json: { accepted: 1, deduplicated: 0, rejected: 0, errors: [] } });
    });
    await page.goto("/sources");
    await page.locator('input[type="file"]').setInputFiles({
      name: "customer.vtt",
      mimeType: "text/vtt",
      buffer: Buffer.from("WEBVTT\n\n00:00:01.000 --> 00:00:03.500\nCustomer: I lost my filters."),
    });
    await page.getByRole("button", { name: "Import signals", exact: true }).click();
    await expect(page.getByText("Try again later")).toBeVisible();
    await expect(page.getByText("customer.vtt")).toBeVisible();
    await page.getByRole("button", { name: "Retry import" }).click();
    await expect(page.getByText("1 signal queued")).toBeVisible();
    expect(uploads).toHaveLength(2);
    for (const body of uploads) expect(body).toMatch(/name="format"\r?\n\r?\ntranscript/);
  });

  test("Viewer setup offers a useful read-only path", async ({ page }) => {
    await page.route("**/v1/auth/me", async (route) => {
      const response = await route.fetch();
      const session = await response.json();
      await route.fulfill({ response, json: { ...session, role: "viewer" } });
    });
    await page.goto("/sources?setup=sample");
    await expect(page.getByText("You have viewer access")).toBeVisible();
    await expect(page.getByRole("button", { name: "Add surface" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Add connector" })).toHaveCount(0);
    await expect(page.locator('input[type="file"]')).toHaveCount(0);
    await page.getByRole("button", { name: "View signals", exact: true }).click();
    await expect(page).toHaveURL(/\/signals/);
  });

  test("General settings reopens the workspace guide", async ({ page }) => {
    await page.goto("/settings");
    await page.getByRole("button", { name: "Open guide", exact: true }).click();
    await expect(page.getByRole("dialog", { name: "Getting started" })).toBeVisible();
    await page.getByRole("button", { name: "Skip guide" }).click();
    await expect(page.getByRole("button", { name: "Open guide", exact: true })).toBeVisible();
  });

  test("An edited sample reaches the live raw signals grid", async ({ page, request }) => {
    test.skip(process.env.PRODSPAN_E2E_WRITES !== "acme-only", "Only write on the disposable Acme stack");
    expect(await (await request.get("/v1/auth/me")).json()).toMatchObject({
      demo: true,
      role: "owner",
      workspace_id: "01950000-0000-7000-8000-000000000001",
    });
    await page.goto("/sources?setup=sample&surface=sso-enterprise");
    const content = page.getByLabel("Import content");
    await expect(content).toHaveValue(/^title,body\n\[Sample\]/);
    const title = "Import check " + Date.now().toString(36);
    await content.fill("title,body\n" + title + ",The sign-in link expired too soon.");
    const reply = page.waitForResponse((res) => res.url().endsWith("/v1/ingest/import"));
    await page.getByRole("button", { name: "Import signals", exact: true }).click();
    expect(await (await reply).json()).toMatchObject({ accepted: 1, rejected: 0 });
    await page.getByRole("button", { name: "View latest signals" }).click();
    const row = page.getByRole("grid", { name: "Raw signals" }).getByText(title, { exact: true });
    await expect(row).toBeVisible({ timeout: 20000 });
  });
});

test("A second workspace opens its own guide and editable sample", async ({ page, request, baseURL }) => {
  test.skip(
    !isolated || !["127.0.0.1", "localhost"].includes(new URL(baseURL!).hostname),
    "Only create accounts on an isolated local stack",
  );
  await expectSignedOut(request);
  await page.goto("/overview");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await page.locator("input[name=name]").fill("Setup owner");
  await page.locator("input[name=workspace_name]").fill("Original workspace");
  await page.locator("input[name=email]").fill("owner-" + randomUUID() + "@example.org");
  await page.locator("input[name=password]").fill(randomUUID());
  await page.locator("form button[type=submit]").click();
  await page.getByRole("button", { name: "Skip guide" }).click();

  await page.goto("/settings");
  await page.getByRole("button", { name: "New workspace" }).click();
  const form = page.getByRole("dialog", { name: "Create workspace" });
  const suffix = randomUUID().slice(0, 8);
  const name = "Design team " + suffix;
  await form.locator("input[name=name]").fill(name);
  await expect(form.locator("input[name=slug]")).toHaveValue("design-team-" + suffix);
  const created = page.waitForResponse(
    (res) => res.request().method() === "POST" && res.url().endsWith("/v1/workspaces"),
  );
  await form.getByRole("button", { name: "Create workspace" }).click();
  expect((await created).status()).toBe(201);
  const guide = page.getByRole("dialog", { name: "Getting started" });
  await expect(guide.getByText(name, { exact: true })).toBeVisible();
  const next = guide.getByRole("button", { name: "Continue", exact: true });
  await next.click();
  await expect(guide.getByRole("group", { name: "Preview a helper" })).toBeVisible();
  await next.click();
  await guide.getByRole("button", { name: /Try an example/ }).click();
  await expect(page.getByLabel("Import content")).toHaveValue(/^title,body\n\[Sample\]/);
  await expect(
    page.getByText("Importing saves these records to " + name + ".", { exact: false }),
  ).toBeVisible();
  await expect(page.getByText("No connected sources yet", { exact: true })).toBeVisible();
});
