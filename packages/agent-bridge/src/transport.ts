import { WebSocket } from "ws";
import { request as plainRequest } from "node:http";
import { request as tlsRequest } from "node:https";
import { protocol, serverOrigin, type Ticket } from "./index.js";

/** Explicit argument arrays only. All product text goes to stdin after local consent. */
export const commands = {
  claude_code: [
    "claude",
    "--print",
    "--permission-mode",
    "plan",
    "--tools",
    "",
    "--strict-mcp-config",
    "--disable-slash-commands",
    "--no-session-persistence",
    "--output-format",
    "text",
  ],
  codex_cli: [
    "codex",
    "exec",
    "--sandbox",
    "read-only",
    "--ephemeral",
    "--ignore-user-config",
    "--ignore-rules",
    "-",
  ],
  antigravity: [
    "agy",
    "--mode",
    "plan",
    "--sandbox",
    "--no-server",
    "--disable-slash-commands",
    "--output-format",
    "text",
    "--print",
  ],
  cursor: ["agent", "--print", "--mode", "ask"],
  gemini_cli: ["gemini", "--approval-mode", "plan", "-p", "Analyze the provided input."],
  custom_mcp: null,
} as const;

export function openSession(base: string, ticket: Ticket, ca?: Buffer) {
  return new WebSocket(serverOrigin(base).replace(/^http/, "ws") + "/v1/ai/bridge/session", protocol, {
    headers: { Authorization: "Bearer " + ticket.token, "X-Prodspan-Workspace-Id": ticket.workspace_id },
    minVersion: "TLSv1.3",
    rejectUnauthorized: true,
    ca,
    handshakeTimeout: 8000,
    maxPayload: 131072,
    followRedirects: false,
  });
}

export function postBridge(
  base: string,
  path: "session" | "device" | "token",
  body: unknown,
  auth?: Ticket,
  ca?: Buffer,
) {
  const url = new URL("/v1/ai/bridge/" + path, serverOrigin(base));
  const data = Buffer.from(JSON.stringify(body));
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "Content-Length": String(data.length),
  };
  if (auth) {
    headers.Authorization = "Bearer " + auth.token;
    headers["X-Prodspan-Workspace-Id"] = auth.workspace_id;
  }
  const request = url.protocol === "https:" ? tlsRequest : plainRequest;
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = request(
      url,
      {
        method: "POST",
        headers,
        signal: AbortSignal.timeout(32000),
        ...(url.protocol === "https:"
          ? { minVersion: "TLSv1.3" as const, rejectUnauthorized: true, ca }
          : {}),
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on("error", reject);
        res.on("data", (part: Buffer) => {
          if ((size += part.length) > 131072) {
            res.destroy(new Error("Oversized agent response"));
            return;
          }
          chunks.push(part);
        });
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 500, body: Buffer.concat(chunks).toString("utf8") }),
        );
      },
    );
    req.on("error", reject).end(data);
  });
}
