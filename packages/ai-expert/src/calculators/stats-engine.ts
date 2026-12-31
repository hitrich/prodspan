import { z } from "zod";

const sample = z
  .object({ hits: z.number().int().safe().nonnegative(), n: z.number().int().safe().positive() })
  .refine((s) => s.hits <= s.n, "Numerator exceeds population");
const normal95 = 1.959963984540054;
function interval(input: unknown) {
  const { hits, n } = sample.parse(input);
  const rate = hits / n,
    z2 = normal95 ** 2;
  const center = (rate + z2 / (2 * n)) / (1 + z2 / n);
  const spread = (normal95 * Math.sqrt((rate * (1 - rate)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  return { hits, n, rate, low: Math.max(0, center - spread), high: Math.min(1, center + spread) };
}
// Two-sided standard normal tail. A&S 26.2.17 has < 7.5e-8 absolute error per tail.
function tail(zScore: number) {
  const x = Math.abs(zScore);
  if (x === 0) return 1;
  const t = 1 / (1 + 0.2316419 * x);
  const polynomial =
    t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + 1.330274429 * t))));
  return Math.min(1, (2 * Math.exp(-0.5 * x * x) * polynomial) / Math.sqrt(2 * Math.PI));
}
/** Compare two disjoint windows. This describes a change in proportions.
 * Repeated observations from an account are correlated, so this is never
 * sufficient evidence of product causation. */
export function compareProportions(now: unknown, before: unknown) {
  const current = interval(now),
    baseline = interval(before);
  const pooled = (current.hits + baseline.hits) / (current.n + baseline.n);
  const difference = current.rate - baseline.rate;
  const denominator = Math.sqrt(pooled * (1 - pooled) * (1 / current.n + 1 / baseline.n));
  const p_value = denominator === 0 ? 1 : tail(difference / denominator);
  const small = Math.min(current.n, baseline.n) < 30;
  return {
    current,
    baseline,
    absolute_delta_pp: 100 * difference,
    relative_change_pct: baseline.rate ? (100 * difference) / baseline.rate : null,
    p_value,
    is_statistically_significant: !small && p_value <= 0.05,
    required_n_per_arm_80pct_power: difference
      ? Math.ceil(
          (normal95 * Math.sqrt(2 * pooled * (1 - pooled)) +
            0.841621 * Math.sqrt(current.rate * (1 - current.rate) + baseline.rate * (1 - baseline.rate))) **
            2 /
            difference ** 2,
        )
      : null,
  };
}
