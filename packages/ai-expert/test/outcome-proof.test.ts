import { expect, test } from "vitest";
import { outcomeProof } from "../src/outcome-proof.js";

const goal = { checkpoint_days: 30, metric_slug: "weekly-active-teams", baseline: 1240, target: 1360 };
const row = {
  checkpoint_days: 30,
  evaluated_at: "2026-05-01T00:00:00Z",
  verdict: "flat_missed",
  target_value: 1360,
  actual_value: 1246,
};
const bet = {
  title: "Preview workspace imports",
  shipped_at: "2026-04-01T00:00:00Z",
  success_criteria: [goal],
  outcome_ledger: [row],
};

test("a legacy checkpoint binds three figures to one day, metric and bet", () => {
  const facts = outcomeProof(bet);
  expect(facts.map((item) => [item.label, item.value])).toEqual([
    ["d30_baseline", 1240],
    ["d30_target", 1360],
    ["d30_actual", 1246],
  ]);
  expect(facts.every((item) => item.entity === bet.title && item.dimension === "weekly_active_teams")).toBe(
    true,
  );
});

test("omit incomplete, ambiguous and contradictory readings", () => {
  for (const patch of [
    { success_criteria: [goal, goal] },
    { outcome_ledger: [row, row] },
    { outcome_ledger: [{ ...row, actual_value: null }] },
    { outcome_ledger: [{ ...row, actual_value: 1600 }] },
    { outcome_ledger: [{ ...row, target_value: 100 }] },
    { outcome_ledger: [{ ...row, metric_slug: "conversion_rate" }] },
    { outcome_ledger: [{ ...row, verdict: "insufficient_data" }] },
  ])
    expect(outcomeProof({ ...bet, ...patch })).toEqual([]);
});

test("the outcome worker's per-goal result needs a measured sample and a single goal", () => {
  const result = { ...row, ...goal, samples: 30, verdict: "missed" };
  const checkpoint = { ...row, verdict: "missed", epistemic_class: "deterministic_computation" };
  const proof = (...results: (typeof result)[]) =>
    outcomeProof({ ...bet, outcome_ledger: [{ ...checkpoint, results }] });
  expect(proof(result)).toHaveLength(3);
  expect(proof(result, result)).toEqual([]);
  expect(proof({ ...result, samples: 0 })).toEqual([]);
});
