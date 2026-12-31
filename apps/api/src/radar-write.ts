import { randomUUID } from "node:crypto";
import { runAntiGenericUnicornGate, uniquePain, type UnicornCandidateInput } from "@prodspan/idea-gtm/radar";
import type { PoolClient } from "@prodspan/db";

// Shared by the synthetic fixture and the live route. Never take computed scores,
// trust zones or a shortlist decision from a request body.
export async function writeOpportunity(
  db: Pick<PoolClient, "query">,
  workspace: string,
  user: string | null,
  input: UnicornCandidateInput,
  options: {
    demoSurface?: string;
    slug?: string;
    persona?: string;
    companySize?: string;
    createdAt?: string;
  } = {},
) {
  const { painCitations, ...candidate } = input;
  const audit = runAntiGenericUnicornGate(input);
  const profile = {
    candidate,
    persona: options.persona || input.category,
    company_size: options.companySize || undefined,
    current_workaround: input.problemStatement,
    urgency_trigger: input.whyNowCatalyst,
    greenwald_barrier: input.greenwaldBarrier,
    willingness_to_pay: input.estimatedAcvUsd,
    ceiling_diagnosis: audit.ceilingDiagnosis,
    ...(options.demoSurface ? { synthetic: true, surface_id: options.demoSurface } : {}),
  };
  const result = await db.query(
    `INSERT INTO market_opportunities (
 workspace_id,created_by,slug,title,category,why_now_catalyst,asymmetric_wedge,helmer_power_type,icp_profile_json,
 buyer_budget_line,pain_evidence_count,evidence_citations_json,genericity_rejection_score,rejection_audit_json,
 unicorn_ceiling_score,distribution_feasibility_score,product_weight_pct,distribution_weight_pct,status,created_at)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,COALESCE($20::timestamptz,now())) RETURNING id, title, status`,
    [
      workspace,
      user,
      options.slug ?? "opportunity-" + randomUUID(),
      input.title,
      input.category,
      input.whyNowCatalyst,
      input.asymmetricWedge,
      input.helmerPowerType,
      profile,
      input.buyerBudgetLine,
      audit.distinctPainCount,
      JSON.stringify(uniquePain(painCitations)),
      audit.genericityRejectionScore,
      audit,
      audit.unicornCeilingScore,
      audit.distributionFeasibilityScore,
      audit.productWeightPct,
      audit.distributionWeightPct,
      audit.status,
      options.createdAt,
    ],
  );
  return { ...result.rows[0], rejection_audit_json: audit };
}
