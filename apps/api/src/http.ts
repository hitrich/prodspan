import { randomUUID, createHash, timingSafeEqual } from "node:crypto";
import { Redis } from "ioredis";
import type { FastifyRequest, FastifyReply, FastifyInstance } from "fastify";
import { z, ZodError } from "zod";
import { withWorkspace } from "@prodspan/db";
import type { PoolClient } from "pg";
import type { Principal, WorkspaceRole } from "@prodspan/domain";
import { RESERVE_WINDOW_LUA } from "@prodspan/security";

export type Row = Record<string, unknown>;
export const uuid = z.string().uuid();
export const body = (r: FastifyRequest) => z.record(z.unknown()).parse(r.body ?? {});
export const query = (r: FastifyRequest) => z.record(z.string()).parse(r.query);
export const idOf = (r: FastifyRequest) => z.object({ id: uuid }).parse(r.params).id;
export const digest = (value: string | Buffer) => createHash("sha256").update(value).digest("hex");
export const constantTime = (left: string, right: string) =>
  timingSafeEqual(Buffer.from(digest(left), "hex"), Buffer.from(digest(right), "hex"));
export const origins = () =>
  (process.env.PRODSPAN_ORIGIN || "http://localhost:3000").split(",").map((s) => s.trim());
export const demo = () => process.env.PRODSPAN_DEMO === "true";
export const readOnly = () => process.env.PRODSPAN_READ_ONLY === "true";
export function problem(
  statusCode: number,
  message: string,
  code = "VALIDATION_ERROR",
  details?: unknown,
): never {
  throw Object.assign(new Error(message), { statusCode, code, details });
}
export function found<T>(row: T | undefined | null): T {
  if (row === undefined || row === null) return problem(404, "Resource not found", "RESOURCE_NOT_FOUND");
  return row;
}
export function requireRole(actor: Principal, min: WorkspaceRole) {
  const ranks: Record<WorkspaceRole, number> = { owner: 4, product_lead: 3, engineer: 2, viewer: 1 };
  if (!(ranks[actor.role] >= ranks[min]))
    problem(403, `Requires ${min.replace("_", " ")} access`, "FORBIDDEN_ROLE");
}
export const limit = (value: unknown, fallback = 50) =>
  z.coerce
    .number()
    .int()
    .min(1)
    .max(500)
    .parse(value ?? fallback);

export function windowOf(filters: Row, defaultDays = 7) {
  const now = Date.now();
  const asTime = (value: unknown, fallback: number) => {
    if (!value) return fallback;
    if (value === "now") return now;
    const time = String(value);
    const relative = time.match(/^(?:now-)?(\d+)([smhdw])$/);
    if (relative)
      return now - Number(relative[1]) * { s: 1, m: 60, h: 3600, d: 86400, w: 604800 }[relative[2]!]! * 1000;
    return /^\d+$/.test(time) ? Number(time) : Date.parse(time);
  };
  const to = asTime(filters.to, now),
    from = asTime(filters.from, to - defaultDays * 86400000);
  if (
    !Number.isSafeInteger(from) ||
    !Number.isSafeInteger(to) ||
    to <= from ||
    from < 0 ||
    to > 8640000000000000 ||
    to - from > 730 * 86400000
  )
    problem(400, "Choose a time range of up to 730 days.");
  return { from, to };
}
export const cursorOf = (fields: unknown[]) => Buffer.from(JSON.stringify(fields)).toString("base64url");
export function decodeCursor(cursor: unknown) {
  if (!cursor) return null;
  try {
    return z
      .tuple([z.union([z.string(), z.number()]), uuid])
      .parse(JSON.parse(Buffer.from(z.string().max(500).parse(cursor), "base64url").toString()));
  } catch {
    return problem(400, "Invalid pagination cursor");
  }
}

export async function auditIn(
  db: PoolClient,
  a: Principal,
  action: string,
  type: string,
  id: string | null,
  metadata: object = {},
) {
  await db.query(
    `INSERT INTO audit_logs(workspace_id,actor_user_id,actor_role,actor_api_key_id,
    human_sponsor_user_id,origin_agent_id,action,resource_type,resource_id,metadata_json,saga_id,mcp_tool_digests_json)
    VALUES ($1,$2,$3,$4,$2,$5,$6,$7,$8,$9,($9::jsonb->>'saga_id')::uuid,$9::jsonb->'mcp_tool_digests_json')`,
    [a.workspace_id, a.user_id, a.role, a.api_key_id, a.agent_id, action, type, id, metadata],
  );
}
export const audit = (a: Principal, action: string, type: string, id: string | null, metadata: object = {}) =>
  withWorkspace(a.workspace_id, (db) => auditIn(db, a, action, type, id, metadata));

const redisUrl = process.env.REDIS_URL;
export const redis = redisUrl
  ? new Redis(redisUrl, {
      lazyConnect: true,
      connectTimeout: 1500,
      maxRetriesPerRequest: 1,
      enableReadyCheck: true,
    })
  : undefined;
redis?.on("error", () => {
  /* Each operation handles unavailability according to its safety requirements. */
});
export async function reserve(key: string, window: number, cap: number, burst = cap) {
  if (!redis) return -1;
  const result = await redis.eval(RESERVE_WINDOW_LUA, 1, key, window, cap, randomUUID(), burst);
  return Number(result);
}

export function ratePolicy(path: string, p?: Principal, method = "POST") {
  if (
    (method === "GET" || method === "HEAD") &&
    /\/(ai\/mutations|ai\/handoff|ai\/playbooks)(?:\/|$)/.test(path)
  )
    return ["query", p?.api_key_id ? 120 : 300] as const;
  return path === "/v1/auth/me" && p
    ? (["query", 300] as const)
    : path === "/v1/surfaces/:id/crawl"
      ? (["crawl", 10] as const)
      : path.includes("/auth/")
      ? (["auth", 20] as const)
      : path.includes("/webhooks/") || path === "/v1/integrations/slack/actions"
        ? (["webhook", 600] as const)
        : path.includes("/ingest/")
          ? (["ingest", 1000] as const)
          : /\/messages|\/nl-to-pql|\/generate|\/expert\/demo|\/ai\/playbooks/.test(path)
            ? (["expert", 30] as const)
            : path.includes("/mcp")
              ? (["mcp", 180] as const)
              : path.includes("/ai/mutations") || path.includes("/handoff")
                ? (["mutations", 120] as const)
                : path.includes("/signals") || path.includes("/overview") || path === "/v1/rules/preview"
                  ? (["query", p?.api_key_id ? 120 : 300] as const)
                  : (["crud", 240] as const);
}

const localLimits = new Map<string, { start: number; count: number }>();
export async function rateLimit(r: FastifyRequest, reply: FastifyReply, p?: Principal) {
  const [tier, cap] = ratePolicy(r.routeOptions.url ?? "unknown", p, r.method);
  const burst =
    p && !p.api_key_id && !p.agent_id ? (tier === "crud" ? 400 : tier === "query" ? 600 : cap) : cap;
  const key = `prodspan:rl:${tier}:${digest(p ? `${p.workspace_id}:${p.api_key_id ?? p.agent_id ?? p.user_id}` : r.ip)}`;
  const now = Date.now();
  let remaining: number;
  try {
    if (!redis) throw new Error("No Valkey");
    remaining = await reserve(key, 60000, cap, burst);
  } catch {
    // A bounded, conservative per-process fallback for non-autonomous requests.
    const old = localLimits.get(key);
    const record = old && old.start > now - 60000 ? old : { start: now, count: 0 };
    remaining = cap - ++record.count;
    if (localLimits.size >= 10000) localLimits.delete(localLimits.keys().next().value!);
    localLimits.set(key, record);
  }
  reply.headers({
    "RateLimit-Limit": cap,
    "RateLimit-Remaining": Math.max(0, remaining),
    "RateLimit-Reset": Math.ceil(now / 1000) + 60,
  });
  if (remaining < 0) {
    reply.header("Retry-After", "60");
    problem(429, "Rate limit exceeded", "RATE_LIMIT_EXCEEDED");
  }
}

// Cache only small, authenticated waterfall reads. Never retain failed queries or
// allow a slow, invalidated read to re-populate the cache after a committed edit.
const evidencePages = new Map<string, { until: number; value: Promise<unknown> }>();
export function cachedEvidence<T>(
  p: Principal,
  id: string,
  filters: Row,
  loader: () => Promise<T>,
): Promise<T> {
  if (filters.cursor || Number(filters.limit) > 100) return loader();
  const key =
    p.workspace_id + ":" + id + ":" + digest(JSON.stringify([p.role, p.surface_allowlist, filters]));
  const previous = evidencePages.get(key);
  if (previous && previous.until > Date.now()) return previous.value as Promise<T>;
  if (evidencePages.size >= 32) evidencePages.delete(evidencePages.keys().next().value!);
  const value = loader().catch((error) => {
    if (evidencePages.get(key)?.value === value) evidencePages.delete(key);
    throw error;
  });
  evidencePages.set(key, { value, until: Date.now() + 10000 });
  return value;
}
export function invalidateEvidence(ws: string) {
  for (const key of evidencePages.keys()) if (key.startsWith(ws + ":")) evidencePages.delete(key);
}

const idem = new WeakMap<FastifyRequest, { key: string; hash: string }>();
export async function idempotency(r: FastifyRequest, reply: FastifyReply, p: Principal) {
  const header = r.headers["idempotency-key"];
  if (
    !header ||
    r.method !== "POST" ||
    /\/(auth|api-keys|bridge|messages|mcp|connectors|ingest)\b/.test(r.routeOptions.url ?? "")
  )
    return;
  if (!redis) problem(503, "Idempotency store unavailable", "STORE_UNAVAILABLE");
  const key = `prodspan:idemp:req:${p.workspace_id}:${p.api_key_id ?? p.agent_id ?? p.user_id}:${digest(z.string().min(1).max(128).parse(header))}`;
  const hash = digest(`${p.role}:${r.url}:${digest(r.rawBody ?? JSON.stringify(r.body ?? null))}`);
  const pending = JSON.stringify({ hash });
  if (await redis.set(key, pending, "EX", 300, "NX")) {
    idem.set(r, { key, hash });
    return;
  }
  const saved = JSON.parse((await redis.get(key)) ?? "{}");
  if (saved.hash !== hash) problem(422, "Idempotency key has another payload", "IDEMPOTENCY_KEY_CONFLICT");
  if (!saved.status) problem(409, "A matching request is in progress", "IDEMPOTENCY_IN_PROGRESS");
  return reply
    .header("Idempotent-Replayed", "true")
    .type("application/json")
    .code(saved.status)
    .send(saved.payload);
}

export function installErrors(app: FastifyInstance) {
  app.addHook("onSend", async (r, reply, payload) => {
    reply
      .header("Cache-Control", "no-store")
      .header("X-Content-Type-Options", "nosniff")
      .header("X-Request-Id", r.id);
    const op = idem.get(r);
    if (op && redis) {
      const value =
        reply.statusCode < 300 && typeof payload === "string"
          ? JSON.stringify({ hash: op.hash, status: reply.statusCode, payload })
          : "";
      await redis
        .eval(
          `if redis.call('GET',KEYS[1]) == ARGV[1] then
        if ARGV[2] == '' then return redis.call('DEL',KEYS[1]) end
        return redis.call('SET',KEYS[1],ARGV[2],'EX',86400) end`,
          1,
          op.key,
          JSON.stringify({ hash: op.hash }),
          value,
        )
        .catch(() => undefined);
    }
    return payload;
  });
  app.setNotFoundHandler(async () => problem(404, "Resource not found", "RESOURCE_NOT_FOUND"));
  app.setErrorHandler((error, r, reply) => {
    const e = error as Error & { code?: string; statusCode?: number; details?: unknown };
    const db = /^(22|23)\w{3}$/.test(e.code ?? "");
    const status =
      e instanceof ZodError ? 400 : db ? (e.code === "23505" ? 409 : 422) : (e.statusCode ?? 500);
    const code =
      e instanceof ZodError
        ? "VALIDATION_ERROR"
        : db
          ? "CONSTRAINT_VIOLATION"
          : (e.code ?? (status >= 500 ? "INTERNAL_ERROR" : "BAD_REQUEST"));
    const detail =
      e instanceof ZodError
        ? e.issues.map((i) => i.path.join(".") + " " + i.message).join(". ")
        : db
          ? "A value conflicts with existing data or violates a field constraint."
          : status >= 500
            ? "The service is currently unavailable."
            : e.message;
    if (status >= 500) r.log.error({ requestId: r.id, route: r.routeOptions.url, code }, "Request failed");
    reply
      .code(status)
      .type("application/problem+json")
      .send({
        type: `https://docs.prodspan.dev/errors/${code}`,
        title: code,
        status,
        detail,
        message: detail,
        code,
        details: status >= 500 ? undefined : e.details,
        instance: r.url.split("?")[0],
        error: {
          code,
          request_id: r.id,
          retryable: status >= 500 || status === 429,
          details: status >= 500 ? undefined : e.details,
        },
      });
  });
}
