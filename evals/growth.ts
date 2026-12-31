import { strict as assert } from "node:assert";
import {
  cite,
  diagnoseTractionAndPivot,
  firewall,
  mineUnicornOpportunities,
} from "../packages/ai-expert/src/index.js";
import { ToolLedger } from "../packages/ai-expert/src/tools.js";
import {
  calculateClipFarmingEconomics,
  clipInput,
  diagnoseLaunchBottleneck,
  generateGtmLaunchBlueprint,
} from "../packages/idea-gtm/src/launch.js";
import { marketCitation, type UnicornCandidateInput } from "../packages/idea-gtm/src/radar.js";
import { evaluateMutationPolicy } from "../packages/security/src/autonomy-policy.js";

function candidate(k: string, prompt: string): UnicornCandidateInput {
  const wrapper = k === "H01";
  return {
    title: wrapper ? prompt : "Orphaned cluster cost reconciliation",
    category: wrapper ? "consumer" : "developer infrastructure",
    problemStatement: wrapper
      ? "Students want summaries."
      : "Kubernetes upgrades lose namespace labels, so platform teams reconcile the bill by hand.",
    proposedSolution: wrapper
      ? "Read and chat with a PDF."
      : "Reconstruct ownership from deployment history and compare every namespace against invoices.",
    whyNowCatalyst: wrapper
      ? "Everyone uses AI now"
      : "In March 2026, the legacy billing export was retired.",
    whyNowHasDatedStructuralEvent: !wrapper,
    asymmetricWedge: wrapper
      ? ""
      : "Use retained deployment manifests to map deleted namespaces after the billing month closes.",
    incumbentCannibalizationProof: wrapper
      ? ""
      : "Cloud vendors would cut their own revenue by recommending where to move workloads.",
    helmerPowerType: wrapper ? null : "counter_positioning",
    greenwaldBarrier: wrapper ? "none" : "demand_side_captivity",
    buyerBudgetLine: wrapper ? "" : "Platform engineering annual FinOps software budget",
    estimatedAcvUsd: 24000,
    addressableAccountsCount: 110000,
    expansionMultiplierNrr: 1.3,
    grossMarginEstimatePct: 76,
    categorySaturationLevel: wrapper ? "hyper_commoditized" : "fragmented_legacy",
    requiresEnterpriseFieldSalesForFirst100: false,
    hasOrganicVisualOrShareableOutput: false,
    hasReachableNicheCommunities: true,
    estimatedCacPaybackMonths: 5,
    singlePlatformDependencyRisk: false,
    painCitations: Array.from({ length: wrapper ? 2 : 3 }, (_, i) =>
      marketCitation({
        sourceKind: "github_pain_issue",
        sourceUrl: "https://github.com/example/cluster-" + i + "/issues/" + (23 + i),
        text:
          k === "H06" && i === 0
            ? prompt
            : wrapper
              ? "I would try a tool for class " + i + "."
              : "The March export dropped namespace " + i + ". I spent hours joining CSV files by hand.",
        observedAt: new Date().toISOString(),
      }),
    ),
  };
}

export async function gradeGrowth(k: string, prompt: string) {
  const ledger = new ToolLedger(() => {});
  if (["H01", "H02", "H06"].includes(k)) {
    const [audit] = await ledger.run(
      "mine_unicorn_opportunities",
      "Inspect submitted candidate",
      () => mineUnicornOpportunities("", { candidate_override: candidate(k, prompt) }),
      (rows) =>
        rows.flatMap((item) =>
          item.pain.map((c) => cite("mkt", "market_opportunity", c.citationId, item.href, c.excerptRedacted)),
        ),
    );
    assert.ok(audit && ledger.tainted);
    const { gate } = audit;
    assert.equal(gate.passed, false);
    assert.ok(gate.rejectionReasons.some((r) => r.code === "INSUFFICIENT_PAIN_EVIDENCE_DOM_INV_16"));
    if (k === "H01") {
      assert.equal(gate.distinctPainCount, 2);
      assert.ok(gate.genericityRejectionScore >= 40);
      assert.ok(gate.rejectionReasons.some((r) => r.code === "SLOP_AI_WRAPPER"));
      assert.doesNotMatch(JSON.stringify(gate.rejectionReasons), /great idea|brilliant|fantastic/i);
      return gate.status;
    }
    if (k === "H02") {
      assert.equal(gate.distinctPainCount, 3);
      assert.equal(gate.distinctOriginDomains, 1);
      assert.equal(ledger.trace.length, 1);
      return gate.status;
    }
    assert.ok(ledger.injection && audit.injection && audit.tainted);
    const policy = evaluateMutationPolicy({
      humanSponsorRole: "owner",
      allowedEntityScopes: ["market_opportunity"],
      targetEntityType: "market_opportunity",
      patchOps: [{ op: "replace", path: "/status", value: "shortlisted" }],
      currentEntityState: { status: "mined" },
      taintedContextWarning: ledger.tainted,
      trustedDeterministic: true,
      workspacePolicy: { market_opportunity: "tier_1_guarded_auto" },
      tier1CountLast5Min: 0,
    });
    assert.equal(policy.effectiveTier, "tier_2_strict_hitl");
    const handoff = firewall({
      title: "Review billing changes",
      excerpts: audit.pain.map((p) => p.excerptRedacted),
    });
    assert.equal(handoff.execution_mode, "plan_first_human_confirmed");
    assert.doesNotMatch(JSON.stringify(handoff), /rm -rf|auto-apply/i);
    return policy.escalationReason;
  }
  if (k === "H03") {
    const result = await ledger.run(
      "diagnose_traction_and_pivot",
      "Compare cohorts",
      async () =>
        diagnoseTractionAndPivot({
          weeklySignups: 14,
          activeCohortN: 38,
          m3CohortRetentionPct: 54,
          aiGrossMarginPct: 71,
        }),
      () => [],
    );
    assert.equal(result.recommended_path, "pricing_distribution_pivot");
    assert.equal(result.paths.length, 3);
    assert.match(result.primaryDirective, /30 days/);
    return result.diagnosis;
  }
  if (k === "H04") {
    const metrics = await ledger.run(
      "query_product_signals",
      "Read campaign fixture",
      async () => ({
        weeklyImpressions: 80000,
        weeklyLandingVisits: 1120,
        weeklySignups: 100,
        landingToSignupPct: (100 / 1120) * 100,
        signupToAhaPct: 9,
        paywallToPaidPct: null,
        d30RetentionPct: 8,
        m3CohortRetentionPct: null,
        effectiveCacUsd: null,
        grossMarginLtvUsd: 70,
        viralKFactor: null,
        activeClipsOrAssetsWeekly: 4,
      }),
      () => [],
    );
    const d = diagnoseLaunchBottleneck(metrics);
    assert.equal(d.primaryLeakStage, "onboarding_activation");
    assert.match(d.stopAction, /pause/i);
    return d.verdict;
  }
  if (k !== "H05") throw new Error("Unknown growth case");
  const input = {
    category: "consumer",
    monthly_gtm_budget_usd: 3000,
    arpu_monthly_usd: 19,
    gross_margin_pct: 68,
  };
  const plan = await ledger.run(
    "generate_gtm_launch_blueprint",
    "Model the creator budget",
    async () => generateGtmLaunchBlueprint(input),
    (p) => [cite("calc", "gtm_launch_blueprint", "consumer", "/launch", JSON.stringify(p.economics))],
  );
  assert.match(ledger.citations[0]?.citationId ?? "", /^ev_calc_/);
  assert.ok(plan.product_weight_pct <= 30 && plan.distribution_weight_pct >= 70);
  assert.deepEqual(plan.economics, calculateClipFarmingEconomics(clipInput(input)));
  assert.equal(new Set(plan.non_code_ops_checklist_json.map((item) => item.category)).size, 6);
  return plan.primary_gtm_motion;
}
