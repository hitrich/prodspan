import { afterEach, describe, expect, it, vi } from "vitest";
import { generateGtmLaunchBlueprint, type LaunchSummary } from "@prodspan/idea-gtm/launch";
import {
  emptyBuild,
  goal,
  launchRequest,
  relatedPlan,
  rememberBuild,
  restoreBuild,
  type BuildDraft,
} from "./build-start-model";

const draft: BuildDraft = {
  ...emptyBuild,
  step: "Review",
  surface: "surface-a",
  bet: "bet-a",
  metric: "active_users",
  target: "10",
  launch: "Studio launch",
  category: "prosumer",
  channel: "founder_build_in_public",
  budget: "0",
};
function memory() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => items.set(key, value),
    removeItem: (key: string) => items.delete(key),
  };
}
afterEach(() => vi.unstubAllGlobals());

describe("Builder setup", () => {
  it("saves real outcome criteria and keeps a missing baseline distinct from zero", () => {
    expect(goal(draft)).toEqual({
      metric_slug: "active_users",
      direction: "higher_is_better",
      checkpoint_days: 30,
      target: 10,
    });
    expect(goal({ ...draft, baseline: "0" })).toMatchObject({ baseline: 0 });
    expect(goal({ ...draft, target: "0", metric: "friction_rate" })).toMatchObject({
      direction: "lower_is_better",
      target: 0,
    });
  });

  it("rejects unsupported measures, invalid checkpoints, fractional users and invalid percentages", () => {
    expect(goal({ ...draft, metric: "unknown" })).toBeUndefined();
    expect(goal({ ...draft, checkpoint: "14" })).toBeUndefined();
    expect(goal({ ...draft, target: "10.5" })).toBeUndefined();
    expect(goal({ ...draft, metric: "conversion_rate", target: "120" })).toBeUndefined();
    expect(goal({ ...draft, metric: "conversion_rate", baseline: "-1" })).toBeUndefined();
  });

  it("previews the requested primary channel with a relative timeline and explicit zero budget", () => {
    const input = launchRequest(draft);
    expect(input).toEqual({
      target_entity_type: "strategic_bet",
      target_entity_id: draft.bet,
      title: draft.launch,
      category: draft.category,
      preferred_motions: [draft.channel],
      monthly_gtm_budget_usd: 0,
      launch_target_date: null,
    });
    const preview = generateGtmLaunchBlueprint(input!);
    expect(preview.primary_gtm_motion).toBe(draft.channel);
    expect(preview.launch_timeline_json.some((milestone) => milestone.offsetDays === 0)).toBe(true);
    for (const invalid of [
      { day: "2020-01-01" },
      { day: "2099-02-30" },
      { budget: "" },
      { budget: "-1" },
      { channel: "" },
    ])
      expect(launchRequest({ ...draft, ...invalid })).toBeUndefined();
  });

  it("opens an existing launch for the same bet, excluding other source types or archived plans", () => {
    const match = {
      id: "launch",
      target_entity_id: draft.bet,
      target_entity_type: "strategic_bet",
      status: "draft",
    } as LaunchSummary;
    const archived = { ...match, status: "archived" as const };
    const pivot = { ...match, target_entity_type: "pivot_analysis" as const };
    expect(relatedPlan([archived, pivot, match], draft.bet)).toEqual(match);
    expect(relatedPlan([match], "another-bet")).toBeUndefined();
  });

  it("restores in-tab edits and does not copy private text or budget to persistent storage", () => {
    const persistent = memory();
    vi.stubGlobal("localStorage", persistent);
    vi.stubGlobal("sessionStorage", memory());
    const surfaces = [{ id: draft.surface }, { id: "surface-b" }];
    rememberBuild("here", draft);
    expect(restoreBuild("here", "", surfaces)).toEqual(draft);
    expect(restoreBuild("here", "surface-b", surfaces)).toEqual({ ...emptyBuild, surface: "surface-b" });
    expect(restoreBuild("elsewhere", "", surfaces)).toEqual(emptyBuild);
    expect(JSON.parse(persistent.getItem("here")!)).toEqual({ surface: draft.surface, bet: draft.bet });
    vi.stubGlobal("sessionStorage", memory());
    expect(restoreBuild("here", "", surfaces)).toEqual({
      ...emptyBuild,
      surface: draft.surface,
      bet: draft.bet,
    });
    rememberBuild("here");
    expect(restoreBuild("here", "", surfaces)).toEqual(emptyBuild);
  });
});
