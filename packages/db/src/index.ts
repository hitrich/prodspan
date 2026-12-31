import { createHash } from "node:crypto";
import pg, { type PoolClient } from "pg";
import { closeDesktopAnalytics } from "./desktop-analytics.ts";
import { execute } from "./clickhouse.ts";
export { chQuery } from "./clickhouse.ts";
export * from "./attribution.ts";
export { getLaunchRetention } from "./launch-retention.ts";
export type { PoolClient } from "pg";
export { artifact, readArtifact } from "./artifacts.ts";

export const DEMO_WORKSPACE_ID = "01950000-0000-7000-8000-000000000001";
export const CUTROOM_WORKSPACE_ID = "01950001-0000-7000-8000-000000000001";
export const DEMO_USER_ID = "01950000-0000-7000-8000-000000000002";
export const DEMO_ISSUE_ID = "01950000-0000-7000-8000-000000000101";

export const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  // HNSW applies workspace and surface predicates after the index scan.
  // Enlarge the search adaptively so a small tenant can fill its top-K.
  options: "-c hnsw.ef_search=64 -c hnsw.iterative_scan=relaxed_order -c hnsw.max_scan_tuples=20000",
  max: 10,
  idleTimeoutMillis: 15000,
  connectionTimeoutMillis: 5000,
  statement_timeout: 20000,
  idle_in_transaction_session_timeout: 30000,
});

pool.on("error", (error) => console.error("Idle database connection lost", error.name));

export async function withWorkspace<T>(workspaceId: string, run: (tx: PoolClient) => Promise<T>): Promise<T> {
  const tx = await pool.connect();
  let discard = false;
  try {
    await tx.query("BEGIN");
    await tx.query("SELECT set_config('app.current_workspace_id', $1::uuid::text, true)", [workspaceId]);
    const result = await run(tx);
    await tx.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await tx.query("ROLLBACK");
    } catch {
      discard = true;
    }
    throw error;
  } finally {
    tx.release(discard);
  }
}

export async function chInsert(
  table: "product_signals" | "ai_eval_traces",
  rows: readonly object[],
  replayScope = "",
): Promise<void> {
  if (table !== "product_signals" && table !== "ai_eval_traces") throw new TypeError("Invalid ingest table");
  for (let start = 0; start < rows.length; start += 5000) {
    const block = rows
      .slice(start, start + 5000)
      .map((row) => JSON.stringify(row))
      .join("\n");
    const role = table === "ai_eval_traces" && process.env.CLICKHOUSE_EVAL_PASSWORD ? "eval" : "writer";
    // The hash includes workspace IDs in the serialized payload. A deliberately
    // recreated demo gets a fresh replay scope, even within the same minute.
    const token = createHash("sha256")
      .update(table + "\0" + replayScope + "\0")
      .update(block)
      .digest("hex");
    await execute(
      role,
      `INSERT INTO prodspan.${table} SETTINGS insert_deduplication_token='${token}',
      deduplicate_blocks_in_dependent_materialized_views=1,
      date_time_input_format='best_effort' FORMAT JSONEachRow`,
      {},
      undefined,
      "prodspan",
      block,
    );
  }
}

export async function eraseSignals(workspaceId: string, actorHash: string): Promise<void> {
  if (!actorHash.trim()) throw new Error("An actor identifier is required");
  for (const table of ["product_signals", "ai_eval_traces"]) {
    await execute(
      "eraser",
      `DELETE FROM prodspan.${table}
      WHERE workspace_id={workspaceId:UUID} AND user_id={actorHash:String}
      SETTINGS lightweight_deletes_sync=2`,
      { workspaceId, actorHash },
    );
  }
  // Visibility is already masked on both tables. Queue the on-disk rewrite
  // separately so the HTTP request does not wait for every part to merge.
  for (const table of ["product_signals", "ai_eval_traces"]) {
    await execute(
      "eraser",
      `ALTER TABLE prodspan.${table} DELETE
      WHERE workspace_id={workspaceId:UUID} AND user_id={actorHash:String} SETTINGS mutations_sync=0`,
      { workspaceId, actorHash },
    );
  }
}

export async function closeDb() {
  closeDesktopAnalytics();
  await pool.end();
}
