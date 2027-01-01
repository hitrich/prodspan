import { assistantIds } from "@prodspan/domain/helpers";
import { z } from "zod";
import { providers } from "./store.js";
import {
  ContextSourceSchema,
  ExpertLensSchema,
  MutableEntityTypeSchema,
  EvidenceCitationSchema,
  GenerativeCardTypeSchema,
  GroundingBasisSchema,
  GroundingVerdictSchema,
  EpistemicClassSchema,
} from "../schemas.js";
export const ExpertHelperSchema = z.enum(assistantIds);
export const ExpertSSEEventSchema = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("plan_proposed"),
    runId: z.string().uuid(),
    checkpointId: z.string().uuid(),
    threadId: z.string().uuid(),
    plan: z.record(z.unknown()),
    waiting: z.boolean(),
  }),
  z.object({
    type: z.literal("checkpoint_reached"),
    runId: z.string().uuid(),
    checkpointId: z.string().uuid(),
    epochIndex: z.number(),
    reason: z.enum(["user_paused", "pending_hitl_whitelist", "midstream_tool_error", "budget_70_pct_warn"]),
  }),
  z.object({
    type: z.literal("step_redirected"),
    runId: z.string().uuid(),
    checkpointId: z.string().uuid(),
    plan: z.record(z.unknown()),
  }),
  z.object({
    type: z.literal("compaction_notice"),
    runId: z.string().uuid(),
    epochIndex: z.number(),
    tainted: z.boolean(),
  }),
  z.object({
    type: z.literal("polygraph_audit"),
    runId: z.string().uuid(),
    verdict: z.string(),
    evidenceCount: z.number(),
    inputHash: z.string(),
  }),
  z.object({
    type: z.literal("meta"),
    runId: z.string().uuid(),
    epochId: z.number().int().nonnegative(),
    threadId: z.string().uuid(),
    messageId: z.string().uuid(),
    lens: ExpertLensSchema,
    helperId: ExpertHelperSchema.optional(),
    activeSkills: z
      .array(
        z.object({
          skillId: z.string(),
          version: z.string(),
          sha256: z.string(),
        }),
      )
      .min(1)
      .max(2),
    provider: z.string(),
    modelId: z.string(),
    promptCacheHit: z.boolean(),
    mode: z.enum(["llm_grounded", "deterministic_fallback"]),
    groundingBasis: GroundingBasisSchema.optional(),
    contextSources: z.array(ContextSourceSchema).optional(),
    startedAt: z.string().datetime(),
  }),
  z.object({
    type: z.literal("context_bound"),
    runId: z.string().uuid(),
    snapshotId: z.string(),
    resolvedFilters: z.array(z.string()),
  }),
  z.object({
    type: z.literal("tool_start"),
    runId: z.string().uuid(),
    callId: z.string(),
    toolName: z.string(),
    label: z.string(),
    sanitizedArgs: z.record(z.unknown()),
    startedAtMs: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal("tool_result"),
    runId: z.string().uuid(),
    callId: z.string(),
    toolName: z.string(),
    durationMs: z.number().int().nonnegative(),
    status: z.enum(["ok", "timeout", "error"]),
    rowsScanned: z.number().int().nonnegative(),
    queryPreview: z.string().optional(),
    pqlEquivalent: z.string().optional(),
    dedupCacheHit: z.boolean(),
    injectionStrippedCount: z.number().int().nonnegative().default(0),
    citationIds: z.array(z.string()),
    citations: z.array(EvidenceCitationSchema).default([]), // Registered eagerly for live pill hover preview
  }),
  z.object({
    type: z.literal("text_delta"),
    runId: z.string().uuid(),
    blockId: z.string(),
    epistemicClass: EpistemicClassSchema,
    delta: z.string(),
  }),
  z.object({
    type: z.literal("ui_card_reserve"),
    runId: z.string().uuid(),
    cardId: z.string(),
    cardType: GenerativeCardTypeSchema,
    reservedHeightPx: z.number().int().min(120).max(720), // Enforces CLS = 0.000
    expectedSlots: z.number().int().min(1).max(12),
    schemaVersion: z.literal("1.0"),
  }),
  z.object({
    type: z.literal("ui_card_patch"),
    runId: z.string().uuid(),
    cardId: z.string(),
    patch: z.record(z.unknown()),
  }),
  z.object({
    type: z.literal("ui_card"),
    runId: z.string().uuid(),
    cardId: z.string(),
    cardType: GenerativeCardTypeSchema,
    verified: z.boolean(),
    helperId: ExpertHelperSchema.optional(),
    ui: z.string().max(256).optional(),
    uiOrigin: z.enum(["workspace", "model"]).optional(),
    modelFallback: z.boolean().optional(),
    groundingBasis: GroundingBasisSchema.optional(),
    contextSources: z.array(ContextSourceSchema).optional(),
    payload: z.record(z.unknown()), // Validated against strict per-card Zod schema in Section 1.7
  }),
  z.object({
    type: z.literal("proposed_action"),
    runId: z.string().uuid(),
    actionId: z.string().uuid(), // Backward-compatible alias equal to mutationId in ai_mutation_ledger
    mutationId: z.string().uuid(), // Primary key in ai_mutation_ledger
    actionType: z.enum([
      "DRAFT_STRATEGIC_BET",
      "DRAFT_OST_OPPORTUNITY",
      "DRAFT_SPEC_PRD",
      "DRAFT_CHECK_RULE",
      "DRAFT_DECISION_LOG",
      "DATA_MUTATION_PATCH", // System-wide RFC 6902 patch for any registered mutable entity
    ]),
    targetEntityType: MutableEntityTypeSchema,
    targetEntityId: z.string().uuid().nullable(),
    autonomyTier: z.enum(["tier_0_suggest", "tier_1_guarded_auto", "tier_2_strict_hitl"]),
    status: z.enum(["proposed", "auto_applied", "approved", "rejected", "rolled_back", "expired"]),
    originAgent: providers,
    title: z.string(),
    patchOps: z
      .array(
        z.object({
          op: z.enum(["add", "replace", "remove"]),
          path: z.string().startsWith("/"),
          value: z.unknown().optional(),
        }),
      )
      .min(1),
    diffPreview: z.string(),
    validationSummary: z.string(), // e.g. "PQL valid; 30d backtest would have fired 2 times"
    requiresHitlApproval: z.boolean(), // Always true for tier_0_suggest & tier_2_strict_hitl; false only for non-tainted tier_1_guarded_auto
    rollbackAvailable: z.boolean(), // true immediately upon tier_1_guarded_auto or human approve
    taintedContextWarning: z.boolean(), // true whenever ANY external data tool ran -> forces tier_2_strict_hitl!
    contentHash: z.string(),
    expiresAt: z.string().datetime(),
  }),
  z.object({
    type: z.literal("citation_audit"),
    runId: z.string().uuid(),
    groundingVerdict: GroundingVerdictSchema,
    groundingBasis: GroundingBasisSchema.optional(),
    contextSources: z.array(ContextSourceSchema).optional(),
    citationPrecision: z.number().min(0).max(1),
    verifiedCount: z.number().int().nonnegative(),
    unverifiedCount: z.number().int().nonnegative(),
    repairedClaims: z.array(z.string()),
    citations: z.record(EvidenceCitationSchema),
    missingEvidenceWarnings: z.array(
      z.object({
        code: z.enum([
          "SMALL_SAMPLE_SIZE",
          "NOT_STAT_SIGNIFICANT",
          "STALE_SNAPSHOT",
          "SINGLE_ACCOUNT_BIAS",
          "ZERO_EVIDENCE",
          "CONTRADICTORY_SIGNALS",
        ]),
        message: z.string(),
        recommendedDiscoveryStep: z.string(),
      }),
    ),
  }),
  z.object({
    type: z.literal("done"),
    runId: z.string().uuid(),
    messageId: z.string().uuid(),
    totalDurationMs: z.number().int().nonnegative(),
    provider: z.string().optional(),
    modelId: z.string().optional(),
    ttftMs: z.number().int().nonnegative().optional(),
    stepsExecuted: z.number().int().nonnegative(),
    groundingBasis: GroundingBasisSchema.optional(),
    contextSources: z.array(ContextSourceSchema).optional(),
    traceId: z.string(), // Links directly to ClickHouse ai_eval_traces
    tokenUsage: z.object({
      input: z.number().int().nonnegative(),
      cachedInput: z.number().int().nonnegative(),
      cacheHitRate: z.number().min(0).max(1),
      output: z.number().int().nonnegative(),
      costMicrosUsd: z.number().int().nonnegative(), // Exact integer micro-USD aligned with doc 09 & MASTER_PLAN
    }),
  }),
  z.object({
    type: z.literal("error"),
    runId: z.string().uuid(),
    code: z.enum([
      "CLICKHOUSE_TIMEOUT",
      "LLM_RATE_LIMIT",
      "LLM_UNCONFIGURED",
      "BUDGET_EXCEEDED",
      "ABORTED",
      "SCHEMA_INVALID",
    ]),
    message: z.string(),
    recoverable: z.boolean(),
    deterministicFallbackAvailable: z.boolean(),
  }),
]);
