// Polling guidance describes what the worker actually reads. A provider's
// webhook can carry additional event types, even when polling is enabled.
export const providers = {
  github: {
    name: "GitHub",
    events: "Issues, pull requests and releases",
    token: "Create a fine-grained token with read access to issues in the selected repositories.",
    poll: "Polling reads updated issues. Use a webhook for releases and merges.",
    signing: "shared",
    webhook:
      "In each repository, add a webhook in Settings. Paste this URL, choose JSON and enter the same secret.",
    test: "Subscribe to issues, pull requests or releases. Update an issue to test delivery. The initial ping carries no signals.",
  },
  posthog: {
    name: "PostHog",
    events: "Exceptions, custom product events, UX friction, web vitals and page activity",
    token:
      "Create a personal API key with query access to this project. The project token only sends events.",
    poll: "ProdSpan syncs the last 30 days on first import, capturing $exception, custom product events, $rageclick, $deadclick, $web_vitals, funnel_dropoff, $survey sent and page activity.",
    signing: "shared",
    webhook: "POST a JSON event with its ID, event name, timestamp and properties through a signing relay.",
    test: "Send the HMAC-SHA256 hex digest of the exact JSON body in X-ProdSpan-Signature. For a direct connection, use polling.",
  },
  linear: {
    name: "Linear",
    events: "Issue titles, descriptions and priorities",
    token: "Create a personal API key with read access to issues in the teams you want to follow.",
    poll: "ProdSpan reads issues updated in teams accessible to the key.",
    signing: "provider",
    webhook:
      "Create an issue webhook in your Linear workspace. Paste this URL and save its signing secret here.",
    test: "Edit an issue in a subscribed team. Linear deliveries must reach ProdSpan within one minute.",
  },
  stripe: {
    name: "Stripe",
    events: "Subscription changes, cancellations and billing events",
    token: "Create a restricted API key with read access to Events in the correct Stripe account and mode.",
    poll: "ProdSpan reads customer.subscription events. Add a webhook to include payment failures.",
    signing: "provider",
    webhook:
      "Add a webhook endpoint in Stripe, paste this URL and subscribe to customer.subscription events or invoice.payment_failed.",
    test: "Save that endpoint’s whsec_ signing secret here. Send an event in the same Stripe mode as the endpoint.",
  },
  intercom: {
    name: "Intercom",
    events: "Conversations and customer replies",
    token: "Use a workspace app access token with permission to read conversations.",
    poll: "ProdSpan reads recently updated conversations from the workspace.",
    signing: "provider",
    webhook: "In your Intercom app, paste this URL in webhook settings and subscribe to conversation events.",
    test: "Save the app’s client secret here, then send a conversation event with a subject or message.",
  },
  slack: {
    name: "Slack",
    events: "Messages from people in selected channels",
    token:
      "Grant your app channel history access, install it in the workspace and invite it to each channel.",
    poll: "ProdSpan reads messages from the selected channels and skips bot messages.",
    signing: "provider",
    webhook:
      "Save the app signing secret here first. In Slack Event Subscriptions, paste this URL and let Slack verify it.",
    test: "Subscribe to message events, invite the app and post a message in a listed channel. Bot messages are skipped.",
  },
  zendesk: {
    name: "Zendesk",
    events: "Tickets, priorities and satisfaction ratings",
    token: "Use a Zendesk OAuth bearer token with permission to export tickets from this tenant.",
    poll: "ProdSpan reads ticket updates from the incremental ticket export.",
    signing: "provider",
    webhook:
      "Create a POST webhook for this URL in Zendesk and save its signing secret here. Attach it to a ticket trigger.",
    test: "Send JSON with id, subject, description and updated_at at the top level. Update a ticket to run the trigger.",
  },
  custom_webhook: {
    name: "Custom webhook",
    events: "OpenProductSignal v1 events from a server you control",
    token: null,
    poll: null,
    signing: "shared",
    webhook: "POST one OPS v1 signal as JSON. Set X-ProdSpan-Timestamp to the current Unix time in seconds.",
    test: "Sign the timestamp, a dot and the exact body with HMAC-SHA256. Send sha256= followed by the hex digest in X-ProdSpan-Signature within five minutes.",
  },
} as const;
export type Provider = keyof typeof providers;
export function isProvider(value: string | null | undefined): value is Provider {
  return !!value && Object.hasOwn(providers, value);
}

export function needsActivation(status: string) {
  return status === "paused" || status === "error" || status === "disconnected";
}

type Config = {
  surface_slug?: string;
  repos?: string[];
  channels?: string[];
  project_id?: string;
  region?: "eu" | "us";
  subdomain?: string;
  poll_interval_sec?: number;
  events?: string[];
  include_pageviews?: boolean;
  detected_origin?: string;
};
export type Connector = {
  id: string;
  name: string;
  provider: string;
  status: string;
  config: Config;
  has_credentials: boolean;
  auth_method?: "oauth" | "token" | null;
  oauth_account?: string | null;
  last_synced_at: string | null;
  last_webhook_at: string | null;
  last_webhook_accepted: number | null;
  last_error: string | null;
};
export type SyncRun = {
  id: string;
  started_at: string;
  status: "running" | "succeeded" | "failed" | "partial";
  signals_ingested: number;
  signals_deduped: number;
  signals_dlq: number;
  error_summary?: string | null;
};
export type ConnectorDetail = Connector & { runs: SyncRun[] };

export type OAuthFlow = "authorization_code" | "device_code";
export type OAuthResourceKind = "project" | "repos" | "channels" | null;
export type OAuthProviderCapability = {
  provider: Provider;
  supported: boolean;
  enabled: boolean;
  mode: "dcr" | "client" | "device" | "none";
  flows: OAuthFlow[];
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
export type OAuthProvidersResponse = {
  providers: Partial<Record<Provider, OAuthProviderCapability>>;
};
export type OAuthResource = {
  id: string;
  name: string;
  description?: string | null;
  private?: boolean;
};
export type OAuthStartResponse = {
  provider: Provider;
  flow: "authorization_code";
  authorize_url: string;
  state: string;
  redirect_uri: string;
  expires_at: string;
};
export type OAuthExchangeResult = {
  ok: true;
  provider: Provider;
  grant_id: string | null;
  expires_at: string | null;
  account_label: string | null;
  region?: "us" | "eu" | null;
  subdomain?: string | null;
  connector_id?: string | null;
  connector_updated?: boolean;
  resource_kind: OAuthResourceKind;
  resources: OAuthResource[];
  resources_error: string | null;
};
export type OAuthDeviceStartResponse = {
  provider: "github";
  flow: "device_code";
  device_session_id: string;
  user_code: string;
  verification_uri: string;
  interval_sec: number;
  expires_at: string;
};
export type OAuthDevicePollResponse =
  | {
      status: "pending" | "slow_down" | "expired" | "denied";
      interval_sec?: number;
      error?: string;
    }
  | ({ status: "authorized" } & OAuthExchangeResult);
export type OAuthResourcesResponse = {
  provider: Provider;
  resource_kind: OAuthResourceKind;
  account_label?: string | null;
  resources: OAuthResource[];
};

export type DesktopOAuthOpenOutcome =
  { ok: true; result: OAuthExchangeResult } | { ok: false; canceled?: boolean; error: string; code?: string };

export type DesktopWorkspaceBridge = {
  oauth?: {
    begin: () => Promise<{ sessionId: string; redirectUri: string; expiresAt: string }>;
    open: (params: {
      sessionId: string;
      authorizeUrl: string;
      state: string;
    }) => Promise<DesktopOAuthOpenOutcome>;
    cancel: (sessionId?: string) => Promise<void>;
    openVerificationUrl?: (url: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  };
  pickDirectory?: (options?: { defaultPath?: string }) => Promise<string | null>;
};

export function getDesktopWorkspace(): DesktopWorkspaceBridge | undefined {
  if (typeof window === "undefined") return undefined;
  return (window as Window & { prodspanWorkspace?: DesktopWorkspaceBridge }).prodspanWorkspace;
}

export function isValidZendeskSubdomain(value: string) {
  const tenant = value.trim().toLowerCase();
  return /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(tenant);
}

export function preferredOAuthFlow(cap?: OAuthProviderCapability): OAuthFlow | null {
  if (!cap || !cap.supported || !cap.enabled || !cap.flows.length) return null;
  if (cap.mode === "device" && cap.flows.includes("device_code")) return "device_code";
  if (cap.flows.includes("authorization_code")) return "authorization_code";
  if (cap.flows.includes("device_code")) return "device_code";
  return cap.flows[0] ?? null;
}

export type ParsedOAuthPopupMessage =
  { ok: true; result: OAuthExchangeResult } | { ok: false; error: string; code?: string };

export function parseOAuthPopupMessage(
  data: unknown,
  expectedState: string,
  expectedProvider?: Provider,
): ParsedOAuthPopupMessage | null {
  if (!expectedState || !data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  if (record.type !== "prodspan:oauth:result") return null;
  if (typeof record.state !== "string" || record.state !== expectedState) return null;
  if (record.ok === true) {
    const payload = record.payload;
    if (!payload || typeof payload !== "object") return null;
    const result = payload as Partial<OAuthExchangeResult>;
    if (expectedProvider && result.provider && result.provider !== expectedProvider) return null;
    if (typeof result.grant_id !== "string" && result.connector_updated !== true) return null;
    return { ok: true, result: result as OAuthExchangeResult };
  }
  if (record.ok === false) {
    const rawError = record.error;
    const message =
      typeof rawError === "string"
        ? rawError
        : rawError &&
            typeof rawError === "object" &&
            typeof (rawError as { message?: unknown }).message === "string"
          ? (rawError as { message: string }).message
          : "Authorization did not complete.";
    const code =
      typeof record.code === "string"
        ? record.code
        : rawError &&
            typeof rawError === "object" &&
            typeof (rawError as { code?: unknown }).code === "string"
          ? (rawError as { code: string }).code
          : undefined;
    return { ok: false, error: message, code };
  }
  return null;
}

export function syncFailureSummary(record: Pick<ConnectorDetail, "last_error" | "runs">): string | null {
  const direct = record.last_error?.trim();
  if (direct) return direct;
  const latest = record.runs[0];
  if (latest && (latest.status === "failed" || latest.status === "partial")) {
    const runError = latest.error_summary?.trim();
    if (runError) return runError;
  }
  return null;
}

export function defaultConnectorName(
  provider: Provider,
  accountLabel?: string | null,
  resourceName?: string | null,
): string {
  const base = providers[provider].name;
  const suffix = resourceName?.trim() || accountLabel?.trim();
  if (!suffix) return base;
  if (suffix.toLowerCase().includes(base.toLowerCase())) return suffix.slice(0, 120);
  return `${base} · ${suffix}`.slice(0, 120);
}

export class ConnectorInputError extends Error {
  field: string;
  constructor(field: string, message: string) {
    super(message);
    this.field = field;
  }
}

const POSTHOG_EVENT_RE = /^[$A-Za-z0-9][A-Za-z0-9 _.:/-]{0,127}$/;

export function parsePosthogEvents(raw: string | undefined): string[] {
  return [
    ...new Set(
      (raw ?? "")
        .split(/[,\r\n]+/)
        .map((item) => item.trim())
        .filter(Boolean),
    ),
  ];
}

export function isValidPosthogEventName(event: string): boolean {
  return POSTHOG_EVENT_RE.test(event) && !event.includes("--") && !event.includes("//");
}

function list(raw: string | undefined) {
  return [
    ...new Set(
      (raw ?? "")
        .trim()
        .split(/[,\s]+/)
        .filter(Boolean),
    ),
  ];
}

export type ConnectorPayloadOptions = {
  oauthGrantId?: string;
  oauthConnected?: boolean;
};

export function connectorPayload(
  provider: Provider,
  values: Record<string, string>,
  existing?: Connector,
  options?: ConnectorPayloadOptions,
) {
  const name = values.name?.trim();
  if (!name || name.length > 120)
    throw new ConnectorInputError("name", "Use a name between 1 and 120 characters.");
  const config: Config = { surface_slug: values.surface || undefined };
  const credentials = providers[provider].token ? values.credentials?.trim() || undefined : undefined;
  const oauth_grant_id = providers[provider].token
    ? (options?.oauthGrantId ?? values.oauth_grant_id)?.trim() || undefined
    : undefined;
  if (oauth_grant_id && credentials)
    throw new ConnectorInputError(
      "credentials",
      "Choose either OAuth authorization or a manual token, not both.",
    );
  if (
    providers[provider].token &&
    values.credentials &&
    (!credentials || credentials.length > 4096 || /\s/.test(credentials))
  )
    throw new ConnectorInputError(
      "credentials",
      "Paste the token alone, without spaces or an authorization prefix.",
    );
  const webhook_secret = values.secret?.trim() || undefined;
  if (values.secret && (!webhook_secret || webhook_secret.length < 16 || webhook_secret.length > 2048))
    throw new ConnectorInputError("secret", "Use a signing secret between 16 and 2,048 characters.");

  if (provider === "github") {
    config.repos = list(values.repos);
    if (
      !config.repos.length ||
      config.repos.length > 10 ||
      config.repos.some(
        (repo) => !/^[\w.-]+\/[\w.-]+$/.test(repo) || repo.split("/").some((part) => /^\.{1,2}$/.test(part)),
      )
    )
      throw new ConnectorInputError("repos", "Enter up to 10 repositories in owner/repository format.");
  }
  if (provider === "slack") {
    config.channels = list(values.channels);
    if (
      !config.channels.length ||
      config.channels.length > 25 ||
      config.channels.some((id) => !/^[A-Z0-9]{1,40}$/.test(id))
    )
      throw new ConnectorInputError(
        "channels",
        "Enter up to 25 channel IDs using uppercase letters and numbers.",
      );
  }
  if (provider === "posthog") {
    const project = values.project_id?.trim();
    if (!project || !/^\d+$/.test(project))
      throw new ConnectorInputError("project_id", "Use the numeric ID from your PostHog project.");
    if (values.region !== "eu" && values.region !== "us")
      throw new ConnectorInputError("region", "Choose the region where your PostHog project is hosted.");
    config.project_id = project;
    config.region = values.region;
    const events = parsePosthogEvents(values.posthog_events);
    if (events.length > 25 || events.some((event) => !isValidPosthogEventName(event))) {
      throw new ConnectorInputError(
        "posthog_events",
        "Enter up to 25 valid PostHog event names separated by commas or new lines (no -- or //).",
      );
    }
    if (events.length > 0) config.events = events;
    if (values.include_pageviews === "false") config.include_pageviews = false;
    else if (values.include_pageviews === "true") config.include_pageviews = true;
  }
  if (provider === "zendesk") {
    const tenant = values.subdomain?.trim().toLowerCase();
    if (!tenant || !isValidZendeskSubdomain(tenant))
      throw new ConnectorInputError("subdomain", "Enter only the part before .zendesk.com.");
    config.subdomain = tenant;
  }
  const hasAuth = !!(credentials || oauth_grant_id || options?.oauthConnected || existing?.has_credentials);
  if (hasAuth && providers[provider].token && values.minutes !== "manual") {
    const minutes = Number(values.minutes ?? "15");
    if (!Number.isInteger(minutes) || minutes < 5 || minutes > 1440)
      throw new ConnectorInputError("minutes", "Choose a whole number of minutes from 5 to 1,440.");
    config.poll_interval_sec = minutes * 60;
  }
  return {
    provider,
    name,
    config,
    credentials,
    ...(oauth_grant_id ? { oauth_grant_id } : {}),
    webhook_secret,
  };
}
