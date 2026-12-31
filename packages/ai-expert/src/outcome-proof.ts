import { metricDirection } from "@prodspan/query-lang";
import type { Citation } from "./grounding/citation-verifier.js";
import type { Row } from "./runtime/store.js";

const units = new Map<string, "count" | "pct" | "usd" | "ms">([
  ["weekly_active_teams", "count"],
  ["active_users", "count"],
  ["signal_count", "count"],
  ["conversion_rate", "pct"],
  ["first_export_rate", "pct"],
  ["friction_rate", "pct"],
  ["eval_pass_rate", "pct"],
  ["ai_cost_usd", "usd"],
  ["p95_latency_ms", "ms"],
] as const);

// The checkpoint's top-level figures describe only its first goal. Never
// associate an aggregate verdict with one of several goals.
export function outcomeProof(bet: Row): Citation["authoritativeNumbers"] {
  if (
    !bet.title ||
    !bet.shipped_at ||
    !Array.isArray(bet.outcome_ledger) ||
    !Array.isArray(bet.success_criteria)
  )
    return [];
  const checks = bet.outcome_ledger.filter((r) => r?.checkpoint_days === 30);
  const goals = bet.success_criteria.filter(
    (g) => g && (g.checkpoint_days == null || g.checkpoint_days === 30),
  );
  if (checks.length !== 1 || goals.length !== 1) return [];
  const [check] = checks;
  const [goal] = goals;
  if (
    check.epistemic_class != null &&
    (check.epistemic_class !== "deterministic_computation" || !Array.isArray(check.results))
  )
    return [];
  const shipped = new Date(String(bet.shipped_at)).getTime();
  if (!(Date.parse(check.evaluated_at) >= shipped + 30 * 86400000)) return [];
  const result =
    check.results === undefined
      ? check
      : Array.isArray(check.results) && check.results.length === 1
        ? check.results[0]
        : undefined;
  if (!result || result.verdict !== check.verdict || result.target_value !== goal.target) return [];
  if (check.actual_value != null && check.actual_value !== result.actual_value) return [];
  if (check.target_value != null && check.target_value !== result.target_value) return [];
  if (
    result !== check &&
    (check.epistemic_class !== "deterministic_computation" ||
      result.metric_slug !== goal.metric_slug ||
      !Number.isInteger(result.samples) ||
      result.samples < 1)
  )
    return [];
  if (result.pql_query != null && result.pql_query !== goal.pql_query) return [];
  if (result.metric_slug != null && result.metric_slug !== goal.metric_slug) return [];
  if (result.baseline != null && goal.baseline != null && result.baseline !== goal.baseline) return [];
  const metric = String(goal.metric_slug).replaceAll("-", "_").replace(/_pct$/, "");
  const unit = units.get(metric);
  const baseline = result === check ? goal.baseline : result.baseline;
  const target = result.target_value;
  const actual = result.actual_value;
  if (!unit || ![baseline, target, actual].every(Number.isFinite)) return [];
  if (result.direction != null && goal.direction != null && result.direction !== goal.direction) return [];
  const direction = result.direction ?? goal.direction;
  if (direction != null && !["higher_is_better", "lower_is_better"].includes(direction)) return [];
  const lower = metricDirection(metric, direction, baseline, target) === "lower_is_better";
  const met = lower ? actual <= target : actual >= target;
  if (
    !(met ? ["met", "verified_win"] : ["missed", "flat_missed", "regressed_rolled_back"]).includes(
      result.verdict,
    )
  )
    return [];
  const entity = String(bet.title);
  return Object.entries({ baseline, target, actual }).map(([label, value]) => ({
    entity,
    dimension: metric,
    label: "d30_" + label,
    unit,
    value,
  }));
}
