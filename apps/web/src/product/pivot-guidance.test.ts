import { test, expect } from "vitest";
import { explainTraction } from "./pivot-guidance";

test("a measured zero survives while missing setup metrics stay out of the recommendation", () => {
  expect(explainTraction("broken_usability", { signupToAhaPct: 0, onboardingDropoffPct: null })).toBe(
    "0% of signups reach their first useful result.",
  );
  expect(explainTraction("broken_usability", {})).toBeUndefined();
});

test("limited reach names the segment when overall retention is weak", () => {
  expect(
    explainTraction("hidden_pmf_zero_distribution", {
      powerSubcohortM3RetentionPct: 62.5,
      powerSubcohortSize: 16,
      m3CohortRetentionPct: 20,
      weeklySignups: 6,
    }),
  ).toContain("62.5% of accounts in the strongest segment return in month three. Weekly signups total 6.");
});

test("a named segment must match both the measured group size and retention, without ties", () => {
  const t = { powerSubcohortM3RetentionPct: 85.7, powerSubcohortSize: 14 };
  const top = { segment: "Implementation_partners", accounts: 14, retained: 12, m3: 1200 / 14 };
  const read = (groups: (typeof top)[]) => explainTraction("hidden_pmf_zero_distribution", t, groups);
  expect(read([top])).toContain("Implementation partners");
  expect(read([top])).toContain("12 of 14 accounts");
  expect(read([{ ...top, accounts: 28 }])).toContain("strongest segment");
  expect(read([top, { ...top, segment: "Studios" }])).toContain("strongest segment");
});
