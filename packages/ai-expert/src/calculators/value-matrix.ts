export type Matrix = { tp: number; tn: number; fp: number; fn: number };
export function valueMatrix(counts: Matrix, weights: Matrix) {
  const cents = (x: number) => Math.round(x * 100);
  if (
    !Object.values(counts).every((n) => Number.isSafeInteger(n) && n >= 0) ||
    !Object.values(weights).every((n) => Number.isFinite(n) && n >= 0)
  )
    throw new RangeError("Invalid counts or weights");
  const loss = counts.fp * cents(weights.fp) + counts.fn * cents(weights.fn);
  const gain = counts.tp * cents(weights.tp) + counts.tn * cents(weights.tn);
  return {
    net_value_usd: (gain - loss) / 100,
    error_cost_usd: loss / 100,
    breakEvenPrecision: weights.fp + weights.tp ? weights.fp / (weights.fp + weights.tp) : null,
    risk: counts.fp >= 3 ? "PROGRESSIVE_FP_CHURN_RISK" : null,
  };
}
export function kappa({ tp, tn, fp, fn }: Matrix) {
  const n = tp + tn + fp + fn;
  const expected = (tp + fp) * (tp + fn) + (tn + fn) * (tn + fp);
  return n * n === expected ? null : ((tp + tn) * n - expected) / (n * n - expected);
}
export function correctedPassRate(observed: number, tpr: number, tnr: number) {
  const j = tpr + tnr - 1;
  if (j <= 0.05 + Number.EPSILON) return null;
  return Math.min(1, Math.max(0, (observed + tnr - 1) / j));
}
export type RatedTrace = { human: boolean; peer: boolean | null; judge: boolean; real: boolean };
function matrix(rows: RatedTrace[], against: "peer" | "judge") {
  const m = { tp: 0, tn: 0, fp: 0, fn: 0 };
  for (const row of rows)
    if (row[against] !== null) m[row.human ? (row[against] ? "tp" : "fn") : row[against] ? "fp" : "tn"]++;
  return m;
}
export function calibrate(rows: RatedTrace[], observed: number | null) {
  if (observed != null && !(observed >= 0 && observed <= 1)) throw new RangeError("Invalid observed rate");
  const counts = matrix(rows, "judge"),
    peers = matrix(rows, "peer");
  const { tp, tn, fp, fn } = counts;
  const tpr = tp + fn ? tp / (tp + fn) : null,
    tnr = tn + fp ? tn / (tn + fp) : null;
  const j = tpr == null || tnr == null ? null : tpr + tnr - 1;
  const cohen_kappa = kappa(peers);
  const real_trace_ratio = rows.length ? rows.filter((r) => r.real).length / rows.length : 0;
  const theta_hat =
    observed == null || tpr == null || tnr == null ? null : correctedPassRate(observed, tpr, tnr);
  const status =
    rows.length && real_trace_ratio < 0.8
      ? "rejected_synthetic_trap"
      : j === null || cohen_kappa === null || theta_hat == null
        ? "uncalibrated"
        : cohen_kappa >= 0.6 && j >= 0.2 - Number.EPSILON
          ? "trusted"
          : "drifted";
  // Resample paired held-out decisions. Never count a second annotation as another trial.
  const samples: number[] = [];
  if (theta_hat != null && observed != null) {
    let seed = 20260401;
    for (let b = 0; b < 1000; b++) {
      let pos = 0,
        neg = 0,
        hit = 0,
        rejected = 0;
      for (let i = 0; i < rows.length; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const r = rows[Math.floor((seed / 4294967296) * rows.length)]!;
        if (r.human) {
          pos++;
          if (r.judge) hit++;
        } else {
          neg++;
          if (!r.judge) rejected++;
        }
      }
      const estimate = pos && neg ? correctedPassRate(observed, hit / pos, rejected / neg) : null;
      if (estimate !== null) samples.push(estimate);
    }
    samples.sort((a, b) => a - b);
  }
  return {
    counts,
    peers,
    tpr,
    tnr,
    j,
    cohen_kappa,
    real_trace_ratio,
    theta_hat,
    status,
    observed,
    ci95: samples.length
      ? [samples[Math.floor(0.025 * samples.length)], samples[Math.floor(0.975 * samples.length)]]
      : null,
  };
}
