export type Options = Record<string, string>;

export const kinds = {
  cli_agent_bridge: "Agent bridge",
  local_openai_compat: "Local model",
  byok_api: "Cloud API",
  mcp_external_client: "MCP client",
};

export function kindLabel(kind: keyof typeof kinds, isDesktop = false): string {
  if (isDesktop && kind === "cli_agent_bridge") return "Local coding CLI";
  return kinds[kind];
}

export const providers: Record<keyof typeof kinds, Options> = {
  cli_agent_bridge: {
    claude_code: "Claude Code",
    codex_cli: "Codex CLI",
    antigravity: "Antigravity",
    cursor: "Cursor",
    gemini_cli: "Gemini CLI",
  },
  local_openai_compat: { ollama: "Ollama", vllm: "vLLM", lm_studio: "LM Studio" },
  byok_api: {
    openai: "OpenAI",
    anthropic: "Anthropic",
    google_gemini: "Google Gemini",
    openrouter: "OpenRouter",
  },
  mcp_external_client: { custom_mcp: "Custom MCP" },
};

export const url = "/v1/ai/connections";
export const routingUrl = "/v1/ai/routing";
export const localClisUrl = "/v1/ai/local-clis";

export type LocalCliAgent = {
  agent: string;
  label: string;
  command: string;
  installed: boolean;
  binary_path: string | null;
  read_only_flags: string[];
  execution_mode: string;
};

export type LocalCliDiscovery = {
  enabled: boolean;
  agents: LocalCliAgent[];
};

export type Connection = {
  id: string;
  connection_kind: keyof typeof kinds;
  provider_or_agent: string;
  name: string;
  status: string;
  created_by?: string;
  endpoint_url?: string;
  default_model_id?: string;
  allowed_entity_scopes?: string[];
  last_heartbeat_at?: string;
  bridge_token_prefix?: string;
  enabled?: boolean;
  model_priced?: boolean;
  estimated_prices?: [number, number, number] | null;
  bridge_mode?: "desktop_local_cli" | "remote_bridge";
  local_cwd?: string | null;
  execution_mode?: string | null;
  last_error?: string | null;
};

export type Route = {
  primary_connection_id: string | null;
  fallback_connection_ids: string[];
  allow_cloud_fallback?: boolean;
  max_latency_ms?: number;
};

export type Routing = {
  capability_routes: Record<string, Route>;
  autonomy_policy: Record<string, string>;
};

export type Probe = {
  model_priced?: boolean;
  reachable: boolean;
  latency_ms: number;
  models: string[];
  capabilities: string[];
  local_cli?: {
    command: string;
    binary_path: string | null;
    cwd: string;
    execution_mode: string;
  } | null;
  error?: string | null;
};

export const localExample: Options = {
  ollama: "http://localhost:11434/v1",
  lm_studio: "http://localhost:1234/v1",
  vllm: "http://localhost:8000/v1",
};

export const cliNames: Options = {
  codex_cli: "codex",
  claude_code: "claude",
  antigravity: "agy",
  gemini_cli: "gemini",
  cursor: "agent",
};

export function isLocalCliConnection(
  c?: Pick<Connection, "connection_kind" | "bridge_mode">,
  isDesktop = false,
): boolean {
  if (!c) return false;
  return c.bridge_mode === "desktop_local_cli" || (isDesktop && c.connection_kind === "cli_agent_bridge");
}

// The service can assign an identifier as a default name. Keep it intact in
// the edit form and the revocation confirmation, out of everyday choices.
export function connectionLabel(c: Connection): string {
  if (
    c.name &&
    !/^(?:(?:provider|connection|agent|model)[ -])?[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(c.name)
  )
    return c.name;
  const provider = providers[c.connection_kind]?.[c.provider_or_agent] ?? kinds[c.connection_kind];
  return c.default_model_id ? provider + " · " + c.default_model_id : provider;
}

export function connectionError(message: string, isDesktop = false): string {
  const advice: Options = {
    "invalid or expired code":
      "That code is invalid or expired. Run the command again and enter the new code.",
    "agent mismatch": "That code came from a different agent. Run the command above and enter the new code.",
    "bridge owner mismatch": "Start the bridge with the same agent and account, then enter a fresh code.",
    "reenter credentials": "Enter the API key again to confirm the new endpoint.",
    "local endpoint disallowed": isDesktop
      ? "Use localhost or 127.0.0.1 with the app’s default port and /v1."
      : "Use the /v1 path. Ask your administrator to approve the model server’s host and port.",
    "invalid local endpoint": "Enter a full HTTP or HTTPS address for the model server.",
    "local cwd required": "Choose a local repository folder for this CLI agent.",
    "local cwd not absolute":
      "Enter a full path starting from the root of your drive (for example, /Users/you/projects/app).",
    "local cwd not found": "That folder wasn’t found on this computer. Choose an existing repository folder.",
    "local cwd not directory": "Choose a folder rather than a single file.",
    "local cwd disallowed":
      "Choose a specific project repository folder. Your home folder, system directories, and ProdSpan’s own data folder can’t be used.",
    "pair with device code": "This connection type requires remote bridge pairing.",
  };
  const normalized = message.trim().toLowerCase().replaceAll("_", " ");
  return advice[normalized] ?? message;
}

export function localCliPayload({
  agent,
  name,
  localCwd,
  allowedEntityScopes,
  isEdit = false,
}: {
  agent: string;
  name: string;
  localCwd: string;
  allowedEntityScopes: string[];
  isEdit?: boolean;
}) {
  if (!(agent in providers.cli_agent_bridge)) {
    throw new Error("Choose a supported local coding CLI.");
  }
  const cleanName = name.trim();
  if (!cleanName || cleanName.length > 120) {
    throw new Error("Use a connection name between 1 and 120 characters.");
  }
  const cleanCwd = localCwd.trim();
  if (!cleanCwd) {
    throw new Error("Choose a local repository folder for this CLI agent.");
  }
  if (isEdit) {
    return {
      name: cleanName,
      local_cwd: cleanCwd,
      allowed_entity_scopes: allowedEntityScopes,
    };
  }
  return {
    name: cleanName,
    connection_kind: "cli_agent_bridge" as const,
    provider_or_agent: agent,
    local_cwd: cleanCwd,
    allowed_entity_scopes: allowedEntityScopes,
  };
}
