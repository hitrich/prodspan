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
import { withWorkspace } from "@prodspan/db";
import { evaluateDueOutcomes } from "@prodspan/domain/outcomes";
import { Worker } from "bullmq";
import { watchWorkspaces } from "./watchdogs";

// Shares the API process, embedded databases and credentials. No health port,
// external service or separate background process is started.
export function startDesktopJobs() {
  if (process.env.PRODSPAN_DESKTOP !== "true") throw Error("Desktop jobs need an embedded workspace");
  const ingestion = new Worker<Batch>(
    queueName,
    async (job) => {
      try {
        await flush(job.data);
      } catch (err) {
        if (job.attemptsMade + 1 >= (job.opts.attempts ?? 1))
          await saveExhausted(job.data, job.attemptsMade + 1);
        throw err;
      }
    },
    { prefix, connection: redisConfig(), concurrency: 1 },
  );
  const sync = syncWorker();
  const notifications = notificationWorker();
  const watchdogs = watchWorkspaces();
  const tasks: Array<[number, (id: string) => Promise<unknown>]> = [
    [1, enqueueDueSync],
    [1, evaluateRules],
    [1, monitorWorkspace],
    [1, (id) => runDueBriefings(id, notifyBriefing)],
    [5, watchdogs.enqueue],
    [60, evaluateDueOutcomes],
    [1440, (id) => withWorkspace(id, (db) => harvestSkills(db, id))],
  ];
  let active: Promise<void> | undefined;
  let minute = 0;
  async function run() {
    const tenants = new Set([
      ...(process.env.PRODSPAN_WORKSPACES ?? "").split(",").filter(Boolean),
      ...(await redis().smembers("prodspan:workspaces")),
    ]);
    for (const [every, task] of tasks) {
      if (minute % every) continue;
      for (const id of tenants) {
        try {
          await task(id);
        } catch (err) {
          console.warn("Desktop task failed", task.name, (err as Error).name);
        }
      }
    }
    minute++;
  }
  const timer = setInterval(() => {
    if (!active && process.env.PRODSPAN_READ_ONLY !== "true")
      active = run()
        .catch((err) => {
          console.warn("Desktop jobs unavailable", err.name);
        })
        .finally(() => {
          active = undefined;
        });
  }, 60_000).unref();
  return async () => {
    clearInterval(timer);
    await active;
    await Promise.all([sync.close(), notifications.close(), watchdogs.close()]);
    await ingestion.close();
    await Promise.all([closeSync(), closeQueues(), closeMonitors(), closeNotifications()]);
  };
}
