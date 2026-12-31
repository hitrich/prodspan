import { z } from "zod";
import { blake3, canonicalize, computeCanonicalSnapshotSha256 as sha } from "@prodspan/security";
import { toolNames } from "./tool-catalog.js";
import { injected, sanitize } from "../grounding/injection-guard.js";
import { fail, rows, one } from "./store.js";

export const RESERVED_BUILTIN_TOOL_NAMES = new Set<string>([
  ...toolNames,
  "read_skill_reference",
  "read_scratchpad_slice",
]);
const name = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const tool = z
  .object({
    name,
    inputSchema: z.object({ type: z.literal("object") }).passthrough(),
    description: z.string().max(4000).optional(),
    outputSchema: z.record(z.unknown()).optional(),
    annotations: z.record(z.unknown()).optional(),
  })
  .strict();
const toolList = z.array(tool).min(1).max(100);
const pins = z.object({ name, alias: name.optional(), digest: z.string().regex(/^[0-9a-f]{64}$/) });
const lockSchema = z.object({ server: z.string().uuid(), tools: z.array(pins).min(1).max(100) });
export type McpLock = z.infer<typeof lockSchema>;
const result = z
  .object({
    isError: z.literal(false).optional(),
    content: z
      .array(z.object({ type: z.literal("text"), text: z.string() }).strict())
      .min(1)
      .max(100),
  })
  .strict();
function fingerprint(value: unknown) {
  const jcs = canonicalize(value);
  if (/\\u[dD][89a-fA-F][\da-fA-F]{2}/.test(jcs) || Buffer.byteLength(jcs) > 65536)
    fail("INVALID_MCP_SCHEMA", 422);
  return Buffer.from(blake3(new TextEncoder().encode(jcs))).toString("hex");
}
export class McpClientSecurityFirewall {
  qualifyAndCheckShadowing(server: string, raw: string, others: string[], alias?: string) {
    for (const n of [raw, alias ?? raw]) {
      if (!name.safeParse(n).success) fail("INVALID_MCP_TOOL_NAME", 422);
      if (RESERVED_BUILTIN_TOOL_NAMES.has(n.toLowerCase()) || /^prodspan_/i.test(n))
        fail("BLOCKED_BUILTIN_SHADOWING", 422);
    }
    const visible = (alias ?? raw).toLowerCase();
    if (others.some((x) => x.toLowerCase() === visible)) fail("BLOCKED_CROSS_SERVER_SHADOWING", 422);
    return server + ":" + visible;
  }
  pin(server: string, items: unknown, others: McpLock[] = [], aliases: Record<string, string> = {}): McpLock {
    const used = others.flatMap((o) => o.tools.map((t) => t.alias ?? t.name)),
      seen = new Set<string>();
    const tools = toolList.parse(items).map((t) => {
      const alias = Object.hasOwn(aliases, t.name) ? aliases[t.name] : undefined;
      this.qualifyAndCheckShadowing(server, t.name, used, alias);
      if (seen.has(t.name.toLowerCase()) || injected(JSON.stringify(t))) fail("INVALID_MCP_SCHEMA", 422);
      used.push(alias ?? t.name);
      seen.add(t.name.toLowerCase());
      return { name: t.name, ...(alias ? { alias } : {}), digest: fingerprint(t) };
    });
    return lockSchema.parse({ server, tools });
  }
  verify(lock: McpLock, items: unknown, operation: string) {
    const live = toolList.parse(items);
    if (
      !lock.tools.some((t) => t.name === operation) ||
      live.length !== lock.tools.length ||
      lock.tools.some((t) => !live.some((item) => item.name === t.name && fingerprint(item) === t.digest))
    )
      fail("MCP_SCHEMA_CHANGED_SINCE_PROPOSAL", 409);
  }
  output(raw: unknown) {
    if (Buffer.byteLength(JSON.stringify(raw)) > 20480) fail("MCP_OUTPUT_TOO_LARGE", 422);
    const text = result
      .parse(raw)
      .content.map((c) => c.text)
      .join("\n");
    if (injected(text) || injected(sanitize(text))) fail("MCP_OUTPUT_POISONED", 422);
    return { text, tainted_context_warning: true as const };
  }
}
export async function loadMcpLock(ws: string, id: string) {
  const record = await one(
    ws,
    "SELECT mcp_lockfile_json,mcp_lockfile_sha256,mcp_quarantined_at FROM ai_connections WHERE id=$1 AND revoked_at IS NULL AND deleted_at IS NULL",
    [id],
  );
  const lock = lockSchema.parse(record.mcp_lockfile_json);
  if (lock.server !== id || record.mcp_quarantined_at || sha(lock) !== record.mcp_lockfile_sha256)
    fail("MCP_SCHEMA_CHANGED_SINCE_PROPOSAL", 409);
  return lock;
}
export async function quarantine(ws: string, id: string): Promise<never> {
  await rows(ws, "UPDATE ai_connections SET mcp_quarantined_at=now(),status='degraded' WHERE id=$1", [id]);
  fail("MCP_SCHEMA_CHANGED_SINCE_PROPOSAL", 409);
}
