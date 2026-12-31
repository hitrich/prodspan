import { expect, test } from "vitest";
import { biggestShortfall, launchGoal } from "./launch-guidance";

const totals = {
  landing_visits: 500,
  signups: 576,
  activated_users: 72,
  paywall_views: 0,
  paid_conversions: 0,
};

test("activation recommendations round up to whole customers at the measured volume", () => {
  expect(launchGoal("onboarding_activation", totals)).toMatchObject({ needed: 116, gap: 44, percent: 20 });
  expect(launchGoal("onboarding_activation", { ...totals, activated_users: 120 })?.gap).toBe(0);
});

test("review goes to the active campaign with the largest measured shortfall", () => {
  const weekly = { ...totals, funnel_events: 1 };
  const sample = { id: "clip", campaign_name: "Clip", status: "active", weekly } as const;
  const focus = biggestShortfall("onboarding_activation", [
    { ...sample, id: "uncounted", weekly: { ...weekly, funnel_events: 0 } },
    { ...sample, id: "paused", status: "paused" },
    { ...sample, id: "search", weekly: { ...weekly, signups: 125, activated_users: 10 } },
    { ...sample, weekly: { ...weekly, signups: 240, activated_users: 24 } },
  ]);
  expect(focus?.campaign.id).toBe("clip");
  expect(focus?.gap).toBe(24);
});

test("no paywall visits means no recommendation while a measured zero still has a target", () => {
  expect(launchGoal("paywall_pricing", totals)).toBeNull();
  expect(launchGoal("paywall_pricing", { ...totals, paywall_views: 101 })?.gap).toBe(5);
  expect(launchGoal("core_retention", totals)).toBeNull();
});
