import type { ApiHooks } from "@prodspan/domain";
import type { FastifyInstance } from "fastify";
import { registerCompetitors } from "./competitors.js";
import { registerIngest } from "./ingest.js";
import { listenForDiffs } from "./monitors.js";
import { registerRules } from "./rules.js";
import { registerSearch } from "./search.js";

export * from "./adapters.js";
export { registerAttribution } from "./distribution-route.js";
export { notifyBriefing } from "./dispatch.js";
export * from "./flush.js";
export * from "./monitors.js";
export { inspectPressure, releaseReservation } from "./pressure.js";
export * from "./queue.js";
export { evaluateRules } from "./rules.js";
export * from "./scrubber.js";

export function registerEngineRoutes(app: FastifyInstance, hooks: ApiHooks) {
  registerIngest(app, hooks);
  registerSearch(app, hooks);
  registerRules(app, hooks);
  registerCompetitors(app, hooks);
  if (process.env.REDIS_URL && process.env.EGRESS_PROXY_URL && process.env.PRODSPAN_READ_ONLY !== "true") {
    const consumer = listenForDiffs(hooks);
    app.addHook("onClose", async () => {
      await consumer.close();
    });
  }
}

export * from "./deadletters.js";
export { closeNotifications, notificationWorker } from "./dispatch.js";
export * from "./oauth.js";
export * from "./sync.js";
