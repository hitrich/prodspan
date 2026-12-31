import type { PivotCohort, Telemetry, TractionDiagnosis } from "@prodspan/idea-gtm/pivot";

const percent = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
const rate = (n: number) => percent.format(n) + "%";

// Describe measured outcomes without treating an absent denominator as zero.
export function explainTraction(type: TractionDiagnosis, t: Telemetry, cohorts: PivotCohort[] = []) {
  const {
    signupToAhaPct: activation,
    m3CohortRetentionPct: retention,
    powerSubcohortM3RetentionPct: best,
  } = t;
  switch (type) {
    case "broken_usability":
      if (activation == null) return;
      return (
        rate(activation) +
        " of signups reach their first useful result." +
        (t.onboardingDropoffPct == null ? "" : " " + rate(t.onboardingDropoffPct) + " drop out during setup.")
      );
    case "no_pmf_value":
      if (activation == null || retention == null) return;
      return (
        rate(activation) +
        " of signups activate. Only " +
        rate(retention) +
        " of accounts return in month three."
      );
    case "hidden_pmf_zero_distribution": {
      const reach =
        t.weeklySignups != null && t.weeklySignups < 25
          ? "Weekly signups total " + t.weeklySignups + "."
          : t.activeCohortN != null
            ? "The active group has " + t.activeCohortN + " accounts."
            : "";
      if (best != null && best >= 55 && (t.powerSubcohortSize ?? 0) >= 10) {
        // Only name a segment when the measured count and rate identify it uniquely.
        const matches = cohorts.filter(
          (c) => c.accounts === t.powerSubcohortSize && rate(c.m3) === rate(best),
        );
        const top = matches.length === 1 ? matches[0] : undefined;
        if (top?.segment.trim())
          return (
            "In “" +
            top.segment.replaceAll("_", " ") +
            "”, " +
            top.retained +
            " of " +
            top.accounts +
            " accounts returned in month three (" +
            rate(best) +
            "). " +
            reach
          ).trim();
        return (rate(best) + " of accounts in the strongest segment return in month three. " + reach).trim();
      }
      if (retention != null) return (rate(retention) + " of accounts return in month three. " + reach).trim();
      return reach;
    }
    case "incumbent_squeezed":
      if (t.competitorChurnSharePct == null) return;
      return (
        rate(t.competitorChurnSharePct) +
        " of lost customers mentioned a competitor. Ask what made them switch."
      );
    case "viability_margin_bleed":
      if (t.p90WhaleGrossMarginPct != null && t.p90WhaleGrossMarginPct < 0)
        return (
          "The heaviest users cost more to serve than they pay. Their gross margin is " +
          rate(t.p90WhaleGrossMarginPct) +
          "."
        );
      if (t.aiGrossMarginPct != null && t.aiGrossMarginPct < 50)
        return (
          "After AI costs, gross margin is " +
          rate(t.aiGrossMarginPct) +
          ". Check which actions cost the most."
        );
      if (t.cacPaybackMonths != null)
        return "It takes " + t.cacPaybackMonths + " months to earn back the cost of acquiring a customer.";
  }
}
