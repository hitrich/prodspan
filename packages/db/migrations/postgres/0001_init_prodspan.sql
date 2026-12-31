-- =============================================================================
-- ProdSpan PostgreSQL 17 + pgvector (>= 0.8.0) Schema Migration 0001
-- Executed by: prodspan_admin (migration role)
-- Runtime role: prodspan_app (NOSUPERUSER, NOBYPASSRLS — strict RLS isolation)
-- =============================================================================

-- 1. Required Extensions
CREATE EXTENSION IF NOT EXISTS pgcrypto;   -- gen_random_bytes() for RFC 9562 UUIDv7
CREATE EXTENSION IF NOT EXISTS citext;     -- case-insensitive email storage
CREATE EXTENSION IF NOT EXISTS vector;     -- pgvector >= 0.8.0 (HNSW + iterative_scan)
CREATE EXTENSION IF NOT EXISTS pg_trgm;    -- fast substring/fuzzy search on titles & names

-- 2. Non-Superuser Runtime Role (idempotent creation for self-hosting bootstrap)
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'prodspan_app') THEN
    CREATE ROLE prodspan_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END
$$;

-- 3. Pure-SQL RFC 9562 UUIDv7 Generator (Monotonic Time-Ordered B-Tree Keys)
CREATE OR REPLACE FUNCTION prodspan_uuidv7()
RETURNS UUID
LANGUAGE plpgsql
VOLATILE
AS $$
DECLARE
  v_unix_ms BIGINT;
  v_bytes   BYTEA;
BEGIN
  v_unix_ms := FLOOR(EXTRACT(EPOCH FROM clock_timestamp()) * 1000)::BIGINT;
  v_bytes   := gen_random_bytes(16);

  -- Write 48-bit big-endian Unix epoch milliseconds into bytes 0..5
  v_bytes := set_byte(v_bytes, 0, ((v_unix_ms >> 40) & 255)::INT);
  v_bytes := set_byte(v_bytes, 1, ((v_unix_ms >> 32) & 255)::INT);
  v_bytes := set_byte(v_bytes, 2, ((v_unix_ms >> 24) & 255)::INT);
  v_bytes := set_byte(v_bytes, 3, ((v_unix_ms >> 16) & 255)::INT);
  v_bytes := set_byte(v_bytes, 4, ((v_unix_ms >> 8)  & 255)::INT);
  v_bytes := set_byte(v_bytes, 5, (v_unix_ms         & 255)::INT);

  -- Set RFC 9562 version = 7 (0111xxxx in byte 6) and variant = 10xxxxxx (byte 8)
  v_bytes := set_byte(v_bytes, 6, (get_byte(v_bytes, 6) & 15) | 112);
  v_bytes := set_byte(v_bytes, 8, (get_byte(v_bytes, 8) & 63) | 128);

  RETURN encode(v_bytes, 'hex')::UUID;
END;
$$;

-- 4. Automatic updated_at Timestamp Trigger
CREATE OR REPLACE FUNCTION prodspan_set_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at := clock_timestamp();
  RETURN NEW;
END;
$$;

-- 5. Current Tenant Context Resolver (Used by ALL RLS Policies)
-- API / Worker executes `SELECT set_config('app.current_workspace_id', $1, true);`
-- at the start of every transaction. Fails closed (returns NULL -> 0 rows) if unset!
CREATE OR REPLACE FUNCTION prodspan_current_workspace_id()
RETURNS UUID
LANGUAGE sql
STABLE
AS $$
  SELECT NULLIF(current_setting('app.current_workspace_id', true), '')::UUID;
$$;

-- =============================================================================
-- Canonical Enums (Bijective with @prodspan/domain & ClickHouse LowCardinality values)
-- =============================================================================

CREATE TYPE workspace_role AS ENUM (
  'owner', 'product_lead', 'engineer', 'viewer'
);

CREATE TYPE api_key_scope AS ENUM (
  'ingest:write', 'signals:read', 'strategy:read', 'query:read', 'rules:write',
  'competitors:write', 'ai:invoke', 'mutations:propose', 'bridge:connect',
  'mcp:read', 'admin:write', 'admin:all'
);

CREATE TYPE connector_provider AS ENUM (
  'github', 'linear', 'jira', 'posthog', 'stripe', 'intercom',
  'zendesk', 'slack', 'gong', 'segment', 'otlp', 'csv_drop', 'custom_webhook'
);

CREATE TYPE connector_status AS ENUM (
  'active', 'paused', 'degraded', 'error', 'syncing', 'disconnected'
);

CREATE TYPE surface_type AS ENUM (
  'web_flow', 'api', 'ai_feature', 'mobile_flow', 'billing', 'onboarding', 'platform'
);

CREATE TYPE surface_lifecycle AS ENUM (
  'discovery', 'beta', 'ga', 'mature', 'deprecated'
);

CREATE TYPE surface_health_status AS ENUM (
  'healthy', 'degraded', 'critical', 'unknown'
);

CREATE TYPE metric_tree_role AS ENUM (
  'north_star', 'input_driver', 'guardrail', 'unit_economics', 'retention_cohort'
);

CREATE TYPE metric_unit AS ENUM (
  'percent', 'usd', 'count', 'ms', 'ratio', 'score'
);

CREATE TYPE metric_direction AS ENUM (
  'higher_is_better', 'lower_is_better', 'target_band'
);

CREATE TYPE ost_node_kind AS ENUM (
  'desired_outcome', 'opportunity', 'sub_opportunity', 'solution', 'assumption_test'
);

CREATE TYPE ost_node_status AS ENUM (
  'active', 'validated', 'invalidated', 'parked', 'archived'
);

CREATE TYPE ost_edge_kind AS ENUM (
  'decomposes_into', 'addressed_by', 'validated_by', 'conflicts_with'
);

CREATE TYPE bet_status AS ENUM (
  'draft', 'discovery', 'risk_review', 'committed', 'in_delivery',
  'shipped', 'verifying_outcome', 'verified_win', 'partial_win',
  'flat_missed', 'regressed_rolled_back', 'killed'
);

CREATE TYPE roadmap_horizon AS ENUM (
  'now', 'next', 'later', 'completed', 'killed'
);

CREATE TYPE lno_category AS ENUM (
  'leverage', 'neutral', 'overhead'
);

CREATE TYPE cagan_risk_level AS ENUM (
  'low', 'medium', 'high', 'unvalidated'
);

CREATE TYPE issue_kind AS ENUM (
  'friction_bug', 'ux_dropoff', 'ai_quality_regression',
  'margin_bleed', 'unmet_need', 'competitive_gap'
);

CREATE TYPE issue_status AS ENUM (
  'new', 'triaging', 'confirmed', 'promoted_to_opportunity',
  'routed_to_quick_fix', 'monitoring', 'resolved', 'wont_fix', 'regressed'
);

CREATE TYPE severity_level AS ENUM (
  'info', 'low', 'medium', 'high', 'critical'
);

CREATE TYPE evidence_stage AS ENUM (
  'quantitative_trigger', 'technical_trace', 'qualitative_voice', 'commercial_impact'
);

CREATE TYPE evidence_source_type AS ENUM (
  'clickhouse_signal', 'ai_eval_trace', 'competitor_diff',
  'release', 'customer_quote', 'external_ticket'
);

CREATE TYPE competitor_tier AS ENUM (
  'direct', 'adjacent', 'incumbent', 'emerging_ai_native'
);

CREATE TYPE competitor_source_kind AS ENUM (
  'changelog', 'rss', 'pricing', 'docs', 'marketing',
  'github_releases', 'status', 'community_feed', 'manual_clip'
);

CREATE TYPE competitor_source_status AS ENUM (
  'active', 'paused', 'robots_blocked', 'blocked_manual_only', 'failing'
);

CREATE TYPE competitor_diff_category AS ENUM (
  'NEW_FEATURE', 'PRICING_CHANGE', 'PACKAGING_SHIFT', 'POSITIONING_PIVOT',
  'API_CAPABILITY', 'UX_REDESIGN', 'PERFORMANCE_CLAIM'
);

CREATE TYPE competitor_diff_triage_status AS ENUM (
  'detected', 'noise_filtered', 'triaged', 'feature_envy_dismissed',
  'watch_list', 'verified_icp_threat', 'promoted_to_gap_issue', 'countered', 'neutralized'
);

CREATE TYPE competitor_threat_classification AS ENUM (
  'verified_icp_threat', 'watch_list', 'feature_envy_noise'
);

CREATE TYPE capability_parity_status AS ENUM (
  'ahead', 'parity', 'behind', 'unknown'
);

CREATE TYPE capability_dimension AS ENUM (
  'core_workflow', 'ux_craft', 'pricing_packaging', 'speed_reliability',
  'ai_quality', 'enterprise_security', 'ecosystem_integrations'
);

CREATE TYPE freshness_status AS ENUM (
  'fresh', 'aging', 'stale_reverify'
);

CREATE TYPE epistemic_class AS ENUM (
  'observed_fact', 'deterministic_computation', 'ai_synthesis',
  'unverified_hypothesis', 'human_decision'
);

CREATE TYPE check_rule_type AS ENUM (
  'threshold_ratio', 'anomaly_burst', 'competitor_trigger', 'bet_outcome_guardrail'
);

CREATE TYPE alert_state AS ENUM (
  'ok', 'pending', 'firing', 'resolved', 'muted', 'snoozed'
);

CREATE TYPE alert_event_status AS ENUM (
  'pending', 'firing', 'acknowledged', 'resolved', 'snoozed'
);

CREATE TYPE alert_channel_provider AS ENUM (
  'slack', 'linear', 'github', 'webhook', 'email'
);

CREATE TYPE spec_doc_status AS ENUM (
  'draft', 'in_review', 'approved', 'synced_to_git',
  'implemented', 'evals_verified', 'archived'
);

CREATE TYPE decision_doc_type AS ENUM (
  'PDR', 'ADR'
);

CREATE TYPE decision_status AS ENUM (
  'proposed', 'accepted', 'superseded', 'deprecated', 'reversed'
);

CREATE TYPE expert_lens AS ENUM (
  'cpo_skeptic', 'discovery_coach', 'competitive_strategist',
  'outcome_auditor', 'unit_economics_cfo', 'spec_eval_architect'
);

CREATE TYPE expert_message_role AS ENUM (
  'user', 'assistant', 'tool', 'system'
);

CREATE TYPE proposed_action_type AS ENUM (
  'DRAFT_STRATEGIC_BET', 'DRAFT_OST_OPPORTUNITY', 'DRAFT_SPEC_PRD',
  'DRAFT_CHECK_RULE', 'DRAFT_DECISION_LOG'
);

CREATE TYPE pending_action_status AS ENUM (
  'pending_approval', 'approved', 'rejected', 'expired'
);

-- Interconnected BYO-Agent, 3-Tier AI Mutation Engine & Decision Playbook Enums (#146 Locked)
CREATE TYPE ai_connection_kind AS ENUM (
  'cli_agent_bridge', 'mcp_external_client', 'local_openai_compat', 'byok_api'
);

CREATE TYPE ai_provider_or_agent AS ENUM (
  'claude_code', 'codex_cli', 'antigravity', 'cursor', 'gemini_cli', 'custom_mcp',
  'ollama', 'vllm', 'lm_studio', 'anthropic', 'openai', 'google_gemini', 'openrouter'
);

CREATE TYPE ai_connection_status AS ENUM (
  'connected', 'degraded', 'disconnected', 'revoked', 'error'
);

CREATE TYPE ai_capability_slot AS ENUM (
  'fast_extraction', 'signal_clustering', 'competitor_diff',
  'deep_product_strategy', 'decision_playbook', 'code_aware_spec', 'data_mutation_proposer'
);

CREATE TYPE ai_mutable_entity_type AS ENUM (
  'product_surface', 'north_star_metric', 'clustered_issue', 'issue_evidence_link',
  'opportunity_node', 'opportunity_edge', 'strategic_bet', 'competitor_diff',
  'capability_matrix_cell', 'check_rule', 'spec_document', 'decision_log'
);

CREATE TYPE autonomy_tier AS ENUM (
  'tier_0_suggest', 'tier_1_guarded_auto', 'tier_2_strict_hitl'
);

CREATE TYPE ai_mutation_status AS ENUM (
  'proposed', 'auto_applied', 'approved', 'rejected', 'rolled_back', 'expired'
);

CREATE TYPE decision_playbook_verdict AS ENUM (
  'build', 'iterate', 'validate_first', 'counter_competitor', 'defer', 'kill'
);

CREATE TYPE handoff_status AS ENUM (
  'not_dispatched', 'queued', 'dispatched', 'in_progress', 'completed', 'failed', 'cancelled'
);

CREATE TYPE trust_zone_type AS ENUM (
  'trusted_internal', 'untrusted_external_data', 'llm_generated'
);

-- Severity ordinal helper used by ingestion upserts (11_ingestion_integrations.md Section 5.5)
CREATE OR REPLACE FUNCTION prodspan_severity_rank(p_sev severity_level)
RETURNS SMALLINT
LANGUAGE sql
IMMUTABLE
STRICT
AS $$
  SELECT CASE p_sev
    WHEN 'info'     THEN 1
    WHEN 'low'      THEN 2
    WHEN 'medium'   THEN 3
    WHEN 'high'     THEN 4
    WHEN 'critical' THEN 5
  END::SMALLINT;
$$;

-- =============================================================================
-- 1. workspaces — Multi-Tenant Root Aggregate
-- =============================================================================
CREATE TABLE workspaces (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  slug                     TEXT NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,62}$'),
  name                     TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  plan_tier                TEXT NOT NULL DEFAULT 'oss_self_hosted'
                             CHECK (plan_tier IN ('oss_self_hosted', 'team', 'enterprise')),
  -- JSONB Contract: { default_currency, default_gross_margin_target_pct, retention_days_signals,
  --   ai_provider, ai_model, embedding_model, pii_redaction_mode, demo_mode, workspace_total_arr_usd }
  settings                 JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- AES-256-GCM envelope-encrypted BYOK LLM API keys (15_security_devops_oss_dx.md Section 3.3)
  encrypted_llm_config     BYTEA,
  llm_config_key_id        TEXT,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at               TIMESTAMPTZ
);

CREATE UNIQUE INDEX uq_workspaces_slug_active
  ON workspaces (slug) WHERE deleted_at IS NULL;

-- =============================================================================
-- 2. users — Platform Identities (Password Argon2id or OIDC/SSO)
-- =============================================================================
CREATE TABLE users (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  email                    CITEXT NOT NULL,
  full_name                TEXT NOT NULL CHECK (length(trim(full_name)) BETWEEN 1 AND 160),
  avatar_url               TEXT,
  password_hash            TEXT,               -- Argon2id PHC string; NULL for SSO-only accounts
  oidc_provider            TEXT,
  oidc_subject             TEXT,
  email_verified_at        TIMESTAMPTZ,
  last_login_at            TIMESTAMPTZ,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at               TIMESTAMPTZ,
  CONSTRAINT chk_users_auth_method CHECK (
    password_hash IS NOT NULL OR (oidc_provider IS NOT NULL AND oidc_subject IS NOT NULL)
  )
);

CREATE UNIQUE INDEX uq_users_email_active
  ON users (email) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX uq_users_oidc_active
  ON users (oidc_provider, oidc_subject)
  WHERE oidc_provider IS NOT NULL AND deleted_at IS NULL;

-- =============================================================================
-- 3. workspace_members — RBAC Membership Binding
-- =============================================================================
CREATE TABLE workspace_members (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id                  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role                     workspace_role NOT NULL DEFAULT 'viewer',
  invited_by               UUID REFERENCES users(id) ON DELETE SET NULL,
  joined_at                TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at               TIMESTAMPTZ
);

CREATE UNIQUE INDEX uq_workspace_members_ws_user_active
  ON workspace_members (workspace_id, user_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_workspace_members_user
  ON workspace_members (user_id) WHERE deleted_at IS NULL;

-- =============================================================================
-- 4. api_keys — Scoped Ingest, Query & MCP Keys (Hashed SHA-256 + Prefix)
-- =============================================================================
CREATE TABLE api_keys (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_by               UUID REFERENCES users(id) ON DELETE SET NULL,
  name                     TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  -- First 15 chars e.g. 'ps_ing_8a2f9c10', 'ps_qry_...', 'ps_mcp_...', 'ps_adm_...', 'ps_brg_...' (cutover: 'ps_*')
  key_prefix               TEXT NOT NULL CHECK (key_prefix ~ '^ps_(ing|qry|mcp|adm|brg)_[a-zA-Z0-9]{6,16}$'),
  key_hash                 CHAR(64) NOT NULL UNIQUE, -- HMAC-SHA256 hex digest (never plaintext)
  scopes                   api_key_scope[] NOT NULL DEFAULT ARRAY['ingest:write']::api_key_scope[],
  surface_allowlist        UUID[],                   -- Optional surface-level restriction (15 §3.2)
  ip_allowlist             INET[],                   -- Optional CIDR/IP restriction (15 §3.2)
  rate_limit_rpm           INTEGER NOT NULL DEFAULT 2000 CHECK (rate_limit_rpm > 0),
  last_used_at             TIMESTAMPTZ,
  expires_at               TIMESTAMPTZ,
  revoked_at               TIMESTAMPTZ,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_api_keys_ws_active
  ON api_keys (workspace_id, key_prefix) WHERE revoked_at IS NULL;

-- =============================================================================
-- 5. connectors — Ingestion Plugins, Encrypted Secrets & Sync Checkpoints
-- =============================================================================
CREATE TABLE connectors (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  provider                 connector_provider NOT NULL,
  name                     TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  status                   connector_status NOT NULL DEFAULT 'active',
  -- JSONB Contract: { repos, project_id, surface_routing_rules, poll_interval_sec, field_mappings }
  config                   JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- AES-256-GCM envelope-encrypted OAuth/API tokens AND webhook HMAC signing secret
  -- (HMAC verification requires decryptable secret, never a one-way hash!)
  encrypted_credentials    BYTEA,
  encrypted_webhook_secret BYTEA,
  credentials_key_id       TEXT,
  -- JSONB Contract: { stream_name -> { cursor, last_event_ts, page_token } }
  sync_cursor              JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_synced_at           TIMESTAMPTZ,
  consecutive_failures     INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
  last_error               TEXT,
  created_by               UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at               TIMESTAMPTZ
);

CREATE UNIQUE INDEX uq_connectors_ws_provider_name_active
  ON connectors (workspace_id, provider, name) WHERE deleted_at IS NULL;
CREATE INDEX idx_connectors_ws_status
  ON connectors (workspace_id, status) WHERE deleted_at IS NULL;

-- =============================================================================
-- 6. [Supporting Parity] connector_sync_runs — Incremental Checkpoint & Health Ledger
-- =============================================================================
CREATE TABLE connector_sync_runs (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  connector_id             UUID NOT NULL REFERENCES connectors(id) ON DELETE CASCADE,
  status                   TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'partial', 'failed')),
  started_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at              TIMESTAMPTZ,
  signals_ingested         INTEGER NOT NULL DEFAULT 0 CHECK (signals_ingested >= 0),
  signals_deduped          INTEGER NOT NULL DEFAULT 0 CHECK (signals_deduped >= 0),
  signals_dlq              INTEGER NOT NULL DEFAULT 0 CHECK (signals_dlq >= 0),
  cursor_before            JSONB,
  cursor_after             JSONB,
  error_summary            TEXT
);

CREATE INDEX idx_connector_sync_runs_ws_conn
  ON connector_sync_runs (workspace_id, connector_id, started_at DESC);

-- =============================================================================
-- 7. product_surfaces — Analogous to Dash0 Services
-- =============================================================================
CREATE TABLE product_surfaces (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  slug                     TEXT NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9_-]{1,62}$'),
  name                     TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  description              TEXT NOT NULL DEFAULT '',
  surface_type             surface_type NOT NULL DEFAULT 'web_flow',
  lifecycle                surface_lifecycle NOT NULL DEFAULT 'ga',
  owner_user_id            UUID REFERENCES users(id) ON DELETE SET NULL,
  parent_surface_id        UUID REFERENCES product_surfaces(id) ON DELETE SET NULL,
  health_status            surface_health_status NOT NULL DEFAULT 'unknown',
  -- Cached deterministic 0..100 health score refreshed from ClickHouse rollups
  health_score             NUMERIC(5, 2) CHECK (health_score BETWEEN 0 AND 100),
  attributed_mrr_usd       NUMERIC(14, 2) NOT NULL DEFAULT 0.00 CHECK (attributed_mrr_usd >= 0),
  target_gross_margin_pct  NUMERIC(5, 2) NOT NULL DEFAULT 70.00
                             CHECK (target_gross_margin_pct BETWEEN 0 AND 100),
  is_ai_powered            BOOLEAN NOT NULL DEFAULT FALSE,
  -- Git glob patterns for automatic culprit release_sha & PR attribution
  repo_paths               TEXT[] NOT NULL DEFAULT '{}',
  -- URL/route glob patterns for Level-3 signal-to-surface resolution (11_ingestion_integrations.md)
  route_patterns           TEXT[] NOT NULL DEFAULT '{}',
  tags                     TEXT[] NOT NULL DEFAULT '{}',
  -- JSONB Contract: { max_p95_latency_ms, max_cls, min_eval_pass_rate,
  --   max_friction_rate_pct, min_conversion_rate_pct, min_m3_retention_pct }
  slo_targets              JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at               TIMESTAMPTZ,
  CONSTRAINT chk_surface_not_self_parent CHECK (parent_surface_id IS DISTINCT FROM id)
);

CREATE UNIQUE INDEX uq_product_surfaces_ws_slug_active
  ON product_surfaces (workspace_id, slug) WHERE deleted_at IS NULL;
CREATE INDEX idx_product_surfaces_ws_health
  ON product_surfaces (workspace_id, health_status, health_score ASC NULLS LAST)
  WHERE deleted_at IS NULL;
CREATE INDEX idx_product_surfaces_tags_gin ON product_surfaces USING GIN (tags);
CREATE INDEX idx_product_surfaces_repo_paths_gin ON product_surfaces USING GIN (repo_paths);
CREATE INDEX idx_product_surfaces_route_patterns_gin ON product_surfaces USING GIN (route_patterns);

-- =============================================================================
-- 8. [Supporting Parity] releases — Culprit Commit SHA & Shipped Version Registry
-- =============================================================================
CREATE TABLE releases (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  surface_id               UUID REFERENCES product_surfaces(id) ON DELETE SET NULL,
  version_tag              TEXT NOT NULL,
  commit_sha               TEXT NOT NULL CHECK (length(commit_sha) BETWEEN 7 AND 64),
  repo_full_name           TEXT NOT NULL DEFAULT '',
  pr_number                INTEGER,
  pr_url                   TEXT,
  title                    TEXT NOT NULL,
  author_handle            TEXT,
  deployed_at              TIMESTAMPTZ NOT NULL,
  -- JSONB Contract: { files_changed: string[], linked_bet_ids: uuid[], rollback_of_sha?: string }
  metadata                 JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_releases_ws_sha
  ON releases (workspace_id, commit_sha);
CREATE INDEX idx_releases_ws_surface_deployed
  ON releases (workspace_id, surface_id, deployed_at DESC);

-- =============================================================================
-- 9. north_star_metrics — North Star & Hierarchical Input Metric Tree
-- =============================================================================
CREATE TABLE north_star_metrics (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  surface_id               UUID REFERENCES product_surfaces(id) ON DELETE SET NULL,
  parent_metric_id         UUID REFERENCES north_star_metrics(id) ON DELETE SET NULL,
  slug                     TEXT NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9_-]{1,62}$'),
  name                     TEXT NOT NULL,
  description              TEXT NOT NULL DEFAULT '',
  tree_role                metric_tree_role NOT NULL DEFAULT 'input_driver',
  is_primary               BOOLEAN NOT NULL DEFAULT FALSE,
  unit                     metric_unit NOT NULL DEFAULT 'percent',
  direction                metric_direction NOT NULL DEFAULT 'higher_is_better',
  -- Safe PQL expression evaluated against ClickHouse surface_metrics_1h / product_signals
  pql_definition           TEXT NOT NULL,
  baseline_value           NUMERIC(18, 4),
  target_value             NUMERIC(18, 4),
  current_value            NUMERIC(18, 4),
  target_date              DATE,
  owner_user_id            UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at               TIMESTAMPTZ,
  CONSTRAINT chk_metric_not_self_parent CHECK (parent_metric_id IS DISTINCT FROM id)
);

CREATE UNIQUE INDEX uq_north_star_metrics_ws_slug_active
  ON north_star_metrics (workspace_id, slug) WHERE deleted_at IS NULL;
CREATE INDEX idx_north_star_metrics_ws_tree
  ON north_star_metrics (workspace_id, parent_metric_id, tree_role) WHERE deleted_at IS NULL;

-- =============================================================================
-- 10. opportunity_nodes — Teresa Torres Opportunity Solution Tree (OST) Nodes
-- =============================================================================
CREATE TABLE opportunity_nodes (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  surface_id               UUID REFERENCES product_surfaces(id) ON DELETE SET NULL,
  -- Multi-surface linkage queried by 12 Step 2A (`$3::uuid = ANY(onode.surface_ids)`)
  surface_ids              UUID[] NOT NULL DEFAULT '{}',
  north_star_metric_id     UUID REFERENCES north_star_metrics(id) ON DELETE SET NULL,
  node_kind                ost_node_kind NOT NULL,
  status                   ost_node_status NOT NULL DEFAULT 'active',
  title                    TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 240),
  description              TEXT NOT NULL DEFAULT '',
  -- JSONB Contract (assumption_test nodes): { belief, falsification_threshold, sample_size_target, method }
  assumption_hypothesis    JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- JSONB Contract: { signal_count, unique_accounts, affected_arr_usd, competitor_gap_count, confidence_score }
  evidence_summary         JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- React Flow canvas layout coordinates: { x: number, y: number, collapsed?: boolean }
  canvas_position          JSONB NOT NULL DEFAULT '{"x":0,"y":0}'::jsonb,
  owner_user_id            UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at               TIMESTAMPTZ
);

CREATE INDEX idx_opportunity_nodes_ws_kind_status
  ON opportunity_nodes (workspace_id, node_kind, status) WHERE deleted_at IS NULL;
CREATE INDEX idx_opportunity_nodes_ws_surface
  ON opportunity_nodes (workspace_id, surface_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_opportunity_nodes_surface_ids_gin
  ON opportunity_nodes USING GIN (surface_ids) WHERE deleted_at IS NULL;

-- =============================================================================
-- 11. opportunity_edges — Directed OST Graph Edges (Acyclic Validated in Service Layer)
-- =============================================================================
CREATE TABLE opportunity_edges (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  source_node_id           UUID NOT NULL REFERENCES opportunity_nodes(id) ON DELETE CASCADE,
  target_node_id           UUID NOT NULL REFERENCES opportunity_nodes(id) ON DELETE CASCADE,
  edge_kind                ost_edge_kind NOT NULL DEFAULT 'decomposes_into',
  weight                   NUMERIC(5, 2) NOT NULL DEFAULT 1.00 CHECK (weight >= 0),
  rationale                TEXT NOT NULL DEFAULT '',
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT chk_ost_edge_no_self_loop CHECK (source_node_id <> target_node_id)
);

CREATE UNIQUE INDEX uq_opportunity_edges_ws_src_tgt_kind
  ON opportunity_edges (workspace_id, source_node_id, target_node_id, edge_kind);
CREATE INDEX idx_opportunity_edges_ws_source ON opportunity_edges (workspace_id, source_node_id);
CREATE INDEX idx_opportunity_edges_ws_target ON opportunity_edges (workspace_id, target_node_id);

-- =============================================================================
-- 12. strategic_bets — Hypothesis-Driven Bets with Cagan 4-Risks, LNO, DHM & Outcome Ledger
-- =============================================================================
CREATE TABLE strategic_bets (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  bet_code                 TEXT NOT NULL CHECK (bet_code ~ '^BET-[0-9]{3,6}$'),
  surface_id               UUID REFERENCES product_surfaces(id) ON DELETE SET NULL,
  opportunity_node_id      UUID REFERENCES opportunity_nodes(id) ON DELETE SET NULL,
  north_star_metric_id     UUID REFERENCES north_star_metrics(id) ON DELETE SET NULL,
  title                    TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 240),
  summary                  TEXT NOT NULL DEFAULT '',
  status                   bet_status NOT NULL DEFAULT 'draft',
  roadmap_horizon          roadmap_horizon NOT NULL DEFAULT 'next',
  lno_category             lno_category NOT NULL DEFAULT 'leverage',
  confidence_score         SMALLINT NOT NULL DEFAULT 50 CHECK (confidence_score BETWEEN 0 AND 100),
  expected_arr_impact_usd  NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
  estimated_effort_days    NUMERIC(6, 1) CHECK (estimated_effort_days >= 0),
  -- Deterministic Product Duration & Horizon Forecasting (03, 07, 13, 146)
  estimated_duration_days  NUMERIC(6, 1) CHECK (estimated_duration_days >= 0),
  duration_p50_days        NUMERIC(6, 1) CHECK (duration_p50_days >= 0),
  duration_p90_days        NUMERIC(6, 1) CHECK (duration_p90_days >= 0),
  duration_confidence      SMALLINT CHECK (duration_confidence BETWEEN 0 AND 100),
  ai_duration_rationale    TEXT NOT NULL DEFAULT '',
  -- JSONB Contracts (validated via Zod in @prodspan/domain):
  -- hypothesis: { statement, target_segment, expected_behavior_change, metric_slug, baseline, target_delta, kill_criteria }
  hypothesis               JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- opportunity_cost: { explicit_non_goals: string[], deferred_bet_ids: uuid[], capacity_tradeoff_note }
  opportunity_cost         JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- cagan_four_risks: { value|usability|feasibility|viability: { rating: low|medium|high|unvalidated, rationale, evidence_refs[] } }
  cagan_four_risks         JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- doshi_audit: { lno_rationale, output_vs_outcome_score, feature_factory_flags: string[], audited_at }
  doshi_audit              JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- dhm_score: { delight: 0..5, hard_to_copy: 0..5, margin_enhancing: 0..5, moat_notes }
  dhm_score                JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- milestones: [{ id, title, target_date, status, linked_pr_urls[] }]
  milestones               JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- success_criteria: [{ metric_slug, baseline, target, checkpoint_days: 7|30|90, pql_query }]
  success_criteria         JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- outcome_ledger: [{ checkpoint_days, evaluated_at, actual_value, target_value, verdict, notes }]
  outcome_ledger           JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- prediction_calibration: { predicted_delta, observed_delta, calibration_error_pct, lessons_learned }
  prediction_calibration   JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- external_links: { linear_issue_id, github_pr_urls[], jira_key }
  external_links           JSONB NOT NULL DEFAULT '{}'::jsonb,
  owner_user_id            UUID REFERENCES users(id) ON DELETE SET NULL,
  target_ship_date         DATE,
  shipped_at               TIMESTAMPTZ,
  shipped_release_id       UUID REFERENCES releases(id) ON DELETE SET NULL,
  search_tsv               TSVECTOR GENERATED ALWAYS AS (
                             to_tsvector('english', coalesce(bet_code, '') || ' ' || coalesce(title, '') || ' ' || coalesce(summary, ''))
                           ) STORED,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at               TIMESTAMPTZ,
  CONSTRAINT chk_bet_duration_p90_gte_p50 CHECK (
    duration_p90_days IS NULL OR duration_p50_days IS NULL OR duration_p90_days >= duration_p50_days
  )
);

CREATE UNIQUE INDEX uq_strategic_bets_ws_code_active
  ON strategic_bets (workspace_id, bet_code) WHERE deleted_at IS NULL;
CREATE INDEX idx_strategic_bets_ws_status_horizon
  ON strategic_bets (workspace_id, status, roadmap_horizon, updated_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_strategic_bets_ws_surface
  ON strategic_bets (workspace_id, surface_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_strategic_bets_search_gin ON strategic_bets USING GIN (search_tsv);
CREATE INDEX idx_strategic_bets_cagan_gin ON strategic_bets USING GIN (cagan_four_risks jsonb_path_ops);

-- =============================================================================
-- 13. clustered_issues — "What Needs to Change" Grouped from Raw Signals
-- =============================================================================
CREATE TABLE clustered_issues (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  surface_id               UUID REFERENCES product_surfaces(id) ON DELETE SET NULL,
  -- Deterministic canonical fingerprint for idempotent micro-batch clustering upserts
  fingerprint              TEXT NOT NULL CHECK (length(fingerprint) BETWEEN 8 AND 160),
  title                    TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 280),
  summary                  TEXT NOT NULL DEFAULT '',
  issue_kind               issue_kind NOT NULL DEFAULT 'friction_bug',
  friction_category        TEXT NOT NULL DEFAULT 'uncategorized',
  severity                 severity_level NOT NULL DEFAULT 'medium',
  status                   issue_status NOT NULL DEFAULT 'new',
  -- Deterministic 0..100 score (frequency x deduped ARR x recency x severity x strategic weight)
  impact_score             NUMERIC(5, 2) NOT NULL DEFAULT 0.00 CHECK (impact_score BETWEEN 0 AND 100),
  signal_count             INTEGER NOT NULL DEFAULT 0 CHECK (signal_count >= 0),
  unique_users_count       INTEGER NOT NULL DEFAULT 0 CHECK (unique_users_count >= 0),
  unique_accounts_count    INTEGER NOT NULL DEFAULT 0 CHECK (unique_accounts_count >= 0),
  -- Non-double-counted ARR across distinct affected accounts
  arr_at_risk_usd          NUMERIC(14, 2) NOT NULL DEFAULT 0.00 CHECK (arr_at_risk_usd >= 0),
  -- Deduplicated map { account_id -> { arr_usd, signal_count } } capped at top 500 accounts (11 §5.4)
  affected_accounts_map    JSONB NOT NULL DEFAULT '{}'::jsonb,
  sentiment_avg            NUMERIC(4, 3) CHECK (sentiment_avg BETWEEN -1.000 AND 1.000),
  first_seen_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  culprit_release_id       UUID REFERENCES releases(id) ON DELETE SET NULL,
  culprit_release_sha      TEXT,
  promoted_opportunity_id  UUID REFERENCES opportunity_nodes(id) ON DELETE SET NULL,
  promoted_bet_id          UUID REFERENCES strategic_bets(id) ON DELETE SET NULL,
  assignee_user_id         UUID REFERENCES users(id) ON DELETE SET NULL,
  competitor_mentions      TEXT[] NOT NULL DEFAULT '{}',
  -- JSONB Contracts:
  -- segment_breakdown: { enterprise: count, mid_market: count, smb: count, ... }
  segment_breakdown        JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- change_proposal: { recommended_action, route: 'opportunity'|'quick_fix'|'monitor', rationale }
  change_proposal          JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- competitive_context (populated when issue_kind = 'competitive_gap'): { competitor_ids[], diff_ids[], capability_key }
  competitive_context      JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- top_attributes: { top_release_shas[], representative_quotes[], centroid_embedding_id }
  top_attributes           JSONB NOT NULL DEFAULT '{}'::jsonb,
  search_tsv               TSVECTOR GENERATED ALWAYS AS (
                             to_tsvector('english', coalesce(title, '') || ' ' || coalesce(summary, '') || ' ' || coalesce(friction_category, ''))
                           ) STORED,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at               TIMESTAMPTZ
);

-- Exact upsert target matching 11_ingestion_integrations.md Section 5.5
CREATE UNIQUE INDEX uq_clustered_issues_ws_fingerprint_active
  ON clustered_issues (workspace_id, fingerprint) WHERE deleted_at IS NULL;
-- Command Center "Needs Attention Now" ranked feed
CREATE INDEX idx_clustered_issues_ws_impact
  ON clustered_issues (workspace_id, status, impact_score DESC, last_seen_at DESC)
  WHERE deleted_at IS NULL;
-- Surface Health Grid aggregation
CREATE INDEX idx_clustered_issues_ws_surface_status
  ON clustered_issues (workspace_id, surface_id, status) WHERE deleted_at IS NULL;
CREATE INDEX idx_clustered_issues_competitors_gin ON clustered_issues USING GIN (competitor_mentions);
CREATE INDEX idx_clustered_issues_search_gin ON clustered_issues USING GIN (search_tsv);
CREATE INDEX idx_clustered_issues_title_trgm ON clustered_issues USING GIN (title gin_trgm_ops);

-- =============================================================================
-- 14. issue_evidence_links — Causal Evidence Chain Links (Waterfall Hydration Anchor)
-- =============================================================================
CREATE TABLE issue_evidence_links (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  issue_id                 UUID NOT NULL REFERENCES clustered_issues(id) ON DELETE CASCADE,
  evidence_stage           evidence_stage NOT NULL DEFAULT 'qualitative_voice',
  source_type              evidence_source_type NOT NULL DEFAULT 'clickhouse_signal',
  -- Direct UUID pointer to ClickHouse product_signals.signal_id (nullable for release/diff links)
  signal_id                UUID,
  -- Universal string ref (signal_id text, ai_eval_traces.trace_id, competitor_diffs.id, release.id)
  external_ref_id          TEXT NOT NULL,
  source                   TEXT NOT NULL DEFAULT 'sdk',
  -- Stored for ClickHouse partition pruning when hydrating /issues/:id/waterfall!
  signal_timestamp         TIMESTAMPTZ NOT NULL DEFAULT now(),
  account_id               TEXT,
  account_arr_usd          NUMERIC(14, 2) NOT NULL DEFAULT 0.00 CHECK (account_arr_usd >= 0),
  excerpt_redacted         TEXT NOT NULL DEFAULT '',
  external_url             TEXT,
  trust_zone               trust_zone_type NOT NULL DEFAULT 'untrusted_external_data',
  match_score              NUMERIC(5, 4) NOT NULL DEFAULT 1.0000 CHECK (match_score BETWEEN 0 AND 1),
  metadata                 JSONB NOT NULL DEFAULT '{}'::jsonb,
  linked_at                TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Supports BOTH ON CONFLICT (workspace_id, issue_id, signal_id) AND universal ref dedup
CREATE UNIQUE INDEX uq_issue_evidence_ws_issue_signal
  ON issue_evidence_links (workspace_id, issue_id, signal_id) WHERE signal_id IS NOT NULL;
CREATE UNIQUE INDEX uq_issue_evidence_ws_issue_ref
  ON issue_evidence_links (workspace_id, issue_id, source_type, external_ref_id);
CREATE INDEX idx_issue_evidence_waterfall
  ON issue_evidence_links (workspace_id, issue_id, evidence_stage, account_arr_usd DESC, signal_timestamp DESC);
CREATE INDEX idx_issue_evidence_ws_ref
  ON issue_evidence_links (workspace_id, external_ref_id);

-- =============================================================================
-- 15. competitors — Tracked Competitors & Strategic Moat Profiles (03 & 12 Parity)
-- =============================================================================
CREATE TABLE competitors (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  slug                     TEXT NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9_-]{1,62}$'),
  name                     TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  domain                   TEXT NOT NULL DEFAULT '',
  website_url              TEXT NOT NULL CHECK (website_url ~* '^https?://'),
  logo_url                 TEXT,
  -- Lowercased aliases matched against ClickHouse product_signals.competitor_mentions
  aliases                  TEXT[] NOT NULL DEFAULT '{}',
  tier                     competitor_tier NOT NULL DEFAULT 'direct',
  icp_overlap_score        SMALLINT NOT NULL DEFAULT 50 CHECK (icp_overlap_score BETWEEN 0 AND 100),
  threat_level             TEXT NOT NULL DEFAULT 'moderate'
                             CHECK (threat_level IN ('critical', 'high', 'moderate', 'low')),
  tracked_surface_ids      UUID[] NOT NULL DEFAULT '{}',
  positioning_note         TEXT NOT NULL DEFAULT '',
  -- JSONB Contract (03 §7): DhmMoatScore (delight/hardToCopy/marginEnhancing 0..5)
  dhm_moat_score           JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- JSONB Contract (03 §7): GreenwaldMoatAssessment
  greenwald_moat_profile   JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- JSONB Contract (03 §7): { deals_won_count, deals_lost_count, churned_to_count, arr_lost_usd, last_updated_at }
  win_loss_summary         JSONB NOT NULL DEFAULT '{}'::jsonb,
  pricing_summary          JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active                BOOLEAN NOT NULL DEFAULT TRUE,
  created_by               UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at               TIMESTAMPTZ
);

CREATE UNIQUE INDEX uq_competitors_ws_slug_active
  ON competitors (workspace_id, slug) WHERE deleted_at IS NULL;
CREATE INDEX idx_competitors_ws_aliases_gin ON competitors USING GIN (aliases);
CREATE INDEX idx_competitors_tracked_surfaces_gin ON competitors USING GIN (tracked_surface_ids);

-- =============================================================================
-- 16. competitor_sources — Polite, robots.txt-Enforced Public URL Monitors (03 & 12 Parity)
-- =============================================================================
CREATE TABLE competitor_sources (
  id                          UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id                UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  competitor_id               UUID NOT NULL REFERENCES competitors(id) ON DELETE CASCADE,
  source_kind                 competitor_source_kind NOT NULL,
  -- Scheme allowlist enforced at DB layer (defense-in-depth alongside apps/crawler SSRF guard)
  url                         TEXT NOT NULL CHECK (url ~* '^https?://'),
  poll_interval_minutes       INTEGER NOT NULL DEFAULT 360 CHECK (poll_interval_minutes BETWEEN 30 AND 10080),
  capture_screenshot          BOOLEAN NOT NULL DEFAULT FALSE,
  -- Non-negotiable RFC 9309 ethical crawling policy & live state (12_competitive_intelligence_engine.md)
  respect_robots_txt          BOOLEAN NOT NULL DEFAULT TRUE CHECK (respect_robots_txt = TRUE),
  robots_allowed              BOOLEAN NOT NULL DEFAULT TRUE,
  robots_checked_at           TIMESTAMPTZ,
  crawl_delay_sec             INTEGER CHECK (crawl_delay_sec IS NULL OR crawl_delay_sec BETWEEN 5 AND 300),
  etag                        TEXT,
  last_modified               TEXT,
  last_content_hash           CHAR(64),
  last_fetched_at             TIMESTAMPTZ,
  next_check_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  status                      competitor_source_status NOT NULL DEFAULT 'active',
  health_reason               TEXT,
  consecutive_failures        INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_failures >= 0),
  consecutive_unchanged_count INTEGER NOT NULL DEFAULT 0 CHECK (consecutive_unchanged_count >= 0),
  created_by                  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at                  TIMESTAMPTZ
);

CREATE UNIQUE INDEX uq_competitor_sources_ws_comp_url_active
  ON competitor_sources (workspace_id, competitor_id, url) WHERE deleted_at IS NULL;
-- Crawler scheduler polling index
CREATE INDEX idx_competitor_sources_due
  ON competitor_sources (next_check_at ASC)
  WHERE deleted_at IS NULL AND status = 'active' AND robots_allowed = TRUE;

-- =============================================================================
-- 17. competitor_snapshots — Append-Only Immutable Provenance & ArtifactStore Pointers
-- =============================================================================
CREATE TABLE competitor_snapshots (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  competitor_id            UUID NOT NULL REFERENCES competitors(id) ON DELETE CASCADE,
  source_id                UUID REFERENCES competitor_sources(id) ON DELETE SET NULL,
  capture_method           TEXT NOT NULL DEFAULT 'http_auto'
                             CHECK (capture_method IN ('http_auto', 'playwright_visual', 'api_native', 'manual_clip')),
  provenance_type          TEXT NOT NULL CHECK (provenance_type IN (
                             'public_snapshot', 'official_api', 'human_screenshot',
                             'win_loss_reported', 'manual_unverified'
                           )),
  source_url               TEXT,
  http_status              SMALLINT,
  content_sha256           CHAR(64) NOT NULL,   -- SHA-256 of canonicalized Markdown (03 wire alias: contentHash)
  simhash64                BIGINT,
  -- Content-addressed ArtifactStore URIs (raw HTML/MD & screenshots live out-of-band!)
  canonical_md_uri         TEXT NOT NULL,       -- 03 wire alias: markdownObjectKey
  raw_artifact_uri         TEXT,
  screenshot_webp_uri      TEXT,                -- 03 wire alias: screenshotObjectKey
  extracted_text_preview   TEXT NOT NULL DEFAULT '',
  trust_zone               trust_zone_type NOT NULL DEFAULT 'untrusted_external_data',
  -- JSONB Contracts (aligned with 03 §7 & 12 §6.1):
  pricing_snapshot         JSONB NOT NULL DEFAULT '{}'::jsonb, -- PricingPackagingSnapshot
  ux_teardown              JSONB NOT NULL DEFAULT '{}'::jsonb, -- UxTeardownArtifact
  structured_ast           JSONB NOT NULL DEFAULT '{}'::jsonb, -- OpenAPI / JSON-LD deterministic AST
  byte_size                INTEGER NOT NULL DEFAULT 0 CHECK (byte_size >= 0),
  captured_by              UUID REFERENCES users(id) ON DELETE SET NULL,
  fetched_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_competitor_snapshots_ws_source_time
  ON competitor_snapshots (workspace_id, source_id, fetched_at DESC);
CREATE INDEX idx_competitor_snapshots_ws_comp_hash
  ON competitor_snapshots (workspace_id, competitor_id, content_sha256);

-- =============================================================================
-- 18. competitor_diffs — Typed Semantic Diffs with Deterministic Threat Scoring
-- =============================================================================
CREATE TABLE competitor_diffs (
  id                           UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id                 UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  competitor_id                UUID NOT NULL REFERENCES competitors(id) ON DELETE CASCADE,
  source_id                    UUID REFERENCES competitor_sources(id) ON DELETE SET NULL,
  surface_id                   UUID REFERENCES product_surfaces(id) ON DELETE SET NULL,
  prev_snapshot_id             UUID REFERENCES competitor_snapshots(id) ON DELETE SET NULL,
  curr_snapshot_id             UUID NOT NULL REFERENCES competitor_snapshots(id) ON DELETE RESTRICT,
  event_type                   competitor_diff_category NOT NULL,
  triage_status                competitor_diff_triage_status NOT NULL DEFAULT 'detected',
  noise_filtered               BOOLEAN NOT NULL DEFAULT FALSE,
  noise_reason                 TEXT,
  extraction_mode              TEXT NOT NULL DEFAULT 'deterministic_ast'
                                 CHECK (extraction_mode IN ('deterministic_ast', 'llm_structured', 'deterministic_raw_diff', 'manual_clip')),
  verification_status          TEXT NOT NULL DEFAULT 'deterministic'
                                 CHECK (verification_status IN ('deterministic', 'verified', 'abstained_unverified')),
  epistemic_class              epistemic_class NOT NULL DEFAULT 'ai_synthesis',
  confidence                   NUMERIC(4, 3) NOT NULL DEFAULT 1.000 CHECK (confidence BETWEEN 0 AND 1),
  significance_score           SMALLINT NOT NULL DEFAULT 0 CHECK (significance_score BETWEEN 0 AND 100),
  -- Deterministic Anti-Feature-Envy Threat Scoring (0..100, zero LLM math)
  threat_score                 NUMERIC(5, 2) NOT NULL DEFAULT 0.00 CHECK (threat_score BETWEEN 0 AND 100),
  classification               competitor_threat_classification NOT NULL DEFAULT 'watch_list',
  title                        TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 280),
  summary                      TEXT NOT NULL DEFAULT '',
  extracted_capability_keys    TEXT[] NOT NULL DEFAULT '{}', -- GIN-indexed for 14 Competitor Trigger Rules
  affected_surface_ids         UUID[] NOT NULL DEFAULT '{}',
  -- JSONB Contracts (12 §6.1 & 03 §7 parity):
  evidence_quotes              JSONB NOT NULL DEFAULT '[]'::jsonb, -- Verified EvidenceQuoteSchema[]
  pricing_deltas               JSONB NOT NULL DEFAULT '[]'::jsonb, -- Structured PricingDeltaSchema[]
  visual_diff_ratio            NUMERIC(5, 4) CHECK (visual_diff_ratio BETWEEN 0 AND 1),
  visual_diff_mask_uri         TEXT,
  -- Deterministic Correlation Rollups (computed strictly in ClickHouse/Postgres/TS)
  correlated_signal_count      INTEGER NOT NULL DEFAULT 0 CHECK (correlated_signal_count >= 0),
  correlated_churn_count       INTEGER NOT NULL DEFAULT 0 CHECK (correlated_churn_count >= 0),
  direct_competitor_arr_usd    NUMERIC(14, 2) NOT NULL DEFAULT 0.00 CHECK (direct_competitor_arr_usd >= 0),
  thematic_overlap_arr_usd     NUMERIC(14, 2) NOT NULL DEFAULT 0.00 CHECK (thematic_overlap_arr_usd >= 0),
  correlated_arr_exposed_usd   NUMERIC(14, 2) NOT NULL DEFAULT 0.00 CHECK (correlated_arr_exposed_usd >= 0),
  cited_signal_ids             UUID[] NOT NULL DEFAULT '{}',
  linked_opportunity_ids       UUID[] NOT NULL DEFAULT '{}',
  threat_score_breakdown       JSONB NOT NULL DEFAULT '{}'::jsonb,
  promoted_issue_id            UUID REFERENCES clustered_issues(id) ON DELETE SET NULL,
  -- Semantic embedding for cross-diff & thematic customer demand correlation
  embedding                    vector(1536),
  search_tsv                   TSVECTOR GENERATED ALWAYS AS (
                                 to_tsvector('english', coalesce(title, '') || ' ' || coalesce(summary, ''))
                               ) STORED,
  detected_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  scored_at                    TIMESTAMPTZ,
  created_at                   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_competitor_diffs_feed
  ON competitor_diffs (workspace_id, noise_filtered, threat_score DESC, detected_at DESC);
CREATE INDEX idx_competitor_diffs_comp_time
  ON competitor_diffs (workspace_id, competitor_id, detected_at DESC);
CREATE INDEX idx_competitor_diffs_surfaces_gin
  ON competitor_diffs USING GIN (affected_surface_ids) WHERE noise_filtered = FALSE;
CREATE INDEX idx_competitor_diffs_cap_keys_gin
  ON competitor_diffs USING GIN (extracted_capability_keys);
CREATE INDEX idx_competitor_diffs_search_gin ON competitor_diffs USING GIN (search_tsv);
CREATE INDEX idx_competitor_diffs_embedding_hnsw
  ON competitor_diffs USING hnsw (embedding vector_cosine_ops) WITH (m = 16, ef_construction = 128);

-- =============================================================================
-- 19. capability_matrix_cells — Us vs. Competitors Matrix with HITL Proposals & Freshness
-- =============================================================================
CREATE TABLE capability_matrix_cells (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  surface_id               UUID NOT NULL REFERENCES product_surfaces(id) ON DELETE CASCADE,
  competitor_id            UUID NOT NULL REFERENCES competitors(id) ON DELETE CASCADE,
  capability_key           TEXT NOT NULL CHECK (capability_key ~ '^[a-z0-9][a-z0-9._-]{1,80}$'),
  capability_name          TEXT NOT NULL,
  capability_category      capability_dimension NOT NULL DEFAULT 'core_workflow',
  parity_status            capability_parity_status NOT NULL DEFAULT 'unknown',
  our_rating               SMALLINT NOT NULL DEFAULT 0 CHECK (our_rating BETWEEN 0 AND 5),
  competitor_rating        SMALLINT NOT NULL DEFAULT 0 CHECK (competitor_rating BETWEEN 0 AND 5),
  gap_delta                SMALLINT GENERATED ALWAYS AS (our_rating - competitor_rating) STORED,
  evidence_summary         TEXT NOT NULL DEFAULT '',
  evidence_snapshot_ids    UUID[] NOT NULL DEFAULT '{}',
  evidence_diff_ids        UUID[] NOT NULL DEFAULT '{}',
  teardown_artifact        JSONB,
  dhm_score                JSONB,
  customer_mention_count   INTEGER NOT NULL DEFAULT 0 CHECK (customer_mention_count >= 0),
  churn_attribution_count  INTEGER NOT NULL DEFAULT 0 CHECK (churn_attribution_count >= 0),
  arr_at_risk_usd          NUMERIC(14, 2) NOT NULL DEFAULT 0.00 CHECK (arr_at_risk_usd >= 0),
  epistemic_class          epistemic_class NOT NULL DEFAULT 'human_decision',
  freshness_status         freshness_status NOT NULL DEFAULT 'fresh',
  -- Dual-Lane HITL Proposal JSONB: { proposed_status, reason, diff_id, snapshot_id }
  pending_proposal         JSONB,
  status_history           JSONB NOT NULL DEFAULT '[]'::jsonb,
  linked_opportunity_id    UUID REFERENCES opportunity_nodes(id) ON DELETE SET NULL,
  last_verified_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  verified_by_user_id      UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at               TIMESTAMPTZ
);

CREATE UNIQUE INDEX uq_capability_matrix_ws_surf_comp_cap_active
  ON capability_matrix_cells (workspace_id, surface_id, competitor_id, capability_key)
  WHERE deleted_at IS NULL;
CREATE INDEX idx_capability_matrix_ws_surface_parity
  ON capability_matrix_cells (workspace_id, surface_id, parity_status) WHERE deleted_at IS NULL;
CREATE INDEX idx_capability_matrix_ws_comp_parity
  ON capability_matrix_cells (workspace_id, competitor_id, parity_status) WHERE deleted_at IS NULL;

-- =============================================================================
-- 20. [Supporting Parity] competitor_teardowns — DHM & Greenwald Moat Studio Records
-- =============================================================================
CREATE TABLE competitor_teardowns (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  competitor_id            UUID NOT NULL REFERENCES competitors(id) ON DELETE CASCADE,
  surface_id               UUID REFERENCES product_surfaces(id) ON DELETE SET NULL,
  title                    TEXT NOT NULL,
  epistemic_class          epistemic_class NOT NULL DEFAULT 'human_decision',
  -- JSONB Contract: { delight_findings[], hard_to_copy_barriers[], margin_implications, counter_strategy }
  dhm_payload              JSONB NOT NULL DEFAULT '{}'::jsonb,
  artifact_uris            TEXT[] NOT NULL DEFAULT '{}',
  linked_opportunity_id    UUID REFERENCES opportunity_nodes(id) ON DELETE SET NULL,
  author_user_id           UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at               TIMESTAMPTZ
);

CREATE INDEX idx_competitor_teardowns_ws_comp
  ON competitor_teardowns (workspace_id, competitor_id, created_at DESC) WHERE deleted_at IS NULL;

-- =============================================================================
-- 21. [Supporting Parity] alert_channels — Encrypted Alert Routing Targets
-- =============================================================================
CREATE TABLE alert_channels (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name                     TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  provider                 alert_channel_provider NOT NULL,
  -- AES-256-GCM envelope-encrypted webhook URL / Slack token / Linear API key
  config_encrypted         BYTEA NOT NULL,
  credentials_key_id       TEXT NOT NULL,
  -- JSONB Contract: { severities: severity_level[], surface_ids: uuid[] }
  routing_filter           JSONB NOT NULL DEFAULT '{}'::jsonb,
  enabled                  BOOLEAN NOT NULL DEFAULT TRUE,
  created_by               UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at               TIMESTAMPTZ
);

CREATE INDEX idx_alert_channels_ws_enabled
  ON alert_channels (workspace_id, provider) WHERE enabled = TRUE AND deleted_at IS NULL;

-- =============================================================================
-- 22. check_rules — Dash0 Check Rules Parity (Threshold, MAD/EWMA Burst, Competitor, Bet Guardrail)
-- =============================================================================
CREATE TABLE check_rules (
  id                            UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id                  UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  surface_id                    UUID REFERENCES product_surfaces(id) ON DELETE SET NULL,
  linked_bet_id                 UUID REFERENCES strategic_bets(id) ON DELETE SET NULL,
  linked_metric_id              UUID REFERENCES north_star_metrics(id) ON DELETE SET NULL,
  name                          TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 160),
  description                   TEXT NOT NULL DEFAULT '',
  rule_type                     check_rule_type NOT NULL,
  severity                      severity_level NOT NULL DEFAULT 'high',
  pql_query                     TEXT NOT NULL,
  -- JSONB Contract (typed union per rule_type matching 14_query_and_check_rules_engine.md):
  -- threshold_ratio:       { metric, operator, degraded_threshold, critical_threshold, baseline_window_days, min_samples }
  -- anomaly_burst:         { mad_zscore_degraded, mad_zscore_critical, ewma_alpha, seasonality_mode, min_samples }
  -- competitor_trigger:    { competitor_ids[], require_active_ost, min_churn_signals, min_threat_score }
  -- bet_outcome_guardrail: { checkpoints_days: [7, 30, 90], target_metric_slug, min_expected_delta }
  condition                     JSONB NOT NULL,
  eval_interval_sec             INTEGER NOT NULL DEFAULT 300 CHECK (eval_interval_sec >= 60),
  for_duration_sec              INTEGER NOT NULL DEFAULT 900 CHECK (for_duration_sec >= 0),
  hysteresis_recovery_threshold DOUBLE PRECISION,
  keep_firing_for_sec           INTEGER NOT NULL DEFAULT 300 CHECK (keep_firing_for_sec >= 0),
  cooldown_sec                  INTEGER NOT NULL DEFAULT 3600 CHECK (cooldown_sec >= 0),
  evaluation_delay_sec          INTEGER NOT NULL DEFAULT 60 CHECK (evaluation_delay_sec >= 0),
  on_no_data                    TEXT NOT NULL DEFAULT 'keep_last_state'
                                  CHECK (on_no_data IN ('ok', 'keep_last_state', 'alert_degraded')),
  dedupe_key_template           TEXT NOT NULL DEFAULT '{{rule_id}}:{{surface_slug}}',
  channel_ids                   UUID[] NOT NULL DEFAULT '{}',
  current_state                 alert_state NOT NULL DEFAULT 'ok',
  enabled                       BOOLEAN NOT NULL DEFAULT TRUE,
  snoozed_until                 TIMESTAMPTZ,
  -- Cached result of POST /v1/rules/preview 30-day historical backtest
  last_backtest_30d             JSONB,
  last_evaluated_at             TIMESTAMPTZ,
  last_fired_at                 TIMESTAMPTZ,
  created_by                    UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at                    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                    TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at                    TIMESTAMPTZ
);

CREATE INDEX idx_check_rules_ws_state
  ON check_rules (workspace_id, current_state, enabled) WHERE deleted_at IS NULL;
CREATE INDEX idx_check_rules_scheduler_due
  ON check_rules (last_evaluated_at ASC NULLS FIRST)
  WHERE enabled = TRUE AND deleted_at IS NULL;

-- =============================================================================
-- 23. [Supporting Parity] check_rule_states — Per-Group Hysteresis State Machine
-- =============================================================================
CREATE TABLE check_rule_states (
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  rule_id                  UUID NOT NULL REFERENCES check_rules(id) ON DELETE CASCADE,
  fingerprint              CHAR(64) NOT NULL,   -- SHA-256 of canonical group_key
  group_key                JSONB NOT NULL DEFAULT '{}'::jsonb,
  state                    alert_state NOT NULL DEFAULT 'ok',
  firing_severity          TEXT CHECK (firing_severity IN ('degraded', 'critical')),
  sub_state                TEXT CHECK (sub_state IN ('active', 'recovering', 'no_data')),
  state_entered_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  breach_started_at        TIMESTAMPTZ,
  last_value               DOUBLE PRECISION,
  last_baseline            DOUBLE PRECISION,
  last_sample_count        INTEGER NOT NULL DEFAULT 0,
  active_alert_id          UUID,
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, rule_id, fingerprint)
);

-- =============================================================================
-- 24. alert_events — Immutable Alert Incident Ledger with Root-Cause Enrichment
-- =============================================================================
CREATE TABLE alert_events (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  check_rule_id            UUID NOT NULL REFERENCES check_rules(id) ON DELETE CASCADE,
  surface_id               UUID REFERENCES product_surfaces(id) ON DELETE SET NULL,
  fingerprint              CHAR(64) NOT NULL,
  dedupe_key               TEXT NOT NULL,
  group_key                JSONB NOT NULL DEFAULT '{}'::jsonb,
  severity                 severity_level NOT NULL DEFAULT 'high',
  status                   alert_event_status NOT NULL DEFAULT 'firing',
  title                    TEXT NOT NULL,
  triggered_value          DOUBLE PRECISION,
  threshold_value          DOUBLE PRECISION,
  baseline_value           DOUBLE PRECISION,
  culprit_release_sha      TEXT,
  explorer_deep_link_pql   TEXT NOT NULL DEFAULT '',
  -- JSONB Contract (14 Section 4.1 AlertEnrichmentPayload):
  -- { top_quotes[] (trust_zone: 'untrusted_external_data'), culprit_release{}, affected_arr_usd, links{} }
  enrichment               JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- JSONB Contract: { slack: { channel, ts }, linear: { issue_id, url }, github: { issue_number } }
  external_refs            JSONB NOT NULL DEFAULT '{}'::jsonb,
  fired_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  acknowledged_at          TIMESTAMPTZ,
  acknowledged_by_user_id  UUID REFERENCES users(id) ON DELETE SET NULL,
  resolved_at              TIMESTAMPTZ,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Prevents duplicate concurrent firing incidents for the exact same rule/group fingerprint
CREATE UNIQUE INDEX uq_alert_events_active_firing
  ON alert_events (workspace_id, check_rule_id, fingerprint)
  WHERE status = 'firing';
CREATE INDEX idx_alert_events_ws_status_fired
  ON alert_events (workspace_id, status, fired_at DESC);
CREATE INDEX idx_alert_events_ws_rule_fired
  ON alert_events (workspace_id, check_rule_id, fired_at DESC);

-- =============================================================================
-- 25. [Supporting Parity] maintenance_windows — Planned Quiet / Snooze Schedules
-- =============================================================================
CREATE TABLE maintenance_windows (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name                     TEXT NOT NULL,
  rule_ids                 UUID[],              -- NULL = applies workspace-wide
  starts_at                TIMESTAMPTZ NOT NULL,
  ends_at                  TIMESTAMPTZ NOT NULL,
  rrule                    TEXT,                -- Optional RFC 5545 recurrence rule
  timezone                 TEXT NOT NULL DEFAULT 'UTC',
  quiet_mode_batch_degraded BOOLEAN NOT NULL DEFAULT TRUE,
  created_by               UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at               TIMESTAMPTZ,
  CONSTRAINT chk_maintenance_window_bounds CHECK (ends_at > starts_at)
);

CREATE INDEX idx_maintenance_windows_ws_active
  ON maintenance_windows (workspace_id, starts_at, ends_at) WHERE deleted_at IS NULL;

-- =============================================================================
-- 26. spec_documents — Spec-Anchored PRDs (SPEC.md Linked to Binary Evals & Live Metrics)
-- =============================================================================
CREATE TABLE spec_documents (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  surface_id               UUID REFERENCES product_surfaces(id) ON DELETE SET NULL,
  bet_id                   UUID REFERENCES strategic_bets(id) ON DELETE SET NULL,
  opportunity_node_id      UUID REFERENCES opportunity_nodes(id) ON DELETE SET NULL,
  slug                     TEXT NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9_-]{1,80}$'),
  title                    TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 240),
  status                   spec_doc_status NOT NULL DEFAULT 'draft',
  version                  INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  content_markdown         TEXT NOT NULL,
  cagan_four_risks         JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- JSONB Contract: [{ eval_id, description, metric_or_rubric, binary_pass_criteria, automated_pql }]
  acceptance_evals         JSONB NOT NULL DEFAULT '[]'::jsonb,
  linked_issue_ids         UUID[] NOT NULL DEFAULT '{}',
  -- JSONB Contract: { repo, branch, file_path, pr_url, last_commit_sha, synced_at }
  git_sync_ref             JSONB NOT NULL DEFAULT '{}'::jsonb,
  author_user_id           UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_by              UUID REFERENCES users(id) ON DELETE SET NULL,
  approved_at              TIMESTAMPTZ,
  search_tsv               TSVECTOR GENERATED ALWAYS AS (
                             to_tsvector('english', coalesce(title, '') || ' ' || coalesce(content_markdown, ''))
                           ) STORED,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at               TIMESTAMPTZ
);

CREATE UNIQUE INDEX uq_spec_documents_ws_slug_ver_active
  ON spec_documents (workspace_id, slug, version) WHERE deleted_at IS NULL;
CREATE INDEX idx_spec_documents_ws_bet
  ON spec_documents (workspace_id, bet_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_spec_documents_search_gin ON spec_documents USING GIN (search_tsv);

-- =============================================================================
-- 27. decision_logs — Product & Architecture Decision Records (PDR / ADR / Kill Memos)
-- =============================================================================
CREATE TABLE decision_logs (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  surface_id               UUID REFERENCES product_surfaces(id) ON DELETE SET NULL,
  bet_id                   UUID REFERENCES strategic_bets(id) ON DELETE SET NULL,
  spec_document_id         UUID REFERENCES spec_documents(id) ON DELETE SET NULL,
  doc_type                 decision_doc_type NOT NULL DEFAULT 'PDR',
  decision_code            TEXT NOT NULL CHECK (decision_code ~ '^(PDR|ADR)-[0-9]{3,6}$'),
  title                    TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 240),
  status                   decision_status NOT NULL DEFAULT 'proposed',
  context_markdown         TEXT NOT NULL,
  decision_markdown        TEXT NOT NULL,
  consequences_markdown    TEXT NOT NULL DEFAULT '',
  -- JSONB Contract: [{ title, rejection_reason }]
  alternatives_rejected    JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- JSONB Contract: [{ citation_id, source_type, ref_id, summary, verified }]
  evidence_citations       JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- JSONB Contract: { forecast_metric, predicted_value, review_date, observed_value, brier_or_pct_error }
  forecast_calibration     JSONB NOT NULL DEFAULT '{}'::jsonb,
  superseded_by_id         UUID REFERENCES decision_logs(id) ON DELETE SET NULL,
  decided_by               UUID REFERENCES users(id) ON DELETE SET NULL,
  decided_at               TIMESTAMPTZ,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at               TIMESTAMPTZ
);

CREATE UNIQUE INDEX uq_decision_logs_ws_code_active
  ON decision_logs (workspace_id, decision_code) WHERE deleted_at IS NULL;
CREATE INDEX idx_decision_logs_ws_type_status
  ON decision_logs (workspace_id, doc_type, status, created_at DESC) WHERE deleted_at IS NULL;

-- =============================================================================
-- 28. expert_threads — AI Product Expert Sessions & Executive Briefings
-- =============================================================================
CREATE TABLE expert_threads (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id                  UUID REFERENCES users(id) ON DELETE SET NULL, -- NULL for scheduled Briefings
  title                    TEXT NOT NULL DEFAULT 'New Product Expert Session',
  lens                     expert_lens NOT NULL DEFAULT 'cpo_skeptic',
  is_briefing              BOOLEAN NOT NULL DEFAULT FALSE,
  briefing_cadence         TEXT CHECK (briefing_cadence IN ('daily', 'weekly', 'adhoc')),
  -- JSONB Contract: { route, surface_id, issue_id, bet_id, competitor_id, pql_query, time_range }
  context_snapshot         JSONB NOT NULL DEFAULT '{}'::jsonb,
  total_prompt_tokens      INTEGER NOT NULL DEFAULT 0 CHECK (total_prompt_tokens >= 0),
  total_cached_tokens      INTEGER NOT NULL DEFAULT 0 CHECK (total_cached_tokens >= 0),
  total_completion_tokens  INTEGER NOT NULL DEFAULT 0 CHECK (total_completion_tokens >= 0),
  total_cost_usd           NUMERIC(12, 6) NOT NULL DEFAULT 0.000000 CHECK (total_cost_usd >= 0),
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at               TIMESTAMPTZ
);

CREATE INDEX idx_expert_threads_ws_user_recent
  ON expert_threads (workspace_id, user_id, updated_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_expert_threads_ws_briefings
  ON expert_threads (workspace_id, created_at DESC)
  WHERE is_briefing = TRUE AND deleted_at IS NULL;

-- =============================================================================
-- 29. expert_messages — Immutable Grounded Turns, Tool Traces & Generative UI Cards
-- =============================================================================
CREATE TABLE expert_messages (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  thread_id                UUID NOT NULL REFERENCES expert_threads(id) ON DELETE CASCADE,
  sequence_num             INTEGER NOT NULL CHECK (sequence_num >= 1),
  role                     expert_message_role NOT NULL,
  lens                     expert_lens,
  content_markdown         TEXT NOT NULL DEFAULT '',
  -- JSONB Contract: Generative UI cards (CaganFourRiskCard, DHMScorecardWidget,
  --   PricingMarginSimulatorCard, CounterStrategyDiffCard, SpecPRDDiffCard)
  structured_cards         JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- JSONB Contract: [{ call_id, tool_name, input, result_summary, duration_ms, sql_executed }]
  tool_calls               JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- JSONB Contract: [{ citation_id, tool_call_id, source_type, ref_id, verified: bool, quote_or_metric }]
  citations                JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- HITL proposed drafts awaiting explicit human approval (never silently written!)
  pending_actions          JSONB NOT NULL DEFAULT '[]'::jsonb,
  unverified_claim_count   SMALLINT NOT NULL DEFAULT 0 CHECK (unverified_claim_count >= 0),
  model_id                 TEXT,
  prompt_tokens            INTEGER NOT NULL DEFAULT 0 CHECK (prompt_tokens >= 0),
  cached_prompt_tokens     INTEGER NOT NULL DEFAULT 0 CHECK (cached_prompt_tokens >= 0),
  completion_tokens        INTEGER NOT NULL DEFAULT 0 CHECK (completion_tokens >= 0),
  cost_usd                 NUMERIC(12, 6) NOT NULL DEFAULT 0.000000 CHECK (cost_usd >= 0),
  latency_ms               INTEGER CHECK (latency_ms >= 0),
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_expert_messages_thread_seq
  ON expert_messages (thread_id, sequence_num);
CREATE INDEX idx_expert_messages_ws_thread
  ON expert_messages (workspace_id, thread_id, sequence_num ASC);

-- =============================================================================
-- 30. expert_pending_actions — HITL Approval Queue Decoupled from Immutable expert_messages
--     Upholds DOM-INV-10 (03_product_domain_model.md) & Layer-3 External Taint Gate (13)
-- =============================================================================
CREATE TABLE expert_pending_actions (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  thread_id                UUID NOT NULL REFERENCES expert_threads(id) ON DELETE CASCADE,
  message_id               UUID NOT NULL REFERENCES expert_messages(id) ON DELETE CASCADE,
  action_type              proposed_action_type NOT NULL,
  status                   pending_action_status NOT NULL DEFAULT 'pending_approval',
  title                    TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 240),
  -- Validated draft DTO staged for human review (POST /v1/expert/actions/:actionId/approve)
  payload                  JSONB NOT NULL,
  -- Set TRUE whenever any untrusted external-data tool ran in the turn (prompt-injection guard!)
  tainted_context_warning  BOOLEAN NOT NULL DEFAULT FALSE,
  target_resource_type     TEXT,
  target_resource_id       UUID,
  created_by               UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_by              UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at              TIMESTAMPTZ,
  review_note              TEXT,
  expires_at               TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '7 days'),
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_expert_pending_actions_ws_status
  ON expert_pending_actions (workspace_id, status, created_at DESC);
CREATE INDEX idx_expert_pending_actions_ws_thread
  ON expert_pending_actions (workspace_id, thread_id, created_at DESC);

-- =============================================================================
-- 31. feedback_embeddings — pgvector 0.8 HNSW Cosine Store (1536-dim)
-- =============================================================================
CREATE TABLE feedback_embeddings (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  source_kind              TEXT NOT NULL CHECK (source_kind IN (
                             'product_signal', 'clustered_issue', 'competitor_diff',
                             'spec_document', 'decision_log', 'interview_chunk'
                           )),
  -- Links to ClickHouse product_signals.signal_id OR PG entity UUID
  source_id                UUID NOT NULL,
  chunk_index              SMALLINT NOT NULL DEFAULT 0 CHECK (chunk_index >= 0),
  surface_id               UUID REFERENCES product_surfaces(id) ON DELETE SET NULL,
  issue_id                 UUID REFERENCES clustered_issues(id) ON DELETE SET NULL,
  account_id               TEXT,
  account_arr_usd          NUMERIC(14, 2) NOT NULL DEFAULT 0.00 CHECK (account_arr_usd >= 0),
  user_segment             TEXT NOT NULL DEFAULT 'unknown',
  -- PII-scrubbed text chunk that produced this embedding
  content_redacted         TEXT NOT NULL,
  content_hash             CHAR(64) NOT NULL,   -- SHA-256 skip-dedup for unchanged text
  model_name               TEXT NOT NULL DEFAULT 'text-embedding-3-small',
  embedding                vector(1536) NOT NULL,
  sentiment_score          NUMERIC(4, 3) CHECK (sentiment_score BETWEEN -1.000 AND 1.000),
  competitor_mentions      TEXT[] NOT NULL DEFAULT '{}',
  trust_zone               trust_zone_type NOT NULL DEFAULT 'untrusted_external_data',
  signal_timestamp         TIMESTAMPTZ NOT NULL DEFAULT now(),
  metadata                 JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Idempotent chunk dedup matching 11_ingestion_integrations.md Section 5.5
CREATE UNIQUE INDEX uq_feedback_embeddings_ws_src_chunk
  ON feedback_embeddings (workspace_id, source_kind, source_id, chunk_index);
-- HNSW Cosine Index (m=16, ef_construction=128 — optimal recall vs. <768 MiB laptop PG RAM)
CREATE INDEX idx_feedback_embeddings_hnsw_cosine
  ON feedback_embeddings
  USING hnsw (embedding vector_cosine_ops)
  WITH (m = 16, ef_construction = 128);
-- Filtered tenant/surface/time & thematic lookup indexes
CREATE INDEX idx_feedback_embeddings_ws_surface_ts
  ON feedback_embeddings (workspace_id, surface_id, signal_timestamp DESC);
CREATE INDEX idx_feedback_embeddings_ws_issue
  ON feedback_embeddings (workspace_id, issue_id) WHERE issue_id IS NOT NULL;
CREATE INDEX idx_feedback_embeddings_ws_hash
  ON feedback_embeddings (workspace_id, content_hash);
CREATE INDEX idx_feedback_embeddings_competitors_gin
  ON feedback_embeddings USING GIN (competitor_mentions);

-- =============================================================================
-- 32. [Supporting Parity] saved_views — Dash0 Views Parity (Persisted PQL & Layouts)
-- =============================================================================
CREATE TABLE saved_views (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  owner_user_id            UUID REFERENCES users(id) ON DELETE SET NULL,
  name                     TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  route                    TEXT NOT NULL CHECK (route IN ('/overview', '/surfaces', '/signals', '/strategy', '/competitors', '/rules')),
  pql_query                TEXT NOT NULL DEFAULT '',
  -- JSONB Contract: { time_range, mode: 'raw'|'clustered', columns[], sort_by, pinned_pills[], density }
  view_config              JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_shared                BOOLEAN NOT NULL DEFAULT TRUE,
  is_pinned                BOOLEAN NOT NULL DEFAULT FALSE,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at               TIMESTAMPTZ
);

CREATE INDEX idx_saved_views_ws_route_pinned
  ON saved_views (workspace_id, route, is_pinned DESC, updated_at DESC) WHERE deleted_at IS NULL;

-- =============================================================================
-- 33. [Supporting Parity] ingest_dlq — Persistent Dead-Letter Queue for Replay
-- =============================================================================
CREATE TABLE ingest_dlq (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  connector_id             UUID REFERENCES connectors(id) ON DELETE SET NULL,
  source                   TEXT NOT NULL,
  idempotency_key          TEXT,
  error_class              TEXT NOT NULL CHECK (error_class IN ('transient', 'permanent')),
  error_code               TEXT NOT NULL,
  error_message            TEXT NOT NULL,
  attempt_count            SMALLINT NOT NULL DEFAULT 1 CHECK (attempt_count >= 1),
  -- Redacted payload snapshot capped in application layer at 64 KiB
  raw_payload              JSONB NOT NULL,
  status                   TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'replaying', 'replayed', 'discarded')),
  replayed_at              TIMESTAMPTZ,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_ingest_dlq_ws_status_created
  ON ingest_dlq (workspace_id, status, created_at DESC);

-- =============================================================================
-- 34. [Supporting Parity] audit_logs — Append-Only Security & Governance Trail
--     Aligned with 15_security_devops_oss_dx.md §3.1 & AI Mutation Attribution (#148)
-- =============================================================================
CREATE TABLE audit_logs (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_user_id            UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_role               workspace_role,
  actor_api_key_id         UUID REFERENCES api_keys(id) ON DELETE SET NULL,
  -- Dual attribution for BYO-Agent & Tier-1/Tier-2 AI Mutations (15 #148):
  human_sponsor_user_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  origin_agent_id          UUID, -- References ai_connections(id) (FK attached after Table #36)
  action                   TEXT NOT NULL, -- e.g. 'api_key.created', 'ai_mutation.auto_applied', 'gdpr.erasure_executed'
  resource_type            TEXT NOT NULL,
  resource_id              UUID,
  ip_address               INET,
  ip_hash                  CHAR(64),
  user_agent               TEXT,
  metadata_json            JSONB NOT NULL DEFAULT '{}'::jsonb,
  diff_summary             JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_logs_ws_created
  ON audit_logs (workspace_id, created_at DESC);
CREATE INDEX idx_audit_logs_ws_resource
  ON audit_logs (workspace_id, resource_type, resource_id, created_at DESC);
CREATE INDEX idx_audit_logs_ws_origin_agent
  ON audit_logs (workspace_id, origin_agent_id, created_at DESC) WHERE origin_agent_id IS NOT NULL;

-- =============================================================================
-- 35. [Supporting Parity] user_sessions — Revocable Hashed Browser Sessions (15 §3.1)
--     Backs __Host-prodspan_session (12h idle timeout, 14d absolute max) + X-ProdSpan-CSRF
-- =============================================================================
CREATE TABLE user_sessions (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id                  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  -- SHA-256 hex digest of opaque 256-bit random session token (never stored plaintext!)
  token_hash               CHAR(64) NOT NULL UNIQUE,
  csrf_token_hash          CHAR(64) NOT NULL,
  ip_hash                  CHAR(64),
  user_agent               TEXT,
  last_active_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at               TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '14 days'),
  revoked_at               TIMESTAMPTZ,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_user_sessions_ws_user_active
  ON user_sessions (workspace_id, user_id, last_active_at DESC) WHERE revoked_at IS NULL;
CREATE INDEX idx_user_sessions_expires_active
  ON user_sessions (expires_at) WHERE revoked_at IS NULL;

-- =============================================================================
-- 36. ai_connections — BYO-Agent Bridge, External MCP, Local AI & BYOK Hub (/settings/ai)
--     Supports Claude Code, Codex CLI, Antigravity, Cursor, Gemini CLI, Ollama/vLLM & BYOK
-- =============================================================================
CREATE TABLE ai_connections (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  created_by               UUID REFERENCES users(id) ON DELETE SET NULL,
  name                     TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 120),
  connection_kind          ai_connection_kind NOT NULL,
  provider_or_agent        ai_provider_or_agent NOT NULL,
  -- Optional endpoint for local_openai_compat (Ollama/vLLM/LM Studio) or custom BYOK/MCP base URL
  endpoint_url             TEXT CHECK (endpoint_url IS NULL OR endpoint_url ~* '^https?://'),
  default_model_id         TEXT,
  -- AES-256-GCM envelope-encrypted BYOK API key or OAuth credential (NULL for CLI bridge / local Ollama)
  encrypted_credentials    BYTEA,
  credentials_key_id       TEXT,
  -- Outbound-only TLS WS/Streamable HTTP bridge token (ps_brg_* / cutover ps_brg_*, HMAC-SHA256 hashed)
  bridge_token_prefix      TEXT CHECK (bridge_token_prefix IS NULL OR bridge_token_prefix ~ '^ps_brg_[a-zA-Z0-9]{6,16}$'),
  bridge_token_hash        CHAR(64) UNIQUE,
  -- Fine-grained entity allowlist this bridge/MCP connection may propose mutations against
  allowed_entity_scopes    ai_mutable_entity_type[] NOT NULL DEFAULT '{}',
  -- JSONB Contract: { [ai_capability_slot]: { priority, model_override?, timeout_ms?, fallback_connection_id? } }
  capability_routing_json  JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- JSONB Contract: { default_tier, per_entity_tier: { [entity]: autonomy_tier }, max_tier1_auto_per_5m: 10 }
  -- Note: tainted_context_warning = TRUE ALWAYS forces tier_2_strict_hitl regardless of policy!
  autonomy_policy_json     JSONB NOT NULL DEFAULT '{"default_tier":"tier_0_suggest","max_tier1_auto_per_5m":10}'::jsonb,
  status                   ai_connection_status NOT NULL DEFAULT 'disconnected',
  bridge_client_metadata   JSONB NOT NULL DEFAULT '{}'::jsonb, -- { cli_version, os, protocol_version, capabilities[] }
  last_heartbeat_at        TIMESTAMPTZ,
  last_error               TEXT,
  token_expires_at         TIMESTAMPTZ,
  revoked_at               TIMESTAMPTZ,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at               TIMESTAMPTZ
);

CREATE UNIQUE INDEX uq_ai_connections_ws_name_active
  ON ai_connections (workspace_id, name) WHERE deleted_at IS NULL;
CREATE INDEX idx_ai_connections_ws_kind_status
  ON ai_connections (workspace_id, connection_kind, status) WHERE deleted_at IS NULL;
CREATE INDEX idx_ai_connections_bridge_prefix_active
  ON ai_connections (bridge_token_prefix)
  WHERE bridge_token_prefix IS NOT NULL AND revoked_at IS NULL AND deleted_at IS NULL;

-- Attach deferred FK from audit_logs.origin_agent_id -> ai_connections(id)
ALTER TABLE audit_logs
  ADD CONSTRAINT fk_audit_logs_origin_agent
  FOREIGN KEY (origin_agent_id) REFERENCES ai_connections(id) ON DELETE SET NULL;

-- =============================================================================
-- 37. ai_mutation_ledger — System-Wide 3-Tier AI Data Mutation & Rollback Ledger
--     Covers all 12 mutable entities; generalizes expert_pending_actions with full compatibility.
--     Enforces non-bypassable taint-to-Tier-2 elevation & provenance immutability at DB layer!
-- =============================================================================
CREATE TABLE ai_mutation_ledger (
  id                         UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id               UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  connection_id              UUID REFERENCES ai_connections(id) ON DELETE SET NULL,
  thread_id                  UUID REFERENCES expert_threads(id) ON DELETE SET NULL,
  message_id                 UUID REFERENCES expert_messages(id) ON DELETE SET NULL,
  -- Clean backward-compatible bridge to expert_pending_actions (Table #30; 03: linkedPendingActionId)
  linked_pending_action_id   UUID REFERENCES expert_pending_actions(id) ON DELETE SET NULL,
  target_entity_type         ai_mutable_entity_type NOT NULL,
  target_entity_id           UUID, -- NULL for 'create' mutations until applied; populated on apply/patch
  operation_kind             TEXT NOT NULL DEFAULT 'patch'
                               CHECK (operation_kind IN ('create', 'patch', 'link', 'rollback')),
  title                      TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 240),
  rationale                  TEXT NOT NULL DEFAULT '',
  epistemic_class            epistemic_class NOT NULL DEFAULT 'ai_synthesis',
  -- RFC 6902 JSON Patch ops proposed by AI (strictly immutable after creation!)
  patch_ops                  JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- Final applied RFC 6902 patch ops (populated on apply/edit-and-approve; write-once immutable!)
  applied_patch_ops          JSONB,
  -- Exact pre/post entity snapshots + SHA-256 digests verified prior to 1-click Undo / Rollback
  -- (after_snapshot & after_snapshot_sha256 are write-once immutable once non-NULL!)
  before_snapshot            JSONB,
  before_snapshot_sha256     CHAR(64),
  after_snapshot             JSONB,
  after_snapshot_sha256      CHAR(64),
  autonomy_tier              autonomy_tier NOT NULL DEFAULT 'tier_0_suggest',
  status                     ai_mutation_status NOT NULL DEFAULT 'proposed',
  origin_agent               ai_provider_or_agent NOT NULL,
  origin_agent_session_id    TEXT,
  human_sponsor_user_id      UUID REFERENCES users(id) ON DELETE SET NULL,
  -- Grounded [[ev_*]] citation proofs attached to every suggested or auto-applied change
  citations_json             JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- TRUE whenever ANY untrusted customer/competitor/external data entered the reasoning context
  tainted_context_warning    BOOLEAN NOT NULL DEFAULT FALSE,
  applied_by                 UUID REFERENCES users(id) ON DELETE SET NULL,
  applied_at                 TIMESTAMPTZ,
  reviewed_by                UUID REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at                TIMESTAMPTZ,
  review_note                TEXT,
  -- Bidirectional rollback chain (rollback creates a NEW compensating ledger row!)
  rollback_of_mutation_id    UUID REFERENCES ai_mutation_ledger(id) ON DELETE RESTRICT,
  rolled_back_by_mutation_id UUID REFERENCES ai_mutation_ledger(id) ON DELETE SET NULL,
  expires_at                 TIMESTAMPTZ NOT NULL DEFAULT (now() + INTERVAL '7 days'),
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- Non-Bypassable Database-Level AI Safety Invariants (DOM-INV-13/14/15):
  CONSTRAINT chk_mutation_taint_forces_tier2 CHECK (
    tainted_context_warning = FALSE OR autonomy_tier = 'tier_2_strict_hitl'
  ),
  CONSTRAINT chk_mutation_taint_never_auto_applied CHECK (
    tainted_context_warning = FALSE OR status <> 'auto_applied'
  ),
  CONSTRAINT chk_mutation_tier2_never_auto_applied CHECK (
    autonomy_tier <> 'tier_2_strict_hitl' OR status <> 'auto_applied'
  ),
  CONSTRAINT chk_mutation_no_self_rollback CHECK (
    rollback_of_mutation_id IS DISTINCT FROM id
  )
);

-- Powers /ai/inbox filterable approval & undo queue
CREATE INDEX idx_ai_mutation_ledger_ws_inbox
  ON ai_mutation_ledger (workspace_id, status, autonomy_tier, created_at DESC);
-- Powers inline AiMutationDiffChip overlays across all 12 entities
CREATE INDEX idx_ai_mutation_ledger_ws_entity
  ON ai_mutation_ledger (workspace_id, target_entity_type, target_entity_id, created_at DESC);
-- Powers sliding-window Tier-1 circuit breaker (max 10 auto-mutations / workspace / 5m)
CREATE INDEX idx_ai_mutation_ledger_ws_tier1_window
  ON ai_mutation_ledger (workspace_id, created_at DESC)
  WHERE status = 'auto_applied';
CREATE INDEX idx_ai_mutation_ledger_linked_action
  ON ai_mutation_ledger (workspace_id, linked_pending_action_id)
  WHERE linked_pending_action_id IS NOT NULL;

-- Immutability & Monotonic State-Transition Guard for ai_mutation_ledger
-- Prevents tampering with provenance/snapshots/taint flags (and write-once post-apply snapshots/patches)
-- while allowing valid lifecycle transitions (proposed -> approved/rejected/expired; applied -> rolled_back)
CREATE OR REPLACE FUNCTION prodspan_guard_ai_mutation_ledger()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  -- 1. Creation-time immutable provenance columns
  IF NEW.id                      IS DISTINCT FROM OLD.id
  OR NEW.workspace_id            IS DISTINCT FROM OLD.workspace_id
  OR NEW.human_sponsor_user_id   IS DISTINCT FROM OLD.human_sponsor_user_id
  OR NEW.connection_id           IS DISTINCT FROM OLD.connection_id
  OR NEW.origin_agent_session_id IS DISTINCT FROM OLD.origin_agent_session_id
  OR (OLD.target_entity_id IS NOT NULL AND NEW.target_entity_id IS DISTINCT FROM OLD.target_entity_id)
  OR NEW.title                   IS DISTINCT FROM OLD.title
  OR NEW.rationale               IS DISTINCT FROM OLD.rationale
  OR NEW.target_entity_type      IS DISTINCT FROM OLD.target_entity_type
  OR NEW.operation_kind          IS DISTINCT FROM OLD.operation_kind
  OR NEW.patch_ops               IS DISTINCT FROM OLD.patch_ops
  OR NEW.before_snapshot         IS DISTINCT FROM OLD.before_snapshot
  OR NEW.before_snapshot_sha256  IS DISTINCT FROM OLD.before_snapshot_sha256
  OR NEW.autonomy_tier           IS DISTINCT FROM OLD.autonomy_tier
  OR NEW.origin_agent            IS DISTINCT FROM OLD.origin_agent
  OR NEW.citations_json          IS DISTINCT FROM OLD.citations_json
  OR NEW.tainted_context_warning IS DISTINCT FROM OLD.tainted_context_warning
  OR NEW.rollback_of_mutation_id IS DISTINCT FROM OLD.rollback_of_mutation_id
  OR NEW.created_at              IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'ai_mutation_ledger immutable provenance columns cannot be modified (id=%)', OLD.id
      USING ERRCODE = 'check_violation';
  END IF;

  -- 2. Write-once post-apply integrity columns (prevents in-place tampering with rollback SHA-256 or Edit-and-Approve audit!)
  IF (OLD.after_snapshot IS NOT NULL AND NEW.after_snapshot IS DISTINCT FROM OLD.after_snapshot)
  OR (OLD.after_snapshot_sha256 IS NOT NULL AND NEW.after_snapshot_sha256 IS DISTINCT FROM OLD.after_snapshot_sha256)
  OR (OLD.applied_patch_ops IS NOT NULL AND NEW.applied_patch_ops IS DISTINCT FROM OLD.applied_patch_ops)
  OR (OLD.applied_by IS NOT NULL AND NEW.applied_by IS DISTINCT FROM OLD.applied_by)
  OR (OLD.applied_at IS NOT NULL AND NEW.applied_at IS DISTINCT FROM OLD.applied_at)
  OR (OLD.rolled_back_by_mutation_id IS NOT NULL AND NEW.rolled_back_by_mutation_id IS DISTINCT FROM OLD.rolled_back_by_mutation_id) THEN
    RAISE EXCEPTION 'ai_mutation_ledger write-once apply/rollback integrity columns cannot be modified once set (id=%)', OLD.id
      USING ERRCODE = 'check_violation';
  END IF;

  -- 3. Monotonic terminal status protection
  IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
      (OLD.status = 'proposed' AND NEW.status IN ('approved','rejected','expired','auto_applied'))
      OR (OLD.status IN ('approved','auto_applied') AND NEW.status = 'rolled_back')
    ) THEN
    RAISE EXCEPTION 'ai_mutation_ledger terminal status % cannot transition to % (id=%)',
      OLD.status, NEW.status, OLD.id
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_ai_mutation_ledger_guard
  BEFORE UPDATE ON ai_mutation_ledger
  FOR EACH ROW EXECUTE FUNCTION prodspan_guard_ai_mutation_ledger();

-- =============================================================================
-- 38. decision_playbooks — Actionable Step-by-Step Decision Guidance & Agent Handoff
--     Backs 9th Generative UI Card (`decision_playbook`) & POST /v1/ai/handoff
-- =============================================================================
CREATE TABLE decision_playbooks (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  thread_id                UUID REFERENCES expert_threads(id) ON DELETE SET NULL,
  message_id               UUID REFERENCES expert_messages(id) ON DELETE SET NULL,
  target_entity_type       ai_mutable_entity_type NOT NULL,
  target_entity_id         UUID,
  title                    TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 240),
  verdict                  decision_playbook_verdict NOT NULL,
  horizon_days             INTEGER NOT NULL CHECK (horizon_days BETWEEN 1 AND 365),
  summary                  TEXT NOT NULL DEFAULT '',
  -- JSONB Contract: [{ risk, severity, disconfirming_signal }]
  anti_thesis_risks        JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- JSONB Contract: { pm_cpo: [{ step_num, action, done_criteria }], product_engineer: [...], design_research: [...] }
  role_instructions_json   JSONB NOT NULL DEFAULT '{}'::jsonb,
  -- JSONB Contract: [{ metric_slug, threshold_expr, checkpoint_days, pql_query }]
  kill_criteria_json       JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- JSONB Contract: verified [[ev_*]] citations backing every claim
  citations_json           JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- JSONB Contract: 1-click dispatch bundle for connected Codex / Claude Code / Antigravity
  agent_handoff_payload    JSONB NOT NULL DEFAULT '{}'::jsonb,
  handoff_agent_id         UUID REFERENCES ai_connections(id) ON DELETE SET NULL,
  handoff_status           handoff_status NOT NULL DEFAULT 'not_dispatched',
  handoff_dispatched_at    TIMESTAMPTZ,
  handoff_completed_at     TIMESTAMPTZ,
  handoff_external_ref     JSONB NOT NULL DEFAULT '{}'::jsonb, -- { session_id, branch_name, pr_url, summary }
  generated_by_agent       ai_provider_or_agent,
  created_by               UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at               TIMESTAMPTZ
);

CREATE INDEX idx_decision_playbooks_ws_entity
  ON decision_playbooks (workspace_id, target_entity_type, target_entity_id, created_at DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX idx_decision_playbooks_ws_verdict_handoff
  ON decision_playbooks (workspace_id, verdict, handoff_status, created_at DESC)
  WHERE deleted_at IS NULL;

-- =============================================================================
-- Attach updated_at Triggers to All Mutable Tables
-- =============================================================================
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'workspaces', 'users', 'workspace_members', 'api_keys', 'connectors',
    'product_surfaces', 'north_star_metrics', 'opportunity_nodes', 'strategic_bets',
    'clustered_issues', 'competitors', 'competitor_sources', 'competitor_diffs',
    'capability_matrix_cells', 'competitor_teardowns', 'alert_channels',
    'check_rules', 'check_rule_states', 'alert_events', 'spec_documents',
    'decision_logs', 'expert_threads', 'expert_pending_actions', 'saved_views',
    'ingest_dlq', 'user_sessions', 'ai_connections', 'ai_mutation_ledger', 'decision_playbooks'
  ] LOOP
    EXECUTE format(
      'CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON %I
       FOR EACH ROW EXECUTE FUNCTION prodspan_set_updated_at();',
      tbl, tbl
    );
  END LOOP;
END
$$;

-- =============================================================================
-- Multi-Tenant Row-Level Security (RLS) — Enabled & Forced on ALL 36 Tenant Tables
-- =============================================================================
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'workspace_members', 'user_sessions', 'api_keys', 'connectors', 'connector_sync_runs',
    'product_surfaces', 'releases', 'north_star_metrics', 'opportunity_nodes',
    'opportunity_edges', 'strategic_bets', 'clustered_issues', 'issue_evidence_links',
    'competitors', 'competitor_sources', 'competitor_snapshots', 'competitor_diffs',
    'capability_matrix_cells', 'competitor_teardowns', 'alert_channels',
    'check_rules', 'check_rule_states', 'alert_events', 'maintenance_windows',
    'spec_documents', 'decision_logs', 'expert_threads', 'expert_messages',
    'expert_pending_actions', 'feedback_embeddings', 'saved_views', 'ingest_dlq', 'audit_logs',
    'ai_connections', 'ai_mutation_ledger', 'decision_playbooks'
  ] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY;', tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY;', tbl);
    EXECUTE format(
      'CREATE POLICY p_tenant_isolation_%I ON %I
         USING (workspace_id = prodspan_current_workspace_id())
         WITH CHECK (workspace_id = prodspan_current_workspace_id());',
      tbl, tbl
    );
  END LOOP;
END
$$;

-- Workspaces table itself: scoped to current_workspace_id when set
ALTER TABLE workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE workspaces FORCE ROW LEVEL SECURITY;
CREATE POLICY p_tenant_isolation_workspaces ON workspaces
  USING (id = prodspan_current_workspace_id())
  WITH CHECK (id = prodspan_current_workspace_id());

-- Narrow SECURITY DEFINER Auth Resolvers (prevents RLS bootstrap deadlock on login, API-key &
-- outbound BYO-Agent Bridge WS handshakes while keeping FORCE RLS active!)
CREATE OR REPLACE FUNCTION prodspan_authenticate_session(p_token_hash CHAR(64))
RETURNS TABLE (
  session_id      UUID,
  workspace_id    UUID,
  user_id         UUID,
  csrf_token_hash CHAR(64),
  last_active_at  TIMESTAMPTZ,
  expires_at      TIMESTAMPTZ
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT s.id, s.workspace_id, s.user_id, s.csrf_token_hash, s.last_active_at, s.expires_at
  FROM user_sessions s
  WHERE s.token_hash = p_token_hash
    AND s.revoked_at IS NULL
    AND s.expires_at > now()
    AND s.last_active_at > now() - INTERVAL '12 hours'
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION prodspan_authenticate_api_key(p_key_prefix TEXT)
RETURNS TABLE (
  api_key_id        UUID,
  workspace_id      UUID,
  key_hash          CHAR(64),
  scopes            api_key_scope[],
  surface_allowlist UUID[],
  ip_allowlist      INET[],
  rate_limit_rpm    INTEGER
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT k.id, k.workspace_id, k.key_hash, k.scopes, k.surface_allowlist, k.ip_allowlist, k.rate_limit_rpm
  FROM api_keys k
  WHERE k.key_prefix = p_key_prefix
    AND k.revoked_at IS NULL
    AND (k.expires_at IS NULL OR k.expires_at > now())
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION prodspan_authenticate_bridge_token(p_token_prefix TEXT)
RETURNS TABLE (
  connection_id         UUID,
  workspace_id          UUID,
  created_by            UUID,
  provider_or_agent     ai_provider_or_agent,
  bridge_token_hash     CHAR(64),
  allowed_entity_scopes ai_mutable_entity_type[],
  autonomy_policy_json  JSONB
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $$
  SELECT c.id, c.workspace_id, c.created_by, c.provider_or_agent,
         c.bridge_token_hash, c.allowed_entity_scopes, c.autonomy_policy_json
  FROM ai_connections c
  WHERE c.bridge_token_prefix = p_token_prefix
    AND c.connection_kind = 'cli_agent_bridge'
    AND c.deleted_at IS NULL
    AND c.revoked_at IS NULL
    AND (c.token_expires_at IS NULL OR c.token_expires_at > now())
  LIMIT 1;
$$;

-- =============================================================================
-- Least-Privilege Runtime Grants for prodspan_app
-- =============================================================================
GRANT USAGE ON SCHEMA public TO prodspan_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO prodspan_app;
-- Strictly append-only tables: revoke UPDATE, DELETE, TRUNCATE!
REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs, competitor_snapshots, expert_messages FROM prodspan_app;
-- ai_mutation_ledger allows ONLY guarded state-transition UPDATEs (enforced by trg_ai_mutation_ledger_guard)
-- and NEVER allows DELETE or TRUNCATE!
REVOKE DELETE, TRUNCATE ON ai_mutation_ledger FROM prodspan_app;
REVOKE EXECUTE ON FUNCTION prodspan_authenticate_session(CHAR), prodspan_authenticate_api_key(TEXT),
    prodspan_authenticate_bridge_token(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION prodspan_authenticate_session(CHAR), prodspan_authenticate_api_key(TEXT),
    prodspan_authenticate_bridge_token(TEXT) TO prodspan_app;

