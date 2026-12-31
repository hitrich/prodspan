-- Each materialized view has a separate non-replicated block history. A
-- retry after a partial synchronous insert must reach only missing targets.
ALTER TABLE prodspan.surface_metrics_1m MODIFY SETTING non_replicated_deduplication_window=1024;
ALTER TABLE prodspan.surface_metrics_1h MODIFY SETTING non_replicated_deduplication_window=1024;
ALTER TABLE prodspan.signal_facets_1h MODIFY SETTING non_replicated_deduplication_window=1024;
ALTER TABLE prodspan.ai_eval_rollups_1h MODIFY SETTING non_replicated_deduplication_window=1024;
