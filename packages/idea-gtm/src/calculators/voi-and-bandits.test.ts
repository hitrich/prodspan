import { it, expect } from "vitest";
import {
  computeHookChannelBanditAllocation as allocate,
  rankDiscoveryTestsByVoi as rank,
} from "./voi-and-bandits";
it("conserves a weekly budget with a 10% exploration minimum and a fixed seed", () => {
  const arms = Array.from({ length: 6 }, (_, i) => ({ key: String(i), wins: i * 10, losses: 50 - i * 10 }));
  const result = allocate(arms);
  expect(allocate(arms.reverse())).toEqual(result);
  expect(result.reduce((s, r) => s + r.allocationPct, 0)).toBeCloseTo(100);
  expect(result.every((r) => r.allocationPct >= 10 && r.ci90[0] < r.mean && r.ci90[1] > r.mean)).toBe(true);
  expect(result.find((r) => r.key === "5")!.allocationPct).toBeGreaterThan(40);
  expect(() => allocate([{ key: "x", wins: -1, losses: 0 }])).toThrow();
});
it("ranks probes by additional expected value after cash and time", () => {
  const probe = {
    prior: 0.5,
    upsideUsd: 1000,
    downsideUsd: 1000,
    tpr: 1,
    tnr: 1,
    testCostUsd: 50,
    testDays: 1,
    dailyBurnUsd: 100,
  };
  const [best, worst] = rank([{ ...probe, tpr: 0.5, tnr: 0.5 }, probe]);
  expect(best).toMatchObject({ index: 1, voiUsd: 500, netVoiUsd: 350, decisionFlipProbability: 0.5 });
  expect(worst).toMatchObject({ voiUsd: 0, flag: "VOI_ZERO_SKIP_TEST" });
});
