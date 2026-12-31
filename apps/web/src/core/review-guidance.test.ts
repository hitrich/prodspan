import { describe, expect, it } from "vitest";
import { issueAction, reviewAdvice, sourceLabel, scopeLabel } from "./review-guidance";

describe("Product review guidance", () => {
  it("uses the next unfinished step and avoids stale instructions on resolved issues", () => {
    const step = {
      title: "Check a download",
      action: "Try a 60-minute interview.",
      doneWhen: "The clip plays.",
    };
    expect(issueAction("confirmed", 4, true, true, step)).toMatchObject({ ...step, tab: "playbook" });
    expect(issueAction("resolved", 4, true, true, step).tab).toBe("traces");
    expect(issueAction("confirmed", 4, true, true).title).toBe("Review the outcome");
  });
  it("recommends only available context without a playbook", () => {
    expect(issueAction("new", 2, true, false).tab).toBe("quotes");
    expect(issueAction("new", 0, true, false).tab).toBe("culprit");
    expect(issueAction("new", 0, false, false).tab).toBe("traces");
  });
  it("uses readable labels while preserving complex filters verbatim", () => {
    expect(sourceLabel("gtm_attribution")).toBe("Campaign tracking");
    expect(sourceLabel("ai-copilot")).toBe("AI Copilot");
    expect(sourceLabel("posthog")).toBe("PostHog");
    expect(scopeLabel("issue:01950000-0000-7000-8000-000000000101")).toBe("Selected issue");
    expect(scopeLabel("trace:ffffffffffffffffffffffffffffffff")).toBe("Selected trace");
    expect(scopeLabel("surface:checkout-billing")).toBe("Surface · Checkout Billing");
    expect(scopeLabel("severity:(high OR critical)")).toBe("severity:(high OR critical)");
  });
  it("gives reviewers a way to improve the quality check", () => {
    expect(reviewAdvice("drifted", 0.79, 1, 1)).toContain("real customer");
    expect(reviewAdvice("drifted", 0.8, null, null)).toContain("second person");
    expect(reviewAdvice("drifted", 0.8, 0.59, 1)).toContain("disagreed");
    expect(reviewAdvice("drifted", 0.8, 0.6, null)).toContain("passing and failing");
    expect(reviewAdvice("trusted", 0.8, 0.6, 0.2)).toContain("corrected");
  });
});
