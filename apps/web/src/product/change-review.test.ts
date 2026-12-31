import { expect, it } from "vitest";
import {
  changeText,
  reviewSources,
  describeChange,
  draftReview,
  displayValue,
  editValues,
} from "./change-review";
import type { Mutation } from "./inbox";

const issue: Mutation = {
  id: "1",
  target_entity_type: "clustered_issue",
  autonomy_tier: "tier_2_strict_hitl",
  status: "proposed",
  title: "Group the 92% stalls under render timeouts",
  before_snapshot: {
    title: "First vertical export stalls at 92%",
    summary: "The first clip never reaches Downloads. [[ev_sig_abcd]]",
    friction_category: "uncategorized",
  },
  patch_ops: [{ op: "replace", path: "/friction_category", value: "render_timeout" }],
};

it("shows the affected issue and distinguishes categorizing it from fixing it", () => {
  expect(describeChange(issue)).toMatchObject({
    subject: "First vertical export stalls at 92%",
    why: "The first clip never reaches Downloads.",
    effect: expect.stringMatching(/group.*fix/),
  });
  expect(changeText(issue.patch_ops[0]!, issue)).toBe("Classify as render timeout");
});

it("does not repeat the original issue title on a rename shortcut", () => {
  expect(changeText({ op: "replace", path: "/title", value: "First export stalls" }, issue)).toBe(
    "Rename to “First export stalls”",
  );
});

it("lets a reviewer distinguish suggestions for the same issue before opening them", () => {
  const dbTitle = "Match the incident evidence";
  const proposal: Mutation = {
    ...issue,
    title: dbTitle,
    rationale: dbTitle,
    patch_ops: [{ op: "replace", path: "/title", value: "Export stalls on long previews" }],
  };
  expect(describeChange(proposal).title).toBe("Rename to “Export stalls on long previews”");
  expect(
    describeChange({
      ...proposal,
      operation_kind: "rollback",
      rollback_of_mutation_id: "original",
      title: "Undo rename",
      patch_ops: [],
    }).title,
  ).toBe("Undone · rename");
});

it("keeps the customer quote with the linked issue and leaves unrelated reports in the original record", () => {
  const linked = { sourceId: "issue-1", sourceUri: "/issues/issue-1", excerpt: "Export stalls" };
  const quote = { sourceId: "report-1", sourceUri: linked.sourceUri, excerpt: "It never downloads." };
  const other = { sourceId: "other", sourceUri: "/bets", excerpt: "A separate bet" };
  const m: Mutation = {
    ...issue,
    citations_json: [linked, quote, other],
    patch_ops: [{ op: "add", path: "/linked_issue_ids", value: ["issue-1"] }],
  };
  expect(reviewSources(m)).toEqual([linked, quote]);
  expect(m.citations_json).toHaveLength(3);
});

it("explains the release gate without exposing the spec’s internal fields", () => {
  const spec: Mutation = {
    ...issue,
    title: "Fix preview stalls",
    before_snapshot: undefined,
    target_entity_type: "spec_document",
    operation_kind: "create",
    rationale: "Review the cited evidence before applying this draft.",
    patch_ops: [
      { op: "add", path: "/content_markdown", value: "Reproduce the stalled export [[ev_sig_abcdef01]]." },
      {
        op: "add",
        path: "/acceptance_evals",
        value: [{ assertion: "Download one clip", eval_id: "EVAL-01", automated_pql: "type:friction" }],
      },
    ],
  };
  expect(describeChange(spec).why).toMatch(/release tests/);
  const review = draftReview(spec, spec.patch_ops);
  expect(review?.sections[0]?.items).toEqual(["Download one clip"]);
  expect(review?.effect).toContain("built and tested");
  expect(review?.draft).toBe("Reproduce the stalled export.");
});

it("distinguishes a draft decision from an update to a bet", () => {
  const decision: Mutation = {
    ...issue,
    operation_kind: "create",
    target_entity_type: "decision_log",
    patch_ops: [
      { op: "add", path: "/decision_markdown", value: "Pause work for a week." },
      { op: "add", path: "/evidence_citations", value: [{ citationId: "ev_calc_abcdef" }] },
    ],
  };
  const review = draftReview(decision, decision.patch_ops);
  expect(review?.sections[0]?.items).toEqual(["Pause work for a week."]);
  expect(review?.effect).toContain("status stays the same");
  expect(draftReview(issue, issue.patch_ops)).toBeUndefined();
});

it("explains how editing an estimate affects the schedule", () => {
  const bet: Mutation = {
    ...issue,
    target_entity_type: "strategic_bet",
    before_snapshot: { duration_p90_days: 9 },
    patch_ops: [{ op: "replace", path: "/duration_p90_days", value: 11 }],
  };
  expect(changeText(bet.patch_ops[0]!, bet)).toBe("Conservative estimate · 9 days → 11 days");
  expect(describeChange(bet).effect).toMatch(/increases by 2 days.*target ship date/);
  const { patch } = editValues(bet.patch_ops, { 0: "8" });
  expect(patch?.[0]?.value).toBe(8);
  expect(describeChange(bet, patch).effect).toContain("decreases by 1 day");
});

it("checks the revised delivery estimate against the unchanged one", () => {
  const patch = [{ op: "replace", path: "/duration_p90_days", value: 11 }];
  expect(editValues(patch, { 0: "3" }, { duration_p50_days: 5 }).issue).toContain("5 days");
  expect(editValues(patch, { 0: "-1" }).issue).toContain("zero or more days");
});

it("preserves the original suggestion and rejects incomplete edits", () => {
  expect(editValues(issue.patch_ops, { 0: "Preview stall" }).patch?.[0]?.value).toBe("preview_stall");
  expect(editValues(issue.patch_ops, { 0: " " }).issue).toContain("issue category");
  expect(issue.patch_ops[0]?.value).toBe("render_timeout");
});

it("keeps units and hides internal references in values", () => {
  const metric = { ...issue, before_snapshot: { unit: "percent" } };
  expect(displayValue({ op: "replace", path: "/target_value" }, 71, metric)).toBe("71%");
  const id = "01950001-0000-7000-8000-000000000101";
  expect(displayValue({ op: "replace", path: "/owner_user_id" }, id, issue)).not.toContain(id);
});
