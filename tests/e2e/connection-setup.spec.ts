import { expect, test } from "@playwright/test";

test.describe("Guided AI connections", () => {
  test.skip(process.env.PRODSPAN_ACCOUNT_TEST === "isolated", "Uses an existing workspace");

  test("A saved connection can be repaired and routed without overwriting other capabilities", async ({
    page,
    request,
  }) => {
    const session = await (await request.get("/v1/auth/me")).json();
    test.skip(session.read_only || session.role !== "owner", "Requires owner access");
    const model = {
      id: "local",
      name: "Ollama",
      connection_kind: "local_openai_compat",
      provider_or_agent: "ollama",
      default_model_id: "local-chat",
      endpoint_url: "http://localhost:11434/v1",
      status: "disconnected",
      created_by: session.user.id,
    };
    const writes: string[] = [];
    let probe = 0;
    await page.route("**/v1/ai/connections**", (route) => {
      const req = route.request();
      if (req.method() === "GET") return route.fulfill({ json: writes.length ? [model] : [] });
      if (req.url().endsWith("/local/test")) {
        const reachable = ++probe > 1;
        model.status = reachable ? "connected" : "error";
        return route.fulfill({
          json: { reachable, latency_ms: 11, models: reachable ? ["local-chat"] : [] },
        });
      }
      writes.push(req.method());
      return route.fulfill({ json: model });
    });
    const other = { primary_connection_id: "existing", fallback_connection_ids: [], max_latency_ms: 19000 };
    let routes = {
      signal_clustering: other,
      deep_product_strategy: {
        primary_connection_id: null,
        fallback_connection_ids: [],
        allow_cloud_fallback: false,
      },
    };
    await page.route("**/v1/ai/routing", (route) => {
      if (route.request().method() === "PUT") routes = route.request().postDataJSON().capability_routes;
      return route.fulfill({ json: { capability_routes: routes } });
    });
    const sends: string[] = [];
    await page.route("**/v1/expert/threads**", (route) => {
      if (route.request().method() === "POST") sends.push(route.request().url());
      return route.fulfill({ json: [] });
    });
    await page.goto("/settings/ai?setup=assistant");
    const panel = page.locator(".ps-ai-panel");
    await panel.getByRole("button", { name: "OpenAI", exact: true }).click();
    await panel.locator("[name=key]").fill("temporary-test-value");
    await panel.getByRole("button", { name: "Choose provider" }).click();
    await panel.getByRole("button", { name: "Ollama", exact: true }).click();
    await expect(panel.locator("[name=key]")).toHaveValue("");
    await panel.locator("[name=endpoint]").fill(model.endpoint_url);
    await panel.locator("[name=model]").fill(model.default_model_id);
    const save = panel.getByRole("button", { name: "Save and test" });
    await save.click();
    await expect(panel.getByRole("alert")).toContainText("Start the model server");
    const bloom = page.locator('.ps-ai-rail [data-figure="bloom"]');
    await expect(bloom).toHaveAttribute("data-mood", "trouble");
    await panel.getByRole("button", { name: "Edit connection" }).click();
    await expect(bloom).not.toHaveAttribute("data-mood");
    await expect(panel.locator("[name=model]")).toHaveValue(model.default_model_id);
    await save.click();
    await expect(bloom).toHaveAttribute("data-mood", "answered");
    await panel.getByRole("button", { name: "Use for product strategy" }).click();
    await panel.getByRole("button", { name: "Preview a question" }).click();
    await expect(page.getByLabel("Ask product expert")).toHaveValue(/Which unmet need/);
    expect(writes).toEqual(["POST", "PATCH"]);
    expect(routes.signal_clustering).toEqual(other);
    expect(routes.deep_product_strategy).toMatchObject({
      primary_connection_id: model.id,
      allow_cloud_fallback: false,
    });
    expect(sends).toEqual([]);
  });

  test("Pairing waits for a heartbeat and opens a review before dispatch", async ({ page, request }) => {
    const session = await (await request.get("/v1/auth/me")).json();
    test.skip(session.read_only || session.role === "viewer", "Requires write access");
    await page.setViewportSize({ width: 320, height: 800 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    const device = {
      id: "bridge",
      name: "Codex on Mac",
      connection_kind: "cli_agent_bridge",
      provider_or_agent: "codex_cli",
      created_by: session.user.id,
      status: "disconnected",
    };
    const approvals: unknown[] = [];
    let probes = 0;
    let sends = 0;
    await page.route("**/v1/ai/bridge/confirm", (route) => {
      approvals.push(route.request().postDataJSON());
      if (approvals.length === 1) return route.fulfill({ status: 422, json: { detail: "agent mismatch" } });
      return route.fulfill({ json: device });
    });
    await page.route("**/v1/ai/connections**", (route) => {
      if (route.request().method() === "GET")
        return route.fulfill({ json: approvals.length > 1 ? [device] : [] });
      probes++;
      return route.fulfill({
        json: { reachable: device.status === "connected", latency_ms: 1, models: ["codex_cli"] },
      });
    });
    await page.route("**/v1/gtm/blueprints", (route) =>
      route.fulfill({ json: [{ id: "launch", status: "draft", title: "New editor" }] }),
    );
    await page.route("**/v1/ai/playbooks", (route) =>
      route.fulfill({ json: { id: "book", title: "Review video exports" } }),
    );
    await page.route("**/v1/ai/handoff**", (route) => {
      sends++;
      return route.abort();
    });
    await page.goto("/settings/ai?setup=agent");
    const panel = page.locator(".ps-ai-panel");
    await panel.getByRole("button", { name: "Codex CLI", exact: true }).click();
    await panel.getByRole("combobox", { name: "Terminal" }).selectOption("powershell");
    await panel.getByText("Bridge options").click();
    await panel.getByLabel(/Pair for this session/).check();
    const command = panel.locator(".ps-code code");
    await expect(command).toContainText("--agent codex_cli");
    await expect(command).toContainText("--cwd (Get-Location).Path --pair --ephemeral");
    expect(await panel.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    const approve = panel.getByRole("button", { name: "Approve device" });
    await expect(approve).toBeDisabled();
    await panel.getByLabel("Device code").fill("abcd-1234");
    await approve.click();
    await expect(panel.getByRole("alert")).toContainText("different agent");
    await panel.getByLabel("Device code").fill("deadbeef");
    await approve.click();
    await expect(panel.getByRole("status").filter({ hasText: "Device approved" })).toBeVisible();
    const forge = page.locator('.ps-ai-rail [data-figure="forge"]');
    await expect(forge).toHaveAttribute("data-mood", "thinking");
    await expect(forge).toHaveAttribute("data-animate", "false");
    expect(approvals[1]).toEqual({ user_code: "DEAD-BEEF", expected_agent: "codex_cli" });
    expect(probes).toBe(0);
    device.status = "connected";
    await expect(forge).toHaveAttribute("data-mood", "answered");
    await expect(forge).not.toHaveAttribute("data-reaction");
    await panel.getByRole("button", { name: "Review agent plan" }).click();
    const review = page.getByRole("dialog", { name: "Send plan to a connected agent" });
    await expect(review).toContainText("Review video exports");
    await expect(review.getByRole("combobox", { name: "Connected agent" })).toHaveValue("bridge");
    await review.getByRole("button", { name: "Cancel" }).click();
    expect(probes).toBe(1);
    expect(sends).toBe(0);
  });
});
