import { z } from "zod";

const chance = z.number().min(0).max(1);
const dollars = z.number().min(0).max(1e10);
export const probeSchema = z
  .object({
    prior: chance,
    upsideUsd: dollars,
    downsideUsd: dollars,
    tpr: chance,
    tnr: chance,
    testCostUsd: dollars,
    testDays: z.number().int().min(0).max(365),
    dailyBurnUsd: dollars,
  })
  .strict();
export type Probe = z.infer<typeof probeSchema>;
const money = (v: number) => Math.round(v * 100) / 100;
export function rankDiscoveryTestsByVoi(probes: Probe[]) {
  return probes
    .map((input, index) => {
      const x = probeSchema.parse(input);
      const gain = x.prior * x.upsideUsd,
        loss = (1 - x.prior) * x.downsideUsd;
      const build = gain > loss;
      const yes = gain * x.tpr - loss * (1 - x.tnr);
      const no = gain * (1 - x.tpr) - loss * x.tnr;
      const pYes = x.prior * x.tpr + (1 - x.prior) * (1 - x.tnr);
      const decisionFlipProbability = (yes > 0 !== build ? pYes : 0) + (no > 0 !== build ? 1 - pYes : 0);
      const value = Math.max(0, yes) + Math.max(0, no) - Math.max(0, gain - loss);
      const voiUsd = money(Math.max(0, value));
      const netVoiUsd = money(voiUsd - x.testCostUsd - x.testDays * x.dailyBurnUsd);
      return {
        index,
        voiUsd,
        netVoiUsd,
        decisionFlipProbability,
        flag: netVoiUsd <= 0 ? "VOI_ZERO_SKIP_TEST" : null,
      };
    })
    .sort((a, b) => b.netVoiUsd - a.netVoiUsd);
}

export type Arm = { key: string; wins: number; losses: number };
export function computeHookChannelBanditAllocation(input: Arm[]) {
  if (!input.length) return [];
  if (
    input.length > 10 ||
    new Set(input.map((a) => a.key)).size !== input.length ||
    input.some((a) => ![a.wins, a.losses].every((n) => Number.isSafeInteger(n) && n >= 0))
  )
    throw new RangeError("Invalid bandit arms");
  let seed = 20260401;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) + 0.5) / 4294967296;
  // Marsaglia & Tsang for shape >= 1. Two independent Gamma draws give one Beta draw.
  function gamma(shape: number) {
    const d = shape - 1 / 3;
    for (;;) {
      const x = Math.sqrt(-2 * Math.log(random())) * Math.cos(2 * Math.PI * random());
      const v = (1 + x / Math.sqrt(9 * d)) ** 3;
      if (v > 0 && Math.log(random()) < 0.5 * x * x + d * (1 - v + Math.log(v))) return d * v;
    }
  }
  const total = input.reduce((s, a) => s + a.wins + a.losses, 0);
  const arms = input
    .slice()
    .sort((a, b) => (a.key < b.key ? -1 : 1))
    .map((a) => ({ ...a, draws: [] as number[], chosen: 0 }));
  for (let i = 0; i < 2000; i++) {
    let best = -1,
      winner = arms[0]!;
    for (const a of arms) {
      const x = gamma(a.wins + 1),
        theta = x / (x + gamma(a.losses + 1));
      a.draws.push(theta);
      if (theta > best) {
        best = theta;
        winner = a;
      }
    }
    winner.chosen++;
  }
  // Distribute the remaining tenths of a percent by largest remainder.
  const results = arms
    .map(({ key, wins, losses, draws, chosen }) => {
      draws.sort((a, b) => a - b);
      const n = wins + losses,
        mean = (wins + 1) / (n + 2),
        units = 100 + ((1000 - 100 * arms.length) * chosen) / 2000;
      return {
        key,
        mean,
        ci90: [draws[100]!, draws[1899]!] as const,
        ucb1: n ? wins / n + Math.sqrt((2 * Math.log(total)) / n) : null,
        units: Math.floor(units),
        remainder: units % 1,
      };
    })
    .sort((a, b) => b.remainder - a.remainder);
  const extra = 1000 - results.reduce((s, r) => s + r.units, 0);
  return results.map(({ units, remainder, ...r }, i) => ({
    ...r,
    allocationPct: (units + (i < extra ? 1 : 0)) / 10,
  }));
}
export const riteRounds = [
  {
    first: 1,
    last: 4,
    name: "Rough validation",
    action: "Observe a buyer trying the workflow. Log the first blocker.",
  },
  { first: 5, last: 9, name: "Rapid iteration", action: "Fix the blocker and retest with the next buyer." },
  {
    first: 10,
    last: 14,
    name: "Commitment",
    action: "Compare preorders, clips or letters of intent to the pass and stop criteria.",
  },
];
