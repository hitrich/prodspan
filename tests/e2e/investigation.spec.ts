import { test, expect } from "@playwright/test";
const issue = "01950000-0000-7000-8000-000000000101";
test("Pinned filters scope all overview queries and cannot contaminate the next summary", async ({
  request,
}) => {
  const requestJson = async (p: string, q = "") => {
    const res = await request.get("/v1/" + p, { params: { q, from: "now-7d", to: "now" } });
    expect(res.ok()).toBeTruthy();
    return await res.json();
  };
  const name = "overview/summary",
    surface = "surface:sso-enterprise";
  const total = await requestJson(name);
  expect(total.degraded).toBe(false);
  const cut = await requestJson(name, surface);
  expect(cut.signal_count).toBeGreaterThan(0);
  expect(cut.signal_count).toBeLessThan(total.signal_count);
  const surfaces = await requestJson("surfaces", surface);
  expect(surfaces).toHaveLength(1);
  expect(surfaces[0].signal_count).toBe(cut.signal_count);
  expect(
    (await requestJson("overview/attention-feed", surface)).every(
      (row: { surface_slug: string }) => row.surface_slug === "sso-enterprise",
    ),
  ).toBe(true);
  const missing = await requestJson(name, "surface:no-such-surface");
  expect(missing).toMatchObject({ signal_count: 0, arr_at_risk_usd: 0, degraded: false });
  expect((await requestJson(name)).signal_count).toBeGreaterThan(cut.signal_count);
});
test("Restore the evidence stage and originating grid from a deep link", async ({ page }) => {
  await page.goto(
    "/signals?from=now-30d&q=surface%3Asso-enterprise&drawer=issue:" +
      issue +
      "&tab=waterfall&step=qualitative_voice",
  );
  const stage = page.locator("#step-qualitative_voice");
  await expect(stage).toHaveAttribute("data-highlighted", "true");
  await stage.getByRole("button", { name: "Customer reports" }).click();
  await expect(stage.getByRole("button", { name: "Customer reports" })).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await stage.getByRole("button", { name: "Customer reports" }).click();
  await page.getByRole("button", { name: "Expand issue" }).click();
  await expect(page.getByRole("heading", { level: 1, name: /Enterprise SSO redirect/ })).toBeVisible();
  await page.reload();
  await expect(stage).toHaveAttribute("data-highlighted", "true");
  await page.getByRole("button", { name: "Back to results" }).click();
  await expect(page).toHaveURL(/signals\?/);
  await expect(stage).toBeVisible();
  expect(new URL(page.url()).searchParams.get("q")).toBe("surface:sso-enterprise");
});
test("Use comparative triage, resize a column, filter a cell and pause live scrolling", async ({ page }) => {
  await page.goto("/signals?mode=raw_signals&stack=severity&from=now-7d&compare=prev_period&triage=1");
  await expect(page.locator(".triage-items strong").first()).toBeVisible();
  await expect(page.locator(".prior-line")).toBeVisible();
  const legend = page.locator(".chart-key button").first();
  await legend.click();
  await expect(legend).toHaveAttribute("aria-pressed", "false");
  await page.getByRole("button", { name: "Collapse histogram" }).click();
  await expect(page.locator(".bars")).toBeHidden();
  const col = page.getByRole("separator", { name: "Resize Severity" });
  await col.press("ArrowRight");
  await expect(col).toHaveAttribute("aria-valuenow", "104");
  await page.reload();
  await expect(col).toHaveAttribute("aria-valuenow", "104");
  // The latest row can be the only event from a previous test's CSV import.
  // Use the high-volume SDK stream so live scrolling is possible after filtering.
  await page.locator('.virtual-row [data-field="source"]').filter({ hasText: /^SDK$/ }).first().click({
    button: "right",
  });
  await page.getByRole("button", { name: "Include", exact: true }).click();
  await expect(page).toHaveURL(/q=source%3Asdk/);
  await page.getByTitle("Start live updates").click();
  await expect(page.getByTitle("Pause live updates")).toBeVisible();
  const grid = page.getByRole("grid");
  await expect.poll(() => grid.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(240);
  await grid.evaluate((el) => {
    el.scrollTop = 240;
  });
  await expect(page).toHaveURL(/live=0/);
});
test("Keyboard range shorthand, workspace navigation and frozen URL", async ({ page }) => {
  await page.goto("/overview");
  await page.getByTitle("Time range (t)").click();
  await page.getByLabel("Relative time range").fill("6h");
  await page.getByLabel("Relative time range").press("Enter");
  await expect(page).toHaveURL(/from=now-6h/);
  await page.keyboard.press("Control+Shift+d");
  const link = page.getByRole("dialog").getByRole("textbox").first();
  await expect(link).toHaveValue(/from=\d{4}-\d\d-/);
  expect(new URL(await link.inputValue()).searchParams.get("live")).toBe("0");
});
test("Edit a translated query before committing and compare two surfaces", async ({ page }) => {
  await page.goto("/signals");
  await page.getByRole("button", { name: "Ask a question", exact: true }).click();
  const input = page.getByLabel("Ask in natural language");
  await input.fill("Show critical enterprise friction");
  await input.press("Enter");
  await expect(page.getByLabel("Suggested query")).toBeVisible();
  expect(new URL(page.url()).searchParams.has("q")).toBe(false);
  await page.getByLabel("Suggested query").fill("surface:sso-enterprise severity:critical");
  await page.getByRole("button", { name: "Apply query" }).click();
  await expect(page).toHaveURL(/q=surface%3Asso-enterprise/);
  await expect(page.getByRole("grid")).toContainText("SSO");
  await page.goto("/surfaces");
  await page.getByLabel("Compare Enterprise SSO").click();
  await page.getByLabel("Compare AI Copilot").click();
  await page.getByRole("button", { name: "Compare 2 of 2" }).click();
  await page.getByRole("button", { name: "Compare signals" }).click();
  await expect(page.getByRole("grid", { name: "Raw signals" })).toBeVisible();
  const search = new URL(page.url()).searchParams;
  expect(search.get("q")).toMatch(/surface:\(.* OR .*\)/);
  expect(search.get("triage")).toBe("1");
});

test.describe("Personal views and evidence writes", () => {
  test.skip(process.env.PRODSPAN_E2E_WRITES !== "acme-only", "Disposable Acme only");
  test.beforeEach(async ({ request }) => {
    const p = await (await request.get("/v1/auth/me")).json();
    expect(p).toMatchObject({
      demo: true,
      role: "owner",
      workspace_id: "01950000-0000-7000-8000-000000000001",
    });
    expect(p.read_only).toBeFalsy();
  });
  test("An explicit ask streams once and reopening the saved thread shows the answer", async ({
    page,
    request,
  }) => {
    await page.goto("/issues/" + issue);
    const sent: string[] = [];
    page.on("request", (r) => {
      if (r.method() === "POST" && r.url().endsWith("/messages")) sent.push(r.url());
    });
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => {
      const main = document.querySelector("main")!;
      main.dataset.streamCls = "0";
      const observer = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const shift = entry as PerformanceEntry & { hadRecentInput: boolean; value: number };
          if (!shift.hadRecentInput) {
            main.dataset.streamCls = String(Number(main.dataset.streamCls) + shift.value);
          }
        }
      });
      observer.observe({ type: "layout-shift" });
    });
    const issueTitle = await page.locator(".issue-title h1").innerText();
    await page.locator(".evidence-footer").getByRole("button", { name: "Ask expert" }).click();
    await expect(page).toHaveURL(/threadId=/);
    const answer = page.locator(".ps-turn .ps-incident").first();
    await expect(answer.getByRole("heading", { name: issueTitle })).toBeVisible({ timeout: 20000 });
    await expect(answer.getByRole("button", { name: "View playbook" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
    const id = new URL(page.url()).searchParams.get("threadId");
    const data = await (await request.get("/v1/expert/threads/" + id)).json();
    expect(data.messages.map((m: { role: string }) => m.role)).toEqual(["user", "assistant"]);
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
    );
    await expect(page.locator("main")).toHaveAttribute("data-stream-cls", "0");
    await page.reload();
    await expect(answer.getByRole("heading", { name: issueTitle })).toBeVisible();
    expect(sent).toHaveLength(1);
  });

  test("Save, edit, reopen, reset and delete a view", async ({ page }) => {
    const name = "Scoped report " + Date.now();
    await page.goto("/signals?mode=raw_signals&stack=severity&q=severity%3Ahigh");
    await page.getByRole("button", { name: "Save view" }).click();
    await page.getByLabel("View name").fill(name);
    await page.getByRole("dialog").getByRole("button", { name: "Save view" }).click();
    await expect(page.locator(".view-state")).toContainText(name);
    const id = new URL(page.url()).searchParams.get("view");
    await page.getByLabel("Stack histogram by").selectOption("signal_type");
    await page.getByRole("button", { name: "Update view" }).click();
    await expect(page.locator(".view-state")).not.toContainText("Modified");
    await page.goto("/signals?view=" + id);
    await expect(page).toHaveURL(/stack=signal_type/);
    await page.getByLabel("Stack histogram by").selectOption("severity");
    await page.locator(".view-state").getByRole("button", { name: "Reset" }).click();
    await expect(page.getByLabel("Stack histogram by")).toHaveValue("signal_type");
    await page.getByRole("button", { name: "Saved views" }).click();
    const remove = page.getByRole("button", { name: "Delete " + name });
    await remove.click();
    const confirmation = page.getByRole("dialog", { name: "Delete saved view?" });
    await expect(confirmation).toContainText(name);
    await page.keyboard.press("Escape");
    await expect(remove).toBeFocused();
    await remove.click();
    const receipt = page.waitForResponse(
      (r) => r.request().method() === "DELETE" && r.url().endsWith("/v1/views/" + id),
    );
    await confirmation.getByRole("button", { name: "Delete view", exact: true }).click();
    expect((await receipt).ok()).toBeTruthy();
    await expect(confirmation).toHaveCount(0);
    await expect(page.getByText(name, { exact: true })).toHaveCount(0);
  });
  test("The drawer exposes concurrent proposals and scopes the inbox to this record", async ({
    page,
    request,
    baseURL,
  }) => {
    const ids: string[] = [];
    for (const title of ["Review the checkout sign-in loop", "Restore checkout sign-in"]) {
      const response = await request.post("/v1/ai/mutations", {
        headers: { Origin: new URL(baseURL!).origin },
        data: {
          entity_type: "clustered_issue",
          entity_id: issue,
          patch_ops: [{ op: "replace", path: "/title", value: title }],
          rationale: "Keep the affected customer journey in the issue title",
        },
      });
      expect(response.status()).toBe(202);
      const change = await response.json();
      expect(change.status).toBe("proposed");
      ids.push(change.id);
    }
    await page.goto("/issues/" + issue);
    await expect(page.locator(".issue-title .ps-diff")).toHaveCount(2);
    await expect(page.locator(".issue-title")).toContainText("Classify as authentication");
    const list = page.waitForResponse(
      (r) =>
        r.url().includes("/v1/ai/mutations?") &&
        new URL(r.url()).searchParams.get("target_entity_id") === issue &&
        new URL(r.url()).searchParams.get("status") === "proposed",
    );
    await page.getByRole("button", { name: "Review all issue proposals" }).click();
    await expect(page).toHaveURL(new RegExp("/ai/inbox.*target=" + issue));
    const items = await (await list).json();
    expect(items.map((row: { id: string }) => row.id)).toEqual(expect.arrayContaining(ids));
    expect(items.every((row: { target_entity_id: string }) => row.target_entity_id === issue)).toBe(true);
    await page.getByRole("button", { name: "This record only · Clear" }).click();
    await expect(page).not.toHaveURL(/target=/);
  });

  test("Link real evidence records to an issue, edit it and retrieve the assignment", async ({
    page,
    request,
  }) => {
    const ref = "TEST-" + Date.now();
    await page.goto("/issues/" + issue + "?tab=traces");
    await page.getByRole("button", { name: "Link external ticket" }).click();
    await page.getByLabel("Ticket ID").fill(ref);
    await page.getByLabel("Ticket URL").fill("https://example.org/tickets/" + ref);
    await page.getByRole("button", { name: "Link ticket", exact: true }).click();
    await expect(page.getByRole("link", { name: new RegExp(ref) })).toHaveAttribute(
      "href",
      "https://example.org/tickets/" + ref,
    );
    await page.getByRole("button", { name: "Details", exact: true }).click();
    await page.getByRole("button", { name: "Edit issue" }).click();
    await page.getByLabel("Assigned to").selectOption({ index: 1 });
    const owner = await page.getByLabel("Assigned to").inputValue();
    await page.getByRole("button", { name: "Save changes", exact: true }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    const item = await (await request.get("/v1/issues/" + issue)).json();
    expect(item.assignee_user_id).toBe(owner);
  });
});
