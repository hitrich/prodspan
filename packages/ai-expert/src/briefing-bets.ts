import { rows, type Row } from "./runtime/store.js";

// The outcome worker records a single verdict across every goal. The numeric
// fields on that row describe only its first goal and can contradict the verdict.
const metricKey = (slug: unknown) =>
  String(slug ?? "")
    .replaceAll("-", "_")
    .replace(/_pct$/, "");
const records = (raw: unknown): Row[] =>
  Array.isArray(raw) ? raw.filter((r) => r && typeof r === "object" && !Array.isArray(r)) : [];

function checkpoint(bet: Row, days: 30 | 90) {
  const relevant = records(bet.outcome_ledger).filter((r) => Number(r.checkpoint_days) === days);
  const last = relevant
    .reverse()
    .sort(
      (a, b) =>
        Number(b.epistemic_class === "deterministic_computation") -
          Number(a.epistemic_class === "deterministic_computation") ||
        String(b.evaluated_at ?? "").localeCompare(String(a.evaluated_at ?? "")),
    )[0];
  if (!last) return undefined;
  if (last.verdict === "met" || last.verdict === "missed" || last.verdict === "insufficient_data")
    return last.verdict;

  // Older single-goal entries may carry status names instead of the computed
  // checkpoint verdict. Match the criterion before inferring direction.
  const goals = records(bet.success_criteria).filter(
    (r) =>
      (r.checkpoint_days == null || Number(r.checkpoint_days) === days) &&
      (!last.metric_slug || metricKey(r.metric_slug) === metricKey(last.metric_slug)),
  );
  const goal = goals.find((g) => g.target === last.target_value) ?? goals[0];
  const actual = last.actual_value;
  const target = last.target_value ?? goal?.target;
  if (typeof actual !== "number" || typeof target !== "number") return "insufficient_data";
  const slug = metricKey(last.metric_slug ?? goal?.metric_slug ?? bet.hypothesis_metric ?? bet.metric_slug);
  const direction =
    last.direction ??
    goal?.direction ??
    (slug === metricKey(bet.metric_slug) ? bet.metric_direction : undefined);
  if (direction === "target_band") return "insufficient_data";
  const lower =
    direction === "lower_is_better" ||
    (!direction && ["p95_latency_ms", "ai_cost_usd", "friction_rate"].includes(slug));
  return (lower ? actual <= target : actual >= target) ? "met" : "missed";
}

export function reviewBriefingBets(candidates: Row[]) {
  const bets: Row[] = [];
  let measured = 0,
    met = 0;
  for (const b of candidates) {
    const d30 = checkpoint(b, 30);
    if (b.shipped_at && (d30 === "met" || d30 === "missed")) {
      measured++;
      if (d30 === "met") met++;
    }
    if (bets.length >= 5 || b.status === "killed") continue;
    const config = Number(b.sprint_length_days);
    const sprint = Number.isInteger(config) && config > 0 && config <= 90 ? config : 10;
    let reason: string | undefined;
    if (b.lno_category === "overhead" && Number(b.estimated_effort_days) >= sprint)
      reason = "Overhead requires at least one sprint (" + sprint + " engineering days).";
    else if (b.has_recent_voice === false)
      reason = b.has_linked_ids
        ? "No linked customer quotes or interviews in the past 30 days."
        : "No recent customer quotes or interviews on this surface. Link evidence to the bet.";
    else if (b.shipped_at && d30 === "missed") reason = "The D30 outcome missed its target.";
    else if (b.shipped_at && checkpoint(b, 90) === "missed") reason = "The D90 outcome missed its target.";
    else if (b.d30_due && (!d30 || d30 === "insufficient_data"))
      reason = "The D30 outcome still needs evidence.";
    else if (b.status === "flat_missed" || b.status === "regressed_rolled_back")
      reason = "Review the recorded outcome before funding more work.";
    if (reason) bets.push({ id: b.id, title: b.title, status: b.status, reason });
  }
  return {
    bets,
    d30_sample_size: measured,
    d30_met_pct: measured ? Math.round((1000 * met) / measured) / 10 : null,
  };
}

export async function briefingBets(ws: string, surfaces: string[] | null) {
  const candidates = await rows(
    ws,
    `WITH candidates AS (
      SELECT b.id,b.title,b.status,b.lno_category,b.estimated_effort_days,b.shipped_at,b.updated_at,b.surface_id,
        b.opportunity_node_id,b.cagan_four_risks,b.outcome_ledger,b.success_criteria,
        b.status IN ('discovery','risk_review','committed','in_delivery') AS active,
        b.shipped_at<=now()-interval '30 days' AS d30_due,b.hypothesis->>'metric_slug' AS hypothesis_metric,
        m.slug AS metric_slug,m.direction AS metric_direction,
        coalesce(w.settings->>'sprint_length_days',w.settings->>'sprint_days') AS sprint_length_days
      FROM strategic_bets b JOIN workspaces w ON w.id=b.workspace_id
      LEFT JOIN north_star_metrics m ON m.id=b.north_star_metric_id AND m.deleted_at IS NULL
      WHERE b.deleted_at IS NULL AND ($1::uuid[] IS NULL OR b.surface_id=ANY($1))
        AND (b.shipped_at IS NOT NULL OR b.lno_category='overhead' OR b.status IN
          ('discovery','risk_review','committed','in_delivery','flat_missed','regressed_rolled_back'))
    ), recent AS MATERIALIZED (
      SELECT i.id::text AS issue_id,l.signal_id::text AS source_id,l.id::text AS evidence_id,i.surface_id
        FROM issue_evidence_links l JOIN clustered_issues i ON i.id=l.issue_id AND i.deleted_at IS NULL
        WHERE l.signal_timestamp BETWEEN now()-interval '30 days' AND now()
          AND l.evidence_stage='qualitative_voice' AND trim(l.excerpt_redacted)<>''
      UNION ALL
      SELECT e.issue_id::text,e.source_id::text,e.id::text,e.surface_id FROM feedback_embeddings e
        WHERE e.source_kind='interview_chunk' AND e.signal_timestamp BETWEEN now()-interval '30 days' AND now()
          AND trim(e.content_redacted)<>''
    )
    SELECT b.id,b.title,b.status,b.lno_category,b.estimated_effort_days,b.shipped_at,b.outcome_ledger,
      b.success_criteria,b.d30_due,b.hypothesis_metric,b.metric_slug,b.metric_direction,b.sprint_length_days,
      refs.ids IS NOT NULL AS has_linked_ids,
      CASE WHEN b.active THEN EXISTS (
        SELECT 1 FROM recent r WHERE CASE WHEN refs.ids IS NULL THEN r.surface_id=b.surface_id
          ELSE r.issue_id=ANY(refs.ids) OR r.source_id=ANY(refs.ids) OR r.evidence_id=ANY(refs.ids) END
      ) END AS has_recent_voice
    FROM candidates b LEFT JOIN LATERAL (
      SELECT array_agg(DISTINCT lower(ref)) AS ids FROM (
        SELECT i.id::text AS ref FROM clustered_issues i
          WHERE i.promoted_bet_id=b.id OR i.promoted_opportunity_id=b.opportunity_node_id
        UNION ALL SELECT unnest(s.linked_issue_ids)::text FROM spec_documents s
          WHERE s.deleted_at IS NULL AND (s.bet_id=b.id OR (s.bet_id IS NULL AND s.opportunity_node_id=b.opportunity_node_id))
        UNION ALL SELECT n.evidence_summary->>'issue_id' FROM opportunity_nodes n
          WHERE n.id=b.opportunity_node_id AND n.deleted_at IS NULL
        UNION ALL SELECT jsonb_array_elements_text(jsonb_path_query_array(b.cagan_four_risks,'$.*.evidence_refs[*]'))
      ) links WHERE b.active AND ref ~* '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'
    ) refs ON true ORDER BY b.updated_at DESC,b.id DESC`,
    [surfaces],
  );
  return reviewBriefingBets(candidates);
}
