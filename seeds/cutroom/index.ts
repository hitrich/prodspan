import assert from "node:assert/strict";
import { closeDb, DEMO_WORKSPACE_ID, getAttributionRollups } from "../../packages/db/src/index.ts";
import { administrative, chAdmin } from "../../packages/db/src/management.ts";
import { annual, catalog, owner, seed, workspace } from "./catalog.ts";
import { telemetry } from "./telemetry.ts";
import { strategy } from "./strategy.ts";
import { radar } from "./radar.ts";
import { attribution, launch, totals } from "./launch.ts";
import { pivot } from "./pivot.ts";
import { competition } from "./competition.ts";
import { review } from "./review.ts";

if (process.env.PRODSPAN_DEMO !== "true") throw new Error("Cutroom requires a demo instance.");
const reset = process.argv.includes("--reset");
try {
  await administrative(async (db) => {
    const base = await db.query(
      `SELECT 1 FROM workspaces w JOIN workspace_members m ON w.id=m.workspace_id JOIN users u ON m.user_id=u.id
      WHERE w.id=$1 AND w.slug='acme-ai-saas' AND w.settings->>'demo_mode'='true' AND w.settings->>'seed'='20260401'
      AND m.user_id=$2 AND m.deleted_at IS NULL AND m.role='owner' AND u.oidc_provider='demo' AND u.oidc_subject='acme-owner' AND u.deleted_at IS NULL`,
      [DEMO_WORKSPACE_ID, owner],
    );
    if (!base.rowCount) throw Error("Seed the Acme demo first. Only its synthetic owner can access Cutroom.");
    await db.query("BEGIN");
    try {
      const existing = (
        await db.query("SELECT id,slug,settings FROM workspaces WHERE id=$1 OR slug='cutroom' FOR UPDATE", [
          workspace,
        ])
      ).rows;
      if (existing.length) {
        const w = existing[0];
        if (
          existing.length !== 1 ||
          w.id !== workspace ||
          w.slug !== "cutroom" ||
          w.settings.seed !== seed ||
          w.settings.demo_mode !== true
        )
          throw Error("Refusing to replace a workspace that is not the Cutroom demo.");
        if (!reset) {
          await db.query("ROLLBACK");
          console.info("Cutroom AI already exists. Keeping your demo edits.");
          return;
        }
        for (const table of ["ai_mutation_ledger", "competitor_diffs", "competitor_snapshots"])
          await db.query("DELETE FROM " + table + " WHERE workspace_id=$1", [workspace]);
        await db.query("DELETE FROM workspaces WHERE id=$1", [workspace]);
      }
      // PostgreSQL commits last. Recover a partially written analytics batch
      // on retry, always narrowed to the reserved sample UUID.
      for (const table of [
        "product_signals",
        "ai_eval_traces",
        "surface_metrics_1m",
        "surface_metrics_1h",
        "signal_facets_1h",
        "ai_eval_rollups_1h",
      ]) {
        const scope = "prodspan." + table + " WHERE workspace_id={workspace:UUID}";
        if (Number(await chAdmin("SELECT count() FROM " + scope, { workspace })))
          await chAdmin(
            "ALTER TABLE prodspan." +
              table +
              " DELETE WHERE workspace_id={workspace:UUID} SETTINGS mutations_sync=2",
            { workspace },
          );
      }
      await catalog(db);
      await strategy(db);
      await radar(db);
      await telemetry(db);
      await competition(db);
      await attribution();
      await pivot(db);
      await launch(db);
      await review(db);
      const rollups = await getAttributionRollups(workspace, { days: 7 });
      assert.equal(rollups.length, 4);
      for (const [field, expected] of [
        ["impressions", totals("views")],
        ["landing_visits", totals("visits")],
        ["signups", totals("signups")],
        ["activated_users", totals("exports")],
        ["paywall_views", totals("paywalls")],
        ["paid_conversions", totals("paid")],
        ["attributed_arr_usd", annual(totals("paid"))],
        ["total_spend_usd", totals("spend")],
      ] as const)
        assert.equal(
          rollups.reduce((n, r) => n + Number(r[field]), 0),
          expected,
          field,
        );
      await db.query("COMMIT");
      console.info("Cutroom AI is ready. Open /launch?sample=cutroom");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
  });
} finally {
  await closeDb();
}
