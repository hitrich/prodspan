import { describe, expect, it } from "vitest";
import {
  astToPills,
  baseline,
  compilePql,
  exceedsGuardrail,
  heuristicPql,
  metricDirection,
  outcomeProgress,
  parsePql,
  pillsToPql,
  type Rule,
  replay,
} from "./index.js";

const ws = "01950000-0000-7000-8000-000000000001";
describe("PQL", () => {
  it.each([
    "type:distribution signal:gtm_campaign_metric attr.hook_archetype:live_speedrun_benchmark",
    "type:distribution signal:acquisition_funnel_drop funnel_step:paywall_viewed",
    "type:distribution signal:viral_referral_event attr.referral_mechanic:public_embed",
    'surface:checkout type:friction arr:>=5000 competitor:stripe -status:resolved "SSO timeout"',
    "surface:ai-copilot type:(eval_fail OR margin_spike) cost_usd:>0.15 release:v2.14.*",
    "(segment:enterprise OR arr:>=25k) sentiment:<-0.4 has:competitor attr.error_code:~/^ERR_SSO_[0-9]+$/",
    "surface:[onboarding, billing] latency_ms:[1500..10000] severity:(critical OR high) -source:internal_qa",
    'type:rage_click OR (release:"hello, world" NOT (surface:checkout OR segment:enterprise))',
    'arr>=1.5m severity>=high missing:issue metric.duration:>50% -attr.cloud:!~"unknown"',
  ])("losslessly round trips %s", (query) => {
    const text = pillsToPql(astToPills(parsePql(query)));
    expect(pillsToPql(astToPills(parsePql(text)))).toBe(text);
    const result = compilePql(text, ws);
    expect(result.where).toMatch(/^workspace_id = \{pws:UUID\} AND is_deleted = 0 AND \(/);
    expect(result.params.pws).toBe(ws);
  });
  it("uses bound values and resolves surface IDs", () => {
    const { where, params } = compilePql(
      'surface:checkout arr:>=5k type:rage_click latency_ms:<2s attr.example:"quoted value"',
      ws,
      new Map([["checkout", ws]]),
    );
    expect(where).toContain("surface_id = {p0:UUID}");
    expect(where).toContain("signal_type = {p2:String}");
    expect(params).toMatchObject({ p1: "5000.00", p3: 2000, p4: "example", p5: "quoted value" });
  });
  it("validates natural language output locally", () => {
    const q = heuristicPql(
      "enterprise checkout friction over $5k ARR mentioning stripe not resolved",
      ["checkout"],
      ["stripe"],
    );
    expect(compilePql(q, ws).params).toMatchObject({
      p0: "checkout",
      p1: "stripe",
      p2: "enterprise",
      p3: "friction",
      p4: "5000.00",
      p5: "resolved",
    });
  });
  it.each([
    "workspace_id:1",
    "is_deleted:true",
    "unknown:field",
    "attr.:1",
    "((foo)",
    "surface:",
    "(foo OR)",
    "severity:superhigh",
    "a AND",
    "type:invalid",
    "issue:no",
    "attr.code:~/(?=x)/",
    "attr.code:~/x\\1/",
    "arr:>NaN",
    "surface:>x",
    "NOT ".repeat(24) + "x",
    "x ".repeat(100),
    "__proto__:test",
    "toString:hello",
  ])("rejects %s", (q) => expect(() => compilePql(q, ws)).toThrow());
  it("5000 generated literals cannot change the SQL structure or tenant", () => {
    const alphabet = [
      "x",
      "'",
      '"',
      ")",
      "\\",
      "-",
      ";",
      "{",
      "}",
      "(",
      ":",
      "|",
      "_",
      "[",
      "]",
      "!",
      "=",
      ",",
      " ",
      "#",
    ];
    let seed = 311;
    for (let i = 0; i < 5000; i++) {
      const token = Array.from({ length: 24 }, () => {
        seed = (seed * 48271) % 2147483647;
        return alphabet[seed % alphabet.length];
      }).join("");
      const result = compilePql("attr.user_value:" + JSON.stringify(token), ws);
      expect(result.where).toBe(
        "workspace_id = {pws:UUID} AND is_deleted = 0 AND (attributes[{p0:String}] = {p1:String})",
      );
      expect(result.params).toEqual({ pws: ws, p0: "user_value", p1: token });
    }
  });
});
describe("thresholds and seasonal checks", () => {
  const rule: Rule = {
    rule_type: "threshold_ratio",
    condition: { critical_threshold: 55, degraded_threshold: 62, comparator: "lt", recovery_hysteresis: 2 },
    for_duration_sec: 60,
    keep_firing_for_sec: 60,
    on_no_data: "ok",
    pql_query: "",
  };
  const points = (values: number[]) =>
    values.map((value, i) => ({
      timestamp: new Date(i * 60000).toISOString(),
      value,
      sample_count: 100,
      accounts: 4,
    }));
  it("holds and recovers with hysteresis, producing a single incident", () => {
    const result = replay(rule, points([65, 58, 64, 54, 52, 63, 65, 65]));
    expect(result.series.map((p) => p.state)).toEqual([
      "ok",
      "pending",
      "ok",
      "pending",
      "firing",
      "firing",
      "firing",
      "ok",
    ]);
    expect(result.incidents).toHaveLength(1);
  });
  it("compares absolute increases against prior values and escalates corroborated competitors", () => {
    const delta = replay(
      { ...rule, for_duration_sec: 0, condition: { comparator: "abs_increase_gt", critical_threshold: 10 } },
      points([100, 101, 130]),
    );
    expect(delta.series.map((s) => s.state)).toEqual(["ok", "ok", "firing"]);
    const competitor = replay(
      { ...rule, rule_type: "competitor_trigger", for_duration_sec: 0, condition: {} },
      points([65]).map((v) => ({ ...v, escalated: true })),
    );
    expect(competitor.incidents[0]?.severity).toBe("critical");
  });
  it("preserves direction and a fixed pre-ship baseline across the hold window", () => {
    expect(metricDirection("p95_latency_ms")).toBe("lower_is_better");
    expect(metricDirection("weekly-active-teams")).toBe("higher_is_better");
    expect(outcomeProgress(400, 300, 200, "lower_is_better")).toBe(50);
    expect(outcomeProgress(400, 500, 200, "lower_is_better")).toBe(-50);
    expect(outcomeProgress(70, 69, 70, "higher_is_better")).toBe(0);
    const guardrail = {
      baseline: 100,
      direction: "lower_is_better" as const,
      max_regression_pct: 10,
      for_duration_sec: 60,
    };
    const history = replay(
      { ...rule, rule_type: "bet_outcome_guardrail", for_duration_sec: 600 },
      points([100, 110, 120, 121]).map((p) => ({ ...p, guardrail })),
    );
    expect(history.series.map((s) => s.state)).toEqual(["ok", "ok", "pending", "firing"]);
    expect(history.series.at(-1)?.baseline).toBe(100);
    expect(history.incidents[0]?.severity).toBe("critical");
    expect(exceedsGuardrail(89, { ...guardrail, direction: "higher_is_better" })).toBe(true);
    expect(exceedsGuardrail(110, { ...guardrail, direction: "higher_is_better" })).toBe(false);
    expect(exceedsGuardrail(1, { ...guardrail, baseline: 0 })).toBe(true);
    expect(exceedsGuardrail(1, { ...guardrail, baseline: null })).toBe(false);
  });
  it("ignores isolated anomalies and one-account storms", () => {
    expect(baseline([3, 4, 3, 400]).mean).toBe(3.5);
    const values = points([2, 3, 2, 2, 150, 160]);
    const r = { ...rule, rule_type: "anomaly_burst" as const };
    expect(replay(r, values).incidents).toHaveLength(1);
    expect(
      replay(
        r,
        values.map((v) => ({ ...v, accounts: 1 })),
      ).incidents,
    ).toHaveLength(0);
  });
});
