ALTER TYPE decision_playbook_verdict ADD VALUE IF NOT EXISTS 'pivot';
ALTER TYPE expert_lens               ADD VALUE IF NOT EXISTS 'gtm_launch_director';
ALTER TYPE ai_mutable_entity_type    ADD VALUE IF NOT EXISTS 'market_opportunity';
ALTER TYPE ai_mutable_entity_type    ADD VALUE IF NOT EXISTS 'pivot_analysis';
ALTER TYPE ai_mutable_entity_type    ADD VALUE IF NOT EXISTS 'gtm_launch_blueprint';

CREATE TYPE helmer_power_type AS ENUM (
  'scale_economies', 'network_economies', 'counter_positioning',
  'switching_costs', 'branding', 'cornered_resource', 'process_power'
);

CREATE TYPE market_opportunity_status AS ENUM (
  'mined', 'shortlisted', 'rejected_generic', 'promoted_to_bet', 'archived'
);

CREATE TYPE traction_diagnosis AS ENUM (
  'no_pmf_value', 'broken_usability', 'viability_margin_bleed',
  'hidden_pmf_zero_distribution', 'incumbent_squeezed'
);

CREATE TYPE pivot_path_type AS ENUM (
  'icp_pivot', 'wedge_workflow_pivot', 'pricing_distribution_pivot'
);

CREATE TYPE pivot_analysis_status AS ENUM (
  'draft', 'testing_smoke', 'committed', 'abandoned'
);

CREATE TYPE gtm_blueprint_target_type AS ENUM (
  'market_opportunity', 'strategic_bet', 'pivot_analysis'
);

CREATE TYPE primary_gtm_motion AS ENUM (
  'clip_farming_ugc', 'plg_viral_loop', 'devrel_oss_clg', 'founder_build_in_public',
  'paid_performance', 'programmatic_seo_geo', 'outbound_enterprise'
);

CREATE TYPE gtm_bottleneck_verdict AS ENUM (
  'product_bottleneck', 'distribution_bottleneck', 'balanced_scaling', 'pre_launch'
);

CREATE TYPE gtm_blueprint_status AS ENUM (
  'draft', 'ready_to_launch', 'active_launch', 'scaling', 'paused', 'archived'
);

-- Note: Short-form account warm-up state (5-7d warm-up) is tracked inside metadata_json
-- rather than as a campaign status enum value (strict parity with 10_database_schemas.md).
CREATE TYPE gtm_campaign_status AS ENUM (
  'planned', 'active', 'paused', 'completed', 'killed'
);

-- =============================================================================
-- 39. market_opportunities — Non-Generic 0-to-1 Unicorn Idea Radar (/radar)
--     DOM-INV-16 is checked against evidence, including distinct origins and domains.
-- =============================================================================
-- Never trust a caller-provided evidence count. A repeated origin or citation
-- cannot inflate the shortlist; domain case and trailing dots are immaterial.
CREATE FUNCTION prodspan_market_evidence_valid(evidence JSONB, expected_count integer)
RETURNS BOOLEAN LANGUAGE SQL IMMUTABLE STRICT PARALLEL SAFE
SET search_path = pg_catalog
AS $$
  SELECT CASE WHEN jsonb_typeof(evidence) <> 'array' THEN false ELSE (
    SELECT count(*) = expected_count
       AND count(DISTINCT lower(btrim(item->>'canonicalOriginKey'))) = expected_count
       AND count(DISTINCT item->>'citationId') = expected_count
       AND count(DISTINCT lower(btrim(item->>'sourceDomain', ' .'))) >= 2
       AND bool_and(coalesce(
           item->>'citationId' ~ '^ev_mkt_[a-z0-9]{8,24}$'
           AND length(btrim(item->>'canonicalOriginKey')) > 0
           AND length(btrim(item->>'sourceDomain', ' .')) > 0
           AND jsonb_typeof(item->'excerptRedacted') = 'string'
           AND length(btrim(item->>'excerptRedacted')) > 0, false))
      FROM jsonb_array_elements(evidence) AS citations(item)
  ) END
$$;

CREATE TABLE market_opportunities (
  id                             UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id                   UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  slug                           TEXT NOT NULL CHECK (slug ~ '^[a-z0-9][a-z0-9_-]{1,80}$'),
  title                          TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 240),
  category                       TEXT NOT NULL CHECK (length(trim(category)) BETWEEN 1 AND 120),
  why_now_catalyst               TEXT NOT NULL DEFAULT '',
  asymmetric_wedge               TEXT NOT NULL DEFAULT '',
  helmer_power_type              helmer_power_type, -- Optional on rejected candidates.
  -- JSONB Contract: { persona, company_size, current_workaround, urgency_trigger, greenwald_barrier?, ceiling_diagnosis?, willingness_to_pay? }
  icp_profile_json               JSONB NOT NULL DEFAULT '{}'::jsonb,
  buyer_budget_line              TEXT NOT NULL DEFAULT '',
  pain_evidence_count            INTEGER NOT NULL DEFAULT 0 CHECK (pain_evidence_count >= 0),
  evidence_citations_json        JSONB NOT NULL DEFAULT '[]'::jsonb, -- [{ citationId: 'ev_mkt_*', ... }]
  genericity_rejection_score     SMALLINT NOT NULL DEFAULT 0 CHECK (genericity_rejection_score BETWEEN 0 AND 100),
  rejection_audit_json           JSONB NOT NULL DEFAULT '{}'::jsonb, -- Transparent Anti-Slop Rejection Audit Log
  unicorn_ceiling_score          SMALLINT NOT NULL DEFAULT 0 CHECK (unicorn_ceiling_score BETWEEN 0 AND 100),
  distribution_feasibility_score SMALLINT NOT NULL DEFAULT 0 CHECK (distribution_feasibility_score BETWEEN 0 AND 100),
  product_weight_pct             SMALLINT NOT NULL CHECK (product_weight_pct BETWEEN 0 AND 100),
  distribution_weight_pct        SMALLINT NOT NULL CHECK (distribution_weight_pct BETWEEN 0 AND 100),
  status                         market_opportunity_status NOT NULL DEFAULT 'mined',
  promoted_bet_id                UUID REFERENCES strategic_bets(id) ON DELETE SET NULL,
  promoted_opportunity_node_id   UUID REFERENCES opportunity_nodes(id) ON DELETE SET NULL,
  created_by                     UUID REFERENCES users(id) ON DELETE SET NULL,
  search_tsv                     TSVECTOR GENERATED ALWAYS AS (
                                   to_tsvector('english',
                                     coalesce(title, '') || ' ' || coalesce(category, '') || ' ' ||
                                     coalesce(why_now_catalyst, '') || ' ' || coalesce(asymmetric_wedge, '')
                                   )
                                 ) STORED,
  created_at                     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                     TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at                     TIMESTAMPTZ,

  -- Non-Bypassable Wave 3 Database Invariants (DOM-INV-16):
  CONSTRAINT chk_market_opp_citations_array CHECK (jsonb_typeof(evidence_citations_json)='array'),
  CONSTRAINT chk_market_opp_weight_sum_100 CHECK (
    product_weight_pct + distribution_weight_pct = 100
  ),
  CONSTRAINT chk_market_opp_anti_slop_shortlist_gate CHECK (
    status NOT IN ('shortlisted', 'promoted_to_bet')
    OR (
      pain_evidence_count >= 5
      AND genericity_rejection_score < 40
      AND prodspan_market_evidence_valid(evidence_citations_json, pain_evidence_count)
      AND length(trim(buyer_budget_line)) > 0
      AND helmer_power_type IS NOT NULL
      AND length(trim(why_now_catalyst)) >= 10
      AND length(trim(asymmetric_wedge)) >= 10
    )
  ),
  CONSTRAINT chk_market_opp_high_genericity_rejected CHECK (
    genericity_rejection_score < 40 OR status IN ('rejected_generic', 'archived')
  )
);

CREATE UNIQUE INDEX uq_market_opportunities_ws_slug_active
  ON market_opportunities (workspace_id, slug) WHERE deleted_at IS NULL;
CREATE INDEX idx_market_opportunities_ws_status_rank
  ON market_opportunities (workspace_id, status, unicorn_ceiling_score DESC, distribution_feasibility_score DESC)
  WHERE deleted_at IS NULL;
CREATE INDEX idx_market_opportunities_search_gin
  ON market_opportunities USING GIN (search_tsv);

-- =============================================================================
-- 40. pivot_analyses — Structured Traction Autopsy & 3-Path Pivot Studio (/pivot)
-- =============================================================================
CREATE TABLE pivot_analyses (
  id                         UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id               UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  surface_id                 UUID REFERENCES product_surfaces(id) ON DELETE SET NULL,
  title                      TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 240),
  traction_diagnosis         traction_diagnosis NOT NULL,
  hidden_pull_evidence_json  JSONB NOT NULL DEFAULT '{}'::jsonb, -- { retained_cohort_m3_pct, power_user_segment, organic_workarounds[], citations[] }
  pivot_options_json         JSONB NOT NULL DEFAULT '[]'::jsonb, -- 3 ranked paths w/ 14-day smoke-test pass/kill criteria
  recommended_path           pivot_path_type NOT NULL,
  status                     pivot_analysis_status NOT NULL DEFAULT 'draft',
  smoke_test_started_at      TIMESTAMPTZ,
  smoke_test_deadline_at     TIMESTAMPTZ,
  committed_bet_id           UUID REFERENCES strategic_bets(id) ON DELETE SET NULL,
  created_by                 UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                 TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at                 TIMESTAMPTZ
);

CREATE INDEX idx_pivot_analyses_ws_surface_status
  ON pivot_analyses (workspace_id, surface_id, status, created_at DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_pivot_analyses_ws_diagnosis
  ON pivot_analyses (workspace_id, traction_diagnosis, status) WHERE deleted_at IS NULL;

-- =============================================================================
-- 41. gtm_launch_blueprints — Outside-the-Product GTM, Clip-Farming & Launch Oversight (/launch)
-- =============================================================================
CREATE TABLE gtm_launch_blueprints (
  id                          UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id                UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  target_entity_type          gtm_blueprint_target_type NOT NULL,
  target_entity_id            UUID NOT NULL,
  title                       TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 240),
  product_weight_pct          SMALLINT NOT NULL CHECK (product_weight_pct BETWEEN 0 AND 100),
  distribution_weight_pct     SMALLINT NOT NULL CHECK (distribution_weight_pct BETWEEN 0 AND 100),
  primary_gtm_motion          primary_gtm_motion NOT NULL,
  channel_plans_json          JSONB NOT NULL DEFAULT '[]'::jsonb,
  launch_timeline_json        JSONB NOT NULL DEFAULT '[]'::jsonb,
  non_code_ops_checklist_json JSONB NOT NULL DEFAULT '[]'::jsonb, -- GtmNonCodeOpsItem[] (03 L3029)
  bottleneck_verdict          gtm_bottleneck_verdict NOT NULL DEFAULT 'pre_launch',
  bottleneck_evidence_json    JSONB NOT NULL DEFAULT '{}'::jsonb,
  status                      gtm_blueprint_status NOT NULL DEFAULT 'draft',
  launch_target_date          DATE,
  launched_at                 TIMESTAMPTZ,
  created_by                  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at                  TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at                  TIMESTAMPTZ,

  -- Each optional generated ID enforces the appropriate tenant-aware FK
  -- without a dynamic query or a trigger trusting caller-supplied table names.
  target_opportunity_id UUID GENERATED ALWAYS AS
     (CASE WHEN target_entity_type = 'market_opportunity' THEN target_entity_id END) STORED,
  target_bet_id UUID GENERATED ALWAYS AS
     (CASE WHEN target_entity_type = 'strategic_bet' THEN target_entity_id END) STORED,
  target_pivot_id UUID GENERATED ALWAYS AS
     (CASE WHEN target_entity_type = 'pivot_analysis' THEN target_entity_id END) STORED,
  CONSTRAINT chk_gtm_blueprint_arrays CHECK (
    jsonb_typeof(channel_plans_json) = 'array'
    AND jsonb_typeof(launch_timeline_json) = 'array'
    AND jsonb_typeof(non_code_ops_checklist_json) = 'array'
  ),
  CONSTRAINT chk_gtm_blueprint_weight_sum_100 CHECK (
    product_weight_pct + distribution_weight_pct = 100
  )
);

CREATE INDEX idx_gtm_blueprints_ws_target
  ON gtm_launch_blueprints (workspace_id, target_entity_type, target_entity_id) WHERE deleted_at IS NULL;
CREATE INDEX idx_gtm_blueprints_ws_status_bottleneck
  ON gtm_launch_blueprints (workspace_id, status, bottleneck_verdict, updated_at DESC) WHERE deleted_at IS NULL;

-- =============================================================================
-- 42. gtm_channel_campaigns — Clip-Farming, Paid, Viral & Launch Campaign Attribution Tracker
-- =============================================================================
CREATE TABLE gtm_channel_campaigns (
  id                       UUID PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id             UUID NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  blueprint_id             UUID NOT NULL REFERENCES gtm_launch_blueprints(id) ON DELETE CASCADE,
  channel_type             primary_gtm_motion NOT NULL,
  campaign_name            TEXT NOT NULL CHECK (length(trim(campaign_name)) BETWEEN 1 AND 160),
  utm_campaign             TEXT NOT NULL CHECK (utm_campaign ~ '^[a-zA-Z0-9._-]{1,120}$'),
  budget_usd               NUMERIC(14, 2) NOT NULL DEFAULT 0.00 CHECK (budget_usd >= 0),
  spend_usd                NUMERIC(14, 2) NOT NULL DEFAULT 0.00 CHECK (spend_usd >= 0),
  clips_or_assets_shipped  INTEGER NOT NULL DEFAULT 0 CHECK (clips_or_assets_shipped >= 0),
  impressions              BIGINT NOT NULL DEFAULT 0 CHECK (impressions >= 0),
  clicks                   BIGINT NOT NULL DEFAULT 0 CHECK (clicks >= 0),
  signups                  INTEGER NOT NULL DEFAULT 0 CHECK (signups >= 0),
  paid_conversions         INTEGER NOT NULL DEFAULT 0 CHECK (paid_conversions >= 0),
  attributed_arr_usd       NUMERIC(14, 2) NOT NULL DEFAULT 0.00 CHECK (attributed_arr_usd >= 0),
  effective_cac_usd        NUMERIC(14, 2) CHECK (effective_cac_usd IS NULL OR effective_cac_usd >= 0),
  viral_k_factor           NUMERIC(6, 4) CHECK (viral_k_factor IS NULL OR viral_k_factor >= 0),
  status                   gtm_campaign_status NOT NULL DEFAULT 'planned',
  -- JSONB Contract: { clipper_bounty_cpm_usd, active_clippers_count, top_hook_archetype, account_warmup_days, platform_breakdown }
  metadata_json            JSONB NOT NULL DEFAULT '{}'::jsonb,
  last_synced_at           TIMESTAMPTZ,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at               TIMESTAMPTZ
);

CREATE UNIQUE INDEX uq_gtm_campaigns_ws_blueprint_utm_active
  ON gtm_channel_campaigns (workspace_id, blueprint_id, utm_campaign) WHERE deleted_at IS NULL;
CREATE INDEX idx_gtm_campaigns_ws_blueprint_status
  ON gtm_channel_campaigns (workspace_id, blueprint_id, status, attributed_arr_usd DESC) WHERE deleted_at IS NULL;
CREATE INDEX idx_gtm_campaigns_ws_utm
  ON gtm_channel_campaigns (workspace_id, utm_campaign) WHERE deleted_at IS NULL;

-- Extend migration 0003 to relationships added in this migration. The
-- scalar references retain ON DELETE actions; the composite keys enforce
-- tenancy even when the connected role cannot see the referenced workspace.
ALTER TABLE market_opportunities
  ADD UNIQUE(workspace_id, id),
  ADD FOREIGN KEY(workspace_id, promoted_bet_id)
    REFERENCES strategic_bets(workspace_id, id) DEFERRABLE INITIALLY DEFERRED,
  ADD FOREIGN KEY(workspace_id, promoted_opportunity_node_id)
    REFERENCES opportunity_nodes(workspace_id, id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE pivot_analyses
  ADD UNIQUE(workspace_id, id),
  ADD FOREIGN KEY(workspace_id, surface_id)
    REFERENCES product_surfaces(workspace_id, id) DEFERRABLE INITIALLY DEFERRED,
  ADD FOREIGN KEY(workspace_id, committed_bet_id)
    REFERENCES strategic_bets(workspace_id, id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE gtm_launch_blueprints
  ADD UNIQUE(workspace_id, id),
  ADD FOREIGN KEY(workspace_id, target_opportunity_id)
    REFERENCES market_opportunities(workspace_id, id) DEFERRABLE INITIALLY DEFERRED,
  ADD FOREIGN KEY(workspace_id, target_bet_id)
    REFERENCES strategic_bets(workspace_id, id) DEFERRABLE INITIALLY DEFERRED,
  ADD FOREIGN KEY(workspace_id, target_pivot_id)
    REFERENCES pivot_analyses(workspace_id, id) DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE gtm_channel_campaigns
  ADD FOREIGN KEY(workspace_id, blueprint_id)
    REFERENCES gtm_launch_blueprints(workspace_id, id) DEFERRABLE INITIALLY DEFERRED;

COMMENT ON COLUMN decision_playbooks.role_instructions_json IS
  'Steps for pm_cpo, product_engineer, design_research and gtm_growth. Older playbooks may lack gtm_growth.';

-- Use the same restricted workspace context as the rest of the application.
DO $$
DECLARE tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY[
    'market_opportunities', 'pivot_analyses', 'gtm_launch_blueprints', 'gtm_channel_campaigns'
  ] LOOP
    EXECUTE format('CREATE TRIGGER trg_%I_updated_at BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION prodspan_set_updated_at();', tbl, tbl);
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

GRANT SELECT, INSERT, UPDATE
  ON market_opportunities, pivot_analyses, gtm_launch_blueprints, gtm_channel_campaigns TO prodspan_app;
