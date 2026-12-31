import { describe, it, expect } from "vitest";
import {
  marketCitation,
  runAntiGenericUnicornGate,
  uniquePain,
  isRelevantPain,
  type RadarFinding,
  type UnicornCandidateInput,
} from "./radar";

const now = Date.parse("2026-10-24T00:00:00Z");
const example: RadarFinding = {
  sourceKind: "manual_pain_drop",
  sourceUrl: "https://support.operations.example/request/43",
  text: "We needed a second export and four hours to reconcile a single account.",
  manual: true,
  observedAt: "2026-10-12T00:00:00Z",
};
const reports = Array.from({ length: 5 }, (_, i) =>
  marketCitation({
    ...example,
    sourceUrl: "https://" + (i === 4 ? "directory" : "operations") + ".example/report/" + i,
    text: example.text + " Impacted regional team " + i,
  }),
);
const candidate: UnicornCandidateInput = {
  title: "Directory change preview",
  category: "Developer tools",
  problemStatement: "Policy changes lock out active administrators.",
  proposedSolution: "Replay the new policy before cutover.",
  whyNowCatalyst: "June 2026 introduced read-only access to policy maps.",
  whyNowHasDatedStructuralEvent: true,
  asymmetricWedge: "Run a policy simulation locally against the last owner list.",
  incumbentCannibalizationProof: "",
  helmerPowerType: "switching_costs",
  greenwaldBarrier: "demand_side_captivity",
  buyerBudgetLine: "$60,000 a year for cutover support",
  estimatedAcvUsd: 5000,
  addressableAccountsCount: 24000,
  expansionMultiplierNrr: 1.1,
  grossMarginEstimatePct: 72,
  painCitations: reports,
  categorySaturationLevel: "fragmented_legacy",
  requiresEnterpriseFieldSalesForFirst100: false,
  hasOrganicVisualOrShareableOutput: false,
  hasReachableNicheCommunities: true,
  estimatedCacPaybackMonths: 5,
  singlePlatformDependencyRisk: false,
};
const review = (patch: Partial<UnicornCandidateInput> = {}) =>
  runAntiGenericUnicornGate({ ...candidate, ...patch }, now);

// Spec 20 §7. Use an opt-in isolated run so unrelated CI test workers do
// not become part of the latency assertion. Excludes network and ingestion.
it.runIf(process.env.PRODSPAN_RADAR_BENCHMARK === "true")(
  "evaluates normal and maximum-size candidates under 15 ms p95",
  () => {
    const large = {
      ...candidate,
      problemStatement: "User rights after a directory change. ".repeat(80).slice(0, 2400),
      proposedSolution: "Replay permission changes locally. ".repeat(80).slice(0, 2400),
      painCitations: Array.from({ length: 100 }, (_, n) =>
        marketCitation({
          ...example,
          sourceUrl: "https://operations" + (n % 5) + ".example/report/" + n,
          text: ("Migration " + n + ". " + example.text.repeat(7)).slice(0, 400),
        }),
      ),
    };
    for (const input of [candidate, large]) {
      for (let n = 0; n < 200; n++) runAntiGenericUnicornGate(input, now);
      const samples: number[] = [];
      let successes = 0;
      for (let n = 0; n < 2000; n++) {
        const start = performance.now();
        const result = runAntiGenericUnicornGate(input, now);
        samples.push(performance.now() - start);
        if (result.passed && result.distinctPainCount === input.painCitations.length) successes++;
      }
      samples.sort((a, b) => a - b);
      const percentile = (p: number) => samples[Math.ceil(samples.length * p) - 1]!;
      console.info(
        JSON.stringify({
          benchmark: "AntiGenericUnicornGate",
          citations: input.painCitations.length,
          count: samples.length,
          p50_ms: percentile(0.5),
          p95_ms: percentile(0.95),
          p99_ms: percentile(0.99),
        }),
      );
      expect(successes).toBe(samples.length);
      expect(percentile(0.95)).toBeLessThan(15);
    }
  },
  30000,
);

describe("Market evidence and opportunity checks", () => {
  it("shortlists independent reports and computes product, reach and ceiling without a model", () => {
    expect(review()).toMatchObject({
      status: "shortlisted",
      distinctPainCount: 5,
      distinctOriginDomains: 2,
      unicornCeilingScore: 80,
      distributionFeasibilityScore: 89,
      productWeightPct: 65,
      distributionWeightPct: 35,
    });
  });
  it("collapses mirrored threads, GitHub repository issues and repeated excerpts", () => {
    const rows = [
      "https://github.com/owner/project/issues/4?ref=foo",
      "https://github.com/owner/project/issues/8#note",
      "https://api.github.com/repos/owner/project/issues/9",
      "https://github.com/other/repo/issues/4",
    ].map((sourceUrl, i) =>
      marketCitation({
        ...example,
        sourceUrl,
        sourceKind: "github_pain_issue",
        text: "A required operation fails for this account " + i,
      }),
    );
    const unique = uniquePain([...rows, marketCitation({ ...example, text: rows[3]!.excerptRedacted })]);
    expect(unique).toHaveLength(2);
    expect(unique[0]?.additionalExcerpts).toHaveLength(2);
    expect(unique[0]?.citationId).toMatch(/^ev_mkt_[a-z0-9]{8,24}$/);
    expect(
      uniquePain(
        [
          "https://old.reddit.com/r/tools/comments/abcd/title/reply",
          "https://reddit.com/r/other/comments/abcd/other",
        ].map((sourceUrl, i) => marketCitation({ ...example, sourceUrl, text: example.text + i })),
      ),
    ).toHaveLength(1);
  });
  it("blocks even a low penalty when a mandatory factor is missing", () => {
    for (const patch of [
      { whyNowHasDatedStructuralEvent: false },
      { catalystDate: "2024-10-23" },
      { catalystDate: "2026-10-25" },
      { helmerPowerType: null },
      { buyerBudgetLine: "" },
      { painCitations: reports.map((c) => ({ ...c, sourceDomain: "one.example" })) },
    ]) {
      const result = review(patch);
      expect(result.genericityRejectionScore).toBeLessThan(40);
      expect(result.passed).toBe(false);
    }
  });
  it("rejects stale evidence, duplicate keys, future observations and malformed citations", () => {
    for (const painCitations of [
      reports.map((c) => ({ ...c, observedAt: "2025-01-01" })),
      reports.map((c) => ({ ...c, canonicalOriginKey: "one" })),
      reports.map((c) => ({ ...c, observedAt: "2026-10-26" })),
      reports.map((c) => ({ ...c, citationId: "invalid" })),
    ])
      expect(review({ painCitations }).passed).toBe(false);
  });
  it("explains a generic wrapper even with a full citation set", () => {
    expect(review({ title: "AI PDF Summarizer and assistant for students" })).toMatchObject({
      status: "rejected_generic",
      genericityRejectionScore: 45,
      rejectionReasons: [{ code: "SLOP_AI_WRAPPER" }],
    });
    const reasons = review({
      title: "AI PDF Summarizer",
      painCitations: reports.slice(0, 3),
    }).rejectionReasons.map((r) => r.code);
    expect(reasons).toContain("INSUFFICIENT_PAIN_EVIDENCE_DOM_INV_16");
    expect(
      review({
        categorySaturationLevel: "hyper_commoditized",
        helmerPowerType: "counter_positioning",
        incumbentCannibalizationProof: "The provider would have to lose all its integration seat revenue.",
      }),
    ).toMatchObject({ passed: true, counterPositioningOverrideApplied: true, genericityRejectionScore: 15 });
  });
  it("filters weak reports before they count toward a decision", () => {
    const relevant = (patch: Partial<RadarFinding>) => isRelevantPain({ ...example, ...patch });
    expect(relevant({ sourceKind: "github_pain_issue", state: "open", ageDays: 59, reactions: 500 })).toBe(
      false,
    );
    expect(
      relevant({ sourceKind: "github_pain_issue", state: "open", ageDays: 60, workaroundComments: 25 }),
    ).toBe(true);
    expect(
      relevant({
        sourceKind: "community_pain_thread",
        engagementCount: 20,
        text: "I would pay for a reliable identity reconciliation tool.",
      }),
    ).toBe(true);
    expect(relevant({ sourceKind: "marketplace_low_star", reviews: 500, rating: 2 })).toBe(true);
    expect(relevant({ sourceKind: "marketplace_low_star", reviews: 500, rating: 3 })).toBe(false);
    expect(relevant({ sourceKind: "incumbent_pricing_backlash", priceDeltaPct: 20 })).toBe(true);
    expect(relevant({ sourceKind: "platform_inflection_catalyst", deadlineMonths: 11 })).toBe(true);
    expect(
      relevant({
        sourceKind: "human_ops_glue_job",
        text: "Reconcile two reports every week. Salary $78,000 annually.",
      }),
    ).toBe(true);
    expect(relevant({ manual: true })).toBe(true);
  });
});
