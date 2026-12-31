import { expect, test } from "@playwright/test";

for (const width of [320, 1440]) {
  test("Provider search and keyboard focus agree with the available routes at " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 820 });
    await page.emulateMedia({ reducedMotion: width === 320 ? "reduce" : "no-preference" });
    await page.route("**/v1/ai/connections", (route) => route.fulfill({ json: [] }));
    await page.goto("/settings/ai");
    const providers = page.getByRole("region", { name: "Available providers" });
    const input = providers.getByRole("searchbox", { name: "Search providers" });
    const paths = page.locator(".provider-paths > g");
    await input.fill(" gemini ");
    await expect(paths).toHaveCount(2);
    await input.press("ArrowDown");
    await expect(providers.getByRole("button", { name: "Gemini CLI" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(providers.getByRole("button", { name: "Google Gemini" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(input).toBeFocused();
    await providers.getByRole("button", { name: /^Models/ }).click();
    await expect(paths).toHaveCount(1);
    await input.fill("codex");
    await expect(providers.getByText("No providers match this search.")).toBeVisible();
    await providers.getByRole("button", { name: "Show all providers" }).click();
    await expect(input).toBeFocused();
    await expect(paths).toHaveCount(4);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(await providers.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  });
}

test("The route preview reflects only visible settings and restores discarded permissions", async ({
  page,
}) => {
  await page.route("**/v1/ai/routing", (route) => route.fulfill({ json: { capability_routes: {} } }));
  await page.goto("/settings/ai?tab=routing");
  const preview = page.getByRole("figure", { name: "Cloud backup for visible tasks" });
  await expect(preview.locator("i")).toHaveCount(10);
  await page
    .getByRole("group", { name: "Filter by task" })
    .getByRole("button", { name: /^Analysis/ })
    .click();
  await expect(preview.locator("i")).toHaveCount(3);
  await page
    .getByRole("switch", { name: /Allow cloud fallback/ })
    .first()
    .click();
  await expect(preview).toContainText("1 Cloud blocked");
  await page.getByRole("button", { name: "Discard", exact: true }).click();
  await expect(preview).toContainText("0 Cloud blocked");
});

test("Sheet previews open editable local samples and protect an edited draft", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 750 });
  let writes = 0;
  await page.route("**/v1/ingest/import", (route) => {
    writes++;
    return route.abort();
  });
  await page.goto("/sources");
  const sample = page.getByRole("group", { name: "Try a sample" });
  await sample.getByRole("button", { name: "Try sample Transcript" }).press("Enter");
  const text = page.getByLabel("Import content");
  await expect(text).toHaveValue(/^Interviewer:/);
  await expect(text).toBeFocused();
  await page.getByRole("button", { name: "Clear sample" }).click();
  await sample.getByRole("button", { name: "Try sample Markdown" }).click();
  await expect(text).toHaveValue(/^# \[Sample\]/);
  await text.fill("A draft to keep");
  await expect(sample).toHaveCount(0);
  expect(writes).toBe(0);
});

test("The theme illustration and API key choices follow the real controls", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route("**/v1/api-keys", (route) => route.fulfill({ json: [] }));
  await page.goto("/settings?theme=light");
  const theme = page.getByRole("switch", { name: "Dark theme" });
  await page.getByRole("button", { name: "Switch workspace to Ink" }).press("Enter");
  await expect(theme).toBeChecked();
  await page.getByRole("button", { name: "Switch workspace to Satin" }).press("Space");
  await expect(theme).not.toBeChecked();
  await page.getByRole("button", { name: "API keys", exact: true }).click();
  await page.getByRole("radio", { name: /Read signals/ }).check();
  await expect(page.locator(".ps-key-cut")).toHaveAttribute("data-kind", "ps_qry");
  await page.getByRole("button", { name: "Create key", exact: true }).click();
  await expect(page.getByLabel("Key type")).toHaveValue("ps_qry");
});

test("Jumping from the dial opens and focuses the corresponding checklist item", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/get-started?journey=build");
  const jump = page.getByRole("group", { name: "Jump to a setup step" });
  await jump.getByRole("button", { name: "Jump to step 3" }).press("Enter");
  const step = page.locator("#setup-toggle-launch");
  await expect(step).toBeFocused();
  await expect(step).toHaveAttribute("aria-expanded", "true");
  await expect(jump.getByRole("button", { name: "Jump to step 3" })).toHaveAttribute("aria-current", "step");
});

test("Recent activity filters loaded events down to the selected minute", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 740 });
  await page.route("**/v1/audit-logs*", (route) =>
    route.fulfill({
      json: ["12:12:42", "12:12:17", "12:05:07"].map((time, index) => ({
        id: String(index),
        created_at: "2026-12-15T" + time + "Z",
        action: "workspace.updated",
        resource_type: "workspace",
        actor_role: "owner",
      })),
    }),
  );
  await page.goto("/settings?tab=audit");
  const activity = page.getByRole("group", { name: "Filter by activity" });
  await activity.getByRole("button", { name: /2 events/ }).press("Enter");
  await expect(page.locator(".ps-log-entry")).toHaveCount(2);
  await activity.getByRole("button", { name: "Show all times" }).click();
  await expect(page.locator(".ps-log-entry")).toHaveCount(3);
  expect(await page.locator("main").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});
