import { type AttributionRollup, getAttributionRollups, getLaunchRetention } from "@prodspan/db";
import { hookNames, type LaunchInput, type LaunchSummary, summarizeLaunch } from "@prodspan/idea-gtm/launch";
import { cite } from "./grounding/citation-verifier.js";
import { injected, sanitize } from "./grounding/injection-guard.js";
import { rows } from "./runtime/store.js";

type Campaign = {
  id: string;
  campaign_name: string;
  utm_campaign: string;
  metadata_json: { top_hook_archetype?: string };
};
type LaunchRow = LaunchSummary & {
  tracking: Campaign[];
};

export function cleanGrowthText(text: string) {
  return injected(text) ? "Untrusted text withheld" : sanitize(text);
}

// Only compare campaigns with attributed conversions. A missing denominator
// is not evidence of free acquisition, nor a reason to promote a campaign.
export function rankLaunchCampaigns(rows: AttributionRollup[], campaigns: Campaign[]) {
  const byId = new Map(campaigns.map((c) => [c.id, c]));
  return rows
    .filter((row) => row.effective_cac_usd != null && row.paid_conversions > 0 && row.spend_events > 0)
    .sort(
      (a, b) =>
        Number(a.effective_cac_usd) - Number(b.effective_cac_usd) || b.paid_conversions - a.paid_conversions,
    )
    .map((row) => {
      const c = byId.get(row.campaign_id);
      const hook = c?.metadata_json?.top_hook_archetype;
      return {
        id: row.campaign_id,
        name: cleanGrowthText(c?.campaign_name || row.utm_campaign),
        hook:
          hook && Object.hasOwn(hookNames, hook)
            ? hookNames[hook as keyof typeof hookNames]
            : hook
              ? cleanGrowthText(hook.replaceAll("_", " "))
              : null,
        cac: Number(row.effective_cac_usd),
        paid: Number(row.paid_conversions),
      };
    })
    .filter((_, i, list) => i < 3 || i >= list.length - 3);
}

export async function launches(
  ws: string,
  options: {
    blueprintId?: string | null;
    surfaces?: string[] | null;
    targetId?: string | null;
    weekly?: boolean;
  } = {},
) {
  const list = await rows<LaunchRow>(
    ws,
    `
 SELECT l.*,coalesce(b.surface_id,p.surface_id) AS surface_id,
   coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'campaign_name',c.campaign_name,'utm_campaign',c.utm_campaign,
    'metadata_json',c.metadata_json)) FROM gtm_channel_campaigns c WHERE c.blueprint_id=l.id AND c.deleted_at IS NULL),'[]'::jsonb) AS tracking
 FROM gtm_launch_blueprints l
 LEFT JOIN strategic_bets b ON l.target_entity_type='strategic_bet' AND b.id=l.target_entity_id AND b.deleted_at IS NULL
 LEFT JOIN pivot_analyses p ON l.target_entity_type='pivot_analysis' AND p.id=l.target_entity_id AND p.deleted_at IS NULL
 WHERE l.deleted_at IS NULL AND (l.status<>'archived' OR l.id=$1::uuid)
   AND ($1::uuid IS NULL OR l.id=$1)
   AND ($2::uuid[] IS NULL OR coalesce(b.surface_id,p.surface_id)=ANY($2))
   AND ($3::uuid IS NULL OR l.target_entity_id=$3)
 ORDER BY (l.status IN ('active_launch','scaling')) DESC, l.updated_at DESC,l.id DESC LIMIT $4`,
    [options.blueprintId, options.surfaces, options.targetId, options.weekly ? 12 : 1],
  );
  const campaignIds = list.flatMap((b) => b.tracking.map((c) => c.id));
  const surfaces = [...new Set(list.map((row) => row.surface_id).filter((s): s is string => !!s))];
  const [now, previous, cohorts] = await Promise.all([
    getAttributionRollups(ws, { days: 7, campaignIds }),
    options.weekly ? getAttributionRollups(ws, { days: 7, offsetDays: 7, campaignIds }) : [],
    campaignIds.length ? getLaunchRetention(ws, surfaces) : [],
  ]);
  return list.map((b) => {
    const ids = new Set(b.tracking.map((c) => c.id));
    const current = now.filter((t) => ids.has(t.campaign_id));
    const inputs: LaunchInput = b.channel_plans_json?.[0]?.inputs ?? {};
    const summary = summarizeLaunch(
      current,
      inputs,
      cohorts.find((c) => c.surface_id === b.surface_id),
    );
    const prev = previous.filter((t) => ids.has(t.campaign_id));
    const previousK = prev.length ? summarizeLaunch(prev, inputs).metrics.viralKFactor : null;
    const campaigns = rankLaunchCampaigns(current, b.tracking);
    const share =
      summary.metrics.weeklySignups > 0
        ? Number(((100 * summary.reportedSignups) / summary.metrics.weeklySignups).toFixed(1))
        : null;
    return { blueprint: b, summary, inputs, share, previousK, campaigns, observed: current.length > 0 };
  });
}
export type LaunchReading = Awaited<ReturnType<typeof launches>>[number];

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
export function weeklyReport(r: LaunchReading) {
  const { blueprint: b, summary, share, previousK, campaigns, observed } = r;
  const { diagnosis: d, metrics: m } = summary;
  const link = "/launch?blueprintId=" + b.id;
  const verdict = observed ? d.verdict : b.bottleneck_verdict;
  const warning = observed
    ? d.stopAction
    : "No attribution events this week. Check tracking before increasing spend.";
  const parts = [cleanGrowthText(b.title), verdict.replaceAll("_", " "), warning];
  if (observed) {
    if (m.effectiveCacUsd != null) parts.push(dollars.format(m.effectiveCacUsd) + " per paid customer");
    if (share != null) parts.push(share + "% self-reported discovery");
    if (m.viralKFactor != null)
      parts.push(
        "Viral K " +
          m.viralKFactor +
          (previousK == null ? " (prior week unavailable)" : " vs " + previousK + " last week"),
      );
    if (campaigns.length)
      parts.push(
        "Campaigns by CAC, lowest first",
        ...campaigns.map((c) => c.name + (c.hook ? " (" + c.hook + ")" : "") + " " + dollars.format(c.cac)),
      );
  }
  const text = parts.join(" · ");
  const evidence = cite("calc", "gtm_launch_blueprint", b.id, link, text);
  return {
    evidence,
    item: { text, href: link, evidence_id: evidence.citationId },
    entry: {
      id: b.id,
      title: cleanGrowthText(b.title),
      verdict,
      observed,
      warning,
      action: observed
        ? d.nextWeekPriorityAction
        : "Connect a campaign to capture visits, signups and payments.",
      status: b.status,
      cac: m.effectiveCacUsd,
      share,
      k: m.viralKFactor,
      previousK,
      campaigns,
      product: b.product_weight_pct,
    },
  };
}
