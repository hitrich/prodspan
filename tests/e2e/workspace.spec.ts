import { test, expect } from "@playwright/test";
test("Follow a release through the issue timeline and share a filtered query", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await expect(page).toHaveURL(/\/overview/);
  const issue = page.getByRole("button", { name: "Enterprise SSO redirect loop on Checkout", exact: true });
  await issue.click();
  const drawer = page.getByRole("dialog", { name: "Evidence drawer" });
  await expect(drawer.getByText("Issue timeline")).toBeVisible();
  const next = drawer.getByRole("region", { name: "Next step" });
  await expect(next.getByRole("button")).toBeVisible();
  await expect(drawer.locator(".inspector-kind code")).toHaveCount(0);
  await expect(drawer.locator(".issue-summary")).toBeVisible();
  await expect(drawer.getByText("$142k", { exact: true })).toBeVisible();
  const proposal = drawer.getByText("Classify as authentication");
  await expect(proposal).toBeVisible();
  expect(await proposal.evaluate((label) => label.scrollWidth <= label.clientWidth)).toBe(true);
  await drawer.getByRole("button", { name: "Quotes", exact: true }).click();
  await expect(drawer.locator("blockquote").first()).toContainText("Okta");
  await drawer.getByRole("button", { name: "Release", exact: true }).click();
  await expect(drawer.getByText(/PR #418/).first()).toBeVisible();
  await drawer.getByRole("button", { name: "Playbook", exact: true }).click();
  await expect(page).toHaveURL(/tab=playbook/);
  await drawer.getByRole("button", { name: "Expand issue" }).click();
  await expect(page.locator("main h1")).toContainText("SSO");
  await page.keyboard.press("g");
  await page.keyboard.press("s");
  await expect(page.getByRole("grid")).toBeVisible();
  await page.getByRole("button", { name: "Query", exact: true }).click();
  await page.locator("#signal-query").fill("surface:sso-enterprise severity:critical");
  await page.locator("#signal-query").press("Enter");
  await expect(page).toHaveURL(/surface%3Asso-enterprise/);
  await page.getByRole("button", { name: /Raw signals/ }).click();
  await expect(page.getByRole("grid", { name: "Raw signals" })).toBeVisible();
  await expect(page.locator(".virtual-row").first()).toContainText("sso-enterprise");
  await page.keyboard.press("j");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog", { name: "Evidence drawer" })).toBeVisible();
  const url = page.url();
  await page.reload();
  await expect(page.getByRole("dialog", { name: "Evidence drawer" })).toBeVisible();
  expect(page.url()).toBe(url);
  await page.keyboard.press("Escape");
  await page.locator(".bars").focus();
  await page.keyboard.press("Space");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/from=/);
  await page.keyboard.press("z");
  await expect(page).not.toHaveURL(/from=/);
  expect(errors).toEqual([]);
});
test("A Cutroom issue leads to the next unfinished step across tabs", async ({ page }) => {
  test.skip(process.env.PRODSPAN_CUTROOM_TEST !== "1", "Requires the Cutroom sample");
  await page.goto("/overview?sample=cutroom");
  const priority = page.getByRole("region", { name: "Needs attention" });
  await expect(priority.locator(".feed-row").first()).toContainText("never reaches Downloads");
  await priority.getByRole("button", { name: "Review issue", exact: true }).first().click();
  const drawer = page.getByRole("dialog", { name: "Evidence drawer" });
  const next = drawer.getByRole("region", { name: "Next step" });
  await expect(next).toContainText("Ask the four studios which deadlines");
  await next.getByRole("button", { name: "Open playbook" }).click();
  await expect(drawer.locator(".playbook-focus")).toContainText("Review the affected shows");
  await drawer.getByRole("button", { name: "Mark step complete" }).click();
  await drawer.getByRole("button", { name: "Timeline", exact: true }).click();
  await expect(next).toContainText("Resume a stalled render");
  await expect(next).toContainText("One playable vertical clip downloads");
  await page.reload();
  await expect(next).toContainText("Resume a stalled render");
});

test("Switch density, open the expert and change lenses", async ({ page }) => {
  await page.goto("/overview");
  await expect(page.locator(".feed-row").first()).toBeVisible();
  await page.keyboard.press("d");
  await page.keyboard.press("t");
  await expect(page.locator("html")).toHaveAttribute("data-density", "brief");
  await page.keyboard.press("Control+j");
  await expect(page.getByLabel("Ask product expert")).toBeVisible();
  await page.keyboard.press("Control+Shift+l");
  await expect(page).toHaveURL(/lens=/);
  await page.keyboard.press("Escape");
  await expect(page.getByLabel("Ask product expert")).toHaveCount(0);
});
test("Mobile navigation, signal triage, and modal dismissal", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/overview");
  await page.getByLabel("Open navigation").click();
  await page.getByRole("link", { name: "Signals", exact: true }).click();
  await expect(page.getByRole("grid")).toBeVisible();
  await page.locator(".virtual-row .row-name").first().click();
  const dialog = page.getByRole("dialog", { name: "Evidence drawer" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Close evidence" }).click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(390);
});

test("Page through a six-figure signal set with reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/signals?from=now-90d&to=now&mode=raw_signals");
  const grid = page.getByRole("grid", { name: "Raw signals" });
  await expect(grid).toBeVisible();
  expect(Number(await grid.getAttribute("aria-rowcount"))).toBeGreaterThan(100000);
  const mounted = grid.locator(".virtual-row");
  expect(await mounted.count()).toBeLessThan(80);
  const next = page.waitForResponse((res) => {
    const url = new URL(res.url());
    return url.pathname === "/v1/signals" && url.searchParams.has("cursor");
  });
  await grid.evaluate((node) => {
    node.scrollTop = node.scrollHeight;
  });
  expect((await next).status()).toBe(200);
  await expect.poll(() => grid.evaluate((node) => node.scrollHeight)).toBeGreaterThan(15000);
  await grid.evaluate((node) => {
    node.scrollTop = 32 * 275;
  });
  await expect(grid.locator('[aria-rowindex="278"]')).toBeVisible();
  expect(await mounted.count()).toBeLessThan(80);
  const lastBar = page.locator(".bars .bin").last();
  const timing = await lastBar.evaluate((bar) => {
    const style = getComputedStyle(bar);
    return { delay: parseFloat(style.animationDelay), duration: parseFloat(style.animationDuration) };
  });
  expect(timing.duration).toBeLessThanOrEqual(0.001);
  expect(timing.delay).toBe(0);
});

test("A failed startup chunk exposes a native retry that preserves the current view", async ({ page }) => {
  const chunks = /\/_next\/static\/chunks\/.*\.js(?:\?|$)/;
  await page.route(chunks, (route) => route.abort("internetdisconnected"));
  await page.goto("/bets?sub=timeline");
  const retry = page.getByRole("link", { name: "Reload workspace" });
  await expect(retry).toBeVisible();
  await page.unroute(chunks);
  await retry.click();
  await expect(page.locator("main h1").first()).toBeVisible();
  await expect(page).toHaveURL(/\/bets\?sub=timeline/);
});

test("A lost stylesheet recovers once without reloading the Expert draft", async ({ page }) => {
  let attempts = 0;
  let documents = 0;
  page.on("request", (request) => {
    if (request.resourceType() === "document") documents++;
  });
  await page.goto("/overview?copilot=open");
  const editor = page.getByLabel("Ask product expert");
  await editor.fill("Keep this question in the editor.");
  const stylesheet = await page
    .locator('link[rel="stylesheet"][href^="/_next/static/"]')
    .first()
    .getAttribute("href");
  expect(stylesheet).toBeTruthy();
  // Use a real app sheet with a fresh URL so it cannot hit the local CSS cache.
  const path = stylesheet!.split("?")[0] + "?interrupted=1";
  await page.route("**" + path, async (route) => {
    if (++attempts === 1) await route.abort("internetdisconnected");
    else await route.continue();
  });
  await page.evaluate((href) => {
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = href;
    link.id = "interrupted";
    document.head.append(link);
  }, path);
  await expect.poll(() => attempts).toBe(2);
  await expect
    .poll(() =>
      page.locator("#interrupted").evaluate((link: HTMLLinkElement) => {
        try {
          return link.sheet?.cssRules.length ?? 0;
        } catch {
          return 0;
        }
      }),
    )
    .toBeGreaterThan(0);
  expect(attempts).toBe(2);
  expect(documents).toBe(1);
  await expect(editor).toHaveValue("Keep this question in the editor.");
});

test("Startup restores interrupted styles even before the workspace has hydrated", async ({ page }) => {
  const css = /\/_next\/static\/.*\.css(?:\?|$)/;
  const failed = new Set<string>();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route(css, async (route) => {
    const url = route.request().url();
    if (failed.has(url)) return route.continue();
    failed.add(url);
    return route.abort("internetdisconnected");
  });
  await page.goto("/surfaces");
  await expect(page.locator(".surfaces-table .probe canvas").first()).toHaveCSS("height", "28px");
  expect(failed.size).toBeGreaterThan(0);
  await expect
    .poll(() =>
      page.locator('link[rel="stylesheet"][href^="/_next/static/"]').evaluateAll((links) =>
        links.every((link) => {
          try {
            return !!(link as HTMLLinkElement).sheet?.cssRules;
          } catch {
            return false;
          }
        }),
      ),
    )
    .toBe(true);
  expect(errors).toEqual([]);
});
