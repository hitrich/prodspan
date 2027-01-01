import { describe, expect, it } from "vitest";
import {
  activeAssistantConnection,
  buildListModelsPayload,
  canLoadLiveModels,
  catalogModelsForProvider,
  type Connection,
  connectionError,
  connectionLabel,
  copilotConnectionState,
  fallbackModelCatalog,
  filterAndGroupModels,
  findCatalogModel,
  hasCompleteRates,
  initialCloudModelState,
  isLocalCliConnection,
  isProbeModelUnlisted,
  kindLabel,
  type LocalCliAgent,
  localCliPayload,
  type ModelCatalog,
  modelDisplayName,
  modelTierLabel,
  type Probe,
  recommendedCatalogModel,
  resolveRatesOnModelChange,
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
      default_model_id: "gemma4:12b",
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
    expect(modelDisplayName("gpt-6.2-sol")).toBe("gpt-6.2-sol");
    expect(modelDisplayName("deterministic")).toBeUndefined();
    expect(modelDisplayName("assistant-profile")).toBeUndefined();
    expect(modelDisplayName(undefined)).toBeUndefined();
  });
});

describe("latest model catalog, live model loader, and probe helpers", () => {
  it("provides verified latest curated models for every cloud provider", () => {
    expect(recommendedCatalogModel("openai")?.id).toBe("gpt-6.2-sol");
    expect(recommendedCatalogModel("anthropic")?.id).toBe("claude-sonnet-5-6");
    expect(recommendedCatalogModel("google_gemini")?.id).toBe("gemini-helium");
    expect(recommendedCatalogModel("openrouter")?.id).toBe("anthropic/claude-sonnet-5.6");

    for (const provider of ["openai", "anthropic", "google_gemini", "openrouter"] as const) {
      const models = catalogModelsForProvider(provider);
      expect(models.length).toBeGreaterThanOrEqual(4);
      expect(models.some((m) => m.recommended)).toBe(true);
      for (const m of models) {
        expect(m.rates).toHaveLength(3);
        expect(m.rates.every((r) => Number.isFinite(r) && r >= 0)).toBe(true);
        expect(m.id).not.toMatch(/gpt-3\.5|gpt-4|gpt-5\.4|claude-3|gemini-1\.5|gemini-2\.0/i);
      }
    }
  });

  it("prefers live catalog from GET /v1/ai/model-catalog and falls back safely", () => {
    const liveCatalog: ModelCatalog = {
      updated_at: "2027-02-01",
      providers: {
        ...fallbackModelCatalog.providers,
        openai: [
          {
            id: "gpt-6.4-nova",
            label: "GPT-6.4 Nova",
            tier: "flagship",
            rates: [2.5, 0.125, 12],
            recommended: true,
          },
        ],
      },
    };
    expect(recommendedCatalogModel("openai", liveCatalog)?.id).toBe("gpt-6.4-nova");
    expect(recommendedCatalogModel("openai", null)?.id).toBe("gpt-6.2-sol");
    expect(recommendedCatalogModel("anthropic", liveCatalog)?.id).toBe("claude-sonnet-5-6");
    expect(findCatalogModel("google_gemini", "models/gemini-helium")?.id).toBe("gemini-helium");
    expect(modelTierLabel("flagship", true)).toBe("Recommended");
    expect(modelTierLabel("flagship", false)).toBe("Flagship");
    expect(modelTierLabel("reasoning")).toBe("Reasoning");
    expect(modelTierLabel("fast")).toBe("Fast");
  });

  it("auto-updates rates between curated models without clobbering custom user edits", () => {
    const fresh = initialCloudModelState("openai");
    expect(fresh).toEqual({
      model: "gpt-6.2-sol",
      rates: ["2", "0.1", "10"],
      ratesCustom: false,
    });

    // Switching to another curated model updates estimated rates automatically.
    const switched = resolveRatesOnModelChange({
      provider: "openai",
      nextModelId: "gpt-6.3-astra",
      currentRates: fresh.rates,
      ratesCustom: fresh.ratesCustom,
    });
    expect(switched).toEqual({ rates: ["8", "0.4", "40"], ratesCustom: false });

    // Switching to an uncataloged custom/live model clears stale curated rates.
    const uncataloged = resolveRatesOnModelChange({
      provider: "openai",
      nextModelId: "ft:gpt-6.2-sol:acme:custom",
      currentRates: switched.rates,
      ratesCustom: switched.ratesCustom,
    });
    expect(uncataloged).toEqual({ rates: ["", "", ""], ratesCustom: false });

    // Once a user enters custom rates, switching models never overwrites them.
    const customPreserved = resolveRatesOnModelChange({
      provider: "openai",
      nextModelId: "gpt-6-luna",
      currentRates: ["3.5", "0.25", "14"],
      ratesCustom: true,
    });
    expect(customPreserved).toEqual({ rates: ["3.5", "0.25", "14"], ratesCustom: true });

    // Saved connection whose rates differ from catalog starts with ratesCustom = true.
    const customInitial: Connection = {
      id: "conn-1",
      connection_kind: "byok_api",
      provider_or_agent: "openai",
      name: "OpenAI",
      status: "connected",
      default_model_id: "gpt-6.2-sol",
      estimated_prices: [2.5, 0.2, 11],
    };
    expect(initialCloudModelState("openai", customInitial)).toEqual({
      model: "gpt-6.2-sol",
      rates: ["2.5", "0.2", "11"],
      ratesCustom: true,
    });

    // Saved connection whose rates match catalog starts with ratesCustom = false.
    const defaultInitial: Connection = {
      ...customInitial,
      estimated_prices: [2, 0.1, 10],
    };
    expect(initialCloudModelState("openai", defaultInitial).ratesCustom).toBe(false);

    // Zero is treated as a valid complete rate; empty strings are incomplete.
    expect(hasCompleteRates(["0", "0", "0"])).toBe(true);
    expect(hasCompleteRates(["2", "", "10"])).toBe(false);
  });

  it("groups and filters curated and live account models without duplicate IDs", () => {
    const curated = catalogModelsForProvider("openai");
    const live = [
      { id: "gpt-6.3-astra", created: 1800000100 },
      { id: "gpt-6.2-sol-2026-12-01", created: 1800000050 },
      { id: "gpt-6.2-sol", created: 1800000000 },
    ];
    const all = filterAndGroupModels(curated, live, "");
    expect(all.curatedMatches.map((m) => m.id)).toEqual([
      "gpt-6.2-sol",
      "gpt-6.3-astra",
      "gpt-6.1-terra",
      "gpt-6-luna",
    ]);
    expect(all.extraLiveMatches.map((m) => m.id)).toEqual(["gpt-6.2-sol-2026-12-01"]);
    expect(all.liveIdSet.has("gpt-6.2-sol")).toBe(true);
    expect(all.liveIdSet.has("gpt-6-luna")).toBe(false);

    const filtered = filterAndGroupModels(curated, live, "reasoning");
    expect(filtered.curatedMatches.map((m) => m.id)).toEqual(["gpt-6.3-astra"]);
    expect(filtered.extraLiveMatches).toEqual([]);
  });

  it("builds strict payloads for POST /v1/ai/connections/models across draft and saved connections", () => {
    expect(() => buildListModelsPayload({ kind: "byok_api", provider: "openai", apiKey: "   " })).toThrow(
      /API key/i,
    );

    expect(
      buildListModelsPayload({ kind: "byok_api", provider: "openai", apiKey: "  sk-test-123  " }),
    ).toEqual({
      connection_kind: "byok_api",
      provider_or_agent: "openai",
      credentials: { api_key: "sk-test-123" },
    });

    expect(() =>
      buildListModelsPayload({ kind: "local_openai_compat", provider: "ollama", endpointUrl: "" }),
    ).toThrow(/local server endpoint/i);

    expect(
      buildListModelsPayload({
        kind: "local_openai_compat",
        provider: "ollama",
        endpointUrl: "http://localhost:11434/v1",
      }),
    ).toEqual({
      connection_kind: "local_openai_compat",
      provider_or_agent: "ollama",
      endpoint_url: "http://localhost:11434/v1",
    });

    const savedCloud: Connection = {
      id: "11111111-1111-4111-8111-111111111111",
      connection_kind: "byok_api",
      provider_or_agent: "anthropic",
      name: "Anthropic",
      status: "connected",
    };
    expect(buildListModelsPayload({ kind: "byok_api", provider: "anthropic", initial: savedCloud })).toEqual({
      connection_id: savedCloud.id,
    });
    expect(
      buildListModelsPayload({
        kind: "byok_api",
        provider: "anthropic",
        initial: savedCloud,
        apiKey: "sk-ant-new",
      }),
    ).toEqual({
      connection_id: savedCloud.id,
      credentials: { api_key: "sk-ant-new" },
    });

    const savedLocal: Connection = {
      id: "22222222-2222-4222-8222-222222222222",
      connection_kind: "local_openai_compat",
      provider_or_agent: "ollama",
      name: "Ollama",
      endpoint_url: "http://localhost:11434/v1",
      status: "connected",
    };
    // Unchanged endpoint is omitted so saved credentials aren't challenged unnecessarily.
    expect(
      buildListModelsPayload({
        kind: "local_openai_compat",
        provider: "ollama",
        initial: savedLocal,
        endpointUrl: "http://localhost:11434/v1",
      }),
    ).toEqual({
      connection_id: savedLocal.id,
    });
    // Changed endpoint is sent explicitly.
    expect(
      buildListModelsPayload({
        kind: "local_openai_compat",
        provider: "ollama",
        initial: savedLocal,
        endpointUrl: "http://127.0.0.1:11434/v1",
      }),
    ).toEqual({
      connection_id: savedLocal.id,
      endpoint_url: "http://127.0.0.1:11434/v1",
    });
  });

  it("respects probe.model_found and falls back to probe.models when absent", () => {
    const validDatedModel: Probe = {
      reachable: true,
      latency_ms: 42,
      model_found: true,
      models: ["gpt-6.2-sol", "gpt-6.3-astra"],
      capabilities: [],
    };
    expect(isProbeModelUnlisted(validDatedModel, "gpt-6.2-sol-2026-12-01")).toBe(false);

    const missingModel: Probe = {
      reachable: true,
      latency_ms: 42,
      model_found: false,
      models: ["gpt-6.2-sol", "gpt-6.3-astra"],
      capabilities: [],
    };
    expect(isProbeModelUnlisted(missingModel, "gpt-nonexistent")).toBe(true);

    const legacyProbe: Probe = {
      reachable: true,
      latency_ms: 15,
      models: ["gemma4:12b"],
      capabilities: [],
    };
    expect(isProbeModelUnlisted(legacyProbe, "gemma4:12b")).toBe(false);
    expect(isProbeModelUnlisted(legacyProbe, "other-model")).toBe(true);

    const unreachableProbe: Probe = {
      reachable: false,
      latency_ms: 100,
      model_found: false,
      models: [],
      capabilities: [],
    };
    expect(isProbeModelUnlisted(unreachableProbe, "gpt-6.2-sol")).toBe(false);
  });

  it("maps live model loader backend error codes to actionable copy", () => {
    expect(connectionError("MISSING_API_KEY")).toMatch(/Enter your API key/i);
    expect(connectionError("PROVIDER_AUTH_FAILED")).toMatch(/rejected this API key/i);
    expect(connectionError("PROVIDER_UNAVAILABLE")).toMatch(/Couldn’t reach the provider/i);
    expect(connectionError("CONNECTION_REVOKED")).toMatch(/revoked/i);
    expect(connectionError("INVALID_CONNECTION_KIND")).toMatch(/cloud API and local model/i);
    expect(connectionError("SESSION_REQUIRED")).toMatch(/workspace session/i);
    expect(connectionError("LOCAL_ONLY")).toMatch(/local-only mode/i);
    expect(connectionError("LOCAL_ONLY_MODE")).toMatch(/local-only mode/i);
    expect(connectionError("CONNECTION_OWNER_REQUIRED")).toMatch(/connection creator or a workspace owner/i);
    expect(connectionError("FORBIDDEN_ROLE")).toMatch(/owners and product leads/i);
    expect(connectionError("LOCAL_ENDPOINT_REQUIRED")).toMatch(/local model server address/i);
  });

  it("gates live model loading to writable owner and product_lead roles", () => {
    expect(canLoadLiveModels("owner", false)).toBe(true);
    expect(canLoadLiveModels("product_lead", false)).toBe(true);
    expect(canLoadLiveModels("engineer", false)).toBe(false);
    expect(canLoadLiveModels("viewer", false)).toBe(false);
    expect(canLoadLiveModels("owner", true)).toBe(false);
    expect(canLoadLiveModels("product_lead", true)).toBe(false);
  });
});
