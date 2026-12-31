import { randomUUID } from "node:crypto";
import { generateGtmLaunchBlueprint, hookNames, type PrimaryGtmMotion } from "@prodspan/idea-gtm/launch";
import { chInsert } from "../../packages/db/src/index.ts";
import type { Client } from "../../packages/db/src/management.ts";
import { ago, json, sha } from "../fixture.ts";
import { annual, id, insert, owner, price, workspace } from "./catalog.ts";

type Campaign = {
  motion: PrimaryGtmMotion;
  name: string;
  utm: string;
  source: string;
  budget: number;
  spend: number;
  assets: number;
  views: number;
  visits: number;
  signups: number;
  exports: number;
  paywalls: number;
  paid: number;
};
export const sprint = {
  motion: "founder_build_in_public",
  name: "One interview, three shorts",
  utm: "three-shorts",
  source: "founder",
  budget: 600,
  spend: 120,
  assets: 7,
  views: 43200,
  visits: 956,
  signups: 139,
  exports: 23,
  paywalls: 12,
  paid: 8,
} as const;
const channels: Campaign[] = [
  {
    motion: "clip_farming_ugc",
    name: "Raw podcast vs. final cut",
    utm: "first-cut",
    source: "short_video",
    budget: 1800,
    spend: 252,
    assets: 15,
    views: 126000,
    visits: 1500,
    signups: 240,
    exports: 24,
    paywalls: 12,
    paid: 5,
  },
  {
    motion: "paid_performance",
    name: "Podcast editor search ads",
    utm: "podcast-search",
    source: "search",
    budget: 1500,
    spend: 444,
    assets: 4,
    views: 81000,
    visits: 1000,
    signups: 125,
    exports: 10,
    paywalls: 5,
    paid: 1,
  },
  {
    motion: "plg_viral_loop",
    name: "Shared review links",
    utm: "guest-review",
    source: "referral",
    budget: 300,
    spend: 84,
    assets: 1,
    views: 9800,
    visits: 384,
    signups: 72,
    exports: 15,
    paywalls: 7,
    paid: 4,
  },
  sprint,
];
export const totals = (key: "views" | "visits" | "signups" | "exports" | "paywalls" | "paid" | "spend") =>
  channels.reduce((sum, c) => sum + c[key], 0);
const cadence: Record<PrimaryGtmMotion, string> = {
  clip_farming_ugc:
    "Compare the full interview with a vertical cut in two daily creator posts. Get permission for every guest appearance.",
  paid_performance: "Keep search ads paused until at least one in five new editors exports a clip.",
  plg_viral_loop: "Invite a guest to review the cut. Offer a private project copy after approval.",
  founder_build_in_public:
    "Show a complete edit each day. Share the source duration, time to first export and rejected highlights.",
  devrel_oss_clg: "Release a caption timestamp validator for teams exporting to a desktop editor.",
  programmatic_seo_geo:
    "Publish a guide for each interview format with an editable crop and caption example.",
  outbound_enterprise: "Offer five podcast networks a review session on one rights-cleared episode.",
};

export async function launch(db: Client) {
  const model = generateGtmLaunchBlueprint({
    title: "Cutroom AI · Podcast to shorts",
    category: "prosumer",
    target_entity_type: "pivot_analysis",
    target_entity_id: id(4001),
    monthly_gtm_budget_usd: channels.reduce((n, c) => n + c.budget, 0),
    arpu_monthly_usd: price,
    gross_margin_pct: 72,
    monthly_churn_pct: 6,
    viral_k_factor: 0.2,
    shareable_output: true,
    category_saturation_level: "crowded_vc",
    bounty_usd_per_1k_views: 2,
    creator_retainer_usd: 1200,
    avg_views_per_clip: 8400,
    dark_social_multiplier: 1.2,
    direct_link_ctr_pct: 1.19,
    landing_to_signup_pct: 16,
    signup_to_paid_pct: 2.08,
    preferred_motions: channels.map((c) => c.motion),
    launch_target_date: ago(7).slice(0, 10),
  });
  const milestones = [
    "Recruit 20 podcast teams with permission to share a raw interview and three finished clips.",
    "Compare speaker tracking, caption accuracy and time saved across 15 trial edits.",
    "Test a full episode upload, guest approval, first export and $29 upgrade on a clean account.",
    "Publish the creator edits and open the podcast cohort. Check each campaign code against a paid test.",
    "Reproduce the 92% stall on a long episode. Compare the new vertical preview with the original export path.",
    "Compare repeat exports by show. Resume promotion only when at least 20% of signups export a clip.",
  ];
  await insert(db, "gtm_launch_blueprints", {
    id: id(4300),
    title: model.title,
    target_entity_type: model.target_entity_type,
    target_entity_id: model.target_entity_id,
    product_weight_pct: model.product_weight_pct,
    distribution_weight_pct: model.distribution_weight_pct,
    primary_gtm_motion: model.primary_gtm_motion,
    channel_plans_json: json(
      model.channel_plans_json.map((plan) => ({
        ...plan,
        monthlyBudgetUsd: channels.find((c) => c.motion === plan.motion)?.budget ?? 0,
        cadenceDescription: cadence[plan.motion],
      })),
    ),
    launch_timeline_json: json(
      model.launch_timeline_json.map((item, i) => ({
        ...item,
        deliverable: milestones[i],
        completed: item.offsetDays <= 0,
      })),
    ),
    non_code_ops_checklist_json: json([
      ...model.non_code_ops_checklist_json.map((item) => ({ ...item, status: "done" })),
      {
        ...model.non_code_ops_checklist_json[7],
        blockingLaunch: false,
        status: "in_progress",
        title: "Send stalled editors a link to resume their last export",
      },
      {
        ...model.non_code_ops_checklist_json[11],
        blockingLaunch: false,
        status: "in_progress",
        title: "Document recovery steps for a preview stuck at 92%",
      },
      {
        ...model.non_code_ops_checklist_json[17],
        blockingLaunch: false,
        status: "todo",
        title: "Reconcile the first week of qualified views against five creator reports",
      },
    ]),
    launch_target_date: model.launch_target_date,
    launched_at: ago(7),
    created_at: ago(34),
    status: "active_launch",
    created_by: owner,
    bottleneck_verdict: "product_bottleneck",
  });
  for (const [i, c] of channels.entries())
    await insert(db, "gtm_channel_campaigns", {
      id: id(4301 + i),
      blueprint_id: id(4300),
      channel_type: c.motion,
      campaign_name: c.name,
      utm_campaign: c.utm,
      budget_usd: c.budget,
      spend_usd: c.spend,
      clips_or_assets_shipped: c.assets,
      impressions: c.views,
      clicks: c.visits,
      signups: c.signups,
      paid_conversions: c.paid,
      attributed_arr_usd: annual(c.paid),
      effective_cac_usd: c.spend / c.paid,
      status: i === 1 ? "paused" : "active",
      created_at: ago(7),
      last_synced_at: ago(0.03),
      metadata_json: json(
        i === 0
          ? {
              clipper_bounty_cpm_usd: 2,
              active_clippers_count: 5,
              top_hook_archetype: "visual_before_after_shock",
              account_warmup_days: 7,
              clip_cap_usd: 200,
              pending_bounties_usd: 0,
            }
          : {},
      ),
    });
}

// Apportion integers without losing visits, conversions or cents to rounding.
const cumulative = [0, 10, 22, 39, 54, 75, 89, 100];
function daily(total: number, index: number, weights = cumulative) {
  return Math.floor((total * weights[index + 1]!) / 100) - Math.floor((total * weights[index]!) / 100);
}
export async function attribution() {
  const signals: object[] = [];
  const emit = (data: object) => {
    const signal_id = id(510000 + signals.length);
    signals.push({
      workspace_id: workspace,
      surface_id: id(11),
      surface_slug: "first-export",
      signal_id,
      idempotency_key: signal_id,
      source: "gtm_attribution",
      facet_type: "distribution",
      ...data,
    });
  };
  const hooks = Object.keys(hookNames);
  const creators = ["studio-marigold", "editwithsam", "nightshift-audio", "daybreak-pod", "mixroom"];
  const stages = ["landing_visit", "signup_completed", "aha_activated", "paywall_viewed", "paid_converted"];
  for (const [index, c] of channels.entries()) {
    const clips = c.motion === "clip_farming_ugc";
    const attrs = {
      blueprint_id: id(4300),
      campaign_id: id(4301 + index),
      utm_campaign: c.utm,
      channel_type: c.motion,
      utm_source: c.source,
      utm_medium: clips ? "creator" : c.source,
    };
    let counter = 0;
    for (let d = 0; d < 7; d++) {
      const age = 6 - d + 0.03;
      // The timed demo and before/after edits have better conversion than the
      // other hooks. The sum of the daily reports is still the campaign total.
      const visits = daily(c.visits, d, clips ? [0, 15, 23, 36, 56, 72, 81, 100] : cumulative);
      const signups = daily(c.signups, d, clips ? [0, 17, 23, 34, 57, 71, 78, 100] : cumulative);
      const views = daily(c.views, d),
        spend = daily(c.spend * 100, d) / 100;
      const hold = [81, 62, 70, 78, 73, 65, 85][d]!;
      const clip = clips
        ? {
            hook_archetype: hooks[d % hooks.length],
            creator_handle: creators[d % creators.length],
            clip_id: "episode-cut-" + (d + 1),
          }
        : {};
      emit({
        signal_type: "gtm_campaign_metric",
        timestamp: ago(age),
        title: c.name + " · daily report",
        attributes: { ...attrs, ...clip },
        numeric_attributes: {
          impressions: views,
          clicks: visits,
          installs: signups,
          active_assets: daily(c.assets, d),
          ...(clips
            ? {
                views_3s: Math.round((views * hold) / 100),
                qualified_views: daily(100800, d),
                hold_3s_pct: hold,
                likes: Math.round(views * 0.038),
                shares: Math.round(views * 0.013),
              }
            : {}),
          spend_usd: clips ? spend * 0.2 : spend,
          bounty_payout_usd: clips ? spend * 0.8 : 0,
          cpm_usd: (spend * 1000) / views,
        },
      });
      for (let i = 0; i < visits; i++) {
        const user_id = "editor_" + sha(c.utm + "-" + counter++).slice(0, 18);
        const start = age + 0.01 + (0.86 * (i + 1)) / (visits + 1);
        const signed = i < signups,
          activated = i < daily(c.exports, d);
        for (const [n, limit] of [
          visits,
          signups,
          daily(c.exports, d),
          daily(c.paywalls, d),
          daily(c.paid, d),
        ].entries()) {
          const abandoned = n === 2 && signed && !activated;
          if (!abandoned && i >= limit) break;
          const step = stages[n]!;
          // Only one completion measurement per signup. Attribution counts
          // every stage via funnel_step, while alert rules use funnel_name.
          emit({
            signal_type: "acquisition_funnel_drop",
            timestamp: ago(start - n * 0.001),
            user_id,
            funnel_name: n === 2 ? "first_export" : "",
            funnel_step: step,
            funnel_completed: Number(n === 2 && !abandoned),
            title:
              c.name +
              " · " +
              (abandoned
                ? "Left before first export"
                : n === 2
                  ? "First clip exported"
                  : step.replaceAll("_", " ")),
            account_arr_usd: n === 4 ? annual(1) : 0,
            attributes: {
              ...attrs,
              ...clip,
              funnel_step: step,
              hdyhau_source: n === 1 && clips && i % 2 === 0 ? "short_video" : "",
            },
            numeric_attributes: {
              step_index: n,
              dropoff_flag: Number(abandoned),
              paywall_price_usd: n >= 3 ? price : 0,
              time_to_aha_sec: n >= 2 && !abandoned ? 173 : 0,
            },
          });
          if (abandoned) break;
        }
        if (c.motion === "plg_viral_loop" && i < 5)
          emit({
            signal_type: "viral_referral_event",
            timestamp: ago(start - 0.006),
            user_id,
            title: "Guest opened a private review link",
            attributes: { ...attrs, referral_mechanic: "private_review", referrer_actor_hash: user_id },
            numeric_attributes: {
              invites_sent: 2,
              invitee_clicks: 1,
              invitee_signups: i === 0 ? 1 : 0,
              invitee_paid: 0,
              cycle_time_hours: 18,
            },
          });
      }
    }
  }
  await chInsert("product_signals", signals, randomUUID());
}
