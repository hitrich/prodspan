// Pure rules shared by the diagnostic, the experiment recorder and the expert.
// Unobserved denominators are null. A measured zero is a real observation.
export const TRACTION_DIAGNOSES = [
  "no_pmf_value",
  "broken_usability",
  "viability_margin_bleed",
  "hidden_pmf_zero_distribution",
  "incumbent_squeezed",
] as const;
export type TractionDiagnosis = (typeof TRACTION_DIAGNOSES)[number];
export const PIVOT_PATHS = ["icp_pivot", "wedge_workflow_pivot", "pricing_distribution_pivot"] as const;
export type PivotPath = (typeof PIVOT_PATHS)[number];
export interface TractionTelemetrySnapshot {
  weeklyUniqueVisitors: number | null;
  weeklySignups: number | null;
  activatedUsers90d: number | null;
  activeCohortN?: number | null;
  landingToSignupPct: number | null;
  signupToAhaPct: number | null;
  rageClickRatePct: number | null;
  onboardingDropoffPct?: number | null;
  p95LatencyMs?: number | null;
  d30RetentionPct: number | null;
  m3CohortRetentionPct: number | null;
  m3CohortSize?: number | null;
  powerSubcohortSize: number | null;
  powerSubcohortM3RetentionPct: number | null;
  aiGrossMarginPct: number | null;
  p90WhaleGrossMarginPct: number | null;
  cacPaybackMonths: number | null;
  competitorChurnSharePct: number | null;
  verifiedIcpThreatDiffCount: number | null;
}
export type Telemetry = Partial<TractionTelemetrySnapshot>;
export type TractionVerdict = {
  diagnosis: TractionDiagnosis | null;
  recommended_path: PivotPath | null;
  confidence: "high" | "medium" | "insufficient_sample";
  stopDoingImmediately: string;
  primaryDirective: string;
};
const atLeast = (value: number | null | undefined, target: number) => value != null && value >= target;
const below = (value: number | null | undefined, target: number) => value != null && value < target;
export function classifyTractionFailure(t: Telemetry): TractionVerdict {
  const retained =
    atLeast(t.m3CohortRetentionPct, 50) &&
    atLeast(t.m3CohortSize ?? t.activatedUsers90d ?? t.activeCohortN, 10);
  const power = atLeast(t.powerSubcohortM3RetentionPct, 55) && atLeast(t.powerSubcohortSize, 10);
  const limited = below(t.weeklySignups, 25) || below(t.activeCohortN, 100);
  const marginPressure =
    below(t.aiGrossMarginPct, 50) || below(t.p90WhaleGrossMarginPct, 0) || (t.cacPaybackMonths ?? 0) > 18;
  if (
    limited &&
    (retained || power) &&
    (t.aiGrossMarginPct == null || t.aiGrossMarginPct >= 55) &&
    !marginPressure
  )
    return {
      diagnosis: "hidden_pmf_zero_distribution",
      recommended_path: "pricing_distribution_pivot",
      confidence:
        atLeast(t.activatedUsers90d ?? t.activeCohortN, 25) && t.aiGrossMarginPct != null ? "high" : "medium",
      stopDoingImmediately: "Keep the core product intact.",
      primaryDirective:
        "Freeze feature work for 30 days. Reach more buyers who resemble the accounts that stayed.",
    };
  if (atLeast(t.m3CohortRetentionPct, 30) && marginPressure)
    return {
      diagnosis: "viability_margin_bleed",
      recommended_path: "pricing_distribution_pivot",
      confidence: "high",
      stopDoingImmediately: "Pause unprofitable acquisition.",
      primaryDirective:
        "Test usage credits, caching or a higher price. Aim for acquisition payback within six months.",
    };
  if (atLeast(t.competitorChurnSharePct, 30) && atLeast(t.verifiedIcpThreatDiffCount, 1))
    return {
      diagnosis: "incumbent_squeezed",
      recommended_path: "wedge_workflow_pivot",
      confidence: "high",
      stopDoingImmediately: "Stop matching bundled features.",
      primaryDirective:
        "Isolate the workflow customers still do by hand. Test a narrower offer with buyers a competitor overlooks.",
    };
  if (
    atLeast(t.landingToSignupPct, 6) &&
    below(t.signupToAhaPct, 15) &&
    (atLeast(t.rageClickRatePct, 8) || atLeast(t.onboardingDropoffPct, 75)) &&
    atLeast(t.d30RetentionPct, 35)
  )
    return {
      diagnosis: "broken_usability",
      recommended_path: "wedge_workflow_pivot",
      confidence: atLeast(t.weeklySignups, 30) ? "high" : "medium",
      stopDoingImmediately: "Keep the same audience.",
      primaryDirective:
        "Spend seven days repairing onboarding. Measure activation again on day 14 before changing the product.",
    };
  if (
    atLeast(t.activatedUsers90d, 100) &&
    atLeast(t.signupToAhaPct, 20) &&
    below(t.m3CohortRetentionPct, 15) &&
    !atLeast(t.powerSubcohortM3RetentionPct, 35)
  )
    return {
      diagnosis: "no_pmf_value",
      recommended_path: "icp_pivot",
      confidence: "high",
      stopDoingImmediately: "Pause ad spend and clip bounties.",
      primaryDirective:
        "People activate, then leave. Test a different buyer or a narrower workflow before writing more code.",
    };
  return {
    diagnosis: null,
    recommended_path: null,
    confidence: "insufficient_sample",
    stopDoingImmediately: "Keep gathering evidence.",
    primaryDirective:
      "No failure pattern is established. Check signups, activation, retention and margin before committing to a change.",
  };
}
export type PivotCohort = { segment: string; accounts: number; retained: number; m3: number };
export type PivotEvidence = {
  cohorts: PivotCohort[];
  medianM3: number | null;
  workarounds: { text: string; sourceId: string; kind: string }[];
  intersections: { id: string; title: string; similarity: number; citations: number }[];
};
export const experiments = {
  icp_pivot: {
    title: "Change the buyer",
    method: "Contact 50 buyers with a dedicated landing page and offer a paid pilot.",
    pass: "Book 6 qualified calls and secure 3 paid commitments at $300/month or more from 50 buyers.",
    kill: "Stop after 50 buyers if fewer than 2 take a call or nobody commits.",
    fields: [
      ["buyers", "Buyers contacted", 50],
      ["calls", "Qualified calls", 6],
      ["pilots", "Paid commitments at $300+/mo", 3],
    ],
  },
  wedge_workflow_pivot: {
    title: "Narrow the workflow",
    method: "Deliver the task by hand and show the result in 15 short demos over 10 days.",
    pass: "Reach 50,000 organic views, 2% clicks, 12% signups and 15 paid preorders at $29.",
    kill: "Stop at 50,000 views if clicks fall below 0.6% or fewer than 3 people preorder.",
    fields: [
      ["views", "Organic views", 50000],
      ["visits", "Landing visits", 1000],
      ["signups", "Waitlist signups", 120],
      ["orders", "Paid preorders at $29", 15],
    ],
  },
  pricing_distribution_pivot: {
    title: "Change distribution",
    method:
      "Publish a self-hosted trial with a paid team option. Reach buyers through developer communities.",
    pass: "Earn 300 GitHub stars, 80 active installs and 5 inquiries about the paid team plan.",
    kill: "Stop at day 14 if fewer than 25 installs remain active.",
    fields: [
      ["stars", "GitHub stars", 300],
      ["installs", "Active installs", 80],
      ["inquiries", "Paid team inquiries", 5],
    ],
  },
} as const;
export type SmokeActuals = Record<string, number>;
export type SmokeVerdict = "pass" | "kill" | "inconclusive" | "incomplete";
export function smokeTargets(path: PivotPath, actuals: SmokeActuals = {}) {
  return experiments[path].fields.map(([key, label, goal]) => {
    let target: number = goal;
    if (key === "visits") target = Math.max(goal, Math.ceil((actuals.views ?? 0) / 50));
    if (key === "signups") target = Math.max(goal, Math.ceil(((actuals.visits ?? 0) * 3) / 25));
    return { key, label, target };
  });
}
export function validateSmokeActuals(path: PivotPath, actuals: SmokeActuals) {
  const fields = smokeTargets(path, actuals);
  for (const [key, value] of Object.entries(actuals)) {
    if (!fields.some((f) => f.key === key) || !Number.isSafeInteger(value) || value < 0)
      return "Use whole, non-negative counts for the chosen test.";
  }
  if (path !== "pricing_distribution_pivot") {
    for (const [index, field] of fields.entries()) {
      const previous = fields[index - 1];
      if (previous && (actuals[field.key] ?? 0) > (actuals[previous.key] ?? 0))
        return field.label + " cannot exceed " + previous.label.toLowerCase() + ".";
    }
  }
  return null;
}
export function smokeVerdict(path: PivotPath, actuals: SmokeActuals): SmokeVerdict {
  const fields = smokeTargets(path, actuals);
  if (validateSmokeActuals(path, actuals) || fields.some((f) => actuals[f.key] == null)) return "incomplete";
  if (fields.every((f) => actuals[f.key]! >= f.target)) return "pass";
  if (path === "icp_pivot" && actuals.buyers! >= 50 && (actuals.calls! < 2 || actuals.pilots === 0))
    return "kill";
  if (
    path === "wedge_workflow_pivot" &&
    actuals.views! >= 50000 &&
    (actuals.visits! * 1000 < actuals.views! * 6 || actuals.orders! < 3)
  )
    return "kill";
  if (path === "pricing_distribution_pivot" && actuals.installs! < 25) return "kill";
  return "inconclusive";
}
export const smokeDuration = 14 * 24 * 60 * 60 * 1000;
export type PivotOption = {
  path: PivotPath;
  score: number;
  existing_code_reuse_pct: number;
  demand_evidence_strength: number;
  distribution_feasibility: number;
  method: string;
  pass: string;
  kill: string;
};
// These numbers are planning heuristics, never observed outcomes. The highest
// priority intervention has the strongest direct evidence from the classifier.
export function rankPivotPaths(t: Telemetry, evidence?: Partial<PivotEvidence>): PivotOption[] {
  const finding = classifyTractionFailure(t);
  const demand = Math.round(Math.max(t.m3CohortRetentionPct ?? 0, t.powerSubcohortM3RetentionPct ?? 0));
  const hasBuyer = atLeast(t.powerSubcohortSize, 10);
  const signals = Math.min(5, evidence?.workarounds?.length ?? 0);
  const adjacent = Boolean(evidence?.intersections?.length);
  const estimates: Record<PivotPath, [number, number, number]> = {
    icp_pivot: [80, hasBuyer ? Math.max(demand, 55) : 35, hasBuyer ? 65 : 35],
    wedge_workflow_pivot: [adjacent ? 75 : 55, 30 + signals * 7 + (adjacent ? 15 : 0), adjacent ? 60 : 35],
    pricing_distribution_pivot: [95, demand, atLeast(t.weeklySignups, 25) ? 60 : 45],
  };
  return PIVOT_PATHS.map((path) => {
    const [reuse, pull, reach] = estimates[path];
    const recommended = path === finding.recommended_path;
    const strength = Math.min(100, recommended ? Math.max(90, pull) : pull);
    const feasibility = recommended ? Math.max(85, reach) : reach;
    const score = Math.round((reuse * 25 + strength * 40 + feasibility * 35) / 10) / 10;
    const { method, pass, kill } = experiments[path];
    return {
      path,
      score,
      existing_code_reuse_pct: reuse,
      demand_evidence_strength: strength,
      distribution_feasibility: feasibility,
      method,
      pass,
      kill,
    };
  }).sort((a, b) => b.score - a.score);
}
export type PivotSnapshot = PivotEvidence & {
  snapshot: Telemetry;
  directive: TractionVerdict;
  source: "telemetry" | "demo" | "supplemented";
  supplied?: string[];
  smoke_test?: { path: PivotPath; actuals: SmokeActuals; logged_at?: string };
  decision_id?: string;
};
export type PivotAnalysis = {
  id: string;
  blueprint_id?: string | null;
  product_weight_pct?: number | null;
  surface_id: string | null;
  title: string;
  traction_diagnosis: TractionDiagnosis;
  hidden_pull_evidence_json: PivotSnapshot;
  pivot_options_json: PivotOption[];
  recommended_path: PivotPath;
  status: "draft" | "testing_smoke" | "committed" | "abandoned";
  smoke_test_started_at: string | null;
  smoke_test_deadline_at: string | null;
  committed_bet_id: string | null;
  created_at: string;
  updated_at: string;
};
