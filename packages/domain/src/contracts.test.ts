import { describe, expect, it } from "vitest";
import { AcceptanceEvalSchema, BetPlanningSchema, CanvasPositionSchema } from "./contracts";

describe("domain JSON", () => {
  it("accepts partial drafts and quantitative stop conditions including zero", () => {
    expect(BetPlanningSchema.parse({})).toEqual({});
    const hypothesis = { statement: "Improve recovery", kill_threshold: 0 };
    expect(BetPlanningSchema.parse({ hypothesis }).hypothesis).toEqual(hypothesis);
  });
  it.each([
    { hypothesis: { kill_threshold: "..." } },
    { opportunity_cost: { explicit_non_goals: [" "] } },
    { cagan_four_risks: { value: { rating: "certain" } } },
    { success_criteria: [{ target: 10, metric_slug: "conversion_rate", checkpoint_days: 2 }] },
    { success_criteria: Array(33).fill({ target: 10, metric_slug: "conversion_rate" }) },
  ])("rejects malformed planning criteria", (input) => {
    expect(BetPlanningSchema.safeParse(input).success).toBe(false);
  });
  it("rejects invalid canvas coordinates and malformed metric filters", () => {
    expect(CanvasPositionSchema.safeParse({ x: 1, y: NaN }).success).toBe(false);
    expect(AcceptanceEvalSchema.safeParse({ automated_pql: ["x"] }).success).toBe(false);
  });
});
