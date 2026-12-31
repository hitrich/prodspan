import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { OpenProductSignalV1Schema, type OpenProductSignalV1 as Signal } from "@prodspan/sdk/signal";
import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { admission } from "./pressure.js";
import { saveInvalid } from "./deadletters.js";
import { distributionError } from "./distribution.js";
import { resolveCampaigns } from "./distribution-campaigns.js";
import { scrub, scrubText, sha } from "./scrubber.js";

export const queueName = "ingest-signals";
export const prefix = "prodspan";
export type Batch = {
  workspace: string;
  signals: Signal[];
  reservation?: string[];
  replayId?: string;
  allowedSurfaces?: string[];
};
export function redisConfig() {
  const url = new URL(process.env.REDIS_URL || "redis://127.0.0.1:6379");
  return {
    host: url.hostname,
    port: Number(url.port || 6379),
    password: decodeURIComponent(url.password),
    username: decodeURIComponent(url.username) || undefined,
    db: Number(url.pathname.slice(1) || 0),
    ...(url.protocol === "rediss:" ? { tls: {} } : {}),
  };
}
let shared: Redis | undefined;
let queue: Queue<Batch> | undefined;
export const redis = () => (shared ??= new Redis({ ...redisConfig(), maxRetriesPerRequest: 2 }));
export const ingestQueue = () =>
  (queue ??= new Queue<Batch>(queueName, {
    connection: redisConfig(),
    prefix,
    defaultJobOptions: {
      attempts: 6,
      backoff: { type: "exponential", delay: 1000 },
      // The receipt and deduplication keys outlive these large job payloads.
      removeOnComplete: { age: 60, count: 16 },
      removeOnFail: { age: 604800, count: 32 },
    },
  }));
export async function closeQueues() {
  await queue?.close();
  queue = undefined;
  shared?.disconnect();
  shared = undefined;
}
export const error = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode });
// A match must include each own field. JSON-string comparison would collapse
// non-finite numbers into null and could silently reuse a different payload.
function sameEnvelope(input: Record<string, unknown>, prior: Record<string, unknown>) {
  const keys = Object.keys(input);
  return (
    keys.length === Object.keys(prior).length &&
    keys.every(
      (k) =>
        Object.hasOwn(prior, k) &&
        (k === "signal_id" ||
          k === "timestamp" ||
          k === "title" ||
          k === "actor" ||
          k === "metrics" ||
          Object.is(prior[k], input[k])),
    )
  );
}
// Identical envelope fields were validated on the first row. The varying fields
// still use the SDK schemas and pass through the shared storage and PII checks.
const varyingFields = OpenProductSignalV1Schema.pick({
  signal_id: true,
  timestamp: true,
  title: true,
  actor: true,
  metrics: true,
}).strip();
export async function enqueue(
  workspace: string,
  rows: unknown[],
  idempotencyKey?: string,
  digest?: string,
  replayId?: string,
  allowedSurfaces?: string[],
  priorityWebhook = false,
) {
  if (!rows.length || rows.length > 1000) throw error(400, "Expected 1–1,000 signals");
  await resolveCampaigns(workspace, rows, allowedSurfaces);
  const sizes = new Map<Signal, number>();
  const accepted: Signal[] = [],
    errors: { index: number; message: string }[] = [];
  // Reuse validated scalar dimensions only within one batch. Nested objects
  // parsed from JSON never share identity and always receive full validation.
  let previous: { input: Record<string, unknown>; signal: Signal } | undefined;
  const latest = Date.now() + 300_000;
  for (const [index, row] of rows.entries()) {
    const input =
      row && typeof row === "object" && !Array.isArray(row) ? (row as Record<string, unknown>) : undefined;
    let parsed: Signal | undefined;
    if (previous && input && sameEnvelope(input, previous.input)) {
      if (Object.hasOwn(input, "actor") || Object.hasOwn(input, "metrics")) {
        const varying = varyingFields.safeParse(input);
        if (varying.success)
          parsed = { ...previous.signal, ...varying.data, provenance: { ...previous.signal.provenance } };
      } else {
        const { signal_id, timestamp, title } = input;
        const shape = OpenProductSignalV1Schema.shape;
        if (
          shape.signal_id.safeParse(signal_id).success &&
          shape.timestamp.safeParse(timestamp).success &&
          shape.title.safeParse(title).success
        ) {
          const clock = Date.parse(String(timestamp));
          if (clock >= 0 && clock <= latest) {
            const flags = new Set<string>();
            const clean = scrubText(String(title), workspace, flags);
            accepted.push({
              ...previous.signal,
              signal_id: String(signal_id),
              timestamp: String(timestamp),
              title: clean,
              provenance: { ...previous.signal.provenance, redacted_types: [...flags] },
            });
            continue;
          }
        }
      }
    }
    const result = parsed
      ? { success: true as const, data: parsed }
      : OpenProductSignalV1Schema.safeParse(row);
    if (!result.success) {
      errors.push({
        index,
        message: result.error.issues
          .slice(0, 10)
          .map((i) => i.path.slice(0, 1).join(".") + ": " + i.code)
          .join(", "),
      });
      continue;
    }
    const s = result.data;
    const invalid = distributionError(s);
    if (invalid) {
      errors.push({ index, message: invalid });
      continue;
    }
    if (s.workspace_id && s.workspace_id !== workspace) {
      errors.push({ index, message: "Mismatched workspace" });
      continue;
    }
    const size = Buffer.byteLength(JSON.stringify(s));
    if (size > 262144) {
      errors.push({ index, message: "Signal over 256 KiB" });
      continue;
    }
    const timestamp = Date.parse(s.timestamp);
    if (!Number.isFinite(timestamp) || timestamp > latest || timestamp < 0) {
      errors.push({ index, message: "Timestamp outside accepted range" });
      continue;
    }
    const ai = s.ai_telemetry;
    if (
      (s.actor.account_arr ?? 0) >= 1e12 ||
      (s.actor.account_mrr ?? 0) * 12 >= 1e12 ||
      Math.abs(s.metrics.attributed_revenue_usd ?? 0) >= 1e12 ||
      Math.abs(s.metrics.latency_ms ?? 0) > 3e38 ||
      Math.abs(s.metrics.cls_score ?? 0) > 3e38 ||
      (ai &&
        (ai.retry_count > 255 ||
          ai.cost_usd >= 1e12 ||
          ai.latency_ms > 3e38 ||
          Math.max(ai.input_tokens, ai.cached_tokens, ai.output_tokens) > 4294967295))
    ) {
      errors.push({ index, message: "Numeric value exceeds storage range" });
      continue;
    }
    // Zod owns a fresh, detached value. Do not clone this entire tree a second time.
    const signal = scrub(s, workspace, true);
    accepted.push(signal);
    // With no text substitutions the only possible growth is the workspace UUID,
    // trust flag and hashed idempotency key. Account for these conservatively.
    if (!signal.provenance.redacted_types.length) sizes.set(signal, size + 192);
    if (
      !parsed &&
      rows.length > 1 &&
      input &&
      !signal.provenance.redacted_types.length &&
      !s.body &&
      !s.observed_at &&
      !s.release_version &&
      !s.idempotency_key &&
      !Object.keys(input).some(
        (k) => k !== "actor" && k !== "metrics" && input[k] !== null && typeof input[k] === "object",
      )
    )
      previous = { input, signal };
  }
  const receipt = {
    status: "accepted",
    batch_id: randomUUID(),
    accepted: 0,
    deduplicated: 0,
    rejected: errors.length,
    errors,
  };
  const store = redis(),
    sink = ingestQueue();
  const requestKey = "prodspan:ingest:request:" + workspace + ":" + sha(idempotencyKey || receipt.batch_id);
  const requestHash = idempotencyKey ? digest || sha(JSON.stringify(rows)) : "";
  const cacheKey = requestKey + ":receipt";
  const tokenSuffix = receipt.batch_id;
  const candidates = new Map<string, Signal>();
  for (const signal of accepted) {
    const key =
      "prodspan:ingest:event:" +
      workspace +
      ":" +
      (replayId ? "replay:" + replayId + ":" + tokenSuffix : signal.idempotency_key || signal.signal_id);
    if (!candidates.has(key)) candidates.set(key, signal);
  }
  const keys = Array.from(candidates.keys());
  // Reserve every currently unseen key atomically. A short lease prevents lost
  // signals after abrupt shutdown while an overlapping request is being queued.
  const token = receipt.batch_id;
  let claimed: string[] | null = null;
  for (let n = 0; n < 6; n++) {
    // Reserve the request as well as events. Independently generated signal IDs
    // (imports and OTLP) must still collapse into one receipt under concurrency.
    const result = await store.eval(
      admission +
        `
      if ARGV[2]~='' then
        local prev=redis.call('GET',ARGV[3])
        if prev and prev~=ARGV[2] then return 'conflict' end
        local receipt=redis.call('GET',ARGV[4])
        if receipt then return receipt end
        if redis.call('EXISTS',ARGV[3]..':lock')==1 then return false end
      end
      local fresh={}
      for _,key in ipairs(KEYS) do
        local value=redis.call('GET',key)
        if value and value~='1' then return false end
        if not value then table.insert(fresh,key) end
      end
      local level,depth,now=inspect(ARGV[5])
      if #fresh>0 then
        if level=='full' or depth+#fresh>100000 or
            ((level=='red' or depth+#fresh>80000) and ARGV[6]~='1') then return 'pressure' end
        -- Short leases protect the gap between admission and BullMQ enqueue.
        -- An abandoned request cannot permanently consume capacity.
        for i=1,#fresh do redis.call('ZADD',ARGV[5]..':pending',now+60,ARGV[1]..':'..i) end
        if depth+#fresh>40000 then redis.call('DEL',ARGV[5]..':pressure') end
      end
      if ARGV[2]~='' then
        redis.call('SET',ARGV[3],ARGV[2],'EX',86400)
        redis.call('SET',ARGV[3]..':lock',ARGV[1],'EX',60)
      end
      for _,key in ipairs(fresh) do redis.call('SET',key,ARGV[1],'EX',60) end
      return fresh
    `,
      keys.length,
      ...keys,
      token,
      requestHash,
      requestKey,
      cacheKey,
      sink.toKey("wait"),
      priorityWebhook ? "1" : "0",
    );
    if (result === "conflict") throw error(409, "Idempotency-Key previously used for different content");
    if (result === "pressure")
      throw Object.assign(error(429, "Ingestion backlog full"), { code: "INGEST_BACKPRESSURE" });
    if (typeof result === "string") {
      // A replay returns its original receipt to the sender. Consumers must
      // distinguish that receipt from a newly admitted batch.
      return Object.defineProperty(JSON.parse(result) as typeof receipt, "replayed", { value: true });
    }
    if (Array.isArray(result)) {
      claimed = result;
      break;
    }
    await delay(10 * 2 ** n);
  }
  if (!claimed) throw error(429, "Overlapping ingest in progress, retry shortly");
  const unique = claimed.map((key) => candidates.get(key)!);
  let queued = false;
  const result = {
    ...receipt,
    status: accepted.length ? "accepted" : "rejected",
    accepted: unique.length,
    deduplicated: accepted.length - unique.length,
  };
  try {
    if (errors.length && !replayId) await saveInvalid(workspace, rows, errors);
    const jobs = [];
    // A request has at most 1,000 events. Bound the serialized job and the
    // percent-encoded ClickHouse parameters separately for long custom keys.
    for (let i = 0; i < unique.length; ) {
      let end = i,
        bytes = 0,
        keyBytes = 0;
      while (end < unique.length && end - i < 1000) {
        const event = unique[end]!;
        const size = (sizes.get(event) ?? Buffer.byteLength(JSON.stringify(event))) + 64;
        const keySize = 64 + 3 * Buffer.byteLength(event.idempotency_key ?? event.signal_id);
        if (end > i && (bytes + size > 4 * 1024 * 1024 || keyBytes + keySize > 512 * 1024)) break;
        bytes += size;
        keyBytes += keySize;
        end++;
      }
      const signals = unique.slice(i, end);
      jobs.push({
        name: "flush-" + signals.length,
        data: {
          workspace,
          signals,
          replayId,
          allowedSurfaces,
          reservation: signals.map((_, index) => token + ":" + (i + index + 1)),
        },
        opts: { jobId: sha(claimed.slice(i, end).join("|")) },
      });
      i = end;
    }
    if (jobs.length === 1) {
      const job = jobs[0]!;
      await sink.add(job.name, job.data, job.opts);
    } else if (jobs.length) await sink.addBulk(jobs);
    queued = true;
    return result;
  } finally {
    if (claimed.length || idempotencyKey)
      await store.eval(
        `
      if ARGV[3]~='' and redis.call('GET',ARGV[3]..':lock')==ARGV[1] then
        if ARGV[2]=='1' then redis.call('SET',ARGV[4],ARGV[5],'EX',86400) end
        redis.call('DEL',ARGV[3]..':lock')
      end
      local expiry=tonumber(redis.call('TIME')[1])+259200
      for i,key in ipairs(KEYS) do
        -- A fast worker may already have finished. XX prevents resurrecting its reservation.
        local slot=ARGV[1]..':'..i
        if ARGV[2]=='1' then redis.call('ZADD',ARGV[6],'XX',expiry,slot)
        else redis.call('ZREM',ARGV[6],slot) end
        if redis.call('GET',key)==ARGV[1] then
          if ARGV[2]=='1' then redis.call('SET',key,1,'EX',259200)
          else redis.call('DEL',key) end
        end
      end
    `,
        claimed.length,
        ...claimed,
        token,
        queued ? "1" : "0",
        idempotencyKey ? requestKey : "",
        cacheKey,
        idempotencyKey ? JSON.stringify(result) : "",
        sink.toKey("wait") + ":pending",
      );
  }
}
