import { withWorkspace } from "@prodspan/db";
import type { ApiHooks, Principal } from "@prodspan/domain";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
export type Row = Record<string, unknown>;
export const id = z.string().uuid();
export const routeId = (r: FastifyRequest) => z.object({ id }).parse(r.params).id;
export function fail(code: string, statusCode = 400): never {
  throw Object.assign(new Error(code.replaceAll("_", " ").toLowerCase()), { code, statusCode });
}
export function actor(
  h: ApiHooks,
  r: FastifyRequest,
  minimum: Principal["role"] = "viewer",
  scope = "ai:invoke",
) {
  const a = h.auth(r, scope, minimum !== "viewer" && !["GET", "HEAD"].includes(r.method));
  const rank = { viewer: 0, engineer: 1, product_lead: 2, owner: 3 };
  if (rank[a.role] < rank[minimum]) fail("FORBIDDEN_ROLE", 403);
  return a;
}
export async function rows<T extends Row = Row>(workspace: string, sql: string, args: unknown[] = []) {
  return withWorkspace(workspace, async (db) => (await db.query<T>(sql, args)).rows);
}
export async function one<T extends Row = Row>(workspace: string, sql: string, args: unknown[] = []) {
  return (await rows<T>(workspace, sql, args))[0] ?? fail("RESOURCE_NOT_FOUND", 404);
}
export const providers = z.enum([
  "claude_code",
  "codex_cli",
  "antigravity",
  "cursor",
  "gemini_cli",
  "custom_mcp",
  "ollama",
  "vllm",
  "lm_studio",
  "anthropic",
  "openai",
  "google_gemini",
  "openrouter",
]);
export type Connection = Row & {
  id: string;
  workspace_id: string;
  name: string;
  created_by: string;
  connection_kind: string;
  provider_or_agent: z.infer<typeof providers>;
  status: string;
  default_model_id: string | null;
  estimated_prices?: [number, number, number] | null;
  endpoint_url: string | null;
  encrypted_credentials: Buffer | null;
  allowed_entity_scopes: string[];
  bridge_token_hash: string | null;
  token_expires_at: Date | null;
  last_heartbeat_at: Date | null;
  revoked_at: Date | null;
};
export const connectionSql = `SELECT *, array_to_json(allowed_entity_scopes) AS allowed_entity_scopes FROM ai_connections WHERE deleted_at IS NULL`;
export const connection = (ws: string, connId: string) =>
  one<Connection>(ws, connectionSql + " AND id=$1", [connId]);
export const isBridge = (c: Connection) =>
  ["cli_agent_bridge", "mcp_external_client"].includes(c.connection_kind);
export function masked(c: Connection) {
  const { encrypted_credentials, bridge_token_hash, bridge_token_prefix, credentials_key_id, ...visible } = c;
  const expired = isBridge(c) && (!c.last_heartbeat_at || Date.now() - c.last_heartbeat_at.getTime() > 60000);
  return {
    ...visible,
    has_credentials: !!encrypted_credentials,
    status: expired && c.status === "connected" ? "disconnected" : c.status,
  };
}
