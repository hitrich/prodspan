import { withWorkspace } from "@prodspan/db";
import { z } from "zod";
import { object } from "./adapters.js";

const uuid = z.string().uuid();
const tag = z.string().regex(/^[a-zA-Z0-9._-]{1,120}$/);
type Campaign = {
  id: string;
  blueprint_id: string;
  utm_campaign: string;
  channel_type: string;
  surface_id: string | null;
  surface_slug: string | null;
};

function invalid(message: string, statusCode = 422): never {
  throw Object.assign(new Error(message), { statusCode });
}

// Resolve one batch at a time. This applies to direct OPS capture and
// replays too, so bypassing the attribution route cannot bypass tenant or
// surface checks on campaign totals.
export async function resolveCampaigns(workspace: string, rows: unknown[], allowed?: string[]) {
  const ids = new Set<string>(),
    names = new Set<string>();
  const events = [];
  for (const row of rows) {
    const item = object(row);
    if (item.facet_type !== "distribution") continue;
    const a = object(item.attributes);
    if (a.campaign_id) ids.add(uuid.parse(a.campaign_id));
    else if (a.utm_campaign) names.add(tag.parse(a.utm_campaign));
    events.push({ item, a });
  }
  if (!events.length) return;
  const campaigns =
    ids.size || names.size
      ? await withWorkspace(
          workspace,
          async (db) =>
            (
              await db.query<Campaign>(
                `SELECT c.id,c.blueprint_id,c.utm_campaign,c.channel_type,s.id AS surface_id,s.slug AS surface_slug
     FROM gtm_channel_campaigns c
     JOIN gtm_launch_blueprints b ON b.id=c.blueprint_id AND b.deleted_at IS NULL
     LEFT JOIN strategic_bets t ON t.id=b.target_bet_id AND t.deleted_at IS NULL
     LEFT JOIN pivot_analyses p ON p.id=b.target_pivot_id AND p.deleted_at IS NULL
     LEFT JOIN product_surfaces s ON s.id=coalesce(t.surface_id,p.surface_id) AND s.deleted_at IS NULL
     WHERE (c.id=ANY($1::uuid[]) OR c.utm_campaign=ANY($2::text[])) AND c.deleted_at IS NULL
       AND ($3::uuid[] IS NULL OR s.id=ANY($3))`,
                [[...ids], [...names], allowed ?? null],
              )
            ).rows,
        )
      : [];
  const byId = new Map(campaigns.map((c) => [c.id, c]));
  const byName = new Map<string, Campaign | null>();
  for (const c of campaigns) byName.set(c.utm_campaign, byName.has(c.utm_campaign) ? null : c);
  for (const { item, a } of events) {
    const campaign = a.campaign_id
      ? byId.get(String(a.campaign_id).toLowerCase())
      : byName.get(String(a.utm_campaign ?? ""));
    if (campaign === null) invalid("More than one launch uses this UTM tag. Supply a campaign ID.");
    if (!campaign) {
      if (a.campaign_id || a.blueprint_id) invalid("Campaign unavailable for this key", allowed ? 403 : 422);
      // Organic visits and referrals can precede the first managed campaign.
      item.attributes = { ...a, utm_campaign: a.utm_campaign || "unattributed" };
      continue;
    }
    if (
      (a.utm_campaign && a.utm_campaign !== campaign.utm_campaign) ||
      (a.blueprint_id && a.blueprint_id !== campaign.blueprint_id) ||
      (a.channel_type && a.channel_type !== campaign.channel_type)
    )
      invalid("The campaign, launch and channel must match");
    if (campaign.surface_id && !item.surface_id && !item.surface_slug) {
      item.surface_id = campaign.surface_id;
      item.surface_slug = campaign.surface_slug;
    }
    item.attributes = {
      ...a,
      campaign_id: campaign.id,
      blueprint_id: campaign.blueprint_id,
      utm_campaign: campaign.utm_campaign,
      channel_type: campaign.channel_type,
    };
  }
}
