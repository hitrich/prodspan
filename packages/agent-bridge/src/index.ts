import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";
import { z } from "zod";

export const protocol = "prodspan.bridge.v1";
export const agents = z.enum([
  "claude_code",
  "codex_cli",
  "antigravity",
  "cursor",
  "gemini_cli",
  "custom_mcp",
]);
export const capabilities = z.enum([
  "fast_extraction",
  "signal_clustering",
  "competitor_diff",
  "deep_product_strategy",
  "decision_playbook",
  "code_aware_spec",
  "data_mutation_proposer",
  "context_compaction",
  "entailment_and_routing",
  "independent_verifier",
]);
export const ticket = z.object({
  workspace_id: z.string().uuid(),
  connection_id: z.string().uuid(),
  user_id: z.string().uuid(),
  agent: agents,
  token: z.string().regex(/^ps_brg_[a-f0-9]{12}_[\w-]{43}$/),
  expires_at: z.string().datetime(),
});
export type Ticket = z.infer<typeof ticket>;
export const task = z.object({
  kind: z.enum(["invoke", "handoff"]),
  runId: z.string().uuid(),
  capability: capabilities,
  prompt: z.string().min(1).max(60000),
  promptPrefixHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  scopedMcpJwt: z.string().max(2048).optional(),
  mcpReadOnlyEndpoint: z.string().url().optional(),
  executionMode: z.literal("plan_first_human_confirmed"),
  handoffFirewallPassed: z.literal(true),
  timeoutMs: z.number().int().min(5000).max(120000),
});
export type Task = z.infer<typeof task>;
const result = z.object({
  kind: z.literal("result"),
  runId: z.string().uuid(),
  status: z.enum(["in_progress", "completed", "failed", "cancelled"]),
  text: z.string().max(50000).default(""),
});
export type Result = z.infer<typeof result>;
export const body = z.discriminatedUnion("kind", [
  task,
  result,
  z.object({ kind: z.literal("heartbeat"), agent: agents }),
]);
export type Body = z.input<typeof body>;
const envelope = z.object({
  protocol: z.literal(protocol),
  nonce: z.string().uuid(),
  timestamp: z.number().int(),
  direction: z.enum(["server", "client"]),
  data: z.string().max(100000),
  signature: z
    .string()
    .length(64)
    .regex(/^[0-9a-f]+$/),
});
type Direction = z.infer<typeof envelope>["direction"];
function mac(secret: string, direction: Direction, nonce: string, timestamp: number, data: string) {
  return createHmac("sha256", secret)
    .update(JSON.stringify([protocol, direction, nonce, timestamp, data]))
    .digest();
}
export function seal(secret: string, direction: Direction, payload: Body, timestamp = Date.now()) {
  const nonce = randomUUID(),
    data = JSON.stringify(body.parse(payload));
  return {
    protocol,
    nonce,
    timestamp,
    direction,
    data,
    signature: mac(secret, direction, nonce, timestamp, data).toString("hex"),
  };
}
/** Consumes the nonce only after authentication. The store must reserve it atomically. */
export async function unseal(
  secret: string,
  direction: Direction,
  input: unknown,
  reserve: (nonce: string) => Promise<boolean>,
) {
  const f = envelope.parse(input);
  if (
    f.direction !== direction ||
    Math.abs(Date.now() - f.timestamp) > 60000 ||
    !timingSafeEqual(mac(secret, direction, f.nonce, f.timestamp, f.data), Buffer.from(f.signature, "hex")) ||
    !(await reserve(f.nonce))
  )
    throw new Error("Rejected stale, replayed or unauthenticated bridge frame");
  return body.parse(JSON.parse(f.data));
}
export function withinRepo(root: string, requested: string) {
  const r = realpathSync(root),
    target = realpathSync(resolve(r, requested));
  const path = relative(r, target);
  if (isAbsolute(path) || path === ".." || path.startsWith(".." + sep))
    throw new Error("Path outside the paired repository");
  return target;
}
export function serverOrigin(raw: string) {
  const url = new URL(raw);
  if (
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.hash ||
    url.search ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
  )
    throw new Error("Use an HTTPS origin or loopback HTTP for development");
  return url.origin;
}

export {
  buildLocalCliPath,
  buildLocalCliSearchDirs,
  buildSafeChildEnv,
  commands,
  detectLocalClis,
  LOCAL_CLI_PLAN_PREFIX,
  localCliAgents,
  localCliSpecs,
  LocalCliValidationError,
  MAX_LOCAL_CLI_OUTPUT_CHARS,
  MAX_LOCAL_CLI_STDERR_CHARS,
  resolveLocalCliBinary,
  runLocalCliTask,
  validateLocalCliCwd,
  type LocalCliAgent,
  type LocalCliDetection,
  type LocalCliErrorCode,
  type LocalCliPathOptions,
  type LocalCliRunOptions,
  type LocalCliRunResult,
  type LocalCliSpec,
  type ValidateCwdOptions,
} from "./local-cli.js";
