import type { Client } from "../../packages/db/src/management.ts";
import { generateGtmLaunchBlueprint } from "@prodspan/idea-gtm/launch";
import { ago, insert, id, json } from "./catalog.ts";

// Fixtures are generated only for the disposable demo. Attribution events are
// keyed to these IDs by the ClickHouse seed, not fabricated in the renderer.
export async function seedLaunch(db: Client, workspaceId: string, surfaceId: string, userId: string) {
  const target = await db.query(
    "SELECT id FROM strategic_bets WHERE id=$1 AND workspace_id=$2 AND surface_id=$3",
    [id(264), workspaceId, surfaceId],
  );
  if (!target.rowCount) throw new Error("Seed the onboarding bet before its launch.");
  const model = generateGtmLaunchBlueprint({
    category: "plg",
    title: "Workspace import preview",
    target_entity_type: "strategic_bet",
    target_entity_id: id(264),
    monthly_gtm_budget_usd: 3000,
    arpu_monthly_usd: 19,
    gross_margin_pct: 68,
    monthly_churn_pct: 5,
    viral_k_factor: 0.18,
    preferred_motions: ["clip_farming_ugc", "devrel_oss_clg", "plg_viral_loop"],
    shareable_output: true,
  });
  const channels = [
    ["Setup walkthroughs", "sso-walkthrough", 1600, 640, 18, 80000, 1120, 100, 4, 912],
    ["Migration guide", "migration-guide", 750, 240, 4, 12500, 480, 65, 3, 684],
    ["Team invitations", "teams-invite", 650, 120, 1, 7200, 265, 41, 2, 456],
  ] as const;
  await insert(db, "gtm_launch_blueprints", {
    id: id(4300),
    workspace_id: workspaceId,
    title: model.title,
    target_entity_type: model.target_entity_type,
    target_entity_id: model.target_entity_id,
    product_weight_pct: model.product_weight_pct,
    distribution_weight_pct: model.distribution_weight_pct,
    primary_gtm_motion: model.primary_gtm_motion,
    channel_plans_json: json(
      model.channel_plans_json.map((plan, index) => ({
        ...plan,
        monthlyBudgetUsd: channels[index]?.[2] ?? 0,
      })),
    ),
    launch_timeline_json: json(
      model.launch_timeline_json.map((s) => ({ ...s, completed: s.offsetDays <= 0 })),
    ),
    non_code_ops_checklist_json: json(
      model.non_code_ops_checklist_json.map((item, index) => ({
        ...item,
        status: index === 13 || index === 17 ? "in_progress" : "done",
      })),
    ),
    launch_target_date: ago(7).slice(0, 10),
    launched_at: ago(7),
    status: "active_launch",
    created_by: userId,
    bottleneck_verdict: "product_bottleneck",
    created_at: ago(37),
  });
  for (const [
    i,
    [name, utm, budget, spend, assets, impressions, clicks, signups, paid, arr],
  ] of channels.entries()) {
    await insert(db, "gtm_channel_campaigns", {
      id: id(4301 + i),
      workspace_id: workspaceId,
      blueprint_id: id(4300),
      channel_type: model.channel_plans_json[i]!.motion,
      campaign_name: name,
      utm_campaign: utm,
      budget_usd: budget,
      spend_usd: spend,
      clips_or_assets_shipped: assets,
      impressions,
      clicks,
      signups,
      paid_conversions: paid,
      attributed_arr_usd: arr,
      effective_cac_usd: spend / paid,
      status: "active",
      created_at: ago(7),
      last_synced_at: ago(0.1),
      metadata_json: json(
        i === 0
          ? {
              clipper_bounty_cpm_usd: 2,
              active_clippers_count: 5,
              top_hook_archetype: "visual_before_after_shock",
              account_warmup_days: 6,
              clip_cap_usd: 750,
              pending_bounties_usd: 108,
            }
          : {},
      ),
    });
  }
}
