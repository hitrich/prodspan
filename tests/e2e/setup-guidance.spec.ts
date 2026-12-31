import { expect, test } from "@playwright/test";

test("A source shortcut opens the right setup and preserves a pasted draft", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.route("**/v1/connectors", (route) => route.fulfill({ json: [] }));
  await page.goto("/sources?setup=sample");
  const input = page.getByLabel("Import content");
  await expect(input).toHaveValue(/^title,body/);
  const draft = await input.inputValue();
  await page.getByRole("button", { name: /Slack.*Feedback from your channels/i }).click();
  const form = page.getByRole("dialog", { name: "Add connector" });
  await expect(form.getByRole("combobox", { name: "Provider", exact: true })).toHaveValue("slack");
  await page.keyboard.press("Escape");
  await expect(input).toHaveValue(draft);
});

test("Settings preview demonstrates an edit when suggestions are visible", async ({ page }) => {
  await page.goto("/settings?aiDiffs=0");
  const preview = page.locator(".ps-appearance-sample");
  await expect(preview).toContainText("2 days");
  await expect(preview.locator("ins")).toHaveCount(0);
  await page.getByRole("switch", { name: "Show AI changes" }).click();
  await expect(preview.locator("s")).toHaveText("2 days");
  await expect(preview.locator("ins")).toHaveText("3 days");
});

test("Mobile AI setup names the provider and links an active monitor to the affected work", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 760 });
  const id = "4f120000-955b-4c7d-a208-0b64563cf210";
  await page.route("**/v1/ai/connections", (route) =>
    route.fulfill({
      json: [
        {
          id,
          connection_kind: "byok_api",
          name: "Provider " + id,
          provider_or_agent: "openai",
          status: "disconnected",
        },
      ],
    }),
  );
  await page.route("**/v1/ai/watchdogs", (route) =>
    route.fulfill({
      json: {
        metadata_json: {
          changed_sources: 3,
          stale_bets: 0,
          circuit_oscillation: false,
          dead_bridges: 0,
          drifting_judges: 0,
          cache_drop: false,
        },
      },
    }),
  );
  await page.goto("/settings/ai");
  await expect(page.getByRole("button", { name: "Test OpenAI" })).toBeVisible();
  await expect(page.locator(".ps-connection")).not.toContainText(id);
  const tabs = page.getByRole("group", { name: "AI settings" });
  expect(await tabs.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await tabs.getByRole("button", { name: "Skills & monitors" }).click();
  await expect(page.getByText("Competitor updates · 3")).toBeVisible();
  await page.getByRole("button", { name: "Compare changes" }).click();
  await expect(page).toHaveURL(/\/competitors\?.*tab=diffs/);
});
