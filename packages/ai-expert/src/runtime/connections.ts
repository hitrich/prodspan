import { withWorkspace } from "@prodspan/db";
import { computeCanonicalSnapshotSha256 as sha } from "@prodspan/security";
import { McpClientSecurityFirewall, type McpLock } from "./mcp-firewall.js";
import { capabilities } from "@prodspan/agent-bridge";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { MutableEntityTypeSchema } from "../schemas.js";
import { modelPrice, rates } from "./budget.js";
import {
  actor,
  connection,
  connectionSql,
  fail,
  isBridge,
  masked,
  one,
  providers,
  routeId,
  rows,
  type Connection,
} from "./store.js";
import { endpoint, getRouting, Routing, type Router } from "./providers.js";
const kinds = z.enum(["cli_agent_bridge", "mcp_external_client", "local_openai_compat", "byok_api"]);
const NewConnection = z.object({
  name: z.string().trim().min(1).max(120),
  connection_kind: kinds,
  provider_or_agent: providers,
  default_model_id: z.string().trim().max(160).nullish(),
  estimated_prices: rates.nullish(),
  endpoint_url: z.string().max(300).nullish(),
  allowed_entity_scopes: z.array(MutableEntityTypeSchema).max(17).default([]),
  credentials: z
    .union([
      z.string().trim().min(1).max(4096),
      z.object({ api_key: z.string().trim().min(1).max(4096) }).transform((v) => v.api_key),
    ])
    .nullish(),
});
function validate(c: z.infer<typeof NewConnection>) {
  const p = c.provider_or_agent;
  const kind =
    p === "custom_mcp"
      ? "mcp_external_client"
      : ["ollama", "vllm", "lm_studio"].includes(p)
        ? "local_openai_compat"
        : ["anthropic", "google_gemini", "openrouter", "openai"].includes(p)
          ? "byok_api"
          : "cli_agent_bridge";
  if (c.connection_kind !== kind) fail("INVALID_CONNECTION_KIND");
  if (kind === "cli_agent_bridge" || kind === "mcp_external_client") {
    if (c.credentials || c.endpoint_url) fail("PAIR_WITH_DEVICE_CODE");
    return null;
  }
  return endpoint(p, c.endpoint_url);
}
// A provider can answer /models while the workspace still can't budget a hosted request.
function modelPriced(c: Connection) {
  if (c.connection_kind !== "byok_api") return true;
  try {
    return !!c.default_model_id && !!modelPrice(c.default_model_id, c.estimated_prices);
  } catch {
    // A malformed rate table must not block an owner from managing connections.
    return false;
  }
}
function publicConnection(c: Connection) {
  return { ...masked(c), model_priced: modelPriced(c) };
}
export function registerConnections(app: FastifyInstance, router: Router) {
  // Desktop owns its per-connection rate estimates. Hosted installations
  // always rely on the administrator's rate table, never a request body.
  const desktop = process.env.PRODSPAN_DESKTOP === "true";
  const h = router.hooks;
  app.get("/v1/ai/connections/:id/mcp-lock", async (r) => {
    const a = actor(h, r),
      c = await connection(a.workspace_id, routeId(r));
    return { lock: c.mcp_lockfile_json, sha256: c.mcp_lockfile_sha256, quarantined_at: c.mcp_quarantined_at };
  });
  app.put("/v1/ai/connections/:id/mcp-lock", async (r) => {
    const a = actor(h, r, "owner", "session"),
      id = routeId(r);
    if (a.agent_id || a.api_key_id) fail("SESSION_REQUIRED", 403);
    const input = z
      .object({ tools: z.array(z.unknown()), aliases: z.record(z.string()).optional() })
      .strict()
      .parse(r.body);
    const lock = await withWorkspace(a.workspace_id, async (db) => {
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [a.workspace_id]);
      const records = (
        await db.query(
          "SELECT id,mcp_lockfile_json FROM ai_connections WHERE deleted_at IS NULL AND revoked_at IS NULL FOR UPDATE",
        )
      ).rows;
      if (!records.some((c) => c.id === id)) fail("RESOURCE_NOT_FOUND", 404);
      const others = records
        .filter((c) => c.id !== id && c.mcp_lockfile_json)
        .map((c) => c.mcp_lockfile_json as McpLock);
      const pinned = new McpClientSecurityFirewall().pin(id, input.tools, others, input.aliases);
      await db.query(
        "UPDATE ai_connections SET mcp_lockfile_json=$2,mcp_lockfile_sha256=$3,mcp_quarantined_at=NULL WHERE id=$1",
        [id, pinned, sha(pinned)],
      );
      return pinned;
    });
    await h.audit(a, "mcp.schema_pinned", "ai_connection", id, { sha256: sha(lock) });
    return lock;
  });
  app.get("/v1/ai/connections", async (r) => {
    const a = actor(h, r),
      q = z
        .object({ kind: kinds.optional(), provider: providers.optional(), status: z.string().optional() })
        .parse(r.query);
    const list = await rows<Connection>(a.workspace_id, connectionSql + " ORDER BY created_at DESC");
    return list
      .map(publicConnection)
      .filter(
        (c) =>
          (!q.kind || q.kind === c.connection_kind) &&
          (!q.provider || q.provider === c.provider_or_agent) &&
          (!q.status || q.status === c.status),
      );
  });
  app.post("/v1/ai/connections", async (r, reply) => {
    const c = NewConnection.parse(r.body);
    const a = actor(h, r, c.connection_kind === "byok_api" ? "owner" : "engineer", "admin:write");
    const endpoint = validate(c);
    if (c.connection_kind === "byok_api" && !c.credentials) fail("MISSING_API_KEY");
    const saved = await one<Connection>(
      a.workspace_id,
      `INSERT INTO ai_connections
      (workspace_id,created_by,name,connection_kind,provider_or_agent,endpoint_url,default_model_id,encrypted_credentials,credentials_key_id,allowed_entity_scopes${desktop ? ",estimated_prices" : ""})
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10${desktop ? ",$11::jsonb" : ""}) RETURNING *,array_to_json(allowed_entity_scopes) AS allowed_entity_scopes`,
      [
        a.workspace_id,
        a.user_id,
        c.name,
        c.connection_kind,
        c.provider_or_agent,
        endpoint,
        c.default_model_id || null,
        c.credentials ? h.encrypt(c.credentials, a.workspace_id) : null,
        c.credentials ? process.env.PRODSPAN_VAULT_KEY_ID || "v1" : null,
        c.allowed_entity_scopes,
        ...(desktop
          ? [
              c.connection_kind === "byok_api" && c.estimated_prices
                ? JSON.stringify(c.estimated_prices)
                : null,
            ]
          : []),
      ],
    );
    await h.audit(a, "ai.connection.created", "ai_connection", saved.id);
    return reply.code(201).send(publicConnection(saved));
  });
  app.patch("/v1/ai/connections/:id", async (r) => {
    const a = actor(h, r, "engineer", "admin:write"),
      c = await connection(a.workspace_id, routeId(r));
    if (
      a.role !== "owner" &&
      (c.connection_kind === "byok_api" || (a.role !== "product_lead" && c.created_by !== a.user_id))
    )
      fail("FORBIDDEN_ROLE", 403);
    const b = NewConnection.omit({ connection_kind: true, provider_or_agent: true })
      .partial()
      .extend({ enabled: z.boolean().optional() })
      .parse(r.body);
    const next = NewConnection.parse({ ...c, ...b });
    const estimate =
      b.estimated_prices !== undefined
        ? b.estimated_prices
        : next.default_model_id === c.default_model_id
          ? c.estimated_prices
          : null;
    const url = validate(next);
    if (a.role !== "owner" && c.created_by !== a.user_id && (b.credentials || url !== c.endpoint_url))
      fail("CONNECTION_OWNER_REQUIRED", 403);
    if (url !== c.endpoint_url && c.encrypted_credentials && !b.credentials) fail("REENTER_CREDENTIALS");
    const revoke = b.enabled === false || !!(b.allowed_entity_scopes && isBridge(c));
    if (revoke && isBridge(c)) await router.bridge.invalidate(c);
    const saved = await one<Connection>(
      a.workspace_id,
      `UPDATE ai_connections SET name=$2,endpoint_url=$3,default_model_id=$4,
      allowed_entity_scopes=$5,encrypted_credentials=$6,credentials_key_id=$7,
      ${desktop ? "estimated_prices=$10::jsonb," : ""}
      revoked_at=CASE WHEN $8 THEN now() WHEN $9 THEN NULL ELSE revoked_at END,
      bridge_token_hash=CASE WHEN $8 THEN NULL ELSE bridge_token_hash END,
      status=CASE WHEN $8 THEN 'revoked' WHEN $9 THEN 'disconnected' ELSE status END
      WHERE id=$1 AND deleted_at IS NULL RETURNING *,array_to_json(allowed_entity_scopes) AS allowed_entity_scopes`,
      [
        c.id,
        next.name,
        url,
        next.default_model_id || null,
        next.allowed_entity_scopes,
        b.credentials ? h.encrypt(b.credentials, a.workspace_id) : c.encrypted_credentials,
        b.credentials ? process.env.PRODSPAN_VAULT_KEY_ID || "v1" : c.credentials_key_id,
        revoke,
        b.enabled === true,
        ...(desktop ? [c.connection_kind === "byok_api" && estimate ? JSON.stringify(estimate) : null] : []),
      ],
    );
    await h.audit(a, "ai.connection.updated", "ai_connection", c.id, { revoked: revoke });
    return publicConnection(saved);
  });
  app.delete("/v1/ai/connections/:id", async (r, reply) => {
    const a = actor(h, r, "engineer", "admin:write"),
      c = await connection(a.workspace_id, routeId(r));
    if (a.role !== "owner" && (c.connection_kind === "byok_api" || c.created_by !== a.user_id))
      fail("FORBIDDEN_ROLE", 403);
    if (isBridge(c)) await router.bridge.invalidate(c);
    await rows(
      a.workspace_id,
      "UPDATE ai_connections SET status='revoked',deleted_at=now(),revoked_at=now(),bridge_token_hash=NULL,encrypted_credentials=NULL WHERE id=$1",
      [c.id],
    );
    await h.audit(a, "ai.connection.deleted", "ai_connection", c.id);
    return reply.code(204).send();
  });
  app.post("/v1/ai/connections/:id/test", async (r) => {
    const a = actor(h, r, "engineer"),
      c = await connection(a.workspace_id, routeId(r));
    if (c.revoked_at) fail("CONNECTION_REVOKED", 403);
    const started = Date.now();
    const models = await router.probe(c).catch(() => null);
    await rows(
      a.workspace_id,
      "UPDATE ai_connections SET status=$2,last_error=$3 WHERE id=$1 AND revoked_at IS NULL",
      [
        c.id,
        models ? "connected" : isBridge(c) ? "disconnected" : "error",
        models ? null : "Connection unavailable",
      ],
    );
    return {
      reachable: !!models,
      model_priced: modelPriced(c),
      models: models ?? [],
      capabilities: models ? capabilities.options : [],
      latency_ms: Date.now() - started,
    };
  });
  app.get("/v1/ai/routing", async (r) => getRouting(actor(h, r).workspace_id));
  app.put("/v1/ai/routing", async (r) => {
    const a = actor(h, r, "product_lead", "admin:write");
    const parsed = Routing.safeParse(r.body);
    if (!parsed.success) fail("INVALID_ROUTING_POLICY", 422);
    const current = await getRouting(a.workspace_id);
    const capability_routes = Object.hasOwn(r.body as object, "capability_routes")
      ? parsed.data.capability_routes
      : current.capability_routes;
    const autonomy_policy = { ...current.autonomy_policy, ...parsed.data.autonomy_policy };
    if (
      a.role !== "owner" &&
      MutableEntityTypeSchema.options.some((k) => current.autonomy_policy[k] !== autonomy_policy[k])
    )
      fail("OWNER_REQUIRED", 403);
    const ids = new Set(
      (await rows<Connection>(a.workspace_id, connectionSql + " AND revoked_at IS NULL")).map((c) => c.id),
    );
    for (const route of Object.values(capability_routes)) {
      const chain = [route.primary_connection_id, ...route.fallback_connection_ids].filter(
        (k): k is string => !!k,
      );
      if (chain.some((k) => !ids.has(k)) || chain.length !== new Set(chain).size)
        fail("INVALID_ROUTING_CHAIN");
    }
    for (const k of ["north_star_metric", "check_rule", "spec_document", "decision_log"] as const) {
      if (autonomy_policy[k] === "tier_1_guarded_auto") fail("TAINTED_CONTEXT_TIER2_REQUIRED", 403);
    }
    for (const k of ["workspace_charter", "workspace_skill_override"] as const) {
      if (autonomy_policy[k] && autonomy_policy[k] !== "tier_2_strict_hitl")
        fail("OWNER_REVIEW_REQUIRED", 403);
    }
    // Never write back a stale owner policy from a concurrent product lead edit.
    const settings = {
      ...(Object.hasOwn(r.body as object, "capability_routes") ? { capability_routes } : {}),
      ...(a.role === "owner" && Object.hasOwn(r.body as object, "autonomy_policy")
        ? { autonomy_policy }
        : {}),
    };
    await rows(a.workspace_id, `UPDATE workspaces SET settings=settings || $2::jsonb WHERE id=$1`, [
      a.workspace_id,
      settings,
    ]);
    await h.audit(a, "ai.routing.updated", "workspace", a.workspace_id);
    return getRouting(a.workspace_id);
  });
}
