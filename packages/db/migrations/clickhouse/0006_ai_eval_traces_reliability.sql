ALTER TABLE prodspan.ai_eval_traces
  ADD COLUMN IF NOT EXISTS task_run_group_id String DEFAULT '',
  ADD COLUMN IF NOT EXISTS thinking_tokens UInt32 DEFAULT 0,
  ADD COLUMN IF NOT EXISTS agentic_cost_multiplier Float32 DEFAULT 1,
  ADD COLUMN IF NOT EXISTS cache_churn_events UInt32 DEFAULT 0,
  ADD COLUMN IF NOT EXISTS memoization_hit UInt8 DEFAULT 0,
  ADD COLUMN IF NOT EXISTS fallback_degraded UInt8 DEFAULT 0,
  ADD COLUMN IF NOT EXISTS stpa_uca_code LowCardinality(String) DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS repair_attribution_class LowCardinality(String) DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS error_cost_usd Decimal64(6) DEFAULT 0;

ALTER TABLE prodspan.ai_eval_rollups_1h
  ADD COLUMN IF NOT EXISTS thinking_tokens_sum SimpleAggregateFunction(sum, UInt64),
  ADD COLUMN IF NOT EXISTS cache_churn_sum SimpleAggregateFunction(sum, UInt64),
  ADD COLUMN IF NOT EXISTS memoization_hits SimpleAggregateFunction(sum, UInt64),
  ADD COLUMN IF NOT EXISTS degraded_count SimpleAggregateFunction(sum, UInt64),
  ADD COLUMN IF NOT EXISTS cost_multiplier_sum SimpleAggregateFunction(sum, Float64),
  ADD COLUMN IF NOT EXISTS error_cost_sum SimpleAggregateFunction(sum, Float64);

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
  sum(toUInt64(thinking_tokens)) AS thinking_tokens_sum,
  sum(toUInt64(cache_churn_events)) AS cache_churn_sum,
  sum(toUInt64(memoization_hit)) AS memoization_hits,
  sum(toUInt64(fallback_degraded)) AS degraded_count,
  sum(toFloat64(agentic_cost_multiplier)) AS cost_multiplier_sum,
  sum(toFloat64(error_cost_usd)) AS error_cost_sum,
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
