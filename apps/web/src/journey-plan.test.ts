import { describe, expect, it } from "vitest";
import { planFor, progress, sourceInfo, type SetupData } from "./journey-plan";

const editor = { id: "editor-id", slug: "editor", name: "Video editor" };
const checkout = { id: "checkout-id", slug: "checkout", name: "Checkout" };
const empty: SetupData = { surfaces: [], sources: [], signals: [], plans: [], bets: [], idea: null };
const repo: SetupData["sources"][number] = {
  id: "repo",
  provider: "github",
  name: "Video tools",
  surface_slug: "editor",
  status: "active",
  consecutive_failures: 0,
  last_webhook_at: null,
  last_synced_at: null,
  last_webhook_accepted: null,
  latest_sync: null,
};
const received = { ...repo, last_webhook_at: "2026-05-01T10:11:12Z", last_webhook_accepted: 1 };
const surfacePlan = { id: "plan", surface_id: editor.id, title: "Launch", campaigns: 0 };

describe("Journey progress", () => {
  it("starts with the next achievable step in each empty workspace", () => {
    expect(progress(planFor("idea", empty), []).next?.primary.href).toBe("/radar?setup=idea");
    for (const path of ["build", "customers"] as const) {
      expect(progress(planFor(path, empty), []).next?.primary.href).toBe(
        "/sources?setup=surface&returnTo=journey",
      );
    }
  });
  it("keeps an unsubmitted review separate from a previous promoted idea", () => {
    const data: SetupData = {
      ...empty,
      idea: {
        id: "idea",
        title: "Old",
        status: "promoted_to_bet",
        promoted_bet_id: "existing",
        pain_evidence_count: 7,
      },
    };
    expect(progress(planFor("idea", data), []).finished).toBe(true);
    const current = planFor("idea", data, undefined, { title: "My next idea", reports: 3, step: 1 });
    expect(progress(current, [])).toMatchObject({
      done: 1,
      next: { key: "evidence", primary: { href: "/radar?setup=idea" } },
    });
  });
  it("links rejected ideas back to the revision editor without claiming validation", () => {
    const data: SetupData = {
      ...empty,
      idea: {
        id: "review",
        title: "Risky",
        status: "rejected_generic",
        promoted_bet_id: null,
        pain_evidence_count: 1,
      },
    };
    const state = progress(planFor("idea", data), []);
    expect(state.finished).toBe(false);
    expect(state.next?.primary.href).toBe("/radar?opportunityId=review&tab=rejected_generic&setup=idea");
  });
  it("distinguishes saved, failed, partial, paused and verified delivery", () => {
    expect(sourceInfo([repo], "github").done).toBe(false);
    expect(sourceInfo([received], "github").done).toBe(true);
    expect(sourceInfo([{ ...received, status: "paused" }], "github").done).toBe(false);
    expect(sourceInfo([{ ...received, consecutive_failures: 1 }], "github").done).toBe(false);
    const imported = { ...repo, last_synced_at: received.last_webhook_at };
    expect(sourceInfo([{ ...imported, latest_sync: "partial" }], "github").done).toBe(false);
    expect(sourceInfo([{ ...imported, latest_sync: "succeeded" }], "github").done).toBe(true);
  });
  it("does not credit a different surface or mark a deferred connection complete", () => {
    const data: SetupData = {
      ...empty,
      surfaces: [editor, checkout],
      sources: [received],
      plans: [surfacePlan],
      signals: [{ surface_slug: "editor", total: 3, imported: 2, tracked: 1 }],
    };
    const selected = progress(planFor("build", data, editor), []);
    expect(selected).toMatchObject({ done: 4, next: { key: "campaign" } });
    const switched = progress(planFor("build", data, checkout), ["github", "campaign", "launch"]);
    expect(switched).toMatchObject({ done: 1, deferred: 1, next: { key: "launch" } });
    expect(progress(planFor("customers", data, checkout), []).done).toBe(1);
    expect(progress(planFor("customers", data, editor), ["billing"])).toMatchObject({
      done: 4,
      deferred: 1,
      finished: true,
    });
  });
  it("requires recent data even when all external sources were deferred", () => {
    const state = progress(planFor("customers", { ...empty, surfaces: [editor], signals: null }, editor), [
      "analytics",
      "billing",
      "feedback",
      "signal",
    ]);
    expect(state).toMatchObject({ next: { key: "signal" }, finished: false, done: 1, deferred: 3 });
  });
  it("guides Desktop users to connect their own local AI CLI in setup checklists", () => {
    for (const stage of ["idea", "build", "customers"] as const) {
      const steps = planFor(stage, { ...empty, surfaces: [editor] }, editor, undefined, {
        desktop: true,
        aiConnected: false,
      });
      const aiStep = steps.find((step) => step.key === "ai_cli");
      expect(aiStep).toBeDefined();
      expect(aiStep?.done).toBe(false);
      expect(aiStep?.optional).toBe(true);
      expect(aiStep?.primary.href).toBe("/settings/ai?setup=agent");
      expect(aiStep?.detail).toMatch(/Antigravity.*Claude Code.*Codex CLI.*Gemini CLI.*Cursor/);
    }

    const connectedSteps = planFor("build", { ...empty, surfaces: [editor] }, editor, undefined, {
      desktop: true,
      aiConnected: true,
      aiLabel: "Claude Code",
    });
    const doneAi = connectedSteps.find((step) => step.key === "ai_cli");
    expect(doneAi?.done).toBe(true);
    expect(doneAi?.summary).toBe("Claude Code connected for Ask expert");
    expect(doneAi?.primary.href).toBe("/settings/ai");
  });
});
