import { expect, test } from "@playwright/test";

test("Inbox preview follows the reader without selecting or applying a suggestion", async ({ page }) => {
  const issue = {
    id: "fc53345a-4386-4f44-9697-7090858edb17",
    target_entity_type: "clustered_issue",
    status: "proposed",
    autonomy_tier: "tier_2_strict_hitl",
    tainted_context_warning: true,
    title: "Classify the sign-in loop",
    patch_ops: [{ op: "replace", path: "/friction_category", value: "authentication" }],
    before_snapshot: {
      title: "Sign-in loop",
      friction_category: "uncategorized",
      top_attributes: { representative_quotes: ["It redirected me.", "Another login prompt appeared."] },
    },
  };
  const metric = {
    ...issue,
    id: "fc53345a-4386-4f44-9697-7090858edb19",
    target_entity_type: "north_star_metric",
    title: "Lower the first export target",
    before_snapshot: { name: "First export", target_value: 80 },
    rationale: "Use the last measured rate.",
    patch_ops: [{ op: "replace", path: "/target_value", value: 76 }],
  };
  const writes: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/v1/ai/mutations") && request.method() !== "GET")
      writes.push(request.method());
  });
  await page.route("**/v1/ai/mutations?**", (route) => route.fulfill({ json: [issue, metric] }));
  await page.route("**/v1/ai/mutations/" + issue.id, (route) => route.fulfill({ json: issue }));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.clock.install();
  await page.goto("/ai/inbox");
  const preview = page.getByRole("complementary", { name: "Change preview" });
  const rows = page.locator(".ps-inbox-table tbody tr[tabindex]");
  await expect(preview).toContainText("It redirected me.");
  await expect(preview.locator(".print-ink")).toHaveCSS("animation-name", "none");
  await preview.getByRole("button", { name: "Next report" }).press("Enter");
  await expect(preview).toContainText("Another login prompt appeared.");
  await rows.first().press("ArrowDown");
  await expect(rows.nth(1)).toBeFocused();
  await expect(preview).toContainText(metric.rationale);
  await expect(preview).not.toContainText("It redirected me.");
  await rows.nth(1).press("ArrowRight");
  await expect(preview).toBeFocused();
  await preview.press("ArrowLeft");
  await expect(rows.nth(1)).toBeFocused();
  await rows.first().hover();
  await expect(preview).toContainText("It redirected me.");
  // Cross the next row on the way to the preview, without stopping on that row.
  const bounds = await rows.nth(1).boundingBox();
  const report = await preview.boundingBox();
  // Drive the pointer's cadence independently of the browser host's CPU load.
  await page.clock.pauseAt(new Date((await page.evaluate(() => Date.now())) + 1000));
  for (const fraction of [0.15, 0.35, 0.55, 0.75, 0.9]) {
    await page.mouse.move(bounds!.x + fraction * bounds!.width, bounds!.y + bounds!.height * 0.5);
    await page.clock.runFor(fraction === 0.75 ? 200 : 85);
    await expect(preview).toContainText("It redirected me.");
  }
  await page.mouse.move(report!.x + 18, report!.y + 50);
  await page.clock.runFor(400);
  await page.clock.resume();
  await expect(preview).toContainText("It redirected me.");
  await expect(rows.getByRole("checkbox", { checked: true })).toHaveCount(0);
  await expect(page).not.toHaveURL(/drawer=/);
  await preview.getByRole("button", { name: "Open full change" }).press("Enter");
  await expect(page.getByRole("dialog", { name: "Review change" })).toContainText(issue.title);
  await expect(preview).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 810 });
  await page.keyboard.press("Escape");
  await expect(preview).toBeHidden();
  const first = rows.first();
  await first.locator("summary").press("Enter");
  await first.getByRole("button", { name: "Next report" }).click();
  await expect(first).toContainText("Another login prompt appeared.");
  await expect(page).not.toHaveURL(/drawer=/);
  expect(writes).toEqual([]);
});

for (const width of [320, 1440]) {
  test(
    "Briefing chapter links keep the saved view and put focus on the heading at " + width,
    async ({ page }) => {
      await page.setViewportSize({ width, height: 820 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto("/briefing?cadence=weekly");
      const index = page.getByRole("navigation", { name: "Briefing sections" });
      const report = page.locator(".ps-brief");
      await expect(index).toBeVisible();
      await expect(report.locator(".beacon-light")).toHaveCSS("animation-name", "none");
      const saved = page.url();
      await index.getByRole("button", { name: /^Issues/ }).press("Enter");
      const heading = report.getByRole("heading", { name: "Top changes" });
      await expect(heading).toBeFocused();
      await expect(heading).toBeInViewport();
      await index.getByRole("button", { name: /^Goals/ }).click();
      await expect(report.getByRole("heading", { name: "Progress toward goals" })).toBeFocused();
      await expect(page).toHaveURL(saved);
      expect(await report.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    },
  );
}
