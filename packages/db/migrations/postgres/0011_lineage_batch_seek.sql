CREATE OR REPLACE FUNCTION prodspan_unlink_batch() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE stamp timestamptz := clock_timestamp();
BEGIN
 IF current_setting('app.erasing_subject',true)='on' THEN
   -- A newly created tenant may have no statistics. A join against a transition
   -- table can rescan all of its rows once for every outgoing id. Materialize
   -- the id array once and seek by causal_all_versions instead. RLS also
   -- restricts erasure to the current workspace.
   DELETE FROM temporal_causal_edges
   WHERE origin_table='issue_evidence_links' AND workspace_id=prodspan_current_workspace_id()
     AND origin_id=ANY(ARRAY(SELECT id FROM outgoing));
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
