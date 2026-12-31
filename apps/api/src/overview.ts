import type { FastifyInstance } from "fastify";
import { chQuery, withWorkspace } from "@prodspan/db";
import { surfaceHealth, type Principal } from "@prodspan/domain";
import { trialSql } from "@prodspan/query-lang";
import { scopedPql } from "./signals";
import { auth } from "./auth";
import { windowOf, query, idOf, found, limit, type Row } from "./http";
import { z } from "zod";

const day = 86400000;
const round = (n: number) => Math.round(n * 100) / 100;
const percent = (n: number, d: number) => (d > 0 ? round((n / d) * 100) : null);
const cache = new Map<string, { expire: number; value: Promise<unknown> }>();
function cached<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const entry = cache.get(key);
  if (entry && entry.expire > Date.now()) return entry.value as Promise<T>;
  if (cache.size >= 256) cache.delete(cache.keys().next().value!);
  const value = fetcher().catch((err) => {
    cache.delete(key);
    throw err;
  });
  cache.set(key, { value, expire: Date.now() + 10000 });
  return value;
}
export function invalidateOverview(ws: string) {
  for (const key of cache.keys()) if (key.startsWith(ws + ":")) cache.delete(key);
}
function interval(input: Row) {
  const { from, to } = windowOf(input);
  const period = to - from;
  const grain = period <= day ? "1m" : "1h";
  const step = grain === "1m" ? 60000 : 3600000;
  return {
    from,
    to,
    period,
    grain,
    step,
    lo: Math.floor(from / step) * step,
    hi: Math.ceil(to / step) * step,
  };
}
const aggregates = `
  sum(signal_count) AS signals,
  sum(friction_count) AS friction,
  sum(funnel_starts) AS starts,
  sum(funnel_completions) AS completed,
  sum(eval_total) AS evals,
  sum(eval_passed_count) AS passed,
  uniqHLL12IfMerge(unique_users_state) AS users,
  uniqHLL12IfMerge(unique_accounts_state) AS accounts,
  toFloat64(sumMerge(cost_usd_state)) AS cost,
  quantilesTDigestIfMerge(0.50,0.95,0.99)(latency_quantiles_state)[2] AS p95,
  quantileTDigestIfMerge(0.75)(cls_p75_state) AS cls`;
const economics = `toFloat64(sumMerge(cost_usd_state)) AS cost,toFloat64(sumMerge(attributed_rev_state)) AS revenue`;

// The rollups intentionally discard most dimensions. Once a PQL filter is
// present, re-aggregate the matching events and restrict revenue to linked traces.
const rawMetrics = `count() AS signals, countIf(is_friction) AS friction,
  countIf(funnel_name!='') AS starts, countIf(funnel_completed) AS completed,
  countIf(eval_passed IS NOT NULL) AS evals, countIf(eval_passed=1) AS passed,
  uniqHLL12If(user_id,user_id!='') AS users, uniqHLL12If(account_id,account_id!='') AS accounts,
  toFloat64(sum(cost_usd)) AS cost,quantileTDigestIf(0.95)(latency_ms,latency_ms>0) AS p95,
  quantileTDigestIf(0.75)(cls_score,cls_score>0) AS cls`;
const rawEconomics = "toFloat64(sum(cost_usd)) AS cost,toFloat64(sum(attributed_revenue_usd)) AS revenue";
function scope(p: Principal, input: Row, lo: number, hi: number) {
  const q = z.string().max(4096).default("").parse(input.q).trim();
  const { where, params } = scopedPql(p.workspace_id, q, p.surface_allowlist);
  const traces =
    "trace_id!='' AND trace_id IN (SELECT trace_id FROM product_signals WHERE " +
    where +
    " AND timestamp>=fromUnixTimestamp64Milli({prev:Int64}) AND timestamp<fromUnixTimestamp64Milli({hi:Int64}))";
  const key = JSON.stringify([q, p.surface_allowlist]);
  const matched = () =>
    cached(p.workspace_id + ":matches:" + lo + ":" + hi + ":" + key, async () => {
      const [r] = await chQuery<{ issues: string[]; surfaces: string[] }>(
        "SELECT groupUniqArray(issue_id) AS issues,groupUniqArray(surface_id) AS surfaces FROM product_signals WHERE " +
          where +
          " AND timestamp>=fromUnixTimestamp64Milli({lo:Int64}) AND timestamp<fromUnixTimestamp64Milli({hi:Int64})",
        { ...params, lo, hi },
      );
      return { issues: r?.issues ?? [], surfaces: r?.surfaces ?? [] };
    });
  return { q, where, params, traces, key, matched };
}

function values(row: Row = {}, ai: Row = {}) {
  return {
    signal_count: Number(row.signals ?? 0),
    friction_count: Number(row.friction ?? 0),
    active_users: Number(row.users ?? 0),
    active_accounts: Number(row.accounts ?? 0),
    conversion_rate: percent(Number(row.completed), Number(row.starts)),
    eval_pass_rate: percent(Number(row.passed), Number(row.evals)),
    ai_margin_pct: percent(Number(ai.revenue) - Number(ai.cost), Number(ai.revenue)),
    ai_cost_usd: round(Number(ai.cost ?? row.cost ?? 0)),
    p95_latency_ms: round(Number(row.p95 ?? 0)),
    cls_p75: Number(Number(row.cls ?? 0).toFixed(4)),
  };
}

export async function surfaces(p: Principal, input: Row = {}) {
  const { grain, lo, hi } = interval(input);
  const f = scope(p, input, lo, hi);
  const params = { ...f.params, ws: p.workspace_id, lo, hi, prev: lo, width: Math.ceil((hi - lo) / 30) };
  const base = f.q
    ? `FROM product_signals WHERE ${f.where} AND timestamp>=fromUnixTimestamp64Milli({lo:Int64}) AND timestamp<fromUnixTimestamp64Milli({hi:Int64})`
    : `FROM surface_metrics_${grain} WHERE workspace_id={ws:UUID}
    AND bucket_${grain} >= fromUnixTimestamp64Milli({lo:Int64}) AND bucket_${grain} < fromUnixTimestamp64Milli({hi:Int64})`;
  const records = await cached(`${p.workspace_id}:surfaces:${lo}:${hi}:${f.key}`, async () => {
    const trial = trialSql(3);
    const [surfs, metrics, line, ai, reliability] = await Promise.all([
      withWorkspace(
        p.workspace_id,
        async (db) =>
          (
            await db.query(`
        SELECT s.*,s.id AS surface_id,u.full_name AS owner_name,
          coalesce((SELECT version_tag FROM releases r WHERE r.surface_id=s.id ORDER BY deployed_at DESC LIMIT 1),'') AS latest_release,
          (SELECT count(*)::int FROM check_rules r WHERE r.surface_id=s.id AND current_state='firing' AND enabled AND deleted_at IS NULL) AS firing_rules_count,
          i.*,b.*,c.*
        FROM product_surfaces s LEFT JOIN users u ON s.owner_user_id=u.id
        CROSS JOIN LATERAL (
          SELECT count(*)::int AS active_issues_count,count(*) FILTER(WHERE severity='critical')::int AS critical,
            count(*) FILTER(WHERE severity='high')::int AS high,coalesce(sum(arr_at_risk_usd),0)::float8 AS arr_at_risk_usd
          FROM clustered_issues WHERE surface_id=s.id AND status NOT IN ('resolved','wont_fix') AND deleted_at IS NULL
        ) i
        CROSS JOIN LATERAL (
          SELECT count(*)::int AS linked_bets_count,
            max(duration_p50_days)::float8 AS p50_days,max(duration_p90_days)::float8 AS p90_days
          FROM strategic_bets WHERE surface_id=s.id AND deleted_at IS NULL AND status NOT IN ('killed','regressed_rolled_back')
        ) b
        CROSS JOIN LATERAL (
          SELECT CASE WHEN bool_or(parity_status='behind') THEN 'behind' WHEN bool_or(parity_status='ahead') THEN 'ahead'
            WHEN bool_or(parity_status='parity') THEN 'parity' ELSE 'unknown' END AS parity,
            coalesce(sum(arr_at_risk_usd) FILTER(WHERE parity_status='behind'),0)::float8 AS gap_arr
          FROM capability_matrix_cells WHERE surface_id=s.id AND deleted_at IS NULL
        ) c WHERE s.deleted_at IS NULL ORDER BY s.created_at,s.id`)
          ).rows,
      ),
      chQuery(`SELECT surface_id, ${f.q ? rawMetrics : aggregates} ${base} GROUP BY surface_id`, params),
      chQuery(
        `SELECT surface_id, intDiv(toInt64(toUnixTimestamp(${f.q ? "timestamp" : "bucket_" + grain}))*1000-{lo:Int64},{width:Int64}) AS idx,
        ${f.q ? "count()" : "sum(signal_count)"} AS events ${base} GROUP BY surface_id,idx`,
        params,
      ),
      chQuery(
        f.q
          ? `SELECT surface_id,${rawEconomics} FROM ai_eval_traces WHERE workspace_id={ws:UUID}
        AND timestamp>=fromUnixTimestamp64Milli({lo:Int64}) AND timestamp<fromUnixTimestamp64Milli({hi:Int64}) AND ${f.traces} GROUP BY surface_id`
          : `SELECT surface_id, ${economics} FROM ai_eval_rollups_1h WHERE workspace_id={ws:UUID}
        AND bucket_1h>=toStartOfHour(fromUnixTimestamp64Milli({lo:Int64})) AND bucket_1h<fromUnixTimestamp64Milli({hi:Int64}) GROUP BY surface_id`,
        params,
      ),
      chQuery(
        `SELECT surface_id,count() AS trial_groups,avg(${trial.passAtK}) AS pass_at_3,avg(${trial.passPowK}) AS pass_pow_3
        FROM (SELECT surface_id,feature_key,eval_suite_id,model_id,prompt_version,task_run_group_id,count(eval_passed) AS n,countIf(eval_passed=1) AS c
          FROM ai_eval_traces FINAL WHERE workspace_id={ws:UUID} AND task_run_group_id!=''
          AND timestamp>=fromUnixTimestamp64Milli({lo:Int64}) AND timestamp<fromUnixTimestamp64Milli({hi:Int64})
          ${f.q ? "AND " + f.traces : ""} GROUP BY surface_id,feature_key,eval_suite_id,model_id,prompt_version,task_run_group_id HAVING n>=3)
        GROUP BY surface_id`,
        params,
      ),
    ]);
    return surfs
      .filter((s) => !f.q || metrics.some((m) => m.surface_id === s.id))
      .map((s) => {
        const metricsFor = values(
          metrics.find((r) => r.surface_id === s.id),
          ai.find((r) => r.surface_id === s.id),
        );
        const sparkline = Array<number>(30).fill(0);
        for (const row of line) if (row.surface_id === s.id) sparkline[Number(row.idx)] = Number(row.events);
        const health_score = metricsFor.signal_count ? surfaceHealth({ ...s, ...metricsFor }) : null;
        const health_status =
          health_score === null
            ? "unknown"
            : health_score < 70
              ? "critical"
              : health_score < 85
                ? "degraded"
                : "healthy";
        return {
          ...s,
          ...metricsFor,
          ...reliability.find((r) => r.surface_id === s.id),
          health_score,
          health_status,
          competitor_parity: s.parity,
          owner_id: s.owner_user_id,
          attributed_mrr_usd: Number(s.attributed_mrr_usd),
          target_gross_margin_pct: Number(s.target_gross_margin_pct),
          sparkline,
          sparkline_from: lo,
          sparkline_to: hi,
        };
      });
  });
  const [field = "health_score", order = "asc"] = String(input.sort ?? "health_score:asc").split(":");
  return records
    .filter(
      (s) =>
        (!p.surface_allowlist || p.surface_allowlist.includes(s.id)) &&
        (!input.lifecycle || s.lifecycle === input.lifecycle),
    )
    .sort((a, b) => {
      const direction = order === "asc" ? 1 : -1;
      if (field === "name") return direction * String(a.name).localeCompare(b.name);
      const metric = ["health_score", "signal_count", "arr_at_risk_usd", "active_issues_count"].includes(
        field,
      )
        ? field
        : "health_score";
      return direction * (Number(a[metric] ?? 101) - Number(b[metric] ?? 101));
    });
}

export async function summary(p: Principal, input: Row = {}) {
  const { lo, hi, grain } = interval(input);
  const width = Math.ceil((hi - lo) / 30);
  const f = scope(p, input, lo, hi);
  const params = { ...f.params, ws: p.workspace_id, lo, hi, prev: lo - (hi - lo), width };
  return cached(`${p.workspace_id}:summary:${lo}:${hi}:${f.key}`, async () => {
    const scoped = f.q || p.surface_allowlist;
    const matches = scoped ? await f.matched() : null;
    const pg = withWorkspace(
      p.workspace_id,
      async (db) =>
        (
          await db.query(
            `
      SELECT (SELECT count(*)::int FROM clustered_issues WHERE deleted_at IS NULL AND ($1::uuid[] IS NULL OR id=ANY($1)) AND status NOT IN ('resolved','wont_fix') AND severity='critical') AS open_critical_issues,
        (SELECT current_value::float8 FROM north_star_metrics WHERE slug='m3-retention' AND deleted_at IS NULL LIMIT 1) AS m3_retention_pct,
        (SELECT baseline_value::float8 FROM north_star_metrics WHERE slug='m3-retention' AND deleted_at IS NULL LIMIT 1) AS prev_m3,
        (SELECT baseline_value::float8 FROM north_star_metrics WHERE slug='exposed-arr' AND deleted_at IS NULL LIMIT 1) AS prev_arr,
        (SELECT coalesce(sum(arr_at_risk_usd),0)::float8 FROM clustered_issues WHERE deleted_at IS NULL AND ($1::uuid[] IS NULL OR id=ANY($1)) AND status NOT IN ('resolved','wont_fix') AND severity IN ('critical','high')) AS arr_at_risk_usd`,
            [matches?.issues ?? null],
          )
        ).rows[0],
    );
    const metadata = pg.then(({ prev_m3, prev_arr, ...base }) => ({
      base: matches ? { ...base, m3_retention_pct: null } : base,
      previousBase: {
        arr_at_risk_usd: matches ? null : prev_arr,
        m3_retention_pct: matches ? null : prev_m3,
      },
    }));
    try {
      const bucket = `bucket_${grain}`;
      // The two totals and both sets of observations come from the same scan.
      // Use distinct ids so the prior period starts at its own left boundary.
      const grouped = (table: string, col: string, columns: string, predicate = "workspace_id={ws:UUID}") =>
        chQuery(
          `
        SELECT if(grouping(bin)=1,if(current_window,31,30),if(current_window,bin,32+bin)) AS idx, ${columns}
        FROM (SELECT *, ${col}>=fromUnixTimestamp64Milli({lo:Int64}) AS current_window,
          intDiv(${col === "timestamp" ? "toUnixTimestamp64Milli(timestamp)" : "toInt64(toUnixTimestamp(" + col + "))*1000"}
            -if(current_window,{lo:Int64},{prev:Int64}),{width:Int64}) AS bin
          FROM ${table} WHERE ${predicate}
          AND ${col}>=fromUnixTimestamp64Milli({prev:Int64}) AND ${col}<fromUnixTimestamp64Milli({hi:Int64}))
        GROUP BY GROUPING SETS ((current_window),(current_window,bin))`,
          params,
        );
      const [totals, costs, risks, cohorts, { base, previousBase }] = await Promise.all([
        scoped || width < (grain === "1m" ? 60000 : 3600000)
          ? grouped("product_signals", "timestamp", rawMetrics, f.where)
          : grouped("surface_metrics_" + grain, bucket, aggregates),
        scoped
          ? grouped("ai_eval_traces", "timestamp", rawEconomics, "workspace_id={ws:UUID} AND " + f.traces)
          : width < 3600000
            ? grouped("ai_eval_traces", "timestamp", rawEconomics)
            : grouped("ai_eval_rollups_1h", "bucket_1h", economics),
        chQuery(
          `SELECT bin,sum(arr) AS total FROM (
          SELECT intDiv(toUnixTimestamp64Milli(timestamp)-{lo:Int64},{width:Int64}) AS bin,
            account_id,max(account_arr_usd) AS arr FROM product_signals
          WHERE ${f.where} AND issue_id IS NOT NULL AND account_id!=''
          AND timestamp>=fromUnixTimestamp64Milli({lo:Int64}) AND timestamp<fromUnixTimestamp64Milli({hi:Int64}) GROUP BY bin,account_id
        ) GROUP BY bin`,
          params,
        ),
        chQuery(
          `SELECT cohort,round(100*countIf(has(days,cohort-60))/count(),2) AS retained_pct
          FROM (SELECT days,arrayJoin(arrayFilter(d -> d BETWEEN 60 AND 89,days)) AS cohort FROM (
            SELECT account_id,groupUniqArray(intDiv({hi:Int64}-1-toUnixTimestamp64Milli(timestamp),86400000)) AS days
            FROM product_signals WHERE ${f.where} AND account_id!=''
            AND timestamp >= fromUnixTimestamp64Milli({hi:Int64}) - INTERVAL 90 DAY
            AND timestamp < fromUnixTimestamp64Milli({hi:Int64}) GROUP BY account_id))
          GROUP BY cohort ORDER BY cohort DESC`,
          params,
        ),
        metadata,
      ]);
      const signalsByIndex = new Map(totals.map((r) => [Number(r.idx), r]));
      const costsByIndex = new Map(costs.map((r) => [Number(r.idx), r]));
      const point = (idx: number) => values(signalsByIndex.get(idx), costsByIndex.get(idx));
      const series = Array.from({ length: 30 }, (_, i) => ({
        ...point(i),
        arr_at_risk_usd: Number(risks.find((r) => Number(r.bin) === i)?.total ?? 0),
      }));
      const prior = Array.from({ length: 30 }, (_, i) => point(32 + i));
      const trends = (rows: ReturnType<typeof values>[]) => ({
        active_users: rows.map((v) => v.active_users),
        ai_margin_pct: rows.map((v) => v.ai_margin_pct),
        eval_pass_rate: rows.map((v) => v.eval_pass_rate),
      });
      // Keep the original numeric sparklines for clients that consume them.
      // The chart needs actual gaps (no denominator), including missing cohorts.
      const returns = Array<number | null>(30).fill(null);
      for (const row of cohorts) returns[89 - Number(row.cohort)] = Number(row.retained_pct);
      const sparklines: Record<string, number[]> = Object.fromEntries(
        Object.keys(series[0]!).map((k) => [k, series.map((v) => Number(v[k as keyof typeof v] ?? 0))]),
      );
      // Cohort sparkline measures exact day-60 returns. The KPI uses the workspace's M3 definition.
      sparklines.m3_retention_pct = cohorts.map((c) => Number(c.retained_pct));
      return {
        ...point(31),
        ...base,
        previous: { ...point(30), ...previousBase },
        trend: {
          from: lo,
          to: hi,
          step: width,
          current: { ...trends(series), arr_at_risk_usd: series.map((v) => v.arr_at_risk_usd) },
          previous: trends(prior),
          cohorts: { from: hi - 90 * day, step: day, values: returns },
        },
        sparklines,
        degraded: false,
      };
    } catch (error) {
      if (process.env.PRODSPAN_DB_DEBUG === "true") console.error(error);
      const { base, previousBase } = await metadata;
      return {
        ...values(),
        ...base,
        previous: { ...values(), ...previousBase },
        sparklines: {},
        degraded: true,
      };
    }
  });
}

export function overviewRoutes(app: FastifyInstance) {
  app.get("/v1/overview/summary", (r) => summary(auth(r, "query:read"), query(r)));
  app.get("/v1/overview/attention-feed", async (r) => {
    const actor = auth(r, "query:read"),
      input = query(r);
    const { from, to } = windowOf(input);
    const f = scope(actor, input, from, to);
    const end = input.to == null || input.to === "now" ? Math.floor(to / 5000) : to;
    const count = limit(input.limit, 15);
    const result = await cached(
      actor.workspace_id + ":feed:" + JSON.stringify([input.from, end, count, f.key]),
      async () => {
        const ids = f.q ? await f.matched() : null;
        return withWorkspace(
          actor.workspace_id,
          async (db) =>
            (
              await db.query(
                `
      WITH gate AS (SELECT coalesce(CASE WHEN (settings->>'attention_arr_threshold_cents') ~ '^[0-9]{1,16}$'
        THEN (settings->>'attention_arr_threshold_cents')::numeric/100 END, 10000) AS minimum FROM workspaces WHERE id=$6),
      candidates AS (SELECT f.*,s.name AS surface_name,s.slug AS surface_slug,
        coalesce(r.version_tag, nullif(f.culprit_release_sha,'')) AS release FROM (
        SELECT id,'issue' AS kind,title,summary,severity,surface_id,arr_at_risk_usd::float8,last_seen_at AS created_at,
          '/issues/'||id AS href,signal_count,culprit_release_id,culprit_release_sha,
          (arr_at_risk_usd>=(SELECT minimum FROM gate) OR
            CASE WHEN top_attributes->>'regression_z' ~ '^-?[0-9]{1,8}([.][0-9]{1,8})?$' THEN (top_attributes->>'regression_z')::float8>=2.5 ELSE false END) AS actionable
          FROM clustered_issues WHERE status NOT IN ('resolved','wont_fix') AND deleted_at IS NULL
          AND ($4::uuid[] IS NULL OR id=ANY($4))
        UNION ALL
        SELECT id,'alert', title,coalesce(enrichment->>'summary',''),severity,surface_id,coalesce(nullif(enrichment->>'affected_arr_usd','')::float8,0), fired_at,
          '/rules?drawer=alert:'||id,0,NULL,coalesce(culprit_release_sha,enrichment#>>'{culprit_release,commit_sha}'),true
          FROM alert_events WHERE status='firing'
        UNION ALL
        SELECT id,'competitor',title,summary,'high'::severity_level,surface_id,correlated_arr_exposed_usd::float8,detected_at,
          '/competitors?drawer=diff:'||id,correlated_signal_count,NULL,NULL,
          (correlated_churn_count>=2 OR correlated_arr_exposed_usd>=(SELECT minimum FROM gate))
          FROM competitor_diffs WHERE NOT noise_filtered AND classification='verified_icp_threat'
      ) f LEFT JOIN product_surfaces s ON s.id=f.surface_id
      LEFT JOIN LATERAL (SELECT version_tag FROM releases WHERE id=f.culprit_release_id
        OR (f.culprit_release_id IS NULL AND commit_sha=f.culprit_release_sha AND surface_id=f.surface_id)
        ORDER BY deployed_at DESC LIMIT 1) r ON true
      WHERE f.created_at >= $1 AND f.created_at < $2 AND ($5::uuid[] IS NULL OR f.surface_id=ANY($5))),
      page AS (SELECT * FROM candidates WHERE actionable ORDER BY arr_at_risk_usd DESC,severity DESC,created_at DESC,id LIMIT $3)
      SELECT count(*) FILTER(WHERE actionable)::int AS total, count(*) FILTER(WHERE NOT actionable)::int AS suppressed,
      (SELECT coalesce(jsonb_agg(to_jsonb(page)-'actionable' ORDER BY arr_at_risk_usd DESC,severity DESC,created_at DESC,id),'[]'::jsonb) FROM page) AS items
      FROM candidates`,
                [
                  new Date(from),
                  new Date(to),
                  count,
                  ids?.issues ?? null,
                  ids?.surfaces ?? null,
                  actor.workspace_id,
                ],
              )
            ).rows[0],
        );
      },
    );
    return input.include_counts === "1" ? result : result.items;
  });
  app.get("/v1/surfaces", (r) => surfaces(auth(r, "query:read"), query(r)));
  app.get("/v1/surfaces/:id", async (r) => {
    const p = auth(r, "query:read"),
      id = idOf(r);
    const item = found((await surfaces(p, query(r))).find((s) => s.id === id));
    return withWorkspace(p.workspace_id, async (db) => ({
      ...item,
      issues: (
        await db.query(
          "SELECT * FROM clustered_issues WHERE surface_id=$1 AND deleted_at IS NULL AND status NOT IN ('resolved','wont_fix')",
          [id],
        )
      ).rows,
      bets: (await db.query("SELECT * FROM strategic_bets WHERE surface_id=$1 AND deleted_at IS NULL", [id]))
        .rows,
      opportunities: (
        await db.query(
          "SELECT * FROM opportunity_nodes WHERE (surface_id=$1 OR $1=ANY(surface_ids)) AND deleted_at IS NULL",
          [id],
        )
      ).rows,
    }));
  });
  app.get("/v1/surfaces/:id/metrics", async (r) => {
    const p = auth(r, "query:read"),
      input = query(r),
      { lo, hi } = interval(input);
    if (p.surface_allowlist && !p.surface_allowlist.includes(idOf(r))) return found(undefined);
    const bucket = z.enum(["1m", "5m", "1h", "1d"]).default("1h").parse(input.interval);
    const grain = ["1m", "5m"].includes(bucket) ? "1m" : "1h";
    const seconds = { "1m": 60, "5m": 300, "1h": 3600, "1d": 86400 }[bucket];
    const rows = await chQuery(
      `SELECT toStartOfInterval(bucket_${grain},INTERVAL ${seconds} SECOND) AS ts, ${aggregates}
      FROM surface_metrics_${grain} WHERE workspace_id={ws:UUID} AND surface_id={surface:UUID}
      AND bucket_${grain}>=fromUnixTimestamp64Milli({lo:Int64}) AND bucket_${grain}<fromUnixTimestamp64Milli({hi:Int64})
      GROUP BY ts ORDER BY ts LIMIT 10080`,
      { ws: p.workspace_id, surface: idOf(r), lo, hi },
    );
    return rows.map((row) => ({ timestamp: row.ts, ...values(row) }));
  });
}
