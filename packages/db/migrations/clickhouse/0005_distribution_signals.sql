-- The existing primary key and maps already support GTM-1. Keep all
-- telemetry in the same stream and rule out a mismatched facet on insert.
ALTER TABLE prodspan.product_signals
  ADD CONSTRAINT IF NOT EXISTS chk_distribution_signal_type
  CHECK ((facet_type = 'distribution') =
    (signal_type IN ('gtm_campaign_metric','acquisition_funnel_drop','viral_referral_event')));
