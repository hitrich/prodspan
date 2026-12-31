import { it, expect } from "vitest";
import {
  classifyTractionFailure,
  rankPivotPaths,
  smokeVerdict,
  smokeTargets,
  validateSmokeActuals,
} from "./pivot";
const t = { weeklySignups: 14, activatedUsers90d: 38, m3CohortRetentionPct: 54, aiGrossMarginPct: 71 };
it("Protects a small retained core before suggesting a new buyer", () => {
  expect(classifyTractionFailure(t)).toMatchObject({
    diagnosis: "hidden_pmf_zero_distribution",
    recommended_path: "pricing_distribution_pivot",
  });
  expect(classifyTractionFailure({ ...t, activatedUsers90d: 9 }).diagnosis).toBeNull();
  expect(
    classifyTractionFailure({
      ...t,
      activatedUsers90d: 9,
      powerSubcohortSize: 10,
      powerSubcohortM3RetentionPct: 55,
    }).diagnosis,
  ).toBe("hidden_pmf_zero_distribution");
  expect(classifyTractionFailure({ ...t, aiGrossMarginPct: 49 }).diagnosis).toBe("viability_margin_bleed");
  expect(classifyTractionFailure({ ...t, cacPaybackMonths: 19 }).diagnosis).toBe("viability_margin_bleed");
});
it("Requires affirmative evidence for all failure modes and never infers zero demand from missing data", () => {
  expect(classifyTractionFailure({}).diagnosis).toBeNull();
  expect(classifyTractionFailure({ activatedUsers90d: 200 }).diagnosis).toBeNull();
  const value = { activatedUsers90d: 100, signupToAhaPct: 20, m3CohortRetentionPct: 14.99 };
  expect(classifyTractionFailure(value).diagnosis).toBe("no_pmf_value");
  expect(classifyTractionFailure({ ...value, powerSubcohortM3RetentionPct: 35 }).diagnosis).toBeNull();
  const broken = { landingToSignupPct: 6, signupToAhaPct: 14, rageClickRatePct: 8, d30RetentionPct: 35 };
  expect(classifyTractionFailure(broken).diagnosis).toBe("broken_usability");
  expect(classifyTractionFailure({ ...broken, d30RetentionPct: 34 }).diagnosis).toBeNull();
  expect(
    classifyTractionFailure({ competitorChurnSharePct: 30, verifiedIcpThreatDiffCount: 1 }).diagnosis,
  ).toBe("incumbent_squeezed");
  expect(
    classifyTractionFailure({ competitorChurnSharePct: 30, verifiedIcpThreatDiffCount: 0 }).diagnosis,
  ).toBeNull();
});
it("Ranks exactly three distinct paths with the specified 25/40/35 weights", () => {
  const plans = rankPivotPaths(t);
  expect(new Set(plans.map((p) => p.path)).size).toBe(3);
  expect(plans[0]?.path).toBe("pricing_distribution_pivot");
  plans.forEach((p, i) => {
    expect(p.score).toBeGreaterThanOrEqual(plans[i + 1]?.score ?? 0);
    expect(
      Math.abs(
        p.score -
          (0.25 * p.existing_code_reuse_pct +
            0.4 * p.demand_evidence_strength +
            0.35 * p.distribution_feasibility),
      ),
    ).toBeLessThan(0.051);
  });
});
it("Tracks real denominators, preserves zero and rejects invalid counts", () => {
  const path = "wedge_workflow_pivot";
  const actuals = { views: 50000, visits: 1000, signups: 120, orders: 15 };
  expect(smokeVerdict(path, actuals)).toBe("pass");
  expect(smokeVerdict(path, { ...actuals, views: 50001 })).toBe("inconclusive");
  expect(smokeTargets(path, { ...actuals, visits: 2000 })[2]?.target).toBe(240);
  expect(smokeVerdict(path, { ...actuals, orders: 0 })).toBe("kill");
  expect(smokeVerdict(path, {})).toBe("incomplete");
  expect(validateSmokeActuals(path, { ...actuals, orders: 124 })).toBeTruthy();
  expect(smokeVerdict("icp_pivot", { buyers: 50, calls: 6, pilots: 3 })).toBe("pass");
  expect(smokeVerdict("icp_pivot", { buyers: 50, calls: 3, pilots: 0 })).toBe("kill");
  expect(smokeVerdict("pricing_distribution_pivot", { stars: 300, installs: 80, inquiries: 5 })).toBe("pass");
});
