import { chQuery } from "@prodspan/db";
import type { Principal } from "@prodspan/domain";
import { compilePql, replay } from "@prodspan/query-lang";
import { z } from "zod";
import { digest } from "./calculators/duration-model.js";
import { abstentionGate } from "./grounding/citation-verifier.js";
import { binaryEvals, recommendation } from "./playbooks.js";
import type { Router } from "./runtime/providers.js";
import type { Lens } from "./runtime/skills.js";
import { providers, type Row, rows } from "./runtime/store.js";
import {
  AbstentionCardSchema,
  CaganFourRiskCardPayloadSchema,
  CounterStrategyDiffPayloadSchema,
  DHMScorecardPayloadSchema,
  GreenwaldBarrierSchema,
  OpportunityDiagnosticSchema,
  OutcomeAuditSchema,
  PricingMarginSimulatorPayloadSchema,
  SpecPRDDiffPayloadSchema,
} from "./schemas.js";
import { type Findings, type ScreenContext, safeLabel, type ToolLedger } from "./tools.js";

type Card = Row & { cardType: string };
const object = (v: unknown) => z.record(z.unknown()).safeParse(v).data ?? {};
export function camel(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(camel);
  if (v !== null && typeof v === "object")
    return Object.fromEntries(
      Object.entries(v).map(([k, x]) => [k.replace(/_(\w)/g, (_, l: string) => l.toUpperCase()), camel(x)]),
    );
  return v;
}
export function isSolution(text: string) {
  return /\b(toggle|add|button|build|implement|integrate|launch|modal|dashboard|dark mode|dropdown)\b/i.test(
    text,
  );
}
export function specFor(issue: Row, proofId: string) {
  const name = safeLabel(issue.title),
    pqlGuardrail = "surface:" + issue.slug + " type:friction";
  const acceptanceEvals = binaryEvals(name);
  const nonGoals = ["Replace the surrounding workflow", "Expand rollout to unmeasured segments"];
  const markdownPreview = `# ${name}
## Problem
${issue.signal_count} signals affect ${issue.unique_accounts_count} accounts [[${proofId}]].
## Hypothesis
A targeted correction should reduce friction in the affected cohort. Compare the first week against the matched holdout. Roll back if conversion drops.
## Non-goals
${nonGoals.map((s) => "- " + s).join("\n")}
## Implementation
Confirm the code path in a local read-only review before implementing.
## Guardrail
${pqlGuardrail}
## Acceptance
${acceptanceEvals.map((e) => "- " + e.eval_id + " · " + e.assertion + " — " + e.pass_criterion).join("\n")}`;
  return { acceptanceEvals, nonGoals, pqlGuardrail, markdownPreview };
}
export function cardFor(lens: Lens, f: Findings, ledger: ToolLedger, question: string, ws: string) {
  if (f.growth) return f.growth;
  const issue = f.issues[0];
  const candidate = f.bets[0];
  const namesBet = candidate?.title && question.toLowerCase().includes(String(candidate.title).toLowerCase());
  const issueOnly =
    issue &&
    ((f.focusIssue && lens === "cpo_skeptic") ||
      lens === "spec_eval_architect" ||
      (lens === "discovery_coach" && !namesBet));
  const bet = issueOnly ? undefined : candidate;
  const diff = f.competitors[0],
    margin = f.margin;
  const proof = (s?: Row) => ledger.citations.find((c) => c.sourceId === s?.id);
  const main = proof(issue);
  const subjectTitle = safeLabel(bet?.title ?? issue?.title ?? f.surfaces[0]?.name ?? "Current selection");
  const sample = f.sample ?? { signals: f.summary.n, accounts: f.summary.accounts };
  const comparison = f.comparison;
  const smallBaseline = comparison && Math.min(comparison.current.n, comparison.baseline.n) < 30;
  const insufficient = smallBaseline
    ? "SMALL_SAMPLE_SIZE"
    : abstentionGate({ ...sample, ageDays: proof(diff)?.stalenessDays, p: comparison?.p_value });
  const missing =
    comparison === null ||
    (lens === "competitive_strategist" && !diff) ||
    (lens === "unit_economics_cfo" && !margin) ||
    (lens === "spec_eval_architect" && (!main || !issue?.slug));
  const warning = ledger.injection ? "UNTRUSTED_INSTRUCTIONS" : missing ? "ZERO_EVIDENCE" : insufficient;
  if (warning) {
    const reason =
      warning === "ZERO_EVIDENCE"
        ? "No matching evidence is available."
        : warning === "STALE_SNAPSHOT"
          ? "Refresh the competitor snapshot before choosing a response."
          : warning === "SINGLE_ACCOUNT_BIAS"
            ? "A few accounts account for too much of the evidence to infer broad demand."
            : warning === "NOT_STAT_SIGNIFICANT"
              ? "The selected share of signals is statistically indistinguishable from the previous window."
              : warning === "UNTRUSTED_INSTRUCTIONS"
                ? "A source contains untrusted instructions. Review the original before proceeding."
                : "The selected sample cannot support a causal conclusion.";
    const interval = (v?: { low: number; high: number }) =>
      v ? "95% CI " + (100 * v.low).toFixed(2) + "% to " + (100 * v.high).toFixed(2) + "%" : undefined;
    const emptyWorkspace =
      warning === "ZERO_EVIDENCE" && sample.signals === 0 && sample.accounts === 0 && !f.issues.length;
    const hasWebsite = f.surfaces.some(
      (s) => typeof s.website_url === "string" && s.website_url.trim().length > 0,
    );
    return {
      text: reason,
      warning,
      card: AbstentionCardSchema.parse({
        cardType: "abstention_evidence",
        reason,
        sampleSize: sample.signals,
        accounts: sample.accounts,
        currentInterval: interval(comparison?.current),
        previousInterval: interval(comparison?.baseline),
        requiredObservations: comparison?.required_n_per_arm_80pct_power,
        citationIds: ledger.citations
          .filter((c) => c.sourceKind === "clickhouse_query")
          .map((c) => c.citationId),
        nextStep: emptyWorkspace
          ? "Add your product website URL on a surface, connect PostHog (30-day sync) or a Local CLI, or import customer feedback."
          : "Widen the time range, inspect the source and compare independent accounts.",
        ...(emptyWorkspace ? { emptyWorkspace: true } : {}),
        ...(hasWebsite ? { hasWebsite: true } : {}),
      }) as Card,
    };
  }
  const citationIds = [main?.citationId, proof(bet)?.citationId].filter((x): x is string => !!x);
  if (lens === "competitive_strategist" && diff) {
    const threat = Number(diff.threat_score),
      arr = Number(diff.correlated_arr_exposed_usd),
      churn = Number(diff.correlated_churn_count);
    const ignore = arr === 0 && churn === 0;
    const disposition = ignore
      ? "ignore_feature_envy"
      : threat >= 60
        ? "asymmetric_counter"
        : "fast_follow_parity";
    const ids = [proof(diff)?.citationId ?? ""];
    const dhm = object(camel(diff.dhm_moat_score));
    const profile = object(camel(diff.greenwald_moat_profile));
    const score = z.number().int().min(0).max(5);
    const barrier =
      GreenwaldBarrierSchema.safeParse(profile.primaryBarrier ?? profile.barrier).data ?? "none";
    const delight = score.safeParse(dhm.delight).data ?? 0,
      defense = Math.min(barrier === "none" ? 1 : 5, score.safeParse(dhm.hardToCopy).data ?? 0),
      marginImpact = score.safeParse(dhm.marginEnhancing).data ?? 0;
    const action = ignore
      ? "Ignore cosmetic parity until a customer loss is linked to this change."
      : "Interview lost accounts to isolate the capability that changed their decision.";
    const card = /\bdhm|delight|defensib/i.test(question)
      ? DHMScorecardPayloadSchema.parse({
          cardType: "dhm_scorecard",
          subjectTitle: safeLabel(diff.title),
          competitorId: diff.competitor_id,
          disposition,
          delightScore: delight,
          hardToCopyScore: defense,
          marginEnhancingScore: marginImpact,
          greenwaldBarrier: barrier,
          compositeScore: Math.round(((delight + defense + marginImpact) / 15) * 100),
          churnMentions90d: churn,
          exposedArrUsd: arr,
          citationIds: ids,
        })
      : CounterStrategyDiffPayloadSchema.parse({
          cardType: "counter_strategy_diff",
          competitorId: diff.competitor_id,
          diffEventId: diff.id,
          disposition,
          competitorMoveSummary: safeLabel(diff.title),
          threatScore: threat,
          exposedArrUsd: arr,
          recommendedCounterAction: action,
          lnoClassification: ignore ? "overhead" : "leverage",
          citationIds: ids,
        });
    return { text: action + " [[" + ids[0] + "]]", card };
  }
  if (lens === "unit_economics_cfo" && margin?.proposed) {
    const p = margin.proposed,
      b = margin.baseline;
    const card = PricingMarginSimulatorPayloadSchema.parse({
      cardType: "pricing_margin_simulator",
      surfaceId: margin.surfaceId,
      calcEvidenceId: margin.evidence_id,
      baselineGrossMarginPct: b.gross_margin_pct,
      projectedGrossMarginPct: p.gross_margin_pct,
      p90PowerUserMarginPct: p.p90_power_user_gross_margin_pct,
      monthlyAiCogsBeforeUsd: b.monthly_ai_cogs_usd,
      monthlyAiCogsAfterUsd: p.monthly_ai_cogs_usd,
      monthlySavingsUsd: p.monthly_savings_usd,
      grossMarginDeltaBps: p.gross_margin_delta_bps,
      sensitivityMatrix3x3: camel(margin.sensitivity_matrix_3x3),
      marginAlerts: margin.margin_alerts,
    });
    return {
      text: `${margin.subject} has a gross margin of ${b.gross_margin_pct.toFixed(2)}% [[${margin.evidence_id}]]. The scenario assumes a blended token rate and excludes infrastructure and payment fees.`,
      card: { ...card, inputs: margin.input },
    };
  }
  if (lens === "spec_eval_architect" && issue && main) {
    const spec = specFor(issue, main.citationId);
    compilePql(spec.pqlGuardrail, ws);
    const card = SpecPRDDiffPayloadSchema.parse({
      cardType: "spec_prd_diff",
      actionId: null,
      specTitle: safeLabel(issue.title),
      gitRepoPath: "SPEC.md",
      ...spec,
      pqlValidated: f.guardrailValidated,
      acceptanceEvals: camel(spec.acceptanceEvals),
      requiresHumanApproval: true,
      citationIds,
    });
    return {
      text:
        "Review the proposed acceptance checks against the recorded failure before implementation. [[" +
        main.citationId +
        "]]",
      card,
    };
  }
  if (lens === "discovery_coach") {
    const solution = isSolution(question) || isSolution(String(bet?.opportunity));
    return {
      text: solution
        ? "This is a proposed solution. Reframe it around the customer’s underlying obstacle."
        : "Test the underlying need before committing to an implementation.",
      card: OpportunityDiagnosticSchema.parse({
        cardType: "ost_diagnostic",
        subjectTitle,
        threeCandidateSolutions: [
          "Remove the step that blocks completion.",
          "Add guidance at the point of failure.",
          "Offer a manual recovery path.",
        ],
        obstacle: safeLabel(issue?.title || "Identify a recurring customer obstacle."),
        evidence: safeLabel(main?.excerpt),
        recommendation: "Compare the failed path with a successful session and interview both accounts.",
        citationIds,
      }),
    };
  }
  if (lens === "outcome_auditor") {
    const missed = f.bets.filter((b) => ["flat_missed", "regressed_rolled_back"].includes(String(b.status)));
    const evidence = proof(missed[0]);
    return {
      text: missed.length
        ? "Reopen the outcome review before allocating more capacity. [[" + evidence?.citationId + "]]"
        : "Check the next verification window before declaring success.",
      card: OutcomeAuditSchema.parse({
        cardType: "lno_outcome_audit",
        missedOutcomes: missed.map((b) => safeLabel(b.title)),
        reviewForOpportunityCost: f.bets
          .filter((b) => b.lno_category === "overhead")
          .map((b) => safeLabel(b.title)),
        nextStep: "Compare each shipped bet with its D30 target and record what would justify further work.",
        citationIds: missed.flatMap((m) => proof(m)?.citationId ?? []),
      }),
    };
  }
  const kill = !!bet && recommendation(bet) === "kill";
  const risk = (k: string, s: string) => {
    const existing = object(object(bet?.cagan_four_risks)[k]);
    return {
      level: kill && k === "value" ? "high" : (existing.rating ?? "unvalidated"),
      rationale: safeLabel(existing.rationale ?? s),
      citationIds,
    };
  };
  const card = CaganFourRiskCardPayloadSchema.parse({
    cardType: "cagan_four_risk",
    issueReview:
      f.focusIssue && issue && main
        ? {
            id: issue.id,
            summary: safeLabel(issue.summary).slice(0, 500),
            surface: safeLabel(issue.surface_name),
            kind: String(issue.issue_kind),
            release: safeLabel(issue.release_version),
            accounts: Number(issue.unique_accounts_count),
            signals: Number(issue.signal_count),
          }
        : undefined,
    betId: bet?.id ?? null,
    subjectTitle,
    verdict: kill ? "KILL" : issue ? "RE_SCOPE" : "PAUSE_FOR_DISCOVERY",
    lnoTag: bet?.lno_category ?? "neutral",
    risks: {
      value: risk("value", "Validate independent demand in the affected cohort."),
      usability: risk("usability", "Observe completion without assistance."),
      feasibility: risk("feasibility", "Reproduce the fault on the suspect release."),
      viability: risk("viability", "Compare cost per account with revenue at risk."),
    },
    premortem6m:
      "A short-lived improvement could hide a decline in retention. Review the matched control group after rollout.",
    opportunityCost: {
      displacedWork: safeLabel(issue?.title || "Customer discovery"),
      arrAtRiskUsd: issue ? Number(issue.arr_at_risk_usd) : null,
      citationIds,
    },
    cheapestFalsificationTest:
      "Replay one failure and one successful journey with the same account configuration.",
  });
  const text =
    (kill ? "Stop the proposed work. Its opportunity cost outweighs the evidence of demand. " : "") +
    (issue && main
      ? `${safeLabel(issue.slug)} has $${Number(issue.arr_at_risk_usd).toLocaleString("en-US")} at risk across ${issue.unique_accounts_count} accounts [[${main.citationId}]].` +
        (card.issueReview ? "" : ` Investigate ${safeLabel(issue.title)} first.`)
      : "No active issue matches this selection. Test the weakest assumption first.");
  return { text, card };
}
export async function propose(
  a: Principal,
  router: Router,
  ledger: ToolLedger,
  f: Findings,
  screen: ScreenContext,
  threadId: string,
  question: string,
  card: Card,
  origin?: string,
) {
  if (
    a.role === "viewer" ||
    ledger.injection ||
    card.cardType === "abstention_evidence" ||
    (a.scopes && !a.scopes.includes("mutations:propose") && !a.scopes.includes("admin:all"))
  )
    return;
  const issue = f.issues[0],
    bet = f.bets[0],
    proof = ledger.citations.find((c) => c.sourceId === issue?.id);
  let entity = "",
    actionType = "",
    title = "",
    data: Row = {},
    entityId: string | undefined;
  if (card.cardType === "spec_prd_diff" && issue && proof) {
    if (!f.guardrailValidated) return;
    entity = "spec_document";
    actionType = "DRAFT_SPEC_PRD";
    title = safeLabel(issue.title);
    const s = specFor(issue, proof.citationId);
    data = {
      title,
      surface_id: issue.surface_id,
      linked_issue_ids: [issue.id],
      content_markdown: s.markdownPreview,
      acceptance_evals: s.acceptanceEvals.map((e) => ({
        ...e,
        binary_pass_criteria: e.pass_criterion,
        automated_pql: s.pqlGuardrail,
      })),
    };
  } else if ((card.verdict === "KILL" || /draft (?:a )?(?:decision|pdr)/i.test(question)) && bet) {
    entity = "decision_log";
    actionType = "DRAFT_DECISION_LOG";
    title = "Reassess " + safeLabel(bet.title);
    data = {
      title,
      bet_id: bet.id,
      context_markdown: "Review opportunity cost before assigning more capacity.",
      decision_markdown: "Pause the work until independent demand is documented.",
      consequences_markdown: "The decision is reversible if the next review finds corroborating evidence.",
      alternatives_rejected: [
        { title: "Build now", rejection_reason: "Insufficient proof of demand" },
        { title: "Ignore permanently", rejection_reason: "Evidence may change" },
      ],
      evidence_citations: ledger.citations,
    };
  } else if (/propose.*(?:tree|opportunity)|draft (?:an )?opportunity/i.test(question) && issue && proof) {
    entity = "opportunity_node";
    actionType = "DRAFT_OST_OPPORTUNITY";
    title = "Investigate " + safeLabel(issue.title);
    if (screen.opportunity_node_id) {
      const [current] = await rows(
        a.workspace_id,
        "SELECT title,evidence_summary FROM opportunity_nodes WHERE id=$1 AND deleted_at IS NULL",
        [screen.opportunity_node_id],
      );
      if (!current) return;
      entityId = screen.opportunity_node_id;
      title = "Link customer reports to " + safeLabel(current.title);
      actionType = "DATA_MUTATION_PATCH";
      data = {
        evidence_summary: {
          ...object(current.evidence_summary),
          signal_count: issue.signal_count,
          unique_accounts: issue.unique_accounts_count,
          affected_arr_usd: Number(issue.arr_at_risk_usd),
          issue_id: issue.id,
        },
      };
    } else
      data = {
        title,
        surface_id: issue.surface_id,
        node_kind: "opportunity",
        description: "Identify what prevents customers from completing this workflow.",
        evidence_summary: { issue_id: issue.id, signal_count: issue.signal_count },
      };
  } else if (/draft (?:a )?(?:strategic )?bet/i.test(question) && issue && proof) {
    entity = "strategic_bet";
    actionType = "DRAFT_STRATEGIC_BET";
    title = "Reduce " + safeLabel(issue.title);
    data = {
      title,
      surface_id: issue.surface_id,
      hypothesis: {
        statement: "Resolving the reported failure should reduce repeated friction.",
        baseline: Number(issue.signal_count),
        metric_slug: "friction",
        target_delta: -1,
        kill_threshold: issue.signal_count,
        kill_criteria: "Stop if friction is at or above baseline after the first week.",
        evidence_ids: [proof.citationId],
      },
      opportunity_cost: { explicit_non_goals: ["Rebuild the full customer journey"] },
    };
  } else if (/draft (?:a )?(?:check )?rule/i.test(question) && issue && proof) {
    entity = "check_rule";
    actionType = "DRAFT_CHECK_RULE";
    title = "Monitor " + safeLabel(issue.title);
    const q = "surface:" + issue.slug + " type:friction";
    const { where, params } = compilePql(q, a.workspace_id);
    const buckets = await chQuery<Row>(
      `SELECT toStartOfHour(timestamp) AS bucket,count() AS n FROM product_signals WHERE ${where} AND timestamp>now()-INTERVAL 30 DAY GROUP BY bucket ORDER BY bucket`,
      params,
    );
    const rule = {
      rule_type: "anomaly_burst" as const,
      condition: { critical_z_score: 5, degraded_z_score: 3 },
      pql_query: q,
      for_duration_sec: 900,
      keep_firing_for_sec: 300,
      on_no_data: "keep_last_state" as const,
    };
    const backtest = replay(
      rule,
      buckets.map((b) => ({
        timestamp: String(b.bucket).replace(" ", "T") + "Z",
        sample_count: Number(b.n),
        value: Number(b.n),
      })),
    );
    data = {
      name: title,
      surface_id: issue.surface_id,
      ...rule,
      enabled: false,
      description: `Backtested over 30 days. Would fire ${backtest.incidents.length} times.`,
    };
  } else return;
  const patch_ops = Object.entries(data)
    .filter(([, v]) => v !== undefined)
    .map(([key, value]) => ({ op: "add", path: "/" + key, value }));
  const input = {
    entity_type: entity,
    entity_id: entityId,
    operation: entityId ? "patch" : "create",
    title: title.slice(0, 230),
    thread_id: threadId,
    patch_ops,
    rationale:
      entity === "decision_log"
        ? "Check what the team would give up by continuing this work."
        : entity === "spec_document"
          ? "Check that the release tests cover the problem customers reported."
          : entity === "check_rule"
            ? "Check how often this would alert your team before turning it on."
            : entity === "strategic_bet"
              ? "Review the expected outcome and when to stop the work."
              : entityId
                ? "Check that the reports describe the same customer need."
                : "Check whether customers still need a way past this obstacle.",
    citations: ledger.citations,
    origin_agent: providers.safeParse(origin).data ?? "custom_mcp",
    tainted_context_warning: ledger.tainted,
    requested_tier: "tier_2_strict_hitl",
  };
  const m = await ledger.run(
    entityId ? "propose_data_mutation" : "create_draft_bet_or_spec",
    "Stage a proposal for human review",
    () => router.hooks.propose(a, input),
    () => [],
  );
  return {
    actionId: m.id,
    mutationId: m.id,
    actionType,
    title,
    targetEntityType: entity,
    targetEntityId: entityId ?? null,
    autonomyTier: "tier_2_strict_hitl",
    status: "proposed",
    originAgent: m.origin_agent ?? input.origin_agent,
    patchOps: patch_ops,
    diffPreview: String(data.content_markdown ?? data.decision_markdown ?? title).slice(0, 1800),
    validationSummary: input.rationale,
    requiresHitlApproval: true,
    rollbackAvailable: false,
    taintedContextWarning: m.tainted_context_warning ?? ledger.tainted,
    contentHash: digest(patch_ops),
    expiresAt: new Date(String(m.expires_at)).toISOString(),
  };
}
