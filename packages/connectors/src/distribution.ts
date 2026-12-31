import { getAttributionRollups, withWorkspace } from "@prodspan/db";
import type { OpenProductSignalV1 as Signal } from "@prodspan/sdk";
import { z } from "zod";

const types = ["gtm_campaign_metric", "acquisition_funnel_drop", "viral_referral_event"] as const;
const labels: Record<(typeof types)[number], string> = {
  gtm_campaign_metric: "Campaign report",
  acquisition_funnel_drop: "Acquisition step",
  viral_referral_event: "Viral referral",
};
const steps = [
  "landing_visit",
  "signup_started",
  "signup_completed",
  "aha_activated",
  "paywall_viewed",
  "checkout_started",
  "paid_converted",
];
const channels = [
  "clip_farming_ugc",
  "plg_viral_loop",
  "devrel_oss_clg",
  "founder_build_in_public",
  "paid_performance",
  "programmatic_seo_geo",
  "outbound_enterprise",
];
const mechanics = ["artifact_watermark", "invite_to_unlock", "affiliate_code", "public_embed"];
const hash = /^usr_[0-9a-f]{32,64}$/;
const slug = /^[a-zA-Z0-9._-]{1,120}$/;
const uuid = z.string().uuid();
const counts = new Set([
  "impressions",
  "views_3s",
  "clicks",
  "likes",
  "shares",
  "invites_sent",
  "invitee_clicks",
  "invitee_signups",
  "invitee_paid",
  "active_assets",
  "installs",
  "qualified_views",
  "step_index",
]);

// All paths into the shared queue, including generic SDK capture, must agree
// with the storage constraint. Reject bad rows before they poison a batch.
export function distributionError(s: Signal) {
  const distribution = types.some((t) => t === s.signal_type);
  if (
    !distribution &&
    s.facet_type !== "distribution" &&
    s.signal_category !== "distribution" &&
    s.source !== "gtm_attribution"
  )
    return;
  if (!distribution || s.facet_type !== "distribution") return "Distribution event and facet must agree";
  const a = s.attributes;
  if (!slug.test(a.utm_campaign ?? "")) return "A campaign tag is required";
  if (a.campaign_id !== undefined && !uuid.safeParse(a.campaign_id).success) return "Invalid campaign ID";
  if (a.blueprint_id !== undefined && !uuid.safeParse(a.blueprint_id).success) return "Invalid blueprint ID";
  for (const [key, value] of Object.entries(s.metrics)) {
    if (
      !Number.isFinite(value) ||
      value < 0 ||
      value >= 1e12 ||
      (counts.has(key) && !Number.isSafeInteger(value))
    )
      return "Invalid distribution count or cost";
  }
  if ((s.metrics.active_assets ?? 0) > 2147483647 || (s.metrics.hold_3s_pct ?? 0) > 100)
    return "Invalid asset count or hold rate";
  if (s.signal_type === "gtm_campaign_metric") {
    if (!a.campaign_id || !channels.includes(a.channel_type ?? ""))
      return "Campaign reports require a campaign ID and channel";
    if (
      ![
        "impressions",
        "clicks",
        "spend_usd",
        "bounty_payout_usd",
        "active_assets",
        "qualified_views",
        "views_3s",
        "installs",
        "hold_3s_pct",
        "cpm_usd",
        "cpc_usd",
        "likes",
        "shares",
      ].some((k) => Object.hasOwn(s.metrics, k))
    )
      return "Add at least one campaign measurement";
  } else if (s.signal_type === "acquisition_funnel_drop") {
    const step = s.context.funnel_step ?? a.funnel_step;
    if (!step || !steps.includes(step) || (a.funnel_step && step !== a.funnel_step))
      return "Unknown or conflicting funnel step";
    if (![0, 1].includes(s.metrics.dropoff_flag ?? 0)) return "Dropoff flag must be zero or one";
    if (!s.actor.user_id_hash && !a.user_id && !a["enduser.id"])
      return "Funnel attribution requires an actor";
  } else {
    if (!mechanics.includes(a.referral_mechanic ?? "")) return "Unknown referral mechanic";
    if (
      (a.referrer_actor_hash !== undefined && !hash.test(a.referrer_actor_hash)) ||
      (a.referrer_actor_hash && s.actor.user_id_hash && a.referrer_actor_hash !== s.actor.user_id_hash) ||
      (!a.referrer_actor_hash && !s.actor.user_id_hash)
    )
      return "A pseudonymous referrer is required";
    if (
      !["invites_sent", "invitee_clicks", "invitee_signups", "invitee_paid"].some((k) =>
        Object.hasOwn(s.metrics, k),
      )
    )
      return "Add at least one referral count";
  }
}

// The endpoint accepts either canonical maps or the same fields at the event
// root. Only known dimensions can become indexed attribution attributes.
const event = z
  .object({
    signal_type: z.enum(types),
    signal_id: uuid.optional(),
    event_id: uuid.optional(),
    idempotency_key: z.string().min(8).max(256).optional(),
    timestamp: z.string().datetime({ offset: true }),
    workspace_id: uuid.optional(),
    surface_id: uuid.nullish(),
    surface_slug: z
      .string()
      .regex(/^[a-z0-9][a-z0-9_-]{0,63}$/)
      .nullish(),
    title: z.string().min(1).max(300).optional(),
    user_id_hash: z.string().regex(hash).optional(),
    account_arr_usd: z.number().finite().nonnegative().optional(),
    actor: z
      .object({
        user_id_hash: z.string().regex(hash).nullish(),
        account_id: z.string().max(128).nullish(),
        account_arr: z.number().finite().nonnegative().nullish(),
      })
      .optional(),
    attributes: z.record(z.string().max(1024)).optional(),
    metrics: z.record(z.number().finite()).optional(),
    numeric_attributes: z.record(z.number().finite()).optional(),
  })
  .passthrough();
export const attributionBatch = z
  .object({
    batch_id: z.string().min(1).max(256).optional(),
    events: z.array(event).min(1).max(1000),
  })
  .strict();
type Event = z.infer<typeof event>;

export function attributionSignal(input: Event, signal_id: string) {
  const attributes = { ...input.attributes };
  for (const key of [
    "campaign_id",
    "blueprint_id",
    "channel_type",
    "utm_campaign",
    "utm_medium",
    "utm_source",
    "hdyhau_source",
    "funnel_step",
    "creator_handle",
    "hook_archetype",
    "clip_id",
    "referral_mechanic",
    "referrer_actor_hash",
  ]) {
    const value = input[key];
    if (value !== undefined) attributes[key] = z.string().max(1024).parse(value);
  }
  const metrics = { ...input.metrics, ...input.numeric_attributes };
  for (const key of [
    ...counts,
    "hold_3s_pct",
    "spend_usd",
    "bounty_payout_usd",
    "cpm_usd",
    "cpc_usd",
    "cycle_time_hours",
    "dropoff_flag",
    "paywall_price_usd",
    "time_to_aha_sec",
  ]) {
    const value = input[key];
    if (value !== undefined) metrics[key] = z.number().finite().parse(value);
  }
  const step = attributes.funnel_step;
  const user_id_hash =
    input.actor?.user_id_hash ??
    input.user_id_hash ??
    (input.signal_type === "viral_referral_event" ? attributes.referrer_actor_hash : undefined);
  return {
    schema_version: "ops/v1",
    signal_id,
    idempotency_key: input.idempotency_key,
    signal_type: input.signal_type,
    signal_category: "distribution",
    facet_type: "distribution",
    source: "gtm_attribution",
    timestamp: input.timestamp,
    surface_id: input.surface_id,
    surface_slug: input.surface_slug,
    workspace_id: input.workspace_id,
    title: input.title ?? labels[input.signal_type] + (step ? " · " + step.replaceAll("_", " ") : ""),
    actor: { ...input.actor, user_id_hash, account_arr: input.account_arr_usd ?? input.actor?.account_arr },
    context: step ? { funnel_name: "acquisition", funnel_step: step } : {},
    metrics,
    attributes,
  };
}

// Recompute under row locks rather than adding deltas. A crash after the
// ClickHouse insert can replay this operation without double counting or
// discarding a manually entered spend when only funnel events have arrived.
export async function refreshCampaigns(workspace: string, events: Signal[]) {
  const ids = [
    ...new Set(
      events
        .filter((s) => s.facet_type === "distribution")
        .map((s) => s.attributes.campaign_id)
        .filter((id): id is string => !!id),
    ),
  ];
  if (!ids.length) return;
  await withWorkspace(workspace, async (db) => {
    const linked = await db.query<{ id: string }>(
      `SELECT id FROM gtm_channel_campaigns
      WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL ORDER BY id FOR UPDATE`,
      [ids],
    );
    if (!linked.rowCount) return;
    const reports = await getAttributionRollups(workspace, {
      campaignIds: linked.rows.map((c) => c.id),
      days: 365,
    });
    if (!reports.length) return;
    await db.query(
      `WITH observed AS (
        SELECT * FROM jsonb_to_recordset($1::jsonb)
        AS f(campaign_id uuid,utm_campaign text,spend_events bigint,impression_events bigint,click_events bigint,
          funnel_events bigint,referral_events bigint,
          total_spend_usd numeric,clicks bigint,impressions bigint,signups int,paid_conversions int,
          attributed_arr_usd numeric,viral_k_factor numeric,active_assets bigint)
      ), refreshed AS (
        SELECT c.id,CASE WHEN f.spend_events>0 AND f.total_spend_usd<1e12 THEN f.total_spend_usd ELSE c.spend_usd END AS spend,
          CASE WHEN f.paid_conversions>0 THEN f.paid_conversions ELSE c.paid_conversions END AS paid
        FROM observed f JOIN gtm_channel_campaigns c ON c.id=f.campaign_id AND c.utm_campaign=f.utm_campaign
      )
      UPDATE gtm_channel_campaigns c SET
        impressions=CASE WHEN f.impression_events>0 THEN f.impressions ELSE c.impressions END,
        clicks=CASE WHEN f.click_events>0 THEN f.clicks ELSE c.clicks END,
        spend_usd=r.spend,paid_conversions=r.paid,
        clips_or_assets_shipped=CASE WHEN f.active_assets BETWEEN 1 AND 2147483647 THEN f.active_assets ELSE c.clips_or_assets_shipped END,
        signups=CASE WHEN f.signups>0 THEN f.signups ELSE c.signups END,
        attributed_arr_usd=CASE WHEN f.paid_conversions>0 AND f.attributed_arr_usd<1e12 THEN f.attributed_arr_usd ELSE c.attributed_arr_usd END,
        effective_cac_usd=round(r.spend/nullif(r.paid,0),2),
        viral_k_factor=CASE WHEN f.referral_events=0 THEN c.viral_k_factor
          WHEN f.viral_k_factor<100 THEN f.viral_k_factor END,
        last_synced_at=now()
      FROM observed f JOIN refreshed r ON r.id=f.campaign_id
      WHERE c.id=r.id AND c.utm_campaign=f.utm_campaign`,
      [JSON.stringify(reports)],
    );
  });
}
