import { replay, type Rule } from "@prodspan/query-lang";
import { expect, it } from "vitest";
import { groupLabel, rangeScale, readings, readingText, ruleUnit, trace } from "./rules-series";

it("uses bet and surface names in historical check groups and drops internal IDs", () => {
  const key = {
    bet_id: "a",
    surface_id: "b",
    metric: "conversion_rate",
    guardrail_key: "private",
    team_id: "missing",
  };
  expect(
    groupLabel(key, 1, { a: "Shorter checkout", b: "Billing" }, { conversion_rate: "Conversion rate" }),
  ).toBe("Shorter checkout · Billing · Conversion rate");
  expect(groupLabel({ surface_id: "unknown", guardrail_key: "hidden" }, 2, {}, {})).toBe("Group 2");
});

const rule: Rule = {
  rule_type: "threshold_ratio",
  pql_query: "",
  condition: { metric: "funnel_conversion_rate", comparator: "lt", critical_threshold: 65 },
  for_duration_sec: 0,
  keep_firing_for_sec: 0,
  on_no_data: "keep_last_state",
};
function history(values: (number | null)[]) {
  return replay(
    rule,
    values.map((value, i) => ({
      value,
      sample_count: value == null ? 0 : 3,
      timestamp: new Date(Date.UTC(2026, 11, 30, 20 + i)).toISOString(),
    })),
  ).series;
}

it("uses the real width of partial UTC days and leaves an empty day blank", () => {
  const samples = history([0, 80, null, 96, ...Array(24).fill(null), 10, 40]);
  expect(readings(samples, true)).toMatchObject([
    { start: 0, end: 4, value: 80, low: 0, high: 96 },
    { start: 4, end: 28, value: null, low: undefined, high: undefined },
    { start: 28, end: 30, value: 25, low: 10, high: 40 },
  ]);
  expect(readings(samples, false).map((p) => p.value)).toEqual(samples.map((p) => p.value));
});

it("splits traces on missing values and shows a solitary event", () => {
  const points = readings(history([2, 4, null, 7, null, 0, 1]), false);
  const result = trace(
    points,
    "value",
    (p) => p.start,
    (v) => v,
  );
  expect(result.line).toEqual("M0.000,2.000L1.000,4.000M5.000,0.000L6.000,1.000");
  expect(result.dots).toEqual("M3.000,7.000h0");
});

it("uses suitable labels, includes guides and keeps count ticks integral", () => {
  expect(rangeScale(history([70, 100]), [55], "%").ticks).toEqual([0, 25, 50, 75, 100]);
  const wide = rangeScale(history([-87, 112]), [140], "%");
  expect(wide.low).toBeLessThanOrEqual(-87);
  expect(wide.high).toBeGreaterThan(140);
  expect(rangeScale(history([0, 1]), [], "", true).ticks).toEqual([0, 1, 2, 3]);
  expect(ruleUnit(rule)).toEqual("%");
  expect(ruleUnit({ ...rule, condition: { metric: "p95_latency_ms" } })).toEqual("ms");
  expect(readingText(0, "%")).toBe("0%");
  expect(readingText(null, "%")).toBe("—");
});
