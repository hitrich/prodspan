import { withWorkspace } from "@prodspan/db";
import type { Batch } from "./queue.js";
import { sha } from "./scrubber.js";

/** Malformed input has no validated fields and may contain credentials anywhere.
 * Store a fingerprint and error index only. A corrected payload is required to replay. */
export async function saveInvalid(ws: string, rows: unknown[], errors: { index: number }[]) {
  if (!errors.length) return;
  const failed = errors.map(({ index }) => ({ index, digest: sha(JSON.stringify(rows[index]) ?? "null") }));
  await withWorkspace(ws, (db) =>
    db.query(
      `INSERT INTO ingest_dlq(workspace_id,source,idempotency_key,error_class,error_code,error_message,raw_payload)
    SELECT $1,'ingest',item->>'digest','permanent','INVALID_SIGNAL','Correct the signal and supply a replacement to replay.',item
    FROM jsonb_array_elements($2::jsonb) item`,
      [ws, JSON.stringify(failed)],
    ),
  );
}
export async function saveExhausted(batch: Batch, attempts: number) {
  const { workspace: ws, signals, replayId } = batch;
  await withWorkspace(ws, async (db) => {
    if (replayId) {
      await db.query(
        "UPDATE ingest_dlq SET status='pending',attempt_count=least(32767,attempt_count+$2) WHERE id=$1",
        [replayId, attempts],
      );
      return;
    }
    const rows = signals.map((s) => ({
      source: s.source,
      key: s.idempotency_key ?? s.signal_id,
      payload:
        Buffer.byteLength(JSON.stringify(s)) <= 65536 ? s : { signal_id: s.signal_id, truncated: true },
    }));
    await db.query(
      `INSERT INTO ingest_dlq(workspace_id,source,idempotency_key,error_class,error_code,error_message,attempt_count,raw_payload)
      SELECT $1,item->>'source',item->>'key','transient','SINK_FAILED','Storage did not acknowledge the delivery.', $3,item->'payload'
      FROM jsonb_array_elements($2::jsonb) item`,
      [ws, JSON.stringify(rows), attempts],
    );
  });
}
