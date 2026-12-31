import { expect, it } from "vitest";
import { capture, surfaceFilter } from "./context";

const id = "cfc1e5d2-4b11-4601-9cd5-274ea57ed24d";
it("resolves the product surface selected in the overview drawer", () => {
  const params = new URLSearchParams({ drawer: "surface:team-setup", pin: "region:us", q: "severity:high" });
  expect(capture("/overview", params).pql_query).toBe(
    "(region:us AND (severity:high)) AND surface:team-setup",
  );
  expect(capture("/overview", params, [{ slug: "team-setup", id }])).toMatchObject({
    surface_id: id,
    pql_query: "region:us AND (severity:high)",
  });
});
it("sends only valid database keys in context fields", () => {
  expect(capture("/rules/" + id, new URLSearchParams()).check_rule_id).toBe(id);
  expect(capture("/rules/new", new URLSearchParams({ drawer: "signal:missing" }))).toMatchObject({
    check_rule_id: undefined,
    signal_ids: [],
  });
  expect(capture("/signals", new URLSearchParams({ drawer: "signal:" + id })).signal_ids).toEqual([id]);
});
it("preserves surface and competitor aliases in shared links", () => {
  const surfaces = [{ slug: "checkout-billing", id }];
  expect(
    surfaceFilter(new URLSearchParams({ pin: "surface:checkout-billing", q: "status:committed" }), surfaces),
  ).toBe(id);
  expect(
    surfaceFilter(new URLSearchParams({ q: 'surface:"checkout-billing" AND lno:leverage' }), surfaces),
  ).toBe(id);
  expect(
    surfaceFilter(new URLSearchParams({ q: "surface:checkout-billing OR surface:settings" }), surfaces),
  ).toBe("");
  expect(capture("/competitors", new URLSearchParams({ drawer: "diff:" + id })).competitor_diff_id).toBe(id);
  expect(capture("/briefing", new URLSearchParams({ thread_id: id })).briefing_period).toBe(id);
});
it("uses valid market, pivot and launch IDs for the selected record", () => {
  for (const [screen, key, field] of [
    ["radar", "opportunityId", "market_opportunity_id"],
    ["pivot", "analysisId", "pivot_analysis_id"],
    ["launch", "blueprintId", "gtm_launch_blueprint_id"],
  ] as const) {
    expect(capture("/" + screen, new URLSearchParams({ [key]: id }))[field]).toBe(id);
    expect(capture("/" + screen, new URLSearchParams({ [key]: "untrusted" }))[field]).toBeUndefined();
  }
});

it("preserves the source for an unsaved launch draft", () => {
  for (const [target, field] of [
    ["strategic_bet", "bet_id"],
    ["pivot_analysis", "pivot_analysis_id"],
    ["market_opportunity", "market_opportunity_id"],
  ] as const) {
    const params = new URLSearchParams({ new: target, targetId: id });
    expect(capture("/launch", params)[field]).toBe(id);
    expect(capture("/overview", params)[field]).toBeUndefined();
  }
});
