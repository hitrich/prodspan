-- Evidence imports and subject erasure touch thousands of links in one statement.
-- Use transition tables to keep work proportional to the size of each batch.
DROP TRIGGER capture_lineage ON issue_evidence_links;
CREATE TRIGGER capture_lineage AFTER UPDATE OF issue_id,external_ref_id,source_type ON issue_evidence_links
 FOR EACH ROW EXECUTE FUNCTION prodspan_record_links();

CREATE FUNCTION prodspan_link_batch() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 INSERT INTO temporal_causal_edges(workspace_id,source_entity_type,source_entity_id,target_entity_type,target_entity_id,
   relation,valid_from,recorded_at,origin_table,origin_id)
 SELECT workspace_id,'clustered_issue',issue_id::text,source_type::text,external_ref_id,'evidenced_by',
    linked_at,statement_timestamp(),TG_TABLE_NAME,id FROM incoming;
 RETURN NULL;
END $$;
CREATE TRIGGER capture_link_batch AFTER INSERT ON issue_evidence_links
 REFERENCING NEW TABLE AS incoming FOR EACH STATEMENT EXECUTE FUNCTION prodspan_link_batch();

CREATE FUNCTION prodspan_unlink_batch() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE stamp timestamptz := clock_timestamp();
BEGIN
 IF current_setting('app.erasing_subject',true)='on' THEN
   DELETE FROM temporal_causal_edges e USING outgoing o WHERE e.workspace_id=o.workspace_id
     AND e.origin_table=TG_TABLE_NAME AND e.origin_id=o.id;
   RETURN NULL;
 END IF;
 WITH retired AS (
    UPDATE temporal_causal_edges e SET superseded_at=stamp FROM outgoing o JOIN workspaces w ON w.id=o.workspace_id
    WHERE e.workspace_id=o.workspace_id AND e.origin_table=TG_TABLE_NAME AND e.origin_id=o.id
      AND e.valid_to IS NULL AND e.superseded_at IS NULL RETURNING e.*
 )
 INSERT INTO temporal_causal_edges(workspace_id,source_entity_type,source_entity_id,target_entity_type,target_entity_id,
    relation,valid_from,valid_to,recorded_at,origin_table,origin_id)
 SELECT workspace_id,source_entity_type,source_entity_id,target_entity_type,target_entity_id,relation,valid_from,stamp,stamp,origin_table,origin_id
 FROM retired WHERE valid_from<stamp;
 RETURN NULL;
END $$;
CREATE TRIGGER retire_link_batch AFTER DELETE ON issue_evidence_links
 REFERENCING OLD TABLE AS outgoing FOR EACH STATEMENT EXECUTE FUNCTION prodspan_unlink_batch();
GRANT DELETE ON eval_trace_annotations,temporal_causal_edges TO prodspan_app;
CREATE FUNCTION guard_evidence_erasure() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF current_user='prodspan_app' AND current_setting('app.erasing_subject',true) IS DISTINCT FROM 'on' THEN
    RAISE EXCEPTION 'Evidence may be erased only during subject erasure' USING ERRCODE='23514';
 END IF;
 RETURN NULL;
END $$;
CREATE TRIGGER guard_evidence_erasure BEFORE DELETE ON temporal_causal_edges FOR EACH STATEMENT EXECUTE FUNCTION guard_evidence_erasure();
CREATE TRIGGER guard_evidence_erasure BEFORE DELETE ON eval_trace_annotations FOR EACH STATEMENT EXECUTE FUNCTION guard_evidence_erasure();

CREATE FUNCTION guard_book_verification() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (OLD.polygraph_report_json,OLD.polygraph_verdict) IS DISTINCT FROM (NEW.polygraph_report_json,NEW.polygraph_verdict)
   OR (OLD.polygraph_report_json IS NOT NULL AND (OLD.verdict,OLD.target_entity_id,OLD.citations_json,OLD.summary,OLD.agent_handoff_payload)
       IS DISTINCT FROM (NEW.verdict,NEW.target_entity_id,NEW.citations_json,NEW.summary,NEW.agent_handoff_payload))
 THEN RAISE EXCEPTION 'Immutable playbook verification' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER guard_book_verification BEFORE UPDATE ON decision_playbooks FOR EACH ROW EXECUTE FUNCTION guard_book_verification();
