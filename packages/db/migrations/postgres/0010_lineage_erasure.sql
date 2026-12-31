-- Erasure must find superseded versions as well as current links. Lead with
-- the origin UUID so a batch join can seek directly into a large workspace.
CREATE INDEX causal_all_versions ON temporal_causal_edges(origin_id,workspace_id,origin_table);
DROP INDEX causal_origin;
