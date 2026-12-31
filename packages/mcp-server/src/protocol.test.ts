import { describe, it, expect, vi } from "vitest";
import type { Principal } from "@prodspan/domain";
import { rpc, tools, resources } from "./index";
const actor: Principal = { user_id: "user", workspace_id: "workspace", role: "owner", scopes: ["mcp:read"] };
const hooks = {
  call: vi.fn(async () => ({ signal_count: 1 })),
  read: vi.fn(async () => []),
  authenticate: () => actor,
};
const msg = (method: string, params: object = {}) => ({ jsonrpc: "2.0", id: 10, method, params });
describe("MCP protocol", () => {
  it("advertises all tools and fixed resources", async () => {
    expect(new Set(tools.map((t) => t.name)).size).toBe(15);
    expect(resources).toHaveLength(6);
    expect(await rpc(msg("initialize"), actor, hooks)).toMatchObject({
      id: 10,
      result: { protocolVersion: "2025-03-26" },
    });
    expect(await rpc({ jsonrpc: "2.0", method: "notifications/initialized" }, actor, hooks)).toBeNull();
  });
  it("enforces mutation scopes independently of role", async () => {
    for (const tool of tools.filter((t) => !t.annotations.readOnlyHint)) {
      const result = await rpc(msg("tools/call", { name: tool.name }), actor, hooks);
      expect(result).toMatchObject({ error: { code: -32602 } });
    }
    expect(hooks.call).not.toHaveBeenCalled();
  });
  it("rejects unknown resource schemes and tools", async () => {
    expect(await rpc(msg("resources/read", { uri: "https://example.invalid" }), actor, hooks)).toMatchObject({
      error: { code: -32002 },
    });
    expect(await rpc(msg("tools/call", { name: "unknown" }), actor, hooks)).toMatchObject({
      error: { code: -32602 },
    });
    expect(hooks.read).not.toHaveBeenCalled();
  });
  it("routes reads and keeps results serialized as data", async () => {
    const call = await rpc(msg("tools/call", { name: "prodspan_query_signals" }), actor, hooks);
    expect(call).toMatchObject({ result: { content: [{ type: "text", text: '{"signal_count":1}' }] } });
    expect(await rpc(msg("resources/read", { uri: "prodspan://surfaces" }), actor, hooks)).toMatchObject({
      result: { contents: [{ text: "[]" }] },
    });
  });
});
