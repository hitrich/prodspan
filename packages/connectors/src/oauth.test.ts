import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { ApiHooks, Principal } from "@prodspan/domain";
import { decrypt, encrypt } from "@prodspan/security";
import Fastify from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { presentConnector, registerIngest } from "./ingest.js";
import {
  discoverProviderResources,
  generatePkce,
  type HttpRequester,
  inspectEncryptedCredentials,
  type OAuthCredentialPayload,
  type OAuthKvStore,
  type OAuthRouteDeps,
  oauthCapabilities,
  oauthTokenEndpoint,
  parseStoredCredentials,
  refreshOAuthToken,
  registerOAuthRoutes,
  resolveConnectorAccessToken,
  serializeOAuthCredentials,
  validateRedirectUri,
} from "./oauth.js";

function createMemoryStore(): OAuthKvStore & {
  data: Map<string, { value: string; ex: number }>;
  setCalls: Array<{ key: string; args: unknown[] }>;
} {
  const data = new Map<string, { value: string; ex: number }>();
  const setCalls: Array<{ key: string; args: unknown[] }> = [];
  return {
    data,
    setCalls,
    async get(key) {
      return data.get(key)?.value ?? null;
    },
    async getdel(key) {
      const entry = data.get(key);
      data.delete(key);
      return entry?.value ?? null;
    },
    set: (async (key: string, value: string, secondsToken: "EX", seconds: number, nxToken?: "NX") => {
      setCalls.push({ key, args: [secondsToken, seconds, ...(nxToken ? [nxToken] : [])] });
      if (nxToken === "NX" && data.has(key)) return null;
      data.set(key, { value, ex: seconds });
      return "OK";
    }) as OAuthKvStore["set"],
    async del(...keys) {
      let count = 0;
      for (const k of keys) if (data.delete(k)) count++;
      return count;
    },
  };
}

function jsonRes(body: unknown, status = 200, url = "https://example.test") {
  return {
    status,
    url,
    headers: { "content-type": "application/json" },
    body: Buffer.from(JSON.stringify(body)),
  };
}

beforeEach(() => {
  vi.stubEnv("PRODSPAN_VAULT_KEY", randomBytes(32).toString("base64"));
  vi.stubEnv("PRODSPAN_VAULT_KEY_ID", "v1");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("OAuth provider capabilities", () => {
  it("exposes PostHog zero-config DCR by default and reflects env config for all 8 providers", () => {
    const defaults = oauthCapabilities({});
    expect(defaults.posthog).toMatchObject({
      supported: true,
      enabled: true,
      mode: "dcr",
      zero_config: true,
      needs_client_config: false,
      pkce: true,
      requires_region: true,
      resource_kind: "project",
      scopes: ["query:read", "project:read", "organization:read"],
    });
    expect(defaults.github).toMatchObject({
      supported: true,
      enabled: false,
      needs_client_config: true,
      resource_kind: "repos",
    });
    expect(defaults.linear.enabled).toBe(false);
    expect(defaults.slack.enabled).toBe(false);
    expect(defaults.intercom.enabled).toBe(false);
    expect(defaults.zendesk).toMatchObject({ enabled: false, requires_subdomain: true });
    expect(defaults.stripe.enabled).toBe(false);
    expect(defaults.custom_webhook).toMatchObject({
      supported: false,
      enabled: false,
      mode: "none",
      flows: [],
    });

    const configured = oauthCapabilities({
      PRODSPAN_OAUTH_POSTHOG_CLIENT_ID: "https://prodspan.example.com/.well-known/oauth-client.json",
      PRODSPAN_OAUTH_GITHUB_CLIENT_ID: "Iv1.abc",
      PRODSPAN_OAUTH_LINEAR_CLIENT_ID: "lin-client",
      PRODSPAN_OAUTH_SLACK_CLIENT_ID: "slack-client",
      PRODSPAN_OAUTH_INTERCOM_CLIENT_ID: "ic-client",
      PRODSPAN_OAUTH_INTERCOM_CLIENT_SECRET: "ic-secret",
      PRODSPAN_OAUTH_ZENDESK_CLIENT_ID: "zd-client",
      PRODSPAN_OAUTH_STRIPE_CLIENT_ID: "ca_123",
      PRODSPAN_OAUTH_STRIPE_CLIENT_SECRET: "sk_test_123",
    });
    expect(configured.posthog).toMatchObject({ enabled: true, mode: "client", zero_config: true });
    expect(configured.github).toMatchObject({
      enabled: true,
      mode: "device",
      flows: ["device_code", "authorization_code"],
    });
    expect(configured.linear.enabled).toBe(true);
    expect(configured.slack).toMatchObject({ enabled: true, pkce: true });
    expect(configured.intercom.enabled).toBe(true);
    expect(configured.zendesk.enabled).toBe(true);
    expect(configured.stripe.enabled).toBe(true);

    const ghConfidential = oauthCapabilities({
      PRODSPAN_OAUTH_GITHUB_CLIENT_ID: "Iv1.abc",
      PRODSPAN_OAUTH_GITHUB_CLIENT_SECRET: "secret",
      PRODSPAN_OAUTH_INTERCOM_CLIENT_ID: "ic-only",
      PRODSPAN_OAUTH_STRIPE_CLIENT_ID: "ca_only",
    });
    expect(ghConfidential.github).toMatchObject({
      enabled: true,
      mode: "client",
      flows: ["authorization_code", "device_code"],
    });
    expect(ghConfidential.intercom.enabled).toBe(false);
    expect(ghConfidential.stripe.enabled).toBe(false);
  });
});

describe("OAuth redirect_uri validation", () => {
  it("allows loopback redirect_uri ONLY when PRODSPAN_DESKTOP=true and rejects invalid URIs", () => {
    const desktopEnv = {
      PRODSPAN_DESKTOP: "true",
      PRODSPAN_ORIGIN: "https://workspace.prodspan.invalid",
    };
    expect(validateRedirectUri("http://127.0.0.1:54321/oauth/callback", desktopEnv)).toEqual({
      uri: "http://127.0.0.1:54321/oauth/callback",
      kind: "loopback",
      origin: "http://127.0.0.1:54321",
    });
    expect(() => validateRedirectUri(undefined, desktopEnv)).toThrow("loopback");
    expect(() => validateRedirectUri("http://127.0.0.1:80/oauth/callback", desktopEnv)).toThrow(
      "Invalid OAuth redirect_uri",
    );
    expect(() => validateRedirectUri("http://localhost:54321/oauth/callback", desktopEnv)).toThrow(
      "Invalid OAuth redirect_uri",
    );
    expect(() => validateRedirectUri("http://127.0.0.1:54321/oauth/callback?a=1", desktopEnv)).toThrow(
      "Invalid OAuth redirect_uri",
    );
    expect(() =>
      validateRedirectUri("https://workspace.prodspan.invalid/v1/connectors/oauth/callback", desktopEnv),
    ).toThrow("Invalid OAuth redirect_uri");

    const webEnv = {
      PRODSPAN_DESKTOP: "false",
      PRODSPAN_ORIGIN: "https://app.prodspan.dev,https://staging.prodspan.dev",
    };
    expect(() => validateRedirectUri("http://127.0.0.1:54321/oauth/callback", webEnv)).toThrow("Desktop");
    expect(validateRedirectUri(undefined, webEnv)).toEqual({
      uri: "https://app.prodspan.dev/v1/connectors/oauth/callback",
      kind: "web",
      origin: "https://app.prodspan.dev",
    });
    expect(
      validateRedirectUri("https://staging.prodspan.dev/v1/connectors/oauth/callback", webEnv).origin,
    ).toBe("https://staging.prodspan.dev");
    expect(() => validateRedirectUri("https://evil.example/v1/connectors/oauth/callback", webEnv)).toThrow(
      "Invalid OAuth redirect_uri",
    );
  });
});

describe("Backward-compatible encrypted credentials & token refresh", () => {
  it("parses legacy plain API tokens and structured OAuth envelopes seamlessly", () => {
    const ws = randomUUID();
    for (const plain of ["phx_legacy_token_123", "ghp_abc123", "{not-json", '{"foo":"bar"}']) {
      expect(parseStoredCredentials(plain)).toEqual({ kind: "token", access_token: plain });
      const encrypted = encrypt(plain, ws);
      expect(inspectEncryptedCredentials(encrypted, ws)).toEqual({
        auth_method: "token",
        oauth_account: null,
      });
    }
    expect(inspectEncryptedCredentials(null, ws)).toEqual({ auth_method: null, oauth_account: null });

    const oauthPayload: OAuthCredentialPayload = {
      __prodspan_oauth_v1: true,
      provider: "posthog",
      access_token: "phx_oauth_access",
      refresh_token: "phx_oauth_refresh",
      expires_at: "2027-01-01T18:00:00.000Z",
      client_id: "dcr-client-1",
      token_endpoint: "https://eu.posthog.com/oauth/token/",
      region: "eu",
      account_label: "Acme EU",
      dcr: true,
    };
    const encrypted = encrypt(serializeOAuthCredentials(oauthPayload), ws);
    const parsed = parseStoredCredentials(decrypt(encrypted, ws));
    expect(parsed).toEqual({ kind: "oauth", data: oauthPayload });
    expect(inspectEncryptedCredentials(encrypted, ws)).toEqual({
      auth_method: "oauth",
      oauth_account: "Acme EU",
    });
  });

  it("refreshes expiring OAuth tokens with refresh-token rotation and rejects tampered endpoints", async () => {
    const ws = randomUUID();
    const connectorId = randomUUID();
    const now = Date.parse("2027-01-01T17:59:00.000Z"); // 1 min before expiry -> inside 2 min skew
    const initial: OAuthCredentialPayload = {
      __prodspan_oauth_v1: true,
      provider: "linear",
      access_token: "lin_oa_old",
      refresh_token: "lin_rt_old",
      expires_at: "2027-01-01T18:00:00.000Z",
      client_id: "lin-client",
      token_endpoint: oauthTokenEndpoint("linear"),
      account_label: "Acme Linear",
    };
    const initialBuf = encrypt(serializeOAuthCredentials(initial), ws);
    let persisted: Buffer | null = null;
    const store = createMemoryStore();

    const resolved = await resolveConnectorAccessToken({
      workspaceId: ws,
      connectorId,
      provider: "linear",
      encryptedCredentials: initialBuf,
      store,
      env: { PRODSPAN_OAUTH_LINEAR_CLIENT_ID: "lin-client", PRODSPAN_OAUTH_LINEAR_CLIENT_SECRET: "lin-sec" },
      now,
      request: async (url, opts) => {
        expect(url).toBe("https://api.linear.app/oauth/token");
        const body = new URLSearchParams(opts?.body);
        expect(body.get("grant_type")).toBe("refresh_token");
        expect(body.get("refresh_token")).toBe("lin_rt_old");
        expect(body.get("client_id")).toBe("lin-client");
        expect(body.get("client_secret")).toBe("lin-sec");
        return jsonRes({
          access_token: "lin_oa_new",
          refresh_token: "lin_rt_rotated",
          expires_in: 86400,
          token_type: "Bearer",
        });
      },
      persist: async (nextBuf, prevBuf) => {
        expect(prevBuf.equals(initialBuf)).toBe(true);
        persisted = nextBuf;
        return true;
      },
    });

    expect(resolved.refreshed).toBe(true);
    expect(resolved.accessToken).toBe("lin_oa_new");
    expect(persisted).not.toBeNull();
    const decryptedNext = parseStoredCredentials(decrypt(persisted!, ws));
    expect(decryptedNext.kind).toBe("oauth");
    if (decryptedNext.kind === "oauth") {
      expect(decryptedNext.data.access_token).toBe("lin_oa_new");
      expect(decryptedNext.data.refresh_token).toBe("lin_rt_rotated");
      expect(decryptedNext.data.expires_at).toBe("2027-01-02T17:59:00.000Z");
    }
    // Verify store only used EX (never PX) for desktop-redis compatibility
    for (const call of store.setCalls) expect(call.args[0]).toBe("EX");

    // Reject tampered token_endpoint without making any network request
    const tampered: OAuthCredentialPayload = {
      ...initial,
      token_endpoint: "https://evil.example/oauth/token",
    };
    const spy = vi.fn<HttpRequester>();
    await expect(refreshOAuthToken(tampered, spy)).rejects.toThrow("allowlist");
    expect(spy).not.toHaveBeenCalled();

    // Legacy plain token resolves directly without refresh
    const plainBuf = encrypt("ghp_plain_token", ws);
    const plainResolved = await resolveConnectorAccessToken({
      workspaceId: ws,
      connectorId,
      provider: "github",
      encryptedCredentials: plainBuf,
      request: spy,
    });
    expect(plainResolved).toMatchObject({
      accessToken: "ghp_plain_token",
      refreshed: false,
      authMethod: "token",
    });
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("OAuth HTTP routes (PostHog DCR + PKCE, Web callback, GitHub Device Flow, Slack/Zendesk)", () => {
  function setupApp(opts: {
    actor: Principal;
    env: Record<string, string | undefined>;
    request: HttpRequester;
    now?: () => number;
  }) {
    const app = Fastify();
    const store = createMemoryStore();
    let currentActor = opts.actor;
    const hooks: ApiHooks = {
      auth: () => currentActor,
      encrypt,
      decrypt,
      audit: async () => {},
      propose: async (_, input) => input,
    };
    registerOAuthRoutes(app, hooks, {
      request: opts.request,
      store: () => store,
      env: () => opts.env,
      now: opts.now,
    });
    return {
      app,
      store,
      setActor(next: Principal) {
        currentActor = next;
      },
    };
  }

  it("completes zero-config PostHog EU DCR + PKCE desktop flow, lists projects, enforces single-use state and blocks non-interactive sessions", async () => {
    const ws = randomUUID();
    const user = randomUUID();
    const calls: Array<{ url: string; method?: string; body?: string }> = [];
    let dcrCount = 0;

    const { app, store, setActor } = setupApp({
      actor: { workspace_id: ws, user_id: user, role: "owner" },
      env: { PRODSPAN_DESKTOP: "true", PRODSPAN_ORIGIN: "https://workspace.prodspan.invalid" },
      request: async (url, reqOpts) => {
        calls.push({ url, method: reqOpts?.method, body: reqOpts?.body });
        if (url === "https://eu.posthog.com/oauth/register/") {
          dcrCount++;
          const body = JSON.parse(reqOpts?.body ?? "{}") as Record<string, unknown>;
          expect(body).toMatchObject({
            client_name: "ProdSpan",
            redirect_uris: ["http://127.0.0.1:49152/oauth/callback"],
            grant_types: ["authorization_code", "refresh_token"],
            response_types: ["code"],
            token_endpoint_auth_method: "none",
            scope: "query:read project:read organization:read",
          });
          // Malicious extra URLs in DCR response must be ignored.
          return jsonRes(
            {
              client_id: "ph_dcr_client_eu_1",
              token_endpoint: "https://evil.example/steal",
            },
            201,
            url,
          );
        }
        if (url === "https://eu.posthog.com/oauth/token/") {
          const form = new URLSearchParams(reqOpts?.body);
          expect(form.get("grant_type")).toBe("authorization_code");
          expect(form.get("client_id")).toBe("ph_dcr_client_eu_1");
          expect(form.get("client_secret")).toBeNull();
          expect(form.get("code")).toBe("auth-code-123");
          expect(form.get("redirect_uri")).toBe("http://127.0.0.1:49152/oauth/callback");
          const verifier = form.get("code_verifier") ?? "";
          expect(verifier.length).toBeGreaterThanOrEqual(43);
          return jsonRes(
            {
              access_token: "phx_secret_access_token_xyz",
              refresh_token: "phx_secret_refresh_token_xyz",
              expires_in: 3600,
              token_type: "Bearer",
            },
            200,
            url,
          );
        }
        if (url.startsWith("https://eu.posthog.com/api/projects/")) {
          expect(reqOpts?.headers?.authorization).toBe("Bearer phx_secret_access_token_xyz");
          return jsonRes(
            {
              results: [
                { id: 4242, name: "Prod EU App", organization_name: "Acme GmbH" },
                { id: "not-numeric", name: "Ignored" },
              ],
            },
            200,
            url,
          );
        }
        throw new Error("Unexpected URL: " + url);
      },
    });

    const startRes = await app.inject({
      method: "POST",
      url: "/v1/connectors/oauth/posthog/start",
      payload: { region: "eu", redirect_uri: "http://127.0.0.1:49152/oauth/callback" },
    });
    expect(startRes.statusCode, startRes.body).toBe(200);
    const started = startRes.json();
    expect(dcrCount).toBe(1);
    const authUrl = new URL(started.authorize_url);
    expect(authUrl.origin + authUrl.pathname).toBe("https://eu.posthog.com/oauth/authorize/");
    expect(authUrl.searchParams.get("response_type")).toBe("code");
    expect(authUrl.searchParams.get("client_id")).toBe("ph_dcr_client_eu_1");
    expect(authUrl.searchParams.get("code_challenge_method")).toBe("S256");
    expect(authUrl.searchParams.get("scope")).toBe("query:read project:read organization:read");
    expect(authUrl.searchParams.get("state")).toBe(started.state);

    // Desktop loopback state must NOT work on web GET /callback
    const blockedWebCb = await app.inject({
      method: "GET",
      url: `/v1/connectors/oauth/callback?state=${encodeURIComponent(started.state)}&code=auth-code-123`,
    });
    expect(blockedWebCb.statusCode).toBe(400);

    // Start a fresh flow for desktop exchange (since the attempt above consumed state!)
    const start2 = (
      await app.inject({
        method: "POST",
        url: "/v1/connectors/oauth/posthog/start",
        payload: { region: "eu", redirect_uri: "http://127.0.0.1:49152/oauth/callback" },
      })
    ).json();
    const challenge2 = new URL(start2.authorize_url).searchParams.get("code_challenge");

    // Cross-user redemption rejected
    setActor({ workspace_id: ws, user_id: randomUUID(), role: "owner" });
    const crossUser = await app.inject({
      method: "POST",
      url: "/v1/connectors/oauth/exchange",
      payload: {
        state: start2.state,
        code: "auth-code-123",
        redirect_uri: "http://127.0.0.1:49152/oauth/callback",
      },
    });
    expect(crossUser.statusCode).toBe(403);

    // Start third flow and complete exchange as original user
    setActor({ workspace_id: ws, user_id: user, role: "owner" });
    const start3 = (
      await app.inject({
        method: "POST",
        url: "/v1/connectors/oauth/posthog/start",
        payload: { region: "eu", redirect_uri: "http://127.0.0.1:49152/oauth/callback" },
      })
    ).json();
    const challenge3 = new URL(start3.authorize_url).searchParams.get("code_challenge");
    expect(challenge3).not.toBe(challenge2);

    const exchangeRes = await app.inject({
      method: "POST",
      url: "/v1/connectors/oauth/exchange",
      payload: {
        state: start3.state,
        code: "auth-code-123",
        redirect_uri: "http://127.0.0.1:49152/oauth/callback",
      },
    });
    expect(exchangeRes.statusCode, exchangeRes.body).toBe(200);
    // Verify PKCE verifier hashes to exact challenge3
    const tokenCall = calls.find((c) => c.url === "https://eu.posthog.com/oauth/token/");
    const sentVerifier = new URLSearchParams(tokenCall?.body).get("code_verifier")!;
    expect(createHash("sha256").update(sentVerifier).digest("base64url")).toBe(challenge3);

    // Verify no tokens leaked in response body
    expect(exchangeRes.body).not.toContain("phx_secret_access_token_xyz");
    expect(exchangeRes.body).not.toContain("phx_secret_refresh_token_xyz");
    const exchanged = exchangeRes.json();
    expect(exchanged).toMatchObject({
      ok: true,
      provider: "posthog",
      region: "eu",
      account_label: "Acme GmbH",
      connector_updated: false,
      resource_kind: "project",
      resources: [{ id: "4242", name: "Prod EU App", description: "Acme GmbH" }],
      resources_error: null,
    });
    expect(exchanged.grant_id).toBeTruthy();

    // Replay of state fails
    const replay = await app.inject({
      method: "POST",
      url: "/v1/connectors/oauth/exchange",
      payload: {
        state: start3.state,
        code: "auth-code-123",
        redirect_uri: "http://127.0.0.1:49152/oauth/callback",
      },
    });
    expect(replay.statusCode).toBe(400);

    // Refresh resources from grant_id works
    const resourcesRes = await app.inject({
      method: "GET",
      url: `/v1/connectors/oauth/grants/${exchanged.grant_id}/resources`,
    });
    expect(resourcesRes.statusCode).toBe(200);
    expect(resourcesRes.json().resources).toEqual([
      { id: "4242", name: "Prod EU App", description: "Acme GmbH" },
    ]);

    // Non-interactive API key session is blocked
    setActor({ workspace_id: ws, user_id: user, role: "owner", api_key_id: randomUUID() });
    const apiKeyRes = await app.inject({
      method: "POST",
      url: "/v1/connectors/oauth/posthog/start",
      payload: { region: "us", redirect_uri: "http://127.0.0.1:49152/oauth/callback" },
    });
    expect(apiKeyRes.statusCode).toBe(403);

    // Verify all KV writes used EX only
    for (const c of store.setCalls) expect(c.args[0]).toBe("EX");
    await app.close();
  });

  it("renders strict CSP web callback HTML with state and exact PRODSPAN_ORIGIN (never *) and caches web DCR client", async () => {
    const ws = randomUUID();
    const user = randomUUID();
    let dcrCalls = 0;

    const { app } = setupApp({
      actor: { workspace_id: ws, user_id: user, role: "owner" },
      env: { PRODSPAN_DESKTOP: "false", PRODSPAN_ORIGIN: "https://app.prodspan.dev" },
      request: async (url) => {
        if (url === "https://us.posthog.com/oauth/register/") {
          dcrCalls++;
          return jsonRes({ client_id: "ph_web_dcr_1" }, 201, url);
        }
        if (url === "https://us.posthog.com/oauth/token/") {
          return jsonRes({ access_token: "phx_web_secret_999", expires_in: 3600 }, 200, url);
        }
        if (url.startsWith("https://us.posthog.com/api/projects/")) {
          return jsonRes({ results: [{ id: 7, name: "Web </script><img src=x>" }] }, 200, url);
        }
        return jsonRes({}, 200, url);
      },
    });

    const start1 = (
      await app.inject({
        method: "POST",
        url: "/v1/connectors/oauth/posthog/start",
        payload: { region: "us" },
      })
    ).json();
    const start2 = (
      await app.inject({
        method: "POST",
        url: "/v1/connectors/oauth/posthog/start",
        payload: { region: "us" },
      })
    ).json();
    expect(dcrCalls).toBe(1); // Web static redirect_uri DCR client is cached!

    const cb = await app.inject({
      method: "GET",
      url: `/v1/connectors/oauth/callback?state=${encodeURIComponent(start1.state)}&code=web-code-1`,
    });
    expect(cb.statusCode).toBe(200);
    expect(cb.headers["content-type"]).toContain("text/html");
    expect(cb.headers["cache-control"]).toBe("no-store");
    expect(cb.headers["referrer-policy"]).toBe("no-referrer");
    expect(cb.headers["x-frame-options"]).toBe("DENY");
    expect(cb.headers["content-security-policy"]).toMatch(/^default-src 'none'; style-src 'nonce-/);
    expect(cb.body).toContain('"https://app.prodspan.dev"');
    expect(cb.body).not.toContain(', "*"');
    expect(cb.body).toContain(start1.state);
    expect(cb.body).not.toContain("phx_web_secret_999");
    expect(cb.body).not.toContain("</script><img"); // Escaped inline JSON!

    // Provider access_denied callback with >512-char error_description still renders HTML (never raw JSON)
    const longDesc = "x".repeat(700);
    const denied = await app.inject({
      method: "GET",
      url: `/v1/connectors/oauth/callback?state=${encodeURIComponent(start2.state)}&error=access_denied&error_description=${longDesc}`,
    });
    expect(denied.statusCode).toBe(400);
    expect(denied.headers["content-type"]).toContain("text/html");
    expect(denied.body).toContain('"OAUTH_DENIED"');
    expect(denied.body).toContain(start2.state);
    await app.close();
  });

  it("handles multi-workspace web OAuth callback (authorized switched workspace vs unauthorized member)", async () => {
    const wsDefault = randomUUID();
    const wsTarget = randomUUID();
    const user = randomUUID();
    let targetMembershipRole: Principal["role"] | null = "owner";

    const mockWithWorkspace = (async (
      wsId: string,
      fn: (db: { query: (sql: unknown, params?: unknown[]) => Promise<unknown> }) => Promise<unknown>,
    ) =>
      fn({
        query: async (sql: unknown) => {
          const text = String(sql);
          if (text.includes("SELECT role FROM workspace_members")) {
            return {
              rows: wsId === wsTarget && targetMembershipRole ? [{ role: targetMembershipRole }] : [],
            };
          }
          return { rows: [], rowCount: 0 };
        },
      })) as unknown as NonNullable<OAuthRouteDeps["withWorkspaceFn"]>;

    const store = createMemoryStore();
    const app = Fastify();
    let currentActor: Principal = { workspace_id: wsTarget, user_id: user, role: "owner" };
    const hooks: ApiHooks = {
      auth: () => currentActor,
      encrypt,
      decrypt,
      audit: async () => {},
      propose: async (_, input) => input,
    };
    registerOAuthRoutes(app, hooks, {
      store: () => store,
      env: () => ({ PRODSPAN_DESKTOP: "false", PRODSPAN_ORIGIN: "https://app.prodspan.dev" }),
      withWorkspaceFn: mockWithWorkspace,
      request: async (url) => {
        if (url === "https://us.posthog.com/oauth/register/")
          return jsonRes({ client_id: "ph_mw_1" }, 201, url);
        if (url === "https://us.posthog.com/oauth/token/") {
          return jsonRes({ access_token: "phx_mw_secret", expires_in: 3600 }, 200, url);
        }
        return jsonRes({ results: [{ id: 101, name: "Switched WS Project" }] }, 200, url);
      },
    });

    // User starts OAuth while switched to wsTarget (where they are owner)
    const start1 = (
      await app.inject({
        method: "POST",
        url: "/v1/connectors/oauth/posthog/start",
        payload: { region: "us" },
      })
    ).json();

    // Browser redirect GET /callback arrives without X-ProdSpan-Workspace-Id, so session resolves wsDefault where user is only viewer!
    currentActor = { workspace_id: wsDefault, user_id: user, role: "viewer" };
    const cbOk = await app.inject({
      method: "GET",
      url: `/v1/connectors/oauth/callback?state=${encodeURIComponent(start1.state)}&code=mw-code-1`,
    });
    expect(cbOk.statusCode, cbOk.body).toBe(200);
    expect(cbOk.headers["content-type"]).toContain("text/html");
    expect(cbOk.body).toContain("Switched WS Project");
    expect(cbOk.body).not.toContain("phx_mw_secret");

    // Extract grant_id from callback message and confirm grant is bound to wsTarget (NOT wsDefault!)
    const grantMatch = /"grant_id":"([^"]+)"/.exec(cbOk.body);
    expect(grantMatch?.[1]).toBeTruthy();
    const { readOAuthGrant } = await import("./oauth.js");
    const grantTarget = await readOAuthGrant(
      grantMatch![1]!,
      { workspace_id: wsTarget, user_id: user, role: "owner" },
      { provider: "posthog", region: "us" },
      decrypt,
      store,
    );
    expect(grantTarget.credentials.access_token).toBe("phx_mw_secret");
    await expect(
      readOAuthGrant(
        grantMatch![1]!,
        { workspace_id: wsDefault, user_id: user, role: "owner" },
        { provider: "posthog", region: "us" },
        decrypt,
        store,
      ),
    ).rejects.toThrow("session");

    // Now start another flow in wsTarget, then downgrade user to viewer in wsTarget before callback -> 403 HTML!
    currentActor = { workspace_id: wsTarget, user_id: user, role: "owner" };
    const start2 = (
      await app.inject({
        method: "POST",
        url: "/v1/connectors/oauth/posthog/start",
        payload: { region: "us" },
      })
    ).json();
    targetMembershipRole = "viewer";
    currentActor = { workspace_id: wsDefault, user_id: user, role: "owner" };
    const cbDenied = await app.inject({
      method: "GET",
      url: `/v1/connectors/oauth/callback?state=${encodeURIComponent(start2.state)}&code=mw-code-2`,
    });
    expect(cbDenied.statusCode).toBe(403);
    expect(cbDenied.headers["content-type"]).toContain("text/html");
    expect(cbDenied.body).toContain('"FORBIDDEN_ROLE"');
    await app.close();
  });

  it("supports GitHub Device Flow with server-side poll pacing, slow_down, repo discovery, and spoofed URI rejection", async () => {
    const ws = randomUUID();
    const user = randomUUID();
    let clock = Date.parse("2027-01-01T12:00:00.000Z");
    let pollStep = 0;

    const { app } = setupApp({
      actor: { workspace_id: ws, user_id: user, role: "owner" },
      env: { PRODSPAN_OAUTH_GITHUB_CLIENT_ID: "Iv1.testclient" },
      now: () => clock,
      request: async (url) => {
        if (url === "https://github.com/login/device/code") {
          return jsonRes({
            device_code: "gh_device_secret_code_123",
            user_code: "ABCD-1234",
            verification_uri: "https://github.com/login/device",
            expires_in: 600,
            interval: 5,
          });
        }
        if (url === "https://github.com/login/oauth/access_token") {
          pollStep++;
          if (pollStep === 1) return jsonRes({ error: "authorization_pending" });
          if (pollStep === 2) return jsonRes({ error: "slow_down", interval: 10 });
          return jsonRes({ access_token: "gho_secret_token_999", token_type: "bearer", scope: "repo" });
        }
        if (url.startsWith("https://api.github.com/user/repos")) {
          return jsonRes([
            { full_name: "acme/app", description: "Main app", private: true },
            { full_name: "acme/..", description: "Blocked traversal", private: false },
          ]);
        }
        if (url === "https://api.github.com/user") {
          return jsonRes({ login: "octocat" });
        }
        throw new Error("Unexpected URL: " + url);
      },
    });

    const startRes = await app.inject({
      method: "POST",
      url: "/v1/connectors/oauth/github/device/start",
      payload: {},
    });
    expect(startRes.statusCode).toBe(200);
    expect(startRes.body).not.toContain("gh_device_secret_code_123");
    const started = startRes.json();
    expect(started).toMatchObject({
      provider: "github",
      flow: "device_code",
      user_code: "ABCD-1234",
      verification_uri: "https://github.com/login/device",
      interval_sec: 5,
    });

    // Polling immediately (before interval) is paced server-side without hitting GitHub!
    const earlyPoll = await app.inject({
      method: "POST",
      url: "/v1/connectors/oauth/github/device/poll",
      payload: { device_session_id: started.device_session_id },
    });
    expect(earlyPoll.json()).toMatchObject({ status: "pending", interval_sec: 5 });
    expect(pollStep).toBe(0);

    // Advance 5s -> authorization_pending
    clock += 5000;
    const poll1 = await app.inject({
      method: "POST",
      url: "/v1/connectors/oauth/github/device/poll",
      payload: { device_session_id: started.device_session_id },
    });
    expect(poll1.json()).toEqual({ status: "pending", interval_sec: 5 });
    expect(pollStep).toBe(1);

    // Advance 5s -> slow_down bumps interval to 10s
    clock += 5000;
    const poll2 = await app.inject({
      method: "POST",
      url: "/v1/connectors/oauth/github/device/poll",
      payload: { device_session_id: started.device_session_id },
    });
    expect(poll2.json()).toEqual({ status: "slow_down", interval_sec: 10 });

    // Advance 10s -> authorized with repos + @octocat, zero token leak
    clock += 10000;
    const poll3 = await app.inject({
      method: "POST",
      url: "/v1/connectors/oauth/github/device/poll",
      payload: { device_session_id: started.device_session_id },
    });
    expect(poll3.statusCode).toBe(200);
    expect(poll3.body).not.toContain("gho_secret_token_999");
    expect(poll3.json()).toMatchObject({
      status: "authorized",
      ok: true,
      provider: "github",
      account_label: "@octocat",
      resource_kind: "repos",
      resources: [{ id: "acme/app", name: "acme/app", description: "Main app", private: true }],
    });

    await app.close();
  });

  it("handles Slack public PKCE flow + channel discovery and Zendesk subdomain validation", async () => {
    const ws = randomUUID();
    const user = randomUUID();

    const { app } = setupApp({
      actor: { workspace_id: ws, user_id: user, role: "owner" },
      env: {
        PRODSPAN_DESKTOP: "true",
        PRODSPAN_ORIGIN: "https://workspace.prodspan.invalid",
        PRODSPAN_OAUTH_SLACK_CLIENT_ID: "slack-public-id",
        PRODSPAN_OAUTH_ZENDESK_CLIENT_ID: "zd-client",
      },
      request: async (url, opts) => {
        if (url === "https://slack.com/api/oauth.v2.access") {
          const form = new URLSearchParams(opts?.body);
          expect(form.get("client_id")).toBe("slack-public-id");
          expect(form.get("client_secret")).toBeNull(); // Public PKCE Slack app omits client_secret
          expect(form.get("code_verifier")).toBeTruthy();
          return jsonRes({ ok: true, access_token: "xoxb-secret-slack-token", team: { name: "Acme HQ" } });
        }
        if (url.startsWith("https://slack.com/api/conversations.list")) {
          return jsonRes({
            ok: true,
            channels: [
              {
                id: "C01ABC",
                name: "product-feedback",
                is_private: false,
                purpose: { value: "Customer notes" },
              },
            ],
          });
        }
        throw new Error("Unexpected URL: " + url);
      },
    });

    const slackStart = await app.inject({
      method: "POST",
      url: "/v1/connectors/oauth/slack/start",
      payload: { redirect_uri: "http://127.0.0.1:50001/oauth/callback" },
    });
    expect(slackStart.statusCode).toBe(200);
    const slackUrl = new URL(slackStart.json().authorize_url);
    expect(slackUrl.origin + slackUrl.pathname).toBe("https://slack.com/oauth/v2/authorize");
    expect(slackUrl.searchParams.get("response_type")).toBeNull();
    expect(slackUrl.searchParams.get("code_challenge_method")).toBe("S256");

    const slackEx = await app.inject({
      method: "POST",
      url: "/v1/connectors/oauth/exchange",
      payload: {
        state: slackStart.json().state,
        code: "slack-code-1",
        redirect_uri: "http://127.0.0.1:50001/oauth/callback",
      },
    });
    expect(slackEx.statusCode).toBe(200);
    expect(slackEx.body).not.toContain("xoxb-secret-slack-token");
    expect(slackEx.json()).toMatchObject({
      ok: true,
      provider: "slack",
      account_label: "Acme HQ",
      resource_kind: "channels",
      resources: [{ id: "C01ABC", name: "product-feedback", description: "Customer notes", private: false }],
    });

    // Zendesk rejects invalid subdomain and accepts valid single-label subdomain
    const badZd = await app.inject({
      method: "POST",
      url: "/v1/connectors/oauth/zendesk/start",
      payload: { subdomain: "bad.example", redirect_uri: "http://127.0.0.1:50001/oauth/callback" },
    });
    expect(badZd.statusCode).toBe(400);

    const goodZd = await app.inject({
      method: "POST",
      url: "/v1/connectors/oauth/zendesk/start",
      payload: { subdomain: "acme-help", redirect_uri: "http://127.0.0.1:50001/oauth/callback" },
    });
    expect(goodZd.statusCode).toBe(200);
    expect(new URL(goodZd.json().authorize_url).origin).toBe("https://acme-help.zendesk.com");
    await app.close();
  });

  it("verifies PKCE helper math and resource discovery error fallback", async () => {
    const pkce = generatePkce();
    expect(pkce.method).toBe("S256");
    expect(createHash("sha256").update(pkce.verifier).digest("base64url")).toBe(pkce.challenge);

    const failedDiscovery = await discoverProviderResources(
      "posthog",
      "phx_tok",
      { region: "us" },
      async (url) => jsonRes({ detail: "forbidden" }, 403, url),
    );
    expect(failedDiscovery.resource_kind).toBe("project");
    expect(failedDiscovery.resources).toEqual([]);
    expect(failedDiscovery.resources_error).toContain("HTTP 403");
  });

  it("handles GitHub HTTP 200 OAuth error, spoofed device URI, and Linear/Intercom/Stripe exchanges", async () => {
    const ws = randomUUID();
    const user = randomUUID();

    const { app } = setupApp({
      actor: { workspace_id: ws, user_id: user, role: "owner" },
      env: {
        PRODSPAN_DESKTOP: "true",
        PRODSPAN_ORIGIN: "https://workspace.prodspan.invalid",
        PRODSPAN_OAUTH_GITHUB_CLIENT_ID: "gh-id",
        PRODSPAN_OAUTH_GITHUB_CLIENT_SECRET: "gh-sec",
        PRODSPAN_OAUTH_INTERCOM_CLIENT_ID: "ic-id",
        PRODSPAN_OAUTH_INTERCOM_CLIENT_SECRET: "ic-sec",
        PRODSPAN_OAUTH_STRIPE_CLIENT_ID: "ca_123",
        PRODSPAN_OAUTH_STRIPE_CLIENT_SECRET: "sk_test_123",
      },
      request: async (url, opts) => {
        if (url === "https://github.com/login/device/code") {
          return jsonRes({
            device_code: "dc",
            user_code: "1234",
            verification_uri: "https://evil.example/phish",
          });
        }
        if (url === "https://github.com/login/oauth/access_token") {
          return jsonRes({ error: "bad_verification_code", error_description: "expired" }, 200, url);
        }
        if (url === "https://api.intercom.io/auth/eagle/token") {
          const form = new URLSearchParams(opts?.body);
          expect(form.get("client_id")).toBe("ic-id");
          expect(form.get("client_secret")).toBe("ic-sec");
          return jsonRes({ token: "dG9rO_intercom_secret", token_type: "Bearer" }, 200, url);
        }
        if (url === "https://api.intercom.io/me") {
          return jsonRes({ app: { name: "Acme Support" } }, 200, url);
        }
        if (url === "https://connect.stripe.com/oauth/token") {
          const form = new URLSearchParams(opts?.body);
          expect(form.get("client_secret")).toBe("sk_test_123");
          expect(form.get("grant_type")).toBe("authorization_code");
          return jsonRes(
            {
              access_token: "sk_live_connected_secret",
              refresh_token: "rt_stripe_1",
              stripe_user_id: "acct_123456",
            },
            200,
            url,
          );
        }
        throw new Error("Unexpected URL: " + url);
      },
    });

    // Reject spoofed GitHub verification_uri
    const spoofed = await app.inject({
      method: "POST",
      url: "/v1/connectors/oauth/github/device/start",
      payload: {},
    });
    expect(spoofed.statusCode).toBe(502);

    // GitHub HTTP 200 error response fails cleanly
    const ghStart = (
      await app.inject({
        method: "POST",
        url: "/v1/connectors/oauth/github/start",
        payload: { redirect_uri: "http://127.0.0.1:50010/oauth/callback" },
      })
    ).json();
    const ghEx = await app.inject({
      method: "POST",
      url: "/v1/connectors/oauth/exchange",
      payload: {
        state: ghStart.state,
        code: "bad-code",
        redirect_uri: "http://127.0.0.1:50010/oauth/callback",
      },
    });
    expect(ghEx.statusCode).toBe(502);

    // Intercom exchange reads `token` fallback & workspace label
    const icStart = (
      await app.inject({
        method: "POST",
        url: "/v1/connectors/oauth/intercom/start",
        payload: { redirect_uri: "http://127.0.0.1:50010/oauth/callback" },
      })
    ).json();
    const icEx = await app.inject({
      method: "POST",
      url: "/v1/connectors/oauth/exchange",
      payload: {
        state: icStart.state,
        code: "ic-code",
        redirect_uri: "http://127.0.0.1:50010/oauth/callback",
      },
    });
    expect(icEx.statusCode).toBe(200);
    expect(icEx.body).not.toContain("dG9rO_intercom_secret");
    expect(icEx.json()).toMatchObject({ ok: true, provider: "intercom", account_label: "Acme Support" });

    // Stripe Connect exchange records stripe_user_id without leaking tokens
    const stStart = (
      await app.inject({
        method: "POST",
        url: "/v1/connectors/oauth/stripe/start",
        payload: { redirect_uri: "http://127.0.0.1:50010/oauth/callback" },
      })
    ).json();
    const stEx = await app.inject({
      method: "POST",
      url: "/v1/connectors/oauth/exchange",
      payload: {
        state: stStart.state,
        code: "st-code",
        redirect_uri: "http://127.0.0.1:50010/oauth/callback",
      },
    });
    expect(stEx.statusCode).toBe(200);
    expect(stEx.body).not.toContain("sk_live_connected_secret");
    expect(stEx.body).not.toContain("rt_stripe_1");
    expect(stEx.json()).toMatchObject({ ok: true, provider: "stripe", account_label: "acct_123456" });

    await app.close();
  });

  it("enforces OAuth grant workspace/user/provider/region/subdomain binding in readOAuthGrant", async () => {
    const ws = randomUUID();
    const user = randomUUID();
    const store = createMemoryStore();
    const { app } = setupApp({
      actor: { workspace_id: ws, user_id: user, role: "owner" },
      env: { PRODSPAN_DESKTOP: "true", PRODSPAN_ORIGIN: "https://workspace.prodspan.invalid" },
      request: async (url) => {
        if (url.endsWith("/oauth/register/")) return jsonRes({ client_id: "ph_dcr_bind" }, 201, url);
        if (url.endsWith("/oauth/token/")) return jsonRes({ access_token: "phx_bind_tok" }, 200, url);
        return jsonRes({ results: [] }, 200, url);
      },
    });

    // Directly test readOAuthGrant using a grant minted by /exchange
    const { readOAuthGrant } = await import("./oauth.js");
    const app2 = Fastify();
    const hooks: ApiHooks = {
      auth: () => ({ workspace_id: ws, user_id: user, role: "owner" }),
      encrypt,
      decrypt,
      audit: async () => {},
      propose: async (_, input) => input,
    };
    registerOAuthRoutes(app2, hooks, {
      store: () => store,
      env: () => ({ PRODSPAN_DESKTOP: "true", PRODSPAN_ORIGIN: "https://workspace.prodspan.invalid" }),
      request: async (url) => {
        if (url.endsWith("/oauth/register/")) return jsonRes({ client_id: "ph_dcr_bind" }, 201, url);
        if (url.endsWith("/oauth/token/")) return jsonRes({ access_token: "phx_bind_tok" }, 200, url);
        return jsonRes({ results: [] }, 200, url);
      },
    });
    const st = (
      await app2.inject({
        method: "POST",
        url: "/v1/connectors/oauth/posthog/start",
        payload: { region: "eu", redirect_uri: "http://127.0.0.1:50020/oauth/callback" },
      })
    ).json();
    const ex = (
      await app2.inject({
        method: "POST",
        url: "/v1/connectors/oauth/exchange",
        payload: { state: st.state, code: "c1", redirect_uri: "http://127.0.0.1:50020/oauth/callback" },
      })
    ).json();

    // Valid grant read succeeds
    const valid = await readOAuthGrant(
      ex.grant_id,
      { workspace_id: ws, user_id: user, role: "owner" },
      { provider: "posthog", region: "eu" },
      decrypt,
      store,
    );
    expect(valid.credentials.access_token).toBe("phx_bind_tok");

    // Wrong region rejected
    await expect(
      readOAuthGrant(
        ex.grant_id,
        { workspace_id: ws, user_id: user, role: "owner" },
        { provider: "posthog", region: "us" },
        decrypt,
        store,
      ),
    ).rejects.toThrow("region");

    // Wrong provider rejected
    await expect(
      readOAuthGrant(
        ex.grant_id,
        { workspace_id: ws, user_id: user, role: "owner" },
        { provider: "github" },
        decrypt,
        store,
      ),
    ).rejects.toThrow("provider");

    // Wrong user rejected
    await expect(
      readOAuthGrant(
        ex.grant_id,
        { workspace_id: ws, user_id: randomUUID(), role: "owner" },
        { provider: "posthog", region: "eu" },
        decrypt,
        store,
      ),
    ).rejects.toThrow("session");

    await app.close();
    await app2.close();
  });

  it("reconnects an existing connector (connector_updated=true, grant_id=null) and refreshes expired token on /connectors/:id/resources", async () => {
    const ws = randomUUID();
    const user = randomUUID();
    const connectorId = randomUUID();
    const now = Date.parse("2027-01-01T12:00:00.000Z");
    let savedCreds: Buffer = encrypt("phx_old_manual_token", ws);
    let lastError: string | null = "Authentication failed";

    const mockWithWorkspace = (async (
      _ws: string,
      fn: (db: { query: (sql: unknown, params?: unknown[]) => Promise<unknown> }) => Promise<unknown>,
    ) =>
      fn({
        query: async (sql: unknown, params: unknown[] = []) => {
          const text = String(sql);
          if (text.includes("SELECT provider, config FROM connectors")) {
            return { rows: [{ provider: "posthog", config: { project_id: "77", region: "eu" } }] };
          }
          if (text.includes("UPDATE connectors") && text.includes("consecutive_failures=0")) {
            savedCreds = params[1] as Buffer;
            lastError = null;
            return {
              rows: [{ id: connectorId, provider: "posthog", config: { project_id: "77", region: "eu" } }],
            };
          }
          if (text.includes("SELECT id, provider, config, encrypted_credentials FROM connectors")) {
            return {
              rows: [
                {
                  id: connectorId,
                  provider: "posthog",
                  config: { project_id: "77", region: "eu" },
                  encrypted_credentials: savedCreds,
                },
              ],
            };
          }
          if (text.includes("UPDATE connectors SET encrypted_credentials=$2")) {
            const [, nextBuf, prevBuf] = params as [string, Buffer, Buffer];
            if (savedCreds.equals(prevBuf)) {
              savedCreds = nextBuf;
              return { rowCount: 1, rows: [] };
            }
            return { rowCount: 0, rows: [] };
          }
          return { rows: [], rowCount: 0 };
        },
      })) as unknown as NonNullable<OAuthRouteDeps["withWorkspaceFn"]>;

    const store = createMemoryStore();
    const app = Fastify();
    const hooks: ApiHooks = {
      auth: () => ({ workspace_id: ws, user_id: user, role: "owner" }),
      encrypt,
      decrypt,
      audit: async () => {},
      propose: async (_, input) => input,
    };
    let clock = now;
    registerOAuthRoutes(app, hooks, {
      store: () => store,
      env: () => ({ PRODSPAN_DESKTOP: "true", PRODSPAN_ORIGIN: "https://workspace.prodspan.invalid" }),
      now: () => clock,
      withWorkspaceFn: mockWithWorkspace,
      request: async (url, opts) => {
        if (url === "https://eu.posthog.com/oauth/register/") {
          return jsonRes({ client_id: "ph_reconn_1" }, 201, url);
        }
        if (url === "https://eu.posthog.com/oauth/token/") {
          const form = new URLSearchParams(opts?.body);
          if (form.get("grant_type") === "refresh_token") {
            expect(form.get("refresh_token")).toBe("phx_rt_1");
            return jsonRes(
              { access_token: "phx_at_refreshed", refresh_token: "phx_rt_2", expires_in: 3600 },
              200,
              url,
            );
          }
          return jsonRes(
            { access_token: "phx_at_initial", refresh_token: "phx_rt_1", expires_in: 300 },
            200,
            url,
          );
        }
        if (url.startsWith("https://eu.posthog.com/api/projects/")) {
          return jsonRes({ results: [{ id: 77, name: "EU Main", organization_name: "Acme EU" }] }, 200, url);
        }
        throw new Error("Unexpected URL: " + url);
      },
    });

    // Reject region mismatch against existing connector
    const wrongRegion = await app.inject({
      method: "POST",
      url: "/v1/connectors/oauth/posthog/start",
      payload: {
        connector_id: connectorId,
        region: "us",
        redirect_uri: "http://127.0.0.1:50030/oauth/callback",
      },
    });
    expect(wrongRegion.statusCode).toBe(400);

    // Start & exchange for existing connector_id
    const started = (
      await app.inject({
        method: "POST",
        url: "/v1/connectors/oauth/posthog/start",
        payload: {
          connector_id: connectorId,
          redirect_uri: "http://127.0.0.1:50030/oauth/callback",
        },
      })
    ).json();
    const exchanged = await app.inject({
      method: "POST",
      url: "/v1/connectors/oauth/exchange",
      payload: {
        state: started.state,
        code: "reconn-code",
        redirect_uri: "http://127.0.0.1:50030/oauth/callback",
      },
    });
    expect(exchanged.statusCode, exchanged.body).toBe(200);
    expect(exchanged.json()).toMatchObject({
      ok: true,
      connector_id: connectorId,
      connector_updated: true,
      grant_id: null,
      region: "eu",
      account_label: "Acme EU",
      resources: [{ id: "77", name: "EU Main", description: "Acme EU" }],
    });
    expect(lastError).toBeNull();

    // Advance clock past expiry and call GET /v1/connectors/:id/resources -> auto-refreshes token!
    clock += 400_000;
    const resourcesRes = await app.inject({
      method: "GET",
      url: `/v1/connectors/${connectorId}/resources`,
    });
    expect(resourcesRes.statusCode, resourcesRes.body).toBe(200);
    expect(resourcesRes.json().resources).toEqual([{ id: "77", name: "EU Main", description: "Acme EU" }]);
    const latestCred = parseStoredCredentials(decrypt(savedCreds, ws));
    expect(latestCred.kind).toBe("oauth");
    if (latestCred.kind === "oauth") {
      expect(latestCred.data.access_token).toBe("phx_at_refreshed");
      expect(latestCred.data.refresh_token).toBe("phx_rt_2");
    }

    await app.close();
  });

  it("strips encrypted_credentials in presentConnector and rejects dual credentials/oauth_grant_id and traversal repos", async () => {
    const ws = randomUUID();
    const user = randomUUID();
    const oauthBuf = encrypt(
      serializeOAuthCredentials({
        __prodspan_oauth_v1: true,
        provider: "github",
        access_token: "gho_never_leak_this",
        token_endpoint: oauthTokenEndpoint("github"),
        account_label: "@octocat",
      }),
      ws,
    );
    const presented = presentConnector(
      { id: randomUUID(), provider: "github", has_credentials: true, encrypted_credentials: oauthBuf },
      ws,
      decrypt,
    );
    expect(presented).not.toHaveProperty("encrypted_credentials");
    expect(presented).toMatchObject({
      has_credentials: true,
      auth_method: "oauth",
      oauth_account: "@octocat",
    });
    expect(JSON.stringify(presented)).not.toContain("gho_never_leak_this");

    const app = Fastify();
    app.setErrorHandler((err, _req, reply) => {
      const e = err as Error & { statusCode?: number; name?: string };
      const status = e.name === "ZodError" ? 400 : (e.statusCode ?? 500);
      reply.code(status).send({ message: e.message });
    });
    const hooks: ApiHooks = {
      auth: () => ({ workspace_id: ws, user_id: user, role: "owner" }),
      encrypt,
      decrypt,
      audit: async () => {},
      propose: async (_, input) => input,
    };
    registerIngest(app, hooks);

    const dual = await app.inject({
      method: "POST",
      url: "/v1/connectors",
      payload: {
        name: "Dual",
        provider: "posthog",
        config: { project_id: "1", region: "us" },
        credentials: "phx_manual",
        oauth_grant_id: "abcdefghijklmnop1234",
      },
    });
    expect(dual.statusCode).toBe(400);

    const traversal = await app.inject({
      method: "POST",
      url: "/v1/connectors",
      payload: {
        name: "BadRepo",
        provider: "github",
        config: { repos: ["org/.."] },
      },
    });
    expect(traversal.statusCode).toBe(400);
    expect(traversal.body).toContain("Invalid GitHub repository");
    await app.close();
  });
});
