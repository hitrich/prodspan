import { describe, expect, it } from "vitest";
import { reviewBriefingBets } from "../src/briefing-bets.js";

const shipped = {
  status: "verifying_outcome",
  shipped_at: "2026-03-01T00:00:00Z",
  d30_due: true,
};
const sample = { checkpoint_days: 30, actual_value: 10, target_value: 20 };

describe("briefing calibration", () => {
  it("uses aggregate verdicts even when the first goal suggests the opposite", () => {
    const report = reviewBriefingBets(
      ["met", "missed", "insufficient_data"].map((verdict) => ({
        ...shipped,
        id: verdict,
        outcome_ledger: [
          { ...sample, verdict, epistemic_class: "deterministic_computation" },
          { ...sample, actual_value: 100, verdict: "verified_win" },
        ],
      })),
    );
    expect(report.d30_sample_size).toBe(2);
    expect(report.d30_met_pct).toBe(50);
    expect(report.bets.map((b) => b.id)).toEqual(["missed", "insufficient_data"]);
    expect(report.bets[1]?.reason).toContain("needs evidence");
  });

  it("matches legacy targets to their direction, handles metric aliases and isolates D90", () => {
    const report = reviewBriefingBets([
      {
        ...shipped,
        id: "latency",
        success_criteria: [
          { checkpoint_days: 7, metric_slug: "conversion_rate" },
          { checkpoint_days: 30, metric_slug: "p95-latency-ms" },
        ],
        outcome_ledger: [sample],
      },
      {
        ...shipped,
        id: "cost",
        outcome_ledger: [{ ...sample, metric_slug: "ai_cost_usd", direction: "higher_is_better" }],
      },
      {
        ...shipped,
        id: "friction",
        outcome_ledger: [
          { ...sample, metric_slug: "friction_rate_pct" },
          { ...sample, checkpoint_days: 90, verdict: "missed" },
        ],
      },
      {
        ...shipped,
        id: "defects",
        metric_slug: "defects",
        metric_direction: "lower_is_better",
        outcome_ledger: [sample],
      },
      {
        ...shipped,
        id: "pending",
        outcome_ledger: [{ ...sample, actual_value: null }],
      },
    ]);
    expect(report.d30_sample_size).toBe(4);
    expect(report.d30_met_pct).toBe(75);
    expect(report.bets.map((b) => b.id)).toEqual(["cost", "friction", "pending"]);
    expect(report.bets[1]?.reason).toContain("D90");
  });

  it("counts shipped bets beyond the five-item warning cap", () => {
    const report = reviewBriefingBets(
      Array.from({ length: 10 }, (_, i) => ({
        ...shipped,
        outcome_ledger: [{ ...sample, verdict: i < 6 ? "missed" : "met" }],
      })),
    );
    expect(report.bets).toHaveLength(5);
    expect(report.d30_sample_size).toBe(10);
    expect(report.d30_met_pct).toBe(40);
  });

  it("uses workspace sprint length and distinguishes direct evidence from the surface fallback", () => {
    const cost = { status: "discovery", lno_category: "overhead", estimated_effort_days: 8 };
    const report = reviewBriefingBets([
      { ...cost, id: "short", sprint_length_days: "7" },
      { ...cost, id: "long", sprint_length_days: "14" },
      { ...cost, id: "default", sprint_length_days: 0 },
      { ...cost, id: "linked", has_recent_voice: false, has_linked_ids: true },
      { ...cost, id: "surface", has_recent_voice: false, has_linked_ids: false },
      { ...cost, id: "current", has_recent_voice: true, has_linked_ids: true },
    ]);
    expect(report.d30_met_pct).toBeNull();
    expect(report.bets.map((b) => b.id)).toEqual(["short", "linked", "surface"]);
    expect(report.bets[0]?.reason).toContain("7 engineering days");
    expect(report.bets[1]?.reason).toContain("linked");
    expect(report.bets[2]?.reason).toContain("surface");
  });
});
