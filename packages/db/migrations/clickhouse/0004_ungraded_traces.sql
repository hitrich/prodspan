-- A span can have measured cost and latency before it has an evaluation.
-- Previously all traces had a non-null grade. Preserve those denominators
-- when merging older parts while counting future grades independently.
ALTER TABLE prodspan.ai_eval_rollups_1h
  ADD COLUMN IF NOT EXISTS eval_total SimpleAggregateFunction(sum, UInt64) DEFAULT trace_count,
  ADD COLUMN IF NOT EXISTS eval_score_count SimpleAggregateFunction(sum, UInt64) DEFAULT trace_count;

ALTER TABLE prodspan.ai_eval_traces
  MODIFY COLUMN eval_passed Nullable(UInt8) DEFAULT NULL,
  MODIFY COLUMN eval_score Nullable(Float32) DEFAULT NULL CODEC(ZSTD(1)),
  MODIFY COLUMN eval_pass Nullable(UInt8) ALIAS eval_passed
  SETTINGS mutations_sync=2;

ALTER TABLE prodspan.ai_eval_rollups_1h_mv MODIFY QUERY
SELECT
  workspace_id,
  surface_id,
  feature_key,
  model_provider,
  model_id,
  prompt_version,
  toStartOfHour(toDateTime(timestamp, 'UTC')) AS bucket_1h,
  anyLast(surface_slug) AS surface_slug,
  count() AS trace_count,
  count(eval_passed) AS eval_total,
  count(eval_score) AS eval_score_count,
  sum(toUInt64(coalesce(eval_passed, 0))) AS eval_passed_count,
  sum(toFloat64(coalesce(eval_score, 0))) AS eval_score_sum,
  sum(toUInt64(user_undid)) AS user_undid_count,
  sum(toUInt64(user_retained_d7 = 1)) AS retained_d7_yes,
  sum(toUInt64(user_retained_d7 >= 0)) AS retained_d7_known,
  sum(toUInt64(retry_count)) AS retry_sum,
  sum(toUInt64(input_tokens)) AS input_tokens_sum,
  sum(toUInt64(cached_input_tokens)) AS cached_input_tokens_sum,
  sum(toUInt64(cache_write_tokens)) AS cache_write_tokens_sum,
  sum(toUInt64(output_tokens)) AS output_tokens_sum,
  sumState(cost_usd) AS cost_usd_state,
  sumState(attributed_revenue_usd) AS attributed_rev_state,
  quantilesTDigestState(0.50, 0.95)(ttft_ms) AS ttft_quantiles_state,
  quantilesTDigestState(0.50, 0.95)(total_latency_ms) AS latency_quantiles_state,
  uniqHLL12State(account_id) AS unique_accounts_state
FROM prodspan.ai_eval_traces
GROUP BY workspace_id, surface_id, feature_key, model_provider, model_id, prompt_version, bucket_1h;
