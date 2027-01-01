import { createHash, randomBytes } from "node:crypto";
import { withWorkspace } from "@prodspan/db";
import type { ApiHooks, Principal } from "@prodspan/domain";
import { decrypt, encrypt } from "@prodspan/security";
import { type SafeRequest, type SafeResponse, safeRequest } from "@prodspan/security/ssrf";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { object } from "./adapters.js";
import { error, redis } from "./queue.js";
import { sha } from "./scrubber.js";

export const ALL_CONNECTOR_PROVIDERS = [
  "github",
  "linear",
  "stripe",
  "intercom",
  "zendesk",
  "slack",
  "posthog",
  "custom_webhook",
] as const;
export type ConnectorProvider = (typeof ALL_CONNECTOR_PROVIDERS)[number];

export const OAUTH_PROVIDERS = [
  "posthog",
  "github",
  "linear",
  "slack",
  "intercom",
  "zendesk",
  "stripe",
] as const;
export type OAuthProvider = (typeof OAUTH_PROVIDERS)[number];

export type OAuthFlowKind = "authorization_code" | "device_code";
export type OAuthResourceKind = "project" | "repos" | "channels" | null;

export type OAuthResource = {
  id: string;
  name: string;
  description?: string;
  private?: boolean;
};

export type OAuthProviderCapability = {
  provider: ConnectorProvider;
  supported: boolean;
  enabled: boolean;
  mode: "dcr" | "client" | "device" | "none";
  flows: OAuthFlowKind[];
  zero_config: boolean;
  needs_client_config: boolean;
  pkce: boolean;
  supports_refresh: boolean;
  requires_region: boolean;
  requires_subdomain: boolean;
  resource_kind: OAuthResourceKind;
  scopes: string[];
  env_vars: string[];
};

export type OAuthCredentialPayload = {
  __prodspan_oauth_v1: true;
  provider: OAuthProvider;
  access_token: string;
  refresh_token?: string;
  token_type?: string;
  expires_at?: string;
  scope?: string;
  client_id?: string;
  token_endpoint: string;
  region?: "us" | "eu";
  subdomain?: string;
  account_label?: string;
  dcr?: boolean;
};

export type StoredCredentials =
  { kind: "token"; access_token: string } | { kind: "oauth"; data: OAuthCredentialPayload };

export type HttpRequester = (url: string, options?: SafeRequest) => Promise<SafeResponse>;

export type OAuthKvStore = {
  get(key: string): Promise<string | null>;
  getdel(key: string): Promise<string | null>;
  set: {
    (key: string, value: string, secondsToken: "EX", seconds: number): Promise<unknown>;
    (key: string, value: string, secondsToken: "EX", seconds: number, nxToken: "NX"): Promise<unknown>;
  };
  del(...keys: string[]): Promise<unknown>;
};

export type OAuthExchangeResult = {
  ok: true;
  provider: OAuthProvider;
  grant_id: string | null;
  expires_at: string | null;
  account_label: string | null;
  region: "us" | "eu" | null;
  subdomain: string | null;
  connector_id: string | null;
  connector_updated: boolean;
  resource_kind: OAuthResourceKind;
  resources: OAuthResource[];
  resources_error: string | null;
};

const PERSONAL_ORIGIN = "https://workspace.prodspan.invalid";
const GITHUB_DEVICE_CODE_ENDPOINT = "https://github.com/login/device/code";
const GITHUB_DEVICE_VERIFICATION_URI = "https://github.com/login/device";
const STATE_TTL_SEC = 600;
const GRANT_TTL_SEC = 900;
const DCR_CACHE_TTL_SEC = 86400;
const REFRESH_SKEW_MS = 120_000;
const REFRESH_LOCK_TTL_SEC = 30;
const uuidSchema = z.string().uuid();
const oauthProviderSchema = z.enum(OAUTH_PROVIDERS);

const PROVIDER_LABELS: Record<ConnectorProvider, string> = {
  posthog: "PostHog",
  github: "GitHub",
  linear: "Linear",
  slack: "Slack",
  intercom: "Intercom",
  zendesk: "Zendesk",
  stripe: "Stripe",
  custom_webhook: "Custom webhook",
};

export function providerDisplayName(provider: string): string {
  return PROVIDER_LABELS[provider as ConnectorProvider] ?? provider;
}

export function isOAuthProvider(value: string): value is OAuthProvider {
  return (OAUTH_PROVIDERS as readonly string[]).includes(value);
}

export function isValidPostHogRegion(value: unknown): value is "us" | "eu" {
  return value === "us" || value === "eu";
}

export function isValidPostHogProjectId(value: unknown): value is string {
  return typeof value === "string" && /^\d{1,20}$/.test(value);
}

export function isValidSubdomain(value: unknown): value is string {
  return typeof value === "string" && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(value);
}

export function isValidGitHubRepo(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[\w.-]+\/[\w.-]+$/.test(value) &&
    !value.split("/").some((part) => /^\.{1,2}$/.test(part))
  );
}

export function isValidSlackChannelId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Z0-9]{1,40}$/.test(value);
}

export function isValidDcrClientId(value: unknown): value is string {
  return typeof value === "string" && value.length >= 1 && value.length <= 256 && !/[\s\p{Cc}]/u.test(value);
}

export function scrubErrorDetail(raw: string, maxLen = 140): string {
  const cleaned = raw
    .replace(/\b(?:Bearer|Basic|Token)\s+\S+/gi, "[redacted]")
    .replace(
      /\b(?:gh[opusr]|github_pat|phx|phc|lin_api|lin_oa|lin_rt|xapp|sk_live|sk_test|rk_live|rk_test|whsec|ps_(?:ing|qry|adm|mcp|brg))_[A-Za-z0-9._-]{4,}/gi,
      "[redacted]",
    )
    .replace(/\bxox[baprs]-[A-Za-z0-9-]{6,}/gi, "[redacted]")
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[email]")
    .replace(/(https?:\/\/[^\s?#]+)\?[^\s#]+/gi, "$1")
    .replace(/[\r\n\t\p{Cc}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen - 1) + "…" : cleaned;
}

export function parseStoredCredentials(raw: string): StoredCredentials {
  if (raw.startsWith("{")) {
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (
        parsed &&
        typeof parsed === "object" &&
        !Array.isArray(parsed) &&
        (parsed as Record<string, unknown>).__prodspan_oauth_v1 === true &&
        typeof (parsed as Record<string, unknown>).access_token === "string" &&
        ((parsed as Record<string, unknown>).access_token as string).length > 0 &&
        typeof (parsed as Record<string, unknown>).provider === "string" &&
        isOAuthProvider((parsed as Record<string, unknown>).provider as string) &&
        typeof (parsed as Record<string, unknown>).token_endpoint === "string"
      ) {
        return { kind: "oauth", data: parsed as OAuthCredentialPayload };
      }
    } catch {
      // Legacy plain API token string.
    }
  }
  return { kind: "token", access_token: raw };
}

export function serializeOAuthCredentials(data: OAuthCredentialPayload): string {
  return JSON.stringify({
    __prodspan_oauth_v1: true,
    provider: data.provider,
    access_token: data.access_token,
    ...(data.refresh_token ? { refresh_token: data.refresh_token } : {}),
    ...(data.token_type ? { token_type: data.token_type } : {}),
    ...(data.expires_at ? { expires_at: data.expires_at } : {}),
    ...(data.scope ? { scope: data.scope } : {}),
    ...(data.client_id ? { client_id: data.client_id } : {}),
    token_endpoint: data.token_endpoint,
    ...(data.region ? { region: data.region } : {}),
    ...(data.subdomain ? { subdomain: data.subdomain } : {}),
    ...(data.account_label ? { account_label: data.account_label } : {}),
    ...(data.dcr ? { dcr: true } : {}),
  } satisfies OAuthCredentialPayload);
}

export function inspectEncryptedCredentials(
  encrypted: Buffer | null | undefined,
  workspaceId: string,
  decryptFn: (value: Buffer, ws: string) => string = decrypt,
): { auth_method: "oauth" | "token" | null; oauth_account: string | null } {
  if (!encrypted) return { auth_method: null, oauth_account: null };
  try {
    const parsed = parseStoredCredentials(decryptFn(encrypted, workspaceId));
    if (parsed.kind === "oauth") {
      return { auth_method: "oauth", oauth_account: parsed.data.account_label ?? null };
    }
    return { auth_method: "token", oauth_account: null };
  } catch {
    return { auth_method: "token", oauth_account: null };
  }
}

export function generatePkce() {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge, method: "S256" as const };
}

export function oauthAuthorizeEndpoint(
  provider: OAuthProvider,
  opts: { region?: "us" | "eu"; subdomain?: string } = {},
): string {
  switch (provider) {
    case "posthog": {
      if (!isValidPostHogRegion(opts.region)) throw error(400, "Choose a PostHog region (us or eu)");
      return `https://${opts.region}.posthog.com/oauth/authorize/`;
    }
    case "github":
      return "https://github.com/login/oauth/authorize";
    case "linear":
      return "https://linear.app/oauth/authorize";
    case "slack":
      return "https://slack.com/oauth/v2/authorize";
    case "intercom":
      return "https://app.intercom.com/oauth";
    case "zendesk": {
      if (!isValidSubdomain(opts.subdomain)) throw error(400, "Invalid Zendesk subdomain");
      return `https://${opts.subdomain}.zendesk.com/oauth/authorizations/new`;
    }
    case "stripe":
      return "https://connect.stripe.com/oauth/authorize";
  }
}

export function oauthTokenEndpoint(
  provider: OAuthProvider,
  opts: { region?: "us" | "eu"; subdomain?: string } = {},
): string {
  switch (provider) {
    case "posthog": {
      if (!isValidPostHogRegion(opts.region)) throw error(400, "Choose a PostHog region (us or eu)");
      return `https://${opts.region}.posthog.com/oauth/token/`;
    }
    case "github":
      return "https://github.com/login/oauth/access_token";
    case "linear":
      return "https://api.linear.app/oauth/token";
    case "slack":
      return "https://slack.com/api/oauth.v2.access";
    case "intercom":
      return "https://api.intercom.io/auth/eagle/token";
    case "zendesk": {
      if (!isValidSubdomain(opts.subdomain)) throw error(400, "Invalid Zendesk subdomain");
      return `https://${opts.subdomain}.zendesk.com/oauth/tokens`;
    }
    case "stripe":
      return "https://connect.stripe.com/oauth/token";
  }
}

function posthogDcrEndpoint(region: "us" | "eu"): string {
  return `https://${region}.posthog.com/oauth/register/`;
}

function configuredScopes(
  env: Record<string, string | undefined>,
  envKey: string,
  defaults: string[],
  separator: " " | ",",
): string[] {
  const raw = env[envKey]?.trim();
  if (!raw) return defaults;
  const parts = raw
    .split(separator === "," ? /[,\s]+/ : /\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return parts.length ? parts : defaults;
}

type ProviderEnvConfig = {
  clientId?: string;
  clientSecret?: string;
  scopes: string[];
  pkce: boolean;
  deviceFlow?: boolean;
};

function providerEnvConfig(
  provider: OAuthProvider,
  env: Record<string, string | undefined> = process.env,
): ProviderEnvConfig {
  switch (provider) {
    case "posthog":
      return {
        clientId: env.PRODSPAN_OAUTH_POSTHOG_CLIENT_ID?.trim() || undefined,
        clientSecret: env.PRODSPAN_OAUTH_POSTHOG_CLIENT_SECRET?.trim() || undefined,
        scopes: configuredScopes(
          env,
          "PRODSPAN_OAUTH_POSTHOG_SCOPES",
          ["query:read", "project:read", "organization:read"],
          " ",
        ),
        pkce: true,
      };
    case "github":
      return {
        clientId: env.PRODSPAN_OAUTH_GITHUB_CLIENT_ID?.trim() || undefined,
        clientSecret: env.PRODSPAN_OAUTH_GITHUB_CLIENT_SECRET?.trim() || undefined,
        scopes: configuredScopes(env, "PRODSPAN_OAUTH_GITHUB_SCOPES", ["repo", "read:user"], " "),
        pkce: true,
        deviceFlow: env.PRODSPAN_OAUTH_GITHUB_DEVICE_FLOW !== "false",
      };
    case "linear":
      return {
        clientId: env.PRODSPAN_OAUTH_LINEAR_CLIENT_ID?.trim() || undefined,
        clientSecret: env.PRODSPAN_OAUTH_LINEAR_CLIENT_SECRET?.trim() || undefined,
        scopes: configuredScopes(env, "PRODSPAN_OAUTH_LINEAR_SCOPES", ["read"], ","),
        pkce: true,
      };
    case "slack": {
      const clientSecret = env.PRODSPAN_OAUTH_SLACK_CLIENT_SECRET?.trim() || undefined;
      return {
        clientId: env.PRODSPAN_OAUTH_SLACK_CLIENT_ID?.trim() || undefined,
        clientSecret,
        scopes: configuredScopes(
          env,
          "PRODSPAN_OAUTH_SLACK_SCOPES",
          ["channels:history", "groups:history", "channels:read", "groups:read"],
          ",",
        ),
        pkce: !clientSecret || env.PRODSPAN_OAUTH_SLACK_PKCE === "true",
      };
    }
    case "intercom":
      return {
        clientId: env.PRODSPAN_OAUTH_INTERCOM_CLIENT_ID?.trim() || undefined,
        clientSecret: env.PRODSPAN_OAUTH_INTERCOM_CLIENT_SECRET?.trim() || undefined,
        scopes: configuredScopes(env, "PRODSPAN_OAUTH_INTERCOM_SCOPES", [], " "),
        pkce: false,
      };
    case "zendesk":
      return {
        clientId: env.PRODSPAN_OAUTH_ZENDESK_CLIENT_ID?.trim() || undefined,
        clientSecret: env.PRODSPAN_OAUTH_ZENDESK_CLIENT_SECRET?.trim() || undefined,
        scopes: configuredScopes(env, "PRODSPAN_OAUTH_ZENDESK_SCOPES", ["tickets:read"], " "),
        pkce: true,
      };
    case "stripe":
      return {
        clientId: env.PRODSPAN_OAUTH_STRIPE_CLIENT_ID?.trim() || undefined,
        clientSecret: env.PRODSPAN_OAUTH_STRIPE_CLIENT_SECRET?.trim() || undefined,
        scopes: configuredScopes(env, "PRODSPAN_OAUTH_STRIPE_SCOPES", ["read_write"], " "),
        pkce: false,
      };
  }
}

export function oauthCapabilities(
  env: Record<string, string | undefined> = process.env,
): Record<ConnectorProvider, OAuthProviderCapability> {
  const posthog = providerEnvConfig("posthog", env);
  const github = providerEnvConfig("github", env);
  const linear = providerEnvConfig("linear", env);
  const slack = providerEnvConfig("slack", env);
  const intercom = providerEnvConfig("intercom", env);
  const zendesk = providerEnvConfig("zendesk", env);
  const stripe = providerEnvConfig("stripe", env);

  const githubFlows: OAuthFlowKind[] = github.clientId
    ? github.clientSecret
      ? github.deviceFlow
        ? ["authorization_code", "device_code"]
        : ["authorization_code"]
      : github.deviceFlow
        ? ["device_code", "authorization_code"]
        : ["authorization_code"]
    : github.deviceFlow
      ? ["authorization_code", "device_code"]
      : ["authorization_code"];

  return {
    posthog: {
      provider: "posthog",
      supported: true,
      enabled: true,
      mode: posthog.clientId ? "client" : "dcr",
      flows: ["authorization_code"],
      zero_config: true,
      needs_client_config: false,
      pkce: true,
      supports_refresh: true,
      requires_region: true,
      requires_subdomain: false,
      resource_kind: "project",
      scopes: posthog.scopes,
      env_vars: ["PRODSPAN_OAUTH_POSTHOG_CLIENT_ID"],
    },
    github: {
      provider: "github",
      supported: true,
      enabled: Boolean(github.clientId),
      mode: github.clientId && !github.clientSecret && github.deviceFlow ? "device" : "client",
      flows: githubFlows,
      zero_config: false,
      needs_client_config: !github.clientId,
      pkce: true,
      supports_refresh: true,
      requires_region: false,
      requires_subdomain: false,
      resource_kind: "repos",
      scopes: github.scopes,
      env_vars: ["PRODSPAN_OAUTH_GITHUB_CLIENT_ID", "PRODSPAN_OAUTH_GITHUB_CLIENT_SECRET"],
    },
    linear: {
      provider: "linear",
      supported: true,
      enabled: Boolean(linear.clientId),
      mode: "client",
      flows: ["authorization_code"],
      zero_config: false,
      needs_client_config: !linear.clientId,
      pkce: true,
      supports_refresh: true,
      requires_region: false,
      requires_subdomain: false,
      resource_kind: null,
      scopes: linear.scopes,
      env_vars: ["PRODSPAN_OAUTH_LINEAR_CLIENT_ID", "PRODSPAN_OAUTH_LINEAR_CLIENT_SECRET"],
    },
    slack: {
      provider: "slack",
      supported: true,
      enabled: Boolean(slack.clientId),
      mode: "client",
      flows: ["authorization_code"],
      zero_config: false,
      needs_client_config: !slack.clientId,
      pkce: slack.pkce,
      supports_refresh: true,
      requires_region: false,
      requires_subdomain: false,
      resource_kind: "channels",
      scopes: slack.scopes,
      env_vars: ["PRODSPAN_OAUTH_SLACK_CLIENT_ID", "PRODSPAN_OAUTH_SLACK_CLIENT_SECRET"],
    },
    intercom: {
      provider: "intercom",
      supported: true,
      enabled: Boolean(intercom.clientId && intercom.clientSecret),
      mode: "client",
      flows: ["authorization_code"],
      zero_config: false,
      needs_client_config: !(intercom.clientId && intercom.clientSecret),
      pkce: false,
      supports_refresh: false,
      requires_region: false,
      requires_subdomain: false,
      resource_kind: null,
      scopes: intercom.scopes,
      env_vars: ["PRODSPAN_OAUTH_INTERCOM_CLIENT_ID", "PRODSPAN_OAUTH_INTERCOM_CLIENT_SECRET"],
    },
    zendesk: {
      provider: "zendesk",
      supported: true,
      enabled: Boolean(zendesk.clientId),
      mode: "client",
      flows: ["authorization_code"],
      zero_config: false,
      needs_client_config: !zendesk.clientId,
      pkce: true,
      supports_refresh: true,
      requires_region: false,
      requires_subdomain: true,
      resource_kind: null,
      scopes: zendesk.scopes,
      env_vars: ["PRODSPAN_OAUTH_ZENDESK_CLIENT_ID", "PRODSPAN_OAUTH_ZENDESK_CLIENT_SECRET"],
    },
    stripe: {
      provider: "stripe",
      supported: true,
      enabled: Boolean(stripe.clientId && stripe.clientSecret),
      mode: "client",
      flows: ["authorization_code"],
      zero_config: false,
      needs_client_config: !(stripe.clientId && stripe.clientSecret),
      pkce: false,
      supports_refresh: true,
      requires_region: false,
      requires_subdomain: false,
      resource_kind: null,
      scopes: stripe.scopes,
      env_vars: ["PRODSPAN_OAUTH_STRIPE_CLIENT_ID", "PRODSPAN_OAUTH_STRIPE_CLIENT_SECRET"],
    },
    custom_webhook: {
      provider: "custom_webhook",
      supported: false,
      enabled: false,
      mode: "none",
      flows: [],
      zero_config: false,
      needs_client_config: false,
      pkce: false,
      supports_refresh: false,
      requires_region: false,
      requires_subdomain: false,
      resource_kind: null,
      scopes: [],
      env_vars: [],
    },
  };
}

function allowedWebOrigins(env: Record<string, string | undefined> = process.env): string[] {
  return (env.PRODSPAN_ORIGIN || "http://localhost:3000")
    .split(",")
    .map((s) => s.trim())
    .filter((origin) => {
      if (!origin || origin === PERSONAL_ORIGIN) return false;
      try {
        const u = new URL(origin);
        return (u.protocol === "https:" || u.protocol === "http:") && u.origin === origin;
      } catch {
        return false;
      }
    });
}

export function isLoopbackRedirectUri(raw: string): boolean {
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" || url.hostname !== "127.0.0.1") return false;
    if (url.username || url.password || url.search || url.hash) return false;
    if (url.pathname !== "/oauth/callback") return false;
    if (!/^\d+$/.test(url.port)) return false;
    const port = Number(url.port);
    return Number.isInteger(port) && port >= 1024 && port <= 65535;
  } catch {
    return false;
  }
}

export function validateRedirectUri(
  raw: string | undefined,
  env: Record<string, string | undefined> = process.env,
): { uri: string; kind: "loopback" | "web"; origin: string } {
  const desktop = env.PRODSPAN_DESKTOP === "true";
  const webOrigins = allowedWebOrigins(env);

  if (!raw) {
    const origin = webOrigins[0];
    if (!origin) {
      throw Object.assign(error(400, "Desktop OAuth requires a loopback redirect_uri"), {
        code: "INVALID_REDIRECT_URI",
      });
    }
    return { uri: origin + "/v1/connectors/oauth/callback", kind: "web", origin };
  }

  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw Object.assign(error(400, "Invalid OAuth redirect_uri"), { code: "INVALID_REDIRECT_URI" });
  }
  if (url.username || url.password || url.search || url.hash) {
    throw Object.assign(error(400, "Invalid OAuth redirect_uri"), { code: "INVALID_REDIRECT_URI" });
  }

  if (isLoopbackRedirectUri(url.href)) {
    if (!desktop) {
      throw Object.assign(error(400, "Loopback OAuth redirect_uri is only permitted in Desktop mode"), {
        code: "INVALID_REDIRECT_URI",
      });
    }
    return { uri: url.href, kind: "loopback", origin: url.origin };
  }

  if (
    url.origin !== PERSONAL_ORIGIN &&
    webOrigins.includes(url.origin) &&
    url.pathname === "/v1/connectors/oauth/callback"
  ) {
    return { uri: url.href, kind: "web", origin: url.origin };
  }

  throw Object.assign(error(400, "Invalid OAuth redirect_uri"), { code: "INVALID_REDIRECT_URI" });
}

function parseJsonBody(body: Buffer): Record<string, unknown> {
  try {
    const parsed = JSON.parse(body.toString("utf8")) as unknown;
    return object(parsed);
  } catch {
    return {};
  }
}

export async function registerPostHogDcrClient(
  region: "us" | "eu",
  redirectUri: string,
  scopes: string[],
  request: HttpRequester = safeRequest,
  store?: OAuthKvStore,
): Promise<string> {
  const loopback = isLoopbackRedirectUri(redirectUri);
  const cacheKey = "prodspan:oauth:dcr:posthog:" + region + ":" + sha(redirectUri + "|" + scopes.join(" "));
  if (!loopback && store) {
    const cached = await store.get(cacheKey).catch(() => null);
    if (isValidDcrClientId(cached)) return cached;
  }

  const res = await request(posthogDcrEndpoint(region), {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json",
      "user-agent": "ProdSpan/1.0",
    },
    body: JSON.stringify({
      client_name: "ProdSpan",
      redirect_uris: [redirectUri],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      ...(scopes.length ? { scope: scopes.join(" ") } : {}),
    }),
    timeoutMs: 15000,
    maxBytes: 1048576,
  });

  const data = parseJsonBody(res.body);
  if (res.status !== 200 && res.status !== 201) {
    const detail = scrubErrorDetail(String(data.error_description ?? data.error ?? ""));
    throw Object.assign(
      error(
        502,
        detail
          ? `PostHog client registration failed (HTTP ${res.status}): ${detail}`
          : `PostHog client registration failed (HTTP ${res.status})`,
      ),
      { code: "OAUTH_DCR_FAILED" },
    );
  }

  if (!isValidDcrClientId(data.client_id)) {
    throw Object.assign(error(502, "PostHog client registration returned an invalid client_id"), {
      code: "OAUTH_DCR_FAILED",
    });
  }

  if (!loopback && store) {
    await store.set(cacheKey, data.client_id, "EX", DCR_CACHE_TTL_SEC).catch(() => undefined);
  }
  return data.client_id;
}

export function buildAuthorizeUrl(params: {
  provider: OAuthProvider;
  clientId: string;
  redirectUri: string;
  state: string;
  scopes: string[];
  codeChallenge?: string;
  region?: "us" | "eu";
  subdomain?: string;
}): string {
  const url = new URL(
    oauthAuthorizeEndpoint(params.provider, { region: params.region, subdomain: params.subdomain }),
  );
  if (["posthog", "linear", "zendesk", "stripe"].includes(params.provider)) {
    url.searchParams.set("response_type", "code");
  }
  url.searchParams.set("client_id", params.clientId);
  url.searchParams.set("redirect_uri", params.redirectUri);
  url.searchParams.set("state", params.state);
  if (params.scopes.length) {
    const sep = params.provider === "slack" || params.provider === "linear" ? "," : " ";
    url.searchParams.set("scope", params.scopes.join(sep));
  }
  if (params.codeChallenge) {
    url.searchParams.set("code_challenge", params.codeChallenge);
    url.searchParams.set("code_challenge_method", "S256");
  }
  return url.href;
}

export async function discoverProviderResources(
  provider: OAuthProvider,
  accessToken: string,
  opts: { region?: "us" | "eu"; subdomain?: string; accountHint?: string } = {},
  request: HttpRequester = safeRequest,
): Promise<{
  resource_kind: OAuthResourceKind;
  resources: OAuthResource[];
  account_label: string | null;
  resources_error: string | null;
}> {
  const authHeaders = (extra: Record<string, string> = {}) => ({
    authorization:
      provider === "linear" && accessToken.startsWith("lin_api_") ? accessToken : "Bearer " + accessToken,
    accept: "application/json",
    "user-agent": "ProdSpan/1.0",
    ...extra,
  });

  try {
    switch (provider) {
      case "posthog": {
        const region = isValidPostHogRegion(opts.region) ? opts.region : "us";
        const origin = `https://${region}.posthog.com`;
        let res = await request(origin + "/api/projects/?limit=100", {
          method: "GET",
          headers: authHeaders(),
          timeoutMs: 12000,
          maxBytes: 2097152,
        });
        if (res.status === 404 || res.status === 403) {
          res = await request(origin + "/api/organizations/@current/projects/?limit=100", {
            method: "GET",
            headers: authHeaders(),
            timeoutMs: 12000,
            maxBytes: 2097152,
          });
        }
        if (res.status !== 200) {
          return {
            resource_kind: "project",
            resources: [],
            account_label: opts.accountHint ?? `PostHog (${region.toUpperCase()})`,
            resources_error: `Could not list PostHog projects (HTTP ${res.status}). Enter the project ID manually or retry.`,
          };
        }
        const parsed = JSON.parse(res.body.toString("utf8")) as unknown;
        const rows = Array.isArray(parsed)
          ? parsed
          : Array.isArray(object(parsed).results)
            ? (object(parsed).results as unknown[])
            : [];
        const resources: OAuthResource[] = [];
        let orgLabel: string | null = opts.accountHint ?? null;
        for (const item of rows) {
          const row = object(item);
          const id = String(row.id ?? "");
          if (!isValidPostHogProjectId(id)) continue;
          const orgName =
            typeof row.organization_name === "string" && row.organization_name.trim()
              ? row.organization_name.trim()
              : undefined;
          if (!orgLabel && orgName) orgLabel = orgName;
          resources.push({
            id,
            name: typeof row.name === "string" && row.name.trim() ? row.name.trim() : `Project ${id}`,
            ...(orgName ? { description: orgName } : {}),
          });
        }
        if (!orgLabel) {
          try {
            const orgRes = await request(origin + "/api/organizations/@current/", {
              method: "GET",
              headers: authHeaders(),
              timeoutMs: 8000,
              maxBytes: 524288,
            });
            if (orgRes.status === 200) {
              const orgData = parseJsonBody(orgRes.body);
              if (typeof orgData.name === "string" && orgData.name.trim()) orgLabel = orgData.name.trim();
            }
          } catch {
            // Optional display label lookup.
          }
        }
        return {
          resource_kind: "project",
          resources,
          account_label: orgLabel ?? `PostHog (${region.toUpperCase()})`,
          resources_error: null,
        };
      }
      case "github": {
        const ghHeaders = authHeaders({
          accept: "application/vnd.github+json",
          "x-github-api-version": "2022-11-28",
        });
        const [reposRes, userRes] = await Promise.all([
          request(
            "https://api.github.com/user/repos?sort=updated&per_page=100&affiliation=owner,collaborator,organization_member",
            { method: "GET", headers: ghHeaders, timeoutMs: 12000, maxBytes: 2097152 },
          ),
          request("https://api.github.com/user", {
            method: "GET",
            headers: ghHeaders,
            timeoutMs: 8000,
            maxBytes: 524288,
          }).catch(() => null),
        ]);
        let accountLabel: string | null = opts.accountHint ?? null;
        if (userRes && userRes.status === 200) {
          const userData = parseJsonBody(userRes.body);
          if (typeof userData.login === "string" && userData.login.trim())
            accountLabel = "@" + userData.login.trim();
        }
        if (reposRes.status !== 200) {
          return {
            resource_kind: "repos",
            resources: [],
            account_label: accountLabel,
            resources_error: `Could not list GitHub repositories (HTTP ${reposRes.status}). Enter owner/repository manually or retry.`,
          };
        }
        const parsed = JSON.parse(reposRes.body.toString("utf8")) as unknown;
        const rows = Array.isArray(parsed) ? parsed : [];
        const resources: OAuthResource[] = [];
        for (const item of rows) {
          const row = object(item);
          const fullName = String(row.full_name ?? "");
          if (!isValidGitHubRepo(fullName)) continue;
          resources.push({
            id: fullName,
            name: fullName,
            ...(typeof row.description === "string" && row.description.trim()
              ? { description: row.description.trim().slice(0, 140) }
              : {}),
            private: Boolean(row.private),
          });
        }
        return {
          resource_kind: "repos",
          resources,
          account_label: accountLabel,
          resources_error: null,
        };
      }
      case "slack": {
        const res = await request(
          "https://slack.com/api/conversations.list?types=public_channel,private_channel&exclude_archived=true&limit=200",
          { method: "GET", headers: authHeaders(), timeoutMs: 12000, maxBytes: 2097152 },
        );
        if (res.status !== 200) {
          return {
            resource_kind: "channels",
            resources: [],
            account_label: opts.accountHint ?? null,
            resources_error: `Could not list Slack channels (HTTP ${res.status}). Enter channel IDs manually or retry.`,
          };
        }
        const data = parseJsonBody(res.body);
        if (data.ok === false) {
          const code = scrubErrorDetail(String(data.error ?? "denied"), 64);
          return {
            resource_kind: "channels",
            resources: [],
            account_label: opts.accountHint ?? null,
            resources_error: `Slack denied channel listing (${code}). Ensure channels:read scope is granted or enter channel IDs manually.`,
          };
        }
        const rows = Array.isArray(data.channels) ? data.channels : [];
        const resources: OAuthResource[] = [];
        for (const item of rows) {
          const ch = object(item);
          const id = String(ch.id ?? "");
          if (!isValidSlackChannelId(id)) continue;
          const purpose = object(ch.purpose).value;
          resources.push({
            id,
            name: String(ch.name || id).replace(/^#/, ""),
            ...(typeof purpose === "string" && purpose.trim()
              ? { description: purpose.trim().slice(0, 140) }
              : {}),
            private: Boolean(ch.is_private),
          });
        }
        return {
          resource_kind: "channels",
          resources,
          account_label: opts.accountHint ?? null,
          resources_error: null,
        };
      }
      case "linear": {
        let accountLabel = opts.accountHint ?? null;
        try {
          const res = await request("https://api.linear.app/graphql", {
            method: "POST",
            headers: authHeaders({ "content-type": "application/json" }),
            body: JSON.stringify({ query: "{ organization { name } viewer { name } }" }),
            timeoutMs: 8000,
            maxBytes: 524288,
          });
          if (res.status === 200) {
            const gql = parseJsonBody(res.body);
            const orgName = object(object(gql.data).organization).name;
            const viewerName = object(object(gql.data).viewer).name;
            if (typeof orgName === "string" && orgName.trim()) accountLabel = orgName.trim();
            else if (typeof viewerName === "string" && viewerName.trim()) accountLabel = viewerName.trim();
          }
        } catch {
          // Optional label lookup.
        }
        return { resource_kind: null, resources: [], account_label: accountLabel, resources_error: null };
      }
      case "intercom": {
        let accountLabel = opts.accountHint ?? null;
        try {
          const res = await request("https://api.intercom.io/me", {
            method: "GET",
            headers: authHeaders(),
            timeoutMs: 8000,
            maxBytes: 524288,
          });
          if (res.status === 200) {
            const data = parseJsonBody(res.body);
            const appName = object(data.app).name;
            if (typeof appName === "string" && appName.trim()) accountLabel = appName.trim();
            else if (typeof data.name === "string" && data.name.trim()) accountLabel = data.name.trim();
          }
        } catch {
          // Optional label lookup.
        }
        return { resource_kind: null, resources: [], account_label: accountLabel, resources_error: null };
      }
      case "zendesk":
        return {
          resource_kind: null,
          resources: [],
          account_label: opts.subdomain ? `${opts.subdomain}.zendesk.com` : (opts.accountHint ?? null),
          resources_error: null,
        };
      case "stripe":
        return {
          resource_kind: null,
          resources: [],
          account_label: opts.accountHint ?? "Stripe account",
          resources_error: null,
        };
    }
  } catch (e) {
    const resourceKind: OAuthResourceKind =
      provider === "posthog"
        ? "project"
        : provider === "github"
          ? "repos"
          : provider === "slack"
            ? "channels"
            : null;
    return {
      resource_kind: resourceKind,
      resources: [],
      account_label: opts.accountHint ?? null,
      resources_error: resourceKind
        ? `Could not load ${providerDisplayName(provider)} resources (${scrubErrorDetail((e as Error).message, 80) || "network error"}).`
        : null,
    };
  }
}

function parseExpiresAt(data: Record<string, unknown>, now: number): string | undefined {
  const sec = Number(data.expires_in);
  if (Number.isFinite(sec) && sec > 0 && sec <= 365 * 86400 * 10) {
    return new Date(now + sec * 1000).toISOString();
  }
  return undefined;
}

export function isTokenExpiring(expiresAt?: string, now = Date.now(), skewMs = REFRESH_SKEW_MS): boolean {
  if (!expiresAt) return false;
  const ts = Date.parse(expiresAt);
  return Number.isFinite(ts) && ts <= now + skewMs;
}

export async function refreshOAuthToken(
  cred: OAuthCredentialPayload,
  request: HttpRequester = safeRequest,
  env: Record<string, string | undefined> = process.env,
  now = Date.now(),
): Promise<OAuthCredentialPayload> {
  if (!cred.refresh_token) {
    throw Object.assign(
      error(
        401,
        `OAuth token for ${providerDisplayName(cred.provider)} expired and has no refresh token. Reconnect ${providerDisplayName(cred.provider)}.`,
      ),
      { code: "OAUTH_REFRESH_UNAVAILABLE" },
    );
  }
  const expectedEndpoint = oauthTokenEndpoint(cred.provider, {
    region: cred.region,
    subdomain: cred.subdomain,
  });
  if (cred.token_endpoint !== expectedEndpoint) {
    throw Object.assign(error(422, "Stored OAuth token endpoint does not match provider allowlist"), {
      code: "OAUTH_ENDPOINT_MISMATCH",
    });
  }

  const cfg = providerEnvConfig(cred.provider, env);
  const clientId = cred.client_id || cfg.clientId;
  const form = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: cred.refresh_token,
  });
  if (cred.provider === "stripe") {
    if (!cfg.clientSecret) {
      throw Object.assign(error(422, "Stripe OAuth client secret is not configured to refresh tokens"), {
        code: "OAUTH_NOT_CONFIGURED",
      });
    }
    form.set("client_secret", cfg.clientSecret);
  } else {
    if (clientId) form.set("client_id", clientId);
    const sendSecret = Boolean(cfg.clientSecret) && !cred.dcr && !(cred.provider === "slack" && cfg.pkce);
    if (sendSecret && cfg.clientSecret) form.set("client_secret", cfg.clientSecret);
  }

  const res = await request(expectedEndpoint, {
    method: "POST",
    headers: {
      "content-type": "application/x-www-form-urlencoded",
      accept: "application/json",
      "user-agent": "ProdSpan/1.0",
    },
    body: form.toString(),
    timeoutMs: 15000,
    maxBytes: 1048576,
  });

  const data = parseJsonBody(res.body);
  const providerError =
    res.status !== 200 || data.ok === false || (typeof data.error === "string" && data.error.length > 0);
  const accessToken =
    typeof data.access_token === "string" && data.access_token.length > 0
      ? data.access_token
      : typeof data.token === "string" && data.token.length > 0
        ? data.token
        : "";
  if (providerError || !accessToken) {
    const code = scrubErrorDetail(String(data.error ?? ""), 48);
    throw Object.assign(
      error(
        401,
        code
          ? `OAuth token refresh failed for ${providerDisplayName(cred.provider)} (${code}). Reconnect ${providerDisplayName(cred.provider)}.`
          : `OAuth token refresh failed for ${providerDisplayName(cred.provider)} (HTTP ${res.status}). Reconnect ${providerDisplayName(cred.provider)}.`,
      ),
      { code: "OAUTH_REFRESH_FAILED", statusCode: 401 },
    );
  }

  const nextRefresh =
    typeof data.refresh_token === "string" && data.refresh_token.length > 0
      ? data.refresh_token
      : cred.refresh_token;
  const nextExpires =
    parseExpiresAt(data, now) ?? (data.expires_in === undefined ? undefined : cred.expires_at);
  return {
    ...cred,
    access_token: accessToken,
    refresh_token: nextRefresh,
    token_type: typeof data.token_type === "string" ? data.token_type : cred.token_type,
    expires_at: nextExpires,
    scope: typeof data.scope === "string" ? data.scope : cred.scope,
    token_endpoint: expectedEndpoint,
  };
}

export async function resolveConnectorAccessToken(opts: {
  workspaceId: string;
  connectorId: string;
  provider: string;
  encryptedCredentials: Buffer;
  decryptFn?: (value: Buffer, ws: string) => string;
  encryptFn?: (value: string, ws: string) => Buffer;
  request?: HttpRequester;
  store?: OAuthKvStore | null;
  persist?: (nextEncrypted: Buffer, previousEncrypted: Buffer) => Promise<boolean>;
  reload?: () => Promise<Buffer | null>;
  env?: Record<string, string | undefined>;
  now?: number;
}): Promise<{
  accessToken: string;
  encryptedCredentials: Buffer;
  refreshed: boolean;
  authMethod: "oauth" | "token";
  credentials?: OAuthCredentialPayload;
}> {
  const decryptFn = opts.decryptFn ?? decrypt;
  const encryptFn = opts.encryptFn ?? encrypt;
  const request = opts.request ?? safeRequest;
  const env = opts.env ?? process.env;
  const now = opts.now ?? Date.now();

  const parsed = parseStoredCredentials(decryptFn(opts.encryptedCredentials, opts.workspaceId));
  if (parsed.kind === "token") {
    return {
      accessToken: parsed.access_token,
      encryptedCredentials: opts.encryptedCredentials,
      refreshed: false,
      authMethod: "token",
    };
  }

  const cred = parsed.data;
  if (cred.provider !== opts.provider) {
    throw Object.assign(error(422, "Stored OAuth credentials do not match connector provider"), {
      code: "OAUTH_PROVIDER_MISMATCH",
    });
  }

  if (!isTokenExpiring(cred.expires_at, now)) {
    return {
      accessToken: cred.access_token,
      encryptedCredentials: opts.encryptedCredentials,
      refreshed: false,
      authMethod: "oauth",
      credentials: cred,
    };
  }

  if (!cred.refresh_token) {
    const expired = cred.expires_at ? Date.parse(cred.expires_at) <= now : false;
    if (expired) {
      throw Object.assign(
        error(
          401,
          `OAuth token for ${providerDisplayName(cred.provider)} expired. Reconnect ${providerDisplayName(cred.provider)}.`,
        ),
        { code: "OAUTH_TOKEN_EXPIRED" },
      );
    }
    return {
      accessToken: cred.access_token,
      encryptedCredentials: opts.encryptedCredentials,
      refreshed: false,
      authMethod: "oauth",
      credentials: cred,
    };
  }

  const lockStore = opts.store === undefined ? null : opts.store;
  const lockKey = "prodspan:oauth:refresh:" + opts.connectorId;
  const lockVal = randomBytes(16).toString("hex");
  let locked = false;

  if (lockStore) {
    const acquired = await lockStore
      .set(lockKey, lockVal, "EX", REFRESH_LOCK_TTL_SEC, "NX")
      .catch(() => "OK");
    locked = acquired === "OK";
    if (!locked && opts.reload) {
      await new Promise((r) => setTimeout(r, 350));
      const latest = await opts.reload();
      if (latest && !latest.equals(opts.encryptedCredentials)) {
        const reloaded = parseStoredCredentials(decryptFn(latest, opts.workspaceId));
        if (reloaded.kind === "oauth" && !isTokenExpiring(reloaded.data.expires_at, now)) {
          return {
            accessToken: reloaded.data.access_token,
            encryptedCredentials: latest,
            refreshed: true,
            authMethod: "oauth",
            credentials: reloaded.data,
          };
        }
      }
    }
  }

  try {
    const refreshed = await refreshOAuthToken(cred, request, env, now);
    const nextEncrypted = encryptFn(serializeOAuthCredentials(refreshed), opts.workspaceId);
    if (opts.persist) {
      await opts.persist(nextEncrypted, opts.encryptedCredentials);
    }
    return {
      accessToken: refreshed.access_token,
      encryptedCredentials: nextEncrypted,
      refreshed: true,
      authMethod: "oauth",
      credentials: refreshed,
    };
  } finally {
    if (locked && lockStore) {
      const current = await lockStore.get(lockKey).catch(() => null);
      if (current === lockVal) await lockStore.del(lockKey).catch(() => undefined);
    }
  }
}

type StoredOAuthState = {
  workspace_id: string;
  user_id: string;
  provider: OAuthProvider;
  redirect_uri: string;
  redirect_kind: "loopback" | "web";
  origin: string;
  code_verifier?: string;
  client_id: string;
  region?: "us" | "eu";
  subdomain?: string;
  connector_id?: string;
  dcr?: boolean;
  use_pkce: boolean;
  created_at: number;
};

type StoredOAuthGrant = {
  workspace_id: string;
  user_id: string;
  provider: OAuthProvider;
  region?: "us" | "eu";
  subdomain?: string;
  connector_id?: string;
  encrypted_credentials_b64: string;
  expires_at: string;
};

type StoredDeviceSession = {
  workspace_id: string;
  user_id: string;
  provider: "github";
  device_code: string;
  client_id: string;
  interval_sec: number;
  next_poll_at: number;
  expires_at: number;
  connector_id?: string;
};

function stateRedisKey(state: string) {
  return "prodspan:oauth:state:" + sha(state);
}

function grantRedisKey(grantId: string) {
  return "prodspan:oauth:grant:" + sha(grantId);
}

function deviceRedisKey(sessionId: string) {
  return "prodspan:oauth:device:" + sha(sessionId);
}

export async function readOAuthGrant(
  grantId: string,
  actor: Principal,
  expected: { provider: ConnectorProvider; region?: "us" | "eu"; subdomain?: string },
  decryptFn: (value: Buffer, ws: string) => string = decrypt,
  store: OAuthKvStore = redis(),
): Promise<{ credentials: OAuthCredentialPayload; key: string }> {
  const key = grantRedisKey(grantId);
  const raw = await store.get(key);
  if (!raw) {
    throw Object.assign(error(400, "OAuth authorization expired. Connect again."), {
      code: "OAUTH_GRANT_EXPIRED",
    });
  }
  const grant = JSON.parse(raw) as StoredOAuthGrant;
  if (grant.workspace_id !== actor.workspace_id || grant.user_id !== actor.user_id) {
    throw Object.assign(error(403, "OAuth authorization belongs to a different session"), {
      code: "OAUTH_GRANT_FORBIDDEN",
    });
  }
  if (grant.provider !== expected.provider) {
    throw Object.assign(error(400, "OAuth authorization does not match the selected provider"), {
      code: "OAUTH_GRANT_MISMATCH",
    });
  }
  if (
    expected.provider === "posthog" &&
    expected.region &&
    grant.region &&
    grant.region !== expected.region
  ) {
    throw Object.assign(
      error(400, "PostHog region changed after authorization. Authorize again in the selected region."),
      {
        code: "OAUTH_GRANT_MISMATCH",
      },
    );
  }
  if (
    expected.provider === "zendesk" &&
    expected.subdomain &&
    grant.subdomain &&
    grant.subdomain !== expected.subdomain
  ) {
    throw Object.assign(error(400, "Zendesk subdomain changed after authorization. Authorize again."), {
      code: "OAUTH_GRANT_MISMATCH",
    });
  }
  const decrypted = decryptFn(Buffer.from(grant.encrypted_credentials_b64, "base64"), actor.workspace_id);
  const parsed = parseStoredCredentials(decrypted);
  if (parsed.kind !== "oauth") {
    throw Object.assign(error(400, "Invalid OAuth grant payload"), { code: "OAUTH_GRANT_INVALID" });
  }
  return { credentials: parsed.data, key };
}

export async function deleteOAuthGrant(key: string, store: OAuthKvStore = redis()): Promise<void> {
  await store.del(key).catch(() => undefined);
}

function escapeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderWebCallbackHtml(params: {
  ok: boolean;
  title: string;
  body: string;
  targetOrigin: string;
  message: Record<string, unknown>;
  nonce: string;
}): string {
  const payload = escapeInlineJson(params.message);
  const origin = escapeInlineJson(params.targetOrigin);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="referrer" content="no-referrer">
<title>${escapeHtml(params.title)}</title>
<style nonce="${params.nonce}">
body{font-family:system-ui,-apple-system,sans-serif;background:#0e1013;color:#f3f4f6;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;padding:24px}
main{max-width:420px;background:#171a21;border:1px solid #2a303c;border-radius:12px;padding:24px;text-align:center}
h1{font-size:18px;margin:0 0 8px}
p{font-size:14px;color:#b8c0cc;margin:0 0 16px;line-height:1.5}
a{color:#7dd3fc;text-decoration:none;font-size:14px}
</style>
</head>
<body>
<main>
<h1>${escapeHtml(params.title)}</h1>
<p>${escapeHtml(params.body)}</p>
<a href="/connections">Return to ProdSpan</a>
</main>
<script nonce="${params.nonce}">
(function(){
  try {
    if (${origin} && window.opener && !window.opener.closed) {
      window.opener.postMessage(${payload}, ${origin});
      window.close();
    }
  } catch (e) {}
})();
</script>
</body>
</html>`;
}

function sendCallbackHtml(
  reply: FastifyReply,
  statusCode: number,
  params: {
    ok: boolean;
    title: string;
    body: string;
    targetOrigin: string;
    message: Record<string, unknown>;
  },
) {
  const nonce = randomBytes(16).toString("base64");
  const html = renderWebCallbackHtml({ ...params, nonce });
  return reply
    .code(statusCode)
    .header("Content-Type", "text/html; charset=utf-8")
    .header("Cache-Control", "no-store")
    .header("Referrer-Policy", "no-referrer")
    .header("X-Frame-Options", "DENY")
    .header("X-Content-Type-Options", "nosniff")
    .header(
      "Content-Security-Policy",
      `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; frame-ancestors 'none'`,
    )
    .send(html);
}

export type OAuthRouteDeps = {
  request?: HttpRequester;
  store?: () => OAuthKvStore;
  env?: () => Record<string, string | undefined>;
  now?: () => number;
  withWorkspaceFn?: typeof withWorkspace;
};

export function registerOAuthRoutes(app: FastifyInstance, hooks: ApiHooks, deps: OAuthRouteDeps = {}) {
  const request = deps.request ?? safeRequest;
  const getStore = deps.store ?? redis;
  const getEnv = deps.env ?? (() => process.env);
  const getNow = deps.now ?? (() => Date.now());
  const runInWorkspace = deps.withWorkspaceFn ?? withWorkspace;

  const owner = (req: FastifyRequest) => {
    const actor = hooks.auth(req, "admin:write", true);
    if (!["owner", "product_lead"].includes(actor.role)) {
      throw Object.assign(error(403, "Requires product lead access"), { code: "FORBIDDEN_ROLE" });
    }
    return actor;
  };

  const interactiveOwner = (req: FastifyRequest) => {
    const actor = owner(req);
    if (actor.api_key_id || actor.agent_id) {
      throw Object.assign(error(403, "Use an interactive browser session for OAuth"), {
        code: "SESSION_REQUIRED",
      });
    }
    return actor;
  };

  async function finalizeOAuthCredentials(params: {
    actor: Principal;
    provider: OAuthProvider;
    credential: OAuthCredentialPayload;
    region?: "us" | "eu";
    subdomain?: string;
    connectorId?: string;
    accountHint?: string;
  }): Promise<OAuthExchangeResult> {
    const { actor, provider, region, subdomain, connectorId } = params;
    const discovered = await discoverProviderResources(
      provider,
      params.credential.access_token,
      { region, subdomain, accountHint: params.accountHint },
      request,
    );
    const fullCred: OAuthCredentialPayload = {
      ...params.credential,
      account_label: discovered.account_label ?? params.credential.account_label,
    };
    const encrypted = hooks.encrypt(serializeOAuthCredentials(fullCred), actor.workspace_id);

    let connectorUpdated = false;
    if (connectorId) {
      const updated = await runInWorkspace(actor.workspace_id, async (db) => {
        const res = await db.query<{ id: string; provider: string; config: Record<string, unknown> }>(
          `UPDATE connectors
           SET encrypted_credentials=$2,
               credentials_key_id=$3,
               consecutive_failures=0,
               last_error=NULL,
               status=CASE WHEN status='degraded' THEN 'active'::connector_status ELSE status END,
               updated_at=now()
           WHERE id=$1 AND provider=$4 AND deleted_at IS NULL
             AND ($5::text IS NULL OR config->>'region' IS NULL OR config->>'region'=$5)
             AND ($6::text IS NULL OR config->>'subdomain' IS NULL OR config->>'subdomain'=$6)
           RETURNING id, provider, config`,
          [
            connectorId,
            encrypted,
            getEnv().PRODSPAN_VAULT_KEY_ID || "v1",
            provider,
            region ?? null,
            subdomain ?? null,
          ],
        );
        return res.rows[0];
      });
      if (!updated) {
        throw Object.assign(error(404, "Target connector no longer exists"), {
          code: "CONNECTOR_NOT_FOUND",
        });
      }
      connectorUpdated = true;
      await hooks.audit(actor, "connector.oauth.reconnected", "connector", connectorId, { provider });
    }

    let grantId: string | null = null;
    let grantExpiresAt: string | null = null;
    if (!connectorUpdated) {
      grantId = randomBytes(32).toString("base64url");
      grantExpiresAt = new Date(getNow() + GRANT_TTL_SEC * 1000).toISOString();
      const storedGrant: StoredOAuthGrant = {
        workspace_id: actor.workspace_id,
        user_id: actor.user_id,
        provider,
        ...(region ? { region } : {}),
        ...(subdomain ? { subdomain } : {}),
        encrypted_credentials_b64: encrypted.toString("base64"),
        expires_at: grantExpiresAt,
      };
      await getStore().set(grantRedisKey(grantId), JSON.stringify(storedGrant), "EX", GRANT_TTL_SEC);
      await hooks.audit(actor, "connector.oauth.authorized", "connector", null, { provider });
    }

    return {
      ok: true,
      provider,
      grant_id: grantId,
      expires_at: grantExpiresAt,
      account_label: fullCred.account_label ?? null,
      region: region ?? null,
      subdomain: subdomain ?? null,
      connector_id: connectorId ?? null,
      connector_updated: connectorUpdated,
      resource_kind: discovered.resource_kind,
      resources: discovered.resources,
      resources_error: discovered.resources_error,
    };
  }

  async function exchangeStoredState(params: {
    actor: Principal;
    state: string;
    code?: string;
    redirectUri?: string;
    providerError?: string;
    providerErrorDescription?: string;
    fromWebCallback: boolean;
  }): Promise<{ result: OAuthExchangeResult; stored: StoredOAuthState }> {
    const store = getStore();
    const raw = await store.getdel(stateRedisKey(params.state));
    if (!raw) {
      throw Object.assign(error(400, "OAuth state is invalid or expired. Start the connection again."), {
        code: "OAUTH_STATE_INVALID",
      });
    }
    const stored = JSON.parse(raw) as StoredOAuthState;
    if (stored.user_id !== params.actor.user_id) {
      throw Object.assign(error(403, "OAuth state does not belong to the active user session"), {
        code: "OAUTH_STATE_FORBIDDEN",
      });
    }

    const env = getEnv();
    let effectiveActor: Principal = params.actor;
    if (params.fromWebCallback) {
      const webOrigins = allowedWebOrigins(env);
      if (stored.redirect_kind !== "web" || !webOrigins.includes(stored.origin)) {
        throw Object.assign(error(400, "OAuth callback does not match a web authorization flow"), {
          code: "INVALID_REDIRECT_URI",
        });
      }
      let targetRole: Principal["role"] | undefined;
      if (stored.workspace_id === params.actor.workspace_id) {
        targetRole = params.actor.role;
      } else {
        const member = await runInWorkspace(
          stored.workspace_id,
          async (db) =>
            (
              await db.query<{ role: Principal["role"] }>(
                "SELECT role FROM workspace_members WHERE workspace_id=$1 AND user_id=$2 AND deleted_at IS NULL",
                [stored.workspace_id, params.actor.user_id],
              )
            ).rows[0],
        );
        targetRole = member?.role;
      }
      if (!targetRole || !["owner", "product_lead"].includes(targetRole)) {
        throw Object.assign(error(403, "Requires product lead access in the target workspace"), {
          code: "FORBIDDEN_ROLE",
          targetOrigin: stored.origin,
        });
      }
      effectiveActor = {
        ...params.actor,
        workspace_id: stored.workspace_id,
        role: targetRole,
      };
    } else {
      if (stored.workspace_id !== params.actor.workspace_id) {
        throw Object.assign(error(403, "OAuth state does not belong to the active user session"), {
          code: "OAUTH_STATE_FORBIDDEN",
        });
      }
      if (!params.redirectUri || params.redirectUri !== stored.redirect_uri) {
        throw Object.assign(
          error(400, "OAuth redirect_uri does not match the original authorization request"),
          {
            code: "INVALID_REDIRECT_URI",
          },
        );
      }
    }

    if (params.providerError) {
      const safeErr = scrubErrorDetail(params.providerError, 48);
      const denied = safeErr === "access_denied";
      throw Object.assign(
        error(
          400,
          denied
            ? `Authorization was canceled at ${providerDisplayName(stored.provider)}.`
            : `${providerDisplayName(stored.provider)} denied authorization (${safeErr || "error"}).`,
        ),
        { code: denied ? "OAUTH_DENIED" : "OAUTH_PROVIDER_ERROR", targetOrigin: stored.origin },
      );
    }

    if (!params.code || params.code.length > 4096 || /[\s\p{Cc}]/u.test(params.code)) {
      throw Object.assign(error(400, "Missing or invalid authorization code"), {
        code: "OAUTH_CODE_MISSING",
        targetOrigin: stored.origin,
      });
    }

    const tokenEndpoint = oauthTokenEndpoint(stored.provider, {
      region: stored.region,
      subdomain: stored.subdomain,
    });
    const cfg = providerEnvConfig(stored.provider, env);
    const form = new URLSearchParams();
    if (stored.provider === "stripe") {
      if (!cfg.clientSecret) {
        throw Object.assign(error(422, "Stripe OAuth client secret is not configured"), {
          code: "OAUTH_NOT_CONFIGURED",
          targetOrigin: stored.origin,
        });
      }
      form.set("grant_type", "authorization_code");
      form.set("code", params.code);
      form.set("client_secret", cfg.clientSecret);
    } else if (stored.provider === "intercom") {
      if (!cfg.clientSecret) {
        throw Object.assign(error(422, "Intercom OAuth client secret is not configured"), {
          code: "OAUTH_NOT_CONFIGURED",
          targetOrigin: stored.origin,
        });
      }
      form.set("client_id", stored.client_id);
      form.set("client_secret", cfg.clientSecret);
      form.set("code", params.code);
    } else if (stored.provider === "slack") {
      form.set("client_id", stored.client_id);
      form.set("code", params.code);
      form.set("redirect_uri", stored.redirect_uri);
      if (stored.use_pkce && stored.code_verifier) {
        form.set("code_verifier", stored.code_verifier);
      } else if (cfg.clientSecret) {
        form.set("client_secret", cfg.clientSecret);
      }
    } else {
      form.set("grant_type", "authorization_code");
      form.set("client_id", stored.client_id);
      form.set("code", params.code);
      form.set("redirect_uri", stored.redirect_uri);
      if (stored.use_pkce && stored.code_verifier) {
        form.set("code_verifier", stored.code_verifier);
      }
      if (!stored.dcr && cfg.clientSecret) {
        form.set("client_secret", cfg.clientSecret);
      }
    }

    const res = await request(tokenEndpoint, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
        "user-agent": "ProdSpan/1.0",
      },
      body: form.toString(),
      timeoutMs: 15000,
      maxBytes: 1048576,
    });

    const data = parseJsonBody(res.body);
    const failed =
      res.status !== 200 || data.ok === false || (typeof data.error === "string" && data.error.length > 0);
    const accessToken =
      typeof data.access_token === "string" && data.access_token.length > 0
        ? data.access_token
        : typeof data.token === "string" && data.token.length > 0
          ? data.token
          : "";
    if (failed || !accessToken) {
      const code = scrubErrorDetail(String(data.error ?? ""), 48);
      throw Object.assign(
        error(
          502,
          code
            ? `${providerDisplayName(stored.provider)} token exchange failed (${code}).`
            : `${providerDisplayName(stored.provider)} token exchange failed (HTTP ${res.status}).`,
        ),
        { code: "OAUTH_EXCHANGE_FAILED", targetOrigin: stored.origin },
      );
    }

    const now = getNow();
    const accountHint =
      stored.provider === "slack"
        ? typeof object(data.team).name === "string"
          ? String(object(data.team).name)
          : undefined
        : stored.provider === "stripe"
          ? typeof data.stripe_user_id === "string"
            ? data.stripe_user_id
            : undefined
          : undefined;

    const credential: OAuthCredentialPayload = {
      __prodspan_oauth_v1: true,
      provider: stored.provider,
      access_token: accessToken,
      ...(typeof data.refresh_token === "string" && data.refresh_token
        ? { refresh_token: data.refresh_token }
        : {}),
      ...(typeof data.token_type === "string" ? { token_type: data.token_type } : {}),
      ...(parseExpiresAt(data, now) ? { expires_at: parseExpiresAt(data, now) } : {}),
      ...(typeof data.scope === "string" ? { scope: data.scope } : {}),
      client_id: stored.client_id,
      token_endpoint: tokenEndpoint,
      ...(stored.region ? { region: stored.region } : {}),
      ...(stored.subdomain ? { subdomain: stored.subdomain } : {}),
      ...(accountHint ? { account_label: accountHint } : {}),
      ...(stored.dcr ? { dcr: true } : {}),
    };

    const result = await finalizeOAuthCredentials({
      actor: effectiveActor,
      provider: stored.provider,
      credential,
      region: stored.region,
      subdomain: stored.subdomain,
      connectorId: stored.connector_id,
      accountHint,
    });
    return { result, stored };
  }

  app.get("/v1/connectors/oauth/providers", async (req) => {
    hooks.auth(req, "signals:read");
    return { providers: oauthCapabilities(getEnv()) };
  });

  app.post("/v1/connectors/oauth/:provider/start", async (req) => {
    const actor = interactiveOwner(req);
    const provider = oauthProviderSchema.parse(object(req.params).provider);
    const body = z
      .object({
        redirect_uri: z.string().max(2048).optional(),
        region: z.enum(["us", "eu"]).optional(),
        subdomain: z.string().trim().toLowerCase().max(63).optional(),
        connector_id: uuidSchema.optional(),
      })
      .parse(req.body ?? {});

    const env = getEnv();
    const caps = oauthCapabilities(env)[provider];
    if (!caps.enabled) {
      throw Object.assign(
        error(
          422,
          `OAuth for ${providerDisplayName(provider)} is not configured on this instance. Set ${caps.env_vars.join(" / ")} or use a manual token.`,
        ),
        { code: "OAUTH_NOT_CONFIGURED" },
      );
    }

    let region = body.region;
    let subdomain = body.subdomain;
    if (body.connector_id) {
      const existing = await runInWorkspace(
        actor.workspace_id,
        async (db) =>
          (
            await db.query<{ provider: string; config: Record<string, unknown> }>(
              "SELECT provider, config FROM connectors WHERE id=$1 AND deleted_at IS NULL",
              [body.connector_id],
            )
          ).rows[0],
      );
      if (!existing) throw Object.assign(error(404, "Unknown connector"), { code: "CONNECTOR_NOT_FOUND" });
      if (existing.provider !== provider) {
        throw Object.assign(error(400, "Connector provider does not match OAuth provider"), {
          code: "OAUTH_PROVIDER_MISMATCH",
        });
      }
      if (provider === "posthog") {
        const existingRegion = existing.config.region;
        if (isValidPostHogRegion(existingRegion)) {
          if (region && region !== existingRegion) {
            throw Object.assign(error(400, "PostHog region does not match existing connector"), {
              code: "OAUTH_REGION_MISMATCH",
            });
          }
          region = existingRegion;
        }
      }
      if (provider === "zendesk") {
        const existingSub = existing.config.subdomain;
        if (isValidSubdomain(existingSub)) {
          if (subdomain && subdomain !== existingSub) {
            throw Object.assign(error(400, "Zendesk subdomain does not match existing connector"), {
              code: "OAUTH_SUBDOMAIN_MISMATCH",
            });
          }
          subdomain = existingSub;
        }
      }
    }

    if (provider === "posthog") {
      region = region ?? "us";
      if (!isValidPostHogRegion(region)) throw error(400, "Choose a PostHog region (us or eu)");
    } else {
      region = undefined;
    }
    if (provider === "zendesk") {
      if (!isValidSubdomain(subdomain)) throw error(400, "Enter a valid Zendesk subdomain before connecting");
    } else {
      subdomain = undefined;
    }

    const redirect = validateRedirectUri(body.redirect_uri, env);
    const cfg = providerEnvConfig(provider, env);
    let clientId = cfg.clientId;
    let dcr = false;
    if (provider === "posthog" && !clientId) {
      clientId = await registerPostHogDcrClient(region!, redirect.uri, cfg.scopes, request, getStore());
      dcr = true;
    }
    if (!clientId) {
      throw Object.assign(
        error(422, `OAuth client ID is not configured for ${providerDisplayName(provider)}`),
        {
          code: "OAUTH_NOT_CONFIGURED",
        },
      );
    }

    const state = randomBytes(32).toString("base64url");
    const pkce = cfg.pkce ? generatePkce() : undefined;
    const now = getNow();
    const stored: StoredOAuthState = {
      workspace_id: actor.workspace_id,
      user_id: actor.user_id,
      provider,
      redirect_uri: redirect.uri,
      redirect_kind: redirect.kind,
      origin: redirect.origin,
      ...(pkce ? { code_verifier: pkce.verifier } : {}),
      client_id: clientId,
      ...(region ? { region } : {}),
      ...(subdomain ? { subdomain } : {}),
      ...(body.connector_id ? { connector_id: body.connector_id } : {}),
      ...(dcr ? { dcr: true } : {}),
      use_pkce: Boolean(pkce),
      created_at: now,
    };
    await getStore().set(stateRedisKey(state), JSON.stringify(stored), "EX", STATE_TTL_SEC);

    const authorizeUrl = buildAuthorizeUrl({
      provider,
      clientId,
      redirectUri: redirect.uri,
      state,
      scopes: cfg.scopes,
      codeChallenge: pkce?.challenge,
      region,
      subdomain,
    });

    return {
      provider,
      flow: "authorization_code" as const,
      authorize_url: authorizeUrl,
      state,
      redirect_uri: redirect.uri,
      expires_at: new Date(now + STATE_TTL_SEC * 1000).toISOString(),
    };
  });

  app.post("/v1/connectors/oauth/exchange", async (req) => {
    const actor = interactiveOwner(req);
    const body = z
      .object({
        state: z.string().min(16).max(256),
        code: z.string().max(4096).optional(),
        redirect_uri: z.string().min(1).max(2048),
        error: z.string().max(256).optional(),
        error_description: z.string().max(512).optional(),
      })
      .parse(req.body ?? {});

    const { result } = await exchangeStoredState({
      actor,
      state: body.state,
      code: body.code,
      redirectUri: body.redirect_uri,
      providerError: body.error,
      providerErrorDescription: body.error_description,
      fromWebCallback: false,
    });
    return result;
  });

  app.get("/v1/connectors/oauth/callback", async (req, reply) => {
    const actor = hooks.auth(req, "signals:read");
    const fallbackOrigin = allowedWebOrigins(getEnv())[0] ?? "";
    let stateForReply: string | null = null;

    try {
      if (actor.api_key_id || actor.agent_id) {
        throw Object.assign(error(403, "Use an interactive browser session for OAuth"), {
          code: "SESSION_REQUIRED",
        });
      }
      if (getEnv().PRODSPAN_READ_ONLY === "true") {
        throw Object.assign(error(403, "This workspace is read only"), { code: "READ_ONLY" });
      }

      const rawQuery = object(req.query);
      const pick = (key: string) => {
        const value = rawQuery[key];
        return typeof value === "string" ? value : undefined;
      };
      const state = pick("state");
      const code = pick("code");
      const providerError = pick("error")?.slice(0, 256);
      const providerErrorDescription = pick("error_description")?.slice(0, 512);

      if (!state || state.length < 16 || state.length > 256) {
        return sendCallbackHtml(reply, 400, {
          ok: false,
          title: "Authorization incomplete",
          body: "Missing or invalid OAuth state parameter. Close this window and try connecting again.",
          targetOrigin: fallbackOrigin,
          message: {
            type: "prodspan:oauth:result",
            ok: false,
            state: null,
            error: "Missing or invalid OAuth state parameter.",
            code: "OAUTH_STATE_INVALID",
          },
        });
      }
      stateForReply = state;

      const { result, stored } = await exchangeStoredState({
        actor,
        state,
        code,
        providerError,
        providerErrorDescription,
        fromWebCallback: true,
      });
      return sendCallbackHtml(reply, 200, {
        ok: true,
        title: `${providerDisplayName(result.provider)} connected`,
        body: "Authorization succeeded. You can close this window and return to ProdSpan.",
        targetOrigin: stored.origin,
        message: {
          type: "prodspan:oauth:result",
          ok: true,
          state,
          payload: result,
        },
      });
    } catch (e) {
      const err = e as Error & { statusCode?: number; code?: string; targetOrigin?: string };
      const statusCode =
        err.statusCode && err.statusCode >= 400 && err.statusCode < 600 ? err.statusCode : 400;
      const safeMessage =
        scrubErrorDetail(err.message || "Authorization failed", 180) || "Authorization failed.";
      const targetOrigin =
        err.targetOrigin && allowedWebOrigins(getEnv()).includes(err.targetOrigin)
          ? err.targetOrigin
          : fallbackOrigin;
      return sendCallbackHtml(reply, statusCode, {
        ok: false,
        title: "Authorization failed",
        body: safeMessage,
        targetOrigin,
        message: {
          type: "prodspan:oauth:result",
          ok: false,
          state: stateForReply,
          error: safeMessage,
          code: err.code ?? "OAUTH_EXCHANGE_FAILED",
        },
      });
    }
  });

  app.post("/v1/connectors/oauth/github/device/start", async (req) => {
    const actor = interactiveOwner(req);
    const body = z.object({ connector_id: uuidSchema.optional() }).parse(req.body ?? {});
    const env = getEnv();
    const cfg = providerEnvConfig("github", env);
    if (!cfg.clientId || !cfg.deviceFlow) {
      throw Object.assign(
        error(
          422,
          "GitHub Device Flow is not configured on this instance. Set PRODSPAN_OAUTH_GITHUB_CLIENT_ID or use a manual token.",
        ),
        { code: "OAUTH_NOT_CONFIGURED" },
      );
    }

    if (body.connector_id) {
      const existing = await runInWorkspace(
        actor.workspace_id,
        async (db) =>
          (
            await db.query<{ provider: string }>(
              "SELECT provider FROM connectors WHERE id=$1 AND deleted_at IS NULL",
              [body.connector_id],
            )
          ).rows[0],
      );
      if (!existing) throw Object.assign(error(404, "Unknown connector"), { code: "CONNECTOR_NOT_FOUND" });
      if (existing.provider !== "github") {
        throw Object.assign(error(400, "Connector is not a GitHub connector"), {
          code: "OAUTH_PROVIDER_MISMATCH",
        });
      }
    }

    const form = new URLSearchParams({
      client_id: cfg.clientId,
      scope: cfg.scopes.join(" "),
    });
    const res = await request(GITHUB_DEVICE_CODE_ENDPOINT, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
        "user-agent": "ProdSpan/1.0",
      },
      body: form.toString(),
      timeoutMs: 15000,
      maxBytes: 262144,
    });
    const data = parseJsonBody(res.body);
    if (
      res.status !== 200 ||
      typeof data.device_code !== "string" ||
      typeof data.user_code !== "string" ||
      !data.device_code ||
      !data.user_code
    ) {
      const code = scrubErrorDetail(String(data.error ?? ""), 48);
      throw Object.assign(
        error(
          502,
          code
            ? `GitHub device authorization failed (${code}).`
            : `GitHub device authorization failed (HTTP ${res.status}).`,
        ),
        { code: "OAUTH_DEVICE_START_FAILED" },
      );
    }

    if (data.verification_uri && String(data.verification_uri) !== GITHUB_DEVICE_VERIFICATION_URI) {
      throw Object.assign(error(502, "Unexpected GitHub verification URI"), {
        code: "OAUTH_DEVICE_START_FAILED",
      });
    }

    const now = getNow();
    const ttlSec = Math.min(Math.max(Number(data.expires_in) || 900, 60), 900);
    const intervalSec = Math.min(Math.max(Math.ceil(Number(data.interval) || 5), 5), 60);
    const sessionId = randomBytes(32).toString("base64url");
    const session: StoredDeviceSession = {
      workspace_id: actor.workspace_id,
      user_id: actor.user_id,
      provider: "github",
      device_code: data.device_code,
      client_id: cfg.clientId,
      interval_sec: intervalSec,
      next_poll_at: now + intervalSec * 1000,
      expires_at: now + ttlSec * 1000,
      ...(body.connector_id ? { connector_id: body.connector_id } : {}),
    };
    await getStore().set(deviceRedisKey(sessionId), JSON.stringify(session), "EX", ttlSec);

    return {
      provider: "github" as const,
      flow: "device_code" as const,
      device_session_id: sessionId,
      user_code: data.user_code,
      verification_uri: GITHUB_DEVICE_VERIFICATION_URI,
      interval_sec: intervalSec,
      expires_at: new Date(session.expires_at).toISOString(),
    };
  });

  app.post("/v1/connectors/oauth/github/device/poll", async (req) => {
    const actor = interactiveOwner(req);
    const { device_session_id } = z
      .object({ device_session_id: z.string().min(16).max(256) })
      .parse(req.body ?? {});

    const store = getStore();
    const key = deviceRedisKey(device_session_id);
    const raw = await store.get(key);
    if (!raw) {
      return { status: "expired" as const, error: "Device authorization code expired. Start again." };
    }
    const session = JSON.parse(raw) as StoredDeviceSession;
    if (session.workspace_id !== actor.workspace_id || session.user_id !== actor.user_id) {
      throw Object.assign(error(403, "Device session belongs to a different user"), {
        code: "OAUTH_STATE_FORBIDDEN",
      });
    }

    const now = getNow();
    if (now >= session.expires_at) {
      await store.del(key);
      return { status: "expired" as const, error: "Device authorization code expired. Start again." };
    }

    if (now < session.next_poll_at) {
      return {
        status: "pending" as const,
        interval_sec: session.interval_sec,
        retry_after_ms: Math.max(0, session.next_poll_at - now),
      };
    }

    const form = new URLSearchParams({
      client_id: session.client_id,
      device_code: session.device_code,
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    });
    const res = await request(oauthTokenEndpoint("github"), {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        accept: "application/json",
        "user-agent": "ProdSpan/1.0",
      },
      body: form.toString(),
      timeoutMs: 15000,
      maxBytes: 262144,
    });
    const data = parseJsonBody(res.body);
    const remainingSec = Math.max(1, Math.ceil((session.expires_at - now) / 1000));

    if (data.error === "authorization_pending") {
      session.next_poll_at = now + session.interval_sec * 1000;
      await store.set(key, JSON.stringify(session), "EX", remainingSec);
      return { status: "pending" as const, interval_sec: session.interval_sec };
    }
    if (data.error === "slow_down") {
      const nextInterval = Math.min(Number(data.interval) || session.interval_sec + 5, 60);
      session.interval_sec = nextInterval;
      session.next_poll_at = now + nextInterval * 1000;
      await store.set(key, JSON.stringify(session), "EX", remainingSec);
      return { status: "slow_down" as const, interval_sec: nextInterval };
    }
    if (data.error === "expired_token") {
      await store.del(key);
      return { status: "expired" as const, error: "GitHub device code expired. Start again." };
    }
    if (data.error === "access_denied") {
      await store.del(key);
      return { status: "denied" as const, error: "GitHub authorization was canceled." };
    }

    const accessToken = typeof data.access_token === "string" ? data.access_token : "";
    if (res.status !== 200 || data.error || !accessToken) {
      await store.del(key);
      const code = scrubErrorDetail(String(data.error ?? ""), 48);
      throw Object.assign(
        error(
          502,
          code
            ? `GitHub device authorization failed (${code}).`
            : `GitHub device authorization failed (HTTP ${res.status}).`,
        ),
        { code: "OAUTH_EXCHANGE_FAILED" },
      );
    }

    // Consume session atomically once authorized.
    const claimed = await store.getdel(key);
    if (!claimed) {
      return { status: "expired" as const, error: "Device authorization session already completed." };
    }

    const credential: OAuthCredentialPayload = {
      __prodspan_oauth_v1: true,
      provider: "github",
      access_token: accessToken,
      ...(typeof data.refresh_token === "string" && data.refresh_token
        ? { refresh_token: data.refresh_token }
        : {}),
      ...(typeof data.token_type === "string" ? { token_type: data.token_type } : {}),
      ...(parseExpiresAt(data, now) ? { expires_at: parseExpiresAt(data, now) } : {}),
      ...(typeof data.scope === "string" ? { scope: data.scope } : {}),
      client_id: session.client_id,
      token_endpoint: oauthTokenEndpoint("github"),
    };

    const result = await finalizeOAuthCredentials({
      actor,
      provider: "github",
      credential,
      connectorId: session.connector_id,
    });
    return { status: "authorized" as const, ...result };
  });

  app.get("/v1/connectors/oauth/grants/:grantId/resources", async (req) => {
    const actor = interactiveOwner(req);
    const grantId = z
      .string()
      .min(16)
      .max(256)
      .regex(/^[A-Za-z0-9_-]+$/)
      .parse(object(req.params).grantId);
    const raw = await getStore().get(grantRedisKey(grantId));
    if (!raw) {
      throw Object.assign(error(404, "OAuth authorization expired. Connect again."), {
        code: "OAUTH_GRANT_EXPIRED",
      });
    }
    const grant = JSON.parse(raw) as StoredOAuthGrant;
    if (grant.workspace_id !== actor.workspace_id || grant.user_id !== actor.user_id) {
      throw Object.assign(error(403, "OAuth authorization belongs to a different session"), {
        code: "OAUTH_GRANT_FORBIDDEN",
      });
    }
    const parsed = parseStoredCredentials(
      hooks.decrypt(Buffer.from(grant.encrypted_credentials_b64, "base64"), actor.workspace_id),
    );
    if (parsed.kind !== "oauth") {
      throw Object.assign(error(400, "Invalid OAuth grant payload"), { code: "OAUTH_GRANT_INVALID" });
    }
    const discovered = await discoverProviderResources(
      grant.provider,
      parsed.data.access_token,
      {
        region: grant.region,
        subdomain: grant.subdomain,
        accountHint: parsed.data.account_label,
      },
      request,
    );
    return {
      provider: grant.provider,
      resource_kind: discovered.resource_kind,
      account_label: discovered.account_label,
      resources: discovered.resources,
      resources_error: discovered.resources_error,
    };
  });

  app.get("/v1/connectors/:id/resources", async (req) => {
    const actor = owner(req);
    const id = uuidSchema.parse(object(req.params).id);
    const row = await runInWorkspace(
      actor.workspace_id,
      async (db) =>
        (
          await db.query<{
            id: string;
            provider: string;
            config: Record<string, unknown>;
            encrypted_credentials: Buffer | null;
          }>(
            "SELECT id, provider, config, encrypted_credentials FROM connectors WHERE id=$1 AND deleted_at IS NULL",
            [id],
          )
        ).rows[0],
    );
    if (!row) throw Object.assign(error(404, "Unknown connector"), { code: "CONNECTOR_NOT_FOUND" });
    if (!isOAuthProvider(row.provider)) {
      return {
        provider: row.provider,
        resource_kind: null,
        resources: [],
        resources_error: null,
      };
    }
    if (!row.encrypted_credentials) {
      throw Object.assign(error(422, "Connect credentials before loading provider resources"), {
        code: "CREDENTIALS_REQUIRED",
      });
    }
    const resolved = await resolveConnectorAccessToken({
      workspaceId: actor.workspace_id,
      connectorId: row.id,
      provider: row.provider,
      encryptedCredentials: row.encrypted_credentials,
      decryptFn: hooks.decrypt,
      encryptFn: hooks.encrypt,
      request,
      store: getStore(),
      env: getEnv(),
      now: getNow(),
      persist: async (nextBuf, prevBuf) => {
        const res = await runInWorkspace(actor.workspace_id, (db) =>
          db.query(
            "UPDATE connectors SET encrypted_credentials=$2, updated_at=now() WHERE id=$1 AND deleted_at IS NULL AND encrypted_credentials=$3",
            [row.id, nextBuf, prevBuf],
          ),
        );
        return (res.rowCount ?? 0) > 0;
      },
      reload: async () =>
        runInWorkspace(
          actor.workspace_id,
          async (db) =>
            (
              await db.query<{ encrypted_credentials: Buffer | null }>(
                "SELECT encrypted_credentials FROM connectors WHERE id=$1 AND deleted_at IS NULL",
                [row.id],
              )
            ).rows[0]?.encrypted_credentials ?? null,
        ),
    });

    const region = isValidPostHogRegion(row.config.region) ? row.config.region : resolved.credentials?.region;
    const subdomain = isValidSubdomain(row.config.subdomain)
      ? row.config.subdomain
      : resolved.credentials?.subdomain;

    const discovered = await discoverProviderResources(
      row.provider,
      resolved.accessToken,
      { region, subdomain, accountHint: resolved.credentials?.account_label },
      request,
    );
    return {
      provider: row.provider,
      resource_kind: discovered.resource_kind,
      account_label: discovered.account_label,
      resources: discovered.resources,
      resources_error: discovered.resources_error,
    };
  });
}
