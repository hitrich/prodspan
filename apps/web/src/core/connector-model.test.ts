import { describe, expect, it } from "vitest";
import {
  type Connector,
  type ConnectorDetail,
  connectorPayload,
  defaultConnectorName,
  isProvider,
  isValidPosthogEventName,
  isValidZendeskSubdomain,
  type OAuthProviderCapability,
  type Provider,
  parseOAuthPopupMessage,
  parsePosthogEvents,
  preferredOAuthFlow,
  providers,
  syncFailureSummary,
} from "./connector-model";

const source: Connector = {
  id: "5e702d2f-7a18-4c10-aac2-802ffaf8db00",
  name: "Billing",
  provider: "stripe",
  config: { poll_interval_sec: 300 },
  has_credentials: true,
  status: "active",
  last_error: null,
  last_synced_at: null,
  last_webhook_at: null,
  last_webhook_accepted: null,
};

describe("connector setup", () => {
  it("accepts known entry links only", () => {
    for (const slug of [null, "__proto__", "constructor", "unknown"]) expect(isProvider(slug)).toBe(false);
    for (const slug of ["github", "custom_webhook"]) expect(isProvider(slug)).toBe(true);
  });

  it("limits config to provider fields, preserving the surface and numeric project ID", () => {
    const data = connectorPayload("posthog", {
      name: "  Usage  ",
      project_id: " 032 ",
      region: "eu",
      surface: "editor",
      channels: "C01",
      credentials: "  read-token  ",
      minutes: "10",
      secret: "",
    });
    expect(data).toEqual({
      provider: "posthog",
      name: "Usage",
      config: { surface_slug: "editor", project_id: "032", region: "eu", poll_interval_sec: 600 },
      credentials: "read-token",
      webhook_secret: undefined,
    });
  });

  it("never submits hidden polling fields on a custom webhook", () => {
    const data = connectorPayload("custom_webhook", {
      name: "Private service",
      secret: "fixture-signing-secret",
      credentials: "stale",
      subdomain: "stale",
      minutes: "12",
    });
    expect(JSON.parse(JSON.stringify(data))).toEqual({
      name: "Private service",
      provider: "custom_webhook",
      webhook_secret: "fixture-signing-secret",
      config: {},
    });
  });

  it("keeps saved credentials out of edits and supports switching to manual sync", () => {
    const edited = connectorPayload("stripe", { name: "Billing", minutes: "1440" }, source);
    expect(edited.config.poll_interval_sec).toBe(86400);
    expect(edited.credentials).toBeUndefined();
    expect(edited.webhook_secret).toBeUndefined();
    expect(
      connectorPayload("stripe", { name: "Billing", minutes: "manual" }, source).config.poll_interval_sec,
    ).toBeUndefined();
  });

  it("normalizes each provider’s selection before saving", () => {
    expect(
      connectorPayload("github", { name: "Code", repos: "prod/cut, prod/render prod/cut" }).config.repos,
    ).toEqual(["prod/cut", "prod/render"]);
    expect(
      connectorPayload("slack", { name: "Feedback", channels: "C1202,  C1212" }).config.channels,
    ).toEqual(["C1202", "C1212"]);
    expect(connectorPayload("zendesk", { name: "Support", subdomain: " Support-CA " }).config.subdomain).toBe(
      "support-ca",
    );
  });

  const invalid: [Provider, Record<string, string>, RegExp][] = [
    ["github", { repos: "missing-owner" }, /owner\/repository/],
    ["github", { repos: "org/.." }, /owner\/repository/],
    ["github", { repos: Array.from({ length: 11 }, (_, i) => "org/repo" + i).join(",") }, /10/],
    ["slack", { channels: "#support" }, /channel IDs/],
    ["posthog", { project_id: "abc", region: "eu" }, /numeric/],
    ["posthog", { project_id: "24", region: "aa" }, /region/],
    ["stripe", { credentials: "Bearer key" }, /token/],
    ["linear", { credentials: "token", minutes: "2" }, /minutes/],
    ["intercom", { credentials: "token", minutes: "8.5" }, /minutes/],
    ["zendesk", { subdomain: "tenant.zendesk.com" }, /subdomain|zendesk.com/],
    ["custom_webhook", { secret: "short" }, /signing secret/],
  ];
  it.each(invalid)("blocks invalid %s setup before posting", (provider, fields, message) => {
    expect(() => connectorPayload(provider, { name: "Source", ...fields })).toThrow(message);
  });

  it("submits oauth_grant_id with polling schedule and blocks mixing with manual credentials", () => {
    const data = connectorPayload(
      "posthog",
      {
        name: "PostHog · Production",
        project_id: "42",
        region: "us",
        minutes: "15",
      },
      undefined,
      { oauthGrantId: "grant-123", oauthConnected: true },
    );
    expect(data).toEqual({
      provider: "posthog",
      name: "PostHog · Production",
      config: { surface_slug: undefined, project_id: "42", region: "us", poll_interval_sec: 900 },
      credentials: undefined,
      oauth_grant_id: "grant-123",
      webhook_secret: undefined,
    });

    expect(() =>
      connectorPayload("github", { name: "Code", repos: "acme/app", credentials: "ghp_manual" }, undefined, {
        oauthGrantId: "grant-456",
      }),
    ).toThrow(/not both/i);
  });

  it("omits oauth_grant_id on PATCH when reconnecting an existing connector updated credentials directly", () => {
    const webhookOnly: Connector = {
      ...source,
      provider: "posthog",
      has_credentials: false,
      config: { project_id: "42", region: "us" },
    };
    const reconnected = connectorPayload(
      "posthog",
      { name: "Usage", project_id: "42", region: "us", minutes: "10" },
      webhookOnly,
      { oauthConnected: true },
    );
    expect("oauth_grant_id" in reconnected).toBe(false);
    expect(reconnected.credentials).toBeUndefined();
    expect(reconnected.config.poll_interval_sec).toBe(600);
  });

  it("selects the preferred OAuth flow from provider capabilities", () => {
    const base: OAuthProviderCapability = {
      provider: "posthog",
      supported: true,
      enabled: true,
      mode: "dcr",
      flows: ["authorization_code"],
      zero_config: true,
      needs_client_config: false,
      pkce: true,
      supports_refresh: true,
      requires_region: true,
      requires_subdomain: false,
      resource_kind: "project",
      scopes: ["query:read", "project:read"],
      env_vars: [],
    };
    expect(preferredOAuthFlow(base)).toBe("authorization_code");
    expect(
      preferredOAuthFlow({
        ...base,
        provider: "github",
        mode: "device",
        flows: ["device_code"],
        zero_config: false,
      }),
    ).toBe("device_code");
    expect(
      preferredOAuthFlow({
        ...base,
        provider: "github",
        mode: "device",
        flows: ["authorization_code", "device_code"],
      }),
    ).toBe("device_code");
    expect(preferredOAuthFlow({ ...base, enabled: false, needs_client_config: true })).toBeNull();
    expect(preferredOAuthFlow({ ...base, supported: false, mode: "none", flows: [] })).toBeNull();
    expect(preferredOAuthFlow(undefined)).toBeNull();
  });

  it("validates web OAuth popup postMessage payloads strictly by type, state, and provider", () => {
    const payload = {
      ok: true,
      provider: "posthog",
      grant_id: "grant-abc",
      expires_at: "2027-01-01T14:00:00Z",
      account_label: "Acme Org",
      region: "us",
      resource_kind: "project",
      resources: [{ id: "101", name: "Web App" }],
      resources_error: null,
    };

    expect(
      parseOAuthPopupMessage(
        { type: "prodspan:oauth:result", ok: true, state: "st-1", payload },
        "st-1",
        "posthog",
      ),
    ).toEqual({ ok: true, result: payload });

    // Reconnect case: connector_updated: true with grant_id: null
    const reconnectPayload = { ...payload, grant_id: null, connector_updated: true };
    expect(
      parseOAuthPopupMessage(
        { type: "prodspan:oauth:result", ok: true, state: "st-2", payload: reconnectPayload },
        "st-2",
        "posthog",
      ),
    ).toEqual({ ok: true, result: reconnectPayload });

    // Mismatched or missing state must be ignored (prevents stale/spoofed popups)
    expect(
      parseOAuthPopupMessage(
        { type: "prodspan:oauth:result", ok: true, state: "stale-state", payload },
        "st-1",
        "posthog",
      ),
    ).toBeNull();
    expect(
      parseOAuthPopupMessage({ type: "prodspan:oauth:result", ok: true, payload }, "st-1", "posthog"),
    ).toBeNull();
    expect(
      parseOAuthPopupMessage(
        { type: "prodspan:oauth:result", ok: true, state: "st-1", payload },
        "st-1",
        "github",
      ),
    ).toBeNull();
    expect(parseOAuthPopupMessage({ type: "other", ok: true, state: "st-1", payload }, "st-1")).toBeNull();

    // Error messages (string and structured object)
    expect(
      parseOAuthPopupMessage(
        { type: "prodspan:oauth:result", ok: false, state: "st-1", error: "Access denied by user." },
        "st-1",
      ),
    ).toEqual({ ok: false, error: "Access denied by user.", code: undefined });
    expect(
      parseOAuthPopupMessage(
        {
          type: "prodspan:oauth:result",
          ok: false,
          state: "st-1",
          error: { message: "Invalid state", code: "OAUTH_STATE_INVALID" },
        },
        "st-1",
      ),
    ).toEqual({ ok: false, error: "Invalid state", code: "OAUTH_STATE_INVALID" });
  });

  it("extracts actionable sync failure summaries from last_error or latest failed run", () => {
    const baseDetail: ConnectorDetail = {
      ...source,
      runs: [
        {
          id: "run-1",
          started_at: "2027-01-01T13:00:00Z",
          status: "failed",
          signals_ingested: 0,
          signals_deduped: 0,
          signals_dlq: 0,
          error_summary: "PostHog query rejected (HTTP 400). Check project query permissions.",
        },
      ],
    };
    expect(syncFailureSummary(baseDetail)).toBe(
      "PostHog query rejected (HTTP 400). Check project query permissions.",
    );
    expect(
      syncFailureSummary({
        ...baseDetail,
        last_error: "OAuth token expired. Reconnect PostHog to continue syncing.",
      }),
    ).toBe("OAuth token expired. Reconnect PostHog to continue syncing.");
    expect(
      syncFailureSummary({
        ...baseDetail,
        last_error: null,
        runs: [{ ...baseDetail.runs[0]!, status: "succeeded", error_summary: null }],
      }),
    ).toBeNull();
  });

  it("builds sensible default connector names and validates Zendesk subdomains", () => {
    expect(defaultConnectorName("posthog", "Acme Org", "Production Web")).toBe("PostHog · Production Web");
    expect(defaultConnectorName("linear", "Acme Workspace")).toBe("Linear · Acme Workspace");
    expect(defaultConnectorName("github", "GitHub · octocat")).toBe("GitHub · octocat");
    expect(defaultConnectorName("stripe", null, null)).toBe("Stripe");

    expect(isValidZendeskSubdomain("support")).toBe(true);
    expect(isValidZendeskSubdomain("acme-help")).toBe(true);
    expect(isValidZendeskSubdomain("acme.zendesk.com")).toBe(false);
    expect(isValidZendeskSubdomain("-bad")).toBe(false);
    expect(isValidZendeskSubdomain("")).toBe(false);
  });

  it("supports PostHog custom event filtering, pageview toggle, and never sends detected_origin", () => {
    expect(providers.posthog.poll).toMatch(/30 days/i);
    expect(providers.posthog.poll).toMatch(/\$exception/);
    expect(parsePosthogEvents(" $exception, $survey sent\ncheckout_started , $exception ")).toEqual([
      "$exception",
      "$survey sent",
      "checkout_started",
    ]);

    const payload = connectorPayload("posthog", {
      name: "PostHog Prod",
      project_id: "99",
      region: "us",
      posthog_events: "$exception, $survey sent\nsignup_completed",
      include_pageviews: "false",
      detected_origin: "https://spoofed.example",
    });
    expect(payload.config).toEqual({
      surface_slug: undefined,
      project_id: "99",
      region: "us",
      events: ["$exception", "$survey sent", "signup_completed"],
      include_pageviews: false,
    });
    expect("detected_origin" in payload.config).toBe(false);

    // Reject SQLi / invalid characters / >25 events
    expect(() =>
      connectorPayload("posthog", {
        name: "PostHog",
        project_id: "99",
        region: "us",
        posthog_events: "$exception'; DROP TABLE events; --",
      }),
    ).toThrow(/PostHog event names/i);
    expect(() =>
      connectorPayload("posthog", {
        name: "PostHog",
        project_id: "99",
        region: "us",
        posthog_events: "bad--event",
      }),
    ).toThrow(/PostHog event names/i);
    expect(isValidPosthogEventName("checkout/start")).toBe(true);
    expect(isValidPosthogEventName("bad//event")).toBe(false);
    expect(() =>
      connectorPayload("posthog", {
        name: "PostHog",
        project_id: "99",
        region: "us",
        posthog_events: "bad//event",
      }),
    ).toThrow(/PostHog event names/i);
    expect(() =>
      connectorPayload("posthog", {
        name: "PostHog",
        project_id: "99",
        region: "us",
        posthog_events: Array.from({ length: 26 }, (_, i) => `event_${i}`).join(", "),
      }),
    ).toThrow(/25/);
  });
});
