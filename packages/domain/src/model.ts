import { z } from "zod";
import {
  AI_MUTABLE_ENTITY_TYPE_VALUES,
  AI_PROVIDER_OR_AGENT_VALUES,
  AUTONOMY_TIER_VALUES,
  type BetStatus,
  type IssueStatus,
  type OstNodeKind,
} from "./enums";

export const ACTIVATION_TIERS = ["core_pulse", "growth_strategy", "full_lifecycle"] as const;
export type WorkspaceActivationTier = (typeof ACTIVATION_TIERS)[number];
export const ProposalSchema = z.object({
  entity_type: z.enum(AI_MUTABLE_ENTITY_TYPE_VALUES),
  entity_id: z.string().uuid().nullish(),
  operation: z.enum(["create", "patch", "link"]).default("patch"),
  patch_ops: z.array(z.unknown()).min(1).max(100),
  title: z.string().trim().min(1).max(240).optional(),
  rationale: z.string().trim().min(1).max(16000),
  citations: z.array(z.unknown()).max(128).default([]),
  origin_agent: z.enum(AI_PROVIDER_OR_AGENT_VALUES).default("custom_mcp"),
  origin_connection_id: z.string().uuid().nullish(),
  thread_id: z.string().uuid().nullish(),
  message_id: z.string().uuid().nullish(),
  linked_pending_action_id: z.string().uuid().nullish(),
  requested_tier: z.enum(AUTONOMY_TIER_VALUES).optional(),
  tainted_context_warning: z.boolean().default(true),
});

export const issueFlow: Record<IssueStatus, readonly IssueStatus[]> = {
  new: [
    "triaging",
    "confirmed",
    "routed_to_quick_fix",
    "promoted_to_opportunity",
    "wont_fix",
    "monitoring",
    "resolved",
  ],
  triaging: [
    "confirmed",
    "routed_to_quick_fix",
    "promoted_to_opportunity",
    "monitoring",
    "wont_fix",
    "resolved",
  ],
  confirmed: ["routed_to_quick_fix", "promoted_to_opportunity", "monitoring", "resolved", "wont_fix"],
  promoted_to_opportunity: ["monitoring", "resolved", "wont_fix", "triaging"],
  routed_to_quick_fix: ["monitoring", "resolved", "triaging", "promoted_to_opportunity", "wont_fix"],
  monitoring: ["confirmed", "resolved", "wont_fix", "regressed", "promoted_to_opportunity", "triaging"],
  resolved: ["regressed", "triaging"],
  wont_fix: ["triaging", "regressed"],
  regressed: [
    "triaging",
    "confirmed",
    "routed_to_quick_fix",
    "monitoring",
    "promoted_to_opportunity",
    "resolved",
    "wont_fix",
  ],
};
export const betFlow: Record<BetStatus, readonly BetStatus[]> = {
  draft: ["discovery", "risk_review", "killed"],
  discovery: ["risk_review", "draft", "killed"],
  risk_review: ["discovery", "committed", "killed"],
  committed: ["in_delivery", "risk_review", "killed"],
  in_delivery: ["shipped", "killed"],
  shipped: ["verifying_outcome", "regressed_rolled_back"],
  verifying_outcome: ["verified_win", "partial_win", "flat_missed", "regressed_rolled_back", "killed"],
  verified_win: ["regressed_rolled_back"],
  partial_win: ["regressed_rolled_back"],
  flat_missed: ["killed"],
  regressed_rolled_back: [],
  killed: [],
};

export function validEdge(from: OstNodeKind, to: OstNodeKind): boolean {
  return (
    (from === "desired_outcome" && to === "opportunity") ||
    (from === "opportunity" && to === "sub_opportunity") ||
    (["opportunity", "sub_opportunity"].includes(from) && to === "solution") ||
    (from === "solution" && to === "assumption_test")
  );
}

export interface SurfaceMetrics {
  active_accounts: number;
  critical: number;
  high: number;
  p95_latency_ms: number;
  cls_p75: number;
  eval_pass_rate: number | null;
  ai_margin_pct: number | null;
  is_ai_powered: boolean;
  slo_targets: Record<string, number>;
  target_gross_margin_pct: number;
  attributed_mrr_usd: number;
  gap_arr: number;
}
export function surfaceHealth(s: SurfaceMetrics): number {
  const clamp = (n: number) => Math.max(0, Math.min(1, n));
  const breach = (v: number, target?: number) => (target && target > 0 ? clamp((v - target) / target) : 0);
  const short = (v: number | null, target?: number) =>
    v !== null && target && target > 0 ? clamp((target - v) / target) : 0;
  const friction = clamp((3 * s.critical + s.high) / Math.max(3, Math.round(s.active_accounts * 0.02)));
  const slo = s.slo_targets;
  const reliability = Math.max(
    breach(s.p95_latency_ms, slo.max_p95_latency_ms),
    breach(s.cls_p75, slo.max_cls),
  );
  const minEval = slo.min_eval_pass_rate_pct ?? slo.min_eval_pass_rate ?? 0;
  const quality =
    0.6 * short(s.eval_pass_rate, minEval <= 1 ? minEval * 100 : minEval) +
    0.4 * short(s.ai_margin_pct, slo.min_gross_margin_pct ?? s.target_gross_margin_pct);
  const competitive = clamp(s.gap_arr / Math.max(1, s.attributed_mrr_usd * 12 * 0.1));
  const score = s.is_ai_powered
    ? 100 - 30 * friction - 25 * reliability - 25 * quality - 20 * competitive
    : 100 - 40 * friction - 33.33 * reliability - 26.67 * competitive;
  return Math.round(10000 * clamp(score / 100)) / 100;
}
