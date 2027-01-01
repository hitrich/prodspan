import { z } from "zod";
import { fail } from "./store.js";

export const zeroUsage = { input: 0, cachedInput: 0, cacheHitRate: 0, output: 0, costMicrosUsd: 0 };
export type Usage = typeof zeroUsage;
export const rates = z.tuple([
  z.number().finite().nonnegative(),
  z.number().finite().nonnegative(),
  z.number().finite().nonnegative(),
]);
export type Rates = z.infer<typeof rates>;
const prices = z.record(rates);
export function modelPrice(model: string, estimate?: Rates | null) {
  if (process.env.PRODSPAN_DESKTOP === "true" && estimate) return rates.parse(estimate);
  const table = prices.parse(JSON.parse(process.env.PRODSPAN_MODEL_PRICES || "{}"));
  return Object.hasOwn(table, model) ? table[model] : undefined;
}
const profiles = {
  interactive: { steps: 6, input: 48000, output: 4096, ms: 35000, micros: 150000 },
  // Local coding CLIs can take longer than a direct API request on interactive turns.
  localCli: { steps: 6, input: 48000, output: 4096, ms: 120000, micros: 150000 },
  deep: { steps: 10, input: 96000, output: 8192, ms: 75000, micros: 400000 },
  briefing: { steps: 12, input: 120000, output: 8192, ms: 120000, micros: 600000 },
} as const;

/** Share one budget across provider retries and citation repairs. Hosted models require explicit rates. Unpriced local models and bridge calls
 * still share the token, step and time ceilings. */
export class Budget {
  private readonly started = Date.now();
  private steps = 0;
  private thinking = 0;
  readonly warnAtPct = 0.7;
  get thinkingTokens() {
    return this.thinking;
  }
  get maxThinkingTokens() {
    return this.limits.output / 2;
  }
  recordThinking(tokens: number) {
    this.thinking += tokens;
    if (!Number.isSafeInteger(this.thinking) || tokens < 0 || this.thinking > this.maxThinkingTokens)
      fail("BUDGET_EXCEEDED", 429);
  }
  private readonly limits: (typeof profiles)[keyof typeof profiles];
  readonly usage = { ...zeroUsage };
  constructor(profile: keyof typeof profiles = "interactive") {
    this.limits = profiles[profile];
  }
  get available() {
    return (
      1 -
      Math.max(
        this.steps / this.limits.steps,
        this.thinking / this.maxThinkingTokens,
        this.usage.input / this.limits.input,
        this.usage.output / this.limits.output,
        this.usage.costMicrosUsd / Math.max(1, this.limits.micros),
      )
    );
  }
  get maxInput() {
    return this.limits.input;
  }
  get remainingSteps() {
    return Math.max(0, this.limits.steps - this.steps);
  }
  remaining(routeMs: number = this.limits.ms) {
    return Math.min(routeMs, this.limits.ms) - (Date.now() - this.started);
  }
  plan(prompt: string, model?: string, estimate?: Rates | null) {
    const input = Buffer.byteLength(prompt) + 512;
    const price = model ? modelPrice(model, estimate) : undefined;
    const u = this.usage;
    let output = Math.min(2048, this.limits.output - u.output);
    if (price) {
      // Allow for uncached writes to an ephemeral prompt cache.
      const inputBound = input * Math.max(1.25 * price[0], price[1]);
      const available = this.limits.micros - u.costMicrosUsd - inputBound;
      if (price[2] > 0) output = Math.min(output, Math.floor(available / price[2]));
      if (available < 0) fail("BUDGET_EXCEEDED", 429);
    }
    if (
      this.remaining() < 100 ||
      this.thinking >= this.maxThinkingTokens ||
      ++this.steps > this.limits.steps ||
      input + u.input > this.limits.input ||
      output < 64
    )
      fail("BUDGET_EXCEEDED", 429);
    return output;
  }
  charge(x: Usage) {
    const u = this.usage;
    u.input += x.input;
    u.output += x.output;
    u.cachedInput += Math.min(x.cachedInput, x.input);
    u.cacheHitRate = u.input ? u.cachedInput / u.input : 0;
    u.costMicrosUsd += x.costMicrosUsd;
  }
}
