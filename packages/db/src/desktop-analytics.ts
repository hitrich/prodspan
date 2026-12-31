import { mkdirSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { DatabaseSync, SQLInputValue, SQLOutputValue } from "node:sqlite";
import type { ClickHouseRole, QueryParams } from "./clickhouse.ts";
import { desktopSql } from "./desktop-sql.ts";

const zero = "00000000-0000-0000-0000-000000000000";
const shared = {
  workspace_id: "",
  surface_id: zero,
  timestamp: 0,
  ingested_at: 0,
  surface_slug: "unmapped",
  release_sha: "",
  issue_id: null,
  trace_id: "",
  session_id: "",
  user_id: "",
  account_id: "",
  user_segment: "unknown",
  account_arr_usd: 0,
  input_tokens: 0,
  cached_input_tokens: 0,
  output_tokens: 0,
  cost_usd: 0,
  eval_passed: null,
  attributes: {},
};
const tables = {
  product_signals: {
    ...shared,
    signal_id: "",
    facet_type: "friction",
    signal_type: "",
    idempotency_key: "",
    is_deleted: 0,
    modality: "quantitative",
    source: "sdk",
    severity: "info",
    status: "open",
    friction_category: "",
    cluster_fingerprint: "",
    title: "",
    body: "",
    pii_redaction_applied: 1,
    trust_zone: "untrusted_external_data",
    sentiment_score: 0,
    sentiment_label: "neutral",
    is_friction: 0,
    is_churn_signal: 0,
    funnel_name: "",
    funnel_step: "",
    funnel_completed: 0,
    latency_ms: 0,
    cls_score: 0,
    competitor_mentions: [],
    numeric_attributes: {},
  },
  ai_eval_traces: {
    ...shared,
    feature_key: "",
    span_id: "",
    prompt_version: "v1",
    model_provider: "anthropic",
    model_id: "",
    eval_suite_id: "default",
    eval_case_id: "",
    eval_score: null,
    failure_mode: "",
    ttft_ms: 0,
    total_latency_ms: 0,
    cache_write_tokens: 0,
    cache_hit_ratio: 0,
    retry_count: 0,
    attributed_revenue_usd: 0,
    user_outcome: "unknown",
    user_undid: 0,
    user_retained_d7: -1,
    task_run_group_id: "",
    thinking_tokens: 0,
    agentic_cost_multiplier: 1,
    cache_churn_events: 0,
    memoization_hit: 0,
    fallback_degraded: 0,
    stpa_uca_code: "none",
    repair_attribution_class: "none",
    error_cost_usd: 0,
  },
};
type Table = keyof typeof tables;
const date = (value: number) => new Date(value).toISOString().slice(0, 23).replace("T", " ");
const ms = (v: unknown) => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (v instanceof Date) return v.getTime();
  const raw = String(v);
  const n = Date.parse(/^\d{4}-\d\d-\d\d \d\d:\d\d/.test(raw) ? raw.replace(" ", "T") + "Z" : raw);
  if (!Number.isFinite(n)) throw Error("Invalid analytics timestamp");
  return n;
};
let connection: DatabaseSync | undefined;
export function closeDesktopAnalytics() {
  connection?.close();
  connection = undefined;
}

const day = 86400000;
const factorials = [0];
function functions(db: DatabaseSync) {
  const fn = (name: string, impl: (...args: SQLOutputValue[]) => SQLInputValue) =>
    db.function(name, { varargs: true, deterministic: true }, impl);
  fn("intDiv", (a, b) => Math.trunc(Number(a) / Number(b)));
  fn("toFloat64", (x) => (x === null ? null : Number(x)));
  fn("toInt64", (x) => Math.trunc(Number(x)));
  fn("toUInt64", (x) => Math.max(0, Math.trunc(Number(x))));
  fn("toString", (x) => String(x ?? ""));
  fn("toUnixTimestamp", (x) => Math.trunc(Number(x) / 1000));
  fn("toUnixTimestamp64Milli", (x) => Number(x));
  fn("fromUnixTimestamp64Milli", (x) => Number(x));
  fn("toDateTime", (x) => Number(x) * 1000);
  fn("toDate", (x) => Math.floor(Number(x) / day));
  fn("toIntervalDay", (x) => Number(x) * day);
  fn("toStartOfDay", (x) => Math.floor(Number(x) / day) * day);
  fn("toStartOfHour", (x) => Math.floor(Number(x) / 3600000) * 3600000);
  fn("toStartOfInterval", (x, step) => Math.floor(Number(x) / Number(step)) * Number(step));
  fn("dateDiff", (_, start, end) => Math.floor(Number(end) / 3600000) - Math.floor(Number(start) / 3600000));
  fn("multiIf", (...args) => {
    for (let i = 0; i < args.length - 1; i += 2) if (args[i]) return args[i + 1]!;
    return args.at(-1)!;
  });
  fn("greatest", (...values) => Math.max(...values.map(Number)));
  fn("least", (...values) => Math.min(...values.map(Number)));
  fn("exp", (x) => Math.exp(Number(x)));
  fn("pow", (x, y) => Math.pow(Number(x), Number(y)));
  // trialSql calls lgamma only on positive integral trial counts.
  fn("lgamma", (x) => {
    const n = Number(x) - 1;
    if (!Number.isSafeInteger(n) || n < 0 || n > 10_000_000) throw Error("Invalid trial count");
    while (factorials.length <= n) factorials.push(factorials.at(-1)! + Math.log(factorials.length));
    return factorials[n]!;
  });
  fn("isNotNull", (x) => Number(x !== null));
  fn("notEmpty", (x) => Number(!!x && x !== "[]"));
  fn("empty", (x) => Number(!x || x === "[]"));
  fn("lowerUTF8", (x) => String(x ?? "").toLowerCase());
  fn("leftUTF8", (x, n) =>
    Array.from(String(x ?? ""))
      .slice(0, Number(n))
      .join(""),
  );
  fn("positionCaseInsensitiveUTF8", (s, v) => String(s).toLowerCase().indexOf(String(v).toLowerCase()) + 1);
  fn("startsWith", (x, y) => Number(String(x).startsWith(String(y))));
  fn("severityIndex", (x) => ["info", "low", "medium", "high", "critical"].indexOf(String(x)) + 1);
  fn("has", (list, x) => Number(JSON.parse(String(list)).includes(x)));
  fn("mapContains", (map, key) => Number(Object.hasOwn(JSON.parse(String(map)), String(key))));
  fn("mapValue", (map, key, def) => {
    const data = JSON.parse(String(map));
    return Object.hasOwn(data, String(key)) ? data[String(key)] : def;
  });
  fn("pqlMatch", (value, pattern) => {
    const source = String(pattern);
    if (source.length > 256 || /\([^)]*[+*|][^)]*\)[+*{]/.test(source)) throw Error("Unsafe pattern");
    return Number(new RegExp(source, "u").test(String(value)));
  });
  fn("percentile", (values, p) => {
    const data = (JSON.parse(String(values)) as (number | null)[])
      .filter((x): x is number => x != null)
      .sort((a, b) => a - b);
    return data[Math.min(data.length - 1, Math.floor(data.length * Number(p)))] ?? null;
  });
  fn("extreme", (values, dir) => {
    const data = JSON.parse(String(values)) as [string, string | number][];
    let best: (typeof data)[number] | undefined;
    for (const next of data)
      if (!best || (Number(dir) > 0 ? next[1] > best[1] : next[1] < best[1])) best = next;
    return best?.[0] ?? null;
  });
}

function open() {
  if (connection) return connection;
  const folder = process.env.PRODSPAN_DESKTOP_DATA;
  if (process.env.PRODSPAN_DESKTOP !== "true" || !folder || !isAbsolute(folder))
    throw Error("Missing desktop data directory");
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const { DatabaseSync } = process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
  const db = new DatabaseSync(join(folder, "analytics.sqlite"));
  db.exec(
    "PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF; PRAGMA secure_delete=ON;",
  );
  for (const [table, defaults] of Object.entries(tables)) {
    const cols = Object.entries(defaults).map(
      ([key, value]) =>
        key +
        " " +
        (typeof value === "number" || key === "eval_passed" || key === "eval_score" ? "REAL" : "TEXT"),
    );
    const id = table === "product_signals" ? "signal_id" : "surface_id,feature_key,timestamp,trace_id";
    db.exec(
      "CREATE TABLE IF NOT EXISTS " +
        table +
        " (" +
        cols.join(",") +
        ",PRIMARY KEY(workspace_id," +
        id +
        "));" +
        "CREATE INDEX IF NOT EXISTS " +
        table +
        "_time ON " +
        table +
        "(workspace_id,timestamp);" +
        "CREATE INDEX IF NOT EXISTS " +
        table +
        "_trace ON " +
        table +
        "(workspace_id,trace_id)",
    );
  }
  // Derive desktop rollups directly from the facts. This keeps scoped filters
  // and erasure consistent without a second materialization or daemon.
  for (const [name, step] of [
    ["1m", 60000],
    ["1h", 3600000],
  ])
    db.exec(
      "CREATE TEMP VIEW surface_metrics_" +
        name +
        " AS SELECT *, cast(timestamp/" +
        step +
        " AS integer)*" +
        step +
        " AS bucket_" +
        name +
        ", 1 AS signal_count,is_friction AS friction_count,funnel_name!='' AS funnel_starts, funnel_completed AS funnel_completions," +
        "eval_passed IS NOT NULL AS eval_total,coalesce(eval_passed=1,0) AS eval_passed_count,cost_usd AS cost_usd_state FROM product_signals WHERE is_deleted=0",
    );
  db.exec(
    "CREATE TEMP VIEW signal_facets_1h AS SELECT * FROM surface_metrics_1h;" +
      "CREATE TEMP VIEW ai_eval_rollups_1h AS SELECT *, cast(timestamp/3600000 AS integer)*3600000 AS bucket_1h, " +
      "1 AS trace_count,eval_passed IS NOT NULL AS eval_total,eval_score IS NOT NULL AS eval_score_count," +
      "coalesce(eval_passed,0) AS eval_passed_count,coalesce(eval_score,0) AS eval_score_sum," +
      "cost_usd AS cost_usd_state, attributed_revenue_usd AS attributed_rev_state FROM ai_eval_traces",
  );
  functions(db);
  connection = db;
  return db;
}

function insert(db: DatabaseSync, table: Table, payload: string) {
  const fields = Object.entries(tables[table]);
  const put = db.prepare(
    "INSERT OR REPLACE INTO " +
      table +
      " (" +
      fields.map(([key]) => key).join(",") +
      ") VALUES (" +
      fields.map(() => "?").join(",") +
      ")",
  );
  const now = Date.now();
  db.exec("BEGIN IMMEDIATE");
  try {
    for (const line of payload.split("\n")) {
      if (!line) continue;
      const row = JSON.parse(line);
      put.run(
        ...fields.map(([key, value]) => {
          if (key === "timestamp" || key === "ingested_at") return ms(row[key] ?? now);
          const v = row[key] ?? value;
          return typeof v === "object" && v !== null
            ? JSON.stringify(v)
            : typeof v === "boolean"
              ? Number(v)
              : v;
        }),
      );
    }
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

const jsonFields = new Set([
  "attributes",
  "numeric_attributes",
  "competitor_mentions",
  "issues",
  "surfaces",
  "dimension_key",
]);
export function desktopExecute(role: ClickHouseRole, sql: string, params: QueryParams, payload?: string) {
  const db = open();
  const table = /\bprodspan\.(product_signals|ai_eval_traces)\b/.exec(sql)?.[1] as Table | undefined;
  if ((role === "writer" || role === "eval") && table && payload !== undefined) {
    insert(db, table, payload);
    return "";
  }
  if (role === "eraser" && table) {
    db.prepare("DELETE FROM " + table + " WHERE workspace_id=? AND user_id=?").run(
      String(params.workspaceId),
      String(params.actorHash),
    );
    return "";
  }
  if (role !== "reader") throw Error("Unsupported desktop analytics operation");
  const bindings: Record<string, SQLInputValue> = {};
  const statement = desktopSql(sql).replace(/\{(\w+):([^}]+)\}/g, (_, name: string, kind: string) => {
    const raw = params[name];
    if (raw === undefined) throw Error("Missing analytics binding " + name);
    if (kind.startsWith("DateTime")) bindings["$" + name] = ms(raw);
    else if (Array.isArray(raw)) bindings["$" + name] = JSON.stringify(raw);
    else if (raw === null) bindings["$" + name] = null;
    else if (/^(?:U?Int|Decimal|Float)\d+/.test(kind)) {
      if (!Number.isFinite(Number(raw))) throw Error("Invalid numeric analytics binding");
      bindings["$" + name] = Number(raw);
    } else bindings["$" + name] = String(raw);
    return "$" + name;
  });
  const dateBucket = sql.includes("toStartOfHour(timestamp) AS bucket");
  const query = db.prepare(statement);
  return query
    .all(bindings)
    .map((row) => {
      for (const [key, value] of Object.entries(row)) {
        if (jsonFields.has(key) && typeof value === "string") row[key] = JSON.parse(value);
        if (
          typeof value === "number" &&
          (key === "timestamp" || key === "ingested_at" || key === "ts" || (dateBucket && key === "bucket"))
        )
          row[key] = date(value);
      }
      return JSON.stringify(row);
    })
    .join("\n");
}
