import { z } from "zod";

// Aligned 1-to-1 with EPISTEMIC_CLASSES in `03_product_domain_model.md`
export const EpistemicClassSchema = z.enum([
  "observed_fact",
  "deterministic_computation",
  "ai_synthesis",
  "unverified_hypothesis",
  "human_decision",
]);

// Aligned 1-to-1 with GROUNDING_VERDICTS in `03_product_domain_model.md`
export const GroundingVerdictSchema = z.enum([
  "grounded",
  "partially_grounded",
  "abstained_insufficient_evidence",
  "conflicting_evidence",
]);

export const GroundingBasisSchema = z.enum([
  "workspace_evidence",
  "product_and_site_context",
  "general_advisory",
]);
export type GroundingBasis = z.infer<typeof GroundingBasisSchema>;

export const ContextSourceSchema = z.enum([
  "customer_reports",
  "posthog_analytics",
  "product_website",
  "local_codebase",
  "workspace_plan",
]);
export type ContextSource = z.infer<typeof ContextSourceSchema>;

// Aligned 1-to-1 with EXPERT_LENSES in `03` & CopilotLensId in `08` (plus outcome_auditor sub-lens)
export const ExpertLensSchema = z.enum([
  "cpo_skeptic",
  "discovery_coach",
  "competitive_strategist",
  "unit_economics_cfo",
  "spec_eval_architect",
  "gtm_launch_director",
  "outcome_auditor", // Routes to doshi-lno-outcome-auditor (also selectable inside cpo_skeptic)
]);

// Aligned 1-to-1 with EvidenceCitation in `03_product_domain_model.md`
export const EvidenceCitationSchema = z.object({
  citationId: z.string().regex(/^ev_(sig|surf|cust|comp|ost|bet|calc|repo|mkt)_[a-z0-9]{8,24}$/),
  epistemicClass: EpistemicClassSchema,
  sourceKind: z.enum([
    "clickhouse_query",
    "product_signal",
    "ai_eval_trace",
    "clustered_issue",
    "competitor_snapshot",
    "competitor_diff",
    "capability_cell",
    "metric_node",
    "spec_document",
    "decision_log",
    "market_opportunity",
    "pivot_analysis",
    "gtm_launch_blueprint",
    "repo_code_span",
    "product_website",
  ]),
  sourceId: z.string(),
  sourceUri: z.string(), // Deep link into ProdSpan view (/signals?q=..., /competitors/diffs/...) or repo URL
  contentHash: z.string().nullable(), // SHA-256 of canonical underlying payload/snapshot
  spanStart: z.number().int().nonnegative().nullable(),
  spanEnd: z.number().int().nonnegative().nullable(),
  queryRef: z
    .object({
      pqlQuery: z.string(),
      compiledSqlHash: z.string(),
      executedAt: z.string().datetime(),
      rowCount: z.number().int().nonnegative(),
    })
    .nullable(),
  excerpt: z.string().max(600), // Exact grounded quote or formatted metric summary
  stalenessDays: z.number().int().nonnegative().default(0),
  verificationStatus: z.enum(["verified", "stale", "unverified_stripped"]),
  authoritativeNumbers: z
    .array(
      z.object({
        entity: z.string().min(1), // Canonical subject/dimension slug or ID (e.g., 'sso-enterprise', 'rival-flow', 'ai-copilot')
        dimension: z.string().optional(), // Optional secondary slice (e.g., 'enterprise', 'p90_power_user', 'v2.14.0')
        label: z.string(), // Metric key (e.g., 'arr_at_risk_usd', 'gross_margin_pct', 'dropoff_delta_pct')
        value: z.number(),
        unit: z.enum(["count", "usd", "pct", "bps", "ms", "ratio", "days", "score"]),
      }),
    )
    .default([]),
});

// Unified 11-Card Generative UI Registry aligned across `03`, `08`, `09`, and `13`
export const GenerativeCardTypeSchema = z.enum([
  "cagan_four_risk", // CaganFourRiskCard
  "dhm_scorecard", // DHMScorecardWidget
  "pricing_margin_simulator", // PricingMarginSimulatorCard
  "counter_strategy_diff", // CounterStrategyDiffCard
  "spec_prd_diff", // SpecPRDDiffCard
  "abstention_evidence", // AbstentionEvidenceCard (first-class insufficient-evidence state)
  "ost_diagnostic", // OSTDiagnosticCard (extensible)
  "lno_outcome_audit", // LNOAuditCard (extensible)
  "unicorn_opportunity_card",
  "gtm_launch_blueprint_card",
  "decision_playbook", // DecisionPlaybookCard (#9: verdict, duration rail, role checklists, kill criteria & 1-click agent handoff)
]);

export const AbstentionCardSchema = z.object({
  cardType: z.literal("abstention_evidence"),
  reason: z.string(),
  nextStep: z.string(),
  sampleSize: z.number().int().nonnegative(),
  accounts: z.number().int().nonnegative(),
  currentInterval: z.string().optional(),
  previousInterval: z.string().optional(),
  requiredObservations: z.number().int().nonnegative().nullish(),
  citationIds: z.array(z.string()),
  emptyWorkspace: z.boolean().optional(),
  hasWebsite: z.boolean().optional(),
});

export const ProductWebsitePageSchema = z
  .object({
    url: z.string().optional(),
    path: z.string().default("/"),
    kind: z.string().default("other"),
    title: z.string().default(""),
    meta_description: z.string().default(""),
    headings: z.array(z.string()).default([]),
    ctas: z.array(z.string()).default([]),
    pricing_cues: z.array(z.string()).default([]),
    text_excerpt: z.string().default(""),
    status: z.number().int().optional(),
    content_sha256: z.string().optional(),
  })
  .passthrough();

export const ProductWebsiteSnapshotSchema = z
  .object({
    schema_version: z.string().optional(),
    origin: z.string().default(""),
    entry_url: z.string().default(""),
    crawled_at: z.string().optional(),
    site_title: z.string().default(""),
    meta_description: z.string().default(""),
    value_proposition: z.string().default(""),
    headings: z.array(z.string()).default([]),
    ctas: z.array(z.string()).default([]),
    pricing_cues: z.array(z.string()).default([]),
    key_routes: z
      .array(
        z
          .object({
            path: z.string().default("/"),
            label: z.string().default(""),
            kind: z.string().default("other"),
          })
          .passthrough(),
      )
      .default([]),
    summary_excerpt: z.string().default(""),
    pages_crawled: z.number().int().nonnegative().default(0),
    pages_skipped: z.number().int().nonnegative().default(0),
    injection_patterns_stripped: z.number().int().nonnegative().default(0),
    pages: z.array(ProductWebsitePageSchema).default([]),
  })
  .passthrough();
export type ProductWebsiteSnapshot = z.infer<typeof ProductWebsiteSnapshotSchema>;
export const OpportunityDiagnosticSchema = z.object({
  cardType: z.literal("ost_diagnostic"),
  subjectTitle: z.string(),
  obstacle: z.string(),
  threeCandidateSolutions: z.array(z.string()).min(3),
  evidence: z.string(),
  recommendation: z.string(),
  citationIds: z.array(z.string()),
});
export const OutcomeAuditSchema = z.object({
  cardType: z.literal("lno_outcome_audit"),
  missedOutcomes: z.array(z.string()),
  reviewForOpportunityCost: z.array(z.string()),
  nextStep: z.string(),
  citationIds: z.array(z.string()),
});

// Aligned 1-to-1 with @prodspan/domain canonical enums (`03_product_domain_model.md` & `19_verify_ai_product.md` §2)
export const CaganRiskLevelSchema = z.enum(["low", "medium", "high", "unvalidated"]);
export const CaganBetVerdictSchema = z.enum([
  "KILL",
  "PAUSE_FOR_DISCOVERY",
  "RE_SCOPE",
  "PROCEED_WITH_GUARDRAILS",
]);
export const LnoCategorySchema = z.enum(["leverage", "neutral", "overhead"]);
export const CounterStrategyDispositionSchema = z.enum([
  "ignore_feature_envy",
  "fast_follow_parity",
  "asymmetric_counter",
  "leapfrog_differentiate",
]);
export const GreenwaldBarrierSchema = z.enum([
  "supply_side_cost_advantage",
  "demand_side_captivity",
  "economies_of_scale",
  "regulatory_or_platform_lock",
  "none",
]);

export const CaganFourRiskCardPayloadSchema = z.object({
  cardType: z.literal("cagan_four_risk"),
  issueReview: z
    .object({
      id: z.string().uuid(),
      summary: z.string(),
      surface: z.string(),
      kind: z.string(),
      release: z.string(),
      accounts: z.number().int().nonnegative(),
      signals: z.number().int().nonnegative(),
    })
    .optional(),
  betId: z.string().uuid().nullable(),
  subjectTitle: z.string(),
  verdict: CaganBetVerdictSchema,
  lnoTag: LnoCategorySchema,
  risks: z.object({
    value: z.object({ level: CaganRiskLevelSchema, rationale: z.string(), citationIds: z.array(z.string()) }),
    usability: z.object({
      level: CaganRiskLevelSchema,
      rationale: z.string(),
      citationIds: z.array(z.string()),
    }),
    feasibility: z.object({
      level: CaganRiskLevelSchema,
      rationale: z.string(),
      citationIds: z.array(z.string()),
    }),
    viability: z.object({
      level: CaganRiskLevelSchema,
      rationale: z.string(),
      citationIds: z.array(z.string()),
    }),
  }),
  premortem6m: z.string(),
  opportunityCost: z.object({
    displacedWork: z.string(),
    arrAtRiskUsd: z.number().nullable(),
    citationIds: z.array(z.string()),
  }),
  cheapestFalsificationTest: z.string(),
});

export const DHMScorecardPayloadSchema = z.object({
  cardType: z.literal("dhm_scorecard"),
  subjectTitle: z.string(),
  competitorId: z.string().uuid().nullable(),
  disposition: CounterStrategyDispositionSchema,
  delightScore: z.number().min(0).max(5),
  hardToCopyScore: z.number().min(0).max(5),
  greenwaldBarrier: GreenwaldBarrierSchema,
  marginEnhancingScore: z.number().min(0).max(5),
  compositeScore: z.number().int().min(0).max(100), // Deterministic: round(((delight + hardToCopy + margin) / 15) * 100)
  churnMentions90d: z.number().int().nonnegative(),
  exposedArrUsd: z.number().nonnegative(),
  citationIds: z.array(z.string()).min(1),
});

export const PricingMarginSimulatorPayloadSchema = z.object({
  cardType: z.literal("pricing_margin_simulator"),
  surfaceId: z.string().uuid().nullable(),
  calcEvidenceId: z.string().regex(/^ev_calc_/), // Mandatory deterministic calculator provenance
  baselineGrossMarginPct: z.number(),
  projectedGrossMarginPct: z.number(),
  p90PowerUserMarginPct: z.number(),
  monthlyAiCogsBeforeUsd: z.number(),
  monthlyAiCogsAfterUsd: z.number(),
  monthlySavingsUsd: z.number(),
  grossMarginDeltaBps: z.number().int(),
  sensitivityMatrix3x3: z
    .array(
      z.object({
        cacheHitRate: z.number(),
        retryMultiplier: z.number(),
        grossMarginPct: z.number(),
        monthlyAiCogsUsd: z.number(),
      }),
    )
    .length(9),
  marginAlerts: z.array(z.string()),
});

export const CounterStrategyDiffPayloadSchema = z.object({
  cardType: z.literal("counter_strategy_diff"),
  competitorId: z.string().uuid(),
  diffEventId: z.string().uuid(),
  disposition: CounterStrategyDispositionSchema,
  competitorMoveSummary: z.string(),
  threatScore: z.number().min(0).max(100),
  exposedArrUsd: z.number().nonnegative(),
  recommendedCounterAction: z.string(),
  lnoClassification: LnoCategorySchema,
  citationIds: z.array(z.string()).min(1),
});

export const SpecPRDDiffPayloadSchema = z.object({
  cardType: z.literal("spec_prd_diff"),
  actionId: z.string().uuid().nullable(),
  specTitle: z.string(),
  gitRepoPath: z.string(),
  nonGoals: z.array(z.string()).min(2),
  pqlGuardrail: z.string(),
  pqlValidated: z.boolean(),
  markdownPreview: z.string(),
  acceptanceEvals: z
    .array(
      z.object({
        evalId: z.string(),
        assertion: z.string(),
        verificationMethod: z.enum(["unit_test", "playwright_e2e", "clickhouse_metric", "llm_eval_gate"]),
        passCriterion: z.string(),
      }),
    )
    .min(3),
  requiresHumanApproval: z.literal(true),
  citationIds: z.array(z.string()).min(1),
});

// 9th Generative UI Card — Actionable Decision Playbook + 1-Click Agent Handoff (aligned 1:1 with `03` & `05`/`08`)
export const PlaybookStepSchema = z.object({
  stepOrder: z.number().int().positive(),
  title: z.string().min(5).max(140),
  concreteAction: z.string().min(10),
  doneCriteria: z.string().min(8),
  estimatedHours: z.number().positive().nullable().optional(),
  linkedEntityId: z.string().uuid().nullable().optional(),
  linkedMutationId: z.string().uuid().nullable().optional(),
  citationIds: z.array(z.string()).default([]),
});

export const PlaybookAntiThesisRiskSchema = z.object({
  risk: z.string().min(10),
  severity: z.enum(["critical", "high", "medium", "low", "info"]),
  mitigation: z.string().min(10),
  citationIds: z.array(z.string()).default([]),
});

export const PlaybookKillCriterionSchema = z.object({
  metricId: z.string().uuid().nullable().optional(),
  condition: z.string().min(8),
  checkpointDays: z.number().int().positive(),
  actionOnTrigger: z.string().min(8),
});

export const PlaybookHandoffStatusSchema = z.enum([
  "not_dispatched",
  "queued",
  "dispatched",
  "in_progress",
  "completed",
  "failed",
  "cancelled",
]);

export const AiConnectionStatusSchema = z.enum(["connected", "degraded", "disconnected", "revoked", "error"]);

export const DecisionPlaybookCardPayloadSchema = z.object({
  cardType: z.literal("decision_playbook"),
  playbookId: z.string().uuid(),
  targetEntityType: z.enum([
    "product_surface",
    "north_star_metric",
    "clustered_issue",
    "issue_evidence_link",
    "opportunity_node",
    "opportunity_edge",
    "strategic_bet",
    "competitor_diff",
    "capability_matrix_cell",
    "check_rule",
    "spec_document",
    "decision_log",
    "market_opportunity",
    "pivot_analysis",
    "gtm_launch_blueprint",
  ]),
  targetEntityId: z.string().uuid().nullable(),
  title: z.string(),
  verdict: z.enum(["build", "iterate", "validate_first", "counter_competitor", "defer", "kill", "pivot"]),
  horizonDays: z.number().int().positive(),
  executiveRationale: z.string().min(15),
  durationCalcEvidenceId: z
    .string()
    .regex(/^ev_calc_/)
    .nullable(), // Bound to forecast_bet_duration when quantitative
  evidenceCitations: z.array(z.string()).min(1),
  antiThesisRisks: z.array(PlaybookAntiThesisRiskSchema).min(1).max(5),
  roleInstructions: z.object({
    pm_cpo: z.array(PlaybookStepSchema).min(1).max(7),
    product_engineer: z.array(PlaybookStepSchema).min(1).max(7),
    design_research: z.array(PlaybookStepSchema).min(1).max(7),
    gtm_growth: z.array(PlaybookStepSchema).min(1).max(7),
  }),
  killCriteria: z.array(PlaybookKillCriterionSchema).min(1).max(4),
  handoffStatus: PlaybookHandoffStatusSchema.default("not_dispatched"),
  agentHandoffPayload: z.object({
    recommendedAgents: z
      .array(z.enum(["claude_code", "codex_cli", "antigravity", "cursor", "gemini_cli"]))
      .min(1),
    targetRepoPaths: z.array(z.string()).default([]),
    specDocumentId: z.string().uuid().nullable().optional(),
    acceptanceEvals: z
      .array(
        z.object({
          evalId: z.string(),
          assertion: z.string(),
          verificationMethod: z.enum(["unit_test", "playwright_e2e", "clickhouse_metric", "llm_eval_gate"]),
          passCriterion: z.string(),
        }),
      )
      .min(2),
    orderedEngineeringPrompt: z.string().min(80), // Scrubbed by Mandatory Handoff Prompt-Injection Firewall
    guardrailConstraints: z.array(z.string()).min(1),
    allowedMutationProposalScopes: z
      .array(
        z.enum([
          "product_surface",
          "north_star_metric",
          "clustered_issue",
          "issue_evidence_link",
          "opportunity_node",
          "opportunity_edge",
          "strategic_bet",
          "competitor_diff",
          "capability_matrix_cell",
          "check_rule",
          "spec_document",
          "decision_log",
          "market_opportunity",
          "pivot_analysis",
          "gtm_launch_blueprint",
        ]),
      )
      .default(["spec_document", "clustered_issue", "issue_evidence_link"]),
    executionMode: z.literal("plan_first_human_confirmed"),
    handoffFirewallPassed: z.literal(true),
  }),
});

const capacity = z.number().positive().max(1e10);
const adoption = z.number().min(0.000001).max(0.999999);
export const horizonSchema = z
  .object({
    carryingCapacityK: capacity.int(),
    initialAdoptionPct: adoption.default(0.05),
    month6AdoptionPct: adoption.default(0.4),
    agentTopologyPreset: z
      .enum(["single_turn", "rag", "multi_agent_star", "mcp_orchestrated"])
      .default("single_turn"),
    promptReuseRatioR: z.number().min(0).max(1).default(0.5),
    workdayPeakHours: z.number().positive().max(24).default(8),
    paygoTpmLimit: capacity,
    paygoRpmLimit: capacity,
    ptuProfile: z
      .object({
        tpmPerPtu: capacity,
        minPtus: capacity.int(),
        incrementPtus: capacity.int(),
        monthlyUsdPerPtu: capacity,
        reserved1YrDiscountPct: z.number().min(0).max(100).default(0),
      })
      .optional(),
  })
  .refine(
    (v) => v.month6AdoptionPct >= v.initialAdoptionPct,
    "Month 6 adoption must be at least the starting share",
  );
export const SimulateMarginImpactInputSchema = z.object({
  finopsHorizon: horizonSchema.optional(),
  hydrate_from_surface_id: z.string().uuid().optional(),
  active_paying_accounts: z.number().int().positive(),
  arpu_monthly_usd: z.number().positive(),
  requests_per_account_per_month: z.number().positive(),
  p90_power_user_request_multiplier: z.number().min(1).max(50).default(5.0),
  avg_input_tokens: z.number().int().positive(),
  avg_output_tokens: z.number().int().positive(),
  prompt_cache_enabled: z.boolean().default(true), // Guards cache_write_multiplier: when false (or h === 0 uncached), input multiplier is strictly 1.0x!
  cacheable_prefix_ratio: z.number().min(0).max(1).default(0.75), // Share of input tokens in static cacheable Zones 0-3
  prompt_cache_hit_rate: z.number().min(0).max(0.98),
  cache_read_discount_factor: z.number().min(0.05).max(1.0).default(0.1), // 0.10 Anthropic, 0.25-0.50 OpenAI
  cache_write_multiplier: z.number().min(1.0).max(2.0).default(1.25),
  retry_and_agent_step_multiplier: z.number().min(1.0).max(20.0).default(1.0),
  input_cost_per_1m_tokens_usd: z.number().nonnegative(),
  output_cost_per_1m_tokens_usd: z.number().nonnegative(),
  non_ai_infra_cogs_per_account_usd: z.number().nonnegative().default(2.5),
  payment_processing_fee_pct: z.number().min(0).max(15).default(2.9),
  // Optional "After" scenario overrides for before/after comparison
  proposed_overrides: z
    .object({
      prompt_cache_enabled: z.boolean().optional(),
      cacheable_prefix_ratio: z.number().min(0).max(1).optional(),
      prompt_cache_hit_rate: z.number().min(0).max(0.98).optional(),
      retry_and_agent_step_multiplier: z.number().min(1.0).max(20.0).optional(),
      input_cost_per_1m_tokens_usd: z.number().nonnegative().optional(),
      output_cost_per_1m_tokens_usd: z.number().nonnegative().optional(),
      arpu_monthly_usd: z.number().positive().optional(),
      model_routing_cheap_share_pct: z.number().min(0).max(100).optional(),
      cheap_model_cost_ratio: z.number().min(0.02).max(1.0).optional(),
    })
    .optional(),
});

export const MutableEntityTypeSchema = z.enum([
  "product_surface",
  "north_star_metric",
  "clustered_issue",
  "issue_evidence_link",
  "opportunity_node",
  "opportunity_edge",
  "strategic_bet",
  "competitor_diff",
  "capability_matrix_cell",
  "check_rule",
  "spec_document",
  "decision_log",
  "market_opportunity",
  "pivot_analysis",
  "gtm_launch_blueprint",
  "workspace_charter",
  "workspace_skill_override",
]);

export const AutonomyTierSchema = z.enum([
  "tier_0_suggest", // Default: stages RFC 6902 patch in /ai/inbox & inline AiMutationDiffChip
  "tier_1_guarded_auto", // Opt-in reversible low-blast-radius auto-apply w/ instant 1-click Undo & 10/5m cap
  "tier_2_strict_hitl", // Mandatory human approval via POST /v1/ai/mutations/:mutationId/approve
]);

export const ForecastBetDurationInputSchema = z.object({
  bet_id: z.string().uuid().optional(),
  surface_id: z.string().uuid().optional(),
  base_scope_story_points_or_eng_days: z.number().positive().max(365),
  engineers_allocated: z.number().min(0.5).max(12).default(2),
  feasibility_risk_level: z.enum(["low", "medium", "high", "unvalidated"]).default("unvalidated"),
  open_dependency_blockers: z.number().int().min(0).max(20).default(0),
  blocker_avg_wait_days: z.number().min(0).max(30).default(3.5),
  repo_touched_modules_count: z.number().int().min(1).max(50).optional(), // Hydrated from read_repo_specs_via_mcp
  start_date_iso: z.string().date().optional(),
  scope_cut_candidates: z
    .array(
      z.object({
        label: z.string(),
        eng_days_saved: z.number().positive(),
      }),
    )
    .max(5)
    .optional(),
});

const ToolPlaybookStepSchema = z.object({
  step_order: z.number().int().positive(),
  title: z.string().min(5).max(140),
  concrete_action: z.string().min(10),
  done_criteria: z.string().min(8),
  estimated_hours: z.number().positive().nullable().optional(),
  linked_entity_id: z.string().uuid().nullable().optional(),
  linked_mutation_id: z.string().uuid().nullable().optional(),
  citation_ids: z.array(z.string()).default([]),
});

export const GenerateDecisionPlaybookInputSchema = z.object({
  target_entity_type: MutableEntityTypeSchema,
  target_entity_id: z.string().uuid().nullable(),
  title: z.string().min(8).max(160),
  verdict: z.enum(["build", "iterate", "validate_first", "counter_competitor", "defer", "kill", "pivot"]),
  horizon_days: z.number().int().positive().max(365),
  executive_rationale: z.string().min(15).max(1_000),
  duration_calc_evidence_id: z
    .string()
    .regex(/^ev_calc_/)
    .nullable(),
  evidence_citations: z.array(z.string().regex(/^ev_/)).min(1),
  anti_thesis_risks: z
    .array(
      z.object({
        risk: z.string().min(10),
        severity: z.enum(["critical", "high", "medium", "low", "info"]),
        mitigation: z.string().min(10),
        citation_ids: z.array(z.string()).default([]),
      }),
    )
    .min(1)
    .max(5),
  role_instructions: z.object({
    pm_cpo: z.array(ToolPlaybookStepSchema).min(1).max(7),
    product_engineer: z.array(ToolPlaybookStepSchema).min(1).max(7),
    design_research: z.array(ToolPlaybookStepSchema).min(1).max(7),
    gtm_growth: z.array(ToolPlaybookStepSchema).min(1).max(7),
  }),
  kill_criteria: z
    .array(
      z.object({
        metric_id: z.string().uuid().nullable().optional(),
        condition: z.string().min(8),
        checkpoint_days: z.number().int().positive(),
        action_on_trigger: z.string().min(8),
      }),
    )
    .min(1)
    .max(4),
  agent_handoff_payload: z.object({
    recommended_agents: z
      .array(z.enum(["claude_code", "codex_cli", "antigravity", "cursor", "gemini_cli"]))
      .min(1),
    target_repo_paths: z.array(z.string()).default([]),
    spec_document_id: z.string().uuid().nullable().optional(),
    acceptance_evals: z
      .array(
        z.object({
          eval_id: z.string(),
          assertion: z.string(),
          verification_method: z.enum(["unit_test", "playwright_e2e", "clickhouse_metric", "llm_eval_gate"]),
          pass_criterion: z.string(),
        }),
      )
      .min(2),
    ordered_engineering_prompt: z.string().min(80), // Passed through Handoff Firewall before persistence/dispatch
    guardrail_constraints: z.array(z.string()).min(1),
    allowed_mutation_proposal_scopes: z
      .array(MutableEntityTypeSchema)
      .default(["spec_document", "clustered_issue", "issue_evidence_link"]),
    execution_mode: z.literal("plan_first_human_confirmed"),
  }),
});

export const SkillFrontmatterSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  version: z.string().regex(/^\d+\.\d+\.\d+$/),
  lens_name: z.string(), // Displayed in UI lens selector (doc 08)
  short_label: z.string(),
  required_tools: z.array(z.string()).min(1), // Enforced: verifier warns if required tools were skipped
  output_card_type: GenerativeCardTypeSchema,
  min_evidence_policy: z.object({
    min_unique_accounts: z.number().int().min(0),
    min_signal_sample_n: z.number().int().min(0),
    max_snapshot_staleness_days: z.number().int().min(1),
  }),
  max_token_budget: z.number().int().min(400).max(2500),
  trigger_intents: z.array(z.string()).min(1),
  anti_patterns_blocked: z.array(z.string()).min(1),
});
const growthBase = z.object({
  href: z.string().regex(/^\/(?:radar|launch)(?:\?|$)/),
  subjectTitle: z.string(),
  productWeightPct: z.number().min(0).max(100),
  citationIds: z.array(z.string().regex(/^ev_(mkt|calc|sig)_[a-z0-9]{8,24}$/)).min(1),
});
export const UnicornOpportunityCardPayloadSchema = growthBase.extend({
  cardType: z.literal("unicorn_opportunity_card"),
  opportunityId: z.string().uuid().optional(),
  synthetic: z.boolean(),
  passed: z.boolean(),
  ceiling: z.number(),
  distribution: z.number(),
  power: z.string().nullable(),
  pain: z.number().int(),
  domains: z.number().int(),
  wedge: z.string(),
  budget: z.string(),
  ceilingDiagnosis: z.string(),
  whyNow: z.string(),
  reasons: z.array(z.string()),
  score: z.number(),
});
const optionalMetric = z
  .number()
  .nullable()
  .transform((value) => (value != null && Number.isFinite(value) ? value : null));
export const GtmLaunchBlueprintCardPayloadSchema = growthBase.extend({
  cardType: z.literal("gtm_launch_blueprint_card"),
  blueprintId: z.string().uuid().optional(),
  inputs: z.record(z.unknown()).optional(),
  motion: z.string(),
  verdict: z.string(),
  stage: z.string().optional(),
  next: z.string(),
  scenario: z.boolean(),
  budget: z.number(),
  price: z.number(),
  margin: z.number(),
  ops: z.array(z.string()),
  activation: optionalMetric,
  retention: optionalMetric,
  clips: optionalMetric,
  cac: optionalMetric,
  payback: optionalMetric,
  observedCac: optionalMetric,
  observedPayback: optionalMetric,
  observedSignups: optionalMetric,
  observedActivated: optionalMetric.optional(),
});
