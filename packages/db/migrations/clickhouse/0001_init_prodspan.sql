-- =============================================================================
-- ProdSpan ClickHouse 24.8 LTS Schema Migration 0001
-- =============================================================================

CREATE DATABASE IF NOT EXISTS prodspan;

-- =============================================================================
-- 1. prodspan.product_signals — Unified OpenProductSignal v1 Analytical Store
--    Partitioned by month (zero "too many parts", clean whole-partition TTL drops)
--    Ordered by (workspace_id, surface_id, facet_type, signal_type, timestamp, signal_id)
--    so PQL `type:friction` prunes primary key granules via facet_type AND
--    granular `signal:rage_click` prunes via signal_type!
-- =============================================================================
CREATE TABLE IF NOT EXISTS prodspan.product_signals
(
  -- Primary & Sorting Key Columns (Tenant -> Surface -> Facet -> Signal Type -> Time -> Dedup ID)
  workspace_id           UUID,
  surface_id             UUID DEFAULT toUUID('00000000-0000-0000-0000-000000000000'),
  -- 9 canonical Explorer facets: friction | feedback | eval_fail | margin_spike | churn | adoption | latency_cls | competitor_mention | release_event
  facet_type             LowCardinality(String) DEFAULT 'friction',
  -- 17 canonical signal_types: 7 quant + 9 qual (03 §7) + 1 engineering ('release_event')
  signal_type            LowCardinality(String),
  timestamp              DateTime64(3, 'UTC') CODEC(Delta(8), ZSTD(1)),
  signal_id              UUID,

  -- Ingestion Deduplication & Provenance
  ingested_at            DateTime64(3, 'UTC') DEFAULT now64(3) CODEC(Delta(8), ZSTD(1)),
  idempotency_key        String DEFAULT '' CODEC(ZSTD(1)),
  is_deleted             UInt8 DEFAULT 0, -- Logical GDPR tombstone (structurally filtered in PQL!)

  -- Denormalized Routing & Classification Facets
  surface_slug           LowCardinality(String) DEFAULT 'unmapped',
  modality               LowCardinality(String) DEFAULT 'quantitative', -- quantitative | qualitative
  source                 LowCardinality(String) DEFAULT 'sdk',          -- sdk | otlp | posthog | github | linear | stripe | intercom | zendesk | slack | gong | csv | manual | webhook
  severity               LowCardinality(String) DEFAULT 'info',         -- info | low | medium | high | critical
  status                 LowCardinality(String) DEFAULT 'open',         -- open | triaged | linked | resolved | ignored
  friction_category      LowCardinality(String) DEFAULT '',

  -- Causal Linking Keys (Waterfall, Releases, Issues, Traces)
  issue_id               Nullable(UUID),
  cluster_fingerprint    String DEFAULT '' CODEC(ZSTD(1)),
  trace_id               String DEFAULT '' CODEC(ZSTD(1)),
  session_id             String DEFAULT '' CODEC(ZSTD(1)),
  release_sha            LowCardinality(String) DEFAULT '',

  -- Customer, Commercial & Segment Context (Pseudonymized Actor IDs)
  user_id                String DEFAULT '' CODEC(ZSTD(1)),
  account_id             String DEFAULT '' CODEC(ZSTD(1)),
  user_segment           LowCardinality(String) DEFAULT 'unknown',
  account_arr_usd        Decimal64(2) DEFAULT 0,

  -- PII-Redacted Qualitative Content & Epistemic Boundary
  title                  String DEFAULT '' CODEC(ZSTD(1)),
  body                   String DEFAULT '' CODEC(ZSTD(3)),
  pii_redaction_applied  UInt8 DEFAULT 1,
  trust_zone             LowCardinality(String) DEFAULT 'untrusted_external_data',
  sentiment_score        Float32 DEFAULT 0.0 CODEC(ZSTD(1)),
  sentiment_label        LowCardinality(String) DEFAULT 'neutral', -- negative | neutral | positive

  -- Branchless Pre-Computed Flags & Funnel Telemetry
  is_friction            UInt8 DEFAULT 0,
  is_churn_signal        UInt8 DEFAULT 0,
  funnel_name            LowCardinality(String) DEFAULT '',
  funnel_step            LowCardinality(String) DEFAULT '',
  funnel_completed       UInt8 DEFAULT 0,

  -- Web / API Performance & Inline AI Telemetry Summary
  latency_ms             Float32 DEFAULT 0.0 CODEC(ZSTD(1)),
  cls_score              Float32 DEFAULT 0.0 CODEC(ZSTD(1)),
  input_tokens           UInt32 DEFAULT 0 CODEC(T64, ZSTD(1)),
  cached_input_tokens    UInt32 DEFAULT 0 CODEC(T64, ZSTD(1)),
  output_tokens          UInt32 DEFAULT 0 CODEC(T64, ZSTD(1)),
  cost_usd               Decimal64(6) DEFAULT 0,
  eval_passed            Nullable(UInt8), -- 1 = pass, 0 = fail, NULL = N/A

  -- Competitive Mentions & OTel-Style Extensible Attributes
  competitor_mentions    Array(LowCardinality(String)) DEFAULT [],
  attributes             Map(String, String) CODEC(ZSTD(1)),
  numeric_attributes     Map(String, Float64) CODEC(ZSTD(1)),

  -- Zero-Storage Cross-Module Compatibility Aliases (11, 12, 14, 15)
  body_redacted          String ALIAS body,
  source_connector       LowCardinality(String) ALIAS source,
  ai_cost_usd            Decimal64(6) ALIAS cost_usd,
  clustered_issue_id     Nullable(UUID) ALIAS issue_id,
  eval_pass              Nullable(UInt8) ALIAS eval_passed,
  account_arr            Decimal64(2) ALIAS account_arr_usd,
  metrics                Map(String, Float64) ALIAS numeric_attributes,
  actor_id_hash          String ALIAS user_id,

  -- =========================================================================
  -- Data-Skipping Secondary Indexes (Engineered for <150ms Dash0 Explorer)
  -- =========================================================================
  INDEX idx_sig_signal_type     signal_type TYPE set(32) GRANULARITY 2,
  INDEX idx_sig_body_tokens     lowerUTF8(body)  TYPE tokenbf_v1(32768, 3, 0) GRANULARITY 4,
  INDEX idx_sig_title_tokens    lowerUTF8(title) TYPE tokenbf_v1(16384, 3, 0) GRANULARITY 4,
  INDEX idx_sig_competitors     competitor_mentions TYPE bloom_filter(0.01) GRANULARITY 2,
  INDEX idx_sig_attr_keys       mapKeys(attributes) TYPE bloom_filter(0.01) GRANULARITY 4,
  INDEX idx_sig_attr_vals       mapValues(attributes) TYPE bloom_filter(0.01) GRANULARITY 4,
  INDEX idx_sig_issue_id        coalesce(issue_id, toUUID('00000000-0000-0000-0000-000000000000'))
                                  TYPE bloom_filter(0.01) GRANULARITY 2,
  INDEX idx_sig_trace_id        trace_id TYPE bloom_filter(0.01) GRANULARITY 4,
  INDEX idx_sig_session_id      session_id TYPE bloom_filter(0.01) GRANULARITY 4,
  INDEX idx_sig_release_sha     release_sha TYPE bloom_filter(0.01) GRANULARITY 4,
  INDEX idx_sig_account_id      account_id TYPE bloom_filter(0.01) GRANULARITY 4,
  INDEX idx_sig_arr_minmax      account_arr_usd TYPE minmax GRANULARITY 4,
  INDEX idx_sig_severity_set    severity TYPE set(10) GRANULARITY 2,
  INDEX idx_sig_status_set      status TYPE set(10) GRANULARITY 2,
  INDEX idx_sig_surface_slug    surface_slug TYPE set(250) GRANULARITY 2
)
ENGINE = ReplacingMergeTree(ingested_at)
PARTITION BY toYYYYMM(timestamp)
PRIMARY KEY (workspace_id, surface_id, facet_type, signal_type, timestamp)
ORDER BY (workspace_id, surface_id, facet_type, signal_type, timestamp, signal_id)
TTL toDateTime(timestamp) + INTERVAL 365 DAY DELETE
SETTINGS
  index_granularity = 8192,
  ttl_only_drop_parts = 1,
  min_bytes_for_wide_part = 10485760;

-- =============================================================================
-- 2. prodspan.ai_eval_traces — Prompt/Model Version -> Eval Pass/Fail, Token COGS & User Outcomes
-- =============================================================================
CREATE TABLE IF NOT EXISTS prodspan.ai_eval_traces
(
  workspace_id           UUID,
  surface_id             UUID DEFAULT toUUID('00000000-0000-0000-0000-000000000000'),
  feature_key            LowCardinality(String),        -- e.g. 'copilot.cagan_critic', 'checkout.smart_fill'
  timestamp              DateTime64(3, 'UTC') CODEC(Delta(8), ZSTD(1)),
  trace_id               String,
  span_id                String DEFAULT '',
  ingested_at            DateTime64(3, 'UTC') DEFAULT now64(3) CODEC(Delta(8), ZSTD(1)),

  -- Version & Model Lineage
  surface_slug           LowCardinality(String) DEFAULT 'unmapped',
  release_sha            LowCardinality(String) DEFAULT '',
  prompt_version         LowCardinality(String) DEFAULT 'v1',
  model_provider         LowCardinality(String) DEFAULT 'anthropic', -- anthropic | openai | google | ollama | vllm
  model_id               LowCardinality(String),                     -- e.g. 'claude-sonnet-4-5', 'gpt-4o'

  -- Evaluation Outcome
  eval_suite_id          LowCardinality(String) DEFAULT 'default',
  eval_case_id           String DEFAULT '',
  eval_passed            UInt8 DEFAULT 1,                            -- 1 = pass, 0 = fail
  eval_score             Float32 DEFAULT 1.0 CODEC(ZSTD(1)),         -- 0.0 .. 1.0
  failure_mode           LowCardinality(String) DEFAULT '',          -- hallucination | citation_missing | schema_error | latency_timeout | tool_failure | refusal

  -- Latency, Token Economics & Prompt-Cache Telemetry
  ttft_ms                Float32 DEFAULT 0.0 CODEC(ZSTD(1)),
  total_latency_ms       Float32 DEFAULT 0.0 CODEC(ZSTD(1)),
  input_tokens           UInt32 DEFAULT 0 CODEC(T64, ZSTD(1)),
  cached_input_tokens    UInt32 DEFAULT 0 CODEC(T64, ZSTD(1)),
  cache_write_tokens     UInt32 DEFAULT 0 CODEC(T64, ZSTD(1)),
  output_tokens          UInt32 DEFAULT 0 CODEC(T64, ZSTD(1)),
  cache_hit_ratio        Float32 DEFAULT 0.0 CODEC(ZSTD(1)),
  retry_count            UInt8 DEFAULT 0,
  cost_usd               Decimal64(6) DEFAULT 0,                     -- Exact micro-USD COGS
  attributed_revenue_usd Decimal64(6) DEFAULT 0,                     -- Optional per-invocation revenue allocation

  -- Real User Downstream Outcome (Undo & D7 Retention!)
  user_outcome           LowCardinality(String) DEFAULT 'unknown',   -- accepted | edited | undone | regenerated | abandoned | thumbs_up | thumbs_down | unknown
  user_undid             UInt8 DEFAULT 0,                            -- 1 if user reverted/undid AI output
  user_retained_d7       Int8 DEFAULT -1,                            -- -1 = pending, 0 = inactive, 1 = retained D7

  -- Customer & Causal Context
  user_id                String DEFAULT '' CODEC(ZSTD(1)),
  account_id             String DEFAULT '' CODEC(ZSTD(1)),
  user_segment           LowCardinality(String) DEFAULT 'unknown',
  account_arr_usd        Decimal64(2) DEFAULT 0,
  session_id             String DEFAULT '' CODEC(ZSTD(1)),
  issue_id               Nullable(UUID),
  attributes             Map(String, String) CODEC(ZSTD(1)),

  -- Cross-module compatibility aliases (11_ingestion_integrations.md)
  eval_pass              UInt8 ALIAS eval_passed,
  ai_cost_usd            Decimal64(6) ALIAS cost_usd,
  model_name             LowCardinality(String) ALIAS model_id,

  INDEX idx_ai_trace_id      trace_id TYPE bloom_filter(0.01) GRANULARITY 4,
  INDEX idx_ai_session_id    session_id TYPE bloom_filter(0.01) GRANULARITY 4,
  INDEX idx_ai_release_sha   release_sha TYPE bloom_filter(0.01) GRANULARITY 4,
  INDEX idx_ai_model_id      model_id TYPE set(100) GRANULARITY 2,
  INDEX idx_ai_failure_mode  failure_mode TYPE set(50) GRANULARITY 2,
  INDEX idx_ai_cost_minmax   cost_usd TYPE minmax GRANULARITY 4
)
ENGINE = ReplacingMergeTree(ingested_at)
PARTITION BY toYYYYMM(timestamp)
PRIMARY KEY (workspace_id, surface_id, feature_key, timestamp)
ORDER BY (workspace_id, surface_id, feature_key, timestamp, trace_id)
TTL toDateTime(timestamp) + INTERVAL 180 DAY DELETE
SETTINGS
  index_granularity = 8192,
  ttl_only_drop_parts = 1,
  min_bytes_for_wide_part = 10485760;

-- =============================================================================
-- 3. surface_metrics_1m (Target AggregatingMergeTree, 30-day TTL)
-- =============================================================================
CREATE TABLE IF NOT EXISTS prodspan.surface_metrics_1m
(
  workspace_id            UUID,
  surface_id              UUID,
  signal_type             LowCardinality(String),
  user_segment            LowCardinality(String),
  bucket_1m               DateTime('UTC') CODEC(Delta(4), ZSTD(1)),

  surface_slug            SimpleAggregateFunction(anyLast, LowCardinality(String)),
  signal_count            SimpleAggregateFunction(sum, UInt64),
  friction_count          SimpleAggregateFunction(sum, UInt64),
  churn_signal_count      SimpleAggregateFunction(sum, UInt64),
  critical_count          SimpleAggregateFunction(sum, UInt64),
  funnel_starts           SimpleAggregateFunction(sum, UInt64),
  funnel_completions      SimpleAggregateFunction(sum, UInt64),
  eval_total              SimpleAggregateFunction(sum, UInt64),
  eval_passed_count       SimpleAggregateFunction(sum, UInt64),

  sentiment_sum           SimpleAggregateFunction(sum, Float64),
  sentiment_count         SimpleAggregateFunction(sum, UInt64),
  input_tokens_sum        SimpleAggregateFunction(sum, UInt64),
  cached_tokens_sum       SimpleAggregateFunction(sum, UInt64),
  output_tokens_sum       SimpleAggregateFunction(sum, UInt64),

  -- Exact Mergeable Sketch & Decimal States (If-filtered so non-latency rows never skew p95/p75!)
  cost_usd_state          AggregateFunction(sum, Decimal64(6)),
  unique_users_state      AggregateFunction(uniqHLL12If, String, UInt8),
  unique_accounts_state   AggregateFunction(uniqHLL12If, String, UInt8),
  latency_quantiles_state AggregateFunction(quantilesTDigestIf(0.50, 0.95, 0.99), Float32, UInt8),
  cls_p75_state           AggregateFunction(quantileTDigestIf(0.75), Float32, UInt8)
)
ENGINE = AggregatingMergeTree()
PARTITION BY toYYYYMM(bucket_1m)
ORDER BY (workspace_id, surface_id, signal_type, user_segment, bucket_1m)
TTL bucket_1m + INTERVAL 30 DAY DELETE
SETTINGS index_granularity = 8192, ttl_only_drop_parts = 1;

CREATE MATERIALIZED VIEW IF NOT EXISTS prodspan.surface_metrics_1m_mv
TO prodspan.surface_metrics_1m
AS
SELECT
  workspace_id,
  surface_id,
  signal_type,
  user_segment,
  toStartOfMinute(toDateTime(timestamp, 'UTC'))                        AS bucket_1m,
  anyLast(surface_slug)                                                AS surface_slug,
  count()                                                              AS signal_count,
  sum(toUInt64(is_friction))                                           AS friction_count,
  sum(toUInt64(is_churn_signal))                                       AS churn_signal_count,
  sum(toUInt64(severity = 'critical'))                                 AS critical_count,
  sum(toUInt64(funnel_name != ''))                                     AS funnel_starts,
  sum(toUInt64(funnel_completed))                                      AS funnel_completions,
  sum(toUInt64(eval_passed IS NOT NULL))                               AS eval_total,
  sum(toUInt64(coalesce(eval_passed, 0) = 1))                          AS eval_passed_count,
  sum(if(modality = 'qualitative', toFloat64(sentiment_score), 0.0))   AS sentiment_sum,
  sum(toUInt64(modality = 'qualitative'))                              AS sentiment_count,
  sum(toUInt64(input_tokens))                                          AS input_tokens_sum,
  sum(toUInt64(cached_input_tokens))                                   AS cached_tokens_sum,
  sum(toUInt64(output_tokens))                                         AS output_tokens_sum,
  sumState(cost_usd)                                                   AS cost_usd_state,
  uniqHLL12IfState(user_id, toUInt8(user_id != ''))                    AS unique_users_state,
  uniqHLL12IfState(account_id, toUInt8(account_id != ''))              AS unique_accounts_state,
  quantilesTDigestIfState(0.50, 0.95, 0.99)(latency_ms, toUInt8(latency_ms > 0)) AS latency_quantiles_state,
  quantileTDigestIfState(0.75)(cls_score, toUInt8(cls_score > 0))      AS cls_p75_state
FROM prodspan.product_signals
WHERE is_deleted = 0
GROUP BY workspace_id, surface_id, signal_type, user_segment, bucket_1m;

-- =============================================================================
-- 4. surface_metrics_1h (Target AggregatingMergeTree, 730-day / 2-year TTL)
--    Single-hop MV directly off product_signals (avoids chained MV complexity)
-- =============================================================================
CREATE TABLE IF NOT EXISTS prodspan.surface_metrics_1h
(
  workspace_id            UUID,
  surface_id              UUID,
  signal_type             LowCardinality(String),
  user_segment            LowCardinality(String),
  bucket_1h               DateTime('UTC') CODEC(Delta(4), ZSTD(1)),

  surface_slug            SimpleAggregateFunction(anyLast, LowCardinality(String)),
  signal_count            SimpleAggregateFunction(sum, UInt64),
  friction_count          SimpleAggregateFunction(sum, UInt64),
  churn_signal_count      SimpleAggregateFunction(sum, UInt64),
  critical_count          SimpleAggregateFunction(sum, UInt64),
  funnel_starts           SimpleAggregateFunction(sum, UInt64),
  funnel_completions      SimpleAggregateFunction(sum, UInt64),
  eval_total              SimpleAggregateFunction(sum, UInt64),
  eval_passed_count       SimpleAggregateFunction(sum, UInt64),

  sentiment_sum           SimpleAggregateFunction(sum, Float64),
  sentiment_count         SimpleAggregateFunction(sum, UInt64),
  input_tokens_sum        SimpleAggregateFunction(sum, UInt64),
  cached_tokens_sum       SimpleAggregateFunction(sum, UInt64),
  output_tokens_sum       SimpleAggregateFunction(sum, UInt64),

  cost_usd_state          AggregateFunction(sum, Decimal64(6)),
  unique_users_state      AggregateFunction(uniqHLL12If, String, UInt8),
  unique_accounts_state   AggregateFunction(uniqHLL12If, String, UInt8),
  latency_quantiles_state AggregateFunction(quantilesTDigestIf(0.50, 0.95, 0.99), Float32, UInt8),
  cls_p75_state           AggregateFunction(quantileTDigestIf(0.75), Float32, UInt8)
)
ENGINE = AggregatingMergeTree()
PARTITION BY toYYYYMM(bucket_1h)
ORDER BY (workspace_id, surface_id, signal_type, user_segment, bucket_1h)
TTL bucket_1h + INTERVAL 730 DAY DELETE
SETTINGS index_granularity = 8192, ttl_only_drop_parts = 1;

CREATE MATERIALIZED VIEW IF NOT EXISTS prodspan.surface_metrics_1h_mv
TO prodspan.surface_metrics_1h
AS
SELECT
  workspace_id,
  surface_id,
  signal_type,
  user_segment,
  toStartOfHour(toDateTime(timestamp, 'UTC'))                          AS bucket_1h,
  anyLast(surface_slug)                                                AS surface_slug,
  count()                                                              AS signal_count,
  sum(toUInt64(is_friction))                                           AS friction_count,
  sum(toUInt64(is_churn_signal))                                       AS churn_signal_count,
  sum(toUInt64(severity = 'critical'))                                 AS critical_count,
  sum(toUInt64(funnel_name != ''))                                     AS funnel_starts,
  sum(toUInt64(funnel_completed))                                      AS funnel_completions,
  sum(toUInt64(eval_passed IS NOT NULL))                               AS eval_total,
  sum(toUInt64(coalesce(eval_passed, 0) = 1))                          AS eval_passed_count,
  sum(if(modality = 'qualitative', toFloat64(sentiment_score), 0.0))   AS sentiment_sum,
  sum(toUInt64(modality = 'qualitative'))                              AS sentiment_count,
  sum(toUInt64(input_tokens))                                          AS input_tokens_sum,
  sum(toUInt64(cached_input_tokens))                                   AS cached_tokens_sum,
  sum(toUInt64(output_tokens))                                         AS output_tokens_sum,
  sumState(cost_usd)                                                   AS cost_usd_state,
  uniqHLL12IfState(user_id, toUInt8(user_id != ''))                    AS unique_users_state,
  uniqHLL12IfState(account_id, toUInt8(account_id != ''))              AS unique_accounts_state,
  quantilesTDigestIfState(0.50, 0.95, 0.99)(latency_ms, toUInt8(latency_ms > 0)) AS latency_quantiles_state,
  quantileTDigestIfState(0.75)(cls_score, toUInt8(cls_score > 0))      AS cls_p75_state
FROM prodspan.product_signals
WHERE is_deleted = 0
GROUP BY workspace_id, surface_id, signal_type, user_segment, bucket_1h;

-- =============================================================================
-- 5. ai_eval_rollups_1h (Target AggregatingMergeTree, 365-day TTL)
--    Powers AI Margin-per-Surface, Prompt/Model A/B regressions & CPO Unit Economics
-- =============================================================================
CREATE TABLE IF NOT EXISTS prodspan.ai_eval_rollups_1h
(
  workspace_id            UUID,
  surface_id              UUID,
  feature_key             LowCardinality(String),
  model_provider          LowCardinality(String),
  model_id                LowCardinality(String),
  prompt_version          LowCardinality(String),
  bucket_1h               DateTime('UTC') CODEC(Delta(4), ZSTD(1)),

  surface_slug            SimpleAggregateFunction(anyLast, LowCardinality(String)),
  trace_count             SimpleAggregateFunction(sum, UInt64),
  eval_passed_count       SimpleAggregateFunction(sum, UInt64),
  eval_score_sum          SimpleAggregateFunction(sum, Float64),
  user_undid_count        SimpleAggregateFunction(sum, UInt64),
  retained_d7_yes         SimpleAggregateFunction(sum, UInt64),
  retained_d7_known       SimpleAggregateFunction(sum, UInt64),
  retry_sum               SimpleAggregateFunction(sum, UInt64),
  input_tokens_sum        SimpleAggregateFunction(sum, UInt64),
  cached_input_tokens_sum SimpleAggregateFunction(sum, UInt64),
  cache_write_tokens_sum  SimpleAggregateFunction(sum, UInt64),
  output_tokens_sum       SimpleAggregateFunction(sum, UInt64),

  cost_usd_state          AggregateFunction(sum, Decimal64(6)),
  attributed_rev_state    AggregateFunction(sum, Decimal64(6)),
  ttft_quantiles_state    AggregateFunction(quantilesTDigest(0.50, 0.95), Float32),
  latency_quantiles_state AggregateFunction(quantilesTDigest(0.50, 0.95), Float32),
  unique_accounts_state   AggregateFunction(uniqHLL12, String)
)
ENGINE = AggregatingMergeTree()
PARTITION BY toYYYYMM(bucket_1h)
ORDER BY (workspace_id, surface_id, feature_key, model_provider, model_id, prompt_version, bucket_1h)
TTL bucket_1h + INTERVAL 365 DAY DELETE
SETTINGS index_granularity = 8192, ttl_only_drop_parts = 1;

CREATE MATERIALIZED VIEW IF NOT EXISTS prodspan.ai_eval_rollups_1h_mv
TO prodspan.ai_eval_rollups_1h
AS
SELECT
  workspace_id,
  surface_id,
  feature_key,
  model_provider,
  model_id,
  prompt_version,
  toStartOfHour(toDateTime(timestamp, 'UTC'))   AS bucket_1h,
  anyLast(surface_slug)                         AS surface_slug,
  count()                                       AS trace_count,
  sum(toUInt64(eval_passed))                    AS eval_passed_count,
  sum(toFloat64(eval_score))                    AS eval_score_sum,
  sum(toUInt64(user_undid))                     AS user_undid_count,
  sum(toUInt64(user_retained_d7 = 1))           AS retained_d7_yes,
  sum(toUInt64(user_retained_d7 >= 0))          AS retained_d7_known,
  sum(toUInt64(retry_count))                    AS retry_sum,
  sum(toUInt64(input_tokens))                   AS input_tokens_sum,
  sum(toUInt64(cached_input_tokens))            AS cached_input_tokens_sum,
  sum(toUInt64(cache_write_tokens))             AS cache_write_tokens_sum,
  sum(toUInt64(output_tokens))                  AS output_tokens_sum,
  sumState(cost_usd)                            AS cost_usd_state,
  sumState(attributed_revenue_usd)              AS attributed_rev_state,
  quantilesTDigestState(0.50, 0.95)(ttft_ms)    AS ttft_quantiles_state,
  quantilesTDigestState(0.50, 0.95)(total_latency_ms) AS latency_quantiles_state,
  uniqHLL12State(account_id)                    AS unique_accounts_state
FROM prodspan.ai_eval_traces
GROUP BY workspace_id, surface_id, feature_key, model_provider, model_id, prompt_version, bucket_1h;

-- =============================================================================
-- 6. signal_facets_1h (Target SummingMergeTree, 90-day TTL)
--    Powers <10ms PQL autocomplete suggestions (14_query_and_check_rules_engine.md Section 2.7)
-- =============================================================================
CREATE TABLE IF NOT EXISTS prodspan.signal_facets_1h
(
  workspace_id    UUID,
  bucket_1h       DateTime('UTC') CODEC(Delta(4), ZSTD(1)),
  surface_slug    LowCardinality(String),
  signal_type     LowCardinality(String),
  facet_type      LowCardinality(String),
  severity        LowCardinality(String),
  status          LowCardinality(String),
  user_segment    LowCardinality(String),
  source          LowCardinality(String),
  release_sha     LowCardinality(String),
  signal_count    UInt64
)
ENGINE = SummingMergeTree(signal_count)
PARTITION BY toYYYYMM(bucket_1h)
ORDER BY (workspace_id, bucket_1h, surface_slug, signal_type, facet_type, severity, status, user_segment, source, release_sha)
TTL bucket_1h + INTERVAL 90 DAY DELETE
SETTINGS index_granularity = 8192, ttl_only_drop_parts = 1;

CREATE MATERIALIZED VIEW IF NOT EXISTS prodspan.signal_facets_1h_mv
TO prodspan.signal_facets_1h
AS
SELECT
  workspace_id,
  toStartOfHour(toDateTime(timestamp, 'UTC')) AS bucket_1h,
  surface_slug,
  signal_type,
  facet_type,
  severity,
  status,
  user_segment,
  source,
  release_sha,
  count()                                     AS signal_count
FROM prodspan.product_signals
WHERE is_deleted = 0
GROUP BY
  workspace_id, bucket_1h, surface_slug, signal_type, facet_type,
  severity, status, user_segment, source, release_sha;
