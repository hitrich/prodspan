import { expect, it } from "vitest";
import { absoluteRange, destination, effectiveQuery, conflicts, patched } from "./url";
it("freezes relative time and preserves global filters across routes", () => {
  const p = new URLSearchParams({
    from: "now-7d",
    pin: "surface:checkout;severity:critical",
    q: "type:eval_fail",
    drawer: "issue:123",
    aiDiffs: "0",
  });
  expect(absoluteRange(p, Date.UTC(2026, 3, 8))).toEqual({
    from: "2026-04-01T00:00:00.000Z",
    to: "2026-04-08T00:00:00.000Z",
  });
  expect(effectiveQuery(p)).toBe("surface:checkout AND severity:critical AND (type:eval_fail)");
  const link = destination("/strategy?view=ost", p, { layout: "tree" });
  expect(link).not.toContain("drawer");
  expect(link).toContain("aiDiffs=0");
  expect(link).toContain("pin=");
  expect(conflicts(p, "surface:signup")).toEqual(["surface:checkout"]);
  expect(patched(p, { q: null }).has("q")).toBe(false);
  expect(p.has("q")).toBe(true);
});
it("keeps the share dialog usable for out-of-range relative dates", () => {
  const now = Date.UTC(2026, 3, 8);
  expect(absoluteRange(new URLSearchParams("from=now-999999999999999d"), now).from).toBe(
    new Date(now).toISOString(),
  );
});
it("refuses external saved-view links", () => {
  expect(() => destination("//evil.invalid", new URLSearchParams())).toThrow();
});

import { viewConfig, viewPatch, expandedIssue, returnLocation } from "./url";
it("keeps saved filters but excludes transient drawers, threads and personal URL state", () => {
  const query = new URLSearchParams(
    "q=type:friction&mode=raw_signals&widths=source:118&drawer=issue:abc&threadId=def&live=1",
  );
  expect(viewConfig(query)).toEqual({ mode: "raw_signals", widths: "source:118" });
  expect(
    viewPatch({
      name: "test",
      id: "v",
      route: "/signals",
      is_shared: false,
      pql_query: "type:friction",
      view_config: { range: "7d", copilot: "1" },
    }),
  ).toEqual({ view: "v", q: "type:friction", from: "now-7d", live: 0 });
  const origin = expandedIssue(query, "/signals").returnTo;
  expect(returnLocation(origin)).toContain("drawer=issue%3Aabc");
  expect(returnLocation("//foreign.invalid")).toBe("/signals");
  expect(returnLocation("/settings")).toBe("/signals");
});
