import { chQuery, withWorkspace } from "@prodspan/db";
import { compilePql, metricDirection, outcomeProgress } from "@prodspan/query-lang";
import type { PoolClient } from "pg";
import { SuccessCriterionSchema } from "./contracts";

const measures = {
  conversion_rate: "100 * sum(funnel_completed) / nullIf(countIf(funnel_name != ''), 0)",
  friction_rate: "100 * sum(is_friction) / count()",
  eval_pass_rate: "100 * avg(eval_passed)",
  ai_cost_usd: "sum(cost_usd)",
  active_users: "uniqExactIf(user_id, user_id != '')",
  weekly_active_teams: "uniqExactIf(account_id, account_id != '')",
  p95_latency_ms: "quantile(0.95)(latency_ms)",
  signal_count: "count()",
} as const;

const day = 86400000;

export async function evaluateOutcome(db: PoolClient, workspaceId: string, id: string, days: 7 | 30 | 90) {
  const bet = (
    await db.query("SELECT * FROM strategic_bets WHERE id=$1 AND deleted_at IS NULL FOR UPDATE", [id])
  ).rows[0];
  if (!bet) throw Object.assign(new Error("Unknown bet"), { statusCode: 404 });
  const shipped = bet.shipped_at ? new Date(bet.shipped_at).getTime() : NaN;
  if (!Number.isFinite(shipped) || shipped + days * day > Date.now())
    throw Object.assign(new Error("Outcome window has not elapsed yet"), { statusCode: 409 });
  const existing = (bet.outcome_ledger as Record<string, unknown>[]).find(
    (row) => row.checkpoint_days === days && row.evaluated_at,
  );
  if (existing) return existing;
  const criteria = SuccessCriterionSchema.array().max(32).safeParse(bet.success_criteria);
  const results = [];
  for (const goal of criteria.success ? criteria.data : []) {
    if (goal.checkpoint_days && goal.checkpoint_days !== days) continue;
    const metric = goal.metric_slug.replaceAll("-", "_").replace(/_pct$/, "");
    const expr = Object.hasOwn(measures, metric) ? measures[metric as keyof typeof measures] : null;
    if (!expr) {
      results.push({
        metric_slug: goal.metric_slug,
        baseline: null,
        actual_value: null,
        target_value: goal.target,
        samples: 0,
        verdict: "insufficient_data",
      });
      continue;
    }
    // A weekly measure compares the final week of each period, even on D30 and M3.
    const span = (metric === "weekly_active_teams" ? 7 : days) * day;
    // Preserve a declared product target's baseline. Otherwise use a fixed
    // pre-ship period, with equal windows for distinct-user measures.
    const beforeSpan = ["weekly_active_teams", "active_users"].includes(metric) ? span : 14 * day;
    const { where, params } = compilePql(goal.pql_query ?? "", workspaceId);
    const records = await chQuery<{ after: number; value: number | null; samples: number }>(
      `
      SELECT timestamp >= fromUnixTimestamp64Milli({s:Int64}) AS after, ${expr} AS value,count() AS samples
      FROM product_signals WHERE (${where}) AND timestamp >= fromUnixTimestamp64Milli({begin:Int64})
        AND timestamp < fromUnixTimestamp64Milli({end:Int64})
        AND (timestamp < fromUnixTimestamp64Milli({s:Int64}) OR timestamp >= fromUnixTimestamp64Milli({post:Int64}))
        ${bet.surface_id ? "AND surface_id={surface:UUID}" : ""}
      GROUP BY after`,
      {
        ...params,
        s: shipped,
        begin: shipped - beforeSpan,
        post: shipped + days * day - span,
        end: shipped + days * day,
        surface: bet.surface_id ?? "",
      },
    );
    const before = records.find((r) => !Number(r.after)),
      after = records.find((r) => Number(r.after));
    const scale = ["ai_cost_usd", "signal_count"].includes(metric) ? span / beforeSpan : 1;
    const observed = before?.value == null ? null : Number(before.value) * scale;
    const baseline = goal.baseline ?? observed;
    const direction = metricDirection(metric, goal.direction, baseline ?? undefined, goal.target);
    const value = after?.value == null ? null : Number(after.value);
    const progress =
      baseline === null || value === null ? null : outcomeProgress(baseline, value, goal.target, direction);
    const verdict = progress === null ? "insufficient_data" : progress >= 100 ? "met" : "missed";
    results.push({
      metric_slug: goal.metric_slug,
      baseline,
      baseline_source: goal.baseline == null ? "pre_ship_window" : "declared",
      baseline_pre_ship_days: beforeSpan / day,
      direction,
      progress_pct: progress,
      actual_value: value,
      target_value: goal.target,
      samples: Number(after?.samples ?? 0),
      verdict,
    });
  }
  const verdict = results.some((r) => r.verdict === "missed")
    ? "missed"
    : results.length && results.every((r) => r.verdict === "met")
      ? "met"
      : "insufficient_data";
  const row = {
    epistemic_class: "deterministic_computation",
    checkpoint_days: days,
    evaluated_at: new Date().toISOString(),
    actual_value: results[0]?.actual_value ?? null,
    target_value: results[0]?.target_value ?? null,
    results,
    verdict,
  };
  await db.query(
    `UPDATE strategic_bets SET outcome_ledger = outcome_ledger || $2::jsonb,
    status=CASE WHEN status='shipped' THEN 'verifying_outcome'::bet_status ELSE status END WHERE id=$1`,
    [bet.id, JSON.stringify([row])],
  );
  return row;
}

/** The shipped timestamp is the durable schedule. Row locks make repeated jobs idempotent. */
export async function evaluateDueOutcomes(workspaceId: string) {
  const bets = await withWorkspace(
    workspaceId,
    async (db) =>
      (
        await db.query<{ id: string; days: number }>(`
    SELECT id, days FROM strategic_bets CROSS JOIN (VALUES (7),(30),(90)) windows(days)
    WHERE status IN ('shipped','verifying_outcome') AND deleted_at IS NULL
      AND shipped_at + days * interval '1 day' <= now()
      AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(outcome_ledger) checkpoint
        WHERE checkpoint->>'checkpoint_days'=days::text AND checkpoint->>'evaluated_at' IS NOT NULL)
    ORDER BY shipped_at,days LIMIT 100`)
      ).rows,
  );
  for (const bet of bets)
    await withWorkspace(workspaceId, (db) =>
      evaluateOutcome(db, workspaceId, bet.id, bet.days as 7 | 30 | 90),
    );
  return bets.length;
}
