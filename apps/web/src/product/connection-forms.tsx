"use client";

import {
  ChevronRight,
  CircleAlert,
  CircleCheck,
  FolderOpen,
  RefreshCw,
  Search,
  ShieldCheck,
  Terminal,
  X,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { getDesktopWorkspace } from "../core/connector-model";
import { desktop, TeamAccess } from "../desktop";
import { api, ApiError, useApp, useData } from "../shared";
import { entities } from "./inbox";
import { recordName } from "./change-review";
import { CopyButton, Detail, Field, type Options, Select, Submit, type useTask } from "./ui";
import {
  activeAssistantConnection as findActiveAssistantConnection,
  buildListModelsPayload,
  canLoadLiveModels,
  type CatalogModel,
  catalogModelsForProvider,
  type Connection,
  connectionModelsUrl,
  type CopilotConnectionState,
  filterAndGroupModels,
  findCatalogModel,
  formatRateInputs,
  hasCompleteRates,
  initialCloudModelState,
  isProbeModelUnlisted,
  type ListModelsPayload,
  type LiveModelsResponse,
  type LocalCliAgent,
  type LocalCliDiscovery,
  localModelPlaceholder,
  type ModelCatalog,
  modelCatalogUrl,
  modelTierLabel,
  type Probe,
  ratesMatchCatalog,
  recommendedCatalogModel,
  resolveRatesOnModelChange,
  type Route,
  type Routing,
  cliNames,
  connectionError as formatConnectionError,
  connectionLabel,
  copilotConnectionState as buildCopilotConnectionState,
  isLocalCliConnection as checkLocalCliConnection,
  kindLabel as formatKindLabel,
  kinds,
  localCliPayload,
  localClisUrl,
  localExample,
  modelDisplayName,
  providers,
  routingUrl,
  setupKindOrder as getSetupKindOrder,
  sortCliProviders,
  url,
} from "./connection-model";

export {
  type CatalogModel,
  type Connection,
  type CopilotConnectionState,
  findCatalogModel,
  isProbeModelUnlisted,
  type LocalCliAgent,
  type LocalCliDiscovery,
  type ModelCatalog,
  modelCatalogUrl,
  type Probe,
  type Route,
  type Routing,
  cliNames,
  connectionLabel,
  kinds,
  localCliPayload,
  localClisUrl,
  localExample,
  modelDisplayName,
  providers,
  routingUrl,
  sortCliProviders,
  url,
};

export function kindLabel(kind: keyof typeof kinds, isDesktop = desktop): string {
  return formatKindLabel(kind, isDesktop);
}

export function isLocalCliConnection(
  c?: Pick<Connection, "connection_kind" | "bridge_mode">,
  isDesktop = desktop,
): boolean {
  return checkLocalCliConnection(c, isDesktop);
}

export function setupKindOrder(agent: boolean, isDesktop = desktop): Array<keyof typeof kinds> {
  return getSetupKindOrder(agent, isDesktop);
}

export function activeAssistantConnection(
  connections?: Connection[],
  isDesktop = desktop,
): Connection | undefined {
  return findActiveAssistantConnection(connections, isDesktop);
}

export function copilotConnectionState(
  connections: Connection[] | undefined,
  options: { role: string; readOnly?: boolean; isDesktop?: boolean },
): CopilotConnectionState {
  return buildCopilotConnectionState(connections, {
    role: options.role,
    readOnly: options.readOnly,
    isDesktop: options.isDesktop ?? desktop,
  });
}

export function connectionError(message: string, isDesktop = desktop): string {
  return formatConnectionError(message, isDesktop);
}

function formatApiError(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.body && typeof err.body === "object") {
      const code = (err.body as { code?: unknown }).code;
      if (typeof code === "string") {
        const mapped = connectionError(code);
        if (mapped !== code) return mapped;
      }
    }
    return connectionError(err.message);
  }
  return err instanceof Error ? connectionError(err.message) : "Couldn’t load models.";
}

function useLiveModels({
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
}) {
  const [data, setData] = useState<LiveModelsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const requestSeq = useRef(0);

  useEffect(() => {
    setError("");
  }, [apiKey, endpointUrl]);

  async function load(): Promise<LiveModelsResponse | null> {
    let payload: ListModelsPayload;
    try {
      payload = buildListModelsPayload({ kind, provider, initial, endpointUrl, apiKey });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Enter connection details before loading models.");
      return null;
    }
    const seq = ++requestSeq.current;
    setLoading(true);
    setError("");
    try {
      const response = await api<LiveModelsResponse>(connectionModelsUrl, payload, "POST");
      if (seq !== requestSeq.current) return null;
      const normalized: LiveModelsResponse = {
        models: Array.isArray(response?.models) ? response.models : [],
        total: typeof response?.total === "number" ? response.total : (response?.models?.length ?? 0),
      };
      setData(normalized);
      return normalized;
    } catch (err) {
      if (seq !== requestSeq.current) return null;
      setError(formatApiError(err));
      return null;
    } finally {
      if (seq === requestSeq.current) setLoading(false);
    }
  }

  return { data, loading, error, load };
}

function CloudModel({
  provider,
  providerLabel,
  initial,
  apiKey,
  showRates,
  canLoadModels,
  guided,
  disabled,
}: {
  provider: string;
  providerLabel: string;
  initial?: Connection;
  apiKey: string;
  showRates: boolean;
  canLoadModels: boolean;
  guided: boolean;
  disabled: boolean;
}) {
  const catalog = useData<ModelCatalog>(modelCatalogUrl);
  const curated = catalogModelsForProvider(provider, catalog.data);
  const [model, setModel] = useState(() => initialCloudModelState(provider, initial, catalog.data).model);
  const [modelTouched, setModelTouched] = useState(!!initial?.default_model_id);
  const [rates, setRates] = useState<[string, string, string]>(
    () => initialCloudModelState(provider, initial, catalog.data).rates,
  );
  const [ratesCustom, setRatesCustom] = useState(
    () => initialCloudModelState(provider, initial, catalog.data).ratesCustom,
  );
  const [ratesOpen, setRatesOpen] = useState(
    () => !hasCompleteRates(initialCloudModelState(provider, initial, catalog.data).rates),
  );
  const [filter, setFilter] = useState("");
  const live = useLiveModels({ kind: "byok_api", provider, initial, apiKey });

  useEffect(() => {
    if (initial || modelTouched || !catalog.data) return;
    const recommended = recommendedCatalogModel(provider, catalog.data);
    if (!recommended) return;
    setModel(recommended.id);
    if (!ratesCustom) {
      setRates(formatRateInputs(recommended.rates));
    }
  }, [catalog.data, initial, modelTouched, provider, ratesCustom]);

  function applyModel(nextModelId: string) {
    setModel(nextModelId);
    setModelTouched(true);
    const next = resolveRatesOnModelChange({
      provider,
      nextModelId,
      currentRates: rates,
      ratesCustom,
      initial,
      catalog: catalog.data,
    });
    setRates(next.rates);
    setRatesCustom(next.ratesCustom);
    if (showRates && !hasCompleteRates(next.rates)) {
      setRatesOpen(true);
    }
  }

  function updateRate(index: 0 | 1 | 2, value: string) {
    const next: [string, string, string] = [...rates];
    next[index] = value;
    setRates(next);
    setRatesCustom(true);
  }

  const trimmedModel = model.trim();
  const matchedCurated = findCatalogModel(provider, trimmedModel, catalog.data);
  const ratesComplete = hasCompleteRates(rates);
  const canResetRates =
    showRates && ratesCustom && !!matchedCurated && !ratesMatchCatalog(rates, matchedCurated.rates);
  const liveModels = live.data?.models ?? [];
  const grouped = filterAndGroupModels(curated, liveModels, filter);
  const liveSelectValue =
    grouped.curatedMatches.some((m) => m.id === trimmedModel) ||
    grouped.extraLiveMatches.some((m) => m.id === trimmedModel)
      ? trimmedModel
      : "";

  return (
    <>
      <div className="ps-model-picker">
        <div className="ps-model-picker-head">
          <span className="ps-model-picker-label">Latest models</span>
          {canLoadModels && (
            <button
              type="button"
              className="btn ps-load-models-btn"
              disabled={disabled || live.loading}
              aria-busy={live.loading}
              onClick={() => void live.load()}
            >
              <RefreshCw size={14} className={live.loading ? "spinning" : ""} aria-hidden="true" />
              {live.loading ? "Loading models…" : live.data ? "Refresh live models" : "Load live models"}
            </button>
          )}
        </div>

        {curated.length > 0 && (
          <div className="ps-model-pills" role="group" aria-label={"Latest " + providerLabel + " models"}>
            {curated.map((item) => (
              <button
                key={item.id}
                type="button"
                className="ps-model-pill"
                aria-pressed={trimmedModel === item.id}
                disabled={disabled}
                title={item.id}
                onClick={() => applyModel(item.id)}
              >
                <span>{item.label}</span>
                <span className="ps-model-tier" data-tier={item.recommended ? "recommended" : item.tier}>
                  {modelTierLabel(item.tier, item.recommended)}
                </span>
              </button>
            ))}
          </div>
        )}

        {canLoadModels && live.error && (
          <p role="alert" className="ps-critical ps-model-status">
            {live.error}
          </p>
        )}

        {canLoadModels && live.data && (
          <div className="ps-live-models">
            <small role="status" className="ps-muted ps-model-status">
              {liveModels.length === 0
                ? "No chat models were returned for this API key. You can still enter a custom model ID below."
                : live.data.total > liveModels.length
                  ? `Showing ${liveModels.length} newest of ${live.data.total} chat models from ${providerLabel}.`
                  : `Loaded ${liveModels.length} latest chat ${liveModels.length === 1 ? "model" : "models"} from ${providerLabel}.`}
            </small>
            {liveModels.length > 0 && (
              <>
                {liveModels.length > 8 && (
                  <div className="ps-model-filter">
                    <Search size={14} aria-hidden="true" />
                    <input
                      type="search"
                      aria-label={"Filter live " + providerLabel + " models"}
                      placeholder={`Filter ${liveModels.length} loaded models…`}
                      value={filter}
                      disabled={disabled}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") e.preventDefault();
                      }}
                      onChange={(e) => setFilter(e.target.value)}
                    />
                    {filter && (
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label="Clear model filter"
                        onClick={() => setFilter("")}
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                )}
                <select
                  className="field"
                  aria-label={"Choose a " + providerLabel + " model"}
                  disabled={disabled}
                  value={liveSelectValue}
                  onChange={(e) => {
                    if (e.target.value) applyModel(e.target.value);
                  }}
                >
                  <option value="">
                    {grouped.totalMatches === 0
                      ? "No loaded models match your filter"
                      : "Choose from latest or live models…"}
                  </option>
                  {grouped.curatedMatches.length > 0 && (
                    <optgroup label="Latest recommended">
                      {grouped.curatedMatches.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label} ({m.id}) · {modelTierLabel(m.tier, m.recommended)}
                          {grouped.liveIdSet.has(m.id) ? " · Available" : ""}
                        </option>
                      ))}
                    </optgroup>
                  )}
                  {grouped.extraLiveMatches.length > 0 && (
                    <optgroup label="Live models from your account (newest first)">
                      {grouped.extraLiveMatches.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.id}
                        </option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </>
            )}
          </div>
        )}
      </div>

      <Field
        label="Model ID"
        hint={
          !showRates && guided
            ? "Ask your administrator to set pricing for this model before sending requests."
            : canLoadModels
              ? "Pick a latest model above, load live models from your key, or enter any valid model ID."
              : "Pick a latest model above or enter any valid model ID."
        }
      >
        <input
          name="model"
          required
          pattern=".*\S.*"
          maxLength={160}
          spellCheck={false}
          autoCapitalize="none"
          placeholder={curated[0]?.id ?? "Model name as listed by the provider"}
          value={model}
          onChange={(event) => applyModel(event.target.value)}
        />
      </Field>

      {showRates && (
        <details
          className="ps-detail"
          open={ratesOpen}
          onToggle={(event) => setRatesOpen(event.currentTarget.open)}
        >
          <summary>
            <ChevronRight />
            {ratesComplete
              ? `Estimated rates (USD / 1M tokens) · $${rates[0]} / $${rates[1]} / $${rates[2]}`
              : "Estimated rates in USD per million tokens · Required"}
          </summary>
          <div>
            <p className="ps-muted">
              Copilot uses these estimates to limit spending. Check your provider’s prices and update them
              here. Your actual bill may differ.
            </p>
            {canResetRates && matchedCurated && (
              <div className="ps-rates-note">
                <small>Keeping your custom rates.</small>
                <button
                  type="button"
                  className="ps-link"
                  disabled={disabled}
                  onClick={() => {
                    setRates(formatRateInputs(matchedCurated.rates));
                    setRatesCustom(false);
                  }}
                >
                  Use catalog estimate (${matchedCurated.rates[0]} / ${matchedCurated.rates[1]} / $
                  {matchedCurated.rates[2]})
                </button>
              </div>
            )}
            <div className="ps-field-grid">
              {(["Input", "Cached input", "Output"] as const).map((label, index) => (
                <Field key={label} label={label}>
                  <input
                    name={"rate" + index}
                    type="number"
                    min="0"
                    step="any"
                    required
                    value={rates[index]}
                    onInvalid={() => setRatesOpen(true)}
                    onChange={(e) => updateRate(index as 0 | 1 | 2, e.target.value)}
                  />
                </Field>
              ))}
            </div>
          </div>
        </details>
      )}
    </>
  );
}

function LocalModel({
  provider,
  providerLabel,
  initial,
  endpointUrl,
  apiKey,
  canLoadModels,
  disabled,
}: {
  provider: string;
  providerLabel: string;
  initial?: Connection;
  endpointUrl: string;
  apiKey: string;
  canLoadModels: boolean;
  disabled: boolean;
}) {
  const [model, setModel] = useState(initial?.default_model_id ?? "");
  const [filter, setFilter] = useState("");
  const live = useLiveModels({ kind: "local_openai_compat", provider, initial, endpointUrl, apiKey });
  const liveModels = live.data?.models ?? [];
  const trimmedModel = model.trim();
  const q = filter.trim().toLowerCase();
  const filteredModels = liveModels.filter((m) => !q || m.id.toLowerCase().includes(q));

  async function handleLoad() {
    const result = await live.load();
    if (result && result.models.length === 1 && !model.trim()) {
      setModel(result.models[0]!.id);
    }
  }

  return (
    <div className="ps-stack tight">
      {canLoadModels && (
        <div className="ps-model-picker">
          <div className="ps-model-picker-head">
            <span className="ps-model-picker-label">Installed models</span>
            <button
              type="button"
              className="btn ps-load-models-btn"
              disabled={disabled || live.loading}
              aria-busy={live.loading}
              onClick={() => void handleLoad()}
            >
              <RefreshCw size={14} className={live.loading ? "spinning" : ""} aria-hidden="true" />
              {live.loading ? "Loading models…" : live.data ? "Refresh models" : "Load models"}
            </button>
          </div>

          {live.error && (
            <p role="alert" className="ps-critical ps-model-status">
              {live.error}
            </p>
          )}

          {live.data && (
            <div className="ps-live-models">
              <small role="status" className="ps-muted ps-model-status">
                {liveModels.length === 0
                  ? `Server reachable, but ${providerLabel} didn’t list any models. Pull or load a model and try again.`
                  : liveModels.length <= 8
                    ? `Found ${liveModels.length} ${liveModels.length === 1 ? "model" : "models"} on ${providerLabel}. Click one to select it:`
                    : `Loaded ${liveModels.length}${live.data.total > liveModels.length ? " of " + live.data.total : ""} models from ${providerLabel}.`}
              </small>
              {liveModels.length > 0 && liveModels.length <= 8 && (
                <div
                  className="ps-model-pills"
                  role="group"
                  aria-label={"Installed " + providerLabel + " models"}
                >
                  {liveModels.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="ps-model-pill ps-model-pill-mono"
                      aria-pressed={trimmedModel === item.id}
                      disabled={disabled}
                      onClick={() => setModel(item.id)}
                    >
                      {item.id}
                    </button>
                  ))}
                </div>
              )}
              {liveModels.length > 8 && (
                <>
                  <div className="ps-model-filter">
                    <Search size={14} aria-hidden="true" />
                    <input
                      type="search"
                      aria-label={"Filter installed " + providerLabel + " models"}
                      placeholder={`Filter ${liveModels.length} models…`}
                      value={filter}
                      disabled={disabled}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") e.preventDefault();
                      }}
                      onChange={(e) => setFilter(e.target.value)}
                    />
                    {filter && (
                      <button
                        type="button"
                        className="icon-btn"
                        aria-label="Clear model filter"
                        onClick={() => setFilter("")}
                      >
                        <X size={14} />
                      </button>
                    )}
                  </div>
                  <select
                    className="field"
                    aria-label={"Choose an installed " + providerLabel + " model"}
                    disabled={disabled}
                    value={filteredModels.some((m) => m.id === trimmedModel) ? trimmedModel : ""}
                    onChange={(e) => {
                      if (e.target.value) setModel(e.target.value);
                    }}
                  >
                    <option value="">
                      {filteredModels.length === 0
                        ? "No models match your filter"
                        : "Choose an installed model…"}
                    </option>
                    {filteredModels.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.id}
                      </option>
                    ))}
                  </select>
                </>
              )}
            </div>
          )}
        </div>
      )}

      <Field
        label="Model ID"
        hint={
          canLoadModels
            ? "Click Load models to pick an installed model, or enter its exact model name."
            : "Enter the exact model name listed by your local server."
        }
      >
        <input
          name="model"
          required
          pattern=".*\S.*"
          maxLength={160}
          spellCheck={false}
          autoCapitalize="none"
          placeholder={localModelPlaceholder[provider] ?? "Model name as listed by the server"}
          value={model}
          onChange={(e) => setModel(e.target.value)}
        />
      </Field>
    </div>
  );
}

const setupHelp: Options = {
  ollama:
    "Start Ollama, confirm the address below, and click Load models — or enter an installed model name with its tag.",
  lm_studio:
    "Load a model and start the local server in LM Studio, then click Load models or enter the model ID.",
  vllm: "Start your vLLM server, confirm its address below, and click Load models or enter the served model name.",
  openai: "Create a project key in OpenAI, choose a latest model, or load live models from your key.",
  anthropic:
    "Create a key in the Anthropic Console, choose a latest Claude model, or load live models from your account.",
  google_gemini:
    "Create a Gemini API key in Google AI Studio. Choose a latest Gemini model or load live models without the models/ prefix.",
  openrouter: "Create a key in OpenRouter, choose a latest model, or load live models from your account.",
};

const setupHelpBasic: Options = {
  ollama: "Start Ollama and enter an installed model name with its tag (run ollama list to check).",
  lm_studio: "Load a model, then start the local server in LM Studio and enter its address and model ID.",
  vllm: "Start your vLLM server and enter the served model name and reachable address.",
  openai: "Create a project key in OpenAI and choose a latest model or enter a model ID.",
  anthropic: "Create a key in the Anthropic Console and choose a latest Claude model.",
  google_gemini:
    "Create a Gemini API key in Google AI Studio. Choose a latest Gemini model without the models/ prefix.",
  openrouter: "Create a key in OpenRouter and choose a latest model or enter publisher/model.",
};

function LocalCliForm({
  initial,
  agent,
  change,
  choices,
  allowed,
  setAllowed,
  task,
  done,
  guided,
}: {
  initial?: Connection;
  agent: string;
  change: (agent: string) => void;
  choices: Options;
  allowed: string[];
  setAllowed: (next: string[]) => void;
  task: ReturnType<typeof useTask>;
  done: (connection: Connection) => void;
  guided: boolean;
}) {
  const discovery = useData<LocalCliDiscovery>(localClisUrl);
  const folderInputId = useId();
  const folderHintId = useId();
  const [name, setName] = useState(initial?.name ?? choices[agent] ?? "");
  const [nameTouched, setNameTouched] = useState(!!initial?.name);
  const [cwd, setCwd] = useState(initial?.local_cwd ?? "");
  const [picking, setPicking] = useState(false);
  const [pickerError, setPickerError] = useState("");
  const pickDirectory = getDesktopWorkspace()?.pickDirectory;

  useEffect(() => {
    if (!initial && !nameTouched) {
      setName(choices[agent] ?? "");
    }
  }, [agent, choices, initial, nameTouched]);

  const detected = discovery.data?.agents.find((item) => item.agent === agent);
  const command = detected?.command ?? cliNames[agent] ?? agent;

  async function chooseFolder() {
    if (!pickDirectory || picking || task.busy) return;
    setPicking(true);
    setPickerError("");
    try {
      const selected = await pickDirectory({ defaultPath: cwd.trim() || undefined });
      if (selected) setCwd(selected);
    } catch (e) {
      setPickerError(e instanceof Error ? e.message : "Could not open folder picker.");
    } finally {
      setPicking(false);
    }
  }

  return (
    <form
      className="ps-stack ps-connection-editor ps-local-cli-form"
      aria-busy={task.busy}
      onSubmit={(e) => {
        e.preventDefault();
        void task.run(
          async () => {
            const payload = localCliPayload({
              agent,
              name,
              localCwd: cwd,
              allowedEntityScopes: allowed,
              isEdit: !!initial,
            });
            try {
              const saved = await api<Connection>(
                url + (initial ? "/" + initial.id : ""),
                payload,
                initial ? "PATCH" : "POST",
              );
              done(saved);
            } catch (err) {
              if (err instanceof ApiError && err.body && typeof err.body === "object") {
                const code = (err.body as { code?: unknown }).code;
                if (typeof code === "string") {
                  const mapped = connectionError(code);
                  if (mapped !== code && /^Request failed \(\d+\)$/.test(err.message)) {
                    throw new Error(mapped);
                  }
                }
              }
              throw err;
            }
          },
          guided ? undefined : initial ? "Local CLI connection updated" : "Local CLI connected",
        );
      }}
    >
      <fieldset className="ps-stack" disabled={task.busy}>
        {!guided && (
          <Field label="Coding CLI">
            <Select
              label="Coding CLI"
              disabled={!!initial || task.busy}
              items={choices}
              value={agent}
              change={(next) => {
                setPickerError("");
                change(next);
              }}
            />
          </Field>
        )}

        <div
          className="ps-local-cli-status"
          data-installed={detected ? String(detected.installed) : "unknown"}
          role="status"
        >
          {detected?.installed ? (
            <CircleCheck className="ps-good" size={18} aria-hidden="true" />
          ) : detected ? (
            <CircleAlert className="ps-critical" size={18} aria-hidden="true" />
          ) : (
            <Terminal size={18} aria-hidden="true" />
          )}
          <div className="ps-grow">
            <strong>
              {discovery.loading && !detected
                ? `Checking for ${choices[agent]} on this computer…`
                : detected?.installed
                  ? `${choices[agent]} detected on this computer`
                  : detected
                    ? `${choices[agent]} (${command}) not found in PATH`
                    : `${choices[agent]} local CLI`}
            </strong>
            <small>
              {detected?.installed && detected.binary_path ? (
                <>
                  Binary: <code>{detected.binary_path}</code>
                </>
              ) : detected ? (
                <>
                  Install <code>{command}</code> on this computer and click Refresh. You can still save your
                  repository folder now and test it once installed.
                </>
              ) : discovery.error ? (
                discovery.error
              ) : (
                <>
                  Uses local command <code>{command}</code> in read-only planning mode.
                </>
              )}
            </small>
          </div>
          <button
            type="button"
            className="btn"
            disabled={discovery.refreshing || task.busy}
            onClick={discovery.reload}
          >
            <RefreshCw className={discovery.refreshing ? "spinning" : ""} /> Refresh
          </button>
        </div>

        <Field label="Connection name">
          <input
            name="name"
            required
            maxLength={120}
            pattern=".*\S.*"
            value={name}
            onChange={(e) => {
              setName(e.currentTarget.value);
              setNameTouched(!!e.currentTarget.value.trim());
            }}
          />
        </Field>

        <div className="ps-field">
          <label htmlFor={folderInputId}>
            Trusted project folder
            <span className="ps-required" aria-hidden="true">
              {" "}
              *
            </span>
          </label>
          <div className="ps-folder-input">
            <input
              id={folderInputId}
              name="local_cwd"
              required
              maxLength={1024}
              spellCheck={false}
              autoCapitalize="none"
              aria-describedby={folderHintId}
              placeholder="/Users/you/projects/my-app"
              value={cwd}
              onChange={(e) => setCwd(e.currentTarget.value)}
            />
            {pickDirectory && (
              <button
                type="button"
                className="btn"
                disabled={picking || task.busy}
                onClick={() => void chooseFolder()}
              >
                <FolderOpen size={15} aria-hidden="true" />
                {picking ? "Opening…" : "Choose folder…"}
              </button>
            )}
          </div>
          <small id={folderHintId}>
            Choose the repository folder this CLI may inspect. Your home folder and system directories aren’t
            allowed.
          </small>
        </div>
        {pickerError && (
          <p role="alert" className="ps-critical">
            {pickerError}
          </p>
        )}

        <div className="ps-notice">
          <ShieldCheck />
          Runs stay on this computer in read-only planning mode — no team server needed. Powers Ask expert and
          plan reviews, and shows proposed work for your review before any changes are applied.
        </div>

        <Detail heading={"Records this connection can use · " + allowed.length}>
          <p className="ps-muted">Choose up to 12 kinds of records.</p>
          <div className="ps-field-grid">
            {entities.map((k) => (
              <label key={k} className="ps-line">
                <input
                  type="checkbox"
                  checked={allowed.includes(k)}
                  disabled={allowed.length >= 12 && !allowed.includes(k)}
                  onChange={(e) =>
                    setAllowed(e.target.checked ? [...allowed, k] : allowed.filter((s) => s !== k))
                  }
                />
                {recordName(k)}
              </label>
            ))}
          </div>
        </Detail>
      </fieldset>
      {task.error && (
        <p role="alert" className="ps-critical">
          {connectionError(task.error)}
        </p>
      )}
      <div className="ps-btns">
        <Submit busy={task.busy} disabled={!cwd.trim() || !name.trim()}>
          {guided ? "Save and test" : initial ? "Save changes" : "Connect local CLI"}
        </Submit>
      </div>
    </form>
  );
}

function Pair({
  initial,
  agent,
  change,
  choices,
  task,
  done,
  guided,
}: {
  initial?: Connection;
  agent: string;
  change: (agent: string) => void;
  choices: Options;
  task: ReturnType<typeof useTask>;
  done: (connection: Connection) => void;
  guided: boolean;
}) {
  const [code, setCode] = useState("");
  const [ephemeral, setEphemeral] = useState(false);
  const [http, setHttp] = useState(false);
  const [shell, chooseShell] = useState(() =>
    navigator.userAgent.includes("Windows") ? "powershell" : "posix",
  );
  if (desktop) {
    return (
      <TeamAccess>
        External MCP clients need a team address for pairing. On this computer, connect your own local coding
        CLI directly instead.
      </TeamAccess>
    );
  }
  const installed = shell === "installed";
  const cwd = shell === "powershell" ? "(Get-Location).Path" : '"$PWD"';
  const command =
    (installed ? "prodspan-agent-bridge" : "pnpm --filter @prodspan/agent-bridge") +
    " connect --agent " +
    agent +
    " --server " +
    window.location.origin +
    (installed ? "" : " --cwd " + cwd) +
    " --pair" +
    (ephemeral ? " --ephemeral" : "") +
    (http ? " --http" : "");
  const insecure =
    window.location.protocol !== "https:" &&
    !["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname);
  return (
    <form
      className="ps-stack ps-pair"
      aria-busy={task.busy}
      onSubmit={(e) => {
        e.preventDefault();
        void task.run(
          async () => {
            const paired = await api<Connection>("/v1/ai/bridge/confirm", {
              user_code: code,
              connection_id: initial?.id,
              expected_agent: agent,
            });
            done(paired);
          },
          guided ? undefined : "Device approved. Keep the bridge running to stay connected.",
        );
      }}
    >
      <div className="ps-field-grid">
        {!guided && (
          <Field label="Agent">
            <Select
              label="Agent"
              disabled={!!initial || task.busy}
              items={choices}
              value={agent}
              change={(agent) => {
                setCode("");
                change(agent);
              }}
            />
          </Field>
        )}
        <Field label="Terminal">
          <Select
            label="Terminal"
            disabled={task.busy}
            value={shell}
            items={{
              posix: "macOS or Linux",
              powershell: "Windows PowerShell",
              installed: "Installed bridge CLI",
            }}
            change={chooseShell}
          />
        </Field>
      </div>
      <div className="ps-stack tight">
        <strong>1. Start the bridge</strong>
        {guided && (
          <p>
            Use Node 22 or later. Sign in to {choices[agent]} and check that <code>{cliNames[agent]}</code>{" "}
            runs in this terminal.
          </p>
        )}
        <p className="ps-muted">
          {installed
            ? "Run this from the repository you want to pair using the installed bridge."
            : "Run this from your ProdSpan checkout after installing dependencies. To pair a different repository, replace the value after --cwd with its full path."}
        </p>
        {guided && (
          <Detail heading="Bridge options">
            <label className="ps-line">
              <input
                type="checkbox"
                checked={ephemeral}
                disabled={task.busy}
                onChange={(e) => setEphemeral(e.target.checked)}
              />
              Pair for this session only and skip the system keychain
            </label>
            <label className="ps-line">
              <input
                type="checkbox"
                checked={http}
                disabled={task.busy}
                onChange={(e) => setHttp(e.target.checked)}
              />
              Use HTTP polling if a proxy blocks WebSockets
            </label>
          </Detail>
        )}
        <div className="ps-code ps-row">
          <code className="ps-grow">{command}</code>
          <CopyButton label="Copy bridge command" text={command} />
        </div>
        {insecure && (
          <div className="ps-notice ps-warning">
            Remote bridges require HTTPS. Use the secure workspace address to pair.
          </div>
        )}
        <p className="ps-muted">
          Keep the terminal open. The bridge connects outbound and asks you to review agent requests locally.
        </p>
      </div>
      <Field
        label="2. Enter the code shown in your terminal"
        hint="The code expires in five minutes. Only approve the request you started on this device."
      >
        <input
          required
          aria-label="Device code"
          placeholder="ABCD-1234"
          autoComplete="one-time-code"
          disabled={task.busy}
          spellCheck={false}
          autoCapitalize="characters"
          pattern="[A-Z0-9]{4}-[A-Z0-9]{4}"
          value={code}
          onChange={(e) =>
            setCode(
              e.target.value
                .toUpperCase()
                .replace(/[^A-Z0-9]/g, "")
                .slice(0, 8)
                .replace(/^(.{4})(.+)$/, "$1-$2"),
            )
          }
        />
      </Field>
      {task.error && (
        <p role="alert" className="ps-critical">
          {connectionError(task.error)}
        </p>
      )}
      <div className="ps-btns">
        <Submit busy={task.busy} disabled={code.length !== 9}>
          Approve device
        </Submit>
      </div>
    </form>
  );
}

function ModelConnectionForm({
  initial,
  kind,
  provider,
  choices,
  select,
  allowed,
  setAllowed,
  task,
  done,
  guided,
  credentialsLocked,
  canLoadModels,
}: {
  initial?: Connection;
  kind: "byok_api" | "local_openai_compat";
  provider: string;
  choices: Options;
  select: (provider: string) => void;
  allowed: string[];
  setAllowed: (next: string[]) => void;
  task: ReturnType<typeof useTask>;
  done: (connection: Connection) => void;
  guided: boolean;
  credentialsLocked: boolean;
  canLoadModels: boolean;
}) {
  const cloud = kind === "byok_api";
  const [endpoint, setEndpoint] = useState(
    initial?.endpoint_url ?? (!cloud && desktop ? (localExample[provider] ?? "") : ""),
  );
  const [apiKey, setApiKey] = useState("");
  const providerLabel = choices[provider] ?? provider;

  const keyField = !credentialsLocked && (
    <Field
      label={initial ? "Replace API key" : cloud ? "API key" : "API key (optional)"}
      hint={initial ? "Leave blank to keep the current key." : "Stored in the workspace vault."}
    >
      <input
        type="password"
        autoComplete="new-password"
        name="key"
        maxLength={4096}
        pattern=".*\S.*"
        required={!initial && cloud}
        value={apiKey}
        onChange={(e) => setApiKey(e.target.value)}
      />
    </Field>
  );

  return (
    <form
      className="ps-stack ps-connection-editor"
      aria-busy={task.busy}
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        void task.run(
          async () => {
            const key = String(f.get("key") ?? "").trim();
            const rawModel = String(f.get("model") ?? "").trim();
            const rawEndpoint = String(f.get("endpoint") ?? "").trim();
            try {
              const saved = await api<Connection>(
                url + (initial ? "/" + initial.id : ""),
                {
                  name: f.get("name"),
                  endpoint_url: rawEndpoint || undefined,
                  default_model_id: rawModel || undefined,
                  estimated_prices:
                    desktop && cloud ? [0, 1, 2].map((i) => Number(f.get("rate" + i))) : undefined,
                  ...(initial ? {} : { connection_kind: kind, provider_or_agent: provider }),
                  credentials: key ? { api_key: key } : undefined,
                  allowed_entity_scopes: allowed,
                },
                initial ? "PATCH" : "POST",
              );
              done(saved);
            } catch (err) {
              throw new Error(formatApiError(err));
            }
          },
          guided ? undefined : "Connection saved",
        );
      }}
    >
      <fieldset className="ps-stack" disabled={task.busy}>
        {guided ? (
          <p>{canLoadModels ? setupHelp[provider] : (setupHelpBasic[provider] ?? setupHelp[provider])}</p>
        ) : (
          <Field label="Provider">
            <Select label="Provider" items={choices} value={provider} change={select} disabled={!!initial} />
          </Field>
        )}
        <Field label="Connection name">
          <input
            name="name"
            required
            maxLength={120}
            pattern=".*\S.*"
            defaultValue={initial?.name ?? choices[provider]}
          />
        </Field>
        {!cloud && (
          <Field
            label="Endpoint"
            hint={
              credentialsLocked
                ? "Only the connection creator or a workspace owner can change the endpoint or API key."
                : desktop
                  ? "Check the address in the model app on this computer."
                  : "Use a server address that your administrator has approved for ProdSpan."
            }
          >
            <input
              type="url"
              required
              name="endpoint"
              maxLength={300}
              readOnly={credentialsLocked}
              placeholder={localExample[provider]}
              value={endpoint}
              onChange={(e) => setEndpoint(e.target.value)}
            />
          </Field>
        )}
        {cloud && keyField}
        {cloud ? (
          <CloudModel
            provider={provider}
            providerLabel={providerLabel}
            initial={initial}
            apiKey={apiKey}
            showRates={desktop}
            canLoadModels={canLoadModels}
            guided={guided}
            disabled={task.busy}
          />
        ) : (
          <LocalModel
            provider={provider}
            providerLabel={providerLabel}
            initial={initial}
            endpointUrl={endpoint}
            apiKey={apiKey}
            canLoadModels={canLoadModels}
            disabled={task.busy}
          />
        )}
        {!cloud && keyField}
        <Detail heading={"Records this connection can use · " + allowed.length}>
          <p className="ps-muted">Choose up to 12 kinds of records.</p>
          <div className="ps-field-grid">
            {entities.map((k) => (
              <label key={k} className="ps-line">
                <input
                  type="checkbox"
                  checked={allowed.includes(k)}
                  disabled={allowed.length >= 12 && !allowed.includes(k)}
                  onChange={(e) =>
                    setAllowed(e.target.checked ? [...allowed, k] : allowed.filter((s) => s !== k))
                  }
                />
                {recordName(k)}
              </label>
            ))}
          </div>
        </Detail>
      </fieldset>
      {task.error && (
        <p role="alert" className="ps-critical">
          {connectionError(task.error)}
        </p>
      )}
      <div className="ps-btns">
        <Submit busy={task.busy}>{guided ? "Save and test" : "Save connection"}</Submit>
      </div>
    </form>
  );
}

export function ConnectionFields({
  initial,
  kind,
  preferred,
  task,
  done,
  guided = false,
}: {
  initial?: Connection;
  kind: keyof typeof kinds;
  preferred?: string;
  task: ReturnType<typeof useTask>;
  done: (connection: Connection) => void;
  guided?: boolean;
}) {
  const { session } = useApp();
  const [selected, select] = useState(initial?.provider_or_agent || preferred || "");
  const [allowed, setAllowed] = useState(
    initial?.allowed_entity_scopes ?? ["spec_document", "issue_evidence_link", "clustered_issue"],
  );
  const choices = providers[kind] ?? {};
  const provider = selected in choices ? selected : Object.keys(choices)[0] || "";
  const localDesktopCli = desktop && kind === "cli_agent_bridge",
    bridge = (kind === "cli_agent_bridge" && !desktop) || kind === "mcp_external_client";
  const credentialsLocked = !!initial && session.role !== "owner" && initial.created_by !== session.user.id;
  const canLoadModels = canLoadLiveModels(session.role, session.read_only);
  return localDesktopCli ? (
    <LocalCliForm
      key={kind}
      agent={provider}
      change={select}
      choices={choices}
      initial={initial}
      allowed={allowed}
      setAllowed={setAllowed}
      task={task}
      done={done}
      guided={guided}
    />
  ) : bridge ? (
    <Pair
      key={kind}
      agent={provider}
      change={select}
      choices={choices}
      initial={initial}
      task={task}
      done={done}
      guided={guided}
    />
  ) : (
    <ModelConnectionForm
      key={`${kind}:${provider}:${initial?.id ?? "new"}`}
      initial={initial}
      kind={kind as "byok_api" | "local_openai_compat"}
      provider={provider}
      choices={choices}
      select={select}
      allowed={allowed}
      setAllowed={setAllowed}
      task={task}
      done={done}
      guided={guided}
      credentialsLocked={credentialsLocked}
      canLoadModels={canLoadModels}
    />
  );
}
