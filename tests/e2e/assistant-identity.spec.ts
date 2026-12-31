import { expect, type Page, test } from "@playwright/test";
import { crew, type Id } from "../../apps/web/src/helpers/crew";

test.skip(process.env.PRODSPAN_ACCOUNT_TEST === "isolated", "Requires the seeded workspace");

const lens = "discovery_coach";
const assistant = (page: Page) => page.locator(".ps-lens .expert-helper");
const reply = (page: Page, id: Id) => page.locator(`.ps-transcript .ps-turn[data-helper-id=${id}]`);

async function choose(page: Page, id: Id, action = "Draft question") {
  const dialog = page.getByRole("dialog", { name: "AI helpers" });
  await dialog.getByRole("radio", { name: new RegExp("^" + crew[id].name + " ") }).click();
  await dialog.getByRole("button", { name: action }).click();
  await expect(assistant(page).locator(".helper-figure")).toHaveAttribute("data-figure", id);
}

function frame(seq: number, event: string, data: object) {
  return `id: ${seq}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

test.describe("Small-screen handoff", () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, reducedMotion: "reduce" });

  test("Chat changes the specialist without sending or replacing a draft", async ({ page }) => {
    const writes: string[] = [];
    await page.route("**/v1/expert/**", (route) => {
      const request = route.request();
      if (request.method() === "GET") return route.continue();
      writes.push(request.url());
      return route.abort();
    });
    await page.goto("/overview");
    const editor = page.getByLabel("Ask product expert");
    const lensControl = page.getByRole("combobox", { name: "Expert lens" });
    const picker = page.getByRole("dialog", { name: "AI helpers" });
    const draft = "Is the export problem tied to a release?\nKeep the current cohort.";
    await page.getByRole("button", { name: "AI helpers", exact: true }).tap();
    for (const id of ["scout", "bloom"] as const) {
      const member = crew[id];
      if (id === "bloom") await assistant(page).tap();
      await picker.getByRole("radio", { name: new RegExp("^" + member.name + " ") }).tap();
      await expect(picker).toBeVisible();
      expect(await picker.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
      await picker.getByRole("button", { name: "Chat with " + member.name }).tap();
      await expect(lensControl).toHaveAttribute("value", lens);
      await expect(page.locator(".ps-helper-opening")).toHaveText(member.opening);
      await expect(editor).toHaveValue(id === "scout" ? "" : draft);
      if (id === "scout") await editor.fill(draft);
    }
    expect(writes).toEqual([]);
  });
});

test("Two specialists sharing one lens keep their own replies across reconnect and reload", async ({
  page,
}) => {
  const thread = "01950000-0000-7000-8000-000000000811";
  const answer = {
    bloom: "Explore what made the last checkout difficult.",
    val: "Start with the customers who described a failed payment.",
  };
  const messages: object[] = [];
  const sends: { body: { helper_id: keyof typeof answer }; key?: string; last?: string }[] = [];
  let created = 0;
  // Keep all conversation writes in this browser. Interrupt Bloom's first response
  // after its meta event to exercise the real stream parser and resume path.
  await page.route("**/v1/expert/threads**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (req.method() === "GET") {
      const row = { id: thread, title: "Checkout", lens, helper_id: "val" };
      return route.fulfill({ json: path.endsWith(thread) ? { ...row, messages } : [row] });
    }
    if (path === "/v1/expert/threads") {
      created++;
      return route.fulfill({ status: 201, json: { id: thread, lens } });
    }
    if (path !== "/v1/expert/threads/" + thread + "/messages") return route.abort();
    const body = req.postDataJSON();
    const id: keyof typeof answer = body.helper_id;
    const headers = req.headers();
    sends.push({ body, key: headers["idempotency-key"], last: headers["last-event-id"] });
    const meta = frame(1, "meta", { helperId: id, lens, threadId: thread });
    const contentType = "text/event-stream";
    if (sends.length === 1) return route.fulfill({ contentType, body: meta });
    messages.push(
      { role: "user", content_markdown: body.content },
      { role: "assistant", helper_id: id, lens, content_markdown: answer[id] },
    );
    const text = frame(2, "text_delta", { blockId: "answer", delta: answer[id] });
    const done = frame(3, "done", { messageId: "reply-" + id });
    return route.fulfill({ contentType, body: (sends.length === 2 ? "" : meta) + text + done });
  });

  await page.goto("/overview?q=surface%3Acheckout-billing");
  const editor = page.getByLabel("Ask product expert");
  await page.getByRole("button", { name: "AI helpers", exact: true }).click();
  await choose(page, "bloom");
  await expect(editor).toHaveValue(crew.bloom.question);
  expect(created).toBe(0);
  expect(sends).toHaveLength(0);
  await editor.press("Enter");
  await expect(reply(page, "bloom").locator(".ps-speaker")).toContainText("Bloom");
  await expect(reply(page, "bloom")).toContainText(answer.bloom);
  expect(sends).toHaveLength(2);
  expect(sends[0]?.body).toMatchObject({
    helper_id: "bloom",
    lens,
    content: crew.bloom.question,
    screen_context: { route: "/overview", pql_query: "surface:checkout-billing" },
  });
  expect(sends[0]?.key).toBeTruthy();
  expect(sends[1]).toEqual({ ...sends[0], last: "1" });

  await assistant(page).click();
  await choose(page, "val");
  await expect(editor).toHaveValue(crew.val.question);
  expect(sends).toHaveLength(2);
  await editor.press("Enter");
  await expect(reply(page, "val")).toContainText(answer.val);
  expect(sends[2]?.body).toMatchObject({ helper_id: "val", lens, content: crew.val.question });
  expect(sends[2]?.key).not.toBe(sends[0]?.key);
  expect(created).toBe(1);

  const checkAuthors = async () => {
    await expect(page.locator(".ps-transcript .ps-speaker")).toHaveCount(2);
    for (const id of ["bloom", "val"] as const) {
      await expect(reply(page, id).locator(".ps-speaker")).toContainText(crew[id].name);
      await expect(reply(page, id)).toContainText(answer[id]);
    }
  };
  await checkAuthors();
  await expect(page).toHaveURL(new RegExp("threadId=" + thread));
  await page.reload();
  await checkAuthors();
  await expect(assistant(page).locator(".helper-figure")).toHaveAttribute("data-figure", "val");
  expect(sends).toHaveLength(3);
});

test("Read-only samples follow the helper, even when the lens stays the same", async ({ page }) => {
  const writes: string[] = [];
  await page.route("**/v1/auth/me", async (route) => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...(await response.json()), role: "viewer", read_only: true } });
  });
  await page.route("**/v1/expert/**", (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() !== "GET") {
      writes.push(url.pathname);
      return route.abort();
    }
    if (url.pathname !== "/v1/expert/demo") return route.continue();
    const helper = url.searchParams.get("helper_id");
    return route.fulfill({
      json: {
        role: "assistant",
        lens,
        helper_id: helper,
        content_markdown: "Sample from " + helper + " using " + url.searchParams.get("lens"),
      },
    });
  });
  await page.goto("/overview");
  await page.getByRole("button", { name: "AI helpers", exact: true }).click();
  for (const id of ["scout", "bloom"] as const) {
    if (id === "bloom") await assistant(page).click();
    await choose(page, id, "View sample");
    await expect(reply(page, id).locator(".ps-speaker")).toContainText(crew[id].name);
    await expect(reply(page, id)).toContainText("Sample from " + id + " using " + lens);
    await expect(page.getByLabel("Ask product expert")).toHaveCount(0);
  }
  expect(writes).toEqual([]);
});

test("The live workspace remembers an introduction and a grounded reply from a second specialist", async ({
  page,
  request,
}) => {
  test.skip(process.env.PRODSPAN_E2E_WRITES !== "acme-only", "Creates a disposable expert thread");
  expect(await (await request.get("/v1/auth/me")).json()).toMatchObject({
    demo: true,
    role: "owner",
    workspace_id: "01950000-0000-7000-8000-000000000001",
  });
  const editor = page.getByLabel("Ask product expert");
  await page.goto("/overview");
  await page.getByRole("button", { name: "AI helpers", exact: true }).click();
  await choose(page, "scout", "Chat with Scout");
  await editor.fill("Hi Scout, what can you help me with?");
  await editor.press("Enter");
  await expect(reply(page, "scout")).toContainText("I’m Scout.");
  await expect(reply(page, "scout").locator(".ps-card")).toHaveCount(0);
  await expect(editor).toBeEnabled();
  await assistant(page).click();
  await choose(page, "orbit");
  await editor.press("Enter");
  await expect(reply(page, "orbit").locator(".ps-card")).toBeVisible({ timeout: 20000 });
  await expect(editor).toBeEnabled();
  await page.reload();
  await expect(reply(page, "scout")).toContainText("I’m Scout.");
  await expect(reply(page, "scout").locator(".ps-card")).toHaveCount(0);
  await expect(reply(page, "orbit").locator(".ps-card")).toBeVisible();
  await expect(assistant(page).locator(".helper-figure")).toHaveAttribute("data-figure", "orbit");
  const answer = reply(page, "orbit");
  const source = answer.locator("summary").filter({ hasText: "View sources" });
  const list = answer.locator(".plan-sources");
  await expect(list).toBeHidden();
  await source.click();
  await expect(list.getByRole("listitem").first()).toBeVisible();
  expect(await list.innerText()).not.toMatch(/\bev_\w+/i);
  await source.click();
  await expect(list).toBeHidden();
  await expect(source).toBeFocused();
});

test("Owners can reach model setup directly from a chat with no connections", async ({ page, request }) => {
  const session = await (await request.get("/v1/auth/me")).json();
  test.skip(session.read_only || session.role !== "owner", "Uses a writable owner workspace");
  await page.route("**/v1/ai/connections", (route) => route.fulfill({ json: [] }));
  await page.goto("/overview?copilot=open");
  await page.getByRole("button", { name: "Connect model", exact: true }).click();
  await expect(page).toHaveURL(/settings\/ai\?setup=assistant/);
  await expect(
    page.locator(".ps-ai-panel").getByRole("button", { name: "Ollama", exact: true }),
  ).toBeVisible();
  await expect(page.getByLabel("Ask product expert")).toHaveCount(0);
});
