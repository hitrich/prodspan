import { z } from "zod";
import { computeCanonicalSnapshotSha256 as sha } from "@prodspan/security";
import { injected } from "../grounding/injection-guard.js";
import { skills } from "./skills.js";

// Mine the shape of human corrections. Customer text and patch values cannot become instructions.
const correction = z.object({
  id: z.string().uuid(),
  patch_ops: z.array(z.object({ path: z.string() }).passthrough()),
  applied_patch_ops: z.array(z.object({ path: z.string() }).passthrough()),
});
const guidance = {
  criteria:
    "Include an observable threshold, time window and stop condition when proposing acceptance criteria.",
  economics: "Label the currency, period and evidence for financial estimates. Leave unmeasured values open.",
  risk: "Name the strongest contrary evidence and an assumption that could reverse this recommendation.",
  status: "Keep the current state unless the evidence establishes every transition criterion.",
  scope: "State the affected user and the single observable outcome before suggesting a change.",
};
export function mineOverrides(slug: string, data: unknown) {
  const skill = skills.find((s) => s.id === slug);
  if (!skill) throw new Error("Unknown skill");
  const batch = [
    ...new Map(
      z
        .array(correction)
        .parse(data)
        .map((row) => [row.id, row]),
    ).values(),
  ].slice(0, 15);
  if (batch.length < 5) return [];
  const groups = new Map<keyof typeof guidance, Set<string>>();
  for (const row of batch) {
    const before = new Map(row.patch_ops.map((op) => [op.path, sha(op)]));
    const after = new Map(row.applied_patch_ops.map((op) => [op.path, sha(op)]));
    for (const path of new Set([...before.keys(), ...after.keys()])) {
      if (before.get(path) === after.get(path)) continue;
      const k = /criteria|eval|target/.test(path)
        ? "criteria"
        : /cost|arr|budget|price/.test(path)
          ? "economics"
          : /risk|confidence|hypothesis/.test(path)
            ? "risk"
            : /status|lifecycle/.test(path)
              ? "status"
              : "scope";
      const ids = groups.get(k) ?? new Set<string>();
      ids.add(row.id);
      groups.set(k, ids);
    }
  }
  // Reflect on the most frequent failures and the ones that are easy to miss.
  // Every candidate in a generation has the same training IDs. No held-out
  // examples or customer text enter the prompt prefix.
  const ranked = [...groups].sort((a, b) => b[1].size - a[1].size || a[0].localeCompare(b[0])).slice(0, 3);
  const ids = [...new Set([...groups.values()].flatMap((set) => [...set]))].sort();
  if (ids.length < 5 || !ranked.length) return [];
  const focus = ranked[0]![0];
  const checks = {
    criteria: "Before suggesting acceptance criteria, state how to measure failure and when to stop.",
    economics: "Check every dollar estimate against its source and show the effect of a lower adoption rate.",
    risk: "Identify the missing evidence most likely to reverse the recommendation.",
    status: "Identify the evidence for the next state. Ask for confirmation when it is missing.",
    scope: "Name the affected user. Exclude unrelated changes and give one measurable success condition.",
  };
  const variants = new Set([guidance[focus], checks[focus], ranked.map(([k]) => guidance[k]).join("\n- ")]);
  return [...variants].flatMap((text) => {
    const diff = "## Workspace review notes\n- " + text;
    if (injected(diff) || Buffer.byteLength(skill.markdown + "\n" + diff) > 4800) return [];
    return [{ ids, diff, hash: sha([skill.sha256, diff]) }];
  });
}
const rating = z
  .object({ trace_id: z.string().min(1), baseline: z.boolean(), candidate: z.boolean() })
  .strict();
export const panelSchema = z
  .object({
    eval_suite_id: z.string().min(1).max(128),
    candidate_sha256: z.string().regex(/^[0-9a-f]{64}$/),
    judges: z
      .array(z.object({ judge_id: z.string().min(1), ratings: z.array(rating).min(1).max(5000) }).strict())
      .length(3),
  })
  .strict();
type Calibration = {
  judge_id: string;
  status: string;
  cohen_kappa: number;
  tpr: number;
  tnr: number;
  real_trace_ratio: number;
};
export function evaluateCandidate(
  passed: number,
  hash: string,
  input: unknown,
  calibrations: Calibration[],
  heldOut: Map<string, boolean>,
) {
  const panel = panelSchema.parse(input);
  if (panel.candidate_sha256 !== hash || new Set(panel.judges.map((j) => j.judge_id)).size !== 3)
    throw new Error("Candidate or panel mismatch");
  const trusted = panel.judges.every((j) => {
    const c = calibrations.find((c) => c.judge_id === j.judge_id);
    const ids = new Set(j.ratings.map((r) => r.trace_id));
    if (
      ids.size !== j.ratings.length ||
      !ids.size ||
      ids.size !== heldOut.size ||
      j.ratings.some((r) => !heldOut.has(r.trace_id))
    )
      throw new Error("Each judge must score the same complete held-out set once");
    return (
      c?.status === "trusted" &&
      Number(c.cohen_kappa) >= 0.6 &&
      Number(c.tpr) + Number(c.tnr) >= 1.2 &&
      Number(c.real_trace_ratio) >= 0.8
    );
  });
  const real = [...heldOut.values()].filter(Boolean).length / heldOut.size;
  const counts = new Map<string, [number, number]>();
  for (const j of panel.judges)
    for (const r of j.ratings) {
      const pair = counts.get(r.trace_id) ?? [0, 0];
      pair[0] += Number(r.baseline);
      pair[1] += Number(r.candidate);
      counts.set(r.trace_id, pair);
    }
  const before = [...counts.values()].filter((x) => x[0] >= 2).length,
    after = [...counts.values()].filter((x) => x[1] >= 2).length;
  const regressions = [...counts.values()].filter(([base, next]) => base >= 2 && next < 2).length;
  const lift = (100 * (after - before)) / heldOut.size;
  return {
    eligible: passed === 54 && trusted && real >= 0.8 && lift >= 15 && !regressions,
    regressions,
    real,
    lift,
    trusted,
    before,
    after,
    n: heldOut.size,
    judges: panel.judges.map((j) => j.judge_id),
    hash,
    suite: panel.eval_suite_id,
    panelHash: sha(panel),
  };
}
