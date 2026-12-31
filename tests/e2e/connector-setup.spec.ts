import { expect, test, type Page } from "@playwright/test";
import type { ConnectorDetail, SyncRun } from "../../apps/web/src/core/connector-model";

// Exercise the browser's provider handoff without sending credentials to a vendor.
// The signed, persisted receipt path is covered by packages/connectors/src/live.test.ts.
const id = "817dbaff-ff62-408f-8a8a-695e01a35c99";
const generated = "c".repeat(64);
async function sourceRoutes(page: Page) {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  const source: ConnectorDetail = {
    id,
    name: "Editor",
    provider: "github",
    status: "active",
    config: {},
    has_credentials: false,
    last_synced_at: null,
    last_webhook_at: null,
    last_webhook_accepted: null,
    last_error: null,
    runs: [],
  };
  let saved = false;
  await page.route("**/v1/connectors**", async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname;
    if (request.method() === "GET")
      return route.fulfill({ json: path === "/v1/connectors" ? (saved ? [source] : []) : source });
    const body = request.postDataJSON();
    calls.push({ path, body });
    if (path.endsWith("/sync"))
      return route.fulfill({ status: 202, json: { status: "queued", job_id: "1" } });
    if (request.method() === "POST") {
      saved = true;
      source.provider = body.provider;
      source.name = body.name;
      source.config = body.config;
      source.has_credentials = !!body.credentials;
      return route.fulfill({
        status: 201,
        json: { ...source, webhook_secret: body.webhook_secret ? undefined : generated },
      });
    }
    return route.fulfill({ json: source });
  });
  return { calls, source };
}

test.describe("Guided source setup", () => {
  test.skip(process.env.PRODSPAN_ACCOUNT_TEST === "isolated", "Requires the Acme workspace");

  test("A webhook waits for accepted data and scopes Signals to that connector", async ({ page }) => {
    const { source, calls } = await sourceRoutes(page);
    await page.setViewportSize({ width: 320, height: 800 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/sources?setup=connector&provider=custom_webhook&surface=sso-enterprise&density=brief");
    const form = page.getByRole("dialog", { name: "Add connector" });
    await expect(form.getByRole("combobox", { name: "Provider", exact: true })).toHaveValue("custom_webhook");
    await expect(form.locator('[name="surface"]')).toHaveValue("sso-enterprise");
    await expect(form.locator('[name="credentials"]')).toHaveCount(0);
    await expect(page).not.toHaveURL(/setup=|provider=|surface=/);
    await expect(page).toHaveURL(/density=brief/);
    await form.locator('[name="name"]').fill("Editor");
    await form.getByRole("button", { name: "Connect", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Editor", exact: true });
    await expect(dialog.getByLabel("webhook URL", { exact: true })).toHaveValue(
      new RegExp("custom_webhook/" + id + "\\?workspace_id="),
    );
    await expect(dialog.getByLabel("signing secret", { exact: true })).toHaveValue(generated);
    expect(calls[0]?.body).toEqual({
      name: "Editor",
      provider: "custom_webhook",
      config: { surface_slug: "sso-enterprise" },
    });
    expect(await dialog.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    await dialog.getByRole("checkbox", { name: /one-time secret/ }).check();
    await dialog.getByRole("button", { name: "Check status" }).click();
    await expect(dialog.getByRole("heading", { name: "Waiting for a signed event" })).toBeVisible();
    await expect(dialog.getByLabel("signing secret", { exact: true })).toHaveCount(0);
    source.last_webhook_at = new Date().toISOString();
    source.last_webhook_accepted = 1;
    await dialog.getByRole("button", { name: "Refresh" }).click();
    await expect(dialog.getByRole("heading", { name: "Webhook received" })).toBeVisible();
    await dialog.getByRole("button", { name: "View signals" }).click();
    await expect(page).toHaveURL(/\/signals\?/);
    expect(new URL(page.url()).searchParams.get("q")).toBe("attr.provenance.connector_id:" + id);
  });

  test("A provider-issued signing secret can be added after the URL is known", async ({ page }) => {
    const { calls } = await sourceRoutes(page);
    await page.goto("/sources?setup=connector&provider=stripe");
    const dialog = page.getByRole("dialog");
    await dialog.locator('[name="name"]').fill("Billing");
    await dialog.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(dialog.getByLabel("webhook URL", { exact: true })).toBeVisible();
    const check = dialog.getByRole("button", { name: "Check status" });
    await expect(check).toBeDisabled();
    await page.keyboard.press("Escape");
    await page.goto("/sources?setup=connector&provider=stripe&connectorId=" + id);
    await dialog.getByRole("button", { name: "Webhook", exact: true }).click();
    await expect(dialog.getByLabel("webhook URL", { exact: true })).toBeVisible();
    const fixture = "whsec_only_for_browser_test";
    await dialog.locator('[name="secret"]').fill(fixture);
    await dialog.getByRole("button", { name: "Save signing secret" }).click();
    await expect(check).toBeEnabled();
    expect(calls[1]).toEqual({ path: "/v1/connectors/" + id, body: { webhook_secret: fixture } });
    await check.click();
    await expect(dialog.getByRole("heading", { name: "Waiting for a signed event" })).toBeVisible();
    await page.goto("/sources?setup=connector&provider=stripe&connectorId=" + id);
    await expect(page.getByRole("dialog", { name: "Billing" })).toBeVisible();
    await dialog.getByRole("button", { name: "Edit source" }).click();
    await expect(dialog.locator('[name="secret"]')).toHaveValue("");
    expect(calls).toHaveLength(2);
  });

  test("Polling reports the worker outcome and retries without repeating a backfill", async ({ page }) => {
    const { calls, source } = await sourceRoutes(page);
    await page.goto("/sources?setup=connector&provider=posthog");
    const dialog = page.getByRole("dialog");
    await dialog.locator('[name="name"]').fill("Editor");
    await dialog.locator('[name="project_id"]').fill("218");
    await dialog.locator('[name="region"]').selectOption("eu");
    await dialog.locator('[name="credentials"]').fill("test-only-token");
    await dialog.locator('[name="minutes"]').fill("30");
    await dialog.getByRole("button", { name: "Connect", exact: true }).click();
    await dialog.getByRole("checkbox", { name: /30 days/ }).check();
    await dialog.getByRole("button", { name: "Sync now" }).click();
    await expect(dialog.getByRole("heading", { name: "Sync queued" })).toBeVisible();
    expect(calls[0]?.body).toMatchObject({
      provider: "posthog",
      config: { project_id: "218", region: "eu", poll_interval_sec: 1800 },
    });
    expect(calls[1]).toEqual({ path: "/v1/connectors/" + id + "/sync", body: { full_backfill: true } });
    const failed: SyncRun = {
      id: "failed",
      started_at: new Date().toISOString(),
      status: "failed",
      signals_ingested: 0,
      signals_deduped: 0,
      signals_dlq: 0,
    };
    source.runs = [failed];
    source.status = "degraded";
    source.last_error = "Check token permissions.";
    await dialog.getByRole("button", { name: "Refresh" }).click();
    await expect(dialog.getByRole("heading", { name: "Sync needs attention" })).toBeVisible();
    await dialog.getByRole("button", { name: "Retry sync" }).click();
    await expect(dialog.getByRole("heading", { name: "Sync queued" })).toBeVisible();
    expect(calls[2]?.body).toEqual({ full_backfill: false });
    source.status = "active";
    source.last_synced_at = new Date().toISOString();
    source.last_error = null;
    source.runs = [{ ...failed, id: "retried", status: "succeeded", signals_ingested: 5 }, failed];
    await dialog.getByRole("button", { name: "Refresh" }).click();
    await expect(dialog.getByRole("heading", { name: "Sync complete" })).toBeVisible();
    await expect(dialog.getByText(/5 queued/)).toBeVisible();
    await dialog.getByRole("button", { name: "Setup checklist" }).click();
    await expect(page).toHaveURL(/\/get-started/);
  });

  test("API key setup preselects the surface and keeps the campaign on return", async ({ page }) => {
    await page.goto("/settings?tab=keys&returnTo=tracking&surface=sso-enterprise&campaignId=" + id);
    await page.getByRole("button", { name: "Create key", exact: true }).first().click();
    const key = page.getByRole("dialog", { name: "Create API key" });
    await expect(key.locator('input[name="surface"]:checked')).toHaveCount(1);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Return to tracking" }).click();
    await expect(page.getByRole("dialog", { name: "Track product events" })).toBeVisible();
    expect(new URL(page.url()).searchParams.get("surface")).toBe("sso-enterprise");
    expect(new URL(page.url()).searchParams.get("campaignId")).toBe(id);
  });
});
