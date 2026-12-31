import { it, expect } from "vitest";
import { simulateMarginImpact, computeCacheBreakeven } from "../src/calculators/margin-model.js";
const rates = {
  active_paying_accounts: 50,
  arpu_monthly_usd: 50,
  requests_per_account_per_month: 1000,
  avg_input_tokens: 3000,
  avg_output_tokens: 1000,
  input_cost_per_1m_tokens_usd: 3,
  output_cost_per_1m_tokens_usd: 9,
  prompt_cache_hit_rate: 0.8,
};
const horizon = {
  carryingCapacityK: 1000,
  paygoTpmLimit: 150000,
  paygoRpmLimit: 10000,
  ptuProfile: { tpmPerPtu: 10000, minPtus: 15, incrementPtus: 5, monthlyUsdPerPtu: 100 },
};
it("solves a 12 month logistic forecast and sizes PTUs against peak tokens", () => {
  const f = simulateMarginImpact({ ...rates, finopsHorizon: horizon }).finops!;
  expect(f.monthlySeries).toHaveLength(12);
  expect(f.monthlySeries[5]?.activeUsers).toBe(400);
  expect(f.paygo429WallMonth).toBe(6);
  expect(f.monthlySeries[5]?.ptuRequiredCount).toBe(20);
  expect(f.cacheablePrefixTokens).toBe(1408);
  expect(computeCacheBreakeven(1.25, 0.1)).toBeCloseTo(0.21739);
  expect(simulateMarginImpact(rates).finops).toBeUndefined();
  expect(
    simulateMarginImpact({
      ...rates,
      finopsHorizon: { ...horizon, ptuProfile: undefined, promptReuseRatioR: 0.1 },
    }).finops,
  ).toMatchObject({ cacheablePrefixTokens: 0, ptuCrossoverMonth: null });
});
