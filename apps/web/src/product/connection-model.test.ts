import { describe, expect, it } from "vitest";
import {
  type Connection,
  connectionError,
  connectionLabel,
  isLocalCliConnection,
  kindLabel,
  localCliPayload,
} from "./connection-model";

describe("desktop local CLI connection helpers", () => {
  it("distinguishes desktop local CLIs from remote bridges and MCP clients", () => {
    const cliConn: Pick<Connection, "connection_kind" | "bridge_mode"> = {
      connection_kind: "cli_agent_bridge",
    };
    const explicitLocal: Pick<Connection, "connection_kind" | "bridge_mode"> = {
      connection_kind: "cli_agent_bridge",
      bridge_mode: "desktop_local_cli",
    };
    const mcpConn: Pick<Connection, "connection_kind" | "bridge_mode"> = {
      connection_kind: "mcp_external_client",
    };
    const cloudConn: Pick<Connection, "connection_kind" | "bridge_mode"> = {
      connection_kind: "byok_api",
    };

    expect(isLocalCliConnection(cliConn, true)).toBe(true);
    expect(isLocalCliConnection(cliConn, false)).toBe(false);
    expect(isLocalCliConnection(explicitLocal, false)).toBe(true);
    expect(isLocalCliConnection(mcpConn, true)).toBe(false);
    expect(isLocalCliConnection(cloudConn, true)).toBe(false);
    expect(isLocalCliConnection(undefined, true)).toBe(false);
  });

  it("uses desktop-friendly labels for cli_agent_bridge while preserving web labels", () => {
    expect(kindLabel("cli_agent_bridge", true)).toBe("Local coding CLI");
    expect(kindLabel("cli_agent_bridge", false)).toBe("Agent bridge");
    expect(kindLabel("mcp_external_client", true)).toBe("MCP client");
    expect(kindLabel("byok_api", true)).toBe("Cloud API");
    expect(kindLabel("local_openai_compat", true)).toBe("Local model");
  });

  it("builds valid create and update payloads for all 5 local CLI agents", () => {
    for (const agent of ["antigravity", "claude_code", "codex_cli", "gemini_cli", "cursor"]) {
      const created = localCliPayload({
        agent,
        name: "  My " + agent + "  ",
        localCwd: "  /Users/alice/projects/app  ",
        allowedEntityScopes: ["spec_document", "clustered_issue"],
      });
      expect(created).toEqual({
        name: "My " + agent,
        connection_kind: "cli_agent_bridge",
        provider_or_agent: agent,
        local_cwd: "/Users/alice/projects/app",
        allowed_entity_scopes: ["spec_document", "clustered_issue"],
      });
    }

    const edited = localCliPayload({
      agent: "antigravity",
      name: "  Antigravity Repo  ",
      localCwd: "  /Users/alice/projects/other  ",
      allowedEntityScopes: ["spec_document"],
      isEdit: true,
    });
    expect(edited).toEqual({
      name: "Antigravity Repo",
      local_cwd: "/Users/alice/projects/other",
      allowed_entity_scopes: ["spec_document"],
    });
  });

  it("rejects invalid agents, empty names, and missing project folders", () => {
    expect(() =>
      localCliPayload({
        agent: "custom_mcp",
        name: "MCP",
        localCwd: "/Users/alice/projects/app",
        allowedEntityScopes: [],
      }),
    ).toThrow(/supported local coding CLI/i);

    expect(() =>
      localCliPayload({
        agent: "antigravity",
        name: "   ",
        localCwd: "/Users/alice/projects/app",
        allowedEntityScopes: [],
      }),
    ).toThrow(/connection name/i);

    expect(() =>
      localCliPayload({
        agent: "antigravity",
        name: "Antigravity",
        localCwd: "   ",
        allowedEntityScopes: [],
      }),
    ).toThrow(/repository folder/i);
  });

  it("maps backend local_cwd and bridge error codes to actionable messages", () => {
    expect(connectionError("LOCAL_CWD_REQUIRED")).toMatch(/repository folder/i);
    expect(connectionError("LOCAL_CWD_NOT_ABSOLUTE")).toMatch(/full path/i);
    expect(connectionError("LOCAL_CWD_NOT_FOUND")).toMatch(/wasn’t found/i);
    expect(connectionError("LOCAL_CWD_NOT_DIRECTORY")).toMatch(/folder rather than a single file/i);
    expect(connectionError("LOCAL_CWD_DISALLOWED")).toMatch(/home folder, system directories/i);
    expect(connectionError("PAIR_WITH_DEVICE_CODE")).toMatch(/remote bridge pairing/i);
    expect(connectionError("local_endpoint_disallowed", true)).toMatch(/127\.0\.0\.1/);
    expect(connectionError("local_endpoint_disallowed", false)).toMatch(/administrator/);
    expect(connectionError("Custom backend message")).toBe("Custom backend message");
  });

  it("formats connection labels cleanly for both named and UUID-default connections", () => {
    const named: Connection = {
      id: "c1",
      connection_kind: "cli_agent_bridge",
      provider_or_agent: "antigravity",
      name: "Antigravity · Frontend",
      status: "connected",
      bridge_mode: "desktop_local_cli",
      local_cwd: "/Users/alice/projects/web",
    };
    const uuidNamed: Connection = {
      ...named,
      name: "agent-5e702d2f-7a18-4c10-aac2-802ffaf8db00",
    };
    expect(connectionLabel(named)).toBe("Antigravity · Frontend");
    expect(connectionLabel(uuidNamed)).toBe("Antigravity");
  });
});
