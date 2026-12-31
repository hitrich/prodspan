import { chQuery, type PoolClient } from "@prodspan/db";
import { embedding } from "@prodspan/connectors";
import type { PivotEvidence, PivotCohort, Telemetry } from "@prodspan/idea-gtm/pivot";

const scope =
  "workspace_id={workspace:UUID} AND surface_id={surface:UUID} AND timestamp >= now() - INTERVAL 90 DAY AND timestamp < now()";
const live = scope + " AND is_deleted=0";
const ratio = (n: number, d: number) => (d ? (100 * n) / d : null);
const number = (n: unknown) => (n == null || !Number.isFinite(Number(n)) ? null : Number(n));

// Match the existing M3 day-60 return convention. Every account has exactly one
// segment, taken on entry, and an observation window long enough for a return.
export async function readTraction(workspace: string, surface: string, allowed?: readonly string[] | null) {
  const params = { workspace, surface };
  const [traffic, segments, costs, benchmark, latency] = await Promise.all([
    chQuery<Record<string, number>>(
      `SELECT
      countIf(has_visit) AS visitors,countIf(has_signup) AS signups,countIf(has_signup AND has_visit) AS converted,
      countIf(has_signup AND has_activation) AS activated,
      countIf(has_signup AND saw_drop) AS dropped,countIf(ever_activated) AS activated_total,
      countIf(mature) AS eligible,countIf(mature AND returned) AS retained,
      countIf(had_rage) AS frustrated,countIf(product_user) AS users,
      countIf(churned) AS churns,countIf(churned AND named_competitor) AS losses,
      countIf(paying) AS payers,sum(annual_revenue) AS arr,sum(investment) AS spend,
      countIf(has_attribution) AS tracked
      FROM (WITH signal_type='acquisition_funnel_drop' AND numeric_attributes['dropoff_flag']=0 AS reached
      SELECT user_id,
        max(reached AND funnel_step='landing_visit' AND timestamp>=now()-INTERVAL 7 DAY) AS has_visit,
        max(reached AND funnel_step='signup_completed' AND timestamp>=now()-INTERVAL 7 DAY) AS has_signup,
        max(reached AND funnel_step='aha_activated' AND timestamp>=now()-INTERVAL 7 DAY) AS has_activation,
        max(reached AND funnel_step='aha_activated') AS ever_activated,
        max(reached AND funnel_step='paid_converted') AS paying,
        maxIf(toFloat64(account_arr_usd),reached AND funnel_step='paid_converted') AS annual_revenue,
        sumIf(numeric_attributes['spend_usd']+numeric_attributes['bounty_payout_usd'],signal_type='gtm_campaign_metric') AS investment,
        max(signal_type='acquisition_funnel_drop' AND timestamp>=now()-INTERVAL 7 DAY) AS has_attribution,
        max(numeric_attributes['dropoff_flag']=1 AND timestamp>=now()-INTERVAL 7 DAY AND funnel_step IN ('signup_completed','aha_activated')) AS saw_drop,
        max(signal_type='rage_click') AS had_rage,
        max(facet_type!='distribution') AS product_user,
        max(is_churn_signal=1) AS churned,
        max(is_churn_signal=1 AND notEmpty(competitor_mentions)) AS named_competitor,
        minIf(toDate(timestamp),reached AND funnel_step='aha_activated') AS first_activation,
        (ever_activated=1 AND first_activation<today()-30) AS mature,
        has(groupUniqArrayIf(toDate(timestamp),facet_type!='distribution'),first_activation+30) AS returned
      FROM product_signals FINAL WHERE ${live} AND (user_id!='' OR signal_type='gtm_campaign_metric')
      GROUP BY user_id)`,
      params,
    ),
    chQuery<{ segment: string; accounts: number; retained: number }>(
      `SELECT segment,count() AS accounts,
      countIf(has(days,anchor+60)) AS retained
      FROM (SELECT account_id,argMin(user_segment,timestamp) AS segment,
        min(toDate(timestamp)) AS anchor, groupUniqArray(toDate(timestamp)) AS days
        FROM product_signals FINAL WHERE ${live} AND account_id!='' AND facet_type!='distribution'
        GROUP BY account_id HAVING anchor<today()-60)
      GROUP BY segment ORDER BY accounts DESC,segment`,
      params,
    ),
    chQuery<Record<string, number>>(
      `SELECT 100*(1-sum(cogs)/nullIf(sum(revenue),0)) AS margin,
      100*(1-sumIf(cogs,high_usage)/nullIf(sumIf(revenue,high_usage),0)) AS whale
      FROM (SELECT *, account_id!='' AND invocations>=quantileExact(0.9)(invocations) OVER () AS high_usage
        FROM (SELECT account_id,toFloat64(sum(attributed_revenue_usd)) AS revenue,
          toFloat64(sum(cost_usd)) AS cogs,count() AS invocations
          FROM ai_eval_traces WHERE ${scope} GROUP BY account_id))`,
      params,
    ),
    // A workspace reference distribution independent of the chosen surface.
    // Scoped keys cannot infer retention on surfaces outside their allowlist.
    chQuery<{ m3: number }>(
      `SELECT countIf(has(days,anchor+60))*100/count() AS m3
        FROM (SELECT account_id,argMin(user_segment,timestamp) AS segment,
          min(toDate(timestamp)) AS anchor,groupUniqArray(toDate(timestamp)) AS days
          FROM product_signals FINAL
          WHERE workspace_id={workspace:UUID} AND timestamp>=now()-INTERVAL 90 DAY AND timestamp<now()
          AND is_deleted=0 AND account_id!='' AND facet_type!='distribution'
          ${allowed ? "AND surface_id IN {allowed:Array(UUID)}" : ""}
          GROUP BY account_id HAVING anchor<today()-60)
        GROUP BY segment ORDER BY m3`,
      allowed ? { workspace, allowed } : { workspace },
    ),
    chQuery<{ p95: number | null }>(
      `SELECT quantileExactOrNull(0.95)(latency_ms) AS p95 FROM product_signals FINAL
       WHERE ${live} AND latency_ms>0 AND facet_type!='distribution'`,
      params,
    ),
  ]);
  const stats = traffic[0]!;
  const cohorts: PivotCohort[] = segments
    .map((row) => ({
      segment: row.segment || "Unclassified",
      accounts: Number(row.accounts),
      retained: Number(row.retained),
      m3: (100 * Number(row.retained)) / Number(row.accounts),
    }))
    .sort((a, b) => b.m3 - a.m3);
  const total = cohorts.reduce((n, c) => n + c.accounts, 0);
  const mid = Math.floor(benchmark.length / 2);
  const medianM3 = benchmark.length
    ? (benchmark[mid]!.m3 + benchmark[Math.floor((benchmark.length - 1) / 2)]!.m3) / 2
    : null;
  const best = cohorts.find((c) => c.accounts >= 10);
  const margin = number(costs[0]?.margin);
  const payback =
    Number(stats.payers) && Number(stats.spend) > 0 && Number(stats.arr) > 0 && margin != null && margin > 0
      ? Number(stats.spend) / (((Number(stats.arr) / 12) * margin) / 100)
      : null;
  const tracked = Number(stats.tracked) > 0;
  const snapshot: Telemetry = {
    weeklyUniqueVisitors: tracked ? Number(stats.visitors) : null,
    weeklySignups: tracked ? Number(stats.signups) : null,
    activatedUsers90d: tracked || Number(stats.activated_total) > 0 ? Number(stats.activated_total) : null,
    activeCohortN: total || null,
    m3CohortSize: total || null,
    landingToSignupPct: ratio(Number(stats.converted), Number(stats.visitors)),
    signupToAhaPct: ratio(Number(stats.activated), Number(stats.signups)),
    rageClickRatePct: ratio(Number(stats.frustrated), Number(stats.users)),
    p95LatencyMs: number(latency[0]?.p95),
    onboardingDropoffPct: ratio(Number(stats.dropped), Number(stats.signups)),
    d30RetentionPct: ratio(Number(stats.retained), Number(stats.eligible)),
    m3CohortRetentionPct: ratio(
      cohorts.reduce((n, c) => n + c.retained, 0),
      total,
    ),
    powerSubcohortSize: best?.accounts ?? null,
    powerSubcohortM3RetentionPct: best?.m3 ?? null,
    aiGrossMarginPct: margin,
    p90WhaleGrossMarginPct: number(costs[0]?.whale),
    cacPaybackMonths: payback,
    competitorChurnSharePct: ratio(Number(stats.losses), Number(stats.churns)),
  };
  return { snapshot, cohorts, medianM3 };
}

export async function readPull(
  db: Pick<PoolClient, "query">,
  workspace: string,
  surface: string,
  allowed?: readonly string[] | null,
) {
  const { snapshot, cohorts, medianM3 } = await readTraction(workspace, surface, allowed);
  const threats = await db.query(
    `SELECT count(*)::int AS n FROM competitor_diffs
    WHERE (surface_id=$1 OR $1=ANY(affected_surface_ids)) AND classification='verified_icp_threat'
    AND verification_status!='abstained_unverified' AND NOT noise_filtered AND detected_at>=now()-interval '90 days'
    AND event_type IN ('PRICING_CHANGE','PACKAGING_SHIFT')`,
    [surface],
  );
  snapshot.verifiedIcpThreatDiffCount = threats.rows[0].n;
  const quotes = await db.query<PivotEvidence["workarounds"][number]>(
    `SELECT source_id AS "sourceId",source_kind AS kind,
    left(content_redacted,280) AS text FROM feedback_embeddings
    WHERE surface_id=$1 AND signal_timestamp>=now()-interval '90 days'
    AND content_redacted ~* '(export.{0,28}csv|use (this|it) (just|only) for|only (really )?use|our hack is|workaround|copy.{0,25}spreadsheet)'
    ORDER BY signal_timestamp DESC LIMIT 12`,
    [surface],
  );
  // Use the same local embedding space as feedback search. Only product specs
  // and explicit surface descriptors can anchor a capability match.
  const capabilities = await db.query<{ text: string }>(
    `SELECT concat_ws(' ',name,description,array_to_string(tags,' ')) AS text
    FROM product_surfaces WHERE id=$1 AND deleted_at IS NULL UNION ALL
    SELECT left(concat_ws(' ',title,content_markdown),1800) AS text FROM spec_documents
    WHERE surface_id=$1 AND deleted_at IS NULL LIMIT 12`,
    [surface],
  );
  const candidates = await db.query<{
    id: string;
    title: string;
    asymmetric_wedge: string;
    citations: number;
  }>(`SELECT id,title,left(asymmetric_wedge,900) AS asymmetric_wedge,pain_evidence_count AS citations
    FROM market_opportunities WHERE deleted_at IS NULL AND status='shortlisted' AND pain_evidence_count>=5
    ORDER BY unicorn_ceiling_score DESC LIMIT 64`);
  const vectors = capabilities.rows.map((c) => embedding(c.text));
  const intersections = candidates.rows
    .map(({ id, title, asymmetric_wedge, citations }) => {
      const opportunity = embedding(title + " " + asymmetric_wedge);
      const similarity = Math.min(
        1,
        Math.max(...vectors.map((v) => v.reduce((sum, x, i) => sum + x * opportunity[i]!, 0))),
      );
      return { id, title, citations, similarity };
    })
    .filter((c) => c.similarity >= 0.78)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, 5);
  const workarounds = quotes.rows
    .filter((q, i, all) => all.findIndex((v) => q.sourceId === v.sourceId) === i)
    .slice(0, 5);
  return { snapshot, cohorts: cohorts.slice(0, 20), medianM3, workarounds, intersections };
}
