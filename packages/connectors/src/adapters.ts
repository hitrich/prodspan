import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import type { SignalInput } from "@prodspan/sdk";
import { publicUrl } from "@prodspan/security/ssrf";
import { parse } from "csv-parse/sync";
import { sha } from "./scrubber.js";
import { transcript } from "./transcript.js";

const POSTHOG_SECRET_RE =
  /AKIA[0-9A-Z]{16}|gh[pousr]_[\w]{24,}|ph[xc]_[\w-]{10,}|[rs]k_(?:live|test)_\w{16,}|sk-[\w-]{20,}|xox[baprs]-[\w-]{10,}|ps_(?:ing|qry|mcp|adm|brg)_[\w-]{12,}|eyJ[\w-]+\.[\w-]+\.[\w-]+|Bearer\s+\S+|https?:\/\/[^\s/]{1,256}:[^\s/]{1,256}@|(?:password|passwd|api[_-]?key|token|secret|access_key|auth_code|code)\s*[=:]\s*\S+/gi;
const POSTHOG_EMAIL_RE = /[\w.%+-]{1,128}@[\w.-]{1,253}\.[a-z]{2,64}\b/gi;
const POSTHOG_SSN_RE = /\b(?!000|666|9\d\d)\d{3}-(?!00)\d{2}-(?!0000)\d{4}\b/g;
const POSTHOG_PHONE_RE = /\+\d[\d ().-]{8,22}\d|\(?\b\d{3}\)?[ .-]\d{3}[ .-]\d{4}\b/g;
const POSTHOG_IP_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b|(?<!\w)[a-f\d:]{2,45}(?!\w)/gi;
const POSTHOG_HOST_RE = /^[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/i;

export function scrubPostHogValue(raw: unknown, maxLen = 512): string {
  const str = typeof raw === "string" ? raw : typeof raw === "number" ? String(raw) : "";
  if (!str) return "";
  return str
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(POSTHOG_SECRET_RE, "[REDACTED_SECRET]")
    .replace(POSTHOG_EMAIL_RE, "[REDACTED_EMAIL]")
    .replace(POSTHOG_SSN_RE, "[REDACTED_SSN]")
    .replace(POSTHOG_PHONE_RE, "[REDACTED_PHONE]")
    .replace(POSTHOG_IP_RE, (v) => (isIP(v) ? "[REDACTED_IP]" : v))
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

export function cleanPostHogPathname(rawPath: unknown): string {
  if (typeof rawPath !== "string" || !rawPath.trim()) return "";
  let current = rawPath.trim().split(/[?#]/, 1)[0] ?? "";
  if (!current) return "";
  // Iteratively decode percent-encoding (up to 3 passes until stable) so double/triple-encoded
  // ?query, #hash, emails, or tokens cannot slip past stripping and scrubbing.
  for (let i = 0; i < 3; i++) {
    let next: string;
    try {
      next = decodeURIComponent(current);
    } catch {
      next = current.replace(/%[0-9a-fA-F]{2}/g, (m) => {
        try {
          return decodeURIComponent(m);
        } catch {
          return m;
        }
      });
    }
    const stripped = next.split(/[?#]/, 1)[0] ?? "";
    if (stripped === current) break;
    current = stripped;
    if (!current) return "";
  }
  const strippedAgain = current.trim();
  if (!strippedAgain) return "";
  const normalized = strippedAgain.startsWith("/") ? strippedAgain : "/" + strippedAgain;
  const cleaned = normalized
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .replace(POSTHOG_SECRET_RE, "[REDACTED_SECRET]")
    .replace(POSTHOG_EMAIL_RE, "[REDACTED_EMAIL]")
    .replace(POSTHOG_SSN_RE, "[REDACTED_SSN]")
    .slice(0, 512);
  return cleaned.startsWith("/") ? cleaned : "/" + cleaned;
}

/**
 * Extract a validated public HTTPS origin from PostHog $current_url or $host.
 * Rejects HTTP, localhost, private/internal IPs, non-standard ports, and userinfo.
 */
export function extractSafePostHogOrigin(rawUrl: unknown, rawHost?: unknown): string | null {
  if (typeof rawUrl === "string" && rawUrl.trim()) {
    try {
      const parsed = publicUrl(rawUrl.trim());
      if (parsed.protocol === "https:") return parsed.origin;
    } catch {
      /* Fall back to $host if $current_url is malformed or non-public. */
    }
  }
  if (typeof rawHost === "string") {
    const host = rawHost.trim().replace(/\.$/, "");
    if (host && POSTHOG_HOST_RE.test(host)) {
      try {
        const parsed = publicUrl("https://" + host);
        if (parsed.protocol === "https:") return parsed.origin;
      } catch {
        /* Host is not a public domain. */
      }
    }
  }
  return null;
}

export function extractSafePostHogUrl(
  rawUrl: unknown,
  rawHost?: unknown,
  rawPathname?: unknown,
): { origin: string | null; url: string | null; pathname: string } {
  const origin = extractSafePostHogOrigin(rawUrl, rawHost);
  let rawPathFromUrl = "";
  if (typeof rawUrl === "string" && rawUrl.trim()) {
    try {
      rawPathFromUrl = new URL(rawUrl.trim()).pathname;
    } catch {
      /* URL is optional. */
    }
  }
  const pathname = cleanPostHogPathname(
    typeof rawPathname === "string" && rawPathname.trim() ? rawPathname : rawPathFromUrl,
  );
  const url = origin ? (origin + (pathname || "/")).slice(0, 1024) : null;
  return { origin, url, pathname };
}

export type ObjectRow = Record<string, unknown>;
export function object(value: unknown): ObjectRow {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as ObjectRow) : {};
}
const array = (value: unknown): ObjectRow[] => (Array.isArray(value) ? value.map(object) : []);
const string = (v: unknown) => String(v ?? "");
export interface ConnectorPlugin {
  provider: string;
  normalize(payload: unknown): SignalInput[];
  verify(headers: Record<string, string | string[] | undefined>, raw: Buffer, key: string): boolean;
}
export function verifySignature(
  provider: string,
  headers: Record<string, string | string[] | undefined>,
  raw: Buffer,
  key: string,
  now = Date.now(),
) {
  let signature = string(headers["x-prodspan-signature"] ?? headers["x-signature"]);
  let prefix = "",
    algorithm = "sha256";
  const recent = (s: string) => /^\d+$/.test(s) && Math.abs(now / 1000 - Number(s)) < 300;
  if (provider === "custom_webhook") {
    const at = string(headers["x-prodspan-timestamp"]);
    if (!recent(at)) return false;
    prefix = at + ".";
  }
  if (provider === "zendesk") {
    const at = string(headers["x-zendesk-webhook-signature-timestamp"]);
    if (!Date.parse(at) || Math.abs(now - Date.parse(at)) > 300_000) return false;
    prefix = at;
    signature = Buffer.from(string(headers["x-zendesk-webhook-signature"]), "base64").toString("hex");
  }
  if (provider === "github") signature = string(headers["x-hub-signature-256"]);
  if (provider === "linear") signature = string(headers["linear-signature"]);
  if (provider === "intercom") {
    signature = string(headers["x-hub-signature"]);
    algorithm = signature.startsWith("sha256=") ? "sha256" : "sha1";
  }
  if (provider === "stripe") {
    const fields = string(headers["stripe-signature"]).split(",");
    const t = fields.find((f) => f.startsWith("t="))?.slice(2) ?? "";
    if (!recent(t)) return false;
    prefix = t + ".";
    signature = fields.find((f) => f.startsWith("v1="))?.slice(3) ?? "";
  }
  if (provider === "slack") {
    const t = string(headers["x-slack-request-timestamp"]);
    if (!recent(t)) return false;
    prefix = "v0:" + t + ":";
    signature = string(headers["x-slack-signature"]);
  }
  const expected = createHmac(algorithm, key).update(prefix).update(raw).digest();
  const value = signature.replace(/^(sha256|sha1|v0)=/, "");
  return (
    /^[a-f0-9]+$/i.test(value) &&
    value.length === expected.length * 2 &&
    timingSafeEqual(expected, Buffer.from(value, "hex"))
  );
}
function base(title: string, body: string, source: SignalInput["source"], id?: string): SignalInput {
  return {
    schema_version: "ops/v1",
    signal_id: randomUUID(),
    timestamp: new Date().toISOString(),
    signal_category: "qualitative",
    facet_type: "feedback",
    signal_type: "support_ticket",
    source,
    title: title.trim().slice(0, 300),
    body: body.slice(0, 32768),
    idempotency_key: id ? sha(source + "|" + id) : undefined,
  };
}
export function importFile(
  content: string,
  format: string,
  surface?: string,
  mapping: Record<string, string> = {},
): SignalInput[] {
  if (format === "transcript") return transcript(content, surface);
  const rows: Record<string, string>[] =
    format === "csv"
      ? parse(content, {
          columns: true,
          bom: true,
          skip_empty_lines: true,
          trim: true,
          max_record_size: 262144,
          to: 25001,
        })
      : content
          .trim()
          .split(/\n(?=##?\s|---\s*$)/m, 25001)
          .filter((s) => s.trim() && s.trim() !== "---")
          .map((section) => ({ body: section, title: section.split("\n")[0]?.replace(/^#+\s*/, "") ?? "" }));
  return rows.map((r, i) => {
    for (const [key, header] of Object.entries(mapping))
      if (Object.hasOwn(r, header) && !["__proto__", "prototype", "constructor"].includes(key))
        r[key] = r[header]!;
    const body = r.body ?? r.message ?? r.feedback ?? r.comment ?? r.text ?? r.description ?? r.quote ?? "";
    const signal = base(
      r.title || r.subject || body,
      body,
      format === "csv" ? "file_drop_csv" : "file_drop_md",
      sha(JSON.stringify(r)) + "-" + i,
    );
    signal.surface_slug = r.surface_slug || r.surface || surface;
    signal.actor = {
      account_id: r.account_id || r.customer || r.account || undefined,
      account_arr:
        r.arr || r.account_arr || r.account_arr_usd
          ? Number(r.arr || r.account_arr || r.account_arr_usd)
          : undefined,
    };
    if (r.timestamp || r.date) {
      const date = new Date(r.timestamp || r.date || "");
      signal.timestamp = Number.isNaN(date.valueOf()) ? "invalid" : date.toISOString();
    }
    if (r.score) {
      signal.signal_type = "nps_csat_feedback";
      signal.metrics = { nps_score: Number(r.score) };
    }
    if (r.signal_type) signal.signal_type = r.signal_type as SignalInput["signal_type"];
    if (r.facet_type) signal.facet_type = r.facet_type as SignalInput["facet_type"];
    if (r.severity) signal.severity = r.severity as SignalInput["severity"];
    return signal;
  });
}
export function normalizeWebhook(provider: string, raw: unknown): SignalInput[] {
  const p = object(raw),
    d = object(p.data),
    data = object(d.object);
  const event = object(p.event),
    props = object(p.properties),
    issue = object(p.issue ?? p.pull_request ?? p.release ?? p.deployment);
  const conversation = object(d.item);
  const versioned =
    provider === "zendesk" && p.id && p.updated_at
      ? [p.id, p.updated_at]
      : provider === "github" && issue.id && issue.updated_at
        ? [issue.id, issue.updated_at]
        : provider === "linear" && d.id && d.updatedAt
          ? [d.id, d.updatedAt]
          : provider === "intercom" && conversation.id && conversation.updated_at
            ? [conversation.id, conversation.updated_at]
            : provider === "slack" && event.channel && event.ts
              ? [event.channel, event.ts]
              : (provider === "posthog" || provider === "stripe") && p.id
                ? [p.id]
                : null;
  const id = sha(JSON.stringify(versioned || p));
  const link = string(issue.html_url ?? d.url ?? p.url);
  let posthogExternalUrl: string | undefined;
  let signal: SignalInput;
  switch (provider) {
    case "github": {
      if (p.deployment_status && object(p.deployment_status).state !== "success") return [];
      const release = !!p.release || !!p.deployment || (p.action === "closed" && issue.merged === true);
      if (!p.issue && !p.pull_request && !release) return [];
      signal = base(
        string(issue.title || issue.name || issue.tag_name || issue.ref || issue.sha),
        string(issue.body ?? issue.description),
        "github",
        id,
      );
      const labels = array(issue.labels).map((label) => string(label.name).toLowerCase());
      if (labels.includes("bug")) signal.classification = { friction_category: "bug_crash" };
      if (labels.some((label) => ["critical", "p0", "severity:critical"].includes(label)))
        signal.severity = "critical";
      signal.attributes = {
        "github.repo": string(object(p.repository).full_name),
        "github.pr_number": string(issue.number),
      };
      signal.signal_type = release ? "release_event" : "github_issue";
      if (release) {
        signal.facet_type = "release_event";
        signal.signal_category = "engineering";
        const commit = string(issue.merge_commit_sha ?? issue.sha ?? issue.target_commitish);
        signal.release_sha = /^[a-f\d]{7,40}$/i.test(commit) ? commit : undefined;
        signal.release_version = string(issue.tag_name).slice(0, 64) || undefined;
      }
      break;
    }
    case "zendesk":
      signal = base(string(p.subject ?? p.title), string(p.description ?? p.comment), "zendesk", id);
      if (p.priority === "urgent") signal.severity = "critical";
      if (p.priority === "high") signal.severity = "high";
      const satisfaction = object(p.satisfaction_rating).score;
      if (satisfaction === "good" || satisfaction === "bad") {
        const positive = satisfaction === "good";
        signal.classification = {
          sentiment: {
            score: positive ? 1 : -1,
            label: positive ? "positive" : "negative",
            method: "explicit_rating",
          },
        };
      }
      signal.actor = { account_id: string(p.organization_id) };
      break;
    case "linear":
      signal = base(string(d.title ?? d.identifier), string(d.description), "linear", id);
      signal.signal_type = "linear_issue";
      if (d.priority === 1) signal.severity = "critical";
      break;
    case "stripe": {
      const churn = /deleted|cancel|failed/.test(string(p.type));
      const reason = object(data.cancellation_details);
      signal = base(
        string(p.type),
        [reason.feedback, reason.comment].filter(Boolean).join(" · "),
        "stripe",
        id,
      );
      signal.signal_type = churn ? "churn_reason" : "feature_adoption";
      signal.facet_type = churn ? "churn" : "adoption";
      signal.signal_category = "revenue";
      const items = array(object(data.items).data);
      const mrr = items.reduce((sum, item) => {
        const price = object(item.price),
          interval = object(price.recurring);
        return (
          sum +
          (Number(price.unit_amount ?? 0) * Number(item.quantity ?? 1)) /
            (100 * (interval.interval === "year" ? 12 : 1) * Number(interval.interval_count ?? 1))
        );
      }, 0);
      signal.actor = { account_id: string(data.customer), account_mrr: items.length ? mrr : undefined };
      break;
    }
    case "intercom": {
      const source = object(object(d.item).source);
      const strip = (value: unknown) =>
        string(value)
          .replace(/<[^>]*>/g, " ")
          .replace(/\s+/g, " ")
          .trim();
      const turns = array(object(conversation.conversation_parts).conversation_parts)
        .filter((v) => ["user", "lead", "contact"].includes(string(object(v.author).type)))
        .map((v) => strip(v.body));
      signal = base(
        strip(source.subject || source.body),
        [strip(source.body), ...turns].join("\n"),
        "intercom",
        id,
      );
      signal.actor = { account_id: string(object(conversation.company).company_id) || undefined };
      break;
    }
    case "slack":
      if (event.bot_id || event.subtype === "bot_message" || !event.text) return [];
      signal = base(string(event.text), string(event.text), "slack", id);
      signal.signal_type = "community_post";
      signal.attributes = { "slack.channel": string(event.channel) };
      break;
    case "posthog": {
      const name = string(p.event ?? p.name).trim();
      if (!name) return [];
      const { origin, url: safeUrl, pathname } = extractSafePostHogUrl(
        props.$current_url,
        props.$host,
        props.$pathname,
      );
      posthogExternalUrl = safeUrl || undefined;
      const route = pathname.replace(/\/(?:[0-9]{2,}|[0-9a-f-]{32,36})(?=\/|$)/gi, "/:id");

      const isException = name === "$exception";
      const isSurvey = name === "$survey sent";
      const isPageview = name === "$pageview";
      const rage = /rage.?click/i.test(name);
      const drop = /drop.?off/i.test(name);
      const vital = name === "$web_vitals";
      const friction =
        isException || rage || drop || /dead.?click|error|crash|fail/i.test(name);

      // Extract scrubbed exception metadata if present
      const firstExc = Array.isArray(props.$exception_list) && props.$exception_list.length
        ? object(props.$exception_list[0])
        : undefined;
      const excType = isException
        ? scrubPostHogValue(props.$exception_type ?? firstExc?.type, 160)
        : "";
      const excMessage = isException
        ? scrubPostHogValue(props.$exception_message ?? firstExc?.value, 512)
        : "";

      // Extract scrubbed survey response if present
      let rawSurveyResp: unknown = props.$survey_response;
      if (rawSurveyResp === undefined && isSurvey) {
        const respKey = Object.keys(props).find((k) => /^\$survey_response_\d+$/.test(k));
        if (respKey) rawSurveyResp = props[respKey];
      }
      const surveyRespStr = Array.isArray(rawSurveyResp)
        ? rawSurveyResp.map((v) => string(v)).join(", ")
        : rawSurveyResp;
      const surveyResponse = isSurvey ? scrubPostHogValue(surveyRespStr, 512) : "";
      const surveyName = isSurvey ? scrubPostHogValue(props.$survey_name, 120) : "";
      const elText = scrubPostHogValue(props.$el_text, 256);

      const title = isException
        ? scrubPostHogValue([name, excType, excMessage].filter(Boolean).join(": "), 300) || "$exception"
        : isSurvey
          ? scrubPostHogValue(surveyName ? `${name}: ${surveyName}` : name, 300) || "$survey sent"
          : isPageview
            ? scrubPostHogValue(route ? `$pageview ${route}` : name, 300) || "$pageview"
            : scrubPostHogValue(name, 300) || "posthog_event";

      const bodyParts = isException
        ? [excType, excMessage, safeUrl || route]
        : isSurvey
          ? [surveyResponse, safeUrl || route]
          : isPageview
            ? [safeUrl || route || "/"]
            : [elText, safeUrl || route];
      const bodyText = bodyParts.filter(Boolean).join(" — ");

      signal = base(title, bodyText, "posthog", id);
      signal.signal_category = isSurvey ? "qualitative" : "quantitative";
      signal.signal_type = isSurvey
        ? "nps_csat_feedback"
        : rage
          ? "rage_click"
          : drop
            ? "funnel_dropoff"
            : vital
              ? "latency_cls_spike"
              : friction
                ? "ux_friction"
                : "feature_adoption";
      signal.facet_type = isSurvey
        ? "feedback"
        : vital
          ? "latency_cls"
          : friction
            ? "friction"
            : "adoption";
      if (isException) {
        signal.severity = "high";
        signal.classification = { friction_category: "bug_crash" };
      } else if (rage || /dead.?click/i.test(name)) {
        signal.severity = "medium";
      } else if (isPageview) {
        signal.severity = "info";
      }

      const attrs: Record<string, string> = {
        user_id: string(p.distinct_id),
        "posthog.event": scrubPostHogValue(name, 128),
      };
      if (origin) attrs["posthog.origin"] = origin;
      if (safeUrl) attrs["posthog.url"] = safeUrl;
      if (excType) attrs["posthog.exception_type"] = excType;
      if (excMessage) attrs["posthog.exception_message"] = excMessage;
      if (surveyResponse) attrs["posthog.survey_response"] = surveyResponse;
      if (elText) attrs["posthog.el_text"] = elText;
      signal.attributes = attrs;

      const errorSig = isException ? (excType || excMessage || name).slice(0, 256) : undefined;
      signal.context = {
        route_template: route.slice(0, 256),
        session_id: scrubPostHogValue(props.$session_id, 128),
        funnel_name: scrubPostHogValue(props.funnel_name, 128),
        funnel_step: scrubPostHogValue(props.funnel_step, 128),
        ...(errorSig ? { error_signature: errorSig } : {}),
      };
      if (vital) {
        const cls = Number(props.$web_vitals_CLS_value ?? 0);
        const inp = Number(props.$web_vitals_INP_value ?? props.$web_vitals_LCP_value ?? 0);
        signal.metrics = {
          cls_score: Number.isFinite(cls) ? cls : 0,
          latency_ms: Number.isFinite(inp) ? inp : 0,
        };
      }
      if (props.funnel_step) {
        signal.metrics = { ...signal.metrics, funnel_completed: props.funnel_completed === true ? 1 : 0 };
      }
      signal.actor = { account_id: scrubPostHogValue(object(props.$groups).company, 128) };
      break;
    }
    default:
      return [raw as SignalInput];
  }
  signal.provenance = {
    external_id: string(issue.id ?? p.id ?? event.ts ?? d.id),
    external_url: (provider === "posthog" ? posthogExternalUrl : link) || undefined,
  };
  const observed =
    p.timestamp ??
    issue.published_at ??
    issue.merged_at ??
    issue.updated_at ??
    issue.created_at ??
    d.updatedAt ??
    p.updated_at;
  if (typeof observed === "string") {
    const timestamp = Date.parse(observed);
    signal.timestamp = Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : observed;
  } else {
    const seconds = Number(
      provider === "stripe" ? p.created : provider === "slack" ? event.ts : conversation.updated_at,
    );
    if (seconds > 0 && seconds < 8.64e12) signal.timestamp = new Date(seconds * 1000).toISOString();
  }
  return [signal];
}
export const connectors: ConnectorPlugin[] = [
  "github",
  "linear",
  "stripe",
  "slack",
  "intercom",
  "zendesk",
  "posthog",
  "custom_webhook",
].map((provider) => ({
  provider,
  normalize: (payload) => normalizeWebhook(provider, payload),
  verify: (headers, raw, key) => verifySignature(provider, headers, raw, key),
}));
function attributes(input: unknown) {
  return Object.fromEntries(
    array(input).map(({ key, value }) => [string(key), string(Object.values(object(value))[0])]),
  ) as Record<string, string>;
}
export function otlp(input: unknown): SignalInput[] {
  const doc = object(input),
    signals: SignalInput[] = [];
  for (const r of array(doc.resourceLogs ?? doc.resourceSpans ?? doc.resourceMetrics)) {
    const common = attributes(object(r.resource).attributes);
    for (const scope of array(r.scopeLogs ?? r.scopeSpans ?? r.scopeMetrics)) {
      for (const row of array(scope.spans ?? scope.logRecords ?? scope.metrics)) {
        const points = array(object(row.gauge ?? row.sum ?? row.histogram).dataPoints);
        for (const point of points.length ? points : [row]) {
          const attrs = { ...common, ...attributes(point.attributes) };
          const body = string(object(row.body).stringValue ?? object(row.status).message);
          const hex = (v: unknown) => (v instanceof Uint8Array ? Buffer.from(v).toString("hex") : string(v));
          const title = string(row.name ?? row.eventName ?? row.severityText ?? body);
          const signal = base(title, body, "otlp_http", sha(JSON.stringify([r.resource, row.name, point])));
          const ns = (v: unknown) => (/^\d{1,20}$/.test(string(v)) ? BigInt(string(v)) : 0n);
          const start = ns(
            points.length
              ? point.timeUnixNano
              : (point.startTimeUnixNano ?? point.timeUnixNano ?? point.observedTimeUnixNano),
          );
          if (start > 0n) signal.timestamp = new Date(Number(start / 1000000n)).toISOString();
          signal.context = {
            trace_id: hex(row.traceId) || undefined,
            span_id: hex(row.spanId) || undefined,
            route_template: attrs["http.route"]?.slice(0, 256),
            error_signature: (attrs["exception.type"] ?? attrs["error.type"])?.slice(0, 256),
            session_id: attrs["session.id"]?.slice(0, 128),
          };
          signal.attributes = Object.fromEntries(
            Object.entries(attrs)
              .filter(
                ([k]) =>
                  !/^gen_ai\.(prompt|completion|input\.messages|output\.messages|system_instructions|tool\.(call\.arguments|call\.result))/i.test(
                    k,
                  ),
              )
              .slice(0, 128)
              .map(([k, v]) => [k.slice(0, 128), v.slice(0, 1024)]),
          );
          signal.surface_slug =
            (attrs["prodspan.surface"] ?? attrs["service.name"])
              ?.toLowerCase()
              .replace(/[^a-z0-9_-]+/g, "-")
              .replace(/^-+/, "")
              .slice(0, 64) || undefined;
          const version = attrs["service.version"]?.slice(0, 64);
          const commit = attrs["vcs.commit.sha"] ?? attrs["vcs.ref.head.revision"] ?? version;
          signal.release_sha = commit && /^[a-f0-9]{7,40}$/i.test(commit) ? commit : undefined;
          signal.release_version = version;
          const env = attrs["deployment.environment.name"] ?? attrs["deployment.environment"];
          if (env === "production" || env === "staging" || env === "preview" || env === "development")
            signal.environment = env;
          signal.actor = { account_id: attrs["prodspan.account.id"] ?? attrs["tenant.id"] };
          const end = ns(point.endTimeUnixNano);
          const ms = start && end > start ? Number(end - start) / 1e6 : 0;
          signal.metrics = { latency_ms: ms };
          signal.signal_category = "quantitative";
          const severity = Number(row.severityNumber);
          const failed =
            severity >= 13 || Number(object(row.status).code) === 2 || !!signal.context.error_signature;
          signal.facet_type = ms > 3000 ? "latency_cls" : failed ? "friction" : "adoption";
          signal.signal_type = ms > 3000 ? "latency_cls_spike" : failed ? "ux_friction" : "feature_adoption";
          signal.severity =
            severity >= 21
              ? "critical"
              : severity >= 17 || Number(object(row.status).code) === 2
                ? "high"
                : severity >= 13
                  ? "medium"
                  : severity >= 9
                    ? "low"
                    : "info";
          if (point.asDouble !== undefined || point.asInt !== undefined || point.sum !== undefined) {
            const value = Number(point.asDouble ?? point.asInt ?? point.sum);
            signal.metrics = { [title]: value };
            if (/latency|duration/i.test(title))
              signal.metrics.latency_ms = value * (row.unit === "s" ? 1000 : 1);
            if (/cls/i.test(title)) signal.metrics.cls_score = value;
            if ((signal.metrics.latency_ms ?? 0) > 3000 || (signal.metrics.cls_score ?? 0) > 0.25) {
              signal.signal_type = "latency_cls_spike";
              signal.facet_type = "latency_cls";
            }
          }
          const model = attrs["gen_ai.request.model"] ?? attrs["gen_ai.response.model"];
          if (model) {
            const passed = attrs["prodspan.eval.passed"] ?? attrs["prodspan.ai.eval.passed"];
            // A span name and attributes are enough for model telemetry. Completion
            // payloads can also appear in a log body or exception status message.
            signal.body = "";
            if (!row.name && !row.eventName) signal.title = "AI operation";
            signal.signal_category = "ai_eval";
            signal.signal_type = passed === "false" ? "ai_eval_regression" : "feature_adoption";
            signal.facet_type = passed === "false" ? "eval_fail" : "adoption";
            signal.ai_telemetry = {
              model,
              provider: attrs["gen_ai.provider.name"] ?? attrs["gen_ai.system"],
              input_tokens: Number(attrs["gen_ai.usage.input_tokens"] ?? 0),
              output_tokens: Number(attrs["gen_ai.usage.output_tokens"] ?? 0),
              cached_tokens: Number(attrs["gen_ai.usage.cache_read.input_tokens"] ?? 0),
              latency_ms: ms,
              cost_usd: Number(attrs["prodspan.cost_usd"] ?? 0),
              eval_passed: passed === "true" ? true : passed === "false" ? false : undefined,
              eval_score: attrs["prodspan.eval.score"] ? Number(attrs["prodspan.eval.score"]) : undefined,
              prompt_version: attrs["prodspan.prompt.version"],
            };
          }
          if (attrs["prodspan.signal_type"])
            signal.signal_type = attrs["prodspan.signal_type"] as SignalInput["signal_type"];
          if (attrs["prodspan.facet_type"])
            signal.facet_type = attrs["prodspan.facet_type"] as SignalInput["facet_type"];
          signals.push(signal);
          if (signals.length > 1000) return signals;
        }
      }
    }
  }
  return signals;
}
