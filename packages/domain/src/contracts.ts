import { z } from "zod";

// Drafts may leave fields incomplete. Promotion and approval gates check the
// resulting record after these same validators run for human and AI writes.
const number = z.number().finite();
const text = z.string().max(16384);
const ids = z.array(z.string().uuid()).max(128);

export const HypothesisSchema = z
  .object({
    statement: text.optional(),
    target_segment: text.optional(),
    expected_behavior_change: text.optional(),
    metric_slug: z.string().max(128).optional(),
    baseline: number.optional(),
    target_delta: number.optional(),
    kill_criteria: text.optional(),
    disconfirming_criteria: text.optional(),
    kill_threshold: number.optional(),
  })
  .passthrough();

export const OpportunityCostSchema = z
  .object({
    explicit_non_goals: z.array(text.trim().min(1)).max(128).optional(),
    deferred_bet_ids: ids.optional(),
    capacity_tradeoff_note: text.optional(),
  })
  .passthrough();

const risk = z
  .object({
    rating: z.enum(["low", "medium", "high", "unvalidated"]),
    rationale: text.optional(),
    mitigation: text.optional(),
    evidence_refs: z.array(z.string().max(1024)).max(128).optional(),
  })
  .passthrough();
export const FourRisksSchema = z
  .object({
    value: risk,
    usability: risk,
    feasibility: risk,
    viability: risk,
  })
  .partial()
  .passthrough();

export const SuccessCriterionSchema = z
  .object({
    metric_slug: z.string().trim().min(1).max(128),
    baseline: number.optional(),
    checkpoint_days: z.union([z.literal(7), z.literal(30), z.literal(90)]).optional(),
    target: number,
    pql_query: z.string().max(8192).optional(),
    direction: z.enum(["higher_is_better", "lower_is_better"]).optional(),
  })
  .passthrough();

export const BetPlanningSchema = z.object({
  hypothesis: HypothesisSchema.optional(),
  opportunity_cost: OpportunityCostSchema.optional(),
  cagan_four_risks: FourRisksSchema.optional(),
  success_criteria: SuccessCriterionSchema.array().max(32).optional(),
  milestones: z
    .array(z.object({ title: text.optional(), target_date: text.nullish() }).passthrough())
    .max(128)
    .optional(),
});

export const AcceptanceEvalSchema = z
  .object({
    binary_pass_criteria: text.trim().optional(),
    blocking: z.boolean().optional(),
    result: z.enum(["pending", "pass", "fail", "skipped"]).optional(),
    automated_pql: z.string().max(8192).optional(),
    non_metric_infra_reason: text.optional(),
  })
  .passthrough();
export const CanvasPositionSchema = z.object({ x: number, y: number, collapsed: z.boolean().optional() });

export type Hypothesis = z.infer<typeof HypothesisSchema>;
export type OpportunityCostDeclaration = z.infer<typeof OpportunityCostSchema>;
export type CaganFourRiskAssessment = z.infer<typeof FourRisksSchema>;
export type SuccessCriterion = z.infer<typeof SuccessCriterionSchema>;
export type SpecAcceptanceEval = z.infer<typeof AcceptanceEvalSchema>;
export type CanvasPosition = z.infer<typeof CanvasPositionSchema>;
