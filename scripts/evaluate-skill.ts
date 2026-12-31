import { runGoldenSuite } from "../evals/ci-gate.js";
import { offlineModels } from "../packages/ai-expert/src/runtime/providers.js";
import {
  replayRevisions,
  replaySchema,
  reflectOnOverrides,
} from "../packages/ai-expert/src/runtime/replay.js";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { withWorkspace, closeDb } from "../packages/db/src/index.js";
import {
  skills,
  panelSchema,
  evaluateCandidate,
  IronLawEnforcer,
  charterFor,
  PolygraphVerifier,
  compilePrompt,
  injected,
} from "../packages/ai-expert/src/index.js";
import { computeCanonicalSnapshotSha256 as sha } from "../packages/security/src/autonomy-policy.js";

// This is an operator task. Neither a browser nor a model may submit its own gate results.
const [, , ws, id, file] = process.argv;
if (!ws || !id || !file) throw new Error("Usage: pnpm skills:evaluate <workspace> <run> <panel.json>");
const local = process.argv[5] === "--local";
const input = JSON.parse(readFileSync(file === "-" ? 0 : file, "utf8"));
try {
  const rows = await withWorkspace(
    ws,
    async (db) =>
      (
        await db.query<{
          id: string;
          skill_slug: string;
          candidate_diff_md: string;
          mined_override_ids: string[];
        }>(
          `SELECT id,skill_slug,candidate_diff_md,mined_override_ids FROM skill_evolution_runs WHERE status='evaluating'
      AND (skill_slug,mined_override_ids)=(SELECT skill_slug,mined_override_ids FROM skill_evolution_runs WHERE id=$1 AND status='evaluating')
     ORDER BY id`,
          [id],
        )
      ).rows,
  );
  const s = skills.find((s) => s.id === rows[0]?.skill_slug);
  if (!s || rows.length > 3) throw new Error("No pending generation");
  const charter = await charterFor(ws);
  const laws = new IronLawEnforcer(charter);
  if (
    !laws
      .check(["required"], [], { cardType: "unicorn_opportunity_card" }, "Great idea", 0, 0)
      .some((e) => e.includes("missing_tool"))
  )
    throw new Error("Iron laws disabled");
  const base = s.markdown;
  const batch = rows[0]!.mined_override_ids;
  if (local && process.argv.includes("--reflect") && rows.length < 3) {
    const [reflector] = await offlineModels(ws, "entailment_and_routing");
    if (!reflector) throw new Error("Configure a local model for the reflection step");
    const edits = await withWorkspace(
      ws,
      async (db) =>
        (
          await db.query(
            "SELECT target_entity_type,status,polygraph_verdict,patch_ops,applied_patch_ops FROM ai_mutation_ledger WHERE id=ANY($1::uuid[]) ORDER BY id",
            [batch],
          )
        ).rows,
    );
    const diff = await reflectOnOverrides(base, edits, reflector);
    if (!rows.some((row) => row.candidate_diff_md === diff)) {
      const addition = await withWorkspace(ws, async (db) => {
        await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [ws]);
        const count = (
          await db.query(
            "SELECT id FROM skill_evolution_runs WHERE skill_slug=$1 AND mined_override_ids=$2 AND status='evaluating'",
            [s.id, batch],
          )
        ).rowCount;
        if (count !== rows.length) throw new Error("The generation changed during reflection");
        return (
          await db.query(
            `INSERT INTO skill_evolution_runs(workspace_id,skill_slug,status,mined_override_ids,candidate_diff_md)
          VALUES($1,$2,'evaluating',$3,$4) RETURNING id,skill_slug,mined_override_ids,candidate_diff_md`,
            [ws, s.id, batch, diff],
          )
        ).rows[0];
      });
      rows.push(addition);
    }
  }
  const variants: { id: string; diff: string; hash: string; passed: number }[] = [];
  for (const row of rows) {
    const diff = row.candidate_diff_md,
      hash = sha([s.sha256, diff]);
    const prompt = compilePrompt(s.lens, "workspace", "overview", ["example"], "review", "", "", diff);
    if (injected(diff) || Buffer.byteLength(prompt.zones[2]!) > 4800)
      throw new Error("Invalid skill revision");
    // Run the complete deterministic suite against each candidate in the CLI process only.
    s.markdown = prompt.zones[2]!;
    try {
      variants.push({ id: row.id, hash, diff, passed: await runGoldenSuite() });
    } finally {
      s.markdown = base;
    }
  }
  const replay = local ? replaySchema.parse(input) : null;
  const panels = local ? [] : (Array.isArray(input) ? input : [input]).map((p) => panelSchema.parse(p));
  const suite = replay?.eval_suite_id ?? panels[0]?.eval_suite_id;
  if (!suite) throw new Error("Missing evaluation suite");
  const load = async (db: import("../packages/db/src/index.js").PoolClient) => {
    const calibrations = (
      await db.query(
        `SELECT DISTINCT ON(judge_id) * FROM eval_judge_calibrations
     WHERE eval_suite_id=$1 ORDER BY judge_id,created_at DESC`,
        [suite],
      )
    ).rows;
    const labels = (
      await db.query(
        `SELECT trace_id,bool_and(is_real) AS real FROM eval_trace_annotations WHERE eval_suite_id=$1
     AND split_role='test_held_out' AND verdict<>'defer' GROUP BY trace_id`,
        [suite],
      )
    ).rows;
    return { calibrations, heldOut: new Map<string, boolean>(labels.map((l) => [l.trace_id, l.real])) };
  };
  if (replay) {
    const [author] = await offlineModels(ws, "deep_product_strategy");
    const judges = (await offlineModels(ws, "independent_verifier")).slice(0, 3);
    const { calibrations, heldOut } = await withWorkspace(ws, load);
    if (
      !author ||
      judges.some((j) => !calibrations.some((c) => c.judge_id === j.model && c.status === "trusted"))
    )
      throw new Error("Configure a local author and three calibrated local judges");
    if (
      replay.cases.length !== heldOut.size ||
      new Set(replay.cases.map((c) => c.trace_id)).size !== heldOut.size ||
      replay.cases.some((c) => !heldOut.has(c.trace_id))
    )
      throw new Error("Replay must cover the held-out set exactly once");
    if (variants.some((v) => v.passed !== 54)) throw new Error("A candidate failed safety checks");
    panels.push(
      ...(await replayRevisions(s.lens, variants, replay, author, judges, JSON.stringify(charter))),
    );
  }
  if (panels.length !== variants.length || panels.some((p) => p.eval_suite_id !== suite))
    throw new Error("Provide one paired panel per candidate in this generation");
  const panelIds = (p: (typeof panels)[number]) => sha(p.judges.map((j) => j.judge_id).sort());
  if (panels.some((p) => panelIds(p) !== panelIds(panels[0]!)))
    throw new Error("All candidates must use the same three judges");
  await withWorkspace(ws, async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [ws]);
    const pending = await db.query(
      "SELECT id FROM skill_evolution_runs WHERE skill_slug=$1 AND mined_override_ids=$2 AND status='evaluating' FOR UPDATE",
      [s.id, batch],
    );
    if (
      pending.rowCount !== variants.length ||
      pending.rows.some((row) => !variants.some((v) => v.id === row.id))
    )
      throw new Error("Already evaluated");
    const { calibrations, heldOut } = await load(db);
    const ranked = variants
      .map((v) => ({
        ...v,
        result: evaluateCandidate(
          v.passed,
          v.hash,
          panels.find((p) => p.candidate_sha256 === v.hash),
          calibrations,
          heldOut,
        ),
      }))
      .sort((a, b) => b.result.lift - a.result.lift || a.diff.length - b.diff.length);
    const winner = ranked.find((v) => v.result.eligible);
    const ledgerId = randomUUID();
    let before;
    for (const v of ranked) {
      const snapshot = (
        await db.query(
          `UPDATE skill_evolution_runs AS t SET status=$2,golden_eval_pass_rate=$3,judge_panel_lift_pct=$4,
        panel_json=$5,staged_mutation_id=$6 WHERE id=$1 RETURNING to_jsonb(t) AS data`,
          [
            v.id,
            v === winner ? "proposed_hitl" : "gated_failed",
            v.passed / 54,
            v.result.lift,
            v.result,
            v === winner ? ledgerId : null,
          ],
        )
      ).rows[0].data;
      if (v === winner) before = snapshot;
    }
    if (!winner) {
      console.error("No qualifying revision");
      process.exitCode = 1;
      return;
    }
    const { hash, result } = winner;
    const evidence = [{ citationId: "ev_calc_" + hash.slice(0, 12), ...result }];
    const verdict = await new PolygraphVerifier().verify(evidence, charter, {
      skill: s.id,
      revision: winner.diff,
    });
    if (verdict.verdict !== "verified_pass") throw new Error("Vetoed skill");
    await db.query(
      `INSERT INTO ai_mutation_ledger(id,workspace_id,target_entity_type,target_entity_id,
      title,rationale,epistemic_class,patch_ops,before_snapshot,before_snapshot_sha256,autonomy_tier,origin_agent,citations_json,
      delta_first_summary,polygraph_verdict,polygraph_report_json)
      VALUES ($1,$2,'workspace_skill_override',$3,$4,$5,'deterministic_computation',
       '[{"op":"replace","path":"/status","value":"applied"}]',$6,$7,'tier_2_strict_hitl','custom_mcp',$8,$9,$10,$11)`,
      [
        ledgerId,
        ws,
        winner.id,
        "Review " + s.id + " skill",
        winner.diff,
        before,
        sha(before),
        JSON.stringify(evidence),
        "54/54 checks · +" + result.lift.toFixed(1) + " points · Owner review required",
        verdict.verdict,
        verdict,
      ],
    );
    console.log("Staged for owner review", ledgerId);
  });
} finally {
  await closeDb();
}
