import { randomUUID } from "node:crypto";
import { expectSignedOut } from "./isolated-account";
import { expect, test } from "@playwright/test";

const isolated = process.env.PRODSPAN_ACCOUNT_TEST === "isolated";
const issue = "01950000-0000-7000-8000-000000000101";
const missing = "00000000-0000-4000-8000-000000000777";

test.describe("Investigation recovery in Acme", () => {
  test.skip(isolated, "Requires the Acme workspace");

  test("Empty signals preserve pinned filters or widen the time range", async ({ page }) => {
    await page.goto(
      "/signals?mode=raw_signals&from=now-7d&pin=surface:sso-enterprise&q=trace:ffffffffffffffffffffffffffffffff",
    );
    await expect(page.getByText("No signals match this view", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Keep pinned filters" }).click();
    const grid = page.getByRole("grid", { name: "Raw signals" });
    await expect(grid).toBeVisible();
    const search = new URL(page.url()).searchParams;
    expect(search.get("q")).toBeNull();
    expect(search.get("pin")).toBe("surface:sso-enterprise");
    expect(search.get("from")).toBe("now-7d");

    await page.goto("/signals?mode=raw_signals&from=2010-02-01&to=2010-02-02&compare=none");
    await expect(page.getByText("No signals in this time range", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Search last 90 days" }).click();
    await expect(grid).toBeVisible();
    expect(new URL(page.url()).searchParams.get("from")).toBe("now-90d");
  });

  test("Clear a quote search without losing focus and close an unavailable signal", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/signals?drawer=issue:" + issue + "&tab=quotes");
    const drawer = page.getByRole("dialog", { name: "Evidence drawer" });
    const search = drawer.getByRole("searchbox", { name: "Search quotes" });
    await search.fill("absent-quote-81073");
    await expect(drawer.getByText("No customer quotes match this search.")).toBeVisible();
    await drawer.getByRole("button", { name: "Clear search" }).click();
    await expect(search).toBeFocused();
    await expect(search).toHaveValue("");
    await expect(drawer.locator("blockquote").first()).toBeVisible();
    await page.goto("/signals?mode=raw_signals&from=now-7d&drawer=signal:" + missing);
    await expect(drawer.getByRole("alert")).toContainText("This signal is unavailable");
    await drawer.getByRole("button", { name: "Close inspector" }).click();
    await expect(drawer).toHaveCount(0);
    await expect(page.getByRole("grid", { name: "Raw signals" })).toBeVisible();
  });

  test("An empty record filter can return to the complete review history", async ({ page }) => {
    await page.goto("/ai/inbox?status=proposed&tier=tier_0_suggest&target=" + missing);
    await expect(page.getByText("No changes match these filters")).toBeVisible();
    await expect(page.locator(".ps-inbox-table")).toHaveCount(0);
    await page.getByRole("button", { name: "View all changes" }).click();
    await expect(page.locator(".ps-inbox-table tbody tr[tabindex]").first()).toBeVisible();
    const search = new URL(page.url()).searchParams;
    expect(search.get("target")).toBeNull();
    expect(search.get("tier")).toBeNull();
    expect(search.get("status")).toBe("all");
  });

  test("Provider actions open the matching setup and adapt the command to the terminal", async ({
    page,
    request,
  }) => {
    const profile = await (await request.get("/v1/auth/me")).json();
    test.skip(profile.read_only || profile.role === "viewer", "Pairing requires write access");
    await page.setViewportSize({ width: 390, height: 844 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/settings/ai");
    const providers = page.getByRole("region", { name: "Available providers" });
    await providers.getByRole("button", { name: "Codex CLI" }).click();
    const dialog = page.getByRole("dialog", { name: "Add connection" });
    await expect(dialog.getByLabel("Agent", { exact: true })).toHaveValue("codex_cli");
    const terminal = dialog.getByRole("combobox", { name: "Terminal" });
    await terminal.selectOption("powershell");
    await expect(dialog.locator("code")).toContainText("--cwd (Get-Location).Path");
    await terminal.selectOption("posix");
    await expect(dialog.locator("code")).toContainText('--cwd "$PWD"');
    await expect(dialog.locator("code")).toContainText("--agent codex_cli");
    await expect(dialog.getByRole("button", { name: "Approve device" })).toBeDisabled();
    await page.keyboard.press("Escape");
    await providers.getByRole("button", { name: "Ollama" }).click();
    await expect(dialog.getByLabel("Provider", { exact: true })).toHaveValue("ollama");
    await expect(dialog.locator('input[name="endpoint"]')).toBeVisible();
    await expect(dialog.getByLabel("Device code")).toHaveCount(0);
  });
});

test("A fresh workspace guides the owner from empty signals and inbox into setup", async ({
  page,
  baseURL,
  request,
}) => {
  test.skip(
    !isolated || !["127.0.0.1", "localhost"].includes(new URL(baseURL!).hostname),
    "Only create accounts on an isolated local stack",
  );
  await expectSignedOut(request);
  await page.goto("/overview");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await page.locator("input[name=name]").fill("Investigation QA");
  await page.locator("input[name=workspace_name]").fill("Empty investigation");
  await page.locator("input[name=email]").fill("owner-" + randomUUID() + "@example.org");
  await page.locator("input[name=password]").fill(randomUUID());
  await page.locator("form button[type=submit]").click();
  await page.getByRole("button", { name: "Skip guide" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
  await page.goto("/signals");
  await page.getByRole("button", { name: "Import signals", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Data sources" })).toBeVisible();
  await expect(page.locator('input[type="file"]')).toBeEnabled();
  await page.goto("/ai/inbox");
  await expect(page.getByText("No AI changes yet")).toBeVisible();
  await page.getByRole("button", { name: "Connect an agent", exact: true }).click();
  await expect(page.getByText("Connect your first agent or model")).toBeVisible();
  await page.getByRole("button", { name: "Capability routing" }).click();
  await expect(page.getByLabel("Primary for Fast extraction")).toBeDisabled();
  await page.getByRole("button", { name: "Choose a provider" }).click();
  await page.getByRole("button", { name: "Codex CLI", exact: true }).click();
  await expect(page.getByLabel("Device code")).toHaveValue("");
});
