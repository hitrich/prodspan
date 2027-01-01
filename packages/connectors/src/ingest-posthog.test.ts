import { randomBytes, randomUUID } from "node:crypto";
import type { ApiHooks, Principal } from "@prodspan/domain";
import { decrypt, encrypt } from "@prodspan/security";
import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { registerIngest } from "./ingest.js";

const mockQuery = vi.fn();
vi.mock("@prodspan/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@prodspan/db")>();
  return {
    ...actual,
    withWorkspace: async <T>(
      _ws: string,
      fn: (db: { query: typeof mockQuery }) => Promise<T>,
    ): Promise<T> => fn({ query: mockQuery }),
  };
});

beforeEach(() => {
  mockQuery.mockReset();
  vi.stubEnv("PRODSPAN_VAULT_KEY", randomBytes(32).toString("base64"));
  vi.stubEnv("PRODSPAN_VAULT_KEY_ID", "v1");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function buildApp(role: Principal["role"] = "owner") {
  const ws = randomUUID();
  const userId = randomUUID();
  const app = Fastify();
  const hooks: ApiHooks = {
    auth: () => ({ workspace_id: ws, user_id: userId, role }),
    audit: async () => undefined,
    encrypt,
    decrypt,
    propose: async () => ({}),
  };
  registerIngest(app, hooks);
  await app.ready();
  return { app, ws };
}

describe("PostHog connector config validation and detected_origin preservation in ingest routes", () => {
  it("accepts valid PostHog events + include_pageviews, strips client-sent detected_origin, and rejects SQLi events", async () => {
    const { app } = await buildApp();
    try {
      const connectorId = randomUUID();
      mockQuery.mockImplementation(async (sql: string, params: unknown[]) => {
        if (sql.includes("INSERT INTO connectors")) {
          return {
            rows: [
              {
                id: connectorId,
                provider: "posthog",
                name: "Prod PostHog",
                status: "active",
                config: params[3],
                last_synced_at: null,
                consecutive_failures: 0,
                last_error: null,
                created_at: new Date().toISOString(),
                last_webhook_at: null,
                last_webhook_accepted: 0,
                encrypted_credentials: params[4],
                has_credentials: true,
              },
            ],
          };
        }
        return { rows: [], rowCount: 0 };
      });

      const okRes = await app.inject({
        method: "POST",
        url: "/v1/connectors",
        payload: {
          name: "Prod PostHog",
          provider: "posthog",
          credentials: "phx_test_token",
          config: {
            project_id: "12345",
            region: "us",
            events: ["checkout_started", "$exception", "$survey sent"],
            include_pageviews: false,
            // Client-forged detected_origin MUST be stripped by Zod!
            detected_origin: "https://evil.example",
          },
        },
      });
      expect(okRes.statusCode).toBe(201);
      const created = okRes.json();
      expect(created.config.events).toEqual(["checkout_started", "$exception", "$survey sent"]);
      expect(created.config.include_pageviews).toBe(false);
      expect(created.config.detected_origin).toBeUndefined();

      // Rejects SQL injection in events
      const sqliRes = await app.inject({
        method: "POST",
        url: "/v1/connectors",
        payload: {
          name: "Bad PostHog",
          provider: "posthog",
          credentials: "phx_test_token",
          config: {
            project_id: "12345",
            events: ["checkout' OR '1'='1"],
          },
        },
      });
      expect(sqliRes.statusCode).toBeGreaterThanOrEqual(400);

      // Rejects > 25 events
      const tooManyRes = await app.inject({
        method: "POST",
        url: "/v1/connectors",
        payload: {
          name: "Too Many",
          provider: "posthog",
          credentials: "phx_test_token",
          config: {
            project_id: "12345",
            events: Array.from({ length: 26 }, (_, i) => `evt_${i}`),
          },
        },
      });
      expect(tooManyRes.statusCode).toBeGreaterThanOrEqual(400);

      // PATCH /v1/connectors/:id excludes 'detected_origin' from sameTarget and preserves DB detected_origin
      let patchSql = "";
      let patchParams: unknown[] = [];
      mockQuery.mockImplementation(async (sql: string, params: unknown[]) => {
        if (sql.includes("UPDATE connectors SET name=")) {
          patchSql = sql;
          patchParams = params;
          return {
            rows: [
              {
                id: connectorId,
                provider: "posthog",
                name: "Prod PostHog",
                status: "active",
                config: { ...(params[3] as Record<string, unknown>), detected_origin: "https://app.acme.com" },
                last_synced_at: new Date().toISOString(),
                consecutive_failures: 0,
                last_error: null,
                created_at: new Date().toISOString(),
                last_webhook_at: null,
                last_webhook_accepted: 0,
                encrypted_credentials: null,
                has_credentials: true,
              },
            ],
          };
        }
        return { rows: [], rowCount: 0 };
      });

      const patchRes = await app.inject({
        method: "PATCH",
        url: `/v1/connectors/${connectorId}`,
        payload: {
          config: {
            project_id: "12345",
            region: "us",
            poll_interval_sec: 900,
            detected_origin: "https://spoofed.example",
          },
        },
      });
      expect(patchRes.statusCode).toBe(200);
      expect(patchSql).toContain("config - 'poll_interval_sec' - 'detected_origin'");
      expect(patchSql).toContain("jsonb_build_object('detected_origin', config->'detected_origin')");
      expect((patchParams[3] as Record<string, unknown>).detected_origin).toBeUndefined();
      expect(patchRes.json().config.detected_origin).toBe("https://app.acme.com");
    } finally {
      await app.close();
    }
  });
});
