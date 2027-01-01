"use client";

import { Spinner } from "@loreanai/chrome-ui";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  Cpu,
  KeyRound,
  LockKeyhole,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Unplug,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { mutate } from "swr";
import { desktop } from "../desktop";
import { Mascot, useGaze, useHelpers } from "../helpers/companions";
import { crew } from "../helpers/crew";
import { api, useApp, useData } from "../shared";
import {
  type Connection,
  ConnectionFields,
  connectionLabel,
  cliNames,
  findCatalogModel,
  isLocalCliConnection,
  isProbeModelUnlisted,
  kindLabel,
  localClisUrl,
  localExample,
  type LocalCliDiscovery,
  type ModelCatalog,
  modelCatalogUrl,
  type Probe,
  providers,
  type Routing,
  routingUrl,
  setupKindOrder,
  sortCliProviders,
  url,
} from "./connection-forms";
import { GrowthHandoff } from "./playbook";
import { Field, Head, human, Load, Select, Status, useTask } from "./ui";

type Choice = {
  kind: Connection["connection_kind"];
  provider: string;
  initial?: Connection;
};

function ChoiceList({
  agent,
  connections,
  choose,
  test,
}: {
  agent: boolean;
  connections: Connection[];
  choose: (choice: Choice) => void;
  test: (existing: Connection) => void;
}) {
  const { session } = useApp();
  const owner = session.role === "owner";
  const localClis = useData<LocalCliDiscovery>(desktop ? localClisUrl : null);
  const detectedAgents = localClis.data?.agents ?? [];
  const detectedByAgent = new Map(detectedAgents.map((item) => [item.agent, item]));
  const installedCount = detectedAgents.filter((item) => item.installed).length;
  const kinds = setupKindOrder(agent, desktop);
  const existing = connections.filter(
    (c) =>
      kinds.includes(c.connection_kind) &&
      c.status !== "revoked" &&
      c.enabled !== false &&
      (c.connection_kind !== "cli_agent_bridge" || owner || c.created_by === session.user.id),
  );
  return (
    <>
      {existing.length > 0 && (
        <section className="ps-stack tight">
          <h3>Test a saved connection</h3>
          <div className="ps-ai-choices">
            {existing.map((c) => (
              <button type="button" className="ps-ai-choice" key={c.id} onClick={() => test(c)}>
                <span className="ps-grow">
                  {connectionLabel(c)}
                  <small>
                    {c.local_cwd
                      ? c.local_cwd
                      : connectionLabel(c) !== c.name
                        ? kindLabel(c.connection_kind)
                        : c.default_model_id || providers[c.connection_kind][c.provider_or_agent]}
                  </small>
                </span>
                <Status state={c.status} />
                <ChevronRight />
              </button>
            ))}
          </div>
        </section>
      )}
      {kinds.map((kind) => {
        const isCli = kind === "cli_agent_bridge";
        const isDesktopCli = isCli && desktop;
        const cloud = kind === "byok_api";
        const Mark = isCli ? Terminal : cloud ? KeyRound : Cpu;
        const entries = isDesktopCli ? sortCliProviders(detectedAgents) : Object.entries(providers[kind]);
        return (
          <section className="ps-stack tight" key={kind}>
            <div className={isDesktopCli ? "ps-split" : undefined}>
              <div>
                <h3 className="ps-row">
                  <Mark size={17} aria-hidden="true" />
                  {isDesktopCli
                    ? agent
                      ? "Installed on this computer"
                      : "Your local CLI (Recommended)"
                    : isCli
                      ? "From your terminal"
                      : cloud
                        ? "Cloud API"
                        : desktop
                          ? "Local model server"
                          : "Self-hosted model"}
                </h3>
                <p className="ps-muted">
                  {isDesktopCli
                    ? installedCount > 0
                      ? `${installedCount} local ${installedCount === 1 ? "CLI" : "CLIs"} detected on this computer. Runs locally in read-only mode to power Ask expert and plan reviews.`
                      : "Use your own installed coding CLI (Antigravity, Claude Code, Codex CLI, Gemini CLI, or Cursor) in read-only mode — no separate API key needed."
                    : isCli
                      ? "Choose an agent you can run from your project folder."
                      : cloud
                        ? "Use a provider key. Requests may share customer reports with the provider and incur charges."
                        : desktop
                          ? "Connect a local OpenAI-compatible server such as Ollama, LM Studio, or vLLM."
                          : "Run a model on a server that ProdSpan can reach."}
                </p>
              </div>
              {isDesktopCli && (
                <button
                  type="button"
                  className="btn"
                  disabled={localClis.refreshing}
                  onClick={localClis.reload}
                >
                  <RefreshCw className={localClis.refreshing ? "spinning" : ""} /> Rescan
                </button>
              )}
            </div>
            {cloud && !owner ? (
              <p className="ps-row ps-muted">
                <LockKeyhole size={15} /> Ask a workspace owner to add a cloud API key.
              </p>
            ) : (
              <div className="ps-ai-choices">
                {entries.map(([provider, name]) => {
                  const host = localExample[provider];
                  const detected = isDesktopCli ? detectedByAgent.get(provider) : undefined;
                  const cue = isCli ? "$ " + cliNames[provider] : host ? "Port " + new URL(host).port : "";
                  return (
                    <button
                      key={provider}
                      type="button"
                      className="ps-ai-choice"
                      aria-description={
                        cue
                          ? isCli
                            ? "Terminal command " +
                              cliNames[provider] +
                              (detected ? (detected.installed ? ", installed" : ", not found") : "")
                            : "Default " + cue
                          : undefined
                      }
                      onClick={() => choose({ kind, provider })}
                    >
                      <span className="ps-grow">
                        {name}
                        {detected?.installed && detected.binary_path && <small>{detected.binary_path}</small>}
                      </span>
                      {detected && (
                        <Status state={detected.installed ? "connected" : "disconnected"}>
                          {detected.installed ? "Installed" : "Not found"}
                        </Status>
                      )}
                      {cue && (
                        <code className="ps-choice-cue" aria-hidden="true">
                          {cue}
                        </code>
                      )}
                      <ChevronRight />
                    </button>
                  );
                })}
              </div>
            )}
          </section>
        );
      })}
    </>
  );
}

function AgentHandoff({ name }: { name: string }) {
  const { go } = useApp();
  const launches = useData<{ id: string; title: string; status: string }[]>("/v1/gtm/blueprints");
  const plans = launches.data?.filter((p) => p.status !== "archived") ?? [];
  const [selected, select] = useState("");
  const plan = plans.find((p) => p.id === selected) ?? (plans.length === 1 ? plans[0] : undefined);
  return (
    <div className="ps-stack tight">
      <h3>Send a plan for review</h3>
      <p>
        {desktop
          ? `Choose ${name} in the review window. ProdSpan runs the CLI locally in read-only plan mode and shows the result for your review before any changes are applied.`
          : `Choose ${name} in the review window. Keep the terminal open to approve the request and review the response before sharing it with ProdSpan.`}
      </p>
      <Load query={launches} rows={1}>
        {plans.length ? (
          <>
            <Field label="Launch plan">
              <Select
                label="Launch plan"
                value={plan?.id ?? ""}
                change={select}
                items={{
                  ...(plans.length > 1 ? { "": "Choose a launch" } : {}),
                  ...Object.fromEntries(plans.map((p) => [p.id, p.title])),
                }}
              />
            </Field>
            {plan && (
              <div className="ps-line">
                <GrowthHandoff key={plan.id} id={plan.id} />
              </div>
            )}
          </>
        ) : (
          <p className="ps-muted">Create a launch or open an issue to prepare your first playbook.</p>
        )}
      </Load>
      <div className="ps-line">
        {!plans.length && (
          <button type="button" className="btn" onClick={() => go("/launch")}>
            Open Launch
          </button>
        )}
        <button type="button" className="ps-link" onClick={() => go("/signals")}>
          Browse issues <ArrowRight size={14} />
        </button>
      </div>
    </div>
  );
}

// A bridge can hand off a plan as soon as it is online. Expert prompts also need
// a workspace route, so make that a separate, explicit decision.
function Activation({ connection, agent }: { connection: Connection; agent: boolean }) {
  const { session, ask, go } = useApp();
  const routing = useData<Routing>(routingUrl);
  const task = useTask();
  const localCli = isLocalCliConnection(connection);
  const canRoute = ["owner", "product_lead"].includes(session.role) && !session.read_only;
  const capability = agent ? "code_aware_spec" : "deep_product_strategy";
  const primary = routing.data?.capability_routes[capability]?.primary_connection_id;
  const active = primary === connection.id;
  const helper = agent ? crew.forge : crew.bloom;
  const showRouting = () => go("/settings/ai?tab=routing");
  const activate = () =>
    task.run(async () => {
      // A teammate may have edited a different capability while this page was open.
      const [latest, connections] = await Promise.all([api<Routing>(routingUrl), api<Connection[]>(url)]);
      const current = connections.find((c) => c.id === connection.id);
      if (
        current?.status !== "connected" ||
        current.model_priced === false ||
        current.default_model_id !== connection.default_model_id ||
        current.endpoint_url !== connection.endpoint_url
      ) {
        void mutate(url);
        throw new Error("The connection changed. Test it again before setting it as the primary.");
      }
      const route = latest.capability_routes[capability];
      if (!route || route.primary_connection_id || route.fallback_connection_ids.length) {
        routing.reload();
        throw new Error("Routing changed while you were here. Review the current choices before continuing.");
      }
      const saved = await api<Routing>(
        routingUrl,
        {
          capability_routes: {
            ...latest.capability_routes,
            [capability]: { ...route, primary_connection_id: connection.id },
          },
        },
        "PUT",
      );
      routing.reload();
      if (saved.capability_routes[capability]?.primary_connection_id !== connection.id)
        throw new Error("The route could not be confirmed. Check the connection and try again.");
    }, "Capability routing saved");
  return (
    <>
      {localCli && (
        <div className="ps-stack tight">
          <h3>Ready in Ask expert</h3>
          <p role="status">
            {connectionLabel(connection)} is connected and automatically powers interactive Ask expert
            questions on this computer in read-only mode.
          </p>
          <div className="ps-line">
            <button
              type="button"
              className="btn primary"
              onClick={() => ask(helper.question, { lens: helper.lens, draft: true })}
            >
              Ask a question <ArrowRight />
            </button>
          </div>
        </div>
      )}
      {(agent || localCli) && <AgentHandoff name={connectionLabel(connection)} />}
      <Load query={routing} rows={2}>
        <div className="ps-stack tight">
          <h3>
            {localCli
              ? "Pin for specific tasks (optional)"
              : agent
                ? "Use this agent for specs"
                : "Use this model in Ask expert"}
          </h3>
          {active ? (
            <>
              <p role="status">
                {connectionLabel(connection)} is the primary connection for {human(capability).toLowerCase()}.
                {!localCli && " Review the sample question before sending it."}
              </p>
              {!localCli && (
                <div className="ps-line">
                  <button
                    type="button"
                    className={agent ? "btn" : "btn primary"}
                    onClick={() => ask(helper.question, { lens: helper.lens, draft: true })}
                  >
                    Preview a question <ArrowRight />
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
              <p>
                {primary
                  ? "This workspace already has a primary connection for " +
                    human(capability).toLowerCase() +
                    ". You can review it in routing."
                  : !canRoute
                    ? "Ask an owner or product lead to choose " +
                      connectionLabel(connection) +
                      " for " +
                      human(capability).toLowerCase() +
                      "."
                    : localCli
                      ? "Optional. Pin this local CLI as the explicit first choice for " +
                        human(capability).toLowerCase() +
                        " if you connect additional providers later."
                      : agent
                        ? "Optional. Route the workspace’s spec and evaluation requests to your terminal for review."
                        : "Make " +
                          connectionLabel(connection) +
                          " the first choice for product strategy questions across this workspace. Other capabilities stay unchanged."}
              </p>
              {!primary && canRoute && (
                <div className="ps-line">
                  <button
                    type="button"
                    className={agent || localCli ? "btn" : "btn primary"}
                    onClick={activate}
                    disabled={task.busy || !routing.data || routing.refreshing}
                    aria-busy={task.busy}
                  >
                    {task.busy && <Spinner size="sm" aria-hidden="true" />}
                    {agent ? "Use for specs" : "Use for product strategy"}
                  </button>
                </div>
              )}
              {task.error && (
                <p className="ps-critical" role="alert">
                  {task.error}
                </p>
              )}
            </>
          )}
          <div className="ps-line">
            <button type="button" className="ps-link" disabled={task.busy} onClick={showRouting}>
              Review capability routing <ChevronRight size={14} />
            </button>
          </div>
        </div>
      </Load>
    </>
  );
}

function SetupForm({
  choice,
  pending,
  done,
}: {
  choice: Choice;
  pending: (value: boolean) => void;
  done: (connection: Connection) => void;
}) {
  const task = useTask();
  useEffect(() => {
    pending(task.busy);
    return () => pending(false);
  }, [task.busy, pending]);
  return (
    <ConnectionFields
      kind={choice.kind}
      preferred={choice.provider}
      initial={choice.initial}
      guided
      task={task}
      done={done}
    />
  );
}

export function ConnectionSetup({
  agent,
  query,
}: {
  agent: boolean;
  query: ReturnType<typeof useData<Connection[]>>;
}) {
  const { session, go, params } = useApp();
  const { still } = useHelpers();
  const canAdd = !session.read_only && session.role !== "viewer";
  const guide = agent ? "forge" : "bloom";
  const group = useGaze<HTMLDivElement>(still || !canAdd, guide);
  const [choice, choose] = useState<Choice>();
  const [saved, save] = useState<Connection>();
  const [result, report] = useState<Probe>();
  const [error, setError] = useState("");
  const [waitForDevice, wait] = useState(false);
  const [attempt, retry] = useState(0);
  const [busy, pending] = useState(false);
  const [acceptAlias, confirmAlias] = useState(false);
  const [switchingModel, setSwitchingModel] = useState("");
  const [switchError, setSwitchError] = useState("");
  const catalog = useData<ModelCatalog>(!agent ? modelCatalogUrl : null);
  const test = (connection: Connection, approved = false) => {
    save(connection);
    wait(approved && connection.connection_kind === "cli_agent_bridge" && !isLocalCliConnection(connection));
    report(undefined);
    confirmAlias(false);
    setSwitchingModel("");
    setSwitchError("");
    setError("");
    retry((n) => n + 1);
  };
  useEffect(() => {
    if (!saved) return;
    // Approval releases a one-time credential. The CLI must redeem it within a
    // minute. Watch for its heartbeat before asking the server to probe it.
    let cancelled = false;
    let timer: number;
    const deadline = Date.now() + 60000;
    const verify = async () => {
      try {
        if (waitForDevice) {
          const list = await api<Connection[]>(url);
          if (cancelled) return;
          const device = list.find((c) => c.id === saved.id);
          if (!device || device.status === "revoked")
            throw new Error("This connection is no longer available.");
          if (device.status !== "connected") {
            if (Date.now() >= deadline)
              throw new Error(
                "No signal from the terminal yet. Check that the bridge is running and try again.",
              );
            timer = window.setTimeout(verify, 2200);
            return;
          }
        }
        const probe = await api<Probe>(url + "/" + saved.id + "/test", {});
        if (cancelled) return;
        await mutate(url);
        if (!cancelled) report(probe);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Couldn’t check the connection.");
      }
    };
    timer = window.setTimeout(verify, waitForDevice ? 1200 : 0);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [attempt, saved, waitForDevice]);
  const checking = !!saved && !result && !error;
  const current = saved && query.data?.find((c) => c.id === saved.id);
  const priced = current?.model_priced ?? result?.model_priced ?? saved?.model_priced ?? true;
  const changed =
    result?.reachable &&
    (current?.status !== "connected" ||
      current?.default_model_id !== saved?.default_model_id ||
      current?.endpoint_url !== saved?.endpoint_url);
  const localDesktopAgent = agent && desktop;
  const savedIsLocalCli = isLocalCliConnection(saved);
  const choiceIsLocalCli = desktop && choice?.kind === "cli_agent_bridge";
  const isLocalCliFlow = localDesktopAgent || savedIsLocalCli || choiceIsLocalCli;
  const unlisted = !agent && !savedIsLocalCli && isProbeModelUnlisted(result, saved?.default_model_id);
  const ready = result?.reachable && !changed && priced && (!unlisted || acceptAlias);
  const step = saved ? (ready ? 3 : 2) : choice ? 1 : 0;
  const steps = isLocalCliFlow
    ? [
        agent ? "Choose a local CLI" : "Choose your AI",
        "Choose project folder",
        "Verify local CLI",
        agent ? "Hand off a plan" : "Use in Ask expert",
      ]
    : agent
      ? ["Choose an agent", "Pair your device", "Verify the bridge", "Hand off a plan"]
      : desktop
        ? ["Choose your AI", "Add model details", "Test the connection", "Set up Ask expert"]
        : ["Choose a provider", "Add model details", "Test the connection", "Set up Ask expert"];
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (step || attempt) heading.current?.focus();
  }, [step, attempt]);
  const configure = (next?: Choice) => {
    choose(next);
    save(undefined);
    report(undefined);
    setSwitchingModel("");
    setSwitchError("");
    setError("");
  };
  const owner = session.role === "owner";
  const own = saved?.created_by === session.user.id;
  const cloud = saved?.connection_kind === "byok_api";
  const savedIsBridge =
    saved?.connection_kind === "cli_agent_bridge" || saved?.connection_kind === "mcp_external_client";
  const canEdit = savedIsBridge
    ? savedIsLocalCli
      ? owner || own
      : own
    : owner || (!cloud && (own || session.role === "product_lead"));
  const switchToSuggestedModel = async (modelId: string) => {
    if (!saved || switchingModel) return;
    const base = current ?? saved;
    const matched = cloud ? findCatalogModel(saved.provider_or_agent, modelId, catalog.data) : undefined;
    if (desktop && cloud && !matched) {
      configure({
        kind: saved.connection_kind,
        provider: saved.provider_or_agent,
        initial: { ...base, default_model_id: modelId, estimated_prices: null },
      });
      return;
    }
    setSwitchingModel(modelId);
    setSwitchError("");
    try {
      const updated = await api<Connection>(
        url + "/" + saved.id,
        {
          default_model_id: modelId,
          ...(desktop && cloud && matched ? { estimated_prices: matched.rates } : {}),
        },
        "PATCH",
      );
      query.reload();
      test(updated);
    } catch (e) {
      setSwitchError(e instanceof Error ? e.message : "Couldn’t switch the model.");
    } finally {
      setSwitchingModel("");
    }
  };
  const name = choice && providers[choice.kind][choice.provider];
  const fromSettings =
    params.get("returnTo") === "connections" || !["owner", "product_lead"].includes(session.role);
  const returnToSetup = () =>
    go(fromSettings ? "/settings/ai" : "/get-started", { copilot: null, lens: null, threadId: null });
  return (
    <section className="ps ps-page ps-connections ps-ai-setup">
      <Head
        title={
          localDesktopAgent
            ? "Connect a local CLI"
            : agent
              ? "Pair a coding agent"
              : desktop
                ? "Connect your AI"
                : "Connect an AI model"
        }
      >
        <button type="button" className="btn" onClick={returnToSetup} disabled={busy}>
          <ArrowLeft /> {fromSettings ? "Back to AI connections" : "Back to setup"}
        </button>
      </Head>
      {!canAdd ? (
        <div className="ps-notice">
          <LockKeyhole />
          {session.read_only
            ? "This workspace is read-only. Switch to a workspace with write access."
            : "Ask a workspace owner or engineer to set up this connection."}
        </div>
      ) : (
        <div className="ps-ai-layout" ref={group} data-still={still}>
          <aside className="ps-ai-rail">
            <Mascot
              id={guide}
              mood={checking ? "thinking" : ready ? "answered" : saved ? "trouble" : undefined}
            />
            <p>
              {localDesktopAgent
                ? "Connect your installed coding CLI on this computer in read-only plan mode to power Ask expert and plan reviews."
                : agent
                  ? "Review each plan on your computer before sharing the result with ProdSpan."
                  : desktop
                    ? "Connect your own local CLI — such as Antigravity, Claude Code, Codex CLI, Gemini CLI, or Cursor — to power Ask expert on this computer, or use an API key or local Ollama server."
                    : "Connect a model so Ask expert can explain customer feedback and suggest what to do next."}
            </p>
            <ol aria-label="Connection steps">
              {steps.map((label, i) => (
                <li key={label} aria-current={step === i ? "step" : undefined} data-complete={i < step}>
                  <span>{i < step ? <Check size={14} /> : i + 1}</span>
                  {label}
                </li>
              ))}
            </ol>
          </aside>
          <div className="ps-box ps-stack ps-ai-panel" key={step + "-" + attempt}>
            <div className="ps-split">
              <h2 ref={heading} tabIndex={-1}>
                {step === 1 ? name : step === 2 && !checking ? "Connection needs attention" : steps[step]}
              </h2>
              {(choice || saved) && (
                <button type="button" className="ps-link" onClick={() => configure()} disabled={busy}>
                  <ArrowLeft size={14} /> {agent ? "Choose CLI" : desktop ? "Choose AI" : "Choose provider"}
                </button>
              )}
            </div>
            {!saved && !choice && (
              <Load query={query}>
                <ChoiceList
                  agent={agent}
                  connections={query.data ?? []}
                  choose={configure}
                  test={(c) => test(c)}
                />
              </Load>
            )}
            {!saved && choice && (
              <SetupForm
                choice={choice}
                pending={pending}
                done={(c) => {
                  query.reload();
                  test(c, true);
                }}
              />
            )}
            {saved && (
              <>
                <div className="ps-row ps-ai-check" role="status">
                  {checking ? (
                    <Spinner size="sm" aria-hidden="true" />
                  ) : ready ? (
                    <ShieldCheck className="ps-good" />
                  ) : (
                    <Unplug className="ps-critical" />
                  )}
                  <div className="ps-grow">
                    <strong>{connectionLabel(saved)}</strong>
                    <p className="ps-muted">
                      {checking
                        ? waitForDevice
                          ? "Device approved. Keep the terminal open while the bridge connects…"
                          : savedIsLocalCli
                            ? "Checking local CLI and project folder…"
                            : "Testing the connection…"
                        : result?.reachable && !changed
                          ? (savedIsLocalCli
                              ? "Local CLI ready"
                              : agent
                                ? "Bridge online"
                                : "Provider reachable") +
                            " · " +
                            result.latency_ms +
                            " ms"
                          : "Connection unavailable"}
                    </p>
                    {result?.reachable && result.local_cli && (
                      <small className="ps-local-cli-meta">
                        <code>{result.local_cli.binary_path ?? result.local_cli.command}</code>
                        {" · "}
                        <span>{result.local_cli.cwd}</span>
                      </small>
                    )}
                  </div>
                </div>
                {!checking && !ready && (!unlisted || !priced || changed) && (
                  <>
                    <p role="alert">
                      {error ||
                        result?.error ||
                        (changed
                          ? "The connection changed or went offline. Check the current settings and test again."
                          : result?.reachable && !priced
                            ? desktop
                              ? "Edit the connection to enter estimated rates for this model."
                              : "Ask your administrator to add pricing for " +
                                saved.default_model_id +
                                " before sending a paid request."
                            : savedIsLocalCli
                              ? "Check that the CLI is installed on this computer and the selected project folder exists, then test again."
                              : agent
                                ? "Start the bridge in your terminal. If the code has expired, pair this device again."
                                : cloud
                                  ? "Check the API key, model access and whether this workspace allows cloud providers."
                                  : desktop
                                    ? "Open your model app and check that its local address matches the address here."
                                    : "Start the model server and check that ProdSpan can reach its address and port. Localhost refers to the ProdSpan server.")}
                    </p>
                    <div className="ps-line">
                      <button type="button" className="btn primary" onClick={() => test(current ?? saved)}>
                        <RefreshCw /> Test again
                      </button>
                    </div>
                  </>
                )}
                {unlisted && !changed && !acceptAlias && (
                  <div className="ps-stack tight ps-unlisted-model">
                    <p>
                      The provider didn’t list <code>{saved.default_model_id}</code> among its available
                      models. Check the ID
                      {canEdit && result?.models.length
                        ? " or switch to one of the latest models below."
                        : " before routing questions."}
                    </p>
                    {!!result?.models.length && (
                      <div className="ps-stack tight">
                        <small>
                          {canEdit
                            ? "Latest available models (click to switch):"
                            : "Latest available models:"}
                        </small>
                        <div className="ps-model-pills" role="group" aria-label="Latest available models">
                          {result.models.slice(0, 6).map((modelId) => {
                            const catalogMatch = cloud
                              ? findCatalogModel(saved.provider_or_agent, modelId, catalog.data)
                              : undefined;
                            return canEdit ? (
                              <button
                                key={modelId}
                                type="button"
                                className="ps-model-pill ps-model-pill-mono"
                                disabled={!!switchingModel}
                                aria-busy={switchingModel === modelId}
                                title={catalogMatch ? `${catalogMatch.label} (${modelId})` : modelId}
                                onClick={() => void switchToSuggestedModel(modelId)}
                              >
                                {switchingModel === modelId && <Spinner size="sm" aria-hidden="true" />}
                                <span>{catalogMatch ? catalogMatch.label : modelId}</span>
                                {catalogMatch && <code className="ps-model-id-tag">{modelId}</code>}
                              </button>
                            ) : (
                              <code key={modelId} className="ps-model-chip">
                                {modelId}
                              </code>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    {switchError && (
                      <p role="alert" className="ps-critical">
                        {switchError}
                      </p>
                    )}
                    {priced && (
                      <div className="ps-line">
                        <button
                          type="button"
                          className="btn"
                          disabled={!!switchingModel}
                          onClick={() => confirmAlias(true)}
                        >
                          Keep this custom model ID
                        </button>
                      </div>
                    )}
                  </div>
                )}
                {!checking &&
                  !ready &&
                  (canEdit ? (
                    <div className="ps-line">
                      <button
                        type="button"
                        className="btn"
                        disabled={!!switchingModel}
                        onClick={() =>
                          configure({
                            kind: saved.connection_kind,
                            provider: saved.provider_or_agent,
                            initial: current ?? saved,
                          })
                        }
                      >
                        {savedIsLocalCli
                          ? "Edit folder & settings"
                          : agent
                            ? "Pair again"
                            : "Edit connection"}
                      </button>
                    </div>
                  ) : (
                    <p className="ps-muted">Ask the connection owner to change these settings.</p>
                  ))}
                {ready && <Activation connection={saved} agent={agent} />}
              </>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
