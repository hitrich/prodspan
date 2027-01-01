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
  buildPostHogEventFilter,
  ConnectorSyncError,
  isValidPostHogEventName,
  normalizePostHogTimestamp,
  POSTHOG_DEFAULT_EVENTS,
  POSTHOG_INITIAL_SYNC_DAYS,
  POSTHOG_PAGEVIEW_CAP,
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

describe("PostHog rich product sync, SQLi protection, pageview cap, and origin auto-detection", () => {
  const since = "2027-01-01T00:00:00.000Z";

  it("builds default HogQL filter capturing errors, UX friction, surveys, custom events, and capped pageviews with ZERO SQLi", () => {
    const withPv = buildPostHogEventFilter({}, true);
    expect(withPv).toContain("'$exception'");
    expect(withPv).toContain("'$rageclick'");
    expect(withPv).toContain("'$deadclick'");
    expect(withPv).toContain("'$web_vitals'");
    expect(withPv).toContain("'funnel_dropoff'");
    expect(withPv).toContain("'$survey sent'");
    expect(withPv).toContain("'$pageview'");
    expect(withPv).toContain("NOT startsWith(event, '$') AND event != ''");

    const withoutPv = buildPostHogEventFilter({ include_pageviews: false }, true);
    expect(withoutPv).not.toContain("'$pageview'");
    expect(withoutPv).toContain("'$exception'");

    const customOnly = buildPostHogEventFilter({ events: ["checkout_started", "$exception"] }, true);
    expect(customOnly).toBe("event IN ('checkout_started','$exception')");

    const customWithPv = buildPostHogEventFilter({ events: ["$pageview", "signup_done"] }, true);
    expect(customWithPv).toBe("event IN ('signup_done','$pageview')");
    const customAfterCap = buildPostHogEventFilter({ events: ["$pageview", "signup_done"] }, false);
    expect(customAfterCap).toBe("event IN ('signup_done')");
    const pvOnlyAfterCap = buildPostHogEventFilter({ events: ["$pageview"] }, false);
    expect(pvOnlyAfterCap).toBeNull();

    // Verify all default event names pass strict validation
    for (const name of POSTHOG_DEFAULT_EVENTS) {
      expect(isValidPostHogEventName(name)).toBe(true);
    }
  });

  it.each([
    "checkout' OR '1'='1",
    "evt'; DROP TABLE events;--",
    "bad\\event",
    "foo--bar",
    "foo//bar",
    "evt\nSELECT 1",
    " leading_space",
    "trailing_space ",
    "",
    "a".repeat(129),
    "evt()",
  ])("rejects SQL-injection or invalid PostHog event name: %s", async (malicious) => {
    expect(isValidPostHogEventName(malicious)).toBe(false);
    let called = false;
    await expect(
      pages(
        "posthog",
        { project_id: "123", region: "us", events: [malicious] },
        "phx_tok",
        since,
        async (url) => {
          called = true;
          return jsonRes({ results: [] }, 200, url);
        },
      ).next(),
    ).rejects.toThrow(ConnectorSyncError);
    expect(called).toBe(false);
  });

  it("rejects more than 25 custom PostHog events", async () => {
    const tooMany = Array.from({ length: 26 }, (_, i) => `custom_event_${i}`);
    await expect(
      pages("posthog", { project_id: "123", region: "us", events: tooMany }, "phx_tok", since, async (url) =>
        jsonRes({ results: [] }, 200, url),
      ).next(),
    ).rejects.toThrow(/at most 25/);
  });

  it("caps $pageview signals per sync in both HogQL WHERE clause and in-memory filtering without starving errors/custom events", async () => {
    const queries: string[] = [];
    const makePvPage = (offset: number) =>
      Array.from({ length: 250 }, (_, i) => [
        `00000000-0000-0000-0000-${String(offset + i + 1).padStart(12, "0")}`,
        "$pageview",
        `2027-01-01T00:${String(Math.floor((offset + i) / 60)).padStart(2, "0")}:${String((offset + i) % 60).padStart(2, "0")}.000000Z`,
        "u1",
        '{"$current_url":"https://app.acme.com/pricing"}',
      ]);

    // Realistic server obeying SQL: page 1 returns 250 $pageview, page 2 excludes $pageview and returns $exception + custom event
    const emitted: Record<string, unknown>[] = [];
    for await (const batch of pages(
      "posthog",
      { project_id: "123", region: "us" },
      "phx_tok",
      since,
      async (url, opts) => {
        const sql = (JSON.parse(opts?.body ?? "{}") as { query: { query: string } }).query.query;
        queries.push(sql);
        if (queries.length === 1) {
          expect(sql).toContain("'$pageview'");
          return jsonRes({ results: makePvPage(0) }, 200, url);
        }
        expect(sql).not.toContain("'$pageview'");
        expect(sql).not.toMatch(/\bOFFSET\b/i);
        return jsonRes(
          {
            results: [
              [
                "00000000-0000-0000-0000-000000000901",
                "$exception",
                "2027-01-01T01:00:00.000000Z",
                "u2",
                '{"$current_url":"https://app.acme.com/checkout","$exception_type":"TypeError"}',
              ],
              [
                "00000000-0000-0000-0000-000000000902",
                "checkout_completed",
                "2027-01-01T01:01:00.000000Z",
                "u3",
                '{"$current_url":"https://app.acme.com/checkout"}',
              ],
            ],
          },
          200,
          url,
        );
      },
    )) {
      emitted.push(...batch);
    }
    expect(queries).toHaveLength(2);
    expect(emitted.filter((e) => e.event === "$pageview")).toHaveLength(POSTHOG_PAGEVIEW_CAP);
    expect(emitted.some((e) => e.event === "$exception")).toBe(true);
    expect(emitted.some((e) => e.event === "checkout_completed")).toBe(true);

    // Adversarial high-volume mock ignoring SQL WHERE: in-memory cap still strictly limits $pageview to POSTHOG_PAGEVIEW_CAP
    let callCount = 0;
    const adversarialEmitted: Record<string, unknown>[] = [];
    for await (const batch of pages(
      "posthog",
      { project_id: "123", region: "us" },
      "phx_tok",
      since,
      async (url) => {
        callCount++;
        if (callCount <= 3) return jsonRes({ results: makePvPage((callCount - 1) * 250) }, 200, url);
        return jsonRes(
          {
            results: [
              [
                "00000000-0000-0000-0000-000000009999",
                "plan_upgraded",
                "2027-01-01T05:00:00.000000Z",
                "u9",
                '{"$current_url":"https://app.acme.com/billing"}',
              ],
            ],
          },
          200,
          url,
        );
      },
    )) {
      adversarialEmitted.push(...batch);
    }
    expect(adversarialEmitted.filter((e) => e.event === "$pageview")).toHaveLength(POSTHOG_PAGEVIEW_CAP);
    expect(adversarialEmitted.filter((e) => e.event === "plan_upgraded")).toHaveLength(1);

    // Explicit events: ["$pageview"] stops cleanly after cap with zero extra queries
    let pvOnlyQueries = 0;
    const pvOnlyOut: Record<string, unknown>[] = [];
    for await (const batch of pages(
      "posthog",
      { project_id: "123", region: "us", events: ["$pageview"] },
      "phx_tok",
      since,
      async (url) => {
        pvOnlyQueries++;
        return jsonRes({ results: makePvPage(0) }, 200, url);
      },
    )) {
      pvOnlyOut.push(...batch);
    }
    expect(pvOnlyQueries).toBe(1);
    expect(pvOnlyOut).toHaveLength(POSTHOG_PAGEVIEW_CAP);
  });

  it("uses 30-day initial window for PostHog, preserves incremental cursor, auto-detects public HTTPS origin, and populates null surface website_url without overwriting edited URLs", async () => {
    const ws = randomUUID();
    const connectorId = randomUUID();
    const runId = randomUUID();
    const now = Date.parse("2027-01-31T12:00:00.000Z");
    const creds = encrypt("phx_personal_key", ws);

    const queriesSeen: string[] = [];
    let connectorConfig: Record<string, unknown> = {
      project_id: "55",
      region: "us",
      surface_slug: "checkout",
    };
    let syncCursor: { since?: string } = {};
    let surfaceWebsiteUrl: string | null = null;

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
                  config: connectorConfig,
                  encrypted_credentials: creds,
                  sync_cursor: syncCursor,
                },
              ],
            };
          }
          if (text.includes("INSERT INTO connector_sync_runs")) {
            return { rows: [{ id: runId }] };
          }
          if (text.includes("UPDATE connectors SET consecutive_failures=")) {
            const [, failed, cursor, , , , detectedOrigin] = params as [
              string,
              boolean,
              { since?: string },
              Buffer,
              unknown,
              string | null,
              string | null,
            ];
            if (!failed) {
              syncCursor = cursor;
              if (detectedOrigin) {
                connectorConfig = { ...connectorConfig, detected_origin: detectedOrigin };
              }
            }
            return { rowCount: 1, rows: [] };
          }
          if (text.includes("UPDATE product_surfaces SET website_url=$2")) {
            const [slug, url] = params as [string, string];
            if (slug === "checkout" && surfaceWebsiteUrl === null) {
              surfaceWebsiteUrl = url;
              return { rowCount: 1, rows: [] };
            }
            return { rowCount: 0, rows: [] };
          }
          return { rowCount: 0, rows: [] };
        },
      })) as unknown as Parameters<typeof runConnectorSync>[1] extends { withWorkspaceFn?: infer T }
      ? T
      : never;

    const enqueuedSignals: unknown[] = [];

    // Run 1: Initial sync (empty sync_cursor) -> MUST use 30-day window!
    await runConnectorSync(
      { workspace: ws, id: connectorId, backfill: false },
      {
        withWorkspaceFn: mockWithWorkspace,
        store: null,
        now: () => now,
        enqueueFn: async (_ws, items) => {
          enqueuedSignals.push(...items);
          return {
            status: "accepted",
            batch_id: randomUUID(),
            accepted: items.length,
            deduplicated: 0,
            rejected: 0,
            errors: [],
          };
        },
        request: async (url, opts) => {
          const sql = (JSON.parse(opts?.body ?? "{}") as { query: { query: string } }).query.query;
          queriesSeen.push(sql);
          return jsonRes(
            {
              results: [
                [
                  "evt-1",
                  "$pageview",
                  "2027-01-10T10:00:00.000Z",
                  "u1",
                  '{"$current_url":"http://localhost:3000/dev?token=secret"}',
                ],
                [
                  "evt-2",
                  "$pageview",
                  "2027-01-11T10:00:00.000Z",
                  "u2",
                  '{"$current_url":"https://app.acme.com/pricing?token=secret&email=a@b.com"}',
                ],
                [
                  "evt-3",
                  "checkout_started",
                  "2027-01-12T10:00:00.000Z",
                  "u3",
                  '{"$current_url":"https://app.acme.com/checkout"}',
                ],
                [
                  "evt-4",
                  "$exception",
                  "2027-01-13T10:00:00.000Z",
                  "u4",
                  '{"$host":"docs.acme.com","$pathname":"/api","$exception_type":"Error"}',
                ],
              ],
            },
            200,
            url,
          );
        },
      },
    );

    const expectedStartSec = Math.floor((now - POSTHOG_INITIAL_SYNC_DAYS * 86400000) / 1000);
    expect(queriesSeen[0]).toContain(`WHERE timestamp >= toDateTime(${expectedStartSec})`);
    expect(enqueuedSignals).toHaveLength(4);
    expect(connectorConfig.detected_origin).toBe("https://app.acme.com");
    expect(surfaceWebsiteUrl).toBe("https://app.acme.com");

    // User manually edits surface website_url -> next incremental sync MUST NOT overwrite it AND MUST use sync_cursor.since!
    surfaceWebsiteUrl = "https://custom.acme.com";
    const expectedIncrementalSec = Math.floor(Date.parse(syncCursor.since!) / 1000);
    await runConnectorSync(
      { workspace: ws, id: connectorId, backfill: false },
      {
        withWorkspaceFn: mockWithWorkspace,
        store: null,
        now: () => now + 600_000,
        enqueueFn: async (_ws, items) => ({
          status: "accepted",
          batch_id: randomUUID(),
          accepted: items.length,
          deduplicated: 0,
          rejected: 0,
          errors: [],
        }),
        request: async (url, opts) => {
          const sql = (JSON.parse(opts?.body ?? "{}") as { query: { query: string } }).query.query;
          queriesSeen.push(sql);
          return jsonRes(
            {
              results: [
                [
                  "evt-5",
                  "$pageview",
                  "2027-01-31T12:05:00.000Z",
                  "u5",
                  '{"$current_url":"https://other.acme.com/home"}',
                ],
              ],
            },
            200,
            url,
          );
        },
      },
    );

    expect(queriesSeen[1]).toContain(`WHERE timestamp >= toDateTime(${expectedIncrementalSec})`);
    expect(connectorConfig.detected_origin).toBe("https://other.acme.com");
    expect(surfaceWebsiteUrl).toBe("https://custom.acme.com");
  });
});
