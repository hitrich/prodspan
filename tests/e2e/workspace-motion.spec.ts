import { expect, test } from "@playwright/test";

for (const width of [320, 1440]) {
  test("Keyboard previews follow the role grid and the provider filter at " + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 810 });
    await page.emulateMedia({ reducedMotion: width === 320 ? "reduce" : "no-preference" });
    await page.goto("/settings?tab=members");
    const roles = page.getByRole("group", { name: "Preview role permissions" });
    await roles.getByRole("button", { name: "Viewer" }).press("ArrowDown");
    const choice = width === 320 ? "Product lead" : "Engineer";
    await expect(roles.getByRole("button", { name: choice, pressed: true })).toBeFocused();
    await expect(page.getByRole("list", { name: choice + " access" })).toBeVisible();
    await page.keyboard.press("End");
    await expect(roles.getByRole("button", { name: "Owner", pressed: true })).toBeFocused();

    await page.goto("/settings/ai");
    const providers = page.getByRole("group", { name: "Filter providers" });
    await providers.getByRole("button", { name: /^All/ }).press("ArrowRight");
    await expect(providers.getByRole("button", { name: /^Models/, pressed: true })).toBeFocused();
    await expect(page.getByRole("button", { name: "Ollama" })).toBeVisible();
    await page.keyboard.press("End");
    await expect(providers.getByRole("button", { name: /^Agents/, pressed: true })).toBeFocused();
    await expect(page.getByRole("button", { name: "Ollama" })).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });
}

test("Reviewing an edited target updates its actual delta without applying it", async ({ page }) => {
  const writes: string[] = [];
  page.on("request", (req) => {
    if (req.method() !== "GET" && req.url().includes("/ai/mutations/")) writes.push(req.url());
  });
  await page.goto("/ai/inbox?entity=north_star_metric");
  await page.getByRole("row").filter({ hasText: "−4 pp" }).first().press("Enter");
  const inspector = page.getByRole("dialog", { name: "Review change" });
  const delta = inspector.locator(".proposal-range");
  await expect(delta).toHaveText("−4 pp");
  await inspector.getByRole("button", { name: "Edit suggestion" }).click();
  const field = inspector.getByRole("spinbutton");
  await field.fill("78");
  await expect(delta).toHaveText("+3 pp");
  await field.fill("");
  await expect(delta).toHaveCount(0);
  await inspector.getByRole("button", { name: "Discard edits" }).click();
  await expect(delta).toHaveText("−4 pp");
  expect(writes).toEqual([]);
});

test("Reviewers can page through distinct reports with their matching source", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 820 });
  const first = "I keep getting sent back to sign-in.";
  const second = "The same link worked after restarting.";
  const proposal = {
    id: "fc53345a-4386-4f44-9697-7090858edb17",
    target_entity_type: "clustered_issue",
    status: "proposed",
    title: "Check the sign-in loop",
    autonomy_tier: "tier_2_strict_hitl",
    tainted_context_warning: true,
    patch_ops: [{ op: "replace", path: "/friction_category", value: "authentication" }],
    before_snapshot: {
      friction_category: "uncategorized",
      top_attributes: { representative_quotes: [first, first, "", second] },
    },
    citations_json: [{ excerpt: second, sourceUri: "/signals?mode=raw_signals" }],
  };
  await page.route("**/v1/ai/mutations?**", (route) => route.fulfill({ json: [proposal] }));
  await page.route("**/v1/ai/mutations/" + proposal.id, (route) => route.fulfill({ json: proposal }));
  await page.goto("/ai/inbox");
  await page.getByRole("button", { name: "Review", exact: true }).first().click();
  const reader = page.getByRole("region", { name: "Customer reports" });
  await expect(reader).toContainText(first);
  await expect(reader).toContainText("1 / 2");
  await reader.getByRole("button", { name: "Next report" }).press("Enter");
  await expect(reader).toContainText(second);
  await expect(reader.getByRole("link", { name: "Open source" })).toHaveAttribute(
    "href",
    "/signals?mode=raw_signals",
  );
  await reader.getByRole("button", { name: "Previous report" }).click();
  await expect(reader).toContainText(first);
  await expect(reader.getByRole("link")).toHaveCount(0);
});

test("A launch compares lower-is-better goals only with a supplied baseline", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 790 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/launch?setup=build");
  const setup = page.getByRole("dialog", { name: "Plan a product launch" });
  await setup.getByLabel("Product surface").selectOption({ label: "Enterprise SSO" });
  await setup.getByLabel("Bet title").fill("Sign-in callbacks");
  await setup.getByLabel("Hypothesis").fill("Preserve the callback to reduce repeated sign-ins.");
  await setup.getByRole("button", { name: "Continue", exact: true }).click();
  await setup.getByLabel("Success measure").selectOption("friction_rate");
  await setup.getByRole("spinbutton", { name: "Target", exact: true }).fill("3.5");
  const goal = setup.getByRole("figure", { name: "Goal comparison" });
  await expect(goal).toHaveCount(0);
  const baseline = setup.getByRole("spinbutton", { name: /Current value/ });
  await baseline.fill("5");
  await expect(goal).toContainText("−1.5 pp");
  await baseline.fill("0");
  await expect(goal).toContainText("Current value meets this target");
  expect(await goal.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await baseline.fill("");
  await expect(goal).toHaveCount(0);
});
