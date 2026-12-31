-- Stage the candidate and ledger together so that the reviewed snapshot includes the ledger pointer.
ALTER TABLE skill_evolution_runs ALTER CONSTRAINT skill_evolution_runs_workspace_id_staged_mutation_id_fkey
 DEFERRABLE INITIALLY DEFERRED;
CREATE FUNCTION guard_skill_evaluation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (OLD.workspace_id,OLD.skill_slug,OLD.candidate_diff_md,OLD.mined_override_ids)
      IS DISTINCT FROM (NEW.workspace_id,NEW.skill_slug,NEW.candidate_diff_md,NEW.mined_override_ids)
 OR (OLD.staged_mutation_id IS NOT NULL AND (OLD.staged_mutation_id,OLD.golden_eval_pass_rate,OLD.judge_panel_lift_pct,OLD.panel_json)
      IS DISTINCT FROM (NEW.staged_mutation_id,NEW.golden_eval_pass_rate,NEW.judge_panel_lift_pct,NEW.panel_json))
 OR (NEW.status='applied' AND OLD.status<>'proposed_hitl') THEN
     RAISE EXCEPTION 'Invalid skill revision' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_skill_evaluation BEFORE UPDATE ON skill_evolution_runs FOR EACH ROW EXECUTE FUNCTION guard_skill_evaluation();
ALTER TABLE skill_evolution_runs ADD CONSTRAINT skill_passed CHECK(status NOT IN ('proposed_hitl','applied') OR
 (golden_eval_pass_rate=1 AND judge_panel_lift_pct>=15 AND staged_mutation_id IS NOT NULL AND panel_json->>'eligible'='true') IS TRUE);
