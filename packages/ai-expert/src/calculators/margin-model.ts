import { SimulateMarginImpactInputSchema } from "../schemas.js";
import { digest } from "./duration-model.js";
export function computeCacheBreakeven(write: number, read: number) {
  return write > read ? (write - 1) / (write - read) : null;
}
export function simulateMarginImpact(input: unknown) {
  const x = SimulateMarginImpactInputSchema.parse(input);
  const inputs_hash = digest(x);
  function model(change: NonNullable<typeof x.proposed_overrides> = {}) {
    const c = { ...x, ...change };
    const h = c.prompt_cache_hit_rate;
    const r = c.cacheable_prefix_ratio;
    const cache =
      !c.prompt_cache_enabled || h === 0
        ? 1
        : 1 - r + r * (h * c.cache_read_discount_factor + (1 - h) * c.cache_write_multiplier);
    const routing =
      1 - ((c.model_routing_cheap_share_pct ?? 0) / 100) * (1 - (c.cheap_model_cost_ratio ?? 1));
    const ai =
      (c.requests_per_account_per_month *
        c.retry_and_agent_step_multiplier *
        routing *
        (c.avg_input_tokens * cache * c.input_cost_per_1m_tokens_usd +
          c.avg_output_tokens * c.output_cost_per_1m_tokens_usd)) /
      1e6;
    const fee = c.payment_processing_fee_pct / 100;
    const arpu = c.arpu_monthly_usd;
    const fixed = c.non_ai_infra_cogs_per_account_usd + arpu * fee;
    const accounts = c.active_paying_accounts;
    return {
      monthly_revenue_usd: arpu * accounts,
      monthly_ai_cogs_usd: ai * accounts,
      monthly_total_cogs_usd: (ai + fixed) * accounts,
      ai_cogs_per_account_usd: ai,
      gross_margin_pct: (100 * (arpu - ai - fixed)) / arpu,
      p90_power_user_gross_margin_pct:
        (100 * (arpu - ai * c.p90_power_user_request_multiplier - fixed)) / arpu,
      breakeven_arpu_usd: (ai + c.non_ai_infra_cogs_per_account_usd) / (1 - fee),
    };
  }
  const baseline = model();
  const next = model(x.proposed_overrides);
  const monthly_savings_usd = baseline.monthly_total_cogs_usd - next.monthly_total_cogs_usd;
  const proposed = x.proposed_overrides
    ? {
        ...next,
        monthly_savings_usd,
        annual_impact_usd:
          12 * (monthly_savings_usd + next.monthly_revenue_usd - baseline.monthly_revenue_usd),
        gross_margin_delta_bps: Math.round(100 * (next.gross_margin_pct - baseline.gross_margin_pct)),
      }
    : null;
  const sensitivity_matrix_3x3 = [0, 0.5, 0.9].flatMap((h) =>
    [1, 2, 3].map((retry) => {
      const s = model({
        prompt_cache_enabled: h > 0,
        prompt_cache_hit_rate: h,
        retry_and_agent_step_multiplier: retry,
      });
      return {
        cache_hit_rate: h,
        retry_multiplier: retry,
        gross_margin_pct: s.gross_margin_pct,
        monthly_ai_cogs_usd: s.monthly_ai_cogs_usd,
      };
    }),
  );
  const margin_alerts: string[] = [];
  if (baseline.p90_power_user_gross_margin_pct < 0)
    margin_alerts.push(
      `P90 customers lose money at ${baseline.p90_power_user_gross_margin_pct.toFixed(1)}% margin.`,
    );
  if (baseline.gross_margin_pct < 0)
    margin_alerts.push(`Break-even ARPU is $${baseline.breakeven_arpu_usd.toFixed(2)}.`);
  if (proposed && proposed.gross_margin_delta_bps < 0)
    margin_alerts.push("The proposed changes reduce gross margin.");
  function forecast(h: NonNullable<typeof x.finopsHorizon>) {
    const c = { ...x, ...x.proposed_overrides },
      p = h.ptuProfile;
    const odds = 1 / h.initialAdoptionPct - 1;
    const rate = Math.log(odds / (1 / h.month6AdoptionPct - 1)) / 6;
    const prefix = Math.floor((c.avg_input_tokens * h.promptReuseRatioR) / 128) * 128;
    const steps =
      { single_turn: 1, rag: 2, multi_agent_star: 4, mcp_orchestrated: 6 }[h.agentTopologyPreset] *
      c.retry_and_agent_step_multiplier;
    const scenario = model({
      ...x.proposed_overrides,
      retry_and_agent_step_multiplier: steps,
      cacheable_prefix_ratio: prefix < 1024 ? 0 : prefix / c.avg_input_tokens,
    });
    const monthlySeries = Array.from({ length: 12 }, (_, i) => {
      const month = i + 1;
      const activeUsers = Math.round(h.carryingCapacityK / (1 + odds * Math.exp(-rate * month)));
      const requests =
        (activeUsers * c.requests_per_account_per_month * steps) / (22 * h.workdayPeakHours * 60);
      const peakRpm = Math.ceil(requests),
        peakTpm = Math.ceil(requests * (c.avg_input_tokens + c.avg_output_tokens));
      const ptuRequiredCount = p
        ? p.minPtus +
          p.incrementPtus * Math.ceil(Math.max(0, peakTpm / p.tpmPerPtu - p.minPtus) / p.incrementPtus)
        : null;
      return {
        month,
        activeUsers,
        peakTpm,
        peakRpm,
        paygoMonthlyUsd: activeUsers * scenario.ai_cogs_per_account_usd,
        ptuRequiredCount,
        ptuMonthlyUsd:
          p && ptuRequiredCount
            ? ptuRequiredCount * p.monthlyUsdPerPtu * (1 - p.reserved1YrDiscountPct / 100)
            : null,
        paygo429Risk: peakTpm > h.paygoTpmLimit || peakRpm > h.paygoRpmLimit,
        grossMarginPct: scenario.gross_margin_pct,
      };
    });
    const paygo429WallMonth = monthlySeries.find((m) => m.paygo429Risk)?.month ?? null;
    const ptuCrossoverMonth =
      monthlySeries.find((m) => m.ptuMonthlyUsd != null && m.ptuMonthlyUsd < m.paygoMonthlyUsd)?.month ??
      null;
    const paygoYearUsd = monthlySeries.reduce((s, m) => s + m.paygoMonthlyUsd, 0);
    // Reserve a full-year peak capacity only if the commitment beats total metered cost.
    const reservedYearUsd = p ? 12 * Math.max(...monthlySeries.map((m) => m.ptuMonthlyUsd ?? 0)) : null;
    const recommendedBillingStrategy =
      reservedYearUsd != null && reservedYearUsd < paygoYearUsd
        ? "reserved_1yr_ptu"
        : p && (ptuCrossoverMonth || paygo429WallMonth)
          ? "hybrid_ptu_base_paygo_burst"
          : prefix >= 1024
            ? "paygo_with_cache_tuning"
            : "paygo_only";
    return {
      monthlySeries,
      paygo429WallMonth,
      ptuCrossoverMonth,
      paygoYearUsd,
      reservedYearUsd,
      recommendedBillingStrategy,
      cacheablePrefixTokens: prefix < 1024 ? 0 : prefix,
      cacheBreakevenHitRate: computeCacheBreakeven(c.cache_write_multiplier, c.cache_read_discount_factor),
    };
  }
  return {
    ...(x.finopsHorizon ? { finops: forecast(x.finopsHorizon) } : {}),
    inputs_hash,
    evidence_id: "ev_calc_" + inputs_hash.slice(0, 12),
    baseline,
    proposed,
    sensitivity_matrix_3x3,
    margin_alerts,
  };
}
