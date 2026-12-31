import { readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { loadMcpLock, quarantine, McpClientSecurityFirewall } from "./mcp-firewall.js";
import { sanitize } from "../grounding/injection-guard.js";
import { digest } from "../calculators/duration-model.js";

const safePath = z
  .string()
  .min(1)
  .max(300)
  .regex(/^[\w@.-]+(?:\/[\w@.-]+)*$/)
  .refine(
    (p) =>
      p
        .split("/")
        .every(
          (part) =>
            !part.startsWith(".") &&
            !/(?:secret|credential|id_(?:rsa|ed25519)|token|password|\.key$|\.pem$|\.p12$|\.crt$)/i.test(
              part,
            ),
        ),
    "Sensitive repository path",
  );
export const RepoOperation = z.discriminatedUnion("operation", [
  z.object({
    operation: z.literal("list_files"),
    path_prefix: safePath.optional(),
    max_entries: z.number().int().min(1).max(100).default(50),
  }),
  z.object({
    operation: z.literal("read_file"),
    file_path: safePath,
    start_line: z.number().int().positive().default(1),
    end_line: z.number().int().positive().default(200),
  }),
  z.object({
    operation: z.literal("search_code"),
    query: z
      .string()
      .min(2)
      .max(120)
      .regex(/^[\w .-]+$/),
    path_glob: safePath.optional(),
    max_matches: z.number().int().min(1).max(30).default(15),
  }),
  z.object({
    operation: z.literal("recent_commits"),
    path_filter: safePath.optional(),
    limit: z.number().int().positive().max(20).default(10),
  }),
]);
const response = z.object({ jsonrpc: z.literal("2.0"), id: z.string(), result: z.record(z.unknown()) });
const secrets =
  /-----BEGIN [^-\n]*PRIVATE KEY-----[\s\S]*?-----END [^-\n]*PRIVATE KEY-----|\b(?:gh[pousr]_|github_pat_|sk-|ps_(?:brg|mcp|ing|adm|qry)_|AKIA)[\w-]{12,}|(?:api[_-]?key|secret|password|token|authorization)\s*[:=]\s*[^\n,]+/gi;
export function repoExcerpt(raw: string) {
  if (Buffer.byteLength(raw) > 65536) throw new Error("Repository response exceeds 64 KiB");
  let count = 0;
  const stripped = raw
    .split("\n")
    .slice(0, 400)
    .join("\n")
    .replace(secrets, () => {
      count++;
      return "[redacted]";
    });
  return { content: sanitize(stripped), content_hash: digest(raw), redacted_secrets_count: count };
}
/** Operators explicitly bind a trusted read-only MCP service to one tenant.
 * No part of the destination or authentication is accepted from model output. */
export async function readRepoSpecsViaMcp(ws: string, input: unknown) {
  const command = RepoOperation.parse(input);
  if (
    command.operation === "read_file" &&
    (command.end_line < command.start_line || command.end_line - command.start_line >= 400)
  )
    throw new Error("Invalid line range");
  const raw = process.env.PRODSPAN_REPO_MCP_URL;
  if (!raw || process.env.PRODSPAN_REPO_WORKSPACE_ID !== ws) return null;
  const server = z.string().uuid().parse(process.env.PRODSPAN_REPO_MCP_CONNECTION_ID);
  const guard = new McpClientSecurityFirewall();
  const lock = await loadMcpLock(ws, server);
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password || url.hash || url.search)
    throw new Error("Use a fixed HTTPS repository MCP endpoint");
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
    "MCP-Protocol-Version": "2025-03-26",
  };
  if (process.env.PRODSPAN_REPO_MCP_TOKEN_FILE) {
    const token = (await readFile(process.env.PRODSPAN_REPO_MCP_TOKEN_FILE, "utf8")).trim();
    headers.Authorization = "Bearer " + token;
  }
  const timeout = AbortSignal.timeout(7000);
  async function rpc(method: string, params: object, notify = false) {
    const id = notify ? undefined : randomUUID();
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
      redirect: "error",
      signal: timeout,
    });
    if (!res.ok) throw new Error("Repository MCP request failed");
    const session = res.headers.get("mcp-session-id");
    if (session) headers["Mcp-Session-Id"] = session;
    if (notify) {
      await res.body?.cancel();
      return {};
    }
    if (!res.body) throw new Error("Repository MCP response missing");
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    const streaming = res.headers.get("content-type")?.includes("text/event-stream");
    let text = "",
      size = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        size += value.length;
        if (size > 131072) throw new Error("Repository MCP response too large");
        text += decoder.decode(value, { stream: true });
        if (streaming) {
          const records = text.split(/\r?\n\r?\n/);
          text = records.pop() ?? "";
          for (const record of records) {
            const payload = record
              .split(/\r?\n/)
              .filter((v) => v.startsWith("data:"))
              .map((v) => v.slice(5))
              .join("\n");
            if (!payload) continue;
            const message = JSON.parse(payload);
            if (message?.method === "notifications/tools/list_changed") return await quarantine(ws, server);
            const m = response.safeParse(message);
            if (m.success && m.data.id === id) return m.data.result;
          }
        }
      }
      const message = JSON.parse(text + decoder.decode());
      if (message?.method === "notifications/tools/list_changed") return await quarantine(ws, server);
      const m = response.parse(message);
      if (m.id !== id) throw new Error("Unexpected repository RPC ID");
      return m.result;
    } finally {
      await reader.cancel();
    }
  }
  const hello = await rpc("initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "prodspan", version: "1.0.0" },
  });
  if (!("protocolVersion" in hello) || hello.protocolVersion !== "2025-03-26")
    throw new Error("Unsupported repository MCP protocol");
  await rpc("notifications/initialized", {}, true);
  const { operation, ...args } = command;
  const listing = await rpc("tools/list", {});
  try {
    if ("nextCursor" in listing) throw new Error("Incomplete manifest");
    guard.verify(lock, "tools" in listing ? listing.tools : [], operation);
  } catch {
    return quarantine(ws, server);
  }
  const output = guard.output(await rpc("tools/call", { name: operation, arguments: args }));
  const data = repoExcerpt(output.text);
  const current = await loadMcpLock(ws, server);
  if (digest(current) !== digest(lock)) return quarantine(ws, server);
  return {
    ...data,
    tainted_context_warning: true,
    operation,
    evidence_id: "ev_repo_" + data.content_hash.slice(0, 12),
  };
}
