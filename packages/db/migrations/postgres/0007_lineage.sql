-- Keep earlier knowledge available when a link is retired or corrected.
ALTER TABLE temporal_causal_edges ADD COLUMN origin_table text, ADD COLUMN origin_id uuid;
CREATE INDEX causal_origin ON temporal_causal_edges(workspace_id,origin_table,origin_id)
  WHERE valid_to IS NULL AND superseded_at IS NULL;

CREATE FUNCTION prodspan_links(tbl text,r jsonb)
RETURNS TABLE(src text,sid text,dst text,tid text,rel text)
LANGUAGE sql IMMUTABLE AS $$
 SELECT a,b,c,d,e FROM (VALUES
 ('issue_evidence_links','clustered_issue',r->>'issue_id',r->>'source_type',r->>'external_ref_id','evidenced_by'),
 ('clustered_issues','release',r->>'culprit_release_id','clustered_issue',r->>'id','caused_regression'),
 ('clustered_issues','clustered_issue',r->>'id','opportunity_node',r->>'promoted_opportunity_id','promoted_to'),
 ('clustered_issues','clustered_issue',r->>'id','strategic_bet',r->>'promoted_bet_id','promoted_to'),
 ('market_opportunities','market_opportunity',r->>'id','strategic_bet',r->>'promoted_bet_id','promoted_to'),
 ('market_opportunities','market_opportunity',r->>'id','opportunity_node',r->>'promoted_opportunity_node_id','promoted_to'),
 ('competitor_diffs','competitor_diff',r->>'id','clustered_issue',r->>'promoted_issue_id','promoted_to'),
 ('strategic_bets','opportunity_node',r->>'opportunity_node_id','strategic_bet',r->>'id','implemented_by'),
 ('strategic_bets','strategic_bet',r->>'id','release',r->>'shipped_release_id','implemented_by'),
 ('spec_documents','strategic_bet',r->>'bet_id','spec_document',r->>'id','implemented_by'),
 ('decision_logs','decision_log',r->>'id','decision_log',r->>'superseded_by_id','superseded_by'),
 ('decision_logs','strategic_bet',r->>'bet_id','decision_log',r->>'id','verified_by'),
 ('eval_trace_annotations','ai_eval_trace',r->>'trace_id','eval_trace_annotation',r->>'id','verified_by'),
 ('ai_mutation_ledger',r->>'target_entity_type',r->>'target_entity_id','ai_mutation',r->>'id','mutated_by')
 ) AS links(t,a,b,c,d,e) WHERE t=tbl AND b IS NOT NULL AND d IS NOT NULL AND r->>'deleted_at' IS NULL
 AND (tbl<>'ai_mutation_ledger' OR (r->>'status' IN ('approved','auto_applied') AND r->>'rolled_back_by_mutation_id' IS NULL))
 AND (tbl<>'eval_trace_annotations' OR r->>'verdict'<>'defer')
$$;

CREATE FUNCTION prodspan_record_links() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE stamp timestamptz := clock_timestamp();
BEGIN
 IF TG_OP='UPDATE' AND NOT EXISTS (
   (SELECT * FROM prodspan_links(TG_TABLE_NAME,to_jsonb(OLD)) EXCEPT SELECT * FROM prodspan_links(TG_TABLE_NAME,to_jsonb(NEW)))
   UNION ALL
   (SELECT * FROM prodspan_links(TG_TABLE_NAME,to_jsonb(NEW)) EXCEPT SELECT * FROM prodspan_links(TG_TABLE_NAME,to_jsonb(OLD)))
 ) THEN RETURN NULL; END IF;
 IF TG_OP<>'INSERT' AND EXISTS(SELECT 1 FROM workspaces WHERE id=OLD.workspace_id) THEN
  WITH retired AS (
    UPDATE temporal_causal_edges SET superseded_at=stamp
    WHERE workspace_id=OLD.workspace_id AND origin_table=TG_TABLE_NAME AND origin_id=OLD.id
      AND valid_to IS NULL AND superseded_at IS NULL RETURNING *
  )
  INSERT INTO temporal_causal_edges(workspace_id,source_entity_type,source_entity_id,target_entity_type,target_entity_id,
    relation,valid_from,valid_to,recorded_at,origin_table,origin_id)
  SELECT workspace_id,source_entity_type,source_entity_id,target_entity_type,target_entity_id,relation,valid_from,stamp,stamp,origin_table,origin_id
  FROM retired WHERE valid_from<stamp;
 END IF;
 IF TG_OP<>'DELETE' THEN
  INSERT INTO temporal_causal_edges(workspace_id,source_entity_type,source_entity_id,target_entity_type,target_entity_id,
    relation,valid_from,recorded_at,origin_table,origin_id)
  SELECT NEW.workspace_id,src,sid,dst,tid,rel,stamp,stamp,TG_TABLE_NAME,NEW.id FROM prodspan_links(TG_TABLE_NAME,to_jsonb(NEW));
 END IF;
 RETURN NULL;
END $$;

DO $$
DECLARE tbl text;
BEGIN
 FOREACH tbl IN ARRAY ARRAY['issue_evidence_links','clustered_issues','competitor_diffs','strategic_bets','market_opportunities',
   'spec_documents','decision_logs','eval_trace_annotations','ai_mutation_ledger'] LOOP
   EXECUTE format('CREATE TRIGGER capture_lineage AFTER INSERT OR UPDATE OR DELETE ON %I
     FOR EACH ROW EXECUTE FUNCTION prodspan_record_links()',tbl);
   -- Imported links are known as of this migration. Do not infer historical knowledge.
   EXECUTE format('INSERT INTO temporal_causal_edges(workspace_id,source_entity_type,source_entity_id,target_entity_type,target_entity_id,
     relation,origin_table,origin_id) SELECT t.workspace_id,l.src,l.sid,l.dst,l.tid,l.rel,%L,t.id
     FROM %I t CROSS JOIN LATERAL prodspan_links(%L,to_jsonb(t)) l',tbl,tbl,tbl);
 END LOOP;
END $$;
