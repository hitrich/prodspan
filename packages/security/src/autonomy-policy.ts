import { createHash } from "node:crypto";
import { canonicalize } from "json-canonicalize";
import jsonpatch, { type Operation } from "fast-json-patch";

export type AutonomyTier = "tier_0_suggest" | "tier_1_guarded_auto" | "tier_2_strict_hitl";
type Snapshot = Record<string, unknown>;
export type JsonPatchOp = Extract<Operation, { op: "add" | "remove" | "replace" | "test" }>;
export const FORBIDDEN_PATCH_POINTERS = new Set([
  "id",
  "workspace_id",
  "created_at",
  "updated_at",
  "deleted_at",
  "encrypted_credentials",
  "credentials_key_id",
  "encrypted_webhook_secret",
  "encrypted_llm_config",
  "bridge_token_hash",
  "key_hash",
  "role",
  "tainted_context_warning",
  "human_sponsor_user_id",
]);
export const STRATEGIC_BET_HIGH_IMPACT_PATHS = new Set([
  "status",
  "roadmap_horizon",
  "lno_category",
  "north_star_metric_id",
  "target_metric_id",
  "hypothesis",
  "opportunity_cost",
  "cagan_four_risks",
  "success_criteria",
  "target_ship_date",
  "shipped_at",
  "shipped_release_id",
]);
export const MARKET_OPPORTUNITY_HIGH_IMPACT_PATHS = new Set([
  "status",
  "promoted_bet_id",
  "promoted_opportunity_node_id",
  "pain_evidence_count",
  "evidence_citations_json",
  "genericity_rejection_score",
  "rejection_audit_json",
  "helmer_power_type",
  "asymmetric_wedge",
  "why_now_catalyst",
  "product_weight_pct",
  "distribution_weight_pct",
  "buyer_budget_line",
  "icp_profile_json",
]);
export const PIVOT_ANALYSIS_HIGH_IMPACT_PATHS = new Set([
  "status",
  "recommended_path",
  "committed_bet_id",
  "traction_diagnosis",
  "pivot_options_json",
  "hidden_pull_evidence_json",
  "smoke_test_started_at",
  "smoke_test_deadline_at",
]);
export const GTM_LAUNCH_BLUEPRINT_HIGH_IMPACT_PATHS = new Set([
  "status",
  "primary_gtm_motion",
  "product_weight_pct",
  "distribution_weight_pct",
  "channel_plans_json",
  "launch_target_date",
  "launched_at",
  "bottleneck_verdict",
  "bottleneck_evidence_json",
  "target_entity_id",
  "target_entity_type",
]);
const alwaysStrict = new Set([
  "workspace_charter",
  "workspace_skill_override",
  "north_star_metric",
  "check_rule",
  "spec_document",
  "decision_log",
]);
const automaticFields: Record<string, readonly string[]> = {
  clustered_issue: ["friction_category", "competitor_mentions", "segment_breakdown"],
  issue_evidence_link: [
    "issue_id",
    "source_type",
    "external_ref_id",
    "signal_id",
    "signal_timestamp",
    "evidence_stage",
    "source",
    "metadata",
  ],
  strategic_bet: [
    "duration_p50_days",
    "duration_p90_days",
    "duration_confidence",
    "estimated_duration_days",
    "ai_duration_rationale",
  ],
  opportunity_node: ["evidence_summary"],
  opportunity_edge: ["weight"],
  capability_matrix_cell: ["parity_status", "evidence_diff_ids", "evidence_snapshot_ids", "evidence_summary"],
};

export function computeCanonicalSnapshotSha256(snapshot: unknown): string {
  return createHash("sha256").update(canonicalize(snapshot)).digest("hex");
}

export function validPatch(ops: unknown): ops is JsonPatchOp[] {
  return (
    Array.isArray(ops) &&
    ops.length >= 1 &&
    ops.length <= 100 &&
    ops.every((item) => {
      if (
        !item ||
        typeof item !== "object" ||
        !["add", "replace", "remove", "test"].includes(item.op) ||
        typeof item.path !== "string" ||
        item.path.length > 512 ||
        !/^\/[a-z][a-z0-9_]*(?:\/[^/]+)*$/.test(item.path) ||
        /~(?![01])/.test(item.path) ||
        (item.op !== "remove" && !Object.hasOwn(item, "value"))
      )
        return false;
      const fields: string[] = item.path.slice(1).split("/");
      return (
        !FORBIDDEN_PATCH_POINTERS.has(fields[0]!) &&
        fields.every((f) => !["__proto__", "constructor", "prototype"].includes(f))
      );
    })
  );
}

export function applyPatch(before: Snapshot | null, ops: unknown): Snapshot {
  if (!validPatch(ops))
    throw Object.assign(new Error("Invalid or protected JSON Patch pointer"), {
      statusCode: 422,
      code: "INVALID_JSON_PATCH",
    });
  try {
    return jsonpatch.applyPatch(before ?? {}, ops, true, false, true).newDocument;
  } catch {
    throw Object.assign(new Error("Patch does not match current entity"), {
      statusCode: 422,
      code: "INVALID_JSON_PATCH",
    });
  }
}

export interface MutationPolicyInput {
  humanSponsorRole: string;
  allowedEntityScopes: readonly string[];
  targetEntityType: string;
  patchOps: unknown[];
  currentEntityState: Snapshot | null;
  taintedContextWarning: boolean;
  taintedAcrossPriorEpochs?: boolean;
  /** Derived from the in-process caller, never from a request body. */
  trustedDeterministic?: boolean;
  workspacePolicy: Record<string, AutonomyTier | undefined>;
  tier1CountLast5Min: number;
  tier1Cap5Min?: number;
}
export interface PolicyDecision {
  allowed: boolean;
  effectiveTier: AutonomyTier;
  escalationReason?: string;
  circuitBreakerTripped: boolean;
}

export function evaluateMutationPolicy(input: MutationPolicyInput): PolicyDecision {
  const decision = (effectiveTier: AutonomyTier, escalationReason?: string, allowed = true) => ({
    allowed,
    effectiveTier,
    escalationReason,
    circuitBreakerTripped: escalationReason === "TIER1_CIRCUIT_BREAKER_TRIPPED",
  });
  const strict = "tier_2_strict_hitl";
  const { targetEntityType: type, patchOps: ops, currentEntityState: current } = input;
  if (!["owner", "product_lead", "engineer"].includes(input.humanSponsorRole))
    return decision(strict, "VIEWER_READ_ONLY", false);
  if (!input.allowedEntityScopes.includes(type)) return decision(strict, "ENTITY_OUT_OF_BRIDGE_SCOPE", false);
  if (!validPatch(ops)) return decision(strict, "FORBIDDEN_POINTER", false);
  if (ops.some((op) => op.op === "remove")) return decision(strict, "DESTRUCTIVE_REMOVE_LOCK");
  if (input.taintedContextWarning !== false || input.taintedAcrossPriorEpochs)
    return decision(
      strict,
      ["market_opportunity", "pivot_analysis", "gtm_launch_blueprint"].includes(type)
        ? "FORCED_TIER_2_TAINTED_CONTEXT"
        : "TAINTED_CONTEXT_MANDATORY_HITL",
    );
  if (alwaysStrict.has(type)) return decision(strict, "HIGH_IMPACT_ENTITY_LOCK");
  const roots = ops.map((op) => op.path.split("/")[1]!);
  if (type === "market_opportunity" && roots.some((field) => MARKET_OPPORTUNITY_HIGH_IMPACT_PATHS.has(field)))
    return decision(strict, "MARKET_OPPORTUNITY_ANTI_SLOP_LOCK");
  if (type === "pivot_analysis" && roots.some((field) => PIVOT_ANALYSIS_HIGH_IMPACT_PATHS.has(field)))
    return decision(strict, "PIVOT_DECISION_LOCK");
  if (
    type === "gtm_launch_blueprint" &&
    roots.some((field) => GTM_LAUNCH_BLUEPRINT_HIGH_IMPACT_PATHS.has(field))
  )
    return decision(strict, "GTM_LAUNCH_BLUEPRINT_LOCK");
  if (type === "strategic_bet" && roots.some((field) => STRATEGIC_BET_HIGH_IMPACT_PATHS.has(field)))
    return decision(strict, "BET_LIFECYCLE_LOCK");
  if (type === "capability_matrix_cell" && current?.parity_status !== "unknown")
    return decision(strict, "CAPABILITY_FLIP_LOCK");
  const configured = input.workspacePolicy[type] ?? "tier_0_suggest";
  if (configured === "tier_0_suggest" || configured === strict) return decision(configured);
  if (
    configured !== "tier_1_guarded_auto" ||
    !input.trustedDeterministic ||
    !roots.every((field) => automaticFields[type]?.includes(field))
  )
    return decision(strict, "REQUIRES_TRUSTED_DETERMINISTIC_SOURCE");
  if (input.tier1CountLast5Min >= Math.min(input.tier1Cap5Min ?? 10, 10))
    return decision(strict, "TIER1_CIRCUIT_BREAKER_TRIPPED");
  return decision("tier_1_guarded_auto");
}

/** Sliding window based on server time. A rejected request never extends the window. */
export const RESERVE_WINDOW_LUA = `
local now = redis.call('TIME')
local ms = tonumber(now[1])*1000 + math.floor(tonumber(now[2])/1000)
local window, cap = tonumber(ARGV[1]), tonumber(ARGV[2])
redis.call('ZREMRANGEBYSCORE',KEYS[1],'-inf',ms-window)
local count = redis.call('ZCARD',KEYS[1])
local burst = tonumber(ARGV[4]) or cap
if count >= burst then return -1 end
local remaining = burst-count-1
-- Only callers with a documented burst tier opt in. No refill is applied to
-- the five-minute autonomy circuit breaker, API keys or authentication.
if burst > cap then
  local bucket=KEYS[1]..':bucket'
  local saved=redis.call('HMGET',bucket,'at','tokens')
  local elapsed=math.max(0,ms-(tonumber(saved[1]) or ms))
  local tokens=math.min(cap,(tonumber(saved[2]) or math.max(0,cap-count))+elapsed*cap/window)
  if tokens<1 then return -1 end
  redis.call('HSET',bucket,'at',ms,'tokens',tokens-1)
  redis.call('PEXPIRE',bucket,window)
  remaining=math.min(remaining,math.floor(tokens-1))
end
redis.call('ZADD',KEYS[1],ms,ARGV[3])
redis.call('PEXPIRE',KEYS[1],window)
return remaining`;
