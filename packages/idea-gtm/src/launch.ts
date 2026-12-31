// Shared between the Launch workspace, the GTM tool and the server. These
// calculations use money in USD, rates in percent and viral K as a ratio.
export const primaryMotions = [
  "clip_farming_ugc",
  "paid_performance",
  "plg_viral_loop",
  "devrel_oss_clg",
  "founder_build_in_public",
  "programmatic_seo_geo",
  "outbound_enterprise",
] as const;
export type PrimaryGtmMotion = (typeof primaryMotions)[number];
export const targetTypes = ["market_opportunity", "strategic_bet", "pivot_analysis"] as const;
export const saturationLevels = [
  "blue_ocean",
  "fragmented_legacy",
  "crowded_vc",
  "hyper_commoditized",
] as const;
export const campaignStates = ["planned", "active", "paused", "completed", "killed"] as const;
export const blueprintStates = [
  "draft",
  "ready_to_launch",
  "active_launch",
  "scaling",
  "paused",
  "archived",
] as const;
export const itemStates = ["todo", "in_progress", "done", "not_applicable"] as const;
export const hookNames = {
  visual_before_after_shock: "Before and after",
  contrarian_industry_callout: "Challenge an assumption",
  pov_relatable_pain_skit: "First-person friction",
  live_speedrun_benchmark: "Timed comparison",
  hidden_tool_discovery_ugc: "Creator discovery",
  comment_reply_controversy_loop: "Reply with proof",
};
export const hookScripts: Record<keyof typeof hookNames, string> = {
  visual_before_after_shock:
    "In the opening two seconds, cut from the manual workflow to its finished result. Show the time saved.",
  contrarian_industry_callout:
    "Name one avoidable cost. Put the old and new invoices on screen with dates and scope.",
  pov_relatable_pain_skit:
    "Film a 12–20 second over-the-shoulder shot of the exact moment a workflow stalls, then show the fix.",
  live_speedrun_benchmark:
    "Run both methods against the same input with a visible timer. Finish within 28 seconds.",
  hidden_tool_discovery_ugc:
    "Disclose sponsorship up front with #ad or #partner. Show the actual setup and one real result.",
  comment_reply_controversy_loop:
    "Pin a skeptical question and answer it with a 15-second live recording of that edge case.",
};
export const channelName: Record<PrimaryGtmMotion, string> = {
  clip_farming_ugc: "Clips & creators",
  paid_performance: "Paid acquisition",
  plg_viral_loop: "Product referrals",
  devrel_oss_clg: "Developer relations",
  founder_build_in_public: "Founder updates",
  programmatic_seo_geo: "Organic search",
  outbound_enterprise: "Enterprise outreach",
};
export const categoryNames = {
  consumer: "Consumer & mobile",
  prosumer: "Creator tools",
  smb: "Small business",
  plg: "Team collaboration",
  b2b: "Mid-market B2B",
  devtool: "Developer tools",
  security: "Deep tech & security",
};
const categoryDefaults: Record<keyof typeof categoryNames, [number, PrimaryGtmMotion]> = {
  consumer: [20, "clip_farming_ugc"],
  prosumer: [30, "clip_farming_ugc"],
  smb: [40, "paid_performance"],
  plg: [45, "plg_viral_loop"],
  b2b: [50, "outbound_enterprise"],
  devtool: [65, "devrel_oss_clg"],
  security: [75, "outbound_enterprise"],
};
export function launchCategory(category: string): keyof typeof categoryNames | null {
  const c = category.toLowerCase();
  if (/consumer|mobile|social|dating|fitness|photo|video|habit|lifestyle/.test(c)) return "consumer";
  if (/creator|prosumer|solopreneur|indie|content|clip|editing/.test(c)) return "prosumer";
  if (/smb|small business|local|e.?commerce|shopify|agency|vertical/.test(c)) return "smb";
  if (/security|compliance|deep[- _]?tech|biotech|enterprise[- _]core/.test(c)) return "security";
  if (/devtool|developer|infra|observability|database|\boss\b|open[- _]?source|sdk|\bapi\b/.test(c))
    return "devtool";
  if (/b2b|mid.?market/.test(c)) return "b2b";
  if (/plg|team|collaboration|productivity/.test(c)) return "plg";
  return null;
}
export function computeBuildVsDistributionSplit(input: {
  category: string;
  estimatedAcvUsd?: number;
  categorySaturationLevel?: (typeof saturationLevels)[number];
  hasOrganicVisualOrShareableOutput?: boolean;
  requiresEnterpriseFieldSalesForFirst100?: boolean;
}) {
  const key = launchCategory(input.category);
  let weight = key
    ? categoryDefaults[key][0]
    : (input.estimatedAcvUsd ?? 0) >= 25000 || input.requiresEnterpriseFieldSalesForFirst100
      ? 55
      : (input.estimatedAcvUsd ?? 500) <= 360
        ? 25
        : 45;
  if (input.categorySaturationLevel === "hyper_commoditized") weight -= 10;
  if (input.categorySaturationLevel === "blue_ocean") weight += 5;
  if (input.hasOrganicVisualOrShareableOutput) weight -= 5;
  const productWeightPct = Math.min(80, Math.max(15, weight));
  return { productWeightPct, distributionWeightPct: 100 - productWeightPct };
}
const fixed = (n: number) => Number(n.toFixed(2));
export interface ClipFarmingEconomicsInput {
  monthlyBudgetUsd: number;
  bountyUsdPer1kViews: number;
  creatorRetainerTotalUsd: number;
  avgViewsPerClip: number;
  directLinkCtrPct: number;
  darkSocialMultiplier: number;
  landingToSignupPct: number;
  signupToPaidPct: number;
  arpuMonthlyUsd: number;
  grossMarginPct: number;
  monthlyLogoChurnPct: number;
  viralKFactor: number;
}
export function calculateClipFarmingEconomics(input: ClipFarmingEconomicsInput) {
  const variable = Math.max(0, input.monthlyBudgetUsd - input.creatorRetainerTotalUsd);
  const totalProjectedViews =
    input.bountyUsdPer1kViews > 0 ? Math.floor((variable / input.bountyUsdPer1kViews) * 1000) : 0;
  const requiredClipsPerMonth =
    input.avgViewsPerClip > 0 ? Math.ceil(totalProjectedViews / input.avgViewsPerClip) : 0;
  const requiredClipsPerDay = Number((requiredClipsPerMonth / 30).toFixed(1));
  const effectiveBlendedCpmUsd =
    totalProjectedViews > 0 ? fixed((input.monthlyBudgetUsd / totalProjectedViews) * 1000) : 0;
  const totalAttributedVisits = Math.floor(
    totalProjectedViews * (input.directLinkCtrPct / 100) * Math.max(1, input.darkSocialMultiplier),
  );
  const projectedSignups = Math.floor(totalAttributedVisits * (input.landingToSignupPct / 100));
  const directPaidCustomers = Math.floor(projectedSignups * (input.signupToPaidPct / 100));
  const viralAmplifierFactor = fixed(1 / (1 - Math.min(0.95, Math.max(0, input.viralKFactor))));
  const totalPaidCustomersWithViral = Math.floor(directPaidCustomers * viralAmplifierFactor);
  const effectiveCacUsd = totalPaidCustomersWithViral
    ? fixed(input.monthlyBudgetUsd / totalPaidCustomersWithViral)
    : Infinity;
  const grossMarginArpuMonthlyUsd = fixed(input.arpuMonthlyUsd * (input.grossMarginPct / 100));
  const grossMarginLtvUsd = fixed(
    grossMarginArpuMonthlyUsd * (input.monthlyLogoChurnPct > 0 ? 100 / input.monthlyLogoChurnPct : 36),
  );
  const ltvToCacRatio =
    Number.isFinite(effectiveCacUsd) && effectiveCacUsd > 0 ? fixed(grossMarginLtvUsd / effectiveCacUsd) : 0;
  const cacPaybackMonths =
    Number.isFinite(effectiveCacUsd) && grossMarginArpuMonthlyUsd > 0
      ? fixed(effectiveCacUsd / grossMarginArpuMonthlyUsd)
      : Infinity;
  const projectedNewMrrUsd = fixed(totalPaidCustomersWithViral * input.arpuMonthlyUsd);
  const guardrailAlerts: string[] = [];
  if (input.grossMarginPct < 55) guardrailAlerts.push("Gross margin is below 55%. Review variable costs.");
  if (cacPaybackMonths > 6)
    guardrailAlerts.push(
      Number.isFinite(cacPaybackMonths)
        ? "Payback exceeds six months. Improve paid conversion before adding creators."
        : "The model needs paying customers and positive margin to recover acquisition costs.",
    );
  if (ltvToCacRatio < 3)
    guardrailAlerts.push("Lifetime gross profit is under 3× acquisition cost. Hold the budget.");
  const unitEconomicsVerdict =
    ltvToCacRatio >= 3 && cacPaybackMonths <= 4 && input.grossMarginPct >= 55
      ? ("scale_aggressively" as const)
      : ltvToCacRatio >= 1.8 && cacPaybackMonths <= 9
        ? ("viable_optimize_funnel" as const)
        : ("unprofitable_do_not_scale" as const);
  return {
    evidenceKind: "deterministic_computation" as const,
    totalProjectedViews,
    requiredClipsPerMonth,
    requiredClipsPerDay,
    effectiveBlendedCpmUsd,
    totalAttributedVisits,
    projectedSignups,
    directPaidCustomers,
    viralAmplifierFactor,
    totalPaidCustomersWithViral,
    effectiveCacUsd,
    grossMarginArpuMonthlyUsd,
    grossMarginLtvUsd,
    ltvToCacRatio,
    cacPaybackMonths,
    projectedNewMrrUsd,
    unitEconomicsVerdict,
    guardrailAlerts,
  };
}
export type ClipFarmingEconomicsOutput = ReturnType<typeof calculateClipFarmingEconomics>;

// A review result is never a payout request. Evidence needs human verification.
export interface ClipReview {
  views: number;
  likes: number;
  tierOnePct: number;
  verified: boolean;
  disclosed: boolean;
  original: boolean;
  accountWarmupDays: number;
  bounty: number;
  cap: number;
}
export function reviewClip(input: ClipReview) {
  const reasons: string[] = [];
  if (
    ![input.views, input.likes, input.accountWarmupDays].every(Number.isSafeInteger) ||
    input.likes > input.views ||
    ![input.tierOnePct, input.bounty, input.cap].every(Number.isFinite) ||
    input.tierOnePct > 100
  )
    reasons.push("Check the counts, region share and payout terms.");
  if (input.views < 5000) reasons.push("Reach 5,000 views.");
  if (input.tierOnePct < 60) reasons.push("Verify at least 60% of views in the target regions.");
  if (input.likes < input.views * 0.015) reasons.push("Likes must reach 1.5% of views.");
  if (!input.verified) reasons.push("Check analytics and comments for artificial activity.");
  if (!input.disclosed) reasons.push("Verify the sponsorship disclosure.");
  if (!input.original) reasons.push("Use an original edit with cleared rights and no reposted watermark.");
  if (input.accountWarmupDays < 5) reasons.push("Complete a 5–7 day account warm-up.");
  if (input.bounty < 1 || input.bounty > 3 || input.cap < 500 || input.cap > 1500)
    reasons.push("Use a $1–$3 rate and a $500–$1,500 cap.");
  return {
    reasons,
    eligible: !reasons.length,
    bountyUsd: reasons.length ? 0 : fixed(Math.min(input.cap, (input.bounty * input.views) / 1000)),
  };
}
export const BOTTLENECK_VERDICTS = [
  "product_bottleneck",
  "distribution_bottleneck",
  "balanced_scaling",
  "pre_launch",
] as const;
export type BottleneckVerdict = (typeof BOTTLENECK_VERDICTS)[number];
export interface LaunchFunnelMetrics {
  weeklyImpressions: number;
  weeklyLandingVisits: number;
  weeklySignups: number;
  landingToSignupPct: number;
  signupToAhaPct: number;
  paywallToPaidPct: number | null;
  d30RetentionPct: number | null;
  m3CohortRetentionPct: number | null;
  effectiveCacUsd: number | null;
  grossMarginLtvUsd: number;
  viralKFactor: number | null;
  activeClipsOrAssetsWeekly: number;
}
export type Diagnosis = {
  verdict: BottleneckVerdict;
  headline: string;
  stopAction: string;
  nextWeekPriorityAction: string;
  primaryLeakStage:
    | "top_of_funnel"
    | "landing_copy"
    | "onboarding_activation"
    | "paywall_pricing"
    | "core_retention"
    | "none";
};
export function diagnoseLaunchBottleneck(m: LaunchFunnelMetrics): Diagnosis {
  const product = (
    primaryLeakStage: Diagnosis["primaryLeakStage"],
    headline: string,
    nextWeekPriorityAction: string,
  ): Diagnosis => ({
    verdict: "product_bottleneck",
    primaryLeakStage,
    headline,
    stopAction: "Pause paid traffic and new creator bounties.",
    nextWeekPriorityAction,
  });
  const pre = (headline: string): Diagnosis => ({
    verdict: "pre_launch",
    headline,
    primaryLeakStage: "top_of_funnel",
    stopAction: "Hold spend until the funnel is measurable.",
    nextWeekPriorityAction: "Finish launch checks and publish a first test campaign.",
  });
  if (m.weeklyLandingVisits < 100 && m.weeklySignups < 15 && m.activeClipsOrAssetsWeekly < 3)
    return pre("Collect a full week of traffic");
  if (m.weeklyLandingVisits >= 500 || m.weeklySignups >= 50) {
    if (m.weeklyLandingVisits > 0 && m.landingToSignupPct < 3)
      return product(
        "landing_copy",
        "Improve signup conversion",
        "Match the landing page to the promise in your top campaign.",
      );
    if (m.weeklySignups > 0 && m.signupToAhaPct < 20)
      return product(
        "onboarding_activation",
        "Fix onboarding before increasing spend",
        "Trace the first step people abandon and test a shorter path to activation.",
      );
    if (m.paywallToPaidPct !== null && m.paywallToPaidPct < 4)
      return product(
        "paywall_pricing",
        "Fix conversion at the paywall",
        "Test showing prices just after the first successful task.",
      );
    if (m.d30RetentionPct !== null && m.d30RetentionPct < 15)
      return product(
        "core_retention",
        "Investigate first-month churn",
        "Compare returning cohorts in Pivot Studio.",
      );
  }
  const healthy =
    m.effectiveCacUsd !== null && (m.effectiveCacUsd === 0 || m.grossMarginLtvUsd / m.effectiveCacUsd >= 3);
  const returns = (m.d30RetentionPct ?? 0) >= 30 || (m.m3CohortRetentionPct ?? 0) >= 35;
  if (m.signupToAhaPct >= 25 && returns && healthy && m.weeklySignups < 100)
    return {
      verdict: "distribution_bottleneck",
      primaryLeakStage: "top_of_funnel",
      headline: "Find more people like your retained customers",
      stopAction: "Hold new features for two weeks.",
      nextWeekPriorityAction: "Test three variations of your strongest campaign with the same audience.",
    };
  if (!m.weeklyLandingVisits && !m.weeklySignups) return pre("Connect signup and activation events");
  return {
    verdict: "balanced_scaling",
    primaryLeakStage: "none",
    headline: "Watch conversion as reach grows",
    stopAction: healthy
      ? "Keep acquisition costs under a third of lifetime gross profit."
      : "Hold the budget until payback improves.",
    nextWeekPriorityAction: "Compare campaigns on acquisition cost and monitor first-month retention.",
  };
}

export type TargetType = (typeof targetTypes)[number];
export type LaunchInput = {
  target_entity_type?: TargetType;
  target_entity_id?: string;
  title?: string;
  category?: string;
  monthly_gtm_budget_usd?: number;
  preferred_motions?: readonly PrimaryGtmMotion[];
  arpu_monthly_usd?: number;
  gross_margin_pct?: number;
  monthly_churn_pct?: number;
  dark_social_multiplier?: number;
  viral_k_factor?: number;
  category_saturation_level?: (typeof saturationLevels)[number];
  shareable_output?: boolean;
  launch_target_date?: string | null;
  bounty_usd_per_1k_views?: number;
  creator_retainer_usd?: number;
  avg_views_per_clip?: number;
  direct_link_ctr_pct?: number;
  landing_to_signup_pct?: number;
  signup_to_paid_pct?: number;
};
export const defaultLaunchInputs = {
  category: "plg",
  monthly_gtm_budget_usd: 0,
  arpu_monthly_usd: 29,
  gross_margin_pct: 72,
  monthly_churn_pct: 8,
  dark_social_multiplier: 1.6,
  viral_k_factor: 0,
  category_saturation_level: "fragmented_legacy",
  shareable_output: false,
  bounty_usd_per_1k_views: 2,
  creator_retainer_usd: 0,
  avg_views_per_clip: 12000,
  direct_link_ctr_pct: 0.65,
  landing_to_signup_pct: 22,
  signup_to_paid_pct: 8,
} as const;
// Promotion may explicitly pass undefined for missing estimates. Preserve a
// measured zero while falling back to assumptions for missing values only.
function withEstimates(input: LaunchInput) {
  const provided: LaunchInput = Object.fromEntries(
    Object.entries(input).filter(([, value]) => value !== undefined),
  );
  return { ...defaultLaunchInputs, ...provided };
}
export const clipInput = (input: LaunchInput): ClipFarmingEconomicsInput => {
  const c = withEstimates(input);
  return {
    monthlyBudgetUsd: c.monthly_gtm_budget_usd,
    bountyUsdPer1kViews: c.bounty_usd_per_1k_views,
    creatorRetainerTotalUsd: c.creator_retainer_usd,
    avgViewsPerClip: c.avg_views_per_clip,
    directLinkCtrPct: c.direct_link_ctr_pct,
    darkSocialMultiplier: c.dark_social_multiplier,
    landingToSignupPct: c.landing_to_signup_pct,
    signupToPaidPct: c.signup_to_paid_pct,
    arpuMonthlyUsd: c.arpu_monthly_usd,
    grossMarginPct: c.gross_margin_pct,
    monthlyLogoChurnPct: c.monthly_churn_pct,
    viralKFactor: c.viral_k_factor,
  };
};
const plays: Record<PrimaryGtmMotion, [string, string, string[]]> = {
  clip_farming_ugc: [
    "Test 2–3 daily clips for 14 days. Scale to 5–15 daily only after two distinct hooks each pass 25,000 organic views.",
    "Creator lead",
    Object.values(hookNames),
  ],
  paid_performance: [
    "Test 10–25 creatives each week. Pause if spend hits twice the target cost with no paid customers or if 72-hour acquisition cost exceeds 135% of target.",
    "Paid media buyer",
    [
      "Reuse approved organic demos",
      "Test captions against 30% three-second hold",
      "Aim for 1.5% outbound click-through",
    ],
  ],
  plg_viral_loop: [
    "Measure shares per customer and referred signups weekly. Attribute every shared artifact with a referral link.",
    "Product engineer",
    ["Share a read-only example", "Add a remix link", "Offer equal credits to both teams"],
  ],
  devrel_oss_clg: [
    "Publish a reproducible benchmark and answer technical questions for the first six hours. Measure installs and upgrades separately.",
    "Developer advocate",
    ["Show HN sandbox", "Three-command setup", "Silent 30-second terminal demo"],
  ],
  founder_build_in_public: [
    "Share three specific changes per week for the month before launch. Invite waitlist readers into private beta.",
    "Founder",
    ["A customer workflow", "One architecture trade-off", "A retention update"],
  ],
  programmatic_seo_geo: [
    "Publish one useful comparison per week. Track search, citation and trial conversions separately.",
    "Technical writer",
    ["Original benchmark data", "Public calculators", "Structured comparison tables and llms.txt"],
  ],
  outbound_enterprise: [
    "Research 25 qualified buyers a day. Follow a 15-minute discovery call with a paid 30-day pilot proposal.",
    "Founder",
    ["Pricing change", "Repeated manual operations", "Opt-in self-hosting interest"],
  ],
};
const checks = [
  [
    "billing_stripe",
    "Billing & tax",
    [
      "Set prices, tax regions and refund terms",
      "Verify checkout and signed payment webhooks",
      "Test failed payments, retries and self-service cancellation",
    ],
  ],
  [
    "legal_privacy_gdpr",
    "Privacy & disclosures",
    [
      "Review terms, privacy and processing agreements",
      "Test consent, access and erasure",
      "Review creator disclosures, including #ad or #partner",
    ],
  ],
  [
    "email_onboarding_drip",
    "Lifecycle email",
    [
      "Verify sender domain and SPF, DKIM and DMARC",
      "Send welcome, day 2 reminder and day 5 example to a test user",
      "Test trial expiry on day 14 and day 30 follow-up",
    ],
  ],
  [
    "customer_support_ops",
    "Customer support",
    [
      "Route the support inbox to Signals",
      "Schedule launch coverage with a four-hour response target",
      "Publish service status and escalation procedures",
    ],
  ],
  [
    "community_ops",
    "Community & staffing",
    [
      "Open a channel for product feedback",
      "Prepare licensed source footage and five example scripts",
      "Set the 90-day contractor and staffing budget",
    ],
  ],
  [
    "creator_payout_ops",
    "Creator payments",
    [
      "Allow 5–7 days for account setup and genuine participation",
      "Verify campaign links and the post-signup attribution question",
      "Fund payouts and assign a weekly fraud review",
    ],
  ],
] as const;
const stages = [
  [
    -30,
    -15,
    "Recruit early adopters",
    "Invite 20 design partners and publish ten problem walkthroughs.",
    "Attribution and checkout work in a test account.",
  ],
  [
    -14,
    -7,
    "Validate the pitch",
    "Test 15 demos and preview them with ten reviewers.",
    "Audience feedback identifies two promising formats.",
  ],
  [
    -6,
    -1,
    "Run a rehearsal",
    "Check billing, attribution and alert delivery end to end.",
    "A test conversion appears in the campaign funnel.",
  ],
  [
    0,
    0,
    "Launch",
    "Publish the opening wave and staff support for 12 hours.",
    "The first visit, signup and payment are visible.",
  ],
  [
    1,
    14,
    "Locate the bottleneck",
    "Review the funnel each week and fix the biggest drop.",
    "The team owns one measurable experiment.",
  ],
  [
    15,
    30,
    "Decide what to scale",
    "Review day 30 retention, payback and referral lift.",
    "Record a scale, hold or pivot decision.",
  ],
] as const;
export type OpsItem = {
  category: string;
  group: string;
  title: string;
  ownerRole: string;
  blockingLaunch: boolean;
  status: (typeof itemStates)[number];
};
export type Milestone = {
  offsetDays: number;
  endDays: number;
  title: string;
  ownerRole: string;
  deliverable: string;
  doneCriteria: string;
  completed: boolean;
};
export function generateGtmLaunchBlueprint(input: LaunchInput) {
  const settings = withEstimates(input);
  const key = launchCategory(settings.category);
  const split = computeBuildVsDistributionSplit({
    category: settings.category,
    estimatedAcvUsd: settings.arpu_monthly_usd * 12,
    categorySaturationLevel: settings.category_saturation_level,
    hasOrganicVisualOrShareableOutput: settings.shareable_output,
  });
  const motions = Array.from(
    new Set([...(settings.preferred_motions ?? []), categoryDefaults[key ?? "plg"][1], ...primaryMotions]),
  );
  const primary = motions[0]!;
  const economics = calculateClipFarmingEconomics(clipInput(input));
  const plans = motions.map((motion, index) => {
    const [cadenceDescription, role, hookOrClipFormats] = plays[motion];
    const maxMonths = key === "consumer" || key === "prosumer" ? 3 : 12;
    return {
      motion,
      channelName: channelName[motion],
      cadenceDescription,
      hookOrClipFormats,
      requiredNonCodeRoles: [role],
      monthlyBudgetUsd: index === 0 ? settings.monthly_gtm_budget_usd : 0,
      targetCacUsd: fixed(
        Math.min(economics.grossMarginLtvUsd / 3, economics.grossMarginArpuMonthlyUsd * maxMonths),
      ),
      paybackCeilingMonths: maxMonths,
      ...(motion === "clip_farming_ugc"
        ? {
            creatorBountyPer1kViewsUsd: settings.bounty_usd_per_1k_views,
            accountWarmingOpsNotes:
              "Allow 5–7 days. Publish original edits with licensed material and a clear disclosure.",
          }
        : {}),
      ...(index === 0 ? { inputs: settings } : {}),
    };
  });
  const checklist: OpsItem[] = checks.flatMap(([category, group, items]) =>
    items.map((title) => ({
      category,
      group,
      title,
      ownerRole: category === "billing_stripe" || category === "legal_privacy_gdpr" ? "pm_cpo" : "gtm_growth",
      blockingLaunch:
        category === "creator_payout_ops"
          ? primary === "clip_farming_ugc"
          : category === "community_ops"
            ? ["clip_farming_ugc", "devrel_oss_clg"].includes(primary)
            : true,
      status: "todo" as const,
    })),
  );
  const timeline: Milestone[] = stages.map(([offsetDays, endDays, title, deliverable, doneCriteria]) => ({
    offsetDays,
    endDays,
    title,
    deliverable,
    doneCriteria,
    ownerRole: offsetDays === -6 ? "product_engineer" : offsetDays === 15 ? "pm_cpo" : "gtm_growth",
    completed: false,
  }));
  return {
    ...settings,
    title: input.title || "Launch plan",
    primary_gtm_motion: primary,
    product_weight_pct: split.productWeightPct,
    distribution_weight_pct: split.distributionWeightPct,
    channel_plans_json: plans,
    launch_timeline_json: timeline,
    non_code_ops_checklist_json: checklist,
    bottleneck_verdict: "pre_launch" as BottleneckVerdict,
    economics,
  };
}
export type GeneratedLaunch = ReturnType<typeof generateGtmLaunchBlueprint>;
export function opsProgress(items: OpsItem[]) {
  const required = items.filter((item) => item.status !== "not_applicable");
  const done = required.filter((item) => item.status === "done").length;
  return {
    done,
    total: required.length,
    blockers: required.filter((item) => item.blockingLaunch && item.status !== "done").length,
  };
}
export type CampaignDetails = {
  clipper_bounty_cpm_usd?: number;
  active_clippers_count?: number;
  top_hook_archetype?: keyof typeof hookNames;
  account_warmup_days?: number;
  clip_cap_usd?: number;
  pending_bounties_usd?: number | null;
};
export type LaunchCampaign = {
  id: string;
  blueprint_id: string;
  channel_type: PrimaryGtmMotion;
  campaign_name: string;
  utm_campaign: string;
  status: (typeof campaignStates)[number];
  budget_usd: number;
  spend_usd: number;
  clips_or_assets_shipped: number;
  metadata_json: CampaignDetails;
  impressions: number;
  clicks: number;
  signups: number;
  paid_conversions: number;
  attributed_arr_usd: number;
  effective_cac_usd: number | null;
  viral_k_factor: number | null;
  updated_at: string;
  last_synced_at: string | null;
};
export type LaunchSummary = {
  id: string;
  title: string;
  status: (typeof blueprintStates)[number];
  target_entity_id: string;
  target_entity_type: TargetType;
  surface_id: string | null;
  product_weight_pct: number;
  distribution_weight_pct: number;
  primary_gtm_motion: PrimaryGtmMotion;
  channel_plans_json: GeneratedLaunch["channel_plans_json"];
  launch_timeline_json: Milestone[];
  non_code_ops_checklist_json: OpsItem[];
  launch_target_date: string | null;
  updated_at: string;
  bottleneck_verdict: BottleneckVerdict;
};

export type CampaignRollup = {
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
  funnel_events: number;
  referral_events: number;
  spend_events: number;
  impression_events: number;
  click_events: number;
};
export const ratio = (part: number, total: number) => (total > 0 ? fixed((100 * part) / total) : null);
export function summarizeLaunch(
  rollups: readonly CampaignRollup[],
  inputs: LaunchInput = {},
  retention: { d30?: number | null; m3?: number | null } = {},
) {
  const sum = (field: keyof CampaignRollup) =>
    rollups.reduce((total, row) => total + Number(row[field] ?? 0), 0);
  const costs = calculateClipFarmingEconomics(clipInput(inputs));
  const paid = sum("paid_conversions"),
    signups = sum("signups"),
    activated = sum("activated_users"),
    visits = sum("landing_visits"),
    spend = fixed(sum("total_spend_usd"));
  const viral = rollups.filter((r) => r.viral_k_factor !== null);
  const metrics: LaunchFunnelMetrics = {
    weeklyImpressions: sum("impressions"),
    weeklyLandingVisits: visits,
    weeklySignups: signups,
    landingToSignupPct: ratio(signups, visits) ?? 0,
    signupToAhaPct: ratio(activated, signups) ?? 0,
    paywallToPaidPct: ratio(paid, sum("paywall_views")),
    d30RetentionPct: retention.d30 ?? null,
    m3CohortRetentionPct: retention.m3 ?? null,
    effectiveCacUsd:
      paid && rollups.every((r) => r.spend_events > 0 || !r.paid_conversions) ? fixed(spend / paid) : null,
    grossMarginLtvUsd: costs.grossMarginLtvUsd,
    viralKFactor: viral.length
      ? fixed(viral.reduce((n, r) => n + Number(r.viral_k_factor), 0) / viral.length)
      : null,
    activeClipsOrAssetsWeekly: sum("active_assets"),
  };
  return {
    metrics,
    diagnosis: diagnoseLaunchBottleneck(metrics),
    spend,
    paid,
    activated,
    clicks: sum("clicks"),
    reportedSignups: sum("hdyhau_signups"),
    arr: fixed(sum("attributed_arr_usd")),
    paybackMonths:
      metrics.effectiveCacUsd !== null && costs.grossMarginArpuMonthlyUsd > 0
        ? fixed(metrics.effectiveCacUsd / costs.grossMarginArpuMonthlyUsd)
        : null,
  };
}
export type ClipDay = {
  day: string;
  campaign_id: string;
  hook: string;
  views: number | null;
  qualified: number | null;
  assets: number | null;
  hold: number | null;
  installs: number | null;
  spend: number | null;
  clicks: number | null;
};
export type TrackedCampaign = LaunchCampaign & { weekly: CampaignRollup | null; history?: ClipDay[] };
export type TrackedBlueprint = LaunchSummary & {
  campaigns: TrackedCampaign[];
  telemetry: "live" | "unavailable" | "empty";
  summary: ReturnType<typeof summarizeLaunch>;
};
