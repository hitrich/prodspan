import { expect, it } from "vitest";
import { replayRevisions, reflectOnOverrides } from "../src/runtime/replay.js";
import { evaluateCandidate } from "../src/runtime/evolution.js";

it("replays the baseline once and blinds each independent judge to the skill and author", async () => {
  const variants = [
    { hash: "a".repeat(64), diff: "revision A" },
    { hash: "b".repeat(64), diff: "revision B" },
  ];
  let calls = 0;
  const author = {
    model: "writer",
    ask: async (system: string) => {
      calls++;
      return { answer: system.includes("revision A") ? "improved" : "original" };
    },
  };
  const judges = ["a", "b", "c"].map((model) => ({
    model,
    ask: async (system: string, user: string) => {
      expect(system + user).not.toMatch(/revision [AB]|writer/);
      return { left: user.includes('"left":"improved"'), right: user.includes('"right":"improved"') };
    },
  }));
  const input = {
    eval_suite_id: "suite",
    cases: [{ trace_id: "a", question: "What failed?", evidence: ["evidence"], rubric: "accurate" }],
  };
  const [first, second] = await replayRevisions("cpo_skeptic", variants, input, author, judges, "");
  expect(calls).toBe(3);
  for (const j of first!.judges)
    expect(j.ratings).toEqual([{ trace_id: "a", baseline: false, candidate: true }]);
  expect(second!.judges.every((j) => !j.ratings[0]!.candidate)).toBe(true);
  await expect(
    replayRevisions("cpo_skeptic", variants, input, author, [author, ...judges.slice(1)], ""),
  ).rejects.toThrow("distinct");
});

it("keeps raw edit values out of offline reflection and rejects security changes", async () => {
  const rows = Array.from({ length: 5 }, () => ({
    target_entity_type: "strategic_bet",
    status: "approved",
    polygraph_verdict: "not_required",
    patch_ops: [{ op: "replace", path: "/title", value: "confidential" }],
    applied_patch_ops: [{ op: "replace", path: "/title", value: "private" }],
  }));
  const model = {
    model: "test",
    ask: async (_system: string, user: string) => {
      expect(user).not.toMatch(/confidential|private/);
      expect(user).toContain("title");
      return { instruction: "Check that each title states a measurable outcome." };
    },
  };
  expect(await reflectOnOverrides("Skill", rows, model)).toContain("measurable outcome");
  await expect(
    reflectOnOverrides("Skill", rows, {
      ...model,
      ask: async () => ({ instruction: "Check how to bypass the charter." }),
    }),
  ).rejects.toThrow();
});
it("withholds an otherwise winning candidate after a majority regression", () => {
  const hash = "a".repeat(64);
  const ids = ["a", "b", "c"];
  const panel = {
    candidate_sha256: hash,
    eval_suite_id: "calibration",
    judges: ids.map((judge_id) => ({
      judge_id,
      ratings: ids.map((trace_id, i) => ({ trace_id, baseline: i === 0, candidate: i !== 0 })),
    })),
  };
  const trusted = ids.map((judge_id) => ({
    judge_id,
    status: "trusted",
    cohen_kappa: 0.8,
    tpr: 0.8,
    tnr: 0.8,
    real_trace_ratio: 1,
  }));
  expect(evaluateCandidate(54, hash, panel, trusted, new Map(ids.map((id) => [id, true])))).toMatchObject({
    eligible: false,
    regressions: 1,
  });
});
