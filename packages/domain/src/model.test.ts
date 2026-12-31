import { readFileSync, readdirSync } from "node:fs";
import { describe, it, expect } from "vitest";
import * as enums from "./enums";
import { validEdge, issueFlow, betFlow, surfaceHealth } from "./model";

describe("Canonical product model", () => {
  it("has the same enum definitions and wire values as the migrated PG schema", () => {
    const root = new URL("../../db/migrations/postgres/", import.meta.url);
    const sql = readdirSync(root)
      .filter((f) => /^\d+.*\.sql$/.test(f))
      .sort()
      .map((name) => readFileSync(new URL(name, root), "utf8"))
      .join("\n");
    const types = Array.from(sql.matchAll(/CREATE TYPE (\w+) AS ENUM \(([^)]+)\);/g));
    expect(types).toHaveLength(Object.keys(enums).length);
    for (const [, name, body] of types) {
      const key = name!.toUpperCase() + "_VALUES";
      const expected = Array.from(body!.matchAll(/'([^']+)'/g), (match) => match[1]);
      for (const [, type, addition, before] of sql.matchAll(
        /ALTER TYPE (\w+)\s+ADD VALUE (?:IF NOT EXISTS )?'([^']+)'(?: BEFORE '([^']+)')?/g,
      )) {
        if (type === name && !expected.includes(addition!))
          expected.splice(before ? expected.indexOf(before) : expected.length, 0, addition!);
      }
      expect(enums[key as keyof typeof enums]).toEqual(expected);
    }
  });
  it("does not introduce unhandled states when lifecycle enums change", () => {
    expect(Object.keys(betFlow).sort()).toEqual([...enums.BET_STATUS_VALUES].sort());
    expect(Object.keys(issueFlow).sort()).toEqual([...enums.ISSUE_STATUS_VALUES].sort());
    expect(betFlow.draft).not.toContain("shipped");
    expect(issueFlow.resolved).toContain("regressed");
  });
  it("requires an opportunity before a solution", () => {
    expect(validEdge("desired_outcome", "solution")).toBe(false);
    expect(validEdge("desired_outcome", "opportunity")).toBe(true);
    expect(validEdge("opportunity", "solution")).toBe(true);
    expect(validEdge("solution", "assumption_test")).toBe(true);
    expect(validEdge("assumption_test", "opportunity")).toBe(false);
  });
  it("renormalizes scores for non-AI surfaces and never penalizes absent measurements", () => {
    const metrics = {
      is_ai_powered: false,
      active_accounts: 100,
      critical: 0,
      high: 0,
      p95_latency_ms: 10,
      cls_p75: 0.02,
      eval_pass_rate: null,
      ai_margin_pct: null,
      slo_targets: { max_p95_latency_ms: 100, min_eval_pass_rate: 0.9 },
      target_gross_margin_pct: 80,
      attributed_mrr_usd: 100,
      gap_arr: 0,
    };
    expect(surfaceHealth(metrics)).toBe(100);
    expect(surfaceHealth({ ...metrics, critical: 1 })).toBe(60);
    expect(surfaceHealth({ ...metrics, is_ai_powered: true, critical: 1 })).toBe(70);
    expect(surfaceHealth({ ...metrics, is_ai_powered: true, eval_pass_rate: 0, ai_margin_pct: -20 })).toBe(
      75,
    );
  });
});
