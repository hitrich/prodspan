import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { SignalInput } from "@prodspan/sdk";
import { parse } from "csv-parse/sync";
import { sha } from "./scrubber.js";
import { transcript } from "./transcript.js";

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
      const name = string(p.event ?? p.name);
      let location = "";
      try {
        location = new URL(string(props.$current_url)).pathname;
      } catch {
        /* URL is optional. */
      }
      signal = base(name, location, "posthog", id);
      signal.signal_category = "quantitative";
      const rage = /rage.?click/i.test(name),
        drop = /drop.?off/i.test(name),
        vital = name === "$web_vitals";
      if (name === "$pageview" && !props.funnel_step) return [];
      const friction = rage || drop || /dead.?click|error/i.test(name);
      signal.signal_type = rage
        ? "rage_click"
        : drop
          ? "funnel_dropoff"
          : vital
            ? "latency_cls_spike"
            : friction
              ? "ux_friction"
              : "feature_adoption";
      signal.facet_type = vital ? "latency_cls" : friction ? "friction" : "adoption";
      signal.attributes = { user_id: string(p.distinct_id) };
      const route = string(props.$pathname ?? location).replace(
        /\/(?:[0-9]{2,}|[0-9a-f-]{32,36})(?=\/|$)/gi,
        "/:id",
      );
      signal.context = {
        route_template: route.slice(0, 256),
        session_id: string(props.$session_id),
        funnel_name: string(props.funnel_name),
        funnel_step: string(props.funnel_step),
      };
      if (vital)
        signal.metrics = {
          cls_score: Number(props.$web_vitals_CLS_value ?? 0),
          latency_ms: Number(props.$web_vitals_INP_value ?? 0),
        };
      if (props.funnel_step)
        signal.metrics = { ...signal.metrics, funnel_completed: props.funnel_completed === true ? 1 : 0 };
      signal.actor = { account_id: string(object(props.$groups).company) };
      break;
    }
    default:
      return [raw as SignalInput];
  }
  signal.provenance = {
    external_id: string(issue.id ?? p.id ?? event.ts ?? d.id),
    external_url: link || undefined,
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
