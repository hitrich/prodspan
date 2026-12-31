// Wire enums mirror the PostgreSQL contract. Keep this file in sync with migrations.
export const WORKSPACE_ROLE_VALUES = ["owner", "product_lead", "engineer", "viewer"] as const;
export type WorkspaceRole = (typeof WORKSPACE_ROLE_VALUES)[number];
export const API_KEY_SCOPE_VALUES = [
  "ingest:write",
  "signals:read",
  "strategy:read",
  "query:read",
  "rules:write",
  "competitors:write",
  "ai:invoke",
  "mutations:propose",
  "bridge:connect",
  "mcp:read",
  "admin:write",
  "admin:all",
] as const;
export type ApiKeyScope = (typeof API_KEY_SCOPE_VALUES)[number];
export const CONNECTOR_PROVIDER_VALUES = [
  "github",
  "linear",
  "jira",
  "posthog",
  "stripe",
  "intercom",
  "zendesk",
  "slack",
  "gong",
  "segment",
  "otlp",
  "csv_drop",
  "custom_webhook",
] as const;
export type ConnectorProvider = (typeof CONNECTOR_PROVIDER_VALUES)[number];
export const CONNECTOR_STATUS_VALUES = [
  "active",
  "paused",
  "degraded",
  "error",
  "syncing",
  "disconnected",
] as const;
export type ConnectorStatus = (typeof CONNECTOR_STATUS_VALUES)[number];
export const SURFACE_TYPE_VALUES = [
  "web_flow",
  "api",
  "ai_feature",
  "mobile_flow",
  "billing",
  "onboarding",
  "platform",
] as const;
export type SurfaceType = (typeof SURFACE_TYPE_VALUES)[number];
export const SURFACE_LIFECYCLE_VALUES = ["discovery", "beta", "ga", "mature", "deprecated"] as const;
export type SurfaceLifecycle = (typeof SURFACE_LIFECYCLE_VALUES)[number];
export const SURFACE_HEALTH_STATUS_VALUES = ["healthy", "degraded", "critical", "unknown"] as const;
export type SurfaceHealthStatus = (typeof SURFACE_HEALTH_STATUS_VALUES)[number];
export const METRIC_TREE_ROLE_VALUES = [
  "north_star",
  "input_driver",
  "guardrail",
  "unit_economics",
  "retention_cohort",
] as const;
export type MetricTreeRole = (typeof METRIC_TREE_ROLE_VALUES)[number];
export const METRIC_UNIT_VALUES = ["percent", "usd", "count", "ms", "ratio", "score"] as const;
export type MetricUnit = (typeof METRIC_UNIT_VALUES)[number];
export const METRIC_DIRECTION_VALUES = ["higher_is_better", "lower_is_better", "target_band"] as const;
export type MetricDirection = (typeof METRIC_DIRECTION_VALUES)[number];
export const OST_NODE_KIND_VALUES = [
  "desired_outcome",
  "opportunity",
  "sub_opportunity",
  "solution",
  "assumption_test",
] as const;
export type OstNodeKind = (typeof OST_NODE_KIND_VALUES)[number];
export const OST_NODE_STATUS_VALUES = ["active", "validated", "invalidated", "parked", "archived"] as const;
export type OstNodeStatus = (typeof OST_NODE_STATUS_VALUES)[number];
export const OST_EDGE_KIND_VALUES = [
  "decomposes_into",
  "addressed_by",
  "validated_by",
  "conflicts_with",
] as const;
export type OstEdgeKind = (typeof OST_EDGE_KIND_VALUES)[number];
export const BET_STATUS_VALUES = [
  "draft",
  "discovery",
  "risk_review",
  "committed",
  "in_delivery",
  "shipped",
  "verifying_outcome",
  "verified_win",
  "partial_win",
  "flat_missed",
  "regressed_rolled_back",
  "killed",
] as const;
export type BetStatus = (typeof BET_STATUS_VALUES)[number];
export const ROADMAP_HORIZON_VALUES = ["now", "next", "later", "completed", "killed"] as const;
export type RoadmapHorizon = (typeof ROADMAP_HORIZON_VALUES)[number];
export const LNO_CATEGORY_VALUES = ["leverage", "neutral", "overhead"] as const;
export type LnoCategory = (typeof LNO_CATEGORY_VALUES)[number];
export const CAGAN_RISK_LEVEL_VALUES = ["low", "medium", "high", "unvalidated"] as const;
export type CaganRiskLevel = (typeof CAGAN_RISK_LEVEL_VALUES)[number];
export const ISSUE_KIND_VALUES = [
  "friction_bug",
  "ux_dropoff",
  "ai_quality_regression",
  "margin_bleed",
  "unmet_need",
  "competitive_gap",
] as const;
export type IssueKind = (typeof ISSUE_KIND_VALUES)[number];
export const ISSUE_STATUS_VALUES = [
  "new",
  "triaging",
  "confirmed",
  "promoted_to_opportunity",
  "routed_to_quick_fix",
  "monitoring",
  "resolved",
  "wont_fix",
  "regressed",
] as const;
export type IssueStatus = (typeof ISSUE_STATUS_VALUES)[number];
export const SEVERITY_LEVEL_VALUES = ["info", "low", "medium", "high", "critical"] as const;
export type SeverityLevel = (typeof SEVERITY_LEVEL_VALUES)[number];
export const EVIDENCE_STAGE_VALUES = [
  "quantitative_trigger",
  "technical_trace",
  "qualitative_voice",
  "commercial_impact",
] as const;
export type EvidenceStage = (typeof EVIDENCE_STAGE_VALUES)[number];
export const EVIDENCE_SOURCE_TYPE_VALUES = [
  "clickhouse_signal",
  "ai_eval_trace",
  "competitor_diff",
  "release",
  "customer_quote",
  "external_ticket",
] as const;
export type EvidenceSourceType = (typeof EVIDENCE_SOURCE_TYPE_VALUES)[number];
export const COMPETITOR_TIER_VALUES = ["direct", "adjacent", "incumbent", "emerging_ai_native"] as const;
export type CompetitorTier = (typeof COMPETITOR_TIER_VALUES)[number];
export const COMPETITOR_SOURCE_KIND_VALUES = [
  "changelog",
  "rss",
  "pricing",
  "docs",
  "marketing",
  "github_releases",
  "status",
  "community_feed",
  "manual_clip",
] as const;
export type CompetitorSourceKind = (typeof COMPETITOR_SOURCE_KIND_VALUES)[number];
export const COMPETITOR_SOURCE_STATUS_VALUES = [
  "active",
  "paused",
  "robots_blocked",
  "blocked_manual_only",
  "failing",
] as const;
export type CompetitorSourceStatus = (typeof COMPETITOR_SOURCE_STATUS_VALUES)[number];
export const COMPETITOR_DIFF_CATEGORY_VALUES = [
  "NEW_FEATURE",
  "PRICING_CHANGE",
  "PACKAGING_SHIFT",
  "POSITIONING_PIVOT",
  "API_CAPABILITY",
  "UX_REDESIGN",
  "PERFORMANCE_CLAIM",
] as const;
export type CompetitorDiffCategory = (typeof COMPETITOR_DIFF_CATEGORY_VALUES)[number];
export const COMPETITOR_DIFF_TRIAGE_STATUS_VALUES = [
  "detected",
  "noise_filtered",
  "triaged",
  "feature_envy_dismissed",
  "watch_list",
  "verified_icp_threat",
  "promoted_to_gap_issue",
  "countered",
  "neutralized",
] as const;
export type CompetitorDiffTriageStatus = (typeof COMPETITOR_DIFF_TRIAGE_STATUS_VALUES)[number];
export const COMPETITOR_THREAT_CLASSIFICATION_VALUES = [
  "verified_icp_threat",
  "watch_list",
  "feature_envy_noise",
] as const;
export type CompetitorThreatClassification = (typeof COMPETITOR_THREAT_CLASSIFICATION_VALUES)[number];
export const CAPABILITY_PARITY_STATUS_VALUES = ["ahead", "parity", "behind", "unknown"] as const;
export type CapabilityParityStatus = (typeof CAPABILITY_PARITY_STATUS_VALUES)[number];
export const CAPABILITY_DIMENSION_VALUES = [
  "core_workflow",
  "ux_craft",
  "pricing_packaging",
  "speed_reliability",
  "ai_quality",
  "enterprise_security",
  "ecosystem_integrations",
] as const;
export type CapabilityDimension = (typeof CAPABILITY_DIMENSION_VALUES)[number];
export const FRESHNESS_STATUS_VALUES = ["fresh", "aging", "stale_reverify"] as const;
export type FreshnessStatus = (typeof FRESHNESS_STATUS_VALUES)[number];
export const EPISTEMIC_CLASS_VALUES = [
  "observed_fact",
  "deterministic_computation",
  "ai_synthesis",
  "unverified_hypothesis",
  "human_decision",
] as const;
export type EpistemicClass = (typeof EPISTEMIC_CLASS_VALUES)[number];
export const CHECK_RULE_TYPE_VALUES = [
  "threshold_ratio",
  "anomaly_burst",
  "competitor_trigger",
  "bet_outcome_guardrail",
  "ai_error_budget_burn",
] as const;
export type CheckRuleType = (typeof CHECK_RULE_TYPE_VALUES)[number];
export const ALERT_STATE_VALUES = ["ok", "pending", "firing", "resolved", "muted", "snoozed"] as const;
export type AlertState = (typeof ALERT_STATE_VALUES)[number];
export const ALERT_EVENT_STATUS_VALUES = [
  "pending",
  "firing",
  "acknowledged",
  "resolved",
  "snoozed",
] as const;
export type AlertEventStatus = (typeof ALERT_EVENT_STATUS_VALUES)[number];
export const ALERT_CHANNEL_PROVIDER_VALUES = ["slack", "linear", "github", "webhook", "email"] as const;
export type AlertChannelProvider = (typeof ALERT_CHANNEL_PROVIDER_VALUES)[number];
export const SPEC_DOC_STATUS_VALUES = [
  "draft",
  "in_review",
  "approved",
  "synced_to_git",
  "implemented",
  "evals_verified",
  "archived",
] as const;
export type SpecDocStatus = (typeof SPEC_DOC_STATUS_VALUES)[number];
export const DECISION_DOC_TYPE_VALUES = ["PDR", "ADR"] as const;
export type DecisionDocType = (typeof DECISION_DOC_TYPE_VALUES)[number];
export const DECISION_STATUS_VALUES = [
  "proposed",
  "accepted",
  "superseded",
  "deprecated",
  "reversed",
] as const;
export type DecisionStatus = (typeof DECISION_STATUS_VALUES)[number];
export const EXPERT_LENS_VALUES = [
  "auto",
  "cpo_skeptic",
  "discovery_coach",
  "competitive_strategist",
  "outcome_auditor",
  "unit_economics_cfo",
  "spec_eval_architect",
  "gtm_launch_director",
] as const;
export type ExpertLens = (typeof EXPERT_LENS_VALUES)[number];
export const EXPERT_MESSAGE_ROLE_VALUES = ["user", "assistant", "tool", "system"] as const;
export type ExpertMessageRole = (typeof EXPERT_MESSAGE_ROLE_VALUES)[number];
export const PROPOSED_ACTION_TYPE_VALUES = [
  "DRAFT_STRATEGIC_BET",
  "DRAFT_OST_OPPORTUNITY",
  "DRAFT_SPEC_PRD",
  "DRAFT_CHECK_RULE",
  "DRAFT_DECISION_LOG",
] as const;
export type ProposedActionType = (typeof PROPOSED_ACTION_TYPE_VALUES)[number];
export const PENDING_ACTION_STATUS_VALUES = ["pending_approval", "approved", "rejected", "expired"] as const;
export type PendingActionStatus = (typeof PENDING_ACTION_STATUS_VALUES)[number];
export const AI_CONNECTION_KIND_VALUES = [
  "cli_agent_bridge",
  "mcp_external_client",
  "local_openai_compat",
  "byok_api",
] as const;
export type AiConnectionKind = (typeof AI_CONNECTION_KIND_VALUES)[number];
export const AI_PROVIDER_OR_AGENT_VALUES = [
  "claude_code",
  "codex_cli",
  "antigravity",
  "cursor",
  "gemini_cli",
  "custom_mcp",
  "ollama",
  "vllm",
  "lm_studio",
  "anthropic",
  "openai",
  "google_gemini",
  "openrouter",
] as const;
export type AiProviderOrAgent = (typeof AI_PROVIDER_OR_AGENT_VALUES)[number];
export const AI_CONNECTION_STATUS_VALUES = [
  "connected",
  "degraded",
  "disconnected",
  "revoked",
  "error",
] as const;
export type AiConnectionStatus = (typeof AI_CONNECTION_STATUS_VALUES)[number];
export const AI_CAPABILITY_SLOT_VALUES = [
  "fast_extraction",
  "signal_clustering",
  "competitor_diff",
  "deep_product_strategy",
  "decision_playbook",
  "code_aware_spec",
  "data_mutation_proposer",
  "context_compaction",
  "entailment_and_routing",
  "independent_verifier",
] as const;
export type AiCapabilitySlot = (typeof AI_CAPABILITY_SLOT_VALUES)[number];
export const AI_MUTABLE_ENTITY_TYPE_VALUES = [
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
] as const;
export type AiMutableEntityType = (typeof AI_MUTABLE_ENTITY_TYPE_VALUES)[number];
export const AUTONOMY_TIER_VALUES = ["tier_0_suggest", "tier_1_guarded_auto", "tier_2_strict_hitl"] as const;
export type AutonomyTier = (typeof AUTONOMY_TIER_VALUES)[number];
export const AI_MUTATION_STATUS_VALUES = [
  "proposed",
  "auto_applied",
  "approved",
  "rejected",
  "rolled_back",
  "expired",
] as const;
export type AiMutationStatus = (typeof AI_MUTATION_STATUS_VALUES)[number];
export const DECISION_PLAYBOOK_VERDICT_VALUES = [
  "build",
  "iterate",
  "validate_first",
  "counter_competitor",
  "defer",
  "kill",
  "pivot",
] as const;
export type DecisionPlaybookVerdict = (typeof DECISION_PLAYBOOK_VERDICT_VALUES)[number];
export const HANDOFF_STATUS_VALUES = [
  "not_dispatched",
  "queued",
  "dispatched",
  "in_progress",
  "completed",
  "failed",
  "cancelled",
] as const;
export type HandoffStatus = (typeof HANDOFF_STATUS_VALUES)[number];
export const TRUST_ZONE_TYPE_VALUES = [
  "trusted_internal",
  "untrusted_external_data",
  "llm_generated",
] as const;
export type TrustZoneType = (typeof TRUST_ZONE_TYPE_VALUES)[number];
export type Roles = WorkspaceRole;

export const HELMER_POWER_TYPE_VALUES = [
  "scale_economies",
  "network_economies",
  "counter_positioning",
  "switching_costs",
  "branding",
  "cornered_resource",
  "process_power",
] as const;
export type HelmerPowerType = (typeof HELMER_POWER_TYPE_VALUES)[number];

export const MARKET_OPPORTUNITY_STATUS_VALUES = [
  "mined",
  "shortlisted",
  "rejected_generic",
  "promoted_to_bet",
  "archived",
] as const;
export type MarketOpportunityStatus = (typeof MARKET_OPPORTUNITY_STATUS_VALUES)[number];

export const TRACTION_DIAGNOSIS_VALUES = [
  "no_pmf_value",
  "broken_usability",
  "viability_margin_bleed",
  "hidden_pmf_zero_distribution",
  "incumbent_squeezed",
] as const;
export type TractionDiagnosis = (typeof TRACTION_DIAGNOSIS_VALUES)[number];

export const PIVOT_PATH_TYPE_VALUES = [
  "icp_pivot",
  "wedge_workflow_pivot",
  "pricing_distribution_pivot",
] as const;
export type PivotPathType = (typeof PIVOT_PATH_TYPE_VALUES)[number];

export const PIVOT_ANALYSIS_STATUS_VALUES = ["draft", "testing_smoke", "committed", "abandoned"] as const;
export type PivotAnalysisStatus = (typeof PIVOT_ANALYSIS_STATUS_VALUES)[number];

export const GTM_BLUEPRINT_TARGET_TYPE_VALUES = [
  "market_opportunity",
  "strategic_bet",
  "pivot_analysis",
] as const;
export type GtmBlueprintTargetType = (typeof GTM_BLUEPRINT_TARGET_TYPE_VALUES)[number];

export const PRIMARY_GTM_MOTION_VALUES = [
  "clip_farming_ugc",
  "plg_viral_loop",
  "devrel_oss_clg",
  "founder_build_in_public",
  "paid_performance",
  "programmatic_seo_geo",
  "outbound_enterprise",
] as const;
export type PrimaryGtmMotion = (typeof PRIMARY_GTM_MOTION_VALUES)[number];

export const GTM_BOTTLENECK_VERDICT_VALUES = [
  "product_bottleneck",
  "distribution_bottleneck",
  "balanced_scaling",
  "pre_launch",
] as const;
export type GtmBottleneckVerdict = (typeof GTM_BOTTLENECK_VERDICT_VALUES)[number];

export const GTM_BLUEPRINT_STATUS_VALUES = [
  "draft",
  "ready_to_launch",
  "active_launch",
  "scaling",
  "paused",
  "archived",
] as const;
export type GtmBlueprintStatus = (typeof GTM_BLUEPRINT_STATUS_VALUES)[number];

export const GTM_CAMPAIGN_STATUS_VALUES = ["planned", "active", "paused", "completed", "killed"] as const;
export type GtmCampaignStatus = (typeof GTM_CAMPAIGN_STATUS_VALUES)[number];
