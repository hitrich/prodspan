import { createServer } from "node:http";
import { harvestSkills } from "@prodspan/ai-expert";
import { runDueBriefings } from "@prodspan/ai-expert/briefing";
import {
  type Batch,
  closeMonitors,
  closeNotifications,
  closeQueues,
  closeSync,
  enqueueDueSync,
  evaluateRules,
  flush,
  ingestQueue,
  inspectPressure,
  releaseReservation,
  monitorWorkspace,
  notificationWorker,
  notifyBriefing,
  prefix,
  queueName,
  redis,
  redisConfig,
  saveExhausted,
  syncWorker,
} from "@prodspan/connectors";
import { chQuery, closeDb, DEMO_WORKSPACE_ID, pool, withWorkspace } from "@prodspan/db";
import { evaluateDueOutcomes } from "@prodspan/domain/outcomes";
import { Worker } from "bullmq";

import { watchWorkspaces } from "./watchdogs";
const watchdogs = watchWorkspaces();
const poller = syncWorker();
const alerts = notificationWorker();
let delivered = 0;
let failed = 0;
let seconds = 0;
const redactions = new Map<string, number>();
const worker = new Worker<Batch>(
  queueName,
  async (job) => {
    try {
      const start = performance.now();
      await flush(job.data);
      seconds += (performance.now() - start) / 1000;
      delivered += job.data.signals.length;
      for (const s of job.data.signals)
        for (const type of s.provenance.redacted_types) {
          redactions.set(type, (redactions.get(type) ?? 0) + 1);
        }
    } catch (error) {
      failed++;
      if (job.attemptsMade + 1 >= (job.opts.attempts ?? 1)) {
        await saveExhausted(job.data, job.attemptsMade + 1);
        await releaseReservation(redis(), ingestQueue().toKey("wait"), job.data.reservation);
      }
      throw error;
    }
  },
  { prefix, connection: redisConfig(), concurrency: 1 },
);
worker.on("error", (error) => console.warn("Ingest queue error", error.name));
worker.on("failed", (job, error) =>
  console.warn("Ingest batch failed", job?.id, error.name, (error as { code?: string }).code),
);
const tenants = (process.env.PRODSPAN_WORKSPACES || "").split(",").filter(Boolean);
if (process.env.PRODSPAN_DEMO === "true" && !tenants.includes(DEMO_WORKSPACE_ID))
  tenants.push(DEMO_WORKSPACE_ID);
const tasks = new Set<Promise<void>>();
function schedule(run: (workspace: string) => Promise<unknown>, ms: number) {
  let busy = false;
  const tick = () => {
    if (busy || process.env.PRODSPAN_READ_ONLY === "true") return;
    busy = true;
    const task = (async () => {
      const enrolled = await redis()
        .smembers("prodspan:workspaces")
        .catch(() => []);
      for (const workspace of new Set([...tenants, ...enrolled])) {
        try {
          await run(workspace);
        } catch (error) {
          console.warn("Scheduled task failed", run.name, (error as Error).name);
        }
      }
    })().finally(() => {
      tasks.delete(task);
      busy = false;
    });
    tasks.add(task);
  };
  tick();
  return setInterval(tick, ms);
}
const timers = [
  schedule(watchdogs.enqueue, 300000),
  schedule((ws) => withWorkspace(ws, (db) => harvestSkills(db, ws)), 86400000),
  schedule(enqueueDueSync, 60000),
  schedule((ws) => runDueBriefings(ws, notifyBriefing), 60000),
  schedule(evaluateRules, 60000),
  schedule(evaluateDueOutcomes, 3600000),
  schedule(monitorWorkspace, 60000),
];
// Probe the dependencies required to drain the queues. Coalesce concurrent checks when
// a database is unreachable so a failed probe cannot exhaust the connection pool.
let inflight: Promise<boolean> | undefined;
function ready() {
  if (![worker, poller, alerts, watchdogs.worker].every((w) => w.isRunning() && !w.isPaused()))
    return Promise.resolve(false);
  return (inflight ??= Promise.all([redis().ping(), pool.query("SELECT 1"), chQuery("SELECT 1 AS ok")])
    .then(
      () => true,
      () => false,
    )
    .finally(() => {
      inflight = undefined;
    }));
}
const probe = createServer(async (req, res) => {
  if (req.url === "/metrics" && req.method === "GET") {
    try {
      const pressure = await inspectPressure(redis(), ingestQueue().toKey("wait"));
      const counts = await ingestQueue().getJobCounts("waiting", "active", "delayed", "failed");
      return res
        .writeHead(200, { "content-type": "text/plain; version=0.0.4" })
        .end(
          [
            "prodspan_ingest_pending_signals " + pressure.pending,
            "prodspan_clickhouse_write_p95_seconds " + pressure.p95 / 1000,
            "prodspan_ingest_pressure{level=" + JSON.stringify(pressure.level) + "} 1",
            "prodspan_exporter_flush_rows_total " + delivered,
            "prodspan_exporter_flush_duration_seconds_total " + seconds,
            "prodspan_exporter_flush_errors_total " + failed,
            ...Object.entries(counts).map(
              ([state, n]) => "prodspan_ingest_jobs{state=" + JSON.stringify(state) + "} " + n,
            ),
            ...[...redactions].map(
              ([type, n]) =>
                "prodspan_pii_redactions_total{redaction_type=" + JSON.stringify(type) + "} " + n,
            ),
            "",
          ].join("\n"),
        );
    } catch {
      return res.writeHead(503).end("unavailable");
    }
  }
  if (req.url !== "/healthz" || req.method !== "GET") return res.writeHead(404).end();
  const deadline = setTimeout(() => res.writeHead(503).end("timeout"), 2000);
  const ok = await ready();
  clearTimeout(deadline);
  if (!res.writableEnded) res.writeHead(ok ? 200 : 503).end(ok ? "ready" : "unavailable");
});
probe.listen(Number(process.env.WORKER_HEALTH_PORT || 4001), "0.0.0.0");

async function shutdown() {
  probe.close();
  timers.forEach(clearInterval);
  await Promise.all([worker.close(), poller.close(), alerts.close()]);
  await Promise.allSettled(tasks);
  await watchdogs.close();
  await closeNotifications();
  await closeMonitors();
  await closeSync();
  await closeQueues();
  await closeDb();
}
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);
