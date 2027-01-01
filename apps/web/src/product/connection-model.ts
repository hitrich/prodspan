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
export const modelCatalogUrl = "/v1/ai/model-catalog";
export const connectionModelsUrl = "/v1/ai/connections/models";

export type CloudProviderId = "openai" | "anthropic" | "google_gemini" | "openrouter";
export type ModelTier = "flagship" | "fast" | "reasoning";

export type CatalogModel = {
  id: string;
  label: string;
  tier: ModelTier;
  rates: [number, number, number];
  recommended?: boolean;
};

export type ModelCatalog = {
  updated_at: string;
  providers: Record<CloudProviderId, CatalogModel[]>;
};

export type LiveModel = {
  id: string;
  created?: number | null;
};

export type LiveModelsResponse = {
  models: LiveModel[];
  total: number;
};

export type ListModelsPayload =
  | {
      connection_id: string;
      endpoint_url?: string;
      credentials?: { api_key: string };
    }
  | {
      connection_kind: "byok_api" | "local_openai_compat";
      provider_or_agent: string;
      endpoint_url?: string;
      credentials?: { api_key: string };
    };

// Verified fallback matching GET /v1/ai/model-catalog so the model picker
// renders instantaneously before SWR resolves. Rates are USD per 1M tokens:
// [input, cachedInput, output].
export const fallbackModelCatalog: ModelCatalog = {
  updated_at: "2027-01-01",
  providers: {
    openai: [
      { id: "gpt-6.2-sol", label: "GPT-6.2 Sol", tier: "flagship", rates: [2, 0.1, 10], recommended: true },
      { id: "gpt-6.3-astra", label: "GPT-6.3 Astra", tier: "reasoning", rates: [8, 0.4, 40] },
      { id: "gpt-6.1-terra", label: "GPT-6.1 Terra", tier: "fast", rates: [1, 0.05, 5] },
      { id: "gpt-6-luna", label: "GPT-6 Luna", tier: "fast", rates: [0.1, 0.01, 0.5] },
    ],
    anthropic: [
      {
        id: "claude-sonnet-5-6",
        label: "Claude Sonnet 5.6",
        tier: "flagship",
        rates: [2, 0.1, 10],
        recommended: true,
      },
      { id: "claude-opus-5-6", label: "Claude Opus 5.6", tier: "reasoning", rates: [4, 0.2, 20] },
      { id: "claude-fable-5-2", label: "Claude Fable 5.2", tier: "reasoning", rates: [8, 0.2, 40] },
      { id: "claude-haiku-5-5", label: "Claude Haiku 5.5", tier: "fast", rates: [0.1, 0.01, 0.5] },
    ],
    google_gemini: [
      {
        id: "gemini-helium",
        label: "Gemini Helium",
        tier: "flagship",
        rates: [1.5, 0.075, 7.5],
        recommended: true,
      },
      { id: "gemini-4-neon", label: "Gemini 4 Neon", tier: "flagship", rates: [3, 0.15, 15] },
      { id: "gemini-4-carbon", label: "Gemini 4 Carbon", tier: "reasoning", rates: [4, 0.2, 20] },
      { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite", tier: "fast", rates: [0.3, 0.03, 2.5] },
    ],
    openrouter: [
      {
        id: "anthropic/claude-sonnet-5.6",
        label: "Claude Sonnet 5.6",
        tier: "flagship",
        rates: [2, 0.1, 10],
        recommended: true,
      },
      { id: "openai/gpt-6.2-sol", label: "GPT-6.2 Sol", tier: "flagship", rates: [2, 0.1, 10] },
      { id: "google/gemini-helium", label: "Gemini Helium", tier: "flagship", rates: [1.5, 0.075, 7.5] },
      { id: "anthropic/claude-opus-5.6", label: "Claude Opus 5.6", tier: "reasoning", rates: [4, 0.2, 20] },
      { id: "openai/gpt-6.3-astra", label: "GPT-6.3 Astra", tier: "reasoning", rates: [8, 0.4, 40] },
      { id: "google/gemini-4-carbon", label: "Gemini 4 Carbon", tier: "reasoning", rates: [4, 0.2, 20] },
      { id: "openai/gpt-6-luna", label: "GPT-6 Luna", tier: "fast", rates: [0.1, 0.01, 0.5] },
      { id: "anthropic/claude-haiku-5.5", label: "Claude Haiku 5.5", tier: "fast", rates: [0.1, 0.01, 0.5] },
      {
        id: "deepseek/deepseek-v4.1-flash-1214",
        label: "DeepSeek V4.1 Flash",
        tier: "fast",
        rates: [0.15, 0.003, 0.6],
      },
    ],
  },
};

export const localModelPlaceholder: Options = {
  ollama: "e.g. gemma4:12b or qwen3.5:9b",
  lm_studio: "e.g. gemma-4-12b-it",
  vllm: "e.g. google/gemma-4-12b-it",
};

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
  model_found?: boolean;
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

export function setupKindOrder(agent: boolean, isDesktop = false): Array<keyof typeof kinds> {
  if (agent) return ["cli_agent_bridge"];
  if (isDesktop) return ["cli_agent_bridge", "byok_api", "local_openai_compat"];
  return ["local_openai_compat", "byok_api"];
}

export function sortCliProviders(detected?: LocalCliAgent[]): Array<[string, string]> {
  const entries = Object.entries(providers.cli_agent_bridge);
  if (!detected?.length) return entries;
  const installed = new Set(detected.filter((item) => item.installed).map((item) => item.agent));
  if (!installed.size) return entries;
  return [...entries.filter(([id]) => installed.has(id)), ...entries.filter(([id]) => !installed.has(id))];
}

export function activeAssistantConnection(
  connections?: Connection[],
  isDesktop = false,
): Connection | undefined {
  const ready = (connections ?? []).filter(
    (c) =>
      c.status === "connected" &&
      c.enabled !== false &&
      c.model_priced !== false &&
      c.connection_kind !== "mcp_external_client",
  );
  if (!ready.length) return undefined;
  if (isDesktop) {
    return ready.find((c) => isLocalCliConnection(c, true)) ?? ready[0];
  }
  return (
    ready.find((c) => c.connection_kind === "local_openai_compat" || c.connection_kind === "byok_api") ??
    ready[0]
  );
}

export type CopilotConnectionState = {
  active?: Connection;
  needsLocalCliSetup: boolean;
  setupModel: boolean;
  isLocalCli: boolean;
  label: string;
  title: string;
  href: string;
};

export function copilotConnectionState(
  connections: Connection[] | undefined,
  options: { isDesktop: boolean; role: string; readOnly?: boolean },
): CopilotConnectionState {
  const active = activeAssistantConnection(connections, options.isDesktop);
  if (active) {
    const name = connectionLabel(active);
    const localCli = isLocalCliConnection(active, options.isDesktop);
    return {
      active,
      needsLocalCliSetup: false,
      setupModel: false,
      isLocalCli: localCli,
      label: name,
      title: localCli
        ? name + " · Local CLI powers Ask expert on this computer. Open AI connections to manage."
        : name + " · Active for Ask expert. Open AI connections to manage.",
      href: "/settings/ai",
    };
  }
  const canAdd = !options.readOnly && options.role !== "viewer";
  if (options.isDesktop && connections !== undefined && canAdd) {
    return {
      active: undefined,
      needsLocalCliSetup: true,
      setupModel: false,
      isLocalCli: false,
      label: "Connect local CLI",
      title:
        "Connect your local CLI (Antigravity, Claude Code, Codex CLI, Gemini CLI, or Cursor) to power Ask expert.",
      href: "/settings/ai?setup=assistant&returnTo=connections",
    };
  }
  const setupModel =
    !options.isDesktop &&
    !!connections &&
    !connections.length &&
    options.role === "owner" &&
    !options.readOnly;
  if (setupModel) {
    return {
      active: undefined,
      needsLocalCliSetup: false,
      setupModel: true,
      isLocalCli: false,
      label: "Connect model",
      title: "Set up a model for AI replies. Local analysis works without one.",
      href: "/settings/ai?setup=assistant&returnTo=connections",
    };
  }
  return {
    active: undefined,
    needsLocalCliSetup: false,
    setupModel: false,
    isLocalCli: false,
    label: "AI connections",
    title: "Open AI connections",
    href: "/settings/ai",
  };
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

export function modelDisplayName(model?: string): string | undefined {
  if (!model || model === "assistant-profile" || model === "deterministic") return undefined;
  return providers.cli_agent_bridge[model] ?? model;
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
    "missing api key": "Enter your API key first to load live models.",
    "provider auth failed": "The provider rejected this API key. Check the key and try again.",
    "provider unavailable":
      "Couldn’t reach the provider right now. Check the endpoint or network and try again.",
    "connection revoked": "This connection has been revoked.",
    "invalid connection kind": "Model listing is only available for cloud API and local model connections.",
    "session required": "Sign in with a workspace session to load live models.",
    "local only": "Cloud connections are disabled because this workspace is in local-only mode.",
    "local only mode": "Cloud connections are disabled because this workspace is in local-only mode.",
    "connection owner required":
      "Only the connection creator or a workspace owner can change the endpoint or API key.",
    "forbidden role": "Only workspace owners and product leads can perform this action.",
    "local endpoint required": "Enter a local model server address (for example, http://localhost:11434/v1).",
  };
  const normalized = message.trim().toLowerCase().replaceAll("_", " ");
  return advice[normalized] ?? message;
}

function normalizeModelForMatch(provider: string, modelId: string): string {
  const trimmed = modelId.trim();
  if (provider === "google_gemini" && trimmed.startsWith("models/")) {
    return trimmed.slice("models/".length);
  }
  return trimmed;
}

export function catalogModelsForProvider(provider: string, catalog?: ModelCatalog | null): CatalogModel[] {
  const key = provider as CloudProviderId;
  const live = catalog?.providers?.[key];
  if (Array.isArray(live) && live.length > 0) return live;
  return fallbackModelCatalog.providers[key] ?? [];
}

export function recommendedCatalogModel(
  provider: string,
  catalog?: ModelCatalog | null,
): CatalogModel | undefined {
  const models = catalogModelsForProvider(provider, catalog);
  return models.find((m) => m.recommended) ?? models[0];
}

export function findCatalogModel(
  provider: string,
  modelId: string,
  catalog?: ModelCatalog | null,
): CatalogModel | undefined {
  const trimmed = modelId.trim();
  if (!trimmed) return undefined;
  const models = catalogModelsForProvider(provider, catalog);
  const exact = models.find((m) => m.id === trimmed);
  if (exact) return exact;
  const normalized = normalizeModelForMatch(provider, trimmed);
  if (normalized !== trimmed) {
    return models.find((m) => m.id === normalized);
  }
  return undefined;
}

export function formatRateInputs(rates?: readonly [number, number, number] | null): [string, string, string] {
  if (rates && rates.length === 3 && rates.every((n) => typeof n === "number" && Number.isFinite(n))) {
    return [String(rates[0]), String(rates[1]), String(rates[2])];
  }
  return ["", "", ""];
}

export function hasCompleteRates(rates: readonly [string, string, string]): boolean {
  return rates.every((value) => {
    const trimmed = value.trim();
    if (!trimmed) return false;
    const num = Number(trimmed);
    return Number.isFinite(num) && num >= 0;
  });
}

export function ratesMatchCatalog(
  rates: readonly [string, string, string],
  catalogRates: readonly [number, number, number],
): boolean {
  if (!hasCompleteRates(rates)) return false;
  return (
    Number(rates[0]) === catalogRates[0] &&
    Number(rates[1]) === catalogRates[1] &&
    Number(rates[2]) === catalogRates[2]
  );
}

export function initialCloudModelState(
  provider: string,
  initial?: Connection,
  catalog?: ModelCatalog | null,
): { model: string; rates: [string, string, string]; ratesCustom: boolean } {
  const recommended = recommendedCatalogModel(provider, catalog);
  const model = initial?.default_model_id ?? recommended?.id ?? "";
  const matched = findCatalogModel(provider, model, catalog);
  if (
    initial?.estimated_prices &&
    initial.estimated_prices.length === 3 &&
    initial.estimated_prices.every((n) => typeof n === "number" && Number.isFinite(n))
  ) {
    const rates = formatRateInputs(initial.estimated_prices);
    const ratesCustom = !matched || !ratesMatchCatalog(rates, matched.rates);
    return { model, rates, ratesCustom };
  }
  const rates = matched ? formatRateInputs(matched.rates) : (["", "", ""] as [string, string, string]);
  return { model, rates, ratesCustom: false };
}

export function resolveRatesOnModelChange({
  provider,
  nextModelId,
  currentRates,
  ratesCustom,
  initial,
  catalog,
}: {
  provider: string;
  nextModelId: string;
  currentRates: [string, string, string];
  ratesCustom: boolean;
  initial?: Connection;
  catalog?: ModelCatalog | null;
}): { rates: [string, string, string]; ratesCustom: boolean } {
  if (ratesCustom) {
    return { rates: currentRates, ratesCustom: true };
  }
  const matched = findCatalogModel(provider, nextModelId, catalog);
  if (matched) {
    return { rates: formatRateInputs(matched.rates), ratesCustom: false };
  }
  if (
    initial?.default_model_id &&
    nextModelId.trim() === initial.default_model_id &&
    initial.estimated_prices
  ) {
    return { rates: formatRateInputs(initial.estimated_prices), ratesCustom: false };
  }
  return { rates: ["", "", ""], ratesCustom: false };
}

export function modelTierLabel(tier: ModelTier, recommended?: boolean): string {
  if (recommended) return "Recommended";
  if (tier === "flagship") return "Flagship";
  if (tier === "reasoning") return "Reasoning";
  return "Fast";
}

export function filterAndGroupModels(
  curated: CatalogModel[],
  live: LiveModel[],
  query: string,
): {
  curatedMatches: CatalogModel[];
  extraLiveMatches: LiveModel[];
  liveIdSet: Set<string>;
  totalMatches: number;
} {
  const q = query.trim().toLowerCase();
  const liveIdSet = new Set(live.map((m) => m.id));
  const curatedIdSet = new Set(curated.map((m) => m.id));
  const curatedMatches = curated.filter(
    (m) =>
      !q ||
      m.id.toLowerCase().includes(q) ||
      m.label.toLowerCase().includes(q) ||
      m.tier.toLowerCase().includes(q),
  );
  const extraLiveMatches = live.filter(
    (m) => !curatedIdSet.has(m.id) && (!q || m.id.toLowerCase().includes(q)),
  );
  return {
    curatedMatches,
    extraLiveMatches,
    liveIdSet,
    totalMatches: curatedMatches.length + extraLiveMatches.length,
  };
}

export function buildListModelsPayload({
  kind,
  provider,
  initial,
  endpointUrl,
  apiKey,
}: {
  kind: "byok_api" | "local_openai_compat";
  provider: string;
  initial?: Connection;
  endpointUrl?: string;
  apiKey?: string;
}): ListModelsPayload {
  const cleanKey = apiKey?.trim() ?? "";
  const cleanEndpoint = endpointUrl?.trim() ?? "";

  if (initial?.id) {
    if (kind === "local_openai_compat" && endpointUrl !== undefined && !cleanEndpoint) {
      throw new Error("Enter your local server endpoint first to load models.");
    }
    const payload: Extract<ListModelsPayload, { connection_id: string }> = {
      connection_id: initial.id,
    };
    if (
      kind === "local_openai_compat" &&
      cleanEndpoint &&
      cleanEndpoint !== (initial.endpoint_url ?? "").trim()
    ) {
      payload.endpoint_url = cleanEndpoint;
    }
    if (cleanKey) {
      payload.credentials = { api_key: cleanKey };
    }
    return payload;
  }

  if (kind === "byok_api") {
    if (!cleanKey) {
      throw new Error("Enter your API key first to load live models.");
    }
    return {
      connection_kind: "byok_api",
      provider_or_agent: provider,
      credentials: { api_key: cleanKey },
    };
  }

  if (!cleanEndpoint) {
    throw new Error("Enter your local server endpoint first to load models.");
  }
  return {
    connection_kind: "local_openai_compat",
    provider_or_agent: provider,
    endpoint_url: cleanEndpoint,
    ...(cleanKey ? { credentials: { api_key: cleanKey } } : {}),
  };
}

export function canLoadLiveModels(role?: string, readOnly = false): boolean {
  return !readOnly && (role === "owner" || role === "product_lead");
}

export function isProbeModelUnlisted(probe?: Probe, defaultModelId?: string): boolean {
  if (!probe?.reachable || !defaultModelId?.trim()) return false;
  if (typeof probe.model_found === "boolean") return !probe.model_found;
  return !probe.models.includes(defaultModelId.trim());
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
