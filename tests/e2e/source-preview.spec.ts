import { expect, test } from "@playwright/test";

for (const width of [320, 1440]) {
  test("Local previews preserve drafts and limit file reads at " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 830 });
    await page.emulateMedia({ reducedMotion: width === 320 ? "reduce" : "no-preference" });
    let uploads = 0;
    await page.route("**/v1/ingest/import", (route) => {
      uploads++;
      return route.abort();
    });
    await page.goto("/sources?setup=sample");
    const input = page.getByLabel("Import content");
    const formats = page.getByRole("group", { name: "Import format" });
    await expect(input).toHaveValue(/^title,body/);
    const csv = await input.inputValue();
    await formats.getByRole("button", { name: "Markdown" }).click();
    await expect(input).toHaveValue(/^# \[Sample\]/);
    await formats.getByRole("button", { name: "Transcript" }).press("Enter");
    await expect(input).toHaveValue(/^Interviewer:.*\nCustomer:/);
    await formats.getByRole("button", { name: "CSV" }).click();
    await expect(input).toHaveValue(csv);
    const draft = "Filters disappeared when I came back.";
    await input.fill(draft);
    await formats.getByRole("button", { name: "Markdown" }).click();
    await expect(input).toHaveValue(draft);
    await expect(page.getByRole("button", { name: "Clear sample" })).toHaveCount(0);

    const picker = page.locator('input[type="file"]');
    const file = { name: "feedback.txt", mimeType: "text/plain" };
    const open = page.getByRole("button", { name: "Preview file" });
    const excerpt = page.getByRole("region", { name: "File preview" });
    await picker.setInputFiles({ ...file, buffer: Buffer.from("A".repeat(8191) + "界unread") });
    await expect(excerpt).toHaveCount(0);
    await open.press("Enter");
    await expect(excerpt.locator("pre")).toHaveText("A".repeat(8191));
    expect(await page.locator("main").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(
      1,
    );
    await picker.setInputFiles({ ...file, buffer: Buffer.from("<i>Replacement file</i>") });
    await expect(excerpt).toHaveCount(0);
    await open.click();
    await expect(excerpt.locator("pre")).toHaveText("<i>Replacement file</i>");
    await expect(excerpt.locator("i")).toHaveCount(0);
    await page.getByRole("button", { name: "Hide preview" }).click();
    await expect(excerpt).toHaveCount(0);
    await page.getByRole("button", { name: "Remove file" }).click();
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(draft);
    expect(uploads).toBe(0);
  });
}

test("Appearance follows the active theme and role previews leave membership alone", async ({ page }) => {
  await page.goto("/settings?theme=light");
  const appearance = page.locator(".ps-appearance-sample");
  await expect(appearance).toHaveAttribute("data-night", "false");
  const dark = page.getByRole("switch", { name: "Dark theme" });
  await dark.press("Space");
  await expect(appearance).toHaveAttribute("data-night", "true");
  await dark.press("Space");
  await expect(appearance).toHaveAttribute("data-night", "false");
  await page.getByRole("button", { name: "Members", exact: true }).click();
  const permissions = page.getByRole("group", { name: "Preview role permissions" });
  await permissions.getByRole("button", { name: "Viewer" }).click();
  await expect(
    page.getByRole("list", { name: "Viewer access" }).locator('[data-allowed="true"]'),
  ).toHaveCount(1);
  await permissions.getByRole("button", { name: "Product lead" }).press("Enter");
  await expect(
    page.getByRole("list", { name: "Product lead access" }).locator('[data-allowed="true"]'),
  ).toHaveCount(3);
  await expect(page.locator(".setting-row").filter({ has: page.locator(".ps-self") })).toContainText("Owner");
});

test("Keyboard exploration previews each guide before choosing a path", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/overview?welcome=1");
  const group = page.getByRole("group", { name: "Choose your starting point" });
  const signature = page.locator(".portrait-signature");
  await group.getByRole("button", { name: /I have an idea/ }).focus();
  await expect(signature).toContainText("Bloom");
  await page.keyboard.press("ArrowDown");
  await expect(signature).toContainText("Forge");
  await page.keyboard.press("End");
  await expect(signature).toContainText("Val");
  await expect(page).toHaveURL(/\/overview/);
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { level: 1, name: "Understand your customers" })).toBeVisible();
  await page
    .getByRole("list", { name: "Setup steps" })
    .locator('button[aria-expanded="false"]')
    .first()
    .click();
  await expect(page.locator(".setup-pointer")).toHaveCount(1);
});
