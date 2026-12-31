import { describe, it, expect } from "vitest";
import {
  computeBuildVsDistributionSplit as split,
  calculateClipFarmingEconomics as calculate,
  clipInput,
  generateGtmLaunchBlueprint,
  reviewClip,
  opsProgress,
  primaryMotions,
  diagnoseLaunchBottleneck as diagnose,
  summarizeLaunch,
  type CampaignRollup,
} from "./launch";

describe("Launch plan", () => {
  it.each([
    ["consumer mobile", 20],
    ["Creator", 30],
    ["SMB", 40],
    ["PLG", 45],
    ["mid market B2B", 50],
    ["developer tools", 65],
    ["security", 75],
  ] as const)("allocates effort for %s", (category, productWeightPct) => {
    expect(split({ category })).toEqual({ productWeightPct, distributionWeightPct: 100 - productWeightPct });
  });
  it("clamps compounded modifiers and falls back to sales motion in unknown categories", () => {
    expect(
      split({
        category: "consumer",
        categorySaturationLevel: "hyper_commoditized",
        hasOrganicVisualOrShareableOutput: true,
      }).productWeightPct,
    ).toBe(15);
    expect(split({ category: "security", categorySaturationLevel: "blue_ocean" }).productWeightPct).toBe(80);
    expect(split({ category: "custom", estimatedAcvUsd: 25000 }).productWeightPct).toBe(55);
    expect(split({ category: "custom", estimatedAcvUsd: 360 }).productWeightPct).toBe(25);
    expect(
      split({ category: "Observability", hasOrganicVisualOrShareableOutput: true }).distributionWeightPct,
    ).toBe(40);
  });
  it("preserves zero and falls back safely for omitted promotion estimates", () => {
    const plan = generateGtmLaunchBlueprint({ arpu_monthly_usd: undefined, gross_margin_pct: 0 });
    expect(plan.arpu_monthly_usd).toBe(29);
    expect(plan.economics.grossMarginArpuMonthlyUsd).toBe(0);
    expect(plan.channel_plans_json[0]?.targetCacUsd).toBe(0);
  });
  it("keeps each motion once, preserves the budget and covers all launch gates", () => {
    const plan = generateGtmLaunchBlueprint({
      category: "creator",
      preferred_motions: ["founder_build_in_public", "founder_build_in_public"],
      monthly_gtm_budget_usd: 321,
    });
    expect(plan.primary_gtm_motion).toBe("founder_build_in_public");
    expect(plan.channel_plans_json.map((c) => c.motion).sort()).toEqual([...primaryMotions].sort());
    expect(plan.channel_plans_json.reduce((n, c) => n + c.monthlyBudgetUsd, 0)).toBe(321);
    const items = plan.non_code_ops_checklist_json;
    expect(new Set(items.map((i) => i.category)).size).toBe(6);
    expect(opsProgress(items)).toEqual({ total: 18, done: 0, blockers: 12 });
    items[0]!.status = "done";
    items[1]!.status = "not_applicable";
    expect(opsProgress(items)).toEqual({ total: 17, done: 1, blockers: 10 });
    const range = plan.launch_timeline_json.flatMap(({ offsetDays, endDays }) =>
      Array.from({ length: endDays - offsetDays + 1 }, (_, i) => i + offsetDays),
    );
    expect(range).toEqual(Array.from({ length: 61 }, (_, i) => i - 30));
  });
});

describe("Clip studio", () => {
  const model = clipInput({
    monthly_gtm_budget_usd: 3000,
    arpu_monthly_usd: 19,
    gross_margin_pct: 68,
    viral_k_factor: 0.2,
  });
  it("separates clicks, paid customers, referral lift and gross profit", () => {
    expect(calculate(model)).toMatchObject({
      totalProjectedViews: 1500000,
      requiredClipsPerMonth: 125,
      requiredClipsPerDay: 4.2,
      totalAttributedVisits: 15600,
      projectedSignups: 3432,
      directPaidCustomers: 274,
      totalPaidCustomersWithViral: 342,
      effectiveCacUsd: 8.77,
      grossMarginArpuMonthlyUsd: 12.92,
      cacPaybackMonths: 0.68,
      unitEconomicsVerdict: "scale_aggressively",
    });
  });
  it("avoids recommending growth when retainers exhaust the budget", () => {
    const result = calculate({
      ...model,
      creatorRetainerTotalUsd: 3000,
      grossMarginPct: 48,
      viralKFactor: 1,
    });
    expect(result).toMatchObject({
      totalProjectedViews: 0,
      effectiveCacUsd: Infinity,
      viralAmplifierFactor: 20,
      unitEconomicsVerdict: "unprofitable_do_not_scale",
    });
    expect(result.guardrailAlerts).toHaveLength(3);
  });
  it("requires proof, disclosure, cleared rights, region, engagement and warm-up before estimating a capped bounty", () => {
    const evidence = {
      views: 5000,
      likes: 75,
      tierOnePct: 60,
      verified: true,
      original: true,
      disclosed: true,
      accountWarmupDays: 5,
      bounty: 2,
      cap: 750,
    };
    expect(reviewClip(evidence)).toEqual({ eligible: true, reasons: [], bountyUsd: 10 });
    for (const failure of [
      { views: 4999 },
      { likes: 74 },
      { likes: 6000 },
      { tierOnePct: 101 },
      { bounty: Number.NaN },
      { tierOnePct: 59 },
      { verified: false },
      { original: false },
      { disclosed: false },
      { accountWarmupDays: 4 },
      { bounty: 4 },
      { cap: 1600 },
    ]) {
      expect(reviewClip({ ...evidence, ...failure })).toMatchObject({ eligible: false, bountyUsd: 0 });
    }
    expect(reviewClip({ ...evidence, views: 1000000, likes: 16000 }).bountyUsd).toBe(750);
  });
});

describe("Weekly diagnosis", () => {
  const metrics = {
    weeklyImpressions: 10000,
    weeklyLandingVisits: 650,
    weeklySignups: 100,
    landingToSignupPct: 15,
    signupToAhaPct: 25,
    paywallToPaidPct: 6,
    d30RetentionPct: 32,
    m3CohortRetentionPct: 38,
    effectiveCacUsd: 35,
    grossMarginLtvUsd: 120,
    viralKFactor: 0.05,
    activeClipsOrAssetsWeekly: 3,
  };
  it("checks leaks in funnel order and identifies limited reach only when economics support it", () => {
    expect(diagnose({ ...metrics, landingToSignupPct: 2, signupToAhaPct: 9 }).primaryLeakStage).toBe(
      "landing_copy",
    );
    expect(diagnose({ ...metrics, signupToAhaPct: 9 }).primaryLeakStage).toBe("onboarding_activation");
    expect(diagnose({ ...metrics, paywallToPaidPct: 0 }).primaryLeakStage).toBe("paywall_pricing");
    expect(diagnose({ ...metrics, d30RetentionPct: 14 }).primaryLeakStage).toBe("core_retention");
    expect(diagnose({ ...metrics, weeklySignups: 85 }).verdict).toBe("distribution_bottleneck");
    expect(diagnose({ ...metrics, weeklySignups: 85, effectiveCacUsd: null }).verdict).toBe(
      "balanced_scaling",
    );
    expect(diagnose(metrics).verdict).toBe("balanced_scaling");
    expect(summarizeLaunch([]).diagnosis.verdict).toBe("pre_launch");
  });
  it("aggregates actual counts before calculating rates and preserves missing spend versus a measured zero", () => {
    const sample: CampaignRollup = {
      campaign_id: "a",
      channel_type: "paid_performance",
      utm_campaign: "x",
      impressions: 100,
      clicks: 10,
      total_spend_usd: 70,
      landing_visits: 10,
      signups: 10,
      hdyhau_signups: 2,
      activated_users: 1,
      paywall_views: 0,
      paid_conversions: 1,
      attributed_arr_usd: 100,
      effective_cac_usd: 70,
      viral_k_factor: null,
      active_assets: 5,
      metric_events: 1,
      funnel_events: 10,
      referral_events: 0,
      spend_events: 1,
      impression_events: 1,
      click_events: 1,
    };
    const other = {
      ...sample,
      campaign_id: "b",
      total_spend_usd: 30,
      paid_conversions: 4,
      landing_visits: 990,
      signups: 90,
      activated_users: 8,
    };
    expect(summarizeLaunch([sample, other]).metrics).toMatchObject({
      effectiveCacUsd: 20,
      landingToSignupPct: 10,
      signupToAhaPct: 9,
      paywallToPaidPct: null,
    });
    expect(
      summarizeLaunch([{ ...other, total_spend_usd: 0, spend_events: 0 }]).metrics.effectiveCacUsd,
    ).toBeNull();
    expect(summarizeLaunch([{ ...other, total_spend_usd: 0 }]).metrics.effectiveCacUsd).toBe(0);
  });
});
