import { chQuery, type QueryParams } from "./clickhouse.ts";

export type AttributionRollup = {
  campaign_id: string;
  channel_type: string;
  utm_campaign: string;
  impressions: number;
  clicks: number;
  total_spend_usd: number;
  landing_visits: number;
  signups: number;
  hdyhau_signups: number;
  activated_users: number;
  paywall_views: number;
  paid_conversions: number;
  attributed_arr_usd: number;
  effective_cac_usd: number | null;
  viral_k_factor: number | null;
  active_assets: number;
  metric_events: number;
  spend_events: number;
  impression_events: number;
  click_events: number;
  funnel_events: number;
  referral_events: number;
};

export type AttributionWindow = {
  surfaceId?: string;
  days?: number;
  offsetDays?: number;
  campaigns?: string[];
  campaignIds?: string[];
};

// GTM-1. Aggregate the three event families in the same pass. A creator
// sending several reports must not multiply visitor counts. Group on the
// campaign ID too, since the same UTM name may occur in different launches.
export async function getAttributionRollups(
  workspaceId: string,
  { surfaceId, days = 14, offsetDays = 0, campaigns, campaignIds }: AttributionWindow = {},
): Promise<AttributionRollup[]> {
  if (
    !Number.isInteger(days) ||
    !Number.isInteger(offsetDays) ||
    days < 1 ||
    offsetDays < 0 ||
    days + offsetDays > 730
  )
    throw new RangeError("Choose a reporting window of up to 730 days");
  if (campaigns?.length === 0 || campaignIds?.length === 0) return [];
  const end = Date.now() - offsetDays * 86400000;
  const params: QueryParams = { workspaceId, end, start: end - days * 86400000 };
  const filters = [];
  if (surfaceId) {
    filters.push("surface_id={surfaceId:UUID}");
    params.surfaceId = surfaceId;
  }
  if (campaigns) {
    filters.push("attributes['utm_campaign'] IN {campaigns:Array(String)}");
    params.campaigns = campaigns;
  }
  if (campaignIds) {
    filters.push("attributes['campaign_id'] IN {campaignIds:Array(String)}");
    params.campaignIds = campaignIds;
  }
  return chQuery<AttributionRollup>(
    `WITH
    signal_type='gtm_campaign_metric' AS metric,
    signal_type='acquisition_funnel_drop' AND user_id!='' AND numeric_attributes['dropoff_flag']=0 AS funnel,
    signal_type='viral_referral_event' AS referral,
    toFloat64(uniqExactIf(user_id,referral AND user_id!='')) AS sharing_users,
    sumIf(numeric_attributes['invites_sent'],referral) AS invitations
    SELECT attributes['campaign_id'] AS campaign_id,
      attributes['utm_campaign'] AS utm_campaign,
      coalesce(nullIf(max(attributes['channel_type']),''),'organic_or_dark_social') AS channel_type,
      toFloat64(countIf(metric)) AS metric_events,
      toFloat64(countIf(metric AND (mapContains(numeric_attributes,'spend_usd')
        OR mapContains(numeric_attributes,'bounty_payout_usd')))) AS spend_events,
      toFloat64(countIf(metric AND mapContains(numeric_attributes,'impressions'))) AS impression_events,
      toFloat64(countIf(metric AND mapContains(numeric_attributes,'clicks'))) AS click_events,
      toFloat64(countIf(funnel)) AS funnel_events,
      toFloat64(countIf(referral)) AS referral_events,
      sumIf(numeric_attributes['impressions'],metric) AS impressions,
      sumIf(numeric_attributes['clicks'],metric) AS clicks,
      round(sumIf(numeric_attributes['spend_usd']+numeric_attributes['bounty_payout_usd'],metric),2) AS total_spend_usd,
      greatest(sumIf(numeric_attributes['active_assets'],metric),
        toFloat64(uniqExactIf(attributes['clip_id'],metric AND attributes['clip_id']!=''))) AS active_assets,
      toFloat64(uniqExactIf(user_id,funnel AND funnel_step='landing_visit')) AS landing_visits,
      toFloat64(uniqExactIf(user_id,funnel AND funnel_step='signup_completed')) AS signups,
      toFloat64(uniqExactIf(user_id,funnel AND funnel_step='signup_completed'
        AND attributes['hdyhau_source'] NOT IN ('','unknown'))) AS hdyhau_signups,
      toFloat64(uniqExactIf(user_id,funnel AND funnel_step='aha_activated')) AS activated_users,
      toFloat64(uniqExactIf(user_id,funnel AND funnel_step='paywall_viewed')) AS paywall_views,
      toFloat64(uniqExactIf(user_id,funnel AND funnel_step='paid_converted')) AS paid_conversions,
      round(toFloat64(sumIf(account_arr_usd,funnel AND funnel_step='paid_converted')),2) AS attributed_arr_usd,
      round(total_spend_usd/nullIf(paid_conversions,0),2) AS effective_cac_usd,
      if(invitations>0,round(sumIf(numeric_attributes['invitee_signups'],referral)/nullIf(sharing_users,0),4),NULL) AS viral_k_factor
    FROM product_signals FINAL
    WHERE workspace_id={workspaceId:UUID}
      AND facet_type='distribution' AND is_deleted=0
      AND timestamp>=fromUnixTimestamp64Milli({start:Int64}) AND timestamp<fromUnixTimestamp64Milli({end:Int64})
      ${filters.length ? "AND " + filters.join(" AND ") : ""}
    GROUP BY campaign_id,utm_campaign ORDER BY total_spend_usd DESC, signups DESC, campaign_id,utm_campaign`,
    params,
  );
}
