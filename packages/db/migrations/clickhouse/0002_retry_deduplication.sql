-- Non-replicated MergeTree deployments need an explicit block history to
-- deduplicate synchronous transport retries before feeding materialized views.
ALTER TABLE prodspan.product_signals MODIFY SETTING non_replicated_deduplication_window=1024;
ALTER TABLE prodspan.ai_eval_traces MODIFY SETTING non_replicated_deduplication_window=1024;
