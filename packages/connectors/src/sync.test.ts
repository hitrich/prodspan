import { randomBytes, randomUUID } from "node:crypto";
import { decrypt, encrypt } from "@prodspan/security";
import { EgressError } from "@prodspan/security/ssrf";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type OAuthCredentialPayload,
  oauthTokenEndpoint,
  parseStoredCredentials,
  serializeOAuthCredentials,
} from "./oauth.js";
import {
  ConnectorSyncError,
  normalizePostHogTimestamp,
  pages,
  runConnectorSync,
  summarizeSyncError,
} from "./sync.js";

function jsonRes(body: unknown, status = 200, url = "https://example.test") {
  return { status, url, headers: {}, body: Buffer.from(JSON.stringify(body)) };
}

beforeEach(() => {
  vi.stubEnv("PRODSPAN_VAULT_KEY", randomBytes(32).toString("base64"));
  vi.stubEnv("PRODSPAN_VAULT_KEY_ID", "v1");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("PostHog HogQL keyset pagination", () => {
  it("normalizes timestamps with microsecond precision and timezone offsets", () => {
    expect(normalizePostHogTimestamp("2025-01-01T00:00:00.123456Z")).toEqual({
      utcLiteral: "2025-01-01T00:00:00.123456Z",
      micros: 1735689600123456n,
    });
    expect(normalizePostHogTimestamp("2025-01-01T02:00:00.123+02:00")).toEqual({
      utcLiteral: "2025-01-01T00:00:00.123000Z",
      micros: 1735689600123000n,
    });
    expect(normalizePostHogTimestamp("2025-01-01 00:00:00.000050")).toEqual({
      utcLiteral: "2025-01-01T00:00:00.000050Z",
      micros: 1735689600000050n,
    });
    expect(normalizePostHogTimestamp("2024-12-31T19:00:00.5-05:00")).toEqual({
      utcLiteral: "2025-01-01T00:00:00.500000Z",
      micros: 1735689600500000n,
    });
    // Rejects invalid dates & SQL injection payloads
    expect(() => normalizePostHogTimestamp("2025-02-30T00:00:00Z")).toThrow(ConnectorSyncError);
    expect(() => normalizePostHogTimestamp("2025-01-01T00:00:00Z' OR 1=1--")).toThrow(ConnectorSyncError);
  });

  it("paginates PostHog with keyset (timestamp, toString(uuid)) across equal timestamps with ZERO OFFSET", async () => {
    const since = "2025-01-01T00:00:00.000Z";
    const queries: string[] = [];
    const sameTs = "2025-01-01T00:05:12.123456+00:00";

    const page1 = Array.from({ length: 250 }, (_, i) => [
      `00000000-0000-0000-0000-${String(i + 1).padStart(12, "0")}`,
      "$rageclick",
      sameTs,
      "user-1",
      i === 0 ? "{invalid-json" : '{"$current_url":"https://app.example/checkout"}',
    ]);
    const page2 = [
      ["00000000-0000-0000-0000-000000000251", "$deadclick", sameTs, "user-2", "{}"],
      [
        "00000000-0000-0000-0000-000000000001",
        "$web_vitals",
        "2025-01-01T00:05:12.123457+00:00",
        "user-3",
        "{}",
      ],
    ];

    const collected: Record<string, unknown>[] = [];
    for await (const batch of pages(
      "posthog",
      { project_id: "12345", region: "us" },
      "phx_token",
      since,
      async (url, opts) => {
        expect(url).toBe("https://us.posthog.com/api/projects/12345/query/");
        const parsed = JSON.parse(opts?.body ?? "{}") as { query: { query: string } };
        queries.push(parsed.query.query);
        // Empty errors array must NOT be treated as an error!
        return jsonRes({ results: queries.length === 1 ? page1 : page2, errors: [] }, 200, url);
      },
    )) {
      collected.push(...batch);
    }

    expect(queries).toHaveLength(2);
    expect(collected).toHaveLength(252);
    // Malformed properties JSON safely fell back to {}
    expect(collected[0]?.properties).toEqual({});
    // ZERO OFFSET clause anywhere
    for (const q of queries) {
      expect(q).not.toMatch(/\bOFFSET\b/i);
      expect(q).toContain("WHERE timestamp >= toDateTime(1735689600)");
      expect(q).toContain("ORDER BY timestamp ASC, toString(uuid) ASC LIMIT 250");
    }
    expect(queries[1]).toContain(
      "(timestamp > parseDateTime64BestEffort('2025-01-01T00:05:12.123456Z', 6, 'UTC') OR (timestamp = parseDateTime64BestEffort('2025-01-01T00:05:12.123456Z', 6, 'UTC') AND toString(uuid) > '00000000-0000-0000-0000-000000000250'))",
    );
  });

  it("rejects non-advancing cursors and SQL-unsafe PostHog UUIDs", async () => {
    const since = "2025-01-01T00:00:00.000Z";
    const dupPage = Array.from({ length: 250 }, () => [
      "00000000-0000-0000-0000-000000000010",
      "$rageclick",
      "2025-01-01T00:01:00.000000Z",
      "u",
      "{}",
    ]);
    const loopGen = pages("posthog", { project_id: "12", region: "us" }, "tok", since, async (url) =>
      jsonRes({ results: dupPage }, 200, url),
    );
    await loopGen.next();
    await loopGen.next();
    await expect(loopGen.next()).rejects.toThrow("did not advance");

    const badUuidPage = Array.from({ length: 250 }, () => [
      "abc' OR 1=1--",
      "$rageclick",
      "2025-01-01T00:01:00.000000Z",
      "u",
      "{}",
    ]);
    const sqliGen = pages("posthog", { project_id: "12", region: "us" }, "tok", since, async (url) =>
      jsonRes({ results: badUuidPage }, 200, url),
    );
    await sqliGen.next();
    await expect(sqliGen.next()).rejects.toThrow("UUID");
  });
});

describe("Cross-provider sync bugs & safe actionable error summaries", () => {
  const since = "2025-01-01T00:00:00.000Z";

  it("treats empty errors:[] as success across GraphQL/REST providers", async () => {
    const rows = [];
    for await (const page of pages("linear", {}, "lin_api_key", since, async (url) =>
      jsonRes(
        {
          errors: [],
          data: {
            issues: {
              nodes: [{ id: "1", title: "Bug", updatedAt: since }],
              pageInfo: { hasNextPage: false },
            },
          },
        },
        200,
        url,
      ),
    )) {
      rows.push(...page);
    }
    expect(rows).toHaveLength(1);
  });

  it("handles Stripe empty has_more, Intercom empty conversations, and GitHub repo traversal", async () => {
    await expect(
      pages("github", { repos: ["acme/.."] }, "tok", since, async (url) => jsonRes([], 200, url)).next(),
    ).rejects.toThrow("Invalid GitHub repository");

    const stripeGen = pages("stripe", {}, "sk_tok", since, async (url) =>
      jsonRes({ data: [], has_more: true }, 200, url),
    );
    await stripeGen.next();
    await expect(stripeGen.next()).rejects.toThrow("Invalid Stripe pagination cursor");

    let intercomCalls = 0;
    const intercomRows = [];
    for await (const page of pages("intercom", {}, "tok", since, async (url) => {
      intercomCalls++;
      return jsonRes({ conversations: [], pages: { next: { starting_after: "cur-1" } } }, 200, url);
    })) {
      intercomRows.push(...page);
    }
    expect(intercomCalls).toBe(1);
    expect(intercomRows).toEqual([]);
  });

  it("produces safe actionable error summaries and scrubs secrets/PII", async () => {
    await expect(
      pages("posthog", { project_id: "12", region: "us" }, "phx_topsecret999", since, async (url) =>
        jsonRes(
          {
            detail:
              "Query error for Bearer phx_topsecret999 and alice@acme.com at https://us.posthog.com/q?key=secret",
          },
          400,
          url,
        ),
      ).next(),
    ).rejects.toThrow(/HTTP 400/);

    try {
      await pages("posthog", { project_id: "12", region: "us" }, "phx_topsecret999", since, async (url) =>
        jsonRes(
          {
            detail:
              "Bad query Bearer phx_topsecret999 ghp_secret123456 xoxb-12345-secret alice@acme.com https://us.posthog.com/q?secret=1",
          },
          400,
          url,
        ),
      ).next();
    } catch (e) {
      const summary = summarizeSyncError("posthog", e);
      expect(summary).toContain("HTTP 400");
      expect(summary).not.toContain("phx_topsecret999");
      expect(summary).not.toContain("ghp_secret123456");
      expect(summary).not.toContain("xoxb-12345-secret");
      expect(summary).not.toContain("alice@acme.com");
      expect(summary).not.toContain("secret=1");
    }

    expect(
      summarizeSyncError(
        "github",
        Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" }),
      ),
    ).toContain("timed out");
    expect(summarizeSyncError("posthog", new EgressError("private ip"))).toContain("egress policy");
  });

  it("runConnectorSync refreshes expired OAuth tokens, updates optimistic lock buffer, and stores real error summaries", async () => {
    const ws = randomUUID();
    const connectorId = randomUUID();
    const runId = randomUUID();
    const now = Date.parse("2027-01-01T12:00:00.000Z");

    const expiredOAuth: OAuthCredentialPayload = {
      __prodspan_oauth_v1: true,
      provider: "posthog",
      access_token: "phx_expired_tok",
      refresh_token: "phx_refresh_1",
      expires_at: "2027-01-01T11:55:00.000Z",
      client_id: "dcr-1",
      token_endpoint: oauthTokenEndpoint("posthog", { region: "us" }),
      region: "us",
      dcr: true,
    };

    const dbState = {
      encrypted_credentials: encrypt(serializeOAuthCredentials(expiredOAuth), ws),
      last_error: "old error" as string | null,
      last_synced_at: null as string | null,
      sync_cursor: {} as { since?: string },
      run_status: "running",
      run_error_summary: null as string | null,
    };

    const mockWithWorkspace = (async (
      _ws: string,
      fn: (db: { query: (sql: unknown, params?: unknown[]) => Promise<unknown> }) => Promise<unknown>,
    ) =>
      fn({
        query: async (sql: unknown, params: unknown[] = []) => {
          const text = String(sql);
          if (text.includes("SELECT id,provider,config,encrypted_credentials")) {
            return {
              rows: [
                {
                  id: connectorId,
                  provider: "posthog",
                  config: { project_id: "99", region: "us" },
                  encrypted_credentials: dbState.encrypted_credentials,
                  sync_cursor: dbState.sync_cursor,
                },
              ],
            };
          }
          if (text.includes("INSERT INTO connector_sync_runs")) {
            return { rows: [{ id: runId }] };
          }
          if (text.includes("UPDATE connectors SET encrypted_credentials=$2")) {
            const [_, nextBuf, prevBuf] = params as [string, Buffer, Buffer];
            if (dbState.encrypted_credentials.equals(prevBuf)) {
              dbState.encrypted_credentials = nextBuf;
              return { rowCount: 1, rows: [] };
            }
            return { rowCount: 0, rows: [] };
          }
          if (text.includes("UPDATE connector_sync_runs SET status=$2")) {
            dbState.run_status = String(params[1]);
            dbState.run_error_summary = (params[6] as string | null) ?? null;
            return { rowCount: 1, rows: [] };
          }
          if (text.includes("UPDATE connectors SET consecutive_failures=")) {
            const [, failed, cursor, expectedCreds, , errSummary] = params as [
              string,
              boolean,
              { since?: string },
              Buffer,
              unknown,
              string | null,
            ];
            // Crucial optimistic lock check: MUST match the refreshed buffer!
            if (dbState.encrypted_credentials.equals(expectedCreds)) {
              dbState.last_error = failed ? errSummary : null;
              if (!failed) {
                dbState.last_synced_at = new Date(now).toISOString();
                dbState.sync_cursor = cursor;
              }
              return { rowCount: 1, rows: [] };
            }
            return { rowCount: 0, rows: [] };
          }
          return { rowCount: 0, rows: [] };
        },
      })) as unknown as Parameters<typeof runConnectorSync>[1] extends { withWorkspaceFn?: infer T }
      ? T
      : never;

    await runConnectorSync(
      { workspace: ws, id: connectorId, backfill: false },
      {
        withWorkspaceFn: mockWithWorkspace,
        store: null,
        now: () => now,
        enqueueFn: async () => ({
          status: "accepted",
          batch_id: randomUUID(),
          accepted: 1,
          deduplicated: 0,
          rejected: 0,
          errors: [],
        }),
        request: async (url, opts) => {
          if (url === "https://us.posthog.com/oauth/token/") {
            return jsonRes({
              access_token: "phx_fresh_tok",
              refresh_token: "phx_refresh_2",
              expires_in: 3600,
            });
          }
          expect(opts?.headers?.authorization).toBe("Bearer phx_fresh_tok");
          return jsonRes({
            results: [["evt-1", "$rageclick", "2027-01-01T11:58:00.000Z", "u1", "{}"]],
          });
        },
      },
    );

    expect(dbState.run_status).toBe("succeeded");
    expect(dbState.run_error_summary).toBeNull();
    expect(dbState.last_error).toBeNull();
    expect(dbState.last_synced_at).not.toBeNull();
    expect(dbState.sync_cursor.since).toBeTruthy();
    const savedCred = parseStoredCredentials(decrypt(dbState.encrypted_credentials, ws));
    expect(savedCred.kind).toBe("oauth");
    if (savedCred.kind === "oauth") {
      expect(savedCred.data.access_token).toBe("phx_fresh_tok");
      expect(savedCred.data.refresh_token).toBe("phx_refresh_2");
    }

    // Now simulate a 403 permission failure and verify real actionable error is persisted!
    await expect(
      runConnectorSync(
        { workspace: ws, id: connectorId, backfill: false },
        {
          withWorkspaceFn: mockWithWorkspace,
          store: null,
          now: () => now,
          request: async (url) => jsonRes({ detail: "Missing scope query:read" }, 403, url),
        },
      ),
    ).rejects.toThrow(/HTTP 403/);
    expect(dbState.run_status).toBe("failed");
    expect(dbState.run_error_summary).toContain("HTTP 403");
    expect(dbState.run_error_summary).toContain("Missing scope query:read");
    expect(dbState.last_error).toBe(dbState.run_error_summary);
    expect(dbState.last_error).not.toBe("Sync failed. Verify permissions and provider limits.");
  });
});
