import { administrative, chAdmin } from "../../packages/db/src/management.ts";
import { id, owner, identity, workspace } from "./catalog.ts";
import { competition } from "./competition.ts";
import { intelligence } from "./intelligence.ts";
import { strategy } from "./strategy.ts";
import { telemetry } from "./telemetry.ts";

import { seedRadar } from "./radar.ts";
import { seedPivot } from "./pivot.ts";
import { seedLaunch } from "./launch.ts";
import { seedAttribution } from "./attribution.ts";

const started = performance.now();
const reset = process.argv.includes("--reset");
await administrative(async (db) => {
  const {
    rows: [existing],
  } = await db.query("SELECT slug, settings FROM workspaces WHERE id=$1", [workspace]);
  if (existing) {
    if (
      existing.slug !== "acme-ai-saas" ||
      existing.settings.seed !== 20260401 ||
      !existing.settings.demo_mode
    )
      throw new Error("Refusing to replace a non-demo workspace");
    if (!reset) {
      console.info("Acme demo already initialized. Use --reset to refresh only the demo data.");
      return;
    }
  }
  await db.query("BEGIN");
  try {
    if (existing) {
      // Clear dependent append-only records before their FK parents. Only the
      // isolated demo workspace is eligible for an administrator refresh.
      for (const table of ["ai_mutation_ledger", "competitor_diffs", "competitor_snapshots"])
        await db.query(`DELETE FROM ${table} WHERE workspace_id=$1`, [workspace]);
      await db.query("DELETE FROM workspaces WHERE id=$1", [workspace]);
    }
    // The PG commit is the ready marker. On retry after partial analytics
    // writes, clear both source and aggregate partitions before replaying.
    for (const table of [
      "product_signals",
      "ai_eval_traces",
      "surface_metrics_1m",
      "surface_metrics_1h",
      "signal_facets_1h",
      "ai_eval_rollups_1h",
    ]) {
      const rows = await chAdmin(
        `SELECT count() FROM prodspan.${table} WHERE workspace_id={workspace:UUID}`,
        { workspace },
      );
      if (Number(rows))
        await chAdmin(
          `ALTER TABLE prodspan.${table} DELETE WHERE workspace_id={workspace:UUID} SETTINGS mutations_sync=2`,
          { workspace },
        );
    }
    await identity(db);
    await telemetry(db);
    await strategy(db);
    await competition(db);
    await intelligence(db);
    await seedRadar(db, workspace, id(11), owner);
    await seedPivot(db, workspace, id(11), owner);
    await seedLaunch(db, workspace, id(11), owner);
    await seedAttribution(db, workspace, id(11));
    await db.query("COMMIT");
    console.info(`Acme demo ready in ${((performance.now() - started) / 1000).toFixed(2)}s`);
  } catch (error) {
    await db.query("ROLLBACK");
    throw error;
  }
});
