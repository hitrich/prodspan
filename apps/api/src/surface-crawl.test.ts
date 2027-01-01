import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { EgressError } from "@prodspan/security/ssrf";
import type { ProductWebsiteSnapshot } from "@prodspan/comp-intel";
import type { Principal } from "@prodspan/domain";
import { closeDb, withWorkspace } from "@prodspan/db";
import { coreApi } from "./app";
import { allowedChanges, persist } from "./entities";
import { ratePolicy, redis } from "./http";
import { crawlSurface, productRoutes } from "./product";

afterAll(async () => {
  redis?.disconnect();
  await closeDb();
  vi.unstubAllEnvs();
});

const sampleSnapshot: ProductWebsiteSnapshot = {
  schema_version: "site_index/v1",
  origin: "https://acme.example",
  entry_url: "https://acme.example",
  crawled_at: "2027-01-01T12:00:00.000Z",
  site_title: "Acme App",
  meta_description: "Ship products faster.",
  value_proposition: "Ship products faster.",
  headings: ["Ship products faster"],
  ctas: ["Get Started"],
  pricing_cues: ["Pro $49/mo"],
  key_routes: [{ path: "/", label: "Acme App", kind: "home" }],
  summary_excerpt: "[HOME /] Acme App\nShip products faster.",
  pages_crawled: 1,
  pages_skipped: 0,
  injection_patterns_stripped: 0,
  pages: [
    {
      url: "https://acme.example",
      path: "/",
      kind: "home",
      title: "Acme App",
      meta_description: "Ship products faster.",
      headings: ["Ship products faster"],
      ctas: ["Get Started"],
      pricing_cues: ["Pro $49/mo"],
      text_excerpt: "Ship products faster.",
      status: 200,
      content_sha256: "a".repeat(64),
    },
  ],
};

describe("Product Surface website URL & crawl contract", () => {
  it("rate limits POST /v1/surfaces/:id/crawl strictly at 10 req/min", () => {
    expect(ratePolicy("/v1/surfaces/:id/crawl")).toEqual(["crawl", 10]);
  });

  it("strips website_snapshot and website_crawled_at from allowedChanges while keeping website_url", () => {
    const filtered = allowedChanges("product_surface", {
      name: "Core App",
      website_url: "https://acme.example",
      website_snapshot: { forged: true },
      website_crawled_at: "2027-01-01T00:00:00.000Z",
    });
    expect(filtered).toEqual({
      name: "Core App",
      website_url: "https://acme.example",
    });
  });

  it("validates website_url on persist and clears stale snapshot when website_url changes or clears", async () => {
    const actor: Principal = { workspace_id: randomUUID(), user_id: randomUUID(), role: "product_lead" };
    const surfaceId = randomUUID();
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const mockDb = {
      query: async (sql: string, params: unknown[] = []) => {
        queries.push({ sql, params });
        if (sql.includes("RETURNING to_jsonb(t) AS data")) {
          const patch = JSON.parse(String(params[0]));
          return {
            rowCount: 1,
            rows: [{ data: { id: surfaceId, name: "Core", ...patch } }],
          };
        }
        return { rowCount: 1, rows: [] };
      },
    } as unknown as Parameters<typeof persist>[0];

    // Rejects HTTP and private IPs
    await expect(
      persist(mockDb, actor, "product_surface", null, {
        name: "Core",
        slug: "core",
        website_url: "http://acme.example",
      }),
    ).rejects.toThrow(EgressError);

    await expect(
      persist(mockDb, actor, "product_surface", null, {
        name: "Core",
        slug: "core",
        website_url: "https://169.254.169.254/latest",
      }),
    ).rejects.toThrow(EgressError);

    // Normalizes HTTPS URL and strips query/hash, ignores forged website_snapshot
    const created = await persist(mockDb, actor, "product_surface", null, {
      name: "Core",
      slug: "core",
      website_url: "https://Acme.Example/app/?token=secret#frag",
      website_snapshot: { hacked: true },
      website_crawled_at: "2027-01-01T00:00:00.000Z",
    });
    expect(created.website_url).toBe("https://acme.example/app");
    expect(created.website_snapshot).toBeUndefined();

    // Changing website_url clears stale website_snapshot and website_crawled_at
    const updated = await persist(
      mockDb,
      actor,
      "product_surface",
      {
        id: surfaceId,
        website_url: "https://acme.example/app",
        website_snapshot: sampleSnapshot,
        website_crawled_at: "2027-01-01T12:00:00.000Z",
      },
      { website_url: "https://new.example" },
    );
    expect(updated.website_url).toBe("https://new.example");
    expect(updated.website_snapshot).toBeNull();
    expect(updated.website_crawled_at).toBeNull();

    // Clearing website_url with "" normalizes to null and clears snapshot
    const cleared = await persist(
      mockDb,
      actor,
      "product_surface",
      {
        id: surfaceId,
        website_url: "https://new.example",
        website_snapshot: sampleSnapshot,
        website_crawled_at: "2027-01-01T12:00:00.000Z",
      },
      { website_url: "" },
    );
    expect(cleared.website_url).toBeNull();
    expect(cleared.website_snapshot).toBeNull();
    expect(cleared.website_crawled_at).toBeNull();
  });

  it("enforces interactive session, non-demo, and RBAC gates on crawlSurface", async () => {
    const ws = randomUUID();
    const userId = randomUUID();
    const surfaceId = randomUUID();
    const fakeIndexer = vi.fn(async () => sampleSnapshot);

    // Rejects API key
    await expect(
      crawlSurface(
        { workspace_id: ws, user_id: userId, role: "owner", api_key_id: randomUUID() },
        surfaceId,
        {},
        { indexer: fakeIndexer },
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: "SESSION_REQUIRED" });

    // Rejects paired agent
    await expect(
      crawlSurface(
        { workspace_id: ws, user_id: userId, role: "owner", agent_id: randomUUID() },
        surfaceId,
        {},
        { indexer: fakeIndexer },
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: "SESSION_REQUIRED" });

    // Rejects demo mode
    await expect(
      crawlSurface(
        { workspace_id: ws, user_id: userId, role: "owner", demo: true },
        surfaceId,
        {},
        { indexer: fakeIndexer },
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: "DEMO_MODE" });

    // Rejects viewer
    await expect(
      crawlSurface(
        { workspace_id: ws, user_id: userId, role: "viewer" },
        surfaceId,
        {},
        { indexer: fakeIndexer },
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN_ROLE" });

    expect(fakeIndexer).not.toHaveBeenCalled();
  });

  it("allows engineer to refresh existing URL, blocks engineer from overriding to a new URL, and allows product_lead to override and persist snapshot", async () => {
    const ws = randomUUID();
    const userId = randomUUID();
    const surfaceId = randomUUID();
    let storedSurface: Record<string, unknown> = {
      id: surfaceId,
      name: "Core App",
      slug: "core-app",
      website_url: "https://acme.example",
      website_snapshot: null,
      website_crawled_at: null,
    };
    const auditActions: string[] = [];

    const mockWithWorkspace = (async (
      _ws: string,
      fn: (db: { query: (sql: unknown, params?: unknown[]) => Promise<unknown> }) => Promise<unknown>,
    ) =>
      fn({
        query: async (sql: unknown, params: unknown[] = []) => {
          const text = String(sql);
          if (text.includes("SELECT to_jsonb(t) AS data FROM product_surfaces")) {
            return { rowCount: 1, rows: [{ data: storedSurface }] };
          }
          if (text.includes("UPDATE product_surfaces") && text.includes("SET website_url=$2")) {
            storedSurface = {
              ...storedSurface,
              website_url: params[1],
              website_snapshot: JSON.parse(String(params[2])),
              website_crawled_at: params[3],
            };
            return { rowCount: 1, rows: [{ data: storedSurface }] };
          }
          if (text.includes("INSERT INTO audit_logs")) {
            auditActions.push(String(params[5]));
            return { rowCount: 1, rows: [] };
          }
          return { rowCount: 0, rows: [] };
        },
      })) as unknown as typeof withWorkspace;

    const fakeIndexer = vi.fn(async (url: string) => ({
      ...sampleSnapshot,
      entry_url: url,
      origin: new URL(url).origin,
    }));

    // Engineer CAN refresh existing surface website_url
    const refreshed = await crawlSurface(
      { workspace_id: ws, user_id: userId, role: "engineer" },
      surfaceId,
      {},
      { indexer: fakeIndexer, withWorkspaceFn: mockWithWorkspace },
    );
    expect(refreshed.surface.website_url).toBe("https://acme.example");
    expect(refreshed.snapshot.site_title).toBe("Acme App");
    expect(auditActions).toContain("product_surface.crawled");

    // Engineer CANNOT pass a different { url } override (RBAC escalation blocked!)
    await expect(
      crawlSurface(
        { workspace_id: ws, user_id: userId, role: "engineer" },
        surfaceId,
        { url: "https://other.example" },
        { indexer: fakeIndexer, withWorkspaceFn: mockWithWorkspace },
      ),
    ).rejects.toMatchObject({ statusCode: 403, code: "FORBIDDEN_ROLE" });

    // Product lead CAN override { url } with valid HTTPS URL
    const overridden = await crawlSurface(
      { workspace_id: ws, user_id: userId, role: "product_lead" },
      surfaceId,
      { url: "https://other.example/app?token=secret#frag" },
      { indexer: fakeIndexer, withWorkspaceFn: mockWithWorkspace },
    );
    expect(overridden.surface.website_url).toBe("https://other.example/app");
    expect(overridden.snapshot.entry_url).toBe("https://other.example/app");

    // Rejects SSRF override even for owner
    await expect(
      crawlSurface(
        { workspace_id: ws, user_id: userId, role: "owner" },
        surfaceId,
        { url: "http://169.254.169.254/latest/meta-data/" },
        { indexer: fakeIndexer, withWorkspaceFn: mockWithWorkspace },
      ),
    ).rejects.toThrow(EgressError);

    // Rejects when surface has no website_url and no override provided
    storedSurface = { ...storedSurface, website_url: null };
    await expect(
      crawlSurface(
        { workspace_id: ws, user_id: userId, role: "product_lead" },
        surfaceId,
        {},
        { indexer: fakeIndexer, withWorkspaceFn: mockWithWorkspace },
      ),
    ).rejects.toMatchObject({ statusCode: 422, code: "MISSING_WEBSITE_URL" });
  });

  it("documents /v1/surfaces/{id}/crawl and website_url in OpenAPI", async () => {
    vi.stubEnv("PRODSPAN_DEMO", "false");
    const app = await coreApi();
    productRoutes(app);
    try {
      const spec = (await app.inject({ url: "/openapi.json" })).json();
      expect(spec.paths["/v1/surfaces/{id}/crawl"]?.post).toBeDefined();
      expect(spec.components.schemas.product_surface.properties.website_url).toBeDefined();
      expect(spec.components.schemas.product_surface.properties.website_snapshot).toBeUndefined();
    } finally {
      await app.close();
    }
  });
});
