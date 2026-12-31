import { chQuery } from "@prodspan/db";
import type { Principal } from "@prodspan/domain";
import { scopedPql } from "./signals";
import { windowOf, type Row } from "./http";

type Pair = { current_window: number; measured: number | null; samples: number; latest: number };
const day = 86_400_000;

// All SQL fragments are constants. A PQL definition can select rows, never
// introduce an aggregate, identifier or additional SQL clause.
const expressions = {
  signal_count: "count()",
  active_users: "uniqExactIf(user_id,user_id!='')",
  active_accounts: "uniqExactIf(account_id,account_id!='')",
  weekly_active_teams: "uniqExactIf(account_id,account_id!='')",
  conversion_rate: "100*countIf(funnel_completed=1 AND funnel_name!='')/nullIf(countIf(funnel_name!=''),0)",
  friction_rate: "100*countIf(is_friction=1)/nullIf(count(),0)",
  eval_pass_rate: "100*countIf(eval_passed=1)/nullIf(countIf(isNotNull(eval_passed)),0)",
  ai_cost_usd: "toFloat64(sum(cost_usd))",
  p95_latency_ms: "quantileExact(0.95)(latency_ms)",
  gross_margin: "100*(1-toFloat64(sum(cost_usd))/nullIf(toFloat64(sum(attributed_revenue_usd)),0))",
} as const;
type Formula = keyof typeof expressions | "exposed_arr" | "m3_retention";
const aliases: Readonly<Record<string, Formula>> = {
  funnel_conversion_rate: "conversion_rate",
  ai_gross_margin: "gross_margin",
  ai_eval_pass_rate: "eval_pass_rate",
  arr_at_risk_usd: "exposed_arr",
  m3_logo_retention: "m3_retention",
};

export function metricFormula(metric: Row): Formula | null {
  const key = String(metric.slug)
    .toLowerCase()
    .replace(/-[a-f0-9]{5}$/, "")
    .replaceAll("-", "_")
    .replace(/_pct$/, "");
  if (key === "exposed_arr" || key === "m3_retention") return key;
  if (Object.hasOwn(expressions, key)) return key as keyof typeof expressions;
  if (Object.hasOwn(aliases, key)) return aliases[key]!;
  return metric.unit === "count" ? "signal_count" : null;
}

function numeric(v: unknown) {
  return v == null || !Number.isFinite(Number(v)) ? null : Number(v);
}
function rounded(value: number) {
  return Math.round(value * 10000) / 10000;
}

export function metricValues(metric: Row, formula: Formula | null, rows?: Pair[]) {
  const current = rows?.find((row) => Number(row.current_window) === 1);
  const previous = rows?.find((row) => Number(row.current_window) === 0);
  const value = numeric(rows ? current?.measured : metric.current_value);
  const prior = numeric(rows ? previous?.measured : metric.baseline_value);
  const delta = value === null || prior === null ? null : rounded(value - prior);
  return {
    ...metric,
    current_value: value === null ? null : rounded(value),
    previous_value: prior === null ? null : rounded(prior),
    delta,
    period_delta_pct: delta === null || !prior ? null : rounded((100 * delta) / Math.abs(prior)),
    measurement_status: rows ? (value === null ? "insufficient_data" : "live") : "stored",
    measurement_formula: formula,
    sample_count: rows ? Number(current?.samples ?? 0) : null,
    freshness_at: rows
      ? current?.latest
        ? new Date(Number(current.latest)).toISOString()
        : null
      : metric.updated_at,
  };
}

async function measure(p: Principal, metric: Row, from: number, to: number) {
  const formula = metricFormula(metric);
  if (!formula) return metricValues(metric, null);
  // The seeded eval-failure facet identifies regressions. Its denominator is
  // every graded evaluation, including successful rows on the same surface.
  const definition = String(metric.pql_definition ?? "").trim();
  const pql = formula === "eval_pass_rate" && definition === "type:eval_fail" ? "" : definition;
  const { where, params } = scopedPql(p.workspace_id, pql, p.surface_allowlist);
  const span = to - from;
  const start = Math.max(0, from - span);
  const bounds =
    "timestamp>=fromUnixTimestamp64Milli({start:Int64}) AND timestamp<fromUnixTimestamp64Milli({end:Int64})";
  const period = "timestamp>=fromUnixTimestamp64Milli({split:Int64})";
  const condition = `(${where}) ${metric.surface_id ? "AND surface_id={metricSurface:UUID}" : ""}`;
  const values = { ...params, start, split: from, end: to, metricSurface: metric.surface_id ?? "" };
  let sql: string;
  if (formula === "exposed_arr") {
    // A customer can have many qualifying signals but contributes its ARR once.
    sql = `SELECT current_window,sum(exposure) AS measured,count() AS samples,max(seen) AS latest FROM (
      SELECT ${period} AS current_window, account_id,max(toFloat64(account_arr_usd)) AS exposure,
             max(toUnixTimestamp64Milli(timestamp)) AS seen
      FROM product_signals WHERE ${condition} AND ${bounds} AND account_id!=''
      GROUP BY current_window,account_id
    ) GROUP BY current_window`;
  } else if (formula === "m3_retention") {
    // Match the overview's day-60 return definition. Each account contributes
    // once per period if it has at least one qualifying anchor day.
    sql = `SELECT current_window,100*countIf(returned)/count() AS measured,count() AS samples,max(seen) AS latest
       FROM (SELECT current_window,account_id,max(has(days,anchor+60)) AS returned,max(last_seen) AS seen
         FROM (SELECT account_id,days,last_seen,arrayJoin(days) AS anchor,
           anchor>=intDiv({split:Int64},86400000)-60 AS current_window
           FROM (SELECT account_id,groupUniqArray(intDiv(toUnixTimestamp64Milli(timestamp),86400000)) AS days,
             max(toUnixTimestamp64Milli(timestamp)) AS last_seen
             FROM product_signals WHERE ${condition} AND account_id!='' AND
               timestamp>=fromUnixTimestamp64Milli({start:Int64}) - INTERVAL 60 DAY AND
               timestamp<fromUnixTimestamp64Milli({end:Int64}) GROUP BY account_id))
         WHERE anchor>=intDiv({start:Int64},86400000)-60 AND anchor<intDiv({end:Int64},86400000)-60
         GROUP BY current_window,account_id)
       GROUP BY current_window`;
  } else {
    const source =
      formula === "gross_margin"
        ? `ai_eval_traces WHERE workspace_id={pws:UUID} AND trace_id!='' AND (surface_id,trace_id) IN
           (SELECT surface_id,trace_id FROM product_signals WHERE ${condition} AND ${bounds} AND trace_id!='')`
        : `product_signals WHERE ${condition}`;
    const week =
      formula === "weekly_active_teams" && span > 7 * day
        ? `AND timestamp>=fromUnixTimestamp64Milli(if(${period},{end:Int64},{split:Int64})) - INTERVAL 7 DAY`
        : "";
    sql = `SELECT ${period} AS current_window,${expressions[formula]} AS measured,
      count() AS samples,max(toUnixTimestamp64Milli(timestamp)) AS latest
      FROM ${source} AND ${bounds} ${week} GROUP BY current_window`;
  }
  return metricValues(metric, formula, await chQuery<Pair>(sql, values));
}

export async function measureMetrics(p: Principal, metrics: Row[], input: Row) {
  if (!input.from && !input.to) return metrics.map((metric) => metricValues(metric, metricFormula(metric)));
  const { from, to } = windowOf(input);
  const result: Row[] = [];
  // Bound concurrent reads for larger metric trees on small self-hosted instances.
  for (let i = 0; i < metrics.length; i += 4)
    result.push(
      ...(await Promise.all(metrics.slice(i, i + 4).map((metric) => measure(p, metric, from, to)))),
    );
  return result;
}
