import { test, expect } from "@playwright/test";
import { expectSignedOut } from "./isolated-account";
import { randomUUID } from "node:crypto";

// A separate, empty self-hosted instance without Acme demo auth. Local browser only.
test("Register a workspace, persist preferences, create a surface, sign out and sign in", async ({
  page,
  baseURL,
  request,
}) => {
  test.skip(
    process.env.PRODSPAN_ACCOUNT_TEST !== "isolated" ||
      !["127.0.0.1", "localhost"].includes(new URL(baseURL!).hostname),
    "Opt in only on an isolated local test stack",
  );
  await expectSignedOut(request, 10);
  const email = "owner-" + randomUUID() + "@example.org";
  const password = randomUUID();
  await page.goto("/overview");
  await expect(page.getByRole("button", { name: "Create workspace" })).toBeVisible();
  const options = await (await request.get("/v1/auth/options")).json();
  expect(options.signup).toBe(true);
  await expect(page.getByRole("link", { name: "Continue with SSO" })).toHaveCount(options.oidc ? 1 : 0);
  const field = page.locator("[name=password]");
  await page.getByRole("button", { name: "Show password" }).click();
  await expect(field).toHaveAttribute("type", "text");
  await page.getByRole("button", { name: "Create workspace" }).click();
  await expect(field).toHaveAttribute("type", "password");
  await expect(field).toHaveAccessibleDescription("Use at least 12 characters.");
  await page.locator("input[name=name]").fill("     ");
  expect(await page.locator("input[name=name]").evaluate((e: HTMLInputElement) => e.validity.valid)).toBe(
    false,
  );
  await page.locator("input[name=name]").fill("QA Owner");
  await page.locator("input[name=workspace_name]").fill("Release verification");
  const login = async (creating = false) => {
    await page.locator("[name=email]").fill(email);
    await page.locator("[name=password]").fill(password);
    await page.locator("form button[type=submit]").click();
    if (creating) {
      const guide = page.getByRole("dialog", { name: "Getting started" });
      await expect(guide.getByRole("heading", { name: "Welcome, QA" })).toBeVisible();
      await guide.getByRole("button", { name: "Satin" }).click();
      await guide.getByRole("button", { name: "Continue" }).click();
      await guide.getByRole("button", { name: "Bloom · Discovery" }).click();
      await guide.getByRole("button", { name: "Pin Bloom" }).click();
      await expect(guide.getByRole("button", { name: "Unpin Bloom" })).toBeVisible();
      await guide.getByRole("button", { name: "Continue" }).click();
      await expect(guide.getByRole("button", { name: /Try an example/ })).toBeVisible();
      await page.reload();
      await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
      await guide.getByRole("button", { name: "Open overview" }).click();
      await expect(page.getByTitle(/AI helpers · Bloom/)).toBeVisible();
      await expect(page.getByText("Add your first product surface")).toBeVisible();
    }
    await expect(page.getByRole("heading", { level: 1, name: "Overview" })).toBeVisible();
  };
  await login(true);
  await page.goto("/settings");
  await page.getByRole("button", { name: "Edit workspace" }).click();
  await page.getByLabel("Engineering days per sprint").fill("14");
  await page.locator("input[name=threshold]").fill("25000.55");
  const patch = page.waitForResponse(
    (r) => r.request().method() === "PATCH" && r.url().includes("/v1/workspaces/"),
  );
  await page.getByRole("button", { name: "Save changes" }).click();
  expect((await patch).ok()).toBeTruthy();
  await expect(page.getByRole("button", { name: "Edit workspace" })).toBeVisible();
  await page.getByRole("button", { name: "Edit workspace" }).click();
  await expect(page.locator("input[name=threshold]")).toHaveValue("25000.55");
  await expect(page.locator("input[name=sprint]")).toHaveValue("14");
  await page.keyboard.press("Escape");
  await page.goto("/sources");
  await page.getByRole("button", { name: "Add surface" }).click();
  const form = page.getByRole("dialog", { name: "Add product surface" });
  await form.locator("input[name=name]").fill("Recovery flow");
  await form.locator("input[name=slug]").fill("recovery");
  const receipt = page.waitForResponse(
    (r) => r.request().method() === "POST" && r.url().endsWith("/v1/surfaces"),
  );
  await form.getByRole("button", { name: "Create surface" }).click();
  expect((await receipt).ok()).toBeTruthy();
  await page.goto("/surfaces");
  await expect(page.getByRole("button", { name: "Recovery flow", exact: true })).toBeVisible();
  await page.getByTitle("Account menu").click();
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
  await login();
  await page.goto("/surfaces");
  await expect(page.getByRole("button", { name: "Recovery flow", exact: true })).toBeVisible();
});
