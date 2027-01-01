import { describe, expect, it } from "vitest";
import {
  activeAssistantConnection,
  type Connection,
  connectionError,
  connectionLabel,
  copilotConnectionState,
  isLocalCliConnection,
  kindLabel,
  type LocalCliAgent,
  localCliPayload,
  modelDisplayName,
  setupKindOrder,
  sortCliProviders,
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

  it("defaults Desktop setup chooser to Local CLI first while preserving API keys and local servers", () => {
    expect(setupKindOrder(false, true)).toEqual(["cli_agent_bridge", "byok_api", "local_openai_compat"]);
    expect(setupKindOrder(true, true)).toEqual(["cli_agent_bridge"]);
    expect(setupKindOrder(false, false)).toEqual(["local_openai_compat", "byok_api"]);
    expect(setupKindOrder(true, false)).toEqual(["cli_agent_bridge"]);
  });

  it("sorts detected installed local CLIs first without dropping uninstalled CLIs", () => {
    const detected: LocalCliAgent[] = [
      {
        agent: "claude_code",
        label: "Claude Code",
        command: "claude",
        installed: false,
        binary_path: null,
        read_only_flags: [],
        execution_mode: "read_only_plan",
      },
      {
        agent: "gemini_cli",
        label: "Gemini CLI",
        command: "gemini",
        installed: true,
        binary_path: "/opt/homebrew/bin/gemini",
        read_only_flags: [],
        execution_mode: "read_only_plan",
      },
      {
        agent: "antigravity",
        label: "Antigravity",
        command: "agy",
        installed: true,
        binary_path: "/opt/homebrew/bin/agy",
        read_only_flags: [],
        execution_mode: "read_only_plan",
      },
    ];
    const sorted = sortCliProviders(detected).map(([id]) => id);
    expect(sorted.slice(0, 2)).toEqual(["antigravity", "gemini_cli"]);
    expect(sorted).toHaveLength(5);
    expect(new Set(sorted)).toEqual(
      new Set(["antigravity", "claude_code", "codex_cli", "gemini_cli", "cursor"]),
    );
  });

  it("prompts Desktop users to connect their local CLI in Ask expert when unconfigured", () => {
    const emptyDesktop = copilotConnectionState([], { isDesktop: true, role: "owner" });
    expect(emptyDesktop.needsLocalCliSetup).toBe(true);
    expect(emptyDesktop.active).toBeUndefined();
    expect(emptyDesktop.label).toBe("Connect local CLI");
    expect(emptyDesktop.href).toBe("/settings/ai?setup=assistant&returnTo=connections");
    expect(emptyDesktop.title).toMatch(/Antigravity.*Claude Code.*Codex CLI.*Gemini CLI.*Cursor/);

    const revokedOnly = copilotConnectionState(
      [
        {
          id: "c-revoked",
          connection_kind: "cli_agent_bridge",
          provider_or_agent: "claude_code",
          name: "Claude Code",
          status: "revoked",
        },
      ],
      { isDesktop: true, role: "owner" },
    );
    expect(revokedOnly.needsLocalCliSetup).toBe(true);
    expect(revokedOnly.label).toBe("Connect local CLI");

    const loadingDesktop = copilotConnectionState(undefined, { isDesktop: true, role: "owner" });
    expect(loadingDesktop.needsLocalCliSetup).toBe(false);
    expect(loadingDesktop.label).toBe("AI connections");
  });

  it("shows the connected Local CLI name cleanly as the active assistant in Ask expert on Desktop", () => {
    const cli: Connection = {
      id: "cli-1",
      connection_kind: "cli_agent_bridge",
      provider_or_agent: "claude_code",
      name: "Claude Code · Repo",
      status: "connected",
      bridge_mode: "desktop_local_cli",
      local_cwd: "/Users/alice/projects/app",
    };
    const ollama: Connection = {
      id: "llm-1",
      connection_kind: "local_openai_compat",
      provider_or_agent: "ollama",
      name: "Ollama",
      default_model_id: "llama3.3",
      status: "connected",
    };
    const mcpOnly: Connection = {
      id: "mcp-1",
      connection_kind: "mcp_external_client",
      provider_or_agent: "custom_mcp",
      name: "External MCP",
      status: "connected",
    };

    expect(activeAssistantConnection([mcpOnly], true)).toBeUndefined();
    expect(activeAssistantConnection([ollama, cli], true)?.id).toBe("cli-1");
    expect(activeAssistantConnection([ollama], true)?.id).toBe("llm-1");

    const state = copilotConnectionState([ollama, cli], { isDesktop: true, role: "owner" });
    expect(state.needsLocalCliSetup).toBe(false);
    expect(state.isLocalCli).toBe(true);
    expect(state.label).toBe("Claude Code · Repo");
    expect(state.href).toBe("/settings/ai");
    expect(state.title).toMatch(/Local CLI powers Ask expert/);
  });

  it("preserves Web Ask expert connection prompts when not on Desktop", () => {
    const emptyWebOwner = copilotConnectionState([], { isDesktop: false, role: "owner" });
    expect(emptyWebOwner.setupModel).toBe(true);
    expect(emptyWebOwner.needsLocalCliSetup).toBe(false);
    expect(emptyWebOwner.label).toBe("Connect model");

    const emptyWebMember = copilotConnectionState([], { isDesktop: false, role: "product_lead" });
    expect(emptyWebMember.setupModel).toBe(false);
    expect(emptyWebMember.label).toBe("AI connections");
  });

  it("formats local CLI provider IDs from Ask expert responses into human-readable names", () => {
    expect(modelDisplayName("antigravity")).toBe("Antigravity");
    expect(modelDisplayName("claude_code")).toBe("Claude Code");
    expect(modelDisplayName("codex_cli")).toBe("Codex CLI");
    expect(modelDisplayName("gemini_cli")).toBe("Gemini CLI");
    expect(modelDisplayName("cursor")).toBe("Cursor");
    expect(modelDisplayName("gpt-5.4-mini")).toBe("gpt-5.4-mini");
    expect(modelDisplayName("deterministic")).toBeUndefined();
    expect(modelDisplayName("assistant-profile")).toBeUndefined();
    expect(modelDisplayName(undefined)).toBeUndefined();
  });
});
