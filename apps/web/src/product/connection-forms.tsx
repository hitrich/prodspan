"use client";

import { CircleAlert, CircleCheck, FolderOpen, RefreshCw, ShieldCheck, Terminal } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { getDesktopWorkspace } from "../core/connector-model";
import { desktop, TeamAccess } from "../desktop";
import { api, ApiError, useApp, useData } from "../shared";
import { entities } from "./inbox";
import { recordName } from "./change-review";
import { CopyButton, Detail, Field, type Options, Select, Submit, type useTask } from "./ui";
import {
  activeAssistantConnection as findActiveAssistantConnection,
  type Connection,
  type CopilotConnectionState,
  type LocalCliAgent,
  type LocalCliDiscovery,
  type Probe,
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
  type Connection,
  type CopilotConnectionState,
  type LocalCliAgent,
  type LocalCliDiscovery,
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

// USD per million input, cached input and output tokens. These are starting
// estimates for standard text requests, editable by the desktop owner.
const examples: Record<string, { model: string; rates: number[] }> = {
  // https://developers.openai.com/api/docs/models/gpt-5.4-mini
  openai: { model: "gpt-5.4-mini", rates: [0.75, 0.075, 4.5] },
  // https://openrouter.ai/openai/gpt-5.4-mini
  openrouter: { model: "openai/gpt-5.4-mini", rates: [0.75, 0.075, 4.5] },
  // https://platform.claude.com/docs/en/about-claude/pricing
  anthropic: { model: "claude-haiku-5-5", rates: [0.1, 0.01, 0.5] },
  // https://aistudio.google.com/docs/pricing
  google_gemini: { model: "gemini-3.5-flash-lite", rates: [0.3, 0.03, 2.5] },
};

function CloudModel({ provider, initial }: { provider: string; initial?: Connection }) {
  const example = examples[provider];
  const [model, setModel] = useState(initial?.default_model_id ?? example?.model ?? "");
  const saved = model.trim() === initial?.default_model_id ? initial.estimated_prices : undefined;
  const rates = saved ?? (model.trim() === example?.model ? example.rates : undefined);
  return (
    <>
      <Field label="Model ID" hint="Use a model available with your API key.">
        <input
          name="model"
          required
          pattern=".*\S.*"
          maxLength={160}
          value={model}
          onChange={(event) => setModel(event.target.value)}
        />
      </Field>
      <Detail heading="Estimated rates in USD per million tokens" initial={!rates}>
        <p className="ps-muted">
          Copilot uses these estimates to limit spending. Check your provider’s prices and update them here.
          Your actual bill may differ.
        </p>
        <div className="ps-field-grid" key={rates?.join() ?? "custom"}>
          {["Input", "Cached input", "Output"].map((label, index) => (
            <Field key={label} label={label}>
              <input
                name={"rate" + index}
                type="number"
                min="0"
                step="any"
                required
                defaultValue={rates?.[index]}
              />
            </Field>
          ))}
        </div>
      </Detail>
    </>
  );
}

const setupHelp: Options = {
  ollama: "Start Ollama and run ollama list in your terminal. Copy the full model name, including its tag.",
  lm_studio: "Load a model, then start the local server in LM Studio. Copy its address and model ID.",
  vllm: "Start your vLLM server. Use the model name it serves and the address reachable from ProdSpan.",
  openai: "Create a project key in OpenAI and choose a model that the project can use.",
  anthropic: "Create a key in the Anthropic Console and copy the model ID for the Claude version you want.",
  google_gemini:
    "Create a Gemini API key in Google AI Studio. Enter the model ID without the models/ prefix.",
  openrouter: "Create a key in OpenRouter. Include both the publisher and model in the model ID.",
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
  const cloud = kind === "byok_api",
    localDesktopCli = desktop && kind === "cli_agent_bridge",
    bridge = (kind === "cli_agent_bridge" && !desktop) || kind === "mcp_external_client";
  const credentialsLocked = !!initial && session.role !== "owner" && initial.created_by !== session.user.id;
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
    <form
      className="ps-stack ps-connection-editor"
      aria-busy={task.busy}
      key={provider}
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        void task.run(
          async () => {
            const key = f.get("key");
            const saved = await api<Connection>(
              url + (initial ? "/" + initial.id : ""),
              {
                name: f.get("name"),
                endpoint_url: f.get("endpoint") || undefined,
                default_model_id: f.get("model") || undefined,
                estimated_prices:
                  desktop && cloud ? [0, 1, 2].map((i) => Number(f.get("rate" + i))) : undefined,
                ...(initial ? {} : { connection_kind: kind, provider_or_agent: provider }),
                credentials: key ? { api_key: key } : undefined,
                allowed_entity_scopes: allowed,
              },
              initial ? "PATCH" : "POST",
            );
            done(saved);
          },
          guided ? undefined : "Connection saved",
        );
      }}
    >
      <fieldset className="ps-stack" disabled={task.busy}>
        {guided ? (
          <p>{setupHelp[provider]}</p>
        ) : (
          <Field label="Provider">
            <Select label="Provider" items={choices} value={provider} change={select} disabled={!!initial} />
          </Field>
        )}
        <Field label="Connection name">
          <input
            key={provider}
            name="name"
            required
            maxLength={120}
            pattern=".*\S.*"
            defaultValue={initial?.name ?? choices[provider]}
          />
        </Field>
        {kind === "local_openai_compat" && (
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
              defaultValue={initial?.endpoint_url ?? (desktop ? localExample[provider] : undefined)}
            />
          </Field>
        )}
        {desktop && cloud ? (
          <CloudModel provider={provider} initial={initial} />
        ) : (
          <Field
            label="Model ID"
            hint={
              guided && cloud
                ? "Ask your administrator to set pricing for this model before sending requests."
                : undefined
            }
          >
            <input
              name="model"
              required
              pattern=".*\S.*"
              maxLength={160}
              placeholder="Model name as listed by the provider"
              defaultValue={initial?.default_model_id}
            />
          </Field>
        )}
        {!credentialsLocked && (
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
            />
          </Field>
        )}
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
