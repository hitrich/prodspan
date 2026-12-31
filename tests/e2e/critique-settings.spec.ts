import { expect, test } from "@playwright/test";

test("Preview helpers with the keyboard, then tab directly to Pin", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/overview?welcome=1");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  const group = page.getByRole("group", { name: "Preview a helper" });
  const current = group.getByRole("button", { pressed: true });
  await current.focus();
  await page.keyboard.press("Home");
  await expect(group.getByRole("button", { name: /Forge/ })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(current).toHaveAccessibleName(/Wisp/);
  await page.keyboard.press("ArrowRight");
  await expect(current).toHaveAccessibleName(/Scout/);
  await page.keyboard.press("Tab");
  await expect(page.getByRole("button", { name: "Pin Scout" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("button", { name: "Unpin Scout" })).toBeVisible();
});

test("Keep a surface restriction when returning from a different API key type", async ({ page }) => {
  await page.goto("/settings?tab=keys");
  await page.getByRole("button", { name: "Create key", exact: true }).first().click();
  const panel = page.getByRole("dialog", { name: "Create API key" });
  await expect(panel.locator('[name="name"]')).toBeFocused();
  const summary = panel.locator("summary");
  await summary.click();
  const box = panel.getByLabel("Enterprise SSO", { exact: true });
  await box.check();
  await summary.click();
  await expect(summary).toContainText("1 selected");
  await panel.getByLabel("Key type").selectOption("ps_mcp");
  await expect(panel.getByText(/applies to the entire workspace/)).toBeVisible();
  await panel.getByLabel("Key type").selectOption("ps_qry");
  await summary.click();
  await expect(box).toBeChecked();
  await panel.getByRole("button", { name: "Clear surface selection" }).click();
  await expect(summary).toContainText("All surfaces");
  await expect(box).not.toBeChecked();
});

test("Import a text transcript without losing the previous CSV draft", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const files: string[] = [];
  await page.route("**/v1/ingest/import", async (route) => {
    files.push(route.request().postDataBuffer()?.toString() ?? "");
    await route.fulfill({ status: 422, json: { detail: "Check the transcript." } });
  });
  await page.goto("/sources?setup=sample");
  const editor = page.getByLabel("Import content");
  await expect(editor).toBeFocused();
  const sample = await editor.inputValue();
  await page.locator('input[type="file"]').setInputFiles({
    name: "meeting.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("Customer: The filters were lost."),
  });
  await page.getByLabel("Text file format").selectOption("transcript");
  await page.getByRole("button", { name: "Import signals", exact: true }).click();
  await expect(page.getByText("Check the transcript.")).toBeVisible();
  expect(files[0]).toMatch(/name="format"\r?\n\r?\ntranscript/);
  await page.getByRole("button", { name: "Remove file" }).click();
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue(sample);
  await expect(page.getByRole("button", { name: "CSV", exact: true })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("A collapsed draft reopens on validation and exposes all rejected rows", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.route("**/v1/ingest/import", (route) =>
    route.fulfill({
      status: 400,
      json: {
        accepted: 0,
        deduplicated: 0,
        rejected: 6,
        errors: Array.from({ length: 6 }, (_, index) => ({ index, message: "Invalid date" })),
      },
    }),
  );
  await page.goto("/sources?setup=sample");
  const editor = page.getByLabel("Import content");
  await editor.fill("title,body");
  const summary = page.locator(".ps-paste summary");
  await summary.click();
  await page.getByRole("button", { name: "Import signals", exact: true }).click();
  await expect(editor).toBeFocused();
  await expect(page.getByText(/Include a header row/)).toBeVisible();
  await editor.fill("title,body,timestamp" + "\nFeedback,Customer feedback,invalid".repeat(6));
  await summary.click();
  await page.getByRole("button", { name: "Import signals", exact: true }).click();
  const paging = page.getByRole("group", { name: "Import errors" });
  await paging.getByRole("button", { name: "Next" }).click();
  await expect(page.getByText("Record 6 · Invalid date")).toBeVisible();
  await paging.getByRole("button", { name: "Previous" }).click();
  await expect(page.getByText("Record 1 · Invalid date")).toBeVisible();
  await expect(editor).toBeVisible();
  expect(await page.locator("main").evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
});

test("Load older audit events, keep their timestamps and open the role guide", async ({ page }) => {
  await page.route("**/v1/audit-logs*", async (route) => {
    const cursor = new URL(route.request().url()).searchParams.get("cursor");
    const previous = cursor === "older==";
    await route.fulfill({
      status: 200,
      headers: previous ? {} : { "X-Next-Cursor": "older==" },
      json: [
        {
          id: previous ? "older" : "initial",
          action: previous ? "member.added" : "workspace.updated",
          actor_role: "product_lead",
          resource_type: previous ? "member" : "workspace",
          created_at: previous ? "2026-09-23T12:16:00Z" : "2026-09-24T12:16:00Z",
        },
      ],
    });
  });
  await page.goto("/settings?tab=audit");
  const older = page.getByRole("button", { name: "Load older events" });
  await older.click();
  await expect(older).toHaveCount(0);
  await expect(page.getByText("Member added", { exact: true })).toBeVisible();
  await expect(page.getByText("Workspace updated", { exact: true })).toBeVisible();
  await expect(page.locator(".ps-log-entry time").last()).toHaveAttribute("datetime", "2026-09-23T12:16:00Z");
  await page.getByRole("button", { name: "Members", exact: true }).click();
  await expect(page.getByText("Role permissions", { exact: true })).toBeVisible();
  await expect(page.getByText("You", { exact: true })).toBeVisible();
});
