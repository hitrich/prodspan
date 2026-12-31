import type { FastifyInstance } from "fastify";
import { withWorkspace } from "@prodspan/db";
import { skills, harvestSkills } from "@prodspan/ai-expert";
import { computeCanonicalSnapshotSha256 as sha } from "@prodspan/security";
import { auth } from "./auth";
import { auditIn, requireRole, problem } from "./http";
export function evolutionRoutes(app: FastifyInstance) {
  app.get("/v1/ai/watchdogs", async (r) => {
    const p = auth(r, "session");
    return withWorkspace(
      p.workspace_id,
      async (db) =>
        (
          await db.query(
            "SELECT metadata_json,created_at FROM audit_logs WHERE action='watchdogs.changed' ORDER BY created_at DESC LIMIT 1",
          )
        ).rows[0] ?? {},
    );
  });
  app.get("/v1/ai/skills/evolution", async (r) => {
    const p = auth(r, "session");
    requireRole(p, "product_lead");
    return withWorkspace(p.workspace_id, async (db) => {
      const runs = (
        await db.query(`SELECT id,skill_slug,status,candidate_diff_md,cardinality(mined_override_ids) AS overrides,
        golden_eval_pass_rate,judge_panel_lift_pct,staged_mutation_id,created_at FROM skill_evolution_runs ORDER BY created_at DESC LIMIT 30`)
      ).rows;
      return runs.map((row) => ({
        ...row,
        candidate_sha256: sha([skills.find((s) => s.id === row.skill_slug)?.sha256, row.candidate_diff_md]),
      }));
    });
  });
  app.post("/v1/ai/skills/evolution", async (r) => {
    const p = auth(r, "session", true);
    requireRole(p, "owner");
    if (p.agent_id || p.api_key_id) problem(403, "Owner session required");
    return withWorkspace(p.workspace_id, async (db) => {
      const created = await harvestSkills(db, p.workspace_id);
      await auditIn(db, p, "skills.mined", "workspace", p.workspace_id, { created });
      return { created };
    });
  });
}
