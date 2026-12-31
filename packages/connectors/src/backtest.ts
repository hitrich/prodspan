import { chQuery, type PoolClient, withWorkspace } from "@prodspan/db";
import {
  compilePql,
  type Guardrail,
  metricDirection,
  type Rule,
  replay,
  type Sample,
  trialSql,
} from "@prodspan/query-lang";
import { z } from "zod";
import { object } from "./adapters.js";
import { error } from "./queue.js";
import { sha } from "./scrubber.js";

const metrics = {
  signal_count: "count()",
  friction_rate: "100*sum(is_friction)/nullIf(count(),0)",
  ai_cost_usd: "toFloat64(sum(cost_usd))",
  funnel_conversion_rate: "100 * sum(funnel_completed) / nullIf(countIf(funnel_name != ''),0)",
  signal_rate_per_1k_sessions: "1000 * count() / nullIf(uniqExactIf(session_id,session_id!=''),0)",
  negative_sentiment_rate: "100*avg(sentiment_score < -0.25)",
  avg_sentiment: "avg(sentiment_score)",
  ai_eval_pass_rate_pct: "100 * avg(eval_passed)",
  p95_latency_ms: "quantile(0.95)(latency_ms)",
  affected_arr_usd: "sum(account_value)",
  ai_gross_margin_pct: "100*(1-toFloat64(sum(cost_usd))/nullIf(toFloat64(sum(attributed_revenue_usd)),0))",
};
const dimensionColumns = {
  surface_id: "surface_id",
  segment: "user_segment",
  friction_category: "friction_category",
  release_sha: "release_sha",
  model_name: "attributes['gen_ai.request.model']",
};
const dimensionNames = z
  .array(z.enum(["surface_id", "segment", "friction_category", "release_sha", "model_name"]))
  .max(4);
const dimensions = (c: Record<string, unknown>) =>
  Array.from(new Set(dimensionNames.parse(c.group_by ?? []))).sort();
export type GroupKey = Record<string, string>;
export function evidenceFilter(rule: RuleRecord, ws: string, group: GroupKey) {
  const compiled = compilePql(rule.pql_query, ws);
  if (rule.surface_id) {
    compiled.where += " AND surface_id={scopeSurface:UUID}";
    compiled.params.scopeSurface = rule.surface_id;
  }
  for (const name of dimensions(rule.condition)) {
    if (!Object.hasOwn(group, name)) continue;
    compiled.where += " AND toString(" + dimensionColumns[name] + ")={group_" + name + ":String}";
    compiled.params["group_" + name] = group[name];
  }
  return compiled;
}
const uuid = z.string().uuid();
const seconds = z.coerce.number().int().min(0).max(2592000);
const guardrails = z
  .array(
    z.object({
      name: z.string().trim().min(1).max(120),
      metric: z.string().refine((key) => Object.hasOwn(metrics, key)),
      pql_query: z.string().max(8192).default(""),
      direction: z.enum(["higher_is_better", "lower_is_better"]).optional(),
      max_regression_pct: z.number().finite().nonnegative(),
      for_duration_sec: seconds.default(1800),
    }),
  )
  .max(8);
const ruleSchema = z.object({
  name: z.string().trim().min(1).max(160).default("Untitled check"),
  description: z.string().max(3000).default(""),
  rule_type: z.enum([
    "threshold_ratio",
    "anomaly_burst",
    "competitor_trigger",
    "bet_outcome_guardrail",
    "ai_error_budget_burn",
  ]),
  severity: z.enum(["info", "low", "medium", "high", "critical"]).default("high"),
  surface_id: uuid.nullish(),
  linked_bet_id: uuid.nullish(),
  pql_query: z.string().max(8192),
  condition: z.record(z.unknown()),
  eval_interval_sec: seconds.min(60).default(300),
  for_duration_sec: seconds.default(900),
  keep_firing_for_sec: seconds.default(300),
  cooldown_sec: seconds.default(3600),
  evaluation_delay_sec: seconds.default(60),
  on_no_data: z.enum(["ok", "keep_last_state", "alert_degraded"]).default("keep_last_state"),
  channel_ids: z.array(uuid).max(10).default([]),
  enabled: z.boolean().default(true),
});
export type RuleRecord = z.infer<typeof ruleSchema>;
export function draft(input: unknown, ws: string) {
  const row = object(input);
  const c = object(row.condition ?? row.config);
  const record = ruleSchema.parse({
    ...row,
    condition: c,
    rule_type: row.rule_type ?? c.kind ?? "threshold_ratio",
    pql_query: row.pql_query ?? c.numerator_pql ?? c.pql_query ?? "",
  });
  const burn = record.rule_type === "ai_error_budget_burn";
  compilePql(record.pql_query, ws, undefined, burn ? "ai_eval_traces" : "product_signals");
  if (burn) {
    const settings = burnSchema.parse(c);
    if (settings.degraded_threshold > settings.critical_threshold)
      throw error(422, "Critical burn must be at least the warning level");
    record.condition = settings;
  }
  if (c.denominator_pql) compilePql(z.string().parse(c.denominator_pql), ws);
  if (record.rule_type === "threshold_ratio") {
    if (!Object.hasOwn(metrics, String(c.metric ?? "signal_count"))) throw error(422, "Unsupported metric");
    if (!Number.isFinite(Number(c.critical_threshold ?? c.threshold)))
      throw error(422, "A critical threshold is required");
  }
  const fields = dimensions(c);
  if (fields.length && record.rule_type !== "anomaly_burst" && record.rule_type !== "threshold_ratio")
    throw error(422, "This rule does not have signal dimensions");
  if (record.rule_type === "threshold_ratio" && fields.includes("friction_category"))
    throw error(422, "Friction groups require a burst rule");
  if (c.bucket_sec !== undefined) seconds.min(60).parse(c.bucket_sec);
  if (c.window_sec !== undefined) seconds.min(60).parse(c.window_sec);
  if (c.comparator !== undefined)
    z.enum([
      "gt",
      "gte",
      "lt",
      "lte",
      ">",
      ">=",
      "<",
      "<=",
      "rel_drop_gt",
      "rel_rise_gt",
      "rel_increase_gt",
      "abs_drop_gt",
      "abs_increase_gt",
    ]).parse(c.comparator);
  if (c.continuous_guardrails !== undefined) {
    if (record.rule_type !== "bet_outcome_guardrail")
      throw error(422, "Guardrails require a bet outcome rule");
    for (const guard of guardrails.parse(c.continuous_guardrails)) compilePql(guard.pql_query, ws);
  }
  if (c.baseline_pre_ship_days !== undefined) z.number().int().min(1).max(90).parse(c.baseline_pre_ship_days);
  if (c.min_cohort_users !== undefined) z.number().int().positive().parse(c.min_cohort_users);
  if (c.bet_id !== undefined && c.bet_id !== "ALL_SHIPPED") uuid.parse(c.bet_id);
  if (c.change_types !== undefined) z.array(z.string().max(64)).max(50).parse(c.change_types);
  if (c.checkpoints_days !== undefined)
    z.array(z.number().int().positive()).max(50).parse(c.checkpoints_days);
  if (c.competitor_ids !== undefined && c.competitor_ids !== "ALL")
    z.array(uuid).max(50).parse(c.competitor_ids);
  for (const k of [
    "min_samples",
    "critical_threshold",
    "degraded_threshold",
    "recovery_hysteresis",
    "min_threat_score",
    "min_distinct_accounts",
    "degraded_z_score",
    "critical_z_score",
  ])
    if (c[k] !== undefined) z.number().finite().parse(c[k]);
  return record;
}
const burnSchema = z.object({
  metric: z.enum(["pass_pow_k", "error_cost_usd"]).default("pass_pow_k"),
  k: z.number().int().min(1).max(100).default(3),
  slo_pct: z.number().min(0).lt(100).default(99),
  hourly_budget_usd: z.number().finite().positive().default(10),
  critical_threshold: z.number().finite().positive().default(14.4),
  degraded_threshold: z.number().finite().positive().default(6),
});
type Bucket = {
  dimension_key?: string[];
  group_key?: GroupKey;
  guardrail?: Guardrail;
  bucket: number;
  value: number | null;
  sample_count: number;
  accounts: number;
  checkpoint?: number;
  escalated?: boolean;
  diff_id?: string;
  bet_id?: string;
};
type ReadWorkspace = <T>(query: (db: PoolClient) => Promise<T>) => Promise<T>;
async function buckets(
  ws: string,
  rule: Rule & { surface_id?: string | null; linked_bet_id?: string | null },
  start: number,
  end: number,
  step: number,
  read: ReadWorkspace,
): Promise<Bucket[]> {
  const c = rule.condition;
  if (rule.rule_type === "ai_error_budget_burn") {
    const settings = burnSchema.parse(c);
    const { where, params } = compilePql(rule.pql_query, ws, undefined, "ai_eval_traces");
    const { passPowK } = trialSql(settings.k);
    // Represent each trial group once. Empty group IDs must never pool unrelated requests.
    const rows = await chQuery<{ bucket: number; groups: number; loss: number; cost: number }>(
      `
      SELECT bucket, countIf(n>={k:UInt32} AND task_run_group_id!='') AS groups,
        sumIf(1.-${passPowK},n>={k:UInt32} AND task_run_group_id!='') AS loss,sum(cost) AS cost
      FROM (SELECT intDiv(toUnixTimestamp(timestamp)-{origin:UInt32},3600) AS bucket,
        task_run_group_id, count(eval_passed) AS n, countIf(eval_passed=1) AS c,
        sum(toFloat64(error_cost_usd)) AS cost
        FROM ai_eval_traces FINAL WHERE ${where}
        AND timestamp>=toDateTime({origin:UInt32}) AND timestamp<toDateTime({end:UInt32})
        ${rule.surface_id ? "AND surface_id={surface:UUID}" : ""}
        GROUP BY bucket,surface_id,feature_key,eval_suite_id,prompt_version,model_id,task_run_group_id)
      GROUP BY bucket`,
      { ...params, origin: start - 18000, end, k: settings.k, surface: rule.surface_id ?? nil },
    );
    const hours = new Map(rows.map((row) => [Number(row.bucket), row]));
    const samples: Bucket[] = [];
    for (let i = 5; i < 5 + (end - start) / 3600; i++) {
      const fast = hours.get(i);
      let groups = 0,
        loss = 0,
        cost = 0;
      for (let j = i - 5; j <= i; j++) {
        const hour = hours.get(j);
        groups += Number(hour?.groups ?? 0);
        loss += Number(hour?.loss ?? 0);
        cost += Number(hour?.cost ?? 0);
      }
      const n = Number(fast?.groups ?? 0),
        budget = 1 - settings.slo_pct / 100;
      const value =
        settings.metric === "error_cost_usd"
          ? Math.min(Number(fast?.cost ?? 0), cost / 6) / settings.hourly_budget_usd
          : n > 0 && groups > 0
            ? Math.min(Number(fast!.loss) / n, loss / groups) / budget
            : null;
      samples.push({
        bucket: start + (i - 5) * 3600,
        value,
        sample_count: settings.metric === "error_cost_usd" ? Number(!!fast) : n,
        accounts: 0,
      });
    }
    return samples;
  }
  if (rule.rule_type === "competitor_trigger") {
    const ids = z
      .array(uuid)
      .max(50)
      .parse(c.competitor_ids === "ALL" ? [] : (c.competitor_ids ?? []));
    const gate = object(object(c.corroboration_gate).require_any_of);
    const escalation = object(c.critical_escalation);
    return read(
      async (db) =>
        (
          await db.query<Bucket>(
            `SELECT floor(extract(epoch FROM detected_at)/$3)*$3 AS bucket,
      max(threat_score) AS value,count(*) sample_count,max(correlated_churn_count) AS accounts,
      (array_agg(id ORDER BY threat_score DESC,detected_at DESC))[1] AS diff_id,
      bool_or(correlated_churn_count>=$11 OR correlated_arr_exposed_usd>=$12 OR event_type::text=ANY($13::text[])) escalated
      FROM competitor_diffs WHERE detected_at>=to_timestamp($1)
      AND detected_at<to_timestamp($2) AND classification='verified_icp_threat' AND NOT noise_filtered
      AND (cardinality($4::uuid[])=0 OR competitor_id=any($4))
      AND (correlated_churn_count>=$5 OR correlated_arr_exposed_usd>=$9 OR ($14 AND cardinality(linked_opportunity_ids)>0))
      AND (not $6 OR cardinality(linked_opportunity_ids)>0)
      AND ($7::uuid IS NULL OR surface_id=$7 OR $7=ANY(affected_surface_ids))
      AND (cardinality($8::text[])=0 OR event_type::text=ANY($8)) AND significance_score>=$10 GROUP BY 1`,
            [
              start,
              end,
              step,
              ids,
              Number(c.min_churn_signals ?? gate.min_customer_churn_signals ?? 3),
              c.require_active_ost === true,
              rule.surface_id,
              c.change_types ?? [],
              Number(c.min_exposed_arr_usd ?? gate.min_exposed_arr_usd ?? 25000),
              Number(c.min_diff_significance ?? 0),
              Number(escalation.min_churn_signals ?? 5),
              Number(escalation.min_exposed_arr_usd ?? 100000),
              escalation.always_critical_change_types ?? [],
              gate.linked_active_opportunity !== false,
            ],
          )
        ).rows,
    );
  }
  if (rule.rule_type === "bet_outcome_guardrail") {
    const id = rule.linked_bet_id ?? (c.bet_id === "ALL_SHIPPED" ? null : c.bet_id);
    return read(
      async (db) =>
        (
          await db.query<Bucket>(
            `SELECT floor(extract(epoch FROM (item->>'evaluated_at')::timestamptz)/$3)*$3 AS bucket,
      coalesce((result->>'progress_pct')::float,100*((result->>'actual_value')::float-basis)/nullif((result->>'target_value')::float-basis,0)) AS value,
      id AS bet_id,jsonb_build_object('bet_id',id::text,'metric',coalesce(result->>'metric_slug','target'),'surface_id',coalesce(surface_id::text,'')) AS group_key,
      coalesce((result->>'samples')::int,1) sample_count,0 accounts,(item->>'checkpoint_days')::int checkpoint FROM strategic_bets
      CROSS JOIN LATERAL jsonb_array_elements(outcome_ledger) item
      CROSS JOIN LATERAL jsonb_array_elements(coalesce(item->'results',jsonb_build_array(item))) result
      CROSS JOIN LATERAL (SELECT coalesce((result->>'baseline')::float,
        (SELECT (g->>'baseline')::float FROM jsonb_array_elements(success_criteria) g
        WHERE g->>'checkpoint_days'=item->>'checkpoint_days' AND (NOT result ? 'metric_slug' OR result->>'metric_slug'=g->>'metric_slug') LIMIT 1)) AS basis) base
      WHERE ($4::uuid IS NULL OR id=$4) AND deleted_at IS NULL AND (item->>'evaluated_at')::timestamptz>=to_timestamp($1)
      AND (item->>'evaluated_at')::timestamptz<to_timestamp($2)
      AND ($5::uuid IS NULL OR surface_id=$5)
      AND (item->>'checkpoint_days')::int=ANY($6::int[])
      AND coalesce((result->>'samples')::int,1)>=$7 ORDER BY checkpoint`,
            [
              start,
              end,
              step,
              id,
              rule.surface_id,
              c.checkpoints_days ?? [7, 30, 90],
              Number(c.min_cohort_users ?? 1),
            ],
          )
        ).rows,
    );
  }
  const metric = String(c.metric ?? "signal_count");
  if (!Object.hasOwn(metrics, metric)) throw error(422, "Unsupported metric");
  const { where, params } = compilePql(rule.pql_query, ws);
  const time = "timestamp>=toDateTime({start:UInt32}) AND timestamp<toDateTime({end:UInt32})";
  const surface = rule.surface_id ? " AND surface_id={surface:UUID}" : "";
  const bindings = { ...params, start, end, step, surface: rule.surface_id ?? nil };
  const expr = metrics[metric as keyof typeof metrics];
  const bucket =
    "intDiv(toUnixTimestamp(timestamp)-{start:UInt32},{step:UInt32}) * {step:UInt32}+{start:UInt32}";
  const groups = dimensions(c);
  function groupExpr(ai = false) {
    if (!groups.length) return "CAST([], 'Array(String)')";
    const fields = groups.map((name) => (ai && name === "model_name" ? "model_id" : dimensionColumns[name]));
    return "[" + fields.map((field) => "toString(" + field + ")").join(",") + "]";
  }
  if (metric === "affected_arr_usd")
    return chQuery(
      `SELECT bucket,dimension_key,${expr} AS value,count() AS accounts,sum(n) AS sample_count FROM
    (SELECT ${bucket} AS bucket,${groupExpr()} AS dimension_key,account_id,max(account_arr_usd) AS account_value,count() n FROM product_signals
    WHERE ${where} AND ${time} ${surface} AND account_id!='' GROUP BY bucket,dimension_key,account_id) GROUP BY bucket,dimension_key`,
      bindings,
    );
  const margin = metric === "ai_gross_margin_pct";
  const from = margin ? "ai_eval_traces" : "product_signals";
  const filters = margin
    ? "workspace_id={pws:UUID} AND trace_id IN (SELECT trace_id FROM product_signals WHERE " +
      where +
      " AND " +
      time +
      surface +
      ")"
    : where;
  const query = `SELECT ${bucket} AS bucket,${groupExpr(margin)} AS dimension_key,${expr} AS value,count() AS sample_count,uniqExactIf(account_id,account_id!='') AS accounts
     FROM ${from} WHERE ${filters} AND ${time} ${surface} GROUP BY bucket,dimension_key ORDER BY bucket`;
  const rows = await chQuery<Bucket>(query, bindings);
  if (c.denominator_pql) {
    const denom = compilePql(String(c.denominator_pql), ws);
    const counts = await chQuery<{ bucket: number; n: number; dimension_key: string[] }>(
      `SELECT ${bucket} AS bucket,${groupExpr()} AS dimension_key,count() AS n FROM product_signals WHERE ${denom.where} AND ${time} ${surface} GROUP BY bucket,dimension_key`,
      { ...bindings, ...denom.params },
    );
    const key = (r: { bucket: number; dimension_key?: string[] }) =>
      JSON.stringify([Number(r.bucket), r.dimension_key]);
    const numerators = new Map(rows.map((r) => [key(r), r]));
    return counts.map((row) => {
      const numerator = numerators.get(key(row));
      return {
        bucket: row.bucket,
        dimension_key: row.dimension_key,
        accounts: numerator?.accounts ?? 0,
        sample_count: Number(row.n),
        value: Number(row.n) ? (100 * Number(numerator?.sample_count ?? 0)) / Number(row.n) : null,
      };
    });
  }
  return rows;
}
const nil = "00000000-0000-0000-0000-000000000000";
export async function backtest(
  ws: string,
  rule: RuleRecord & { id?: string },
  days = 30,
  resolution = 3600,
  transaction?: PoolClient,
) {
  // Edits already hold the rule lock. Reuse that transaction for any reads
  // so an embedded workspace never waits for its own database connection.
  const read: ReadWorkspace = (query) => transaction ? query(transaction) : withWorkspace(ws, query);
  const started = Date.now();
  const step =
    rule.rule_type === "ai_error_budget_burn" ? 3600 : Math.max(resolution, Math.ceil((days * 86400) / 5000));
  const end = Math.ceil(Date.now() / 1000) - rule.evaluation_delay_sec;
  const length = Math.ceil((days * 86400) / step);
  const start =
    rule.rule_type === "ai_error_budget_burn" ||
    rule.rule_type === "threshold_ratio" ||
    rule.rule_type === "anomaly_burst"
      ? end - length * step
      : (Math.floor((end - 1) / step) - length + 1) * step;
  const values = await buckets(ws, rule, start, end, step, read);
  if (rule.rule_type === "bet_outcome_guardrail")
    values.push(...(await continuous(ws, rule, start, end, step, read)));
  const fields = dimensions(rule.condition);
  const groups = new Map<
    string,
    { group_key: GroupKey; byTime: Map<number, Bucket>; guardrail?: Guardrail }
  >();
  for (const item of values) {
    const key = JSON.stringify(item.group_key ?? item.dimension_key ?? []);
    if (!groups.has(key)) {
      if (groups.size >= 100) throw error(422, "Narrow the check to at most 100 groups");
      const group_key =
        item.group_key ?? Object.fromEntries(fields.map((name, i) => [name, item.dimension_key?.[i] ?? ""]));
      groups.set(key, { group_key, byTime: new Map(), guardrail: item.guardrail });
    }
    groups.get(key)!.byTime.set(Number(item.bucket), item);
  }
  if (!groups.size) groups.set("[]", { group_key: {}, byTime: new Map() });
  const evaluated = [...groups.values()].map(({ byTime, group_key, guardrail }) => {
    const samples: Sample[] = Array.from({ length }, (_, i) => {
      const t = start + i * step;
      const row = byTime.get(t);
      return {
        timestamp: new Date(t * 1000).toISOString(),
        value: row?.value == null ? null : Number(row.value),
        sample_count: Number(row?.sample_count ?? 0),
        accounts: Number(row?.accounts ?? 0),
        checkpoint: row?.checkpoint,
        escalated: row?.escalated,
        diff_id: row?.diff_id,
        bet_id: row?.bet_id ?? group_key.bet_id,
        guardrail,
      };
    });
    return { ...replay(rule, samples), group_key };
  });
  const incidents = evaluated.flatMap((group) =>
    group.incidents.map((i) => ({ ...i, group_key: group.group_key })),
  );
  const critical = incidents.filter((i) => i.severity === "critical").length;
  return {
    series: evaluated[0]!.series,
    groups: evaluated,
    incidents,
    summary: {
      would_have_fired_count: incidents.length,
      critical_incidents: critical,
      degraded_incidents: incidents.length - critical,
      noise_score: Math.min(100, incidents.length * 5),
      tuning_tips: incidents.length > 5 ? ["Raise the sample minimum or extend the hold window."] : [],
    },
    evaluated_points: length * evaluated.length,
    query_duration_ms: Date.now() - started,
  };
}

// Use the same surface, PQL and metric on both sides of the shipment.
// Live states pin the first measured pre-ship baseline across later ticks.
async function continuous(
  ws: string,
  rule: RuleRecord & { id?: string },
  start: number,
  end: number,
  step: number,
  read: ReadWorkspace,
) {
  const c = rule.condition;
  const guards = guardrails.parse(c.continuous_guardrails ?? []);
  if (!guards.length) return [];
  const days = z
    .number()
    .int()
    .min(1)
    .max(90)
    .parse(c.baseline_pre_ship_days ?? 14);
  const id = rule.linked_bet_id ?? (c.bet_id === "ALL_SHIPPED" ? null : c.bet_id);
  const { bets, pinned } = await read(async (db) => ({
    bets: (
      await db.query<{ id: string; surface_id: string; shipped_at: Date }>(
        `SELECT id,surface_id,shipped_at FROM strategic_bets WHERE deleted_at IS NULL AND shipped_at IS NOT NULL
      AND surface_id IS NOT NULL AND shipped_at<to_timestamp($2) AND shipped_at+interval '30 days'>to_timestamp($1)
      AND ($3::uuid IS NULL OR id=$3) AND ($4::uuid IS NULL OR surface_id=$4) ORDER BY shipped_at DESC LIMIT 101`,
        [start, end, id, rule.surface_id],
      )
    ).rows,
    pinned: new Map(
      (
        await db.query<{ key: string; last_baseline: number }>(
          "SELECT group_key->>'guardrail_key' AS key,last_baseline FROM check_rule_states WHERE rule_id=$1 AND group_key ? 'guardrail_key' AND last_baseline IS NOT NULL",
          [rule.id],
        )
      ).rows.map((row) => [row.key, Number(row.last_baseline)] as const),
    ),
  }));
  if (bets.length * guards.length > 100)
    throw error(422, "Narrow the guardrails to at most 100 bet and metric pairs");
  const points: Bucket[] = [];
  for (const bet of bets) {
    const ship = bet.shipped_at.getTime() / 1000;
    const preEnd = Math.floor(ship),
      postStart = Math.max(start, Math.ceil(ship)),
      postEnd = Math.min(end, Math.floor(ship + 30 * 86400));
    if (postStart >= postEnd) continue;
    for (const guard of guards) {
      const key = sha(JSON.stringify([bet.id, bet.surface_id, ship, guard, days, step]));
      const group_key = {
        guardrail_key: key,
        guardrail: guard.name,
        metric: guard.metric,
        bet_id: bet.id,
        surface_id: bet.surface_id,
      };
      const source: RuleRecord = {
        ...rule,
        rule_type: "threshold_ratio",
        surface_id: bet.surface_id,
        condition: { metric: guard.metric },
        pql_query: guard.pql_query,
      };
      let baseline: number | null = pinned.get(key) ?? null;
      if (baseline === null) {
        const span = days * 86400;
        const prior = (await buckets(ws, source, preEnd - span, preEnd, span, read))[0];
        if (prior?.value != null && Number(prior.sample_count) >= Number(c.min_cohort_users ?? 1))
          baseline =
            Number(prior.value) * (["signal_count", "ai_cost_usd"].includes(guard.metric) ? step / span : 1);
      }
      const guardrail = {
        baseline,
        direction: metricDirection(guard.metric, guard.direction),
        max_regression_pct: guard.max_regression_pct,
        for_duration_sec: guard.for_duration_sec,
      };
      const first = start + Math.ceil((postStart - start) / step) * step;
      const rows = first < postEnd ? await buckets(ws, source, first, postEnd, step, read) : [];
      if (!rows.length)
        points.push({
          bucket: first,
          accounts: 0,
          value: null,
          sample_count: 0,
          bet_id: bet.id,
          group_key,
          guardrail,
        });
      for (const row of rows)
        points.push({
          ...row,
          group_key,
          guardrail,
          bet_id: bet.id,
          value: Number(row.sample_count) >= Number(c.min_cohort_users ?? 1) ? row.value : null,
        });
    }
  }
  return points;
}
