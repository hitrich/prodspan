import type { PoolClient } from "@prodspan/db";
import { skills } from "./skills.js";
import { mineOverrides } from "./evolution.js";

// Manual and scheduled mining share one tenant lock. Only the CLI can run the
// gate, and only a human owner can approve a winning candidate.
export async function harvestSkills(db: PoolClient, ws: string) {
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [ws]);
  const corrections = (
    await db.query(`
    WITH feedback AS (
      SELECT l.id,l.patch_ops,CASE WHEN l.status='approved' THEN l.applied_patch_ops ELSE '[]'::jsonb END applied_patch_ops,
        coalesce(m.lens,(SELECT e.lens FROM expert_messages e WHERE e.thread_id=t.id AND e.role='assistant'
         AND e.pending_actions @> jsonb_build_array(jsonb_build_object('mutationId',l.id)) LIMIT 1),t.lens) AS lens,
        coalesce(undo.applied_at,l.reviewed_at) AS corrected
      FROM ai_mutation_ledger l JOIN expert_threads t ON t.id=l.thread_id
      LEFT JOIN expert_messages m ON m.id=l.message_id
      LEFT JOIN ai_mutation_ledger undo ON undo.id=l.rolled_back_by_mutation_id
      WHERE t.deleted_at IS NULL AND l.target_entity_type NOT IN ('workspace_skill_override','workspace_charter')
       AND (l.status IN ('rejected','rolled_back') OR
         (l.status='approved' AND l.reviewed_by IS NOT NULL AND l.patch_ops<>l.applied_patch_ops))
       AND coalesce(undo.applied_at,l.reviewed_at)>=now()-interval '14 days'
    )
    SELECT * FROM (SELECT *,row_number() OVER (PARTITION BY lens ORDER BY corrected DESC,id) num FROM feedback) f
    WHERE num<=15 ORDER BY lens,num`)
  ).rows;
  let created = 0;
  for (const skill of skills) {
    for (const candidate of mineOverrides(
      skill.id,
      corrections.filter((row) => row.lens === skill.lens),
    )) {
      const result = await db.query(
        `INSERT INTO skill_evolution_runs(workspace_id,skill_slug,status,mined_override_ids,candidate_diff_md)
        SELECT $1,$2,'evaluating',$3,$4 WHERE NOT EXISTS(SELECT 1 FROM skill_evolution_runs
          WHERE skill_slug=$2 AND candidate_diff_md=$4 AND (status IN ('evaluating','proposed_hitl','applied') OR mined_override_ids=$3))`,
        [ws, skill.id, candidate.ids, candidate.diff],
      );
      created += result.rowCount ?? 0;
    }
  }
  return created;
}
