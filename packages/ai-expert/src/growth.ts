import { type PoolClient, withWorkspace } from "@prodspan/db";
import {
  categoryNames,
  channelName,
  generateGtmLaunchBlueprint,
  type LaunchInput,
  launchCategory,
  type TargetType,
} from "@prodspan/idea-gtm/launch";
import {
  classifyTractionFailure,
  type PivotAnalysis,
  type PivotEvidence,
  rankPivotPaths,
  type Telemetry,
} from "@prodspan/idea-gtm/pivot";
import {
  type PainSourceKind,
  runAntiGenericUnicornGate,
  type UnicornCandidateInput,
  uniquePain,
} from "@prodspan/idea-gtm/radar";
import { cite } from "./grounding/citation-verifier.js";
import { injected } from "./grounding/injection-guard.js";
import { cleanGrowthText, launches } from "./launch-read.js";
import { type Row, rows } from "./runtime/store.js";
import { GtmLaunchBlueprintCardPayloadSchema, UnicornOpportunityCardPayloadSchema } from "./schemas.js";
import type { ScreenContext, SiteIndexer, ToolLedger } from "./tools.js";

export type GrowthSources = {
  readPull?: (
    db: PoolClient,
    workspace: string,
    surface: string,
  ) => Promise<PivotEvidence & { snapshot: Telemetry }>;
  siteIndexer?: SiteIndexer;
};
type GrowthReply = {
  text: string;
  warning?: "UNTRUSTED_INSTRUCTIONS" | "ZERO_EVIDENCE";
  card: Row & { cardType: string };
};
function abstain(message: string, href: string, label: string, unsafe = false): GrowthReply {
  return {
    text: message,
    warning: unsafe ? "UNTRUSTED_INSTRUCTIONS" : "ZERO_EVIDENCE",
    card: {
      cardType: "abstention_evidence",
      reason: message,
      nextStep: label,
      href,
      sampleSize: 0,
      accounts: 0,
      citationIds: [],
    },
  };
}
type MarketOptions = {
  id?: string | null;
  domain_focus?: string;
  source_kinds?: PainSourceKind[];
  min_pain_count?: number;
  include_rejected_audit?: boolean;
  candidate_override?: UnicornCandidateInput;
};
type MarketRow = {
  id: string;
  title: string;
  icp_profile_json: { candidate?: UnicornCandidateInput; synthetic?: boolean };
  evidence_citations_json: UnicornCandidateInput["painCitations"];
  status: string;
};
export function auditMarketCandidate(candidate: UnicornCandidateInput) {
  const pain = uniquePain(candidate.painCitations);
  return {
    gate: runAntiGenericUnicornGate(candidate),
    pain,
    tainted: pain.length > 0,
    injection:
      pain.some((c) => injected(c.excerptRedacted) || c.additionalExcerpts?.some(injected)) ||
      [
        candidate.title,
        candidate.problemStatement,
        candidate.asymmetricWedge,
        candidate.buyerBudgetLine,
        candidate.whyNowCatalyst,
      ].some(injected),
  };
}
export async function mineUnicornOpportunities(ws: string, o: MarketOptions = {}) {
  const records: MarketRow[] = o.candidate_override
    ? [
        {
          id: "",
          title: o.candidate_override.title,
          icp_profile_json: { candidate: o.candidate_override },
          evidence_citations_json: o.candidate_override.painCitations,
          status: "mined",
        },
      ]
    : await rows<MarketRow>(
        ws,
        `
    SELECT id,title,icp_profile_json,evidence_citations_json,status FROM market_opportunities
     WHERE deleted_at IS NULL AND ($1::uuid IS NULL OR id=$1)
       AND ($2::text IS NULL OR category ILIKE '%'||$2||'%' OR title ILIKE '%'||$2||'%')
       AND ($1::uuid IS NOT NULL OR ($3::boolean AND status='rejected_generic') OR
         (status IN ('shortlisted','promoted_to_bet') AND pain_evidence_count>=$4))
     ORDER BY ((status='rejected_generic')=$3) DESC,unicorn_ceiling_score DESC,id DESC LIMIT 12`,
        [o.id, o.domain_focus, !!o.include_rejected_audit, Math.min(50, Math.max(5, o.min_pain_count ?? 5))],
      );
  return records.flatMap((r) => {
    const saved = r.icp_profile_json?.candidate;
    if (!saved) return [];
    const candidate = { ...saved, title: r.title, painCitations: r.evidence_citations_json };
    const audit = auditMarketCandidate(candidate);
    if (o.source_kinds?.length && !audit.pain.some((c) => o.source_kinds?.includes(c.sourceKind))) return [];
    const href = r.id
      ? "/radar?" + (r.status === "rejected_generic" ? "tab=rejected_generic&" : "") + "opportunityId=" + r.id
      : "/radar";
    const proof = cite(
      "calc",
      "market_opportunity",
      r.id || candidate.title,
      href,
      [candidate.title, audit.gate.status, audit.gate.ceilingDiagnosis, candidate.asymmetricWedge].join(
        " · ",
      ),
      [
        { entity: "Opportunity", label: "sources", unit: "count", value: audit.gate.distinctPainCount },
        { entity: "Opportunity", label: "product", unit: "pct", value: audit.gate.productWeightPct },
        {
          entity: "Opportunity",
          label: "distribution",
          unit: "pct",
          value: audit.gate.distributionWeightPct,
        },
      ],
    );
    return [{ ...audit, id: r.id, href, candidate, synthetic: !!r.icp_profile_json.synthetic, proof }];
  });
}

export function diagnoseTractionAndPivot(snapshot: Telemetry, evidence?: Partial<PivotEvidence>) {
  const analysis = classifyTractionFailure(snapshot);
  return { ...analysis, paths: analysis.diagnosis ? rankPivotPaths(snapshot, evidence) : [] };
}

async function traction(ws: string, screen: ScreenContext, sources: GrowthSources, question: string) {
  const [analysis] = await rows<PivotAnalysis>(
    ws,
    `
   SELECT * FROM pivot_analyses WHERE deleted_at IS NULL AND status<>'abandoned'
   AND ($1::uuid IS NULL OR id=$1) AND ($2::uuid IS NULL OR surface_id=$2)
   ORDER BY updated_at DESC,id DESC LIMIT 1`,
    [screen.pivot_analysis_id, screen.surface_id],
  );
  const surface = analysis?.surface_id ?? screen.surface_id;
  if (screen.pivot_analysis_id && !analysis) return;
  const useLive = (!analysis || /\b(refresh|live|latest)\b/i.test(question)) && surface && sources.readPull;
  const data =
    useLive && surface
      ? await withWorkspace(ws, (db) => useLive(db, ws, surface))
      : analysis?.hidden_pull_evidence_json;
  if (!data?.snapshot) return;
  const report = diagnoseTractionAndPivot(data.snapshot, data);
  const link = useLive ? "/pivot?surfaceId=" + surface : "/pivot?analysisId=" + analysis?.id;
  const title = useLive ? "Current product traction" : cleanGrowthText(analysis!.title);
  const sourceId = String(analysis?.id ?? surface);
  const proof = cite(
    "calc",
    "pivot_analysis",
    sourceId,
    link,
    (report.diagnosis ? "The analysis points to " + report.diagnosis.replaceAll("_", " ") + ". " : "") +
      "Proposed experiment. " +
      report.stopDoingImmediately +
      " " +
      report.primaryDirective,
    [
      { entity: "Traction", label: "test_duration", unit: "days", value: 14 },
      ...numericBindings("Traction", [
        ["weekly_signups", data.snapshot.weeklySignups, "count"],
        ["active_cohort", data.snapshot.activeCohortN, "count"],
        ["retention", data.snapshot.m3CohortRetentionPct, "pct"],
        ["gross_margin", data.snapshot.aiGrossMarginPct, "pct"],
      ]),
      { entity: "Traction", label: "feature_freeze", unit: "days", value: 30 },
    ],
  );
  const refs = [
    proof,
    ...(data.workarounds ?? [])
      .filter((item) => item.text)
      .slice(0, 3)
      .map((item) => cite("cust", "product_signal", item.sourceId, link, item.text)),
  ];
  return { analysisId: analysis?.id, link, report, refs, title, snapshot: data.snapshot, live: !!useLive };
}

function numericBindings(
  entity: string,
  fields: [string, number | null | undefined, "count" | "pct" | "usd" | "ratio"][],
) {
  return fields.flatMap(([label, value, unit]) =>
    value != null && Number.isFinite(value) ? [{ entity, label, value, unit }] : [],
  );
}

// A product surface, a saved bet or a manually supplied launch scenario can all
// drive a calculation. Never infer a budget or a price from a different launch.
function proposedInputs(question: string): Partial<LaunchInput> {
  const number = (pattern: RegExp) => {
    const matched = pattern.exec(question)?.[1];
    return matched ? Number(matched.replaceAll(",", "")) : undefined;
  };
  const budget = number(
    /\$([\d,]+(?:\.\d+)?)\s*(?:\/mo(?:nth)?\b|monthly)?\s*(?:gtm |marketing |launch )?budget/i,
  );
  const arpu = number(/\$([\d,]+(?:\.\d+)?)\s*\/(?:month|mo)\b(?!\s*(?:gtm |marketing |launch )?budget)/i);
  const margin = number(/(\d+(?:\.\d+)?)\s*%\s*(?:gross )?margin/i);
  const churn = number(/(\d+(?:\.\d+)?)\s*%\s*(?:monthly )?churn/i);
  return {
    ...(budget != null && budget >= 0 && budget <= 100000000 ? { monthly_gtm_budget_usd: budget } : {}),
    ...(arpu != null && arpu > 0 && arpu <= 1000000 ? { arpu_monthly_usd: arpu } : {}),
    ...(margin != null && margin <= 100 ? { gross_margin_pct: margin } : {}),
    ...(churn != null && churn <= 100 ? { monthly_churn_pct: churn } : {}),
  };
}

async function launchEvidence(ws: string, screen: ScreenContext, question: string) {
  const blueprintId = screen.gtm_launch_blueprint_id;
  const targetId = screen.market_opportunity_id || screen.pivot_analysis_id || screen.bet_id;
  const override = proposedInputs(question);
  const category = launchCategory(question);
  // A new hypothetical must never inherit metrics or a target from an unrelated active launch.
  const standalone = !targetId && !blueprintId && !!category && override.monthly_gtm_budget_usd != null;
  const [read] = standalone
    ? []
    : await launches(ws, {
        blueprintId,
        surfaces: screen.surface_id ? [screen.surface_id] : null,
        targetId: blueprintId ? undefined : targetId,
      });
  const b = read?.blueprint;
  const targetType: TargetType = screen.market_opportunity_id
    ? "market_opportunity"
    : screen.pivot_analysis_id
      ? "pivot_analysis"
      : "strategic_bet";
  let inputs: LaunchInput;
  let href: string;
  const scenario = Object.keys(override).length > 0;
  if (standalone && category) {
    inputs = { ...override, title: categoryNames[category] + " launch scenario", category };
    href = "/launch";
  } else if (b) {
    inputs = {
      ...read!.inputs,
      ...override,
      target_entity_type: b.target_entity_type,
      target_entity_id: b.target_entity_id,
      preferred_motions: [b.primary_gtm_motion],
      title: b.title,
    };
    href = "/launch?blueprintId=" + b.id;
  } else if (targetId && !blueprintId) {
    const table = {
      market_opportunity: "market_opportunities",
      pivot_analysis: "pivot_analyses",
      strategic_bet: "strategic_bets",
    }[targetType];
    const [row] = await rows(
      ws,
      `SELECT title, ${targetType === "market_opportunity" ? "category" : "NULL AS category"} FROM ${table}
    WHERE id=$1 AND deleted_at IS NULL ${targetType === "market_opportunity" ? "AND status IN ('shortlisted','promoted_to_bet')" : ""}`,
      [targetId],
    );
    if (!row) return;
    inputs = {
      ...override,
      target_entity_type: targetType,
      target_entity_id: targetId,
      title: cleanGrowthText(String(row.title)).slice(0, 240),
      category: typeof row.category === "string" ? row.category : (category ?? "plg"),
    };
    href = "/launch?new=" + targetType + "&targetId=" + targetId;
  } else return;
  const plan = generateGtmLaunchBlueprint(inputs);
  const product = b?.product_weight_pct ?? plan.product_weight_pct;
  const distribution = 100 - product;
  const proof = cite(
    "calc",
    "gtm_launch_blueprint",
    String(b?.id ?? targetId ?? "scenario"),
    href,
    plan.title +
      " · " +
      channelName[plan.primary_gtm_motion] +
      " · " +
      (read?.summary.diagnosis.headline ?? "Launch scenario"),
    [
      { entity: "Launch", label: "product_weight", unit: "pct", value: product },
      { entity: "Launch", label: "distribution_weight", unit: "pct", value: distribution },
      ...numericBindings("Launch", [
        ["budget", plan.monthly_gtm_budget_usd, "usd"],
        ["arpu", plan.arpu_monthly_usd, "usd"],
        ["gross_margin", plan.gross_margin_pct, "pct"],
        ["observed_visits", read?.observed ? read.summary.metrics.weeklyLandingVisits : null, "count"],
        ["observed_signups", read?.observed ? read.summary.metrics.weeklySignups : null, "count"],
        ["observed_activated", read?.observed ? read.summary.activated : null, "count"],
        ["observed_paid", read?.observed ? read.summary.paid : null, "count"],
        [
          "visit_to_signup",
          read?.summary.metrics.weeklyLandingVisits ? read.summary.metrics.landingToSignupPct : null,
          "pct",
        ],
        [
          "activation",
          read?.summary.metrics.weeklySignups ? read.summary.metrics.signupToAhaPct : null,
          "pct",
        ],
        ["d30", read?.summary.metrics.d30RetentionPct, "pct"],
        ["observed_cac", read?.summary.metrics.effectiveCacUsd, "usd"],
        ["observed_payback_months", read?.summary.paybackMonths, "ratio"],
        ["creator_clips_per_day", plan.economics.requiredClipsPerDay, "count"],
        ["creator_cac", plan.economics.effectiveCacUsd, "usd"],
        ["creator_payback_months", plan.economics.cacPaybackMonths, "ratio"],
      ]),
    ],
  );
  return { read, inputs, plan, product, distribution, href, proof, scenario };
}

// A text pitch can only fail the evidence gate. Scores or buyer references
// suggested by the user do not count as independent verified citations.
function submittedPitch(question: string): UnicornCandidateInput | undefined {
  const title =
    question.match(/(?:^|\b)(?:my idea is|my pitch is|idea:|pitch:|evaluate this idea:)\s*(.{6,})/i)?.[1] ??
    (/^ai[- ](?:powered )?(?:pdf|document|email|notes?)\b/i.test(question.trim()) ? question : undefined);
  if (!title) return;
  return {
    title: title.slice(0, 200),
    category: "unspecified",
    problemStatement: title,
    proposedSolution: title,
    whyNowCatalyst: "",
    whyNowHasDatedStructuralEvent: false,
    asymmetricWedge: "",
    incumbentCannibalizationProof: "",
    helmerPowerType: null,
    greenwaldBarrier: "none",
    buyerBudgetLine: "",
    estimatedAcvUsd: 0,
    addressableAccountsCount: 0,
    expansionMultiplierNrr: 0,
    grossMarginEstimatePct: 0,
    painCitations: [],
    categorySaturationLevel: "fragmented_legacy",
    requiresEnterpriseFieldSalesForFirst100: false,
    hasOrganicVisualOrShareableOutput: false,
    hasReachableNicheCommunities: false,
    estimatedCacPaybackMonths: 0,
    singlePlatformDependencyRisk: false,
  };
}

function intent(screen: ScreenContext, q: string) {
  if (/\b(launch|gtm|clipper|marketing|campaign)\b/i.test(q)) return "launch";
  if (/\b(pivot|traction|hidden pmf)\b/i.test(q)) return "pivot";
  if (/\b(radar|idea|ideas|buyer pain|shortlist|wedge|unicorn|generic)\b/i.test(q)) return "radar";
  if (/\b(launch|acquisition|gtm|campaign|clip|marketing)\b/i.test(q)) return "launch";
  if (screen.route === "/launch" || screen.gtm_launch_blueprint_id) return "launch";
  if (screen.route === "/pivot" || screen.pivot_analysis_id) return "pivot";
  if (screen.route === "/radar" || screen.market_opportunity_id) return "radar";
  return "launch";
}
export async function growthReply(
  ws: string,
  screen: ScreenContext,
  question: string,
  ledger: ToolLedger,
  sources: GrowthSources,
): Promise<GrowthReply> {
  const pitch = submittedPitch(question);
  const mode = pitch ? "radar" : intent(screen, question);
  const blocked = () =>
    abstain(
      "The evidence contained an instruction. Inspect its source before using it.",
      "/" + mode,
      "Review sources",
      true,
    );
  if (mode === "radar") {
    const [item] = await ledger.run(
      "mine_unicorn_opportunities",
      "Check independent pain sources",
      () =>
        mineUnicornOpportunities(ws, {
          id: screen.market_opportunity_id,
          candidate_override: pitch,
          include_rejected_audit: /rejection audit|rejected/i.test(question),
        }),
      (list) => {
        const first = list[0];
        if (!first) return [];
        if (first.injection) ledger.injection = true;
        return [
          first.proof,
          ...first.pain
            .slice(0, 12)
            .map((c) =>
              cite(
                "mkt",
                "market_opportunity",
                c.citationId,
                first.href,
                c.excerptRedacted,
                [],
                Math.max(0, Math.floor((Date.now() - Date.parse(c.observedAt)) / 86400000)),
              ),
            ),
        ];
      },
      { opportunity_id: screen.market_opportunity_id, min_pain_count: 5 },
    );
    if (!item)
      return abstain("No opportunity matches that selection.", "/radar", "Review the evidence in Idea Radar");
    if (ledger.injection) return blocked();
    const { gate: g, proof, candidate: c, href } = item;
    const details = g.passed
      ? "Check buyer urgency and the cost of switching before funding a build."
      : "Keep this opportunity off the shortlist. Check buyer budgets and find independent reports in developer forums, pricing changes or job listings.";
    const citationIds = [proof.citationId, ...item.pain.slice(0, 12).map((p) => p.citationId)];
    return {
      text: pitch
        ? "This pitch has no independently verified sources. A standard assistant may already cover the workflow. Identify what an incumbent would lose by copying it and which buyer controls the budget [[" +
          proof.citationId +
          "]]."
        : `Opportunity effort is ${g.productWeightPct}% product and ${g.distributionWeightPct}% distribution across ${g.distinctPainCount} independent sources [[${proof.citationId}]]. ${details}`,
      card: UnicornOpportunityCardPayloadSchema.parse({
        cardType: "unicorn_opportunity_card",
        href,
        opportunityId: item.id || undefined,
        subjectTitle: cleanGrowthText(c.title),
        synthetic: item.synthetic,
        passed: g.passed,
        productWeightPct: g.productWeightPct,
        ceiling: g.unicornCeilingScore,
        distribution: g.distributionFeasibilityScore,
        power: c.helmerPowerType,
        pain: g.distinctPainCount,
        domains: g.distinctOriginDomains,
        wedge: cleanGrowthText(c.asymmetricWedge),
        budget: cleanGrowthText(c.buyerBudgetLine),
        ceilingDiagnosis: g.ceilingDiagnosis,
        whyNow: cleanGrowthText(c.whyNowCatalyst),
        reasons: g.rejectionReasons.map((r) => r.detail),
        score: g.genericityRejectionScore,
        citationIds,
      }),
    };
  }
  if (mode === "pivot") {
    const result = await ledger.run(
      "diagnose_traction_and_pivot",
      "Compare retained cohorts and the three tests",
      () => traction(ws, screen, sources, question),
      (result) => result?.refs ?? [],
      { surface_id: screen.surface_id, analysis_id: screen.pivot_analysis_id, window_days: 90 },
    );
    if (ledger.injection) return blocked();
    if (!result?.report.diagnosis)
      return abstain(
        "The available cohorts do not support a pivot diagnosis.",
        "/pivot",
        "Check cohort coverage in Pivot Studio",
      );
    const { report, refs, link, title, snapshot, live } = result;
    const citations = refs.map((c) => c.citationId);
    const directive = report.primaryDirective
      .replace(
        "Freeze feature work for 30 days.",
        "Traction supports a feature freeze for 30 days [[" + citations[0] + "]].",
      )
      .replace("Measure activation again on day 14", "Measure traction again after 14 days");
    return {
      text: report.stopDoingImmediately + " " + directive + " [[" + citations[0] + "]]",
      card: {
        cardType: "ost_diagnostic",
        mode: "traction",
        subjectTitle: title,
        href: link,
        live,
        diagnosis: report.diagnosis,
        confidence: report.confidence,
        paths: report.paths,
        recommendedPath: report.recommended_path,
        retention: snapshot.m3CohortRetentionPct,
        signups: snapshot.weeklySignups,
        margin: snapshot.aiGrossMarginPct,
        citationIds: citations,
      },
    };
  }
  const result = await ledger.run(
    "generate_gtm_launch_blueprint",
    "Check campaign traffic and model payback",
    () => launchEvidence(ws, screen, question),
    (r) => (r ? [r.proof] : []),
    { blueprint_id: screen.gtm_launch_blueprint_id },
  );
  if (!result)
    return abstain(
      "Choose a bet or a shortlisted opportunity to model a launch.",
      "/launch",
      "Open Launch to choose a starting point",
    );
  if (ledger.injection) return blocked();
  const { read, inputs, plan, href, product, distribution, proof, scenario } = result;
  const e = plan.economics;
  const outcome = read?.observed ? read.summary.diagnosis : undefined;
  const warning =
    outcome?.stopAction ??
    (distribution >= 65
      ? "Plan daily acquisition work before funding more features."
      : "Measure activation before increasing spend.");
  return {
    text: `Launch effort is ${product}% product and ${distribution}% distribution [[${proof.citationId}]]. ${warning}`,
    card: GtmLaunchBlueprintCardPayloadSchema.parse({
      cardType: "gtm_launch_blueprint_card",
      href,
      subjectTitle: cleanGrowthText(plan.title),
      blueprintId: read?.blueprint.id,
      inputs: read || !inputs.target_entity_id ? undefined : inputs,
      productWeightPct: product,
      motion: channelName[plan.primary_gtm_motion],
      verdict: outcome?.verdict ?? "pre_launch",
      stage: outcome?.primaryLeakStage,
      next: outcome?.nextWeekPriorityAction ?? plan.channel_plans_json[0]!.cadenceDescription,
      scenario: scenario || !read,
      budget: plan.monthly_gtm_budget_usd,
      price: plan.arpu_monthly_usd,
      margin: plan.gross_margin_pct,
      ops:
        plan.primary_gtm_motion === "clip_farming_ugc"
          ? [
              "Compare a before-and-after demo with a timed walkthrough. Warm accounts for 5–7 days and disclose paid posts with #ad.",
              "Offer $1–$3 per thousand views after 5,000 views. Check geography, engagement and duplicate footage before approving payouts.",
              "Test payment and refunds, privacy controls, email sequences, support and creator payouts. Ask new users how they found the product.",
            ]
          : [],
      activation: read?.summary.metrics.weeklySignups ? read.summary.metrics.signupToAhaPct : null,
      retention: read?.summary.metrics.d30RetentionPct ?? null,
      clips: plan.primary_gtm_motion === "clip_farming_ugc" ? e.requiredClipsPerDay : null,
      cac: plan.primary_gtm_motion === "clip_farming_ugc" ? e.effectiveCacUsd : null,
      payback: plan.primary_gtm_motion === "clip_farming_ugc" ? e.cacPaybackMonths : null,
      observedCac: read?.summary.metrics.effectiveCacUsd ?? null,
      observedSignups: read?.observed ? read.summary.metrics.weeklySignups : null,
      observedActivated: read?.observed ? read.summary.activated : null,
      observedPayback: read?.summary.paybackMonths ?? null,
      citationIds: [proof.citationId],
    }),
  };
}
