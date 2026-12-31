import { randomUUID } from "node:crypto";
import { attributionBatch, attributionSignal } from "./distribution.js";
import { enqueue, error } from "./queue.js";
import { scopeSignals } from "./ingest.js";
import { sha } from "./scrubber.js";
import type { FastifyInstance } from "fastify";
import type { ApiHooks } from "@prodspan/domain";

export function registerAttribution(app: FastifyInstance, auth: ApiHooks["auth"]) {
  app.post(
    "/v1/gtm/ingest/attribution",
    { bodyLimit: 5 * 1024 * 1024 },
    async (req, reply) => {
      const actor = auth(req, "ingest:write", true);
      if (req.rawBody && req.rawBody.length > 5 * 1024 * 1024) throw error(413, "Limit each batch to 5 MiB");
      const batch = attributionBatch.parse(req.body);
      const rows = batch.events.map((input) => {
        const row = attributionSignal(input, input.signal_id ?? input.event_id ?? randomUUID());
        if (!input.signal_id && !input.event_id && !input.idempotency_key)
          row.idempotency_key = sha(JSON.stringify(input));
        if (row.workspace_id && row.workspace_id !== actor.workspace_id)
          throw error(403, "Mismatched workspace");
        return row;
      });
      const key = String(req.headers["idempotency-key"] ?? batch.batch_id ?? "");
      const receipt = await enqueue(
        actor.workspace_id,
        await scopeSignals(actor, rows),
        key ? "attribution:" + key : "",
        key ? sha(req.rawBody ?? JSON.stringify(req.body)) : undefined,
        undefined,
        actor.surface_allowlist,
      );
      return reply.code(receipt.status === "rejected" ? 400 : receipt.rejected ? 207 : 202).send(receipt);
    },
  );
}
