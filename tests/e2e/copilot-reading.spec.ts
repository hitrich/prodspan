import { expect, test } from "@playwright/test";

const thread = "01950000-0000-7000-8000-000000000854";
const endpoint = "/v1/expert/threads/" + thread;
const status = { verificationStatus: "verified" };
const feedback = { ...status, sourceKind: "product_signal", sourceUri: "/signals" };
const report = { ...status, sourceKind: "clustered_issue", sourceUri: "/issues/test" };
const citations = {
  first: { ...feedback, excerpt: "Export stalls" },
  duplicate: { ...feedback, excerpt: "Export stalls" },
  second: { ...feedback, excerpt: "Export never finished" },
  third: { ...feedback, excerpt: "No download" },
  fourth: { ...report, excerpt: "Stalled export" },
  fifth: { ...report, excerpt: "Export unavailable", stalenessDays: 80 },
  sixth: { ...status, sourceKind: "metric_node", sourceUri: "/overview", excerpt: "Weekly exports" },
  dropped: { ...report, excerpt: "Hidden record", verificationStatus: "unverified_stripped" },
};

test("Specialists stay under the pointer through prompt changes and respect reduced motion", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/overview?copilot=open");
  const rail = page.getByRole("group", { name: "Choose a specialist" });
  const specialists = rail.getByRole("button");
  const peer = rail.locator(".helper-body").nth(2);
  await expect(specialists.first()).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await specialists.first().hover();
  await expect(peer).not.toHaveCSS("background-position", "50% 50%");
  const offset = () => rail.evaluate((node) => node.getBoundingClientRect().top);
  const y = await offset();
  for (const i of [0, 2, 4]) {
    await specialists.nth(i).click();
    await expect(specialists.nth(i)).toHaveAttribute("aria-pressed", "true");
    expect(Math.abs((await offset()) - y)).toBeLessThanOrEqual(1);
  }
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(peer).toHaveCSS("background-position", "50% 50%");
  await specialists.first().hover();
  await expect(peer).toHaveCSS("background-position", "50% 50%");
  await expect(page.getByLabel("Ask product expert")).toHaveValue("");
});

for (const width of [320, 1440]) {
  test(`Filter the actual sources cited by a saved reply at ${width}`, async ({ page }) => {
    await page.setViewportSize({ width, height: width === 320 ? 620 : 940 });
    if (width === 320) await page.emulateMedia({ reducedMotion: "reduce" });
    await page.route("**" + endpoint, (route) =>
      route.fulfill({
        json: {
          id: thread,
          messages: [{ role: "assistant", content_markdown: "Check export failures.", citations }],
        },
      }),
    );
    await page.goto("/overview?copilot=open&threadId=" + thread);
    const answer = page.getByRole("region", { name: "Completed analysis" });
    const summary = answer.locator("summary").filter({ hasText: "View sources" });
    await expect(summary).toContainText("(6)");
    await expect(summary).toContainText("Some sources may be out of date");
    await summary.click();
    const mix = answer.getByRole("group", { name: "Filter by source type" });
    const list = answer.locator(".plan-sources li");
    await expect(list).toHaveCount(6);
    await expect(answer).not.toContainText("Hidden record");
    const reports = mix.getByRole("button", { name: /Reported issue/ });
    const customers = mix.getByRole("button", { name: /Customer feedback/ });
    await expect(customers.locator("i")).toHaveAttribute("style", /width: 50%/);
    await customers.click();
    await expect(list).toHaveCount(3);
    await expect(answer.getByRole("status")).toHaveText("3 of 6 sources");
    await customers.press("ArrowDown");
    await expect(reports).toBeFocused();
    await expect(reports).toHaveAttribute("aria-pressed", "true");
    await expect(list).toHaveCount(2);
    const search = answer.getByLabel("Search these sources");
    await search.fill("unavailable");
    await expect(list).toHaveCount(1);
    await expect(list).toContainText("May be out of date");
    await search.press("Escape");
    await expect(list).toHaveCount(2);
    await search.press("Escape");
    await expect(list).toHaveCount(6);
    await expect(answer.getByRole("status")).toHaveText("Filter by type");
    await reports.click();
    await answer.getByRole("button", { name: "Show all", exact: true }).click();
    await expect(reports).toBeFocused();
    await expect(list).toHaveCount(6);
    expect(await answer.evaluate((node) => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(1);
    await search.press("Escape");
    await expect(summary).toBeFocused();
    await expect(list.first()).toBeHidden();
  });
}

test("The live trail reports each lookup once and waits for audited evidence before showing excerpts", async ({
  page,
}) => {
  const event = (id: number, name: string, data: object) =>
    `id: ${id}\nevent: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
  let release!: () => void;
  const pause = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/v1/expert/threads**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (path === "/v1/expert/threads") return route.fulfill({ status: 201, json: { id: thread } });
    if (path !== endpoint + "/messages") return route.abort();
    const contentType = "text/event-stream";
    if (!req.headers()["last-event-id"])
      return route.fulfill({
        contentType,
        body:
          event(1, "meta", { helperId: "orbit", threadId: thread }) +
          event(2, "plan_proposed", { checkpointId: "review", waiting: false }) +
          event(3, "tool_start", {
            callId: "a",
            label: "Check exports",
            sanitizedArgs: { q: "hidden input" },
          }) +
          event(4, "tool_result", {
            callId: "a",
            status: "ok",
            citationIds: ["ev_x", "ev_y", "ev_x"],
            citations: [{ excerpt: "hidden excerpt" }],
          }) +
          event(5, "tool_start", { callId: "b", label: "Compare periods" }) +
          event(6, "tool_result", { callId: "b", status: "timeout" }),
      });
    await pause;
    return route.fulfill({
      contentType,
      body:
        event(7, "text_delta", { delta: "Check failed exports." }) +
        event(8, "citation_audit", { citations: { first: citations.first } }) +
        event(9, "done", { messageId: "test" }),
    });
  });
  await page.goto("/overview?copilot=open");
  const composer = page.getByLabel("Ask product expert");
  await composer.fill("Check failed exports");
  await composer.press("Enter");
  const trail = page.getByRole("list", { name: "Workspace activity" });
  try {
    await expect(trail.getByRole("listitem")).toHaveCount(2);
    await expect(trail).toContainText("Check exports");
    await expect(trail).toContainText("2 records");
    await expect(trail).toContainText("Timed out");
    await expect(page.locator(".ps-transcript")).not.toContainText(/hidden input|hidden excerpt|ev_x/);
  } finally {
    release();
  }
  const answer = page.getByRole("region", { name: "Completed analysis" });
  await expect(answer).toBeVisible();
  await expect(trail).toHaveCount(0);
  await answer.locator("summary").filter({ hasText: "View sources" }).click();
  await expect(answer.locator(".plan-sources")).toContainText("Export stalls");
});
