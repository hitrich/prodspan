import { createHash } from "node:crypto";
import { ForecastBetDurationInputSchema } from "../schemas.js";
export function digest(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}
function businessDate(start: string, days: number) {
  const d = new Date(start + "T00:00:00Z");
  while (days > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (![0, 6].includes(d.getUTCDay())) days--;
  }
  return d.toISOString().slice(0, 10);
}
/** Samples are actual / estimated ratios for completed bets, never model output. */
export function forecastBetDuration(input: unknown, history: number[] = []) {
  const x = ForecastBetDurationInputSchema.parse(input);
  const ratios = history.filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  const n = ratios.length;
  const median = ((ratios[Math.floor((n - 1) / 2)] ?? 1.2) + (ratios[Math.floor(n / 2)] ?? 1.2)) / 2;
  const velocity = n < 3 ? 1.2 : Math.max(0.8, Math.min(2.5, median));
  const [factor, sigma, penalty] = (
    {
      low: [1, 0.18, 0],
      medium: [1.25, 0.28, 8],
      high: [1.65, 0.42, 18],
      unvalidated: [1.5, 0.38, 20],
    } as const
  )[x.feasibility_risk_level];
  const coupled = 1 + 0.04 * Math.max(0, (x.repo_touched_modules_count ?? 2) - 2);
  const effortScale = (velocity * factor * coupled) / x.engineers_allocated ** 0.72;
  const lambda = x.open_dependency_blockers * x.blocker_avg_wait_days;
  const start = x.start_date_iso ?? new Date().toISOString().slice(0, 10);
  const inputs_hash = digest([{ ...x, start_date_iso: start }, ratios]);
  // A deterministic Mulberry32 uniform stream. Reuse draws across scope scenarios.
  let seed = createHash("sha256").update(inputs_hash).digest().readUInt32LE(0);
  function uniform() {
    let t = (seed = (seed + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), 1 | t);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return (((t ^ (t >>> 14)) >>> 0) + 0.5) / 4294967296;
  }
  const waitLimit = Math.exp(-lambda);
  const draws = Array.from({ length: 2000 }, () => {
    const normal = Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
    let days = 0;
    // Knuth Poisson, bounded rate 600. Mean correction preserves expected effort.
    if (lambda > 0) for (let p = uniform(); p > waitLimit; p *= uniform()) days++;
    return { factor: effortScale * Math.exp(normal * sigma - (sigma * sigma) / 2), days };
  });
  const sample = (scope: number) => {
    const values = draws.map((d) => Math.max(1, d.factor * scope + d.days)).sort((a, b) => a - b);
    return {
      estimated_duration_days: Math.round(values.reduce((a, b) => a + b, 0) / values.length),
      duration_p50_days: Math.ceil(values[999] ?? 1),
      duration_p90_days: Math.ceil(values[1799] ?? 1),
    };
  };
  const base = sample(x.base_scope_story_points_or_eng_days);
  const confidence = Math.max(
    25,
    Math.min(
      95,
      Math.round(45 + Math.min(30, 5 * n) - penalty - Math.min(20, x.open_dependency_blockers * 4)),
    ),
  );
  return {
    inputs_hash,
    evidence_id: "ev_calc_" + inputs_hash.slice(0, 12),
    ...base,
    historical_velocity_multiplier: velocity,
    historical_sample_size: n,
    duration_confidence: confidence,
    duration_confidence_tier: confidence >= 75 ? "high" : confidence >= 50 ? "medium" : "low",
    target_ship_date: businessDate(start, base.duration_p50_days),
    critical_path_blockers: x.open_dependency_blockers
      ? [x.open_dependency_blockers + " unresolved dependencies"]
      : [],
    scope_cut_scenarios: (x.scope_cut_candidates ?? []).map((c) => {
      const next = sample(Math.max(0, x.base_scope_story_points_or_eng_days - c.eng_days_saved));
      return {
        label: c.label,
        new_p50_days: next.duration_p50_days,
        new_p90_days: next.duration_p90_days,
        p90_days_saved: base.duration_p90_days - next.duration_p90_days,
      };
    }),
    ai_duration_rationale: `Based on ${n} shipped bets, ${x.engineers_allocated} engineers and ${x.feasibility_risk_level} feasibility risk. Median delivery takes ${base.duration_p50_days} working days. Allow ${base.duration_p90_days} days for a 90% forecast.`,
  };
}
