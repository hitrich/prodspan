import { expect, it } from "vitest";
import { routeLens } from "../src/runtime/skills.js";

it.each([
  ["/overview", "Why do exports stall at 92%?", "cpo_skeptic"],
  ["/radar", "Why is the clip preview stuck?", "cpo_skeptic"],
  [
    "/bets",
    "What are the value, usability, feasibility and viability risks of this decision?",
    "cpo_skeptic",
  ],
  ["/bets", "Which targets did we miss?", "outcome_auditor"],
  ["/overview", "Which idea is worth pursuing and why?", "gtm_launch_director"],
  [
    "/launch",
    "Where is this launch losing customers? Check activation and acquisition cost before increasing spend.",
    "gtm_launch_director",
  ],
  ["/launch", "How would changes in pricing affect gross margin?", "unit_economics_cfo"],
  ["/overview", "Draft a spec to stop export failures.", "spec_eval_architect"],
])("selects the right answer for %s — %s", (route, question, lens) => {
  expect(routeLens(route, question)).toBe(lens);
});
