import type { CampaignRollup, TrackedBlueprint } from "@prodspan/idea-gtm/launch";

type Stage = TrackedBlueprint["summary"]["diagnosis"]["primaryLeakStage"];
type Counts = Pick<
  CampaignRollup,
  "landing_visits" | "signups" | "activated_users" | "paywall_views" | "paid_conversions"
>;

// Translate the launch diagnosis thresholds into whole outcomes at current traffic.
function goal(base: number, observed: number, percent: number, label: string, outcome: string) {
  if (base <= 0) return null;
  const needed = Math.ceil((base * percent) / 100);
  return {
    base,
    observed,
    percent,
    label: base === 1 ? label.slice(0, -1) : label,
    outcome: observed === 1 ? outcome.slice(0, -1) : outcome,
    needed,
    gap: Math.max(0, needed - observed),
  };
}
export function activationGoal(signups: number, activated: number, percent = 20) {
  return goal(signups, activated, percent, "signups", "activations");
}
export function launchGoal(stage: Stage, totals: Counts) {
  switch (stage) {
    case "landing_copy":
      return goal(totals.landing_visits, totals.signups, 3, "visits", "signups");
    case "onboarding_activation":
      return activationGoal(totals.signups, totals.activated_users);
    case "paywall_pricing":
      return goal(totals.paywall_views, totals.paid_conversions, 4, "paywall visits", "purchases");
    default:
      return null;
  }
}

type CampaignSample = Pick<TrackedBlueprint["campaigns"][number], "id" | "campaign_name" | "status"> & {
  weekly: (Counts & Pick<CampaignRollup, "funnel_events">) | null;
};

export function biggestShortfall(stage: Stage, campaigns: readonly CampaignSample[]) {
  let best: { campaign: CampaignSample; gap: number } | undefined;
  for (const campaign of campaigns) {
    if (!campaign.weekly?.funnel_events || campaign.status !== "active") continue;
    const goal = launchGoal(stage, campaign.weekly);
    if (goal && goal.gap > (best?.gap ?? 0)) best = { campaign, gap: goal.gap };
  }
  return best;
}
