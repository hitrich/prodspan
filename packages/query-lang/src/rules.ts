export type RuleType =
  | "threshold_ratio"
  | "anomaly_burst"
  | "competitor_trigger"
  | "bet_outcome_guardrail"
  | "ai_error_budget_burn";
export type Rule = {
  rule_type: RuleType;
  condition: Record<string, unknown>;
  pql_query: string;
  for_duration_sec: number;
  keep_firing_for_sec: number;
  on_no_data: "keep_last_state" | "ok" | "alert_degraded";
};
export type Direction = "higher_is_better" | "lower_is_better";
export function metricDirection(
  metric: string,
  direction?: Direction,
  baseline?: number,
  target?: number,
): Direction {
  if (direction) return direction;
  const name = metric.replaceAll("-", "_").replace(/_pct$/, "");
  if (
    [
      "friction_rate",
      "p95_latency_ms",
      "ai_cost_usd",
      "negative_sentiment_rate",
      "signal_rate_per_1k_sessions",
      "affected_arr_usd",
    ].includes(name)
  )
    return "lower_is_better";
  if (
    [
      "conversion_rate",
      "funnel_conversion_rate",
      "ai_eval_pass_rate",
      "eval_pass_rate",
      "ai_gross_margin",
      "avg_sentiment",
      "weekly_active_teams",
    ].includes(name)
  )
    return "higher_is_better";
  return baseline != null && target != null && target < baseline ? "lower_is_better" : "higher_is_better";
}
export function outcomeProgress(baseline: number, actual: number, target: number, direction: Direction) {
  const sign = direction === "lower_is_better" ? -1 : 1;
  const promised = sign * (target - baseline);
  // A maintenance target has no positive delta to divide by.
  if (promised <= 0) return sign * (actual - target) >= 0 ? 100 : 0;
  return (100 * sign * (actual - baseline)) / promised;
}
export type Guardrail = {
  baseline: number | null;
  direction: Direction;
  max_regression_pct: number;
  for_duration_sec: number;
};
export function exceedsGuardrail(value: number, g: Guardrail) {
  if (g.baseline === null) return false;
  const adverse = (value - g.baseline) * (g.direction === "lower_is_better" ? 1 : -1);
  return adverse > (Math.abs(g.baseline) * g.max_regression_pct) / 100;
}
export type Sample = {
  guardrail?: Guardrail;
  timestamp: string;
  value: number | null;
  sample_count: number;
  accounts?: number;
  checkpoint?: number;
  escalated?: boolean;
  diff_id?: string;
  bet_id?: string;
};
export type State = {
  state: "ok" | "pending" | "firing";
  severity?: "degraded" | "critical";
  since: number;
  recovering?: number;
};
export function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = Math.floor(sorted.length / 2);
  return values.length ? ((sorted[at] ?? 0) + (sorted[values.length - 1 - at] ?? 0)) / 2 : 0;
}
/** Only preceding observations are used. Missing buckets stay missing, never zero. */
export function baseline(history: number[], algorithm: unknown = "auto", alpha = 0.25) {
  const m = median(history);
  if (algorithm === "seasonal_mad" || (algorithm !== "seasonal_ewma" && history.length >= 3)) {
    return {
      mean: m,
      sigma: Math.max(1.4826 * median(history.map((v) => Math.abs(v - m))), Math.sqrt(Math.abs(m)), 1),
    };
  }
  let mean = history[0] ?? 0,
    variance = 0;
  for (const x of history.slice(1)) {
    variance = 0.2 * (x - mean) ** 2 + 0.8 * variance;
    mean = alpha * x + (1 - alpha) * mean;
  }
  return { mean, sigma: Math.max(Math.sqrt(variance), Math.sqrt(Math.abs(mean)), 1) };
}
function evaluate(rule: Rule, sample: Sample, history: number[], previous: State) {
  const c = rule.condition;
  const { mean, sigma } = baseline(history, c.algorithm, Number(c.ewma_alpha ?? 0.25));
  const held = previous.state === "firing";
  const missing = {
    mean,
    severity: rule.on_no_data === "alert_degraded" ? ("degraded" as const) : undefined,
    missing: true,
  };
  if (sample.value === null || sample.sample_count < Number(c.min_samples ?? 1)) return missing;
  const val = sample.value;
  let critical = false,
    degraded = false;
  if (rule.rule_type === "ai_error_budget_burn") {
    critical = val >= Number(c.critical_threshold ?? 14.4);
    degraded = val >= Number(c.degraded_threshold ?? 6);
  } else if (rule.rule_type === "anomaly_burst") {
    if (!history.length) return missing;
    const z = (val - mean) / sigma;
    const score = c.direction === "both" ? Math.abs(z) : c.direction === "lower" ? -z : z;
    if (
      sample.sample_count >= Number(c.min_absolute_count ?? 10) &&
      (sample.accounts ?? 0) >= Number(c.min_distinct_accounts ?? 3)
    ) {
      critical = score >= Number(c.critical_z_score ?? c.mad_zscore_critical ?? 5);
      degraded =
        score >=
        Number(held ? (c.recovery_z_score ?? 2) : (c.degraded_z_score ?? c.mad_zscore_degraded ?? 3.5));
    }
  } else if (rule.rule_type === "competitor_trigger") {
    degraded = val >= Number(c.min_threat_score ?? 60);
    critical = degraded && (sample.escalated === true || val >= Number(c.critical_threshold ?? 85));
  } else if (rule.rule_type === "bet_outcome_guardrail") {
    if (sample.guardrail) {
      if (sample.guardrail.baseline === null) return missing;
      critical = exceedsGuardrail(val, sample.guardrail);
    } else {
      critical = (sample.checkpoint ?? 30) >= 30 && val < Number(c.final_miss_tolerance_pct ?? 85);
      degraded = val < Number(c.d7_early_warning_min_progress_pct ?? 40);
    }
  } else {
    const op = String(c.comparator ?? c.operator ?? "gt");
    const relative = op.startsWith("rel_") || c.mode === "rolling_baseline_delta";
    if (
      (relative || op === "abs_drop_gt" || op === "abs_increase_gt") &&
      (!history.length || (!mean && relative))
    )
      return missing;
    const value = relative
      ? ((100 * (val - mean)) / Math.abs(mean)) * (op.includes("drop") ? -1 : 1)
      : op === "abs_drop_gt"
        ? mean - val
        : op === "abs_increase_gt"
          ? val - mean
          : val;
    function compare(threshold: number, hold: boolean) {
      const h = hold ? Number(c.recovery_hysteresis ?? 0) : 0;
      switch (op) {
        case "<":
        case "lt":
          return value < threshold + h;
        case "<=":
        case "lte":
          return value <= threshold + h;
        case ">=":
        case "gte":
          return value >= threshold - h;
        default:
          return value > threshold - h;
      }
    }
    critical = compare(
      Number(c.critical_threshold ?? c.threshold ?? Infinity),
      held && previous.severity === "critical",
    );
    degraded = compare(Number(c.degraded_threshold ?? c.threshold ?? c.critical_threshold), held);
  }
  return {
    mean,
    severity: critical ? ("critical" as const) : degraded ? ("degraded" as const) : undefined,
    missing: false,
  };
}
export function transition(rule: Rule, prev: State, sample: Sample, history: number[]): State {
  const now = Date.parse(sample.timestamp);
  const { severity, missing } = evaluate(rule, sample, history, prev);
  if (missing && rule.on_no_data === "keep_last_state")
    return prev.state === "pending" ? { state: "ok", since: now } : prev;
  if (severity) {
    if (prev.state === "firing") return { state: "firing", severity, since: prev.since };
    const since = prev.state === "pending" ? prev.since : now;
    const hold = sample.guardrail?.for_duration_sec ?? (sample.checkpoint ? 0 : rule.for_duration_sec);
    if (now - since >= hold * 1000) return { state: "firing", severity, since: now };
    return { state: "pending", since };
  }
  if (prev.state === "firing") {
    const recovering = prev.recovering ?? now;
    if (now - recovering < rule.keep_firing_for_sec * 1000) return { ...prev, recovering };
  }
  return prev.state === "ok" ? prev : { state: "ok", since: now };
}
export function replay(rule: Rule, samples: Sample[]) {
  let state: State = { state: "ok", since: 0 };
  const recent: number[] = [];
  const weeks = new Map<number, number[]>();
  const days = new Map<number, number[]>();
  const incidents: { start: string; end: string | null; severity: State["severity"] }[] = [];
  const series = samples.map((sample) => {
    const at = new Date(sample.timestamp);
    const hour = at.getUTCHours() * 60 + at.getUTCMinutes();
    const slot = at.getUTCDay() * 1440 + hour;
    const sameWeek = weeks.get(slot) ?? [];
    const sameHour = days.get(hour) ?? [];
    const history = sameWeek.length >= 3 ? sameWeek : sameHour.length >= 2 ? sameHour : recent;
    const last = state;
    state = transition(rule, last, sample, history);
    if (state.state === "firing" && last.state !== "firing") {
      incidents.push({ start: sample.timestamp, end: null, severity: state.severity });
    } else if (last.state === "firing") {
      const incident = incidents.at(-1);
      if (incident && state.state !== "firing") incident.end = sample.timestamp;
      if (incident && state.severity === "critical") incident.severity = "critical";
    }
    const reference = history.length
      ? baseline(history, rule.condition.algorithm, Number(rule.condition.ewma_alpha ?? 0.25)).mean
      : null;
    if (sample.value !== null) {
      weeks.set(slot, [...sameWeek.slice(-11), sample.value]);
      days.set(hour, [...sameHour.slice(-27), sample.value]);
      recent.push(sample.value);
      if (recent.length > 24) recent.shift();
    }
    return {
      ...sample,
      state: state.state,
      severity: state.severity,
      baseline: sample.guardrail ? sample.guardrail.baseline : reference,
    };
  });
  const count = incidents.length;
  return {
    series,
    incidents,
    state,
    evaluated_points: samples.length,
    summary: {
      would_have_fired_count: count,
      critical_incidents: incidents.filter((i) => i.severity === "critical").length,
      degraded_incidents: incidents.filter((i) => i.severity === "degraded").length,
      noise_score: Math.min(100, count * 5),
      tuning_tips: count > 5 ? ["Raise the sample minimum or extend the hold window."] : [],
    },
  };
}
