import { expect, test } from "@playwright/test";

test("Time windows validate duration and move both UTC endpoints together", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/overview");
  await page.getByTitle("Time range (t)").click();
  const picker = page.getByRole("dialog", { name: "Time range" });
  const shorthand = picker.getByLabel("Relative time range");
  await shorthand.fill("731d");
  await shorthand.press("Enter");
  await expect(picker.getByRole("alert")).toContainText("730 days");
  await shorthand.fill("9999999999999999w");
  await shorthand.press("Enter");
  await expect(picker.getByRole("alert")).toContainText("730 days");
  await shorthand.clear();
  const dates = picker.locator('input[type="datetime-local"]');
  await dates.first().fill("2026-06-03T15:30");
  await dates.last().fill("2026-06-03T15:00");
  const apply = picker.getByRole("button", { name: "Apply custom dates" });
  await expect(apply).toBeDisabled();
  await dates.last().fill("2026-06-03T16:30");
  await picker.getByRole("button", { name: "Previous window" }).click();
  await expect(dates.first()).toHaveValue("2026-06-03T14:30");
  await expect(dates.last()).toHaveValue("2026-06-03T15:30");
  await picker.getByRole("button", { name: "Next window" }).click();
  await expect(dates.last()).toHaveValue("2026-06-03T16:30");
  await expect(apply).toBeEnabled();
  expect(await picker.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(page).not.toHaveURL(/from=2026/);
});

test("Changing providers clears credentials and leaves the pasted import intact", async ({ page }) => {
  await page.goto("/sources");
  await page.getByText("Paste feedback or CSV rows").click();
  const content = page.getByLabel("Import content");
  await content.fill("Example feedback");
  const file = page.locator('input[type="file"]');
  await file.setInputFiles({ name: "empty.csv", mimeType: "text/csv", buffer: Buffer.alloc(0) });
  await expect(page.getByRole("alert").filter({ hasText: "This file is empty." })).toBeVisible();
  await expect(page.getByRole("button", { name: "Import signals", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "Remove file" }).click();
  await page.getByRole("button", { name: "Add connector" }).click();
  const dialog = page.getByRole("dialog", { name: "Add connector" });
  const signing = dialog.locator('input[name="secret"]');
  const token = dialog.locator('input[name="credentials"]');
  await signing.fill("example-signing-secret");
  await token.fill("example-token");
  await dialog.getByRole("combobox", { name: "Provider", exact: true }).selectOption("slack");
  await expect(signing).toHaveValue("");
  await expect(token).toHaveValue("");
  await page.keyboard.press("Escape");
  await page.getByText("Paste feedback or CSV rows").click();
  await expect(content).toHaveValue("Example feedback");
});

test("Key scope defaults reset when changing kind or closing the dialog", async ({ page }) => {
  await page.goto("/settings?tab=keys");
  const create = page.getByRole("button", { name: "Create key", exact: true }).first();
  await create.click();
  const dialog = page.getByRole("dialog", { name: "Create API key" });
  const save = dialog.getByRole("button", { name: "Create key" });
  const kind = dialog.getByLabel("Key type");
  await kind.selectOption("ps_adm");
  await expect(save).toBeDisabled();
  await dialog.getByLabel("signals:read").check();
  await expect(save).toBeEnabled();
  await page.keyboard.press("Escape");
  await create.click();
  await expect(kind).toHaveValue("ps_ing");
  await expect(dialog.getByLabel("ingest:write")).toBeChecked();
  await expect(dialog.getByLabel("signals:read")).toHaveCount(0);
});

test("Routing shows pending edits and discard restores the saved timeout", async ({ page }) => {
  await page.goto("/settings/ai?tab=routing");
  const timeout = page.getByLabel("Timeout in seconds for Fast extraction");
  const original = await timeout.inputValue();
  const discard = page.getByRole("button", { name: "Discard", exact: true });
  await expect(discard).toBeDisabled();
  await timeout.fill(original === "19" ? "20" : "19");
  await expect(page.getByText("1 change pending")).toBeVisible();
  await discard.click();
  await expect(timeout).toHaveValue(original);
  await expect(discard).toBeDisabled();
});
