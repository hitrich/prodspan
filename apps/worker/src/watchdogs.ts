import { Queue, UnrecoverableError, Worker } from "bullmq";
import { prefix, redis, redisConfig } from "@prodspan/connectors";
import { withWorkspace } from "@prodspan/db";

export class WorkspaceDaemonCeiling {
  async reserve(ws: string, micros: number) {
    if (!Number.isSafeInteger(micros) || micros < 0)
      throw new UnrecoverableError("Invalid watchdog reservation");
    const key = "prodspan:watchdog:usd:" + ws + ":" + new Date().toISOString().slice(0, 10);
    const accepted = await redis().eval(
      `local n=tonumber(redis.call("GET",KEYS[1]) or "0")
    if n+tonumber(ARGV[1])>2500000 then return 0 end
    redis.call("INCRBY",KEYS[1],ARGV[1]);redis.call("EXPIRE",KEYS[1],172800);return 1`,
      1,
      key,
      micros,
    );
    if (accepted !== 1) throw new UnrecoverableError("WATCHDOG_DAILY_LIMIT");
  }
}
export async function inspectWorkspace(ws: string) {
  await new WorkspaceDaemonCeiling().reserve(ws, 0);
  // One workspace snapshot, no provider or outbound network calls. Persist changes only.
  return withWorkspace(ws, async (db) => {
    const snapshot = (
      await db.query(`SELECT
    (SELECT sum(cached_prompt_tokens)::float8/nullif(sum(prompt_tokens),0)<.65 FROM expert_messages
      WHERE role='assistant' AND prompt_tokens>=1024 AND created_at>=now()-interval '1 day') IS TRUE AS cache_drop,
    (SELECT count(*)::int FROM strategic_bets WHERE shipped_at<=now()-interval '30 days' AND deleted_at IS NULL
      AND status='shipped' AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(outcome_ledger) outcome
       WHERE outcome->>'checkpoint_days'='30')) AS stale_bets,
    (SELECT count(*)::int FROM (SELECT content_sha256,lag(content_sha256) OVER(PARTITION BY source_id ORDER BY fetched_at,id) prev,fetched_at FROM competitor_snapshots
       WHERE source_id IS NOT NULL AND fetched_at>=now()-interval '31 days') changes
       WHERE prev<>content_sha256 AND fetched_at>now()-interval '1 day') AS changed_sources,
    (SELECT count(*)>=2 FROM audit_logs WHERE action='ai_mutation.circuit_breaker' AND created_at>now()-interval '30 minutes') AS circuit_oscillation,
    (SELECT count(*)::int FROM ai_connections WHERE connection_kind IN ('cli_agent_bridge','mcp_external_client')
       AND deleted_at IS NULL AND revoked_at IS NULL AND status='connected' AND coalesce(last_heartbeat_at,created_at)<now()-interval '5 minutes') AS dead_bridges,
    (SELECT count(*)::int FROM (SELECT DISTINCT ON(eval_suite_id,judge_id) status FROM eval_judge_calibrations
      ORDER BY eval_suite_id,judge_id,created_at DESC) j WHERE status IN ('drifted','rejected_synthetic_trap')) AS drifting_judges`)
    ).rows[0];
    await db.query(
      `INSERT INTO audit_logs(workspace_id,action,resource_type,resource_id,metadata_json)
     SELECT $1,'watchdogs.changed','workspace',$1,$2::jsonb WHERE (SELECT metadata_json FROM audit_logs
       WHERE action='watchdogs.changed' ORDER BY created_at DESC LIMIT 1) IS DISTINCT FROM $2::jsonb`,
      [ws, snapshot],
    );
    return snapshot;
  });
}
export function watchWorkspaces() {
  const options = { prefix, connection: redisConfig() };
  const queue = new Queue<{ ws: string }>("workspace-watchdogs", options);
  const worker = new Worker<{ ws: string }>("workspace-watchdogs", (job) => inspectWorkspace(job.data.ws), {
    ...options,
    concurrency: 1,
  });
  worker.on("error", (e) => console.warn("Watchdogs unavailable", e.name));
  queue.on("error", (e) => console.warn("Watchdog queue unavailable", e.name));
  // Failed jobs remain in BullMQ for inspection. Poison jobs never automatically retry.
  return {
    worker,
    enqueue: (ws: string) =>
      queue.add(
        "inspect",
        { ws },
        {
          jobId: ws + "-" + Math.floor(Date.now() / 300000),
          attempts: 3,
          backoff: { type: "exponential", delay: 5000 },
          removeOnComplete: { age: 600 },
          removeOnFail: { count: 1000 },
        },
      ),
    close: async () => {
      await worker.close();
      await queue.close();
    },
  };
}
