-- Additive upgrade. Keep existing roles, history, links and routing configuration.
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TYPE expert_lens ADD VALUE 'auto' BEFORE 'cpo_skeptic';
ALTER TYPE ai_capability_slot ADD VALUE 'context_compaction';
ALTER TYPE ai_capability_slot ADD VALUE 'entailment_and_routing';
ALTER TYPE ai_capability_slot ADD VALUE 'independent_verifier';
ALTER TYPE ai_mutable_entity_type ADD VALUE 'workspace_charter';
ALTER TYPE ai_mutable_entity_type ADD VALUE 'workspace_skill_override';
ALTER TYPE check_rule_type ADD VALUE 'ai_error_budget_burn';
ALTER TABLE workspaces ADD activation_tier text NOT NULL DEFAULT 'core_pulse'
  CHECK(activation_tier IN ('core_pulse','growth_strategy','full_lifecycle'));
ALTER TABLE product_surfaces ADD intelligence_tier text NOT NULL DEFAULT 'assisted'
  CHECK(intelligence_tier IN ('assisted','augmented','autonomous')),
  ADD value_matrix_json jsonb NOT NULL DEFAULT '{"tp":1,"tn":0,"fp":5,"fn":1}';
ALTER TABLE strategic_bets ADD voi_score_usd numeric(18,2) CHECK (voi_score_usd>=0),
  ADD voi_top_assumption_json jsonb;
ALTER TABLE ai_connections ADD mcp_lockfile_json jsonb, ADD mcp_lockfile_sha256 char(64),
  ADD mcp_quarantined_at timestamptz;
ALTER TABLE audit_logs ADD saga_id uuid, ADD mcp_tool_digests_json jsonb;
ALTER TABLE ai_mutation_ledger ADD saga_id uuid, ADD saga_step_order integer,
  ADD polygraph_verdict text NOT NULL DEFAULT 'not_required'
    CHECK(polygraph_verdict IN ('not_required','verified_pass','flagged_conflict','vetoed_ungrounded')),
  ADD polygraph_report_json jsonb, ADD delta_first_summary text,
  ADD mcp_tool_digests_json jsonb NOT NULL DEFAULT '{}',
  ADD CONSTRAINT saga_order CHECK((saga_id IS NULL AND saga_step_order IS NULL) OR
    (saga_id IS NOT NULL AND saga_step_order IS NOT NULL AND saga_step_order>0)),
  ADD CONSTRAINT no_veto_apply CHECK(polygraph_verdict <> 'vetoed_ungrounded' OR status NOT IN ('approved','auto_applied')),
  ADD CONSTRAINT charter_review CHECK(target_entity_type::text NOT IN ('workspace_charter','workspace_skill_override')
    OR autonomy_tier='tier_2_strict_hitl'),
  ADD UNIQUE(workspace_id,saga_id,saga_step_order);
CREATE FUNCTION guard_verification() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (NEW.mcp_tool_digests_json,NEW.saga_id,NEW.saga_step_order,NEW.delta_first_summary)
    IS DISTINCT FROM (OLD.mcp_tool_digests_json,OLD.saga_id,OLD.saga_step_order,OLD.delta_first_summary)
    OR ((OLD.polygraph_verdict <> 'not_required' OR OLD.polygraph_report_json IS NOT NULL)
        AND (NEW.polygraph_verdict,NEW.polygraph_report_json)
        IS DISTINCT FROM (OLD.polygraph_verdict,OLD.polygraph_report_json)) THEN
    RAISE EXCEPTION 'Immutable verification record' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_verification BEFORE UPDATE ON ai_mutation_ledger
 FOR EACH ROW EXECUTE FUNCTION guard_verification();
ALTER TABLE decision_playbooks ADD polygraph_verdict text NOT NULL DEFAULT 'not_required',
 ADD polygraph_report_json jsonb;

CREATE TABLE eval_trace_annotations (
  id uuid PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  eval_suite_id text NOT NULL, trace_id text NOT NULL, surface_id uuid NOT NULL,
  annotator_id uuid NOT NULL REFERENCES users, clustered_issue_id uuid,
  verdict text NOT NULL CHECK(verdict IN ('pass','fail','defer')),
  note text NOT NULL DEFAULT '', failure_tags text[] NOT NULL DEFAULT '{}',
  split_role text NOT NULL CHECK(split_role IN ('train','dev','test_held_out')),
  judge_passed boolean, is_real boolean NOT NULL, model_id text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workspace_id,clustered_issue_id) REFERENCES clustered_issues(workspace_id,id),
  UNIQUE(workspace_id,eval_suite_id,trace_id,annotator_id),
  EXCLUDE USING gist (workspace_id WITH =,eval_suite_id WITH =,trace_id WITH =,split_role WITH <>)
);
CREATE FUNCTION guard_eval_split() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.workspace_id,OLD.eval_suite_id,OLD.trace_id,OLD.annotator_id,OLD.split_role,OLD.is_real,OLD.judge_passed)
     IS DISTINCT FROM (NEW.workspace_id,NEW.eval_suite_id,NEW.trace_id,NEW.annotator_id,NEW.split_role,NEW.is_real,NEW.judge_passed)
     THEN RAISE EXCEPTION 'Immutable trace split or origin' USING ERRCODE='23514'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER trg_guard_split BEFORE UPDATE ON eval_trace_annotations FOR EACH ROW EXECUTE FUNCTION guard_eval_split();

CREATE TABLE eval_judge_calibrations (
  id uuid PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  eval_suite_id text NOT NULL, judge_id text NOT NULL,
  counts jsonb NOT NULL, cohen_kappa numeric CHECK(cohen_kappa BETWEEN -1 AND 1),
  tpr numeric CHECK(tpr BETWEEN 0 AND 1), tnr numeric CHECK(tnr BETWEEN 0 AND 1),
  theta_hat numeric CHECK(theta_hat BETWEEN 0 AND 1), ci95 jsonb,
  real_trace_ratio numeric NOT NULL CHECK(real_trace_ratio BETWEEN 0 AND 1),
  status text NOT NULL CHECK(status IN ('uncalibrated','trusted','drifted','rejected_synthetic_trap')),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_eval_cal_calibrated_gate CHECK(status <> 'trusted'
    OR (cohen_kappa>=0.60 AND tpr+tnr-1>=0.20 AND real_trace_ratio>=0.80) IS TRUE)
);
CREATE INDEX eval_calibration_suite ON eval_judge_calibrations(workspace_id,eval_suite_id,judge_id,created_at DESC);

CREATE TABLE temporal_causal_edges (
  id uuid PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  source_entity_type text NOT NULL, source_entity_id text NOT NULL,
  target_entity_type text NOT NULL, target_entity_id text NOT NULL,
  relation text NOT NULL CHECK(relation IN ('evidenced_by','promoted_to','implemented_by','verified_by','mutated_by','superseded_by','caused_regression')),
  valid_from timestamptz NOT NULL DEFAULT now(), valid_to timestamptz,
  recorded_at timestamptz NOT NULL DEFAULT now(), superseded_at timestamptz,
  CHECK(valid_to>valid_from), CHECK(superseded_at>=recorded_at)
);
CREATE INDEX causal_by_source ON temporal_causal_edges(workspace_id,source_entity_type,source_entity_id);
CREATE INDEX causal_by_target ON temporal_causal_edges(workspace_id,target_entity_type,target_entity_id);
CREATE INDEX causal_by_time ON temporal_causal_edges USING gist(workspace_id,tstzrange(valid_from,valid_to),tstzrange(recorded_at,superseded_at));

CREATE TABLE workspace_charters (
  id uuid PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id uuid NOT NULL UNIQUE REFERENCES workspaces ON DELETE CASCADE,
  iron_laws_json jsonb NOT NULL DEFAULT '[]', golden_rules_json jsonb NOT NULL DEFAULT '[]',
  preferences_json jsonb NOT NULL DEFAULT '[]', glossary_terms_json jsonb NOT NULL DEFAULT '{}',
  ground_truths_json jsonb NOT NULL DEFAULT '[]', rule_conflict_log_json jsonb NOT NULL DEFAULT '[]',
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE harness_checkpoints (
  id uuid PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  thread_id uuid NOT NULL, user_id uuid NOT NULL REFERENCES users,
  raw_events_json jsonb NOT NULL DEFAULT '[]', scratchpad_refs_json jsonb NOT NULL DEFAULT '{}',
  compaction_epoch integer NOT NULL DEFAULT 0 CHECK(compaction_epoch>=0),
  tainted_across_prior_epochs boolean NOT NULL DEFAULT false,
  plan_tree_json jsonb NOT NULL, checkpoint_status text NOT NULL DEFAULT 'running'
   CHECK(checkpoint_status IN ('running','paused_user','pending_hitl_whitelist','completed','failed','cancelled')),
  created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(workspace_id,thread_id) REFERENCES expert_threads(workspace_id,id) ON DELETE CASCADE
);
CREATE INDEX checkpoints_by_thread ON harness_checkpoints(workspace_id,thread_id,created_at DESC);
CREATE FUNCTION guard_checkpoint() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (OLD.tainted_across_prior_epochs AND NOT NEW.tainted_across_prior_epochs)
    OR NEW.compaction_epoch<OLD.compaction_epoch OR (OLD.workspace_id,OLD.thread_id,OLD.user_id) IS DISTINCT FROM (NEW.workspace_id,NEW.thread_id,NEW.user_id)
    OR NOT NEW.scratchpad_refs_json @> OLD.scratchpad_refs_json
    OR EXISTS(SELECT 1 FROM jsonb_array_elements(OLD.raw_events_json) WITH ORDINALITY AS e(v,n)
      WHERE NEW.raw_events_json->(n::int-1) IS DISTINCT FROM v)
    OR (OLD.checkpoint_status IN ('completed','failed','cancelled') AND NEW.checkpoint_status<>OLD.checkpoint_status)
    THEN RAISE EXCEPTION 'Cannot rewrite execution history' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_checkpoint BEFORE UPDATE ON harness_checkpoints FOR EACH ROW EXECUTE FUNCTION guard_checkpoint();

CREATE TABLE skill_evolution_runs (
  id uuid PRIMARY KEY DEFAULT prodspan_uuidv7(),
  workspace_id uuid NOT NULL REFERENCES workspaces ON DELETE CASCADE,
  skill_slug text NOT NULL, status text NOT NULL DEFAULT 'mining'
    CHECK(status IN ('mining','evaluating','gated_passed','gated_failed','proposed_hitl','applied','rejected')),
  mined_override_ids uuid[] NOT NULL, candidate_diff_md text NOT NULL,
  golden_eval_pass_rate numeric, judge_panel_lift_pct numeric, panel_json jsonb,
  staged_mutation_id uuid, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY(workspace_id,staged_mutation_id) REFERENCES ai_mutation_ledger(workspace_id,id)
);
DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['eval_trace_annotations','eval_judge_calibrations','temporal_causal_edges',
    'workspace_charters','harness_checkpoints','skill_evolution_runs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY',tbl);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY',tbl);
    EXECUTE format('CREATE POLICY p_tenant_isolation_%I ON %I USING (workspace_id=prodspan_current_workspace_id())
                    WITH CHECK (workspace_id=prodspan_current_workspace_id())',tbl,tbl);
    EXECUTE format('GRANT SELECT, INSERT ON %I TO prodspan_app',tbl);
    IF tbl <> 'eval_judge_calibrations' THEN
      EXECUTE format('GRANT UPDATE ON %I TO prodspan_app',tbl);
      IF tbl <> 'temporal_causal_edges' THEN
        EXECUTE format('CREATE TRIGGER trg_updated_at BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION prodspan_set_updated_at()',tbl);
      END IF;
    END IF;
 END LOOP;
END $$;
