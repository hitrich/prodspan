import { createHash, randomUUID } from "node:crypto";
import { chInsert } from "../../packages/db/src/index.ts";
import type { Client } from "../../packages/db/src/management.ts";
import { id } from "./catalog.ts";

// Derive the demonstration funnel from the same campaign records shown on
// Launch so every count can be followed through to its individual event.
export async function seedAttribution(db: Client, workspaceId: string, surfaceId: string) {
  const { rows } = await db.query(
    `SELECT c.*,s.slug AS surface_slug FROM gtm_channel_campaigns c
   JOIN product_surfaces s ON s.workspace_id=c.workspace_id AND s.id=$2
   WHERE c.workspace_id=$1 AND c.deleted_at IS NULL ORDER BY c.id`,
    [workspaceId, surfaceId],
  );
  const signals: object[] = [];
  const hooks = ["visual_before_after_shock", "live_speedrun_benchmark", "comment_reply_controversy_loop"];
  const dayMs = 86400000;
  const now = Date.now() - 60000;
  const portion = (total: number, d: number) =>
    Math.floor((total * (d + 1)) / 7) - Math.floor((total * d) / 7);
  for (const c of rows) {
    const clips = c.channel_type === "clip_farming_ugc";
    const viral = c.channel_type === "plg_viral_loop";
    const attrs = {
      campaign_id: c.id,
      blueprint_id: c.blueprint_id,
      utm_campaign: c.utm_campaign,
      channel_type: c.channel_type,
      utm_source: clips ? "short_video" : viral ? "referral" : "docs",
      utm_medium: clips ? "creator" : viral ? "product" : "community",
    };
    const base = {
      workspace_id: workspaceId,
      surface_id: surfaceId,
      surface_slug: c.surface_slug,
      source: "gtm_attribution",
      facet_type: "distribution",
      modality: "quantitative",
      is_friction: 0,
    };
    const emit = (signal: object) => {
      const signal_id = id(510000 + signals.length);
      signals.push({ ...base, signal_id, idempotency_key: signal_id, ...signal });
    };
    for (let d = 0; d < 7; d++) {
      const impressions = portion(Number(c.impressions), d);
      const clicks = portion(Number(c.clicks), d);
      const spend = portion(Math.round(Number(c.spend_usd) * 100), d) / 100;
      const hold = 66 + ((d * 5) % 17);
      emit({
        signal_type: "gtm_campaign_metric",
        timestamp: new Date(now - (6 - d) * dayMs).toISOString(),
        title: c.campaign_name + " · channel report",
        attributes: {
          ...attrs,
          clip_id: clips ? "walkthrough-" + (d + 1) : "",
          creator_handle: clips ? "demo-studio" : "",
          hook_archetype: clips ? hooks[d % hooks.length] : "",
        },
        numeric_attributes: {
          impressions,
          clicks,
          spend_usd: clips ? 0 : spend,
          bounty_payout_usd: clips ? spend : 0,
          cpm_usd: impressions ? (spend * 1000) / impressions : 0,
          cpc_usd: clicks ? spend / clicks : 0,
          views_3s: clips ? Math.round((impressions * hold) / 100) : 0,
          qualified_views: clips ? Math.round(impressions * 0.85) : 0,
          hold_3s_pct: clips ? hold : 0,
          installs: portion(c.signups, d),
          likes: Math.round(impressions * 0.03),
          shares: Math.round(impressions * 0.01),
          active_assets: portion(c.clips_or_assets_shipped, d),
        },
      });
    }
    const activated = Math.max(c.paid_conversions, Math.round(c.signups * 0.09));
    const paywall = Math.max(c.paid_conversions, Math.ceil(activated / 2));
    for (let i = 0; i < Number(c.clicks); i++) {
      const start = now - (6 - (i % 7)) * dayMs - 5 * 60000 - Math.floor(i / 7) * 1000;
      const user_id =
        "usr_" +
        createHash("sha256")
          .update(c.id + ":" + i)
          .digest("hex")
          .slice(0, 32);
      const steps = [
        "landing_visit",
        "signup_completed",
        "aha_activated",
        "paywall_viewed",
        "paid_converted",
      ];
      for (const [n, limit] of [
        Number(c.clicks),
        c.signups,
        activated,
        paywall,
        c.paid_conversions,
      ].entries()) {
        if (i >= limit) break;
        const funnel_step = steps[n]!;
        emit({
          signal_type: "acquisition_funnel_drop",
          timestamp: new Date(start + n * 45000).toISOString(),
          user_id,
          title: c.campaign_name + " · " + funnel_step.replaceAll("_", " "),
          account_arr_usd: n === 4 ? Number(c.attributed_arr_usd) / c.paid_conversions : 0,
          funnel_name: "acquisition",
          funnel_step,
          funnel_completed: Number(n === 4),
          attributes: {
            ...attrs,
            funnel_step,
            hdyhau_source: n === 1 && clips && i % 2 === 0 ? "short_video" : "",
            creator_handle: clips ? "demo-studio" : "",
            clip_id: clips ? "walkthrough-" + ((i % 7) + 1) : "",
          },
          numeric_attributes: {
            step_index: n,
            dropoff_flag: 0,
            paywall_price_usd: n >= 3 ? 19 : 0,
            time_to_aha_sec: n >= 2 ? 90 : 0,
          },
        });
      }
      if (viral && i < 12) {
        emit({
          signal_type: "viral_referral_event",
          timestamp: new Date(start + 220000).toISOString(),
          user_id,
          title: "Teammate referral",
          attributes: { ...attrs, referral_mechanic: "invite_to_unlock", referrer_actor_hash: user_id },
          numeric_attributes: {
            invites_sent: 3,
            invitee_clicks: 2,
            invitee_signups: i % 3 === 0 ? 0 : 1,
            invitee_paid: i === 0 ? 1 : 0,
            cycle_time_hours: 18,
          },
        });
      }
    }
  }
  await chInsert("product_signals", signals, randomUUID());
}
