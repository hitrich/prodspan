import { z } from "zod";

export const SignalCategorySchema = z.enum([
  "quantitative",
  "qualitative",
  "ai_eval",
  "engineering",
  "revenue",
  "distribution",
]);

export const FacetTypeSchema = z.enum([
  "friction",
  "feedback",
  "eval_fail",
  "margin_spike",
  "churn",
  "adoption",
  "latency_cls",
  "competitor_mention",
  "release_event",
  "distribution",
]);

export const SignalTypeSchema = z.enum([
  // 7 Quantitative
  "funnel_dropoff",
  "rage_click",
  "ux_friction",
  "ai_eval_regression",
  "latency_cls_spike",
  "token_cogs_bleed",
  "feature_adoption",
  // 9 Qualitative
  "support_ticket",
  "user_interview",
  "churn_reason",
  "sales_objection",
  "competitor_mention",
  "github_issue",
  "linear_issue",
  "nps_csat_feedback",
  "community_post",
  // 1 Engineering
  "release_event",
  // 3 Distribution
  "gtm_campaign_metric",
  "acquisition_funnel_drop",
  "viral_referral_event",
]);

export const FrictionCategorySchema = z.enum([
  "auth_sso",
  "performance_latency",
  "ui_ux_confusion",
  "bug_crash",
  "missing_capability",
  "pricing_packaging",
  "ai_hallucination_quality",
  "ai_latency_cost",
  "integration_sync",
  "onboarding_setup",
  "billing_checkout",
  "reliability_outage",
  "other",
]);

export const UserSegmentSchema = z.enum([
  "enterprise",
  "mid_market",
  "smb",
  "startup",
  "self_serve",
  "plg_free",
  "trial",
  "internal",
  "unknown",
]);

export const SentimentSchema = z.object({
  score: z.number().min(-1).max(1),
  label: z.enum(["very_negative", "negative", "neutral", "positive", "very_positive"]),
  method: z.enum(["rule_lexicon", "explicit_rating", "local_onnx", "llm_classifier"]).optional(),
});

export const OpenProductSignalV1Schema = z
  .object({
    schema_version: z.literal("ops/v1"),
    signal_id: z.string().uuid(),
    workspace_id: z.string().uuid().optional(),
    idempotency_key: z.string().min(8).max(256).optional(),
    timestamp: z.string().datetime({ offset: true }),
    observed_at: z.string().datetime({ offset: true }).optional(),
    signal_category: SignalCategorySchema,
    facet_type: FacetTypeSchema,
    signal_type: SignalTypeSchema,
    source: z.enum([
      "sdk_ts",
      "sdk_py",
      "otlp_http",
      "posthog",
      "github",
      "linear",
      "stripe",
      "intercom",
      "zendesk",
      "slack",
      "file_drop_csv",
      "file_drop_md",
      "file_drop_transcript",
      "webhook_custom",
      "gtm_attribution",
      "seed_demo",
    ]),
    severity: z.enum(["info", "low", "medium", "high", "critical"]).default("info"),
    surface_id: z.string().uuid().nullable().optional(),
    surface_slug: z
      .string()
      .regex(/^[a-z0-9][a-z0-9_-]{0,63}$/)
      .nullable()
      .optional(),
    environment: z.enum(["production", "staging", "preview", "development"]).default("production"),
    release_sha: z
      .string()
      .regex(/^[0-9a-fA-F]{7,40}$/)
      .nullable()
      .optional(),
    release_version: z.string().max(64).nullable().optional(),
    title: z.string().min(1).max(300),
    body: z.string().max(32768).nullable().optional(),
    actor: z
      .object({
        account_id: z.string().max(128).nullable().optional(),
        account_name: z.string().max(160).nullable().optional(),
        account_domain: z.string().max(253).nullable().optional(),
        account_arr: z.number().nonnegative().nullable().optional(),
        account_mrr: z.number().nonnegative().nullable().optional(),
        plan_tier: z.string().max(64).nullable().optional(),
        user_id_hash: z
          .string()
          .regex(/^usr_[0-9a-f]{32,64}$/)
          .nullable()
          .optional(),
        user_segment: UserSegmentSchema.nullable().optional(),
        user_role: z.string().max(64).nullable().optional(),
      })
      .default({}),
    classification: z
      .object({
        friction_category: FrictionCategorySchema.nullable().optional(),
        sentiment: SentimentSchema.nullable().optional(),
        competitor_mentions: z
          .array(z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/))
          .max(20)
          .default([]),
        tags: z.array(z.string().max(64)).max(32).default([]),
      })
      .default({ competitor_mentions: [], tags: [] }),
    context: z
      .object({
        route_template: z.string().max(256).nullable().optional(),
        session_id: z.string().max(128).nullable().optional(),
        trace_id: z
          .string()
          .regex(/^[0-9a-fA-F]{32}$/)
          .nullable()
          .optional(),
        span_id: z
          .string()
          .regex(/^[0-9a-fA-F]{16}$/)
          .nullable()
          .optional(),
        error_signature: z.string().max(256).nullable().optional(),
        selector: z.string().max(256).nullable().optional(),
        funnel_name: z.string().max(128).nullable().optional(),
        funnel_step: z.string().max(128).nullable().optional(),
      })
      .default({}),
    ai_telemetry: z
      .object({
        model: z.string().max(128),
        provider: z.string().max(64).nullable().optional(),
        prompt_version: z.string().max(64).nullable().optional(),
        feature_version: z.string().max(64).nullable().optional(),
        eval_name: z.string().max(128).nullable().optional(),
        eval_passed: z.boolean().nullable().optional(),
        task_run_group_id: z.string().trim().min(1).max(160).optional(),
        thinking_tokens: z.number().int().nonnegative().max(4294967295).optional(),
        agentic_cost_multiplier: z.number().finite().nonnegative().max(1e6).optional(),
        cache_churn_events: z.number().int().nonnegative().max(4294967295).optional(),
        memoization_hit: z.boolean().optional(),
        fallback_degraded: z.boolean().optional(),
        stpa_uca_code: z
          .enum([
            "none",
            "uca_not_provided",
            "uca_provided_unsafe",
            "uca_wrong_timing",
            "uca_stopped_early_or_late",
          ])
          .optional(),
        repair_attribution_class: z
          .enum(["none", "context", "constraint", "verification", "planning"])
          .optional(),
        error_cost_usd: z.number().finite().nonnegative().max(1e10).optional(),
        synthetic: z.boolean().optional(),
        eval_score: z.number().min(0).max(1).nullable().optional(),
        input_tokens: z.number().int().nonnegative(),
        output_tokens: z.number().int().nonnegative(),
        cached_tokens: z.number().int().nonnegative().default(0),
        latency_ms: z.number().nonnegative(),
        cost_usd: z.number().nonnegative(),
        retry_count: z.number().int().nonnegative().default(0),
        user_undo: z.boolean().default(false),
      })
      .nullable()
      .optional(),
    metrics: z.record(z.string(), z.number().finite()).default({}),
    attributes: z.record(z.string(), z.string().max(1024)).default({}),
    provenance: z
      .object({
        connector_id: z.string().uuid().nullable().optional(),
        external_id: z.string().max(256).nullable().optional(),
        external_url: z.string().url().max(2048).nullable().optional(),
        pii_redacted: z.boolean().default(false),
        redacted_types: z.array(z.string()).default([]),
        trust_zone: z
          .enum(["trusted_internal", "untrusted_external_data"])
          .default("untrusted_external_data"),
      })
      .default({ pii_redacted: false, redacted_types: [], trust_zone: "untrusted_external_data" }),
  })
  .strict();

export type OpenProductSignalV1 = z.infer<typeof OpenProductSignalV1Schema>;
