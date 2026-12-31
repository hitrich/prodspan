import { createInterface } from "node:readline";
const token = process.env.PRODSPAN_MCP_TOKEN;
const endpoint = new URL("/v1/mcp", process.env.PRODSPAN_URL || "https://localhost:3000");
if (!token) throw new Error("PRODSPAN_MCP_TOKEN is required");
if (endpoint.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname))
  throw new Error("Remote MCP requires HTTPS");
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of input) {
  let id: unknown = null;
  try {
    const payload = JSON.parse(line);
    id = payload.id;
    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json, text/event-stream",
        Authorization: "Bearer " + token,
      },
      body: JSON.stringify(payload),
      redirect: "error",
      signal: AbortSignal.timeout(30000),
    });
    if (!response.ok) throw new Error("MCP request failed");
    if (response.status !== 202 && id !== undefined)
      process.stdout.write(JSON.stringify(await response.json()) + "\n");
  } catch {
    if (id !== undefined)
      process.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id,
          error: {
            code: id === null ? -32700 : -32603,
            message: id === null ? "Parse error" : "MCP request failed",
          },
        }) + "\n",
      );
  }
}
