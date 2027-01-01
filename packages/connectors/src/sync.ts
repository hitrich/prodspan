import { withWorkspace } from "@prodspan/db";
import { decrypt, encrypt } from "@prodspan/security";
import { EgressError, safeRequest } from "@prodspan/security/ssrf";
import { Queue, Worker } from "bullmq";
import { extractSafePostHogOrigin, normalizeWebhook, type ObjectRow, object } from "./adapters.js";
import {
  type HttpRequester,
  isValidGitHubRepo,
  isValidPostHogProjectId,
  isValidSlackChannelId,
  isValidSubdomain,
  type OAuthKvStore,
  providerDisplayName,
  resolveConnectorAccessToken,
  scrubErrorDetail,
} from "./oauth.js";
import { inspectPressure } from "./pressure.js";
import { enqueue, error, ingestQueue, prefix, redis, redisConfig } from "./queue.js";
import { sha } from "./scrubber.js";

type Task = { workspace: string; id: string; backfill: boolean };
type Config = {
  repos?: string[];
  project_id?: string;
  subdomain?: string;
  channels?: string[];
  region?: "eu" | "us";
  surface_slug?: string;
  poll_interval_sec?: number;
  events?: string[];
  include_pageviews?: boolean;
  detected_origin?: string;
};
type Connector = {
  id: string;
  provider: string;
  config: Config;
  encrypted_credentials: Buffer;
  sync_cursor: { since?: string };
};

export type SyncErrorCategory =
  | "auth"
  | "permission"
  | "not_found"
  | "query"
  | "rate_limit"
  | "server"
  | "timeout"
  | "network"
  | "config"
  | "cursor"
  | "budget"
  | "unknown";

export class ConnectorSyncError extends Error {
  readonly category: SyncErrorCategory;
  readonly statusCode?: number;
  readonly providerCode?: string;

  constructor(
    category: SyncErrorCategory,
    message: string,
    opts?: { statusCode?: number; providerCode?: string },
  ) {
    super(message);
    this.name = "ConnectorSyncError";
    this.category = category;
    this.statusCode = opts?.statusCode;
    this.providerCode = opts?.providerCode;
  }
}

const POSTHOG_UUID_RE = /^[a-zA-Z0-9_-]{1,128}$/;
const POSTHOG_TS_RE =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(?:(Z)|([+-])(\d{2}):?(\d{2}))?$/;

export const POSTHOG_DEFAULT_EVENTS = [
  "$exception",
  "$rageclick",
  "$deadclick",
  "$web_vitals",
  "funnel_dropoff",
  "$survey sent",
] as const;
export const POSTHOG_PAGEVIEW_CAP = 250;
export const POSTHOG_MAX_CUSTOM_EVENTS = 25;
export const POSTHOG_INITIAL_SYNC_DAYS = 30;
export const POSTHOG_EVENT_NAME_RE = /^[$A-Za-z0-9][A-Za-z0-9 _.:/-]{0,127}$/;

export function isValidPostHogEventName(value: unknown): value is string {
  if (typeof value !== "string") return false;
  if (value.trim() !== value || !POSTHOG_EVENT_NAME_RE.test(value)) return false;
  if (value.includes("--") || value.includes("//")) return false;
  return true;
}

export function validatePostHogEvents(events: unknown): string[] | undefined {
  if (events === undefined || events === null) return undefined;
  if (!Array.isArray(events)) {
    throw new ConnectorSyncError("config", "PostHog events filter must be an array.");
  }
  if (events.length > POSTHOG_MAX_CUSTOM_EVENTS) {
    throw new ConnectorSyncError(
      "config",
      `PostHog events filter supports at most ${POSTHOG_MAX_CUSTOM_EVENTS} event names.`,
    );
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of events) {
    if (!isValidPostHogEventName(item)) {
      throw new ConnectorSyncError("config", "Invalid PostHog event name in connector configuration.");
    }
    if (!seen.has(item)) {
      seen.add(item);
      out.push(item);
    }
  }
  return out.length ? out : undefined;
}

function sqlQuoteEventName(name: string): string {
  if (!isValidPostHogEventName(name)) {
    throw new ConnectorSyncError("config", "Invalid PostHog event name in connector configuration.");
  }
  return `'${name.replace(/\\/g, "\\\\").replace(/'/g, "\\'")}'`;
}

export function buildPostHogEventFilter(
  config: Pick<Config, "events" | "include_pageviews">,
  allowPageviewsNow: boolean,
): string | null {
  const customEvents = validatePostHogEvents(config.events);
  if (customEvents) {
    const nonPageviews = customEvents.filter((e) => e !== "$pageview");
    const wantsPageview =
      config.include_pageviews === true ||
      (config.include_pageviews !== false && customEvents.includes("$pageview"));
    const active = wantsPageview && allowPageviewsNow ? [...nonPageviews, "$pageview"] : nonPageviews;
    if (!active.length) return null;
    return `event IN (${active.map(sqlQuoteEventName).join(",")})`;
  }
  const wantsPageview = config.include_pageviews !== false && allowPageviewsNow;
  const builtIns: string[] = wantsPageview
    ? [...POSTHOG_DEFAULT_EVENTS, "$pageview"]
    : [...POSTHOG_DEFAULT_EVENTS];
  return `(event IN (${builtIns.map(sqlQuoteEventName).join(",")}) OR (NOT startsWith(event, '$') AND event != ''))`;
}

/**
 * Parse a PostHog/ClickHouse timestamp into canonical 6-digit UTC ISO string
 * and exact BigInt microseconds since Unix epoch (preventing SQL injection and
 * avoiding millisecond truncation in JS Date.parse during monotonic checks).
 */
export function normalizePostHogTimestamp(raw: unknown): { utcLiteral: string; micros: bigint } {
  if (typeof raw !== "string") {
    throw new ConnectorSyncError("cursor", "PostHog returned an invalid event timestamp.");
  }
  const match = POSTHOG_TS_RE.exec(raw.trim());
  if (!match) {
    throw new ConnectorSyncError("cursor", "PostHog returned an invalid event timestamp.");
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const fracRaw = match[7] ?? "";
  const sign = match[9];
  const offH = match[10] ? Number(match[10]) : 0;
  const offM = match[11] ? Number(match[11]) : 0;

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > 31 ||
    hour > 23 ||
    minute > 59 ||
    second > 59 ||
    offH > 23 ||
    offM > 59
  ) {
    throw new ConnectorSyncError("cursor", "PostHog returned an invalid event timestamp.");
  }

  const baseMs = Date.UTC(year, month - 1, day, hour, minute, second);
  const check = new Date(baseMs);
  if (
    !Number.isFinite(baseMs) ||
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day ||
    check.getUTCHours() !== hour ||
    check.getUTCMinutes() !== minute ||
    check.getUTCSeconds() !== second
  ) {
    throw new ConnectorSyncError("cursor", "PostHog returned an invalid event timestamp.");
  }

  const offsetMs = sign ? (sign === "+" ? 1 : -1) * (offH * 60 + offM) * 60_000 : 0;
  const utcWholeSecMs = baseMs - offsetMs;
  const frac6 = Number(fracRaw.slice(0, 6).padEnd(6, "0"));
  const micros = BigInt(utcWholeSecMs) * 1000n + BigInt(frac6);

  const utcDate = new Date(utcWholeSecMs);
  const pad = (n: number, len = 2) => String(n).padStart(len, "0");
  const utcLiteral =
    `${pad(utcDate.getUTCFullYear(), 4)}-${pad(utcDate.getUTCMonth() + 1)}-${pad(utcDate.getUTCDate())}` +
    `T${pad(utcDate.getUTCHours())}:${pad(utcDate.getUTCMinutes())}:${pad(utcDate.getUTCSeconds())}` +
    `.${pad(frac6, 6)}Z`;

  return { utcLiteral, micros };
}

function safeJsonObject(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === "string" && value.trim()) {
    try {
      return object(JSON.parse(value));
    } catch {
      return {};
    }
  }
  return {};
}

function extractProviderErrorDetail(rawBody: Buffer): { code?: string; detail?: string } {
  try {
    const data = object(JSON.parse(rawBody.toString("utf8")));
    const firstErr = Array.isArray(data.errors) && data.errors.length ? object(data.errors[0]) : undefined;
    const errObj = typeof data.error === "object" && data.error ? object(data.error) : undefined;
    const codeRaw =
      (typeof data.code === "string" && data.code) ||
      (typeof data.error === "string" && data.error) ||
      (typeof errObj?.code === "string" && errObj.code) ||
      (typeof object(firstErr?.extensions).code === "string" && String(object(firstErr?.extensions).code)) ||
      undefined;
    const detailRaw =
      (typeof data.detail === "string" && data.detail) ||
      (typeof data.error_description === "string" && data.error_description) ||
      (typeof data.message === "string" && data.message) ||
      (typeof errObj?.message === "string" && errObj.message) ||
      (typeof firstErr?.message === "string" && firstErr.message) ||
      undefined;
    const code = codeRaw ? scrubErrorDetail(codeRaw, 48) : undefined;
    const detail = detailRaw ? scrubErrorDetail(detailRaw, 120) : undefined;
    return { code: code || undefined, detail: detail || undefined };
  } catch {
    return {};
  }
}

function classifyHttpError(provider: string, status: number, body: Buffer): ConnectorSyncError {
  const name = providerDisplayName(provider);
  const { code, detail } = extractProviderErrorDetail(body);
  const suffix = detail ? `: ${detail}` : code ? ` (${code})` : "";
  if (status === 401) {
    return new ConnectorSyncError(
      "auth",
      `Authentication failed for ${name} (HTTP 401). Reconnect or verify your credentials.`,
      { statusCode: status, providerCode: code },
    );
  }
  if (status === 403) {
    return new ConnectorSyncError(
      "permission",
      `Access denied by ${name} (HTTP 403)${suffix}. Verify required permissions and scopes.`,
      { statusCode: status, providerCode: code },
    );
  }
  if (status === 404) {
    return new ConnectorSyncError(
      "not_found",
      `${name} resource not found (HTTP 404). Check the configured project, repository, channel, or subdomain.`,
      { statusCode: status, providerCode: code },
    );
  }
  if (status === 400 || status === 422) {
    return new ConnectorSyncError("query", `${name} rejected the sync query (HTTP ${status})${suffix}.`, {
      statusCode: status,
      providerCode: code,
    });
  }
  if (status === 429) {
    return new ConnectorSyncError(
      "rate_limit",
      `${name} rate limit exceeded (HTTP 429). Retry later or increase the polling interval.`,
      { statusCode: status, providerCode: code },
    );
  }
  if (status >= 500) {
    return new ConnectorSyncError(
      "server",
      `${name} returned a server error (HTTP ${status}). Retry shortly.`,
      {
        statusCode: status,
        providerCode: code,
      },
    );
  }
  return new ConnectorSyncError("unknown", `${name} returned HTTP ${status}${suffix}.`, {
    statusCode: status,
    providerCode: code,
  });
}

function classifyProviderPayloadError(
  provider: string,
  data: Record<string, unknown>,
): ConnectorSyncError | null {
  const name = providerDisplayName(provider);
  if (data.ok === false) {
    const code = scrubErrorDetail(String(data.error ?? "denied"), 48) || "denied";
    if (["invalid_auth", "token_revoked", "token_expired", "account_inactive", "not_authed"].includes(code)) {
      return new ConnectorSyncError(
        "auth",
        `${name} authentication failed (${code}). Reconnect or replace credentials.`,
        { providerCode: code },
      );
    }
    if (["missing_scope", "not_in_channel", "is_archived", "restricted_action"].includes(code)) {
      return new ConnectorSyncError(
        "permission",
        `${name} access denied (${code}). Verify channel access and app scopes.`,
        { providerCode: code },
      );
    }
    if (code === "channel_not_found") {
      return new ConnectorSyncError("not_found", `${name} channel not found (channel_not_found).`, {
        providerCode: code,
      });
    }
    if (code === "ratelimited") {
      return new ConnectorSyncError(
        "rate_limit",
        `${name} rate limit exceeded (ratelimited). Retry later or increase the polling interval.`,
        { providerCode: code },
      );
    }
    return new ConnectorSyncError("query", `${name} denied operation (${code}).`, { providerCode: code });
  }

  const errorsArray = Array.isArray(data.errors) ? data.errors : null;
  const hasArrayErrors = Boolean(errorsArray && errorsArray.length > 0);
  const hasNonArrayErrors = data.errors != null && !Array.isArray(data.errors) && Boolean(data.errors);
  const hasTopError = typeof data.error === "string" && data.error.length > 0;

  if (!hasArrayErrors && !hasNonArrayErrors && !hasTopError) return null;

  const first = hasArrayErrors ? object(errorsArray![0]) : undefined;
  const extCode = scrubErrorDetail(String(object(first?.extensions).code ?? ""), 48);
  const rawMsg =
    (typeof first?.message === "string" && first.message) ||
    (typeof data.error === "string" && data.error) ||
    (typeof data.errors === "string" && data.errors) ||
    "denied";
  const detail = scrubErrorDetail(rawMsg, 120) || "denied";

  if (/auth|unauthenticated|invalid.?token|expired/i.test(extCode + " " + detail)) {
    return new ConnectorSyncError(
      "auth",
      `${name} authentication failed (${detail}). Reconnect or verify credentials.`,
      { providerCode: extCode || undefined },
    );
  }
  if (/forbidden|permission|scope|denied/i.test(extCode + " " + detail)) {
    return new ConnectorSyncError("permission", `${name} denied operation: ${detail}.`, {
      providerCode: extCode || undefined,
    });
  }
  if (/rate.?limit|too many/i.test(extCode + " " + detail)) {
    return new ConnectorSyncError("rate_limit", `${name} rate limit exceeded: ${detail}.`, {
      providerCode: extCode || undefined,
    });
  }
  return new ConnectorSyncError("query", `${name} rejected the sync query: ${detail}.`, {
    providerCode: extCode || undefined,
  });
}

export function summarizeSyncError(provider: string, err: unknown): string {
  const name = providerDisplayName(provider);
  if (err instanceof ConnectorSyncError) {
    return scrubErrorDetail(err.message, 220) || `${name} sync failed.`;
  }
  const e = err as Error & { code?: string; statusCode?: number };
  if (
    e?.code &&
    [
      "OAUTH_REFRESH_FAILED",
      "OAUTH_TOKEN_EXPIRED",
      "OAUTH_REFRESH_UNAVAILABLE",
      "OAUTH_ENDPOINT_MISMATCH",
    ].includes(e.code)
  ) {
    return scrubErrorDetail(e.message, 220) || `OAuth token refresh failed. Reconnect ${name}.`;
  }
  if (err instanceof EgressError || e?.code === "UNSAFE_DESTINATION") {
    return `${name} endpoint was blocked by egress policy.`;
  }
  if (
    e?.name === "TimeoutError" ||
    e?.name === "AbortError" ||
    e?.code === "ETIMEDOUT" ||
    /timed?\s*out/i.test(e?.message ?? "")
  ) {
    return `Request to ${name} timed out. Check network connectivity and retry.`;
  }
  if (e?.code && ["ENOTFOUND", "ECONNREFUSED", "ECONNRESET", "EAI_AGAIN", "EHOSTUNREACH"].includes(e.code)) {
    return `Could not reach ${name} (${e.code}). Check network connectivity and retry.`;
  }
  const cleaned = scrubErrorDetail(e?.message ?? "", 140);
  return cleaned ? `${name} sync failed: ${cleaned}` : `${name} sync failed. Check credentials and retry.`;
}

const queueName = "connector-sync";
let queue: Queue<Task> | undefined;
function sink() {
  return (queue ??= new Queue<Task>(queueName, {
    prefix,
    connection: redisConfig(),
    defaultJobOptions: {
      attempts: 4,
      backoff: { type: "exponential", delay: 10000 },
      removeOnComplete: true,
      removeOnFail: 100,
    },
  }));
}
export const closeSync = async () => {
  await queue?.close();
  queue = undefined;
};
export async function scheduleSync(workspace: string, id: string, backfill = false) {
  const result = await withWorkspace(workspace, (db) =>
    db.query(
      `SELECT id FROM connectors WHERE id=$1 AND deleted_at IS NULL AND encrypted_credentials IS NOT NULL
    AND provider IN ('linear','stripe','github','posthog','slack','intercom','zendesk') AND status IN ('active','degraded')`,
      [id],
    ),
  );
  if (!result.rowCount) throw error(422, "Activate a poll-capable connector and add API credentials");
  const job = await sink().add(
    "sync",
    { workspace, id, backfill },
    { deduplication: { id: workspace + "-" + id } },
  );
  return { job_id: job.id, status: "queued" };
}
export async function enqueueDueSync(ws: string) {
  const { level: pressure } = await inspectPressure(redis(), ingestQueue().toKey("wait"));
  if (pressure === "red" || pressure === "full") return;
  const due = await withWorkspace(
    ws,
    async (db) =>
      (
        await db.query<{
          id: string;
        }>(
          `SELECT id FROM connectors WHERE deleted_at IS NULL AND encrypted_credentials IS NOT NULL
    AND provider IN ('linear','stripe','github','posthog','slack','intercom','zendesk') AND status IN ('active','degraded')
    AND config ? 'poll_interval_sec' AND (last_synced_at IS NULL OR last_synced_at+greatest((config->>'poll_interval_sec')::int,300)*$1::int*interval '1 second'<now())
    AND NOT EXISTS (SELECT 1 FROM connector_sync_runs r WHERE r.connector_id=connectors.id AND r.started_at>now()-interval '5 minutes') LIMIT 20`,
          [pressure === "yellow" ? 2 : 1],
        )
      ).rows,
  );
  for (const c of due) await scheduleSync(ws, c.id);
}
export function syncWorker() {
  const worker = new Worker<Task>(queueName, (job) => runConnectorSync(job.data), {
    prefix,
    connection: redisConfig(),
    concurrency: 2,
  });
  worker.on("error", (e) => console.warn("Connector queue unavailable", e.name));
  worker.on("failed", (job) => console.warn("Connector sync failed", job?.id));
  return worker;
}
const list = (items: unknown) => (Array.isArray(items) ? items.map(object) : []);
export async function* pages(
  provider: string,
  c: Config,
  token: string,
  since: string,
  request = safeRequest,
) {
  // Fixed vendor origins keep OAuth tokens separate from user-entered monitor URLs.
  const headers: Record<string, string> = {
    authorization: "Bearer " + token,
    "user-agent": "ProdSpan/1.0",
    accept: "application/json",
  };
  async function query(url: string, body?: object): Promise<Record<string, unknown>> {
    let res;
    try {
      res = await request(url, {
        method: body ? "POST" : "GET",
        headers: body ? { ...headers, "content-type": "application/json" } : headers,
        body: body ? JSON.stringify(body) : undefined,
        timeoutMs: 15000,
        maxBytes: 5242880,
      });
    } catch (e) {
      if (e instanceof ConnectorSyncError) throw e;
      const err = e as Error & { code?: string };
      if (e instanceof EgressError || err?.code === "UNSAFE_DESTINATION") {
        throw new ConnectorSyncError(
          "network",
          `${providerDisplayName(provider)} endpoint was blocked by egress policy.`,
        );
      }
      if (
        err?.name === "TimeoutError" ||
        err?.name === "AbortError" ||
        err?.code === "ETIMEDOUT" ||
        /timed?\s*out/i.test(err?.message ?? "")
      ) {
        throw new ConnectorSyncError(
          "timeout",
          `Request to ${providerDisplayName(provider)} timed out. Check network connectivity and retry.`,
        );
      }
      throw new ConnectorSyncError(
        "network",
        `Network error reaching ${providerDisplayName(provider)}${err?.code ? ` (${err.code})` : ""}.`,
      );
    }
    if (res.status < 200 || res.status >= 300) {
      throw classifyHttpError(provider, res.status, res.body);
    }
    let data: unknown;
    try {
      data = JSON.parse(res.body.toString("utf8"));
    } catch {
      throw new ConnectorSyncError("server", `${providerDisplayName(provider)} returned invalid JSON.`);
    }
    if (Array.isArray(data)) return { items: data };
    if (data && typeof data === "object") {
      const record = data as Record<string, unknown>;
      const payloadErr = classifyProviderPayloadError(provider, record);
      if (payloadErr) throw payloadErr;
      return record;
    }
    throw new ConnectorSyncError(
      "server",
      `${providerDisplayName(provider)} returned an unexpected JSON payload.`,
    );
  }
  const start = Date.parse(since);
  if (!Number.isFinite(start)) {
    throw new ConnectorSyncError("config", "Invalid sync checkpoint timestamp.");
  }
  const required = (v: unknown, label = "connector configuration") => {
    if (!v) throw new ConnectorSyncError("config", `Missing ${label}.`);
  };
  switch (provider) {
    case "zendesk": {
      // Only a single validated tenant label may be supplied. Never send credentials
      // to arbitrary next_page or after_url destinations in an external response.
      if (!isValidSubdomain(c.subdomain))
        throw new ConnectorSyncError("config", "Invalid Zendesk subdomain.");
      const origin = "https://" + c.subdomain + ".zendesk.com";
      let cursor = "";
      for (let n = 0; n < 50; n++) {
        const params = new URLSearchParams(
          cursor ? { cursor } : { start_time: String(Math.floor(start / 1000)) },
        );
        const result = await query(origin + "/api/v2/incremental/tickets/cursor.json?" + params);
        yield list(result.tickets).map((ticket) => ({
          ...ticket,
          timestamp: ticket.updated_at,
          url: origin + "/agent/tickets/" + encodeURIComponent(String(ticket.id)),
        }));
        if (result.end_of_stream === true) return;
        if (!result.after_cursor || String(result.after_cursor) === cursor)
          throw new ConnectorSyncError("cursor", "Invalid Zendesk pagination cursor.");
        cursor = String(result.after_cursor);
      }
      throw new ConnectorSyncError("budget", "Zendesk backfill exceeded page budget.");
    }
    case "github":
      required(c.repos?.length, "GitHub repositories");
      for (const repo of c.repos ?? []) {
        if (!isValidGitHubRepo(repo)) {
          throw new ConnectorSyncError("config", "Invalid GitHub repository configuration.");
        }
        for (let page = 1; page <= 50; page++) {
          const raw = await query(
            "https://api.github.com/repos/" +
              repo +
              "/issues?state=all&sort=updated&direction=asc&since=" +
              encodeURIComponent(since) +
              "&per_page=100&page=" +
              page,
          );
          const result = list(raw.items ?? raw);
          yield result.map((issue) => ({
            issue,
            repository: { full_name: repo },
            timestamp: issue.updated_at,
          }));
          if (result.length < 100) break;
          if (page === 50) throw new ConnectorSyncError("budget", "GitHub backfill exceeded page budget.");
        }
      }
      return;
    case "linear": {
      headers.authorization = token.startsWith("lin_api_") ? token : "Bearer " + token;
      let after: string | null = null;
      for (let n = 0; n < 50; n++) {
        const response = await query("https://api.linear.app/graphql", {
          query: `query Updates($after:String,$since:DateTimeOrDuration!){
          issues(first:100,after:$after,filter:{updatedAt:{gte:$since}}){nodes{id title description priority url updatedAt} pageInfo{hasNextPage endCursor}}}`,
          variables: { after, since },
        });
        const dataObj = object(response.data);
        const issues = dataObj.issues ? object(dataObj.issues) : null;
        if (!issues || !Array.isArray(issues.nodes)) {
          throw new ConnectorSyncError("server", "Linear response missing issues payload.");
        }
        yield list(issues.nodes).map((data) => ({ data, timestamp: data.updatedAt }));
        const pageInfo = object(issues.pageInfo);
        if (!pageInfo.hasNextPage) return;
        const nextCursor = typeof pageInfo.endCursor === "string" ? pageInfo.endCursor : "";
        if (!nextCursor || nextCursor === after) {
          throw new ConnectorSyncError("cursor", "Invalid Linear pagination cursor.");
        }
        after = nextCursor;
      }
      throw new ConnectorSyncError("budget", "Linear backfill exceeded page budget.");
    }
    case "stripe": {
      let after = "";
      for (let n = 0; n < 50; n++) {
        const result = await query(
          "https://api.stripe.com/v1/events?limit=100&created[gte]=" +
            Math.floor(start / 1000) +
            (after ? "&starting_after=" + encodeURIComponent(after) : ""),
        );
        const all = list(result.data);
        yield all
          .filter((v) => String(v.type).startsWith("customer.subscription."))
          .map((v) => ({ ...v, timestamp: new Date(Number(v.created) * 1000).toISOString() }));
        if (!result.has_more) return;
        const lastId = all.at(-1)?.id;
        if (typeof lastId !== "string" || !lastId || lastId === after) {
          throw new ConnectorSyncError("cursor", "Invalid Stripe pagination cursor.");
        }
        after = lastId;
      }
      throw new ConnectorSyncError("budget", "Stripe backfill exceeded page budget.");
    }
    case "posthog": {
      if (!isValidPostHogProjectId(c.project_id)) {
        throw new ConnectorSyncError("config", "Missing or invalid PostHog project ID.");
      }
      // Validate custom event filter up front before making any network calls.
      validatePostHogEvents(c.events);
      const startSec = Math.floor(start / 1000);
      const origin = "https://" + (c.region === "eu" ? "eu" : "us") + ".posthog.com";
      const pageSize = 250;
      let cursor: { utcLiteral: string; micros: bigint; uuid: string } | undefined;
      let pageviewsEmitted = 0;

      for (let n = 0; n < 50; n++) {
        const allowPageviews = pageviewsEmitted < POSTHOG_PAGEVIEW_CAP;
        const eventFilter = buildPostHogEventFilter(c, allowPageviews);
        if (!eventFilter) return;

        // Keyset pagination on (timestamp, toString(uuid)) with NO OFFSET clause
        // (PostHog validate_user_query rejects OFFSET on personal API keys).
        // Keep timestamp >= toDateTime(startSec) on every page for ClickHouse partition pruning.
        const keysetFilter = cursor
          ? ` AND (timestamp > parseDateTime64BestEffort('${cursor.utcLiteral}', 6, 'UTC') OR (timestamp = parseDateTime64BestEffort('${cursor.utcLiteral}', 6, 'UTC') AND toString(uuid) > '${cursor.uuid}'))`
          : "";
        const sql =
          `SELECT uuid, event, timestamp, distinct_id, properties FROM events WHERE timestamp >= toDateTime(${startSec})${keysetFilter}` +
          ` AND ${eventFilter} ORDER BY timestamp ASC, toString(uuid) ASC LIMIT ${pageSize}`;
        const result = await query(origin + "/api/projects/" + c.project_id + "/query/", {
          query: { kind: "HogQLQuery", query: sql },
        });
        if (!Array.isArray(result.results)) {
          throw new ConnectorSyncError("server", "PostHog response missing query results.");
        }
        const rows = result.results as unknown[][];
        const mapped = rows.map(([id, event, timestamp, distinct_id, properties]) => ({
          id,
          event,
          timestamp,
          distinct_id,
          properties: safeJsonObject(properties),
        }));
        const filtered: ObjectRow[] = [];
        for (const row of mapped) {
          if (row.event === "$pageview") {
            if (c.include_pageviews === false || pageviewsEmitted >= POSTHOG_PAGEVIEW_CAP) {
              continue;
            }
            pageviewsEmitted++;
          }
          filtered.push(row);
        }
        if (filtered.length || !mapped.length) {
          yield filtered;
        }
        if (rows.length < pageSize) return;

        const last = rows[rows.length - 1]!;
        const lastUuid = String(last[0] ?? "");
        if (!POSTHOG_UUID_RE.test(lastUuid)) {
          throw new ConnectorSyncError("cursor", "PostHog returned an invalid event UUID cursor.");
        }
        const lastTs = normalizePostHogTimestamp(last[2]);
        if (
          cursor &&
          (lastTs.micros < cursor.micros || (lastTs.micros === cursor.micros && lastUuid <= cursor.uuid))
        ) {
          throw new ConnectorSyncError("cursor", "PostHog pagination cursor did not advance.");
        }
        cursor = { utcLiteral: lastTs.utcLiteral, micros: lastTs.micros, uuid: lastUuid };
      }
      throw new ConnectorSyncError("budget", "PostHog backfill exceeded page budget.");
    }
    case "intercom": {
      let cursor = "";
      for (let n = 0; n < 50; n++) {
        const result = await query(
          "https://api.intercom.io/conversations?per_page=60" +
            (cursor ? "&starting_after=" + encodeURIComponent(cursor) : ""),
        );
        const rows = list(result.conversations);
        yield rows
          .filter((r) => Number(r.updated_at) * 1000 >= start)
          .map((item) => ({
            data: { item },
            timestamp: new Date(Number(item.updated_at) * 1000).toISOString(),
          }));
        const nextPage = object(object(result.pages).next);
        const nextCursor = typeof nextPage.starting_after === "string" ? nextPage.starting_after : "";
        const lastUpdatedMs = Number(rows.at(-1)?.updated_at) * 1000;
        if (!rows.length || !nextCursor || (Number.isFinite(lastUpdatedMs) && lastUpdatedMs < start)) return;
        if (nextCursor === cursor) {
          throw new ConnectorSyncError("cursor", "Invalid Intercom pagination cursor.");
        }
        cursor = nextCursor;
      }
      throw new ConnectorSyncError("budget", "Intercom backfill exceeded page budget.");
    }
    case "slack":
      required(c.channels?.length, "Slack channels");
      for (const channel of c.channels ?? []) {
        if (!isValidSlackChannelId(channel)) {
          throw new ConnectorSyncError("config", "Invalid Slack channel ID configuration.");
        }
        let cursor = "";
        for (let n = 0; n < 50; n++) {
          const result = await query(
            "https://slack.com/api/conversations.history?channel=" +
              encodeURIComponent(channel) +
              "&oldest=" +
              start / 1000 +
              "&limit=100" +
              (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
          );
          yield list(result.messages)
            .filter((m) => m.text && !m.bot_id)
            .map((event) => ({
              event: { ...event, channel },
              timestamp: new Date(Number(event.ts) * 1000).toISOString(),
            }));
          const meta = object(result.response_metadata);
          const nextCursor = typeof meta.next_cursor === "string" ? meta.next_cursor : "";
          if (!nextCursor) break;
          if (nextCursor === cursor) {
            throw new ConnectorSyncError("cursor", "Invalid Slack pagination cursor.");
          }
          if (n === 49) throw new ConnectorSyncError("budget", "Slack backfill exceeded page budget.");
          cursor = nextCursor;
        }
      }
      return;
  }
  throw new ConnectorSyncError("config", "Unsupported connector provider.");
}
export type SyncDeps = {
  withWorkspaceFn?: typeof withWorkspace;
  request?: HttpRequester;
  enqueueFn?: typeof enqueue;
  decryptFn?: typeof decrypt;
  encryptFn?: typeof encrypt;
  store?: OAuthKvStore | null;
  now?: () => number;
};

export async function runConnectorSync({ workspace: ws, id, backfill }: Task, deps: SyncDeps = {}) {
  const runInWorkspace = deps.withWorkspaceFn ?? withWorkspace;
  const request = deps.request ?? safeRequest;
  const enqueueSignals = deps.enqueueFn ?? enqueue;
  const decryptFn = deps.decryptFn ?? decrypt;
  const encryptFn = deps.encryptFn ?? encrypt;
  const store = deps.store === undefined ? redis() : deps.store;
  const now = deps.now ?? (() => Date.now());

  const source = await runInWorkspace(ws, async (db) => {
    const row = (
      await db.query<Connector>(
        `SELECT id,provider,config,encrypted_credentials,sync_cursor FROM connectors WHERE id=$1 AND deleted_at IS NULL
      AND status IN ('active','degraded') AND encrypted_credentials IS NOT NULL FOR UPDATE`,
        [id],
      )
    ).rows[0];
    if (!row) return;
    const run = (
      await db.query<{ id: string }>(
        `INSERT INTO connector_sync_runs(workspace_id,connector_id,status,cursor_before) VALUES ($1,$2,'running',$3) RETURNING id`,
        [ws, id, row.sync_cursor],
      )
    ).rows[0]!;
    return { row, run };
  });
  if (!source) return;
  const { row, run } = source;
  const cursor = { since: new Date(now() - 60000).toISOString() };
  const initialWindowDays = row.provider === "posthog" ? POSTHOG_INITIAL_SYNC_DAYS : 1;
  const since =
    (backfill ? undefined : row.sync_cursor.since) ??
    new Date(now() - (backfill ? 30 : initialWindowDays) * 86400000).toISOString();
  let accepted = 0,
    dedup = 0,
    rejected = 0;
  let failed = false;
  let errorSummary: string | null = null;
  let activeEncryptedCredentials = row.encrypted_credentials;
  const originCounts = new Map<string, number>();

  try {
    const resolved = await resolveConnectorAccessToken({
      workspaceId: ws,
      connectorId: id,
      provider: row.provider,
      encryptedCredentials: row.encrypted_credentials,
      decryptFn,
      encryptFn,
      request,
      store,
      now: now(),
      persist: async (nextBuf, prevBuf) => {
        const updated = await runInWorkspace(ws, (db) =>
          db.query(
            "UPDATE connectors SET encrypted_credentials=$2, updated_at=now() WHERE id=$1 AND deleted_at IS NULL AND encrypted_credentials=$3",
            [id, nextBuf, prevBuf],
          ),
        );
        return (updated.rowCount ?? 0) > 0;
      },
      reload: async () =>
        runInWorkspace(
          ws,
          async (db) =>
            (
              await db.query<{ encrypted_credentials: Buffer | null }>(
                "SELECT encrypted_credentials FROM connectors WHERE id=$1 AND deleted_at IS NULL",
                [id],
              )
            ).rows[0]?.encrypted_credentials ?? null,
        ),
    });
    activeEncryptedCredentials = resolved.encryptedCredentials;

    for await (const page of pages(row.provider, row.config, resolved.accessToken, since, request)) {
      if (!page.length) continue;
      if (row.provider === "posthog") {
        for (const payload of page) {
          const props = object((payload as ObjectRow).properties);
          const origin = extractSafePostHogOrigin(props.$current_url, props.$host);
          if (origin && (originCounts.has(origin) || originCounts.size < 200)) {
            originCounts.set(origin, (originCounts.get(origin) ?? 0) + 1);
          }
        }
      }
      const records = page
        .flatMap((payload: ObjectRow) => normalizeWebhook(row.provider, payload))
        .map((s) => ({
          ...s,
          surface_slug: row.config.surface_slug ?? s.surface_slug,
          idempotency_key: sha(id + "|" + s.idempotency_key),
          provenance: { ...s.provenance, connector_id: id },
        }));
      if (!records.length) continue;
      const result = await enqueueSignals(ws, records);
      accepted += result.accepted;
      dedup += result.deduplicated;
      rejected += result.rejected;
    }
  } catch (err) {
    failed = true;
    errorSummary = summarizeSyncError(row.provider, err);
  }
  let detectedOrigin: string | null = null;
  if (!failed && row.provider === "posthog" && originCounts.size > 0) {
    detectedOrigin =
      [...originCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
  }
  await runInWorkspace(ws, async (db) => {
    await db.query(
      `UPDATE connector_sync_runs SET status=$2,finished_at=now(),signals_ingested=$3,signals_deduped=$4,
      signals_dlq=$5,cursor_after=$6,error_summary=$7 WHERE id=$1`,
      [
        run.id,
        failed ? "failed" : rejected ? "partial" : "succeeded",
        accepted,
        dedup,
        rejected,
        failed ? null : cursor,
        failed ? errorSummary : null,
      ],
    );
    await db.query(
      `UPDATE connectors SET consecutive_failures=case when $2 then consecutive_failures+1 else 0 end,
      last_error=case when $2 then $6 else null end,
      status=case when $2 then 'degraded'::connector_status else 'active'::connector_status end,
      last_synced_at=case when $2 then last_synced_at else now() end,
      sync_cursor=case when $2 then sync_cursor else $3 end,
      config=case when not $2 and $7::text is not null then jsonb_set(config, '{detected_origin}', to_jsonb($7::text), true) else config end
      WHERE id=$1 AND deleted_at IS NULL AND status IN ('active','degraded')
        AND encrypted_credentials=$4
        AND config - 'poll_interval_sec' - 'detected_origin' = $5::jsonb - 'poll_interval_sec' - 'detected_origin'`,
      [id, failed, cursor, activeEncryptedCredentials, row.config, errorSummary, detectedOrigin],
    );
    if (!failed && detectedOrigin) {
      if (row.config.surface_slug) {
        await db.query(
          `UPDATE product_surfaces SET website_url=$2
           WHERE slug=$1 AND deleted_at IS NULL AND website_url IS NULL`,
          [row.config.surface_slug, detectedOrigin],
        );
      } else {
        await db.query(
          `UPDATE product_surfaces SET website_url=$1
           WHERE id=(
             SELECT id FROM product_surfaces
             WHERE deleted_at IS NULL AND slug <> 'unassigned'
             ORDER BY created_at ASC, id ASC
             LIMIT 1
           )
           AND website_url IS NULL
           AND (SELECT count(*) FROM product_surfaces WHERE deleted_at IS NULL AND slug <> 'unassigned') = 1`,
          [detectedOrigin],
        );
      }
    }
  });
  if (failed) throw new Error(errorSummary ?? "Sync failed");
}
