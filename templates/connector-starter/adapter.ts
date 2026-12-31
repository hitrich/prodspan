import { createHash, randomUUID } from "node:crypto";
import { object, verifySignature, type ConnectorPlugin } from "../../packages/connectors/src/adapters";

/** Adapter for the custom webhook channel. Supply a unique provider slug for a new channel. */
export const ticketSource: ConnectorPlugin = {
  provider: "custom_webhook",
  verify(headers, raw, key) {
    return verifySignature("custom_webhook", headers, raw, key);
  },
  normalize(payload) {
    const row = object(payload);
    if (typeof row.id !== "string" || !row.id || typeof row.subject !== "string") {
      throw new Error("Ticket requires an external ID and a subject");
    }
    return [
      {
        schema_version: "ops/v1",
        signal_id: randomUUID(),
        timestamp: new Date().toISOString(),
        signal_category: "qualitative",
        facet_type: "feedback",
        signal_type: "support_ticket",
        source: "webhook_custom",
        title: row.subject.trim().slice(0, 300),
        body: typeof row.body === "string" ? row.body.slice(0, 32768) : undefined,
        idempotency_key: createHash("sha256")
          .update("ticket-source/v1/" + row.id)
          .digest("hex"),
      },
    ];
  },
};
