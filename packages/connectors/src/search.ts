import { chQuery, withWorkspace } from "@prodspan/db";
import type { ApiHooks } from "@prodspan/domain";
import { astToPills, compilePql, FIELD_REGISTRY, heuristicPql, parsePql } from "@prodspan/query-lang";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { object } from "./adapters.js";
import { scrubText } from "./scrubber.js";

export function registerSearch(app: FastifyInstance, hooks: ApiHooks) {
  app.post("/v1/signals/validate", async (req) => {
    const { workspace_id } = hooks.auth(req, "signals:read");
    const body = object(req.body);
    const pql = z.string().parse(body.pql ?? body.q ?? "");
    try {
      compilePql(pql, workspace_id);
      return { valid: true, pills: astToPills(parsePql(pql)), errors: [] };
    } catch (e) {
      return { valid: false, pills: [], errors: [{ message: (e as Error).message }] };
    }
  });
  app.post("/v1/signals/nl-to-pql", async (req) => {
    const { workspace_id: ws } = hooks.auth(req, "signals:read");
    const body = object(req.body);
    const prompt = scrubText(
      z
        .string()
        .trim()
        .min(1)
        .max(1024)
        .parse(body.prompt ?? body.query),
      ws,
    );
    const { surfaces, competitors } = await withWorkspace(ws, async (db) => ({
      surfaces: (
        await db.query<{ slug: string }>("SELECT slug FROM product_surfaces WHERE deleted_at IS NULL")
      ).rows.map((r) => r.slug),
      competitors: (
        await db.query<{ slug: string }>("SELECT slug FROM competitors WHERE deleted_at IS NULL")
      ).rows.map((r) => r.slug),
    }));
    const start = Date.now();
    const candidate = async () => {
      if (hooks.translateNl) {
        for (let i = 0; i < 2; i++) {
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            const pql = await Promise.race([
              hooks.translateNl(ws, prompt + (i ? "\nUse only registered fields and operators." : "")),
              new Promise<string>((_, reject) => {
                timer = setTimeout(
                  () => reject(new Error("Timeout")),
                  Math.max(10, 3000 - Date.now() + start),
                );
              }),
            ]);
            if (!pql.trim()) break;
            compilePql(pql, ws);
            return {
              pql,
              origin_agent: "fast_extraction",
              repair_attempts: i,
              epistemic_class: "ai_synthesis",
            };
          } catch {
            if (Date.now() - start >= 2900) break;
          } finally {
            clearTimeout(timer);
          }
        }
      }
      const pql = heuristicPql(prompt, surfaces, competitors);
      compilePql(pql, ws);
      return {
        pql,
        origin_agent: "deterministic_heuristic",
        repair_attempts: 0,
        epistemic_class: "deterministic_computation",
      };
    };
    const result = await candidate();
    return {
      ...result,
      fallback_used: result.origin_agent === "deterministic_heuristic",
      pills: astToPills(parsePql(result.pql)),
      validated: true,
      latency_ms: Date.now() - start,
      explanation: "Review these filters before applying them.",
    };
  });
  const cache = new Map<string, { expires: number; result: Promise<Record<string, unknown>[]> }>();
  app.get("/v1/signals/autocomplete", async (req) => {
    const { workspace_id: ws, surface_allowlist } = hooks.auth(req, "signals:read");
    const { field, prefix } = z
      .object({ field: z.string().default(""), prefix: z.string().max(120).default("") })
      .parse(req.query);
    if (!Object.hasOwn(FIELD_REGISTRY, field))
      return Object.keys(FIELD_REGISTRY)
        .filter((v) => v.startsWith(prefix))
        .map((value) => ({ value, count: 0 }));
    const column = field === "competitor" ? "arrayJoin(competitor_mentions)" : FIELD_REGISTRY[field]!;
    const allowed = surface_allowlist?.length ? [...surface_allowlist].sort() : [];
    const key = JSON.stringify([ws, allowed, field, prefix]);
    const now = Date.now(),
      entry = cache.get(key);
    if (entry && entry.expires > now) return entry.result;
    // Share even the in-flight lookup across callers typing the same prefix. Each
    // route invocation reauthorizes and includes the precise surface scope.
    if (cache.size >= 512) cache.delete(cache.keys().next().value!);
    const result = chQuery(
      `SELECT toString(${column}) AS value,count() AS count FROM product_signals
      WHERE workspace_id={ws:UUID} AND is_deleted=0 AND timestamp>=now()-INTERVAL 30 DAY
      ${allowed.length ? "AND surface_id IN {allowed:Array(UUID)}" : ""}
      AND value!='' AND startsWith(lowerUTF8(value),lowerUTF8({prefix:String}))
      GROUP BY value ORDER BY count DESC LIMIT 20`,
      { ws, prefix, ...(allowed.length ? { allowed } : {}) },
    );
    cache.set(key, { expires: now + 10000, result });
    try {
      return await result;
    } catch (e) {
      if (cache.get(key)?.result === result) cache.delete(key);
      throw e;
    }
  });
}
