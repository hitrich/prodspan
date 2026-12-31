import { describe, it, expect, afterAll, vi } from "vitest";
import { windowOf, cursorOf, decodeCursor, requireRole, ratePolicy, redis } from "./http";
import { selection } from "./signals";
import { coreApi } from "./app";
import { closeDb } from "@prodspan/db";

afterAll(async () => {
  redis?.disconnect();
  await closeDb();
  vi.unstubAllEnvs();
});

describe("HTTP contracts", () => {
  it("round trips typed keyset cursors", () => {
    const tuple = ["2026-11-04 13:54:11.100", "01950000-0000-7000-8000-000000000101"];
    expect(decodeCursor(cursorOf(tuple))).toEqual(tuple);
    expect(() => decodeCursor("not-a-cursor")).toThrow();
  });
  it("validates and bounds relative windows", () => {
    const { from, to } = windowOf({ from: "now-7d", to: "now" });
    expect(to - from).toBe(7 * 86400000);
    expect(() => windowOf({ from: "now-800d" })).toThrow();
    expect(() => windowOf({ from: "2025-01-01", to: "2024-01-01" })).toThrow();
  });
  it("passes window, workspace and filters as parameters", () => {
    const query = selection("workspace", { q: "surface:onboarding", from: "now-30d" });
    expect(query.where).not.toContain("onboarding");
    expect(query.where).toContain("is_deleted = 0");
    expect(query.params).toMatchObject({ pws: "workspace", p0: "onboarding" });
  });
  it("intersects PQL with a key surface allowlist and disables workspace-only rollups", () => {
    const actor = {
      workspace_id: "ws",
      user_id: "user",
      role: "engineer" as const,
      surface_allowlist: ["abc"],
    };
    const filter = selection(actor, { q: "type:friction OR type:feedback" });
    expect(filter.where).toContain(") AND surface_id IN {allowed:Array(UUID)}");
    expect(filter.params).toMatchObject({ allowed: ["abc"] });
    expect(selection(actor, {}).unfiltered).toBe(false);
  });
  it("rejects writes by viewers", () => {
    expect(() => requireRole({ user_id: "u", workspace_id: "w", role: "viewer" }, "engineer")).toThrow();
  });
  it("counts authenticated profile reads as queries without relaxing sign-in or unauthenticated limits", () => {
    const actor = { workspace_id: "ws", user_id: "user", role: "viewer" as const, demo: true };
    expect(ratePolicy("/v1/auth/me", actor)).toEqual(["query", 300]);
    expect(ratePolicy("/v1/auth/me")).toEqual(["auth", 20]);
    expect(ratePolicy("/v1/auth/login", actor)).toEqual(["auth", 20]);
    expect(ratePolicy("/v1/auth/register")).toEqual(["auth", 20]);
  });
  it("exposes stable route timing, RFC problem responses, and owner-only metrics", async () => {
    vi.stubEnv("PRODSPAN_DEMO", "true");
    vi.stubEnv("PRODSPAN_READ_ONLY", "false");
    const app = await coreApi();
    try {
      const health = await app.inject({ url: "/v1/health" });
      expect(health.headers["server-timing"]).toMatch(/^app;dur=\d+\.\d{2}$/);
      const missing = await app.inject({ url: "/v1/missing?id=secret" });
      expect(missing.statusCode).toBe(404);
      expect(missing.json().code).toBe("RESOURCE_NOT_FOUND");
      const metrics = await app.inject({ url: "/metrics" });
      expect(metrics.body).toContain(
        'prodspan_http_request_duration_seconds_count{route="/v1/health",status="200"} 1',
      );
      expect(metrics.body).not.toContain("secret");
      vi.stubEnv("PRODSPAN_READ_ONLY", "true");
      expect((await app.inject({ url: "/metrics" })).statusCode).toBe(403);
      expect((await app.inject({ url: "/v1/auth/register", method: "POST", payload: {} })).statusCode).toBe(
        403,
      );
    } finally {
      await app.close();
      vi.unstubAllEnvs();
    }
  });
  it("applies the appropriate budgets to webhook, preview, expert, and handoff requests", () => {
    expect(ratePolicy("/v1/integrations/slack/actions")).toEqual(["webhook", 600]);
    expect(ratePolicy("/v1/rules/preview")).toEqual(["query", 300]);
    expect(ratePolicy("/v1/expert/demo")).toEqual(["expert", 30]);
    expect(ratePolicy("/v1/ai/handoff")).toEqual(["mutations", 120]);
    expect(ratePolicy("/v1/ai/mutations", undefined, "GET")).toEqual(["query", 300]);
    expect(ratePolicy("/v1/ai/mutations", undefined, "POST")).toEqual(["mutations", 120]);
    expect(ratePolicy("/v1/ai/playbooks", undefined, "GET")).toEqual(["query", 300]);
  });
  it("fails closed without an explicit demo session", async () => {
    vi.stubEnv("PRODSPAN_DEMO", "false");
    const app = await coreApi();
    try {
      const result = await app.inject({ url: "/v1/overview/summary" });
      expect(result.statusCode).toBe(401);
      expect(result.headers["content-type"]).toContain("application/problem+json");
      expect(result.json().error.code).toBe("UNAUTHENTICATED");
      expect((await app.inject({ url: "/v1/health" })).json().status).toBe("ok");
      const spec = (await app.inject({ url: "/openapi.json" })).json();
      const members = spec.paths["/v1/workspaces/{id}/members/{user}"];
      expect(members.patch.operationId).toBe("patch_v1_workspaces_id_members_user");
      expect(members.delete.operationId).toBe("delete_v1_workspaces_id_members_user");
      expect(members.patch.requestBody.content["application/json"].schema.required).toEqual(["role"]);
      expect(members.delete.requestBody).toBeUndefined();
      expect(members.patch.responses["200"]).toBeDefined();
      expect(members.patch.responses["204"]).toBeUndefined();
      expect(members.delete.responses["204"]).toBeDefined();
      expect(spec.paths["/v1/auth/login"].post.security).toEqual([]);
      const capabilities = spec.paths["/v1/auth/options"].get;
      expect(capabilities.security).toEqual([]);
      expect(capabilities.responses["200"].content["application/json"].schema.$ref).toBe(
        "#/components/schemas/AuthOptions",
      );
      expect(spec.components.schemas.AuthOptions.required).toEqual(["signup", "oidc"]);
      vi.stubEnv("PRODSPAN_ALLOW_SIGNUP", "true");
      vi.stubEnv("PRODSPAN_OIDC_ISSUER", "");
      vi.stubEnv("PRODSPAN_READ_ONLY", "false");
      const options = await app.inject({ url: "/v1/auth/options" });
      expect(options.json()).toEqual({ signup: true, oidc: false });
      expect(options.headers["cache-control"]).toBe("no-store");
      vi.stubEnv("PRODSPAN_READ_ONLY", "true");
      expect((await app.inject({ url: "/v1/auth/options" })).json().signup).toBe(false);
      expect(spec.paths["/v1/ai/mutations"].post.responses["202"]).toBeDefined();
      expect(spec.paths["/v1/signals/explore"].get.parameters).toContainEqual(
        expect.objectContaining({ name: "q" }),
      );
    } finally {
      await app.close();
    }
  });
});
