import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import type { Principal } from "@prodspan/domain";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { Redis } from "ioredis";
import { z } from "zod";
import { digest } from "../calculators/duration-model.js";
import { fail } from "./store.js";

const ttl = 600;
const marker = z.object({ request: z.string(), runId: z.string().uuid() });
const keyFor = (runId: string) => "prodspan:expert:stream:" + runId;

/** Stream IDs are per-run integer frame numbers, identical on the wire and in
 * Valkey. A short-lived request key binds a run to its actor, thread and input. */
export class ExpertStreams {
  private redis = process.env.REDIS_URL
    ? new Redis(process.env.REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1 })
    : undefined;
  constructor(app: FastifyInstance) {
    this.redis?.on("error", () => {});
    app.addHook("onClose", async () => {
      this.redis?.disconnect();
    });
  }
  async open(r: FastifyRequest, a: Principal, threadId: string, input: unknown) {
    const key = z.string().trim().min(1).max(128).optional().parse(r.headers["idempotency-key"]);
    const last = z.coerce
      .number()
      .int()
      .nonnegative()
      .max(100000)
      .optional()
      .parse(r.headers["last-event-id"]);
    const runId = randomUUID();
    if (!key) fail("IDEMPOTENCY_KEY_REQUIRED", 400);
    if (!this.redis) fail("STREAM_STORE_UNAVAILABLE", 503);
    const identity = digest([a.workspace_id, a.user_id, a.api_key_id, a.role, threadId, key]);
    const record = "prodspan:expert:idempotency:" + identity;
    const request = digest(input);
    if (
      last === undefined &&
      (await this.redis.set(record, JSON.stringify({ request, runId }), "EX", ttl, "NX"))
    ) {
      return { runId, replay: false, tracked: true, after: 0 };
    }
    const raw = await this.redis.get(record);
    if (!raw) fail("STREAM_NOT_FOUND", 410);
    const saved = marker.parse(JSON.parse(raw));
    if (saved.request !== request) fail("IDEMPOTENCY_KEY_CONFLICT", 422);
    return { runId: saved.runId, replay: true, tracked: true, after: last ?? 0 };
  }
  async append(runId: string, seq: number, event: string) {
    if (!this.redis) return;
    const stream = keyFor(runId);
    const result = await this.redis
      .multi()
      .xadd(stream, seq + "-0", "frame", event)
      .expire(stream, ttl)
      .exec();
    if (!result || result.some(([error]) => !!error)) throw new Error("Unable to persist SSE frame");
  }
  async replay(runId: string, after: number, emit: (wire: string) => void, closed: () => boolean) {
    if (!this.redis) return;
    const until = Date.now() + 125000;
    let cursor = after;
    while (!closed() && Date.now() < until) {
      const rows = await this.redis.xrange(keyFor(runId), cursor + 1 + "-0", "+", "COUNT", 50);
      if (!rows.length) {
        const [latest] = await this.redis.xrevrange(keyFor(runId), "+", "-", "COUNT", 1);
        if (latest && latest[1][1] === "" && Number(latest[0].split("-")[0]) <= cursor) return;
        await delay(150);
      }
      for (const [id, fields] of rows) {
        const frame = fields[1];
        if (!frame || closed()) return;
        emit(frame);
        cursor = Number(id.split("-")[0]);
      }
    }
  }
}
