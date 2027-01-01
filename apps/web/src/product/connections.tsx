"use client";

import { Button, Switch } from "@loreanai/chrome-ui";
import { desktop, TeamAccess } from "../desktop";
import {
  ArrowUp,
  Bot,
  Cable,
  ChevronRight,
  Cpu,
  FileDiff,
  FileText,
  GitCompareArrows,
  ListChecks,
  MessagesSquare,
  Network,
  Route as RouteMark,
  ScanText,
  ScrollText,
  KeyRound,
  LockKeyhole,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Terminal,
  Trash2,
  Unplug,
  X,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Charter, SkillRuns, LockPanel } from "./control-plane";
import { recordName } from "./change-review";
import { Guidance } from "../guidance";
import { api, refreshData, timeAgo, useApp, useData } from "../shared";
import {
  type Connection,
  ConnectionFields,
  connectionLabel,
  isLocalCliConnection,
  isProbeModelUnlisted,
  kindLabel,
  kinds,
  type LocalCliDiscovery,
  localClisUrl,
  type Probe,
  providers,
  type Route,
  type Routing,
  routingUrl,
  sortCliProviders,
  url,
} from "./connection-forms";
import { SettingBreakdown } from "./connection-preview";
import { ConnectionSetup } from "./connection-setup";
import { entities, tiers } from "./inbox";
import {
  CopyButton,
  date,
  Detail,
  Dialog,
  Field,
  Head,
  human,
  Load,
  Select,
  Status,
  Submit,
  Tabs,
  useTask,
} from "./ui";
import "./connections.css";

export type { Connection } from "./connection-forms";

const descriptions = {
  cli_agent_bridge: "Review coding requests in your terminal.",
  local_openai_compat: "Use your own OpenAI-compatible endpoint.",
  byok_api: "Choose a model with your provider’s API key.",
  mcp_external_client: "Pair a custom client with the agent bridge using a device code.",
};
function kindDescription(kind: keyof typeof kinds) {
  if (desktop && kind === "cli_agent_bridge") {
    return "Recommended on Desktop. Power Ask expert and review plans using your installed coding CLIs in read-only mode.";
  }
  return descriptions[kind];
}
const tasks: Record<string, string> = {
  fast_extraction: "Extract feedback",
  signal_clustering: "Group similar reports",
  competitor_diff: "Compare competitor changes",
  deep_product_strategy: "Advise on strategy",
  decision_playbook: "Plan next steps",
  code_aware_spec: "Write a product spec",
  data_mutation_proposer: "Suggest workspace edits",
  context_compaction: "Summarize long conversations",
  entailment_and_routing: "Check claims and assign tasks",
  independent_verifier: "Review important decisions",
};
const capabilities = Object.keys(tasks);
const taskMarks: Record<string, typeof Cpu> = {
  fast_extraction: ScanText,
  signal_clustering: Network,
  competitor_diff: GitCompareArrows,
  deep_product_strategy: MessagesSquare,
  decision_playbook: ListChecks,
  code_aware_spec: FileText,
  data_mutation_proposer: FileDiff,
  context_compaction: ScrollText,
  entailment_and_routing: RouteMark,
  independent_verifier: ShieldCheck,
};
const reviewRequired = new Set([
  "north_star_metric",
  "check_rule",
  "spec_document",
  "decision_log",
  "market_opportunity",
  "pivot_analysis",
  "gtm_launch_blueprint",
  "workspace_charter",
  "workspace_skill_override",
]);
const taskGroups = {
  Analysis: ["fast_extraction", "signal_clustering", "competitor_diff"],
  Planning: ["deep_product_strategy", "decision_playbook", "code_aware_spec", "data_mutation_proposer"],
  Review: ["context_compaction", "entailment_and_routing", "independent_verifier"],
};

function FilterStrip({
  label,
  options,
  value,
  change,
}: {
  label: string;
  options: Record<string, number>;
  value: string;
  change: (value: string) => void;
}) {
  const highlight = useId();
  const still = useReducedMotion();
  return (
    <div
      role="group"
      aria-label={label}
      className="ps-ai-filter"
      onKeyDown={(event) => {
        if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
        const index = buttons.findIndex((button) => button === event.target);
        if (index < 0) return;
        const next: Record<string, number> = {
          ArrowLeft: index - 1,
          ArrowRight: index + 1,
          Home: 0,
          End: buttons.length - 1,
        };
        const target = next[event.key];
        if (target === undefined) return;
        event.preventDefault();
        const button = buttons[(target + buttons.length) % buttons.length];
        button?.focus();
        button?.click();
      }}
    >
      {Object.entries(options).map(([name, count]) => (
        <button
          key={name}
          type="button"
          aria-pressed={name === value}
          onClick={(e) => {
            if (e.currentTarget.form && !e.currentTarget.form.reportValidity()) return;
            change(name);
          }}
        >
          {name === value && (
            <motion.span
              aria-hidden="true"
              className="ps-filter-highlight"
              layoutId={still ? undefined : highlight}
              transition={{ type: "spring", stiffness: 470, damping: 36 }}
            />
          )}
          {name} <span>{count}</span>
        </button>
      ))}
    </div>
  );
}
const icons = {
  cli_agent_bridge: Terminal,
  byok_api: KeyRound,
  local_openai_compat: Cpu,
  mcp_external_client: Cable,
};
// Mirror the provider list in the setup illustration. The line means a setup
// option is in view, never that an endpoint is connected or has been contacted.
function ProviderPaths({ kindsInView }: { kindsInView: (keyof typeof kinds)[] }) {
  const still = useReducedMotion();
  const transition = { duration: still ? 0 : 0.34, ease: [0.2, 0, 0, 1] as const };
  return (
    <svg viewBox="0 0 190 128" className="provider-paths" aria-hidden="true" fill="none">
      {kindsInView.map((kind, i) => {
        const y = 64 + (i - (kindsInView.length - 1) / 2) * (kindsInView.length === 2 ? 54 : 31);
        const d = "M0 64 H15 C84 64 82 " + y + " 148 " + y;
        const Icon = icons[kind];
        return (
          <g key={kind} data-route={kind}>
            <motion.path
              initial={false}
              animate={{ d }}
              transition={transition}
              stroke="currentColor"
              strokeWidth="1.25"
            />
            <motion.path
              initial={false}
              animate={{ d }}
              transition={transition}
              className="path-run"
              stroke="currentColor"
              strokeWidth="2.5"
              strokeLinecap="round"
              pathLength={1}
            />
            <motion.g initial={false} animate={{ y }} transition={transition}>
              <circle cx="164" cy="0" r="14" fill="currentColor" fillOpacity=".1" />
              <Icon x={156} y={-8} width={16} height={16} strokeWidth={1.8} />
            </motion.g>
          </g>
        );
      })}
    </svg>
  );
}

type Key = {
  id: string;
  name: string;
  key_prefix: string;
  scopes: string[];
  expires_at?: string;
  plaintext_key?: string;
  revoked_at?: string;
};
function Editor({
  initial,
  kind: base,
  preferred,
  close,
}: {
  initial?: Connection;
  kind: keyof typeof kinds;
  preferred?: string;
  close: () => void;
}) {
  const { session } = useApp();
  const task = useTask();
  const [kind, setKind] = useState<keyof typeof kinds>(initial?.connection_kind ?? base);
  const done = () => {
    close();
    void refreshData();
  };
  return (
    <Dialog
      title={initial ? "Manage " + connectionLabel(initial) : "Add connection"}
      close={() => !task.busy && close()}
      width={540}
    >
      {!initial && (
        <Field label="Connection type">
          <Select
            label="Connection type"
            disabled={task.busy}
            value={kind}
            items={Object.fromEntries(
              (Object.keys(kinds) as Array<keyof typeof kinds>)
                .filter((k) => session.role === "owner" || k !== "byok_api")
                .map((k) => [k, kindLabel(k)]),
            )}
            change={(next) => setKind(next as keyof typeof kinds)}
          />
        </Field>
      )}
      <ConnectionFields
        key={kind}
        initial={initial}
        kind={kind}
        preferred={preferred}
        task={task}
        done={done}
      />
    </Dialog>
  );
}

// An untouched route and a route reset to all its defaults are the same choice.
function routeValues(route?: Route) {
  return [
    route?.primary_connection_id ?? null,
    route?.fallback_connection_ids ?? [],
    route?.allow_cloud_fallback !== false,
    route?.max_latency_ms ?? null,
  ];
}

function RoutingEditor({
  routing,
  connections,
  policy,
  reload,
  onPending,
}: {
  routing: Routing;
  onPending: (value: number | "saving") => void;
  connections: Connection[];
  policy: boolean;
  reload: () => void;
}) {
  const { session, setParams } = useApp();
  const readOnly =
    session.read_only || (session.role !== "owner" && (policy || session.role !== "product_lead"));
  const task = useTask();
  const locked = readOnly || task.busy;
  const [filter, setFilter] = useState("All");
  const [spotlight, setSpotlight] = useState<string>();
  const linkRow = (key: string) => ({
    onFocus: () => setSpotlight(key),
    onBlur: () => setSpotlight(undefined),
    onPointerEnter: () => setSpotlight(key),
    onPointerLeave: () => setSpotlight(undefined),
  });
  const groups: Record<string, string[]> = policy
    ? {
        All: entities,
        "Auto-apply allowed": entities.filter((key) => !reviewRequired.has(key)),
        "Review required": entities.filter((key) => reviewRequired.has(key)),
      }
    : { All: capabilities, ...taskGroups };
  const visible = groups[filter] ?? groups.All!;
  const filterBar = (
    <FilterStrip
      label={policy ? "Filter by review requirement" : "Filter by task"}
      value={filter}
      change={setFilter}
      options={Object.fromEntries(Object.entries(groups).map(([key, items]) => [key, items.length]))}
    />
  );
  const [routes, setRoutes] = useState(routing.capability_routes ?? {});
  const [levels, setLevels] = useState(routing.autonomy_policy ?? {});
  const preview = (
    <div className="ps-split ps-routing-tools">
      {filterBar}
      <SettingBreakdown
        label={policy ? "Review policy for visible records" : "Cloud backup for visible tasks"}
        groups={policy ? tiers : { allow: "Cloud allowed", deny: "Cloud blocked" }}
        focused={visible.findIndex((key) => key === spotlight)}
        names={visible.map((key) => (policy ? recordName(key) : (tasks[key] ?? human(key))))}
        values={visible.map((key) =>
          policy
            ? (levels[key] ?? "tier_0_suggest")
            : routes[key]?.allow_cloud_fallback === false
              ? "deny"
              : "allow",
        )}
      />
    </div>
  );
  const usable = connections.filter((c) => c.status !== "revoked");
  const choices = Object.fromEntries(usable.map((c) => [c.id, connectionLabel(c)]));
  const cloudIds = new Set(usable.filter((c) => c.connection_kind === "byok_api").map((c) => c.id));
  const guarded = { tier_0_suggest: tiers.tier_0_suggest, tier_2_strict_hitl: tiers.tier_2_strict_hitl };
  const write = (k: string, r: Route) => setRoutes({ ...routes, [k]: r });
  const changed = (k: string) =>
    policy
      ? (levels[k] ?? "tier_0_suggest") !== (routing.autonomy_policy?.[k] ?? "tier_0_suggest")
      : JSON.stringify(routeValues(routes[k])) !==
        JSON.stringify(routeValues(routing.capability_routes?.[k]));
  const count = (policy ? entities : capabilities).filter(changed).length;
  const dirty = count > 0;
  useEffect(() => {
    onPending(task.busy ? "saving" : count);
    return () => onPending(0);
  }, [count, task.busy, onPending]);
  return (
    <form
      className="ps-stack ps-routing"
      aria-busy={task.busy}
      onSubmit={(e) => {
        e.preventDefault();
        if (locked || !dirty) return;
        void task.run(
          async () => {
            await api(
              routingUrl,
              policy ? { autonomy_policy: levels } : { capability_routes: routes },
              "PUT",
            );
            reload();
          },
          policy ? "Workspace policy saved" : "Capability routing saved",
        );
      }}
    >
      {readOnly && (
        <div className="ps-notice">
          <LockKeyhole />
          {session.read_only
            ? "Read-only workspace."
            : policy
              ? "Only workspace owners can change autonomy."
              : "Only owners and product leads can change routing."}
        </div>
      )}
      {policy ? (
        <>
          <div className="ps-notice">
            <ShieldCheck />
            Customer and competitor reports always require review. ProdSpan can apply up to ten other changes
            automatically every five minutes.
          </div>
          {preview}
          <div className="ps-table-wrap">
            <table className="ps-table">
              <thead>
                <tr>
                  <th>What can change</th>
                  <th>Review policy</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((k) => {
                  const protectedType = reviewRequired.has(k);
                  return (
                    <tr key={k} data-changed={changed(k)} {...linkRow(k)}>
                      <td>
                        <span className="ps-line">
                          {recordName(k)}
                          {protectedType && (
                            <small className="ps-row" aria-disabled="true">
                              <LockKeyhole size={13} />
                              Auto-apply locked
                            </small>
                          )}
                        </span>
                      </td>
                      <td>
                        <Select
                          label={"Autonomy for " + recordName(k)}
                          disabled={locked || k.startsWith("workspace_")}
                          value={levels[k] ?? "tier_0_suggest"}
                          items={protectedType ? guarded : tiers}
                          change={(v) => setLevels({ ...levels, [k]: v })}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <>
          {usable.length ? (
            <p className="ps-muted">
              Choose a local CLI or model for each task and add up to three backups. For routine analysis and
              independent checks, available local models take priority.
            </p>
          ) : (
            <div className="ps-notice ps-routing-empty">
              <Plug />
              <span className="ps-grow">
                {readOnly
                  ? "No connections are available. A workspace owner or product lead can configure routing."
                  : "Add a connection to select a primary provider. You can set timeouts and cloud permissions now."}
              </span>
              <button
                type="button"
                className="btn"
                disabled={dirty || task.busy}
                onClick={() => setParams({ tab: "connections" })}
              >
                {readOnly ? "View connections" : "Choose a provider"}
              </button>
            </div>
          )}
          {preview}
          <div className="ps-table-wrap">
            <table className="ps-table ps-capabilities">
              <thead>
                <tr>
                  <th>Task</th>
                  <th>First choice</th>
                  <th>Backups</th>
                  <th>Allow cloud backup</th>
                  <th>Timeout (s)</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((k) => {
                  const Icon = taskMarks[k] ?? Cpu;
                  const r = routes[k] ?? { primary_connection_id: null, fallback_connection_ids: [] };
                  const chain = r.fallback_connection_ids ?? [];
                  const left = Object.fromEntries(
                    Object.entries(choices).filter(
                      ([id]) =>
                        r.primary_connection_id !== id &&
                        !chain.includes(id) &&
                        (r.allow_cloud_fallback !== false || !cloudIds.has(id)),
                    ),
                  );
                  const fallbackHint = !r.primary_connection_id
                    ? "No backup"
                    : chain.length >= 3
                      ? "Maximum 3 backups"
                      : !Object.keys(left).length
                        ? "No other connections"
                        : "";
                  return (
                    <tr key={k} data-changed={changed(k)} {...linkRow(k)}>
                      <td title={human(k)}>
                        <span className="ps-task-name">
                          <Icon size={16} aria-hidden="true" /> {tasks[k]}
                        </span>
                      </td>
                      <td data-label="First choice">
                        <Select
                          label={"Primary for " + human(k)}
                          disabled={locked || !usable.length}
                          value={r.primary_connection_id || ""}
                          items={{ "": "Workspace default", ...choices }}
                          change={(id) =>
                            write(k, {
                              ...r,
                              primary_connection_id: id || null,
                              fallback_connection_ids: id ? chain.filter((x) => x !== id) : [],
                            })
                          }
                        />
                      </td>
                      <td data-label="Backups" data-empty={!r.primary_connection_id && !chain.length}>
                        <div className="ps-fallbacks">
                          {chain.map((id, i) => (
                            <div className="ps-fallback" key={id}>
                              <span>
                                {i + 1}. {choices[id] || "Unavailable"}
                              </span>
                              {i > 0 && (
                                <button
                                  type="button"
                                  className="icon-btn"
                                  disabled={locked}
                                  aria-label={
                                    "Move " +
                                    (choices[id] || "unavailable fallback") +
                                    " earlier for " +
                                    human(k)
                                  }
                                  title="Move earlier"
                                  onClick={() => {
                                    const next = [...chain];
                                    next.splice(i, 1);
                                    next.splice(i - 1, 0, id);
                                    write(k, { ...r, fallback_connection_ids: next });
                                  }}
                                >
                                  <ArrowUp />
                                </button>
                              )}
                              <button
                                type="button"
                                className="icon-btn"
                                disabled={locked}
                                title="Remove fallback"
                                aria-label={
                                  "Remove " + (choices[id] || "unavailable fallback") + " for " + human(k)
                                }
                                onClick={() =>
                                  write(k, { ...r, fallback_connection_ids: chain.filter((x) => x !== id) })
                                }
                              >
                                <Unplug />
                              </button>
                            </div>
                          ))}
                          {fallbackHint ? (
                            <small className="ps-muted">{fallbackHint}</small>
                          ) : (
                            <Select
                              items={{ "": "Add backup", ...left }}
                              disabled={locked}
                              label={"Add fallback for " + human(k)}
                              value=""
                              change={(id) => {
                                if (id && chain.length < 3)
                                  write(k, { ...r, fallback_connection_ids: [...chain, id] });
                              }}
                            />
                          )}
                        </div>
                      </td>
                      <td data-label="Allow cloud backup">
                        <Switch
                          disabled={locked}
                          aria-label={"Allow cloud fallback for " + human(k)}
                          checked={r.allow_cloud_fallback !== false}
                          onCheckedChange={(allow) =>
                            write(k, {
                              ...r,
                              allow_cloud_fallback: allow,
                              fallback_connection_ids: allow
                                ? chain
                                : chain.filter((id) => !cloudIds.has(id)),
                            })
                          }
                        />
                      </td>
                      <td data-label="Timeout (s)">
                        <input
                          aria-label={"Timeout in seconds for " + human(k)}
                          disabled={locked}
                          type="number"
                          min={2}
                          max={120}
                          step={0.001}
                          value={r.max_latency_ms == null ? "" : r.max_latency_ms / 1000}
                          placeholder="Default"
                          onChange={(e) =>
                            write(k, {
                              ...r,
                              max_latency_ms: e.target.value
                                ? Math.round(e.target.valueAsNumber * 1000)
                                : undefined,
                            })
                          }
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      {task.error && dirty && (
        <p role="alert" className="ps-critical">
          {task.error}
        </p>
      )}
      {!readOnly && (
        <div className="ps-btns ps-route-save" data-dirty={dirty}>
          <span role="status">
            {dirty ? count + (count === 1 ? " change" : " changes") + " pending" : ""}
          </span>
          <button
            type="button"
            className="btn"
            disabled={!dirty || task.busy}
            onClick={() => {
              setLevels(routing.autonomy_policy ?? {});
              setRoutes(routing.capability_routes ?? {});
            }}
          >
            Discard
          </button>
          <Submit busy={task.busy} disabled={!dirty}>
            Save {policy ? "policy" : "routing"}
          </Submit>
        </div>
      )}
    </form>
  );
}

function Revoke({
  title,
  detail,
  close,
  revoke,
  success,
}: {
  title: string;
  detail: string;
  close: () => void;
  revoke: () => Promise<void>;
  success: string;
}) {
  const task = useTask();
  return (
    <Dialog title={title} close={() => !task.busy && close()} width={440}>
      <p>{detail}</p>
      {task.error && (
        <p className="ps-critical" role="alert">
          {task.error}
        </p>
      )}
      <div className="ps-btns">
        <button className="btn" disabled={task.busy} onClick={close}>
          Cancel
        </button>
        <button
          className="btn ps-revoke"
          disabled={task.busy}
          aria-busy={task.busy}
          onClick={() =>
            task.run(async () => {
              await revoke();
              close();
            }, success)
          }
        >
          {task.busy ? <RefreshCw className="spinning" /> : <Trash2 />} Revoke
        </button>
      </div>
    </Dialog>
  );
}

function McpSettings() {
  const { session } = useApp();
  const canManage = !session.read_only && session.role === "owner";
  const q = useData<Key[]>(canManage && !desktop ? "/v1/api-keys" : null);
  const [secret, setSecret] = useState("");
  const [remove, setRemove] = useState<Key>();
  const [access, setAccess] = useState({ propose: false, invoke: false });
  const keys = q.data?.filter((k) => k.key_prefix?.startsWith("ps_mcp") && !k.revoked_at);
  const task = useTask();
  if (desktop) {
    return (
      <section className="ps-box ps-pad ps-stack ps-mcp-info">
        <h2 className="ps-row">
          <Cable size={18} aria-hidden="true" />
          Connect an MCP client
        </h2>
        <TeamAccess>
          External assistants need a team address to read reports or suggest changes. Your local workspace
          stays private.
        </TeamAccess>
      </section>
    );
  }
  const uri = (typeof window !== "undefined" ? window.location.origin : "") + "/v1/mcp";
  const config = JSON.stringify(
    {
      mcpServers: {
        prodspan: {
          type: "http",
          url: uri,
          headers: {
            Authorization: "Bearer ${PRODSPAN_MCP_TOKEN}",
            "X-ProdSpan-Workspace-Id": session.workspace_id,
          },
        },
      },
    },
    null,
    2,
  );
  return (
    <>
      <section className="ps-box ps-pad ps-stack ps-mcp-info">
        <div className="ps-split">
          <h2 className="ps-row">
            <Cable size={18} aria-hidden="true" />
            Connect an MCP client
          </h2>
          <div className="ps-row">
            Copy configuration <CopyButton text={config} label="Copy MCP configuration" />
          </div>
        </div>
        <p className="ps-muted">
          Copy these settings into your client, then add its access key to the client’s secret store.
        </p>
        <Detail heading="Client configuration">
          <div className="ps-row ps-code ps-mcp-address">
            <span className="ps-caption">Endpoint</span>
            <code className="ps-grow">{uri}</code>
            <CopyButton text={uri} label="Copy MCP endpoint" />
          </div>
          <p className="ps-muted">Set the X-ProdSpan-Workspace-Id header to this ID.</p>
          <div className="ps-row ps-code ps-mcp-address">
            <span className="ps-caption">Workspace ID</span>
            <code className="ps-grow">{session.workspace_id}</code>
            <CopyButton text={session.workspace_id} label="Copy workspace ID" />
          </div>
          <p>
            Bind PRODSPAN_MCP_TOKEN to a scoped key using your client’s secret manager. Adjust the variable
            syntax for your client.
          </p>
          <pre>{config}</pre>
        </Detail>
      </section>
      {!canManage ? (
        <div className="ps-notice">
          <LockKeyhole />
          {session.read_only ? "Read-only workspace." : "Only workspace owners can manage access keys."}
        </div>
      ) : (
        <section className="ps-box ps-pad ps-stack">
          <div className="ps-split">
            <h2 className="ps-row">
              <KeyRound size={18} aria-hidden="true" />
              Client access keys
            </h2>
            {keys && (
              <span className="ps-muted">
                {keys.length} {keys.length === 1 ? "key" : "keys"}
              </span>
            )}
          </div>
          <p className="ps-muted">
            New keys have read access. Grant extra permissions only if the client needs them.
          </p>
          <form
            className="ps-stack"
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              const f = new FormData(form);
              void task.run(async () => {
                const created = await api<Key>("/v1/api-keys", {
                  name: f.get("name"),
                  prefix_kind: "ps_mcp",
                  scopes: ["mcp:read", ...f.getAll("scope")],
                });
                setSecret(created.plaintext_key || "");
                form.reset();
                setAccess({ propose: false, invoke: false });
                q.reload();
              }, "Key created");
            }}
          >
            <fieldset className="ps-line ps-mcp-key" disabled={task.busy}>
              <Field label="Key name">
                <input
                  name="name"
                  placeholder="Name of the client"
                  required
                  maxLength={120}
                  pattern=".*\S.*"
                />
              </Field>
              <label className="ps-line">
                <input
                  type="checkbox"
                  name="scope"
                  value="mutations:propose"
                  checked={access.propose}
                  onChange={(event) => setAccess({ ...access, propose: event.target.checked })}
                />
                Propose changes
              </label>
              <label className="ps-line">
                <input
                  type="checkbox"
                  name="scope"
                  value="ai:invoke"
                  checked={access.invoke}
                  onChange={(event) => setAccess({ ...access, invoke: event.target.checked })}
                />
                Invoke AI
              </label>
              <Submit busy={task.busy}>Create key</Submit>
            </fieldset>
            <div className="ps-scope-preview" role="status" aria-label="Selected permissions">
              <KeyRound size={16} aria-hidden="true" />
              <code>mcp:read</code>
              {access.propose && <code>mutations:propose</code>}
              {access.invoke && <code>ai:invoke</code>}
            </div>
            {task.error && (
              <p role="alert" className="ps-critical">
                {task.error}
              </p>
            )}
          </form>
          <Load query={q} rows={2}>
            {keys?.length === 0 && (
              <p className="ps-muted" role="status">
                No MCP access keys yet.
              </p>
            )}
            {keys?.map((k) => (
              <div className="ps-line" key={k.id}>
                <strong>{k.name}</strong>
                <code>{k.key_prefix}…</code>
                <small>{k.expires_at ? "Expires " + date(k.expires_at) : "No expiry"}</small>
                <button
                  className="btn"
                  title={"Revoke " + k.name}
                  disabled={task.busy}
                  onClick={() => setRemove(k)}
                >
                  Revoke
                </button>
              </div>
            ))}
          </Load>
        </section>
      )}
      {secret && (
        <Dialog title="Save your access key now" close={() => setSecret("")}>
          <p>You can only view this key once.</p>
          <div className="ps-code ps-row">
            <code className="ps-grow">{secret}</code>
            <CopyButton text={secret} label="Copy access key" />
          </div>
          <button className="btn primary" onClick={() => setSecret("")}>
            Done
          </button>
        </Dialog>
      )}
      {remove && (
        <Revoke
          title="Revoke this key?"
          detail={"Clients using " + remove.name + " will lose access."}
          close={() => setRemove(undefined)}
          success="Key revoked"
          revoke={async () => {
            await api("/v1/api-keys/" + remove.id, undefined, "DELETE");
            q.reload();
          }}
        />
      )}
    </>
  );
}

function ConnectionRow({
  item: c,
  edit,
  remove,
  refresh,
}: {
  item: Connection;
  edit: () => void;
  remove: () => void;
  refresh: () => void;
}) {
  const task = useTask();
  const { session } = useApp();
  const [result, report] = useState<Probe>();
  const Icon = icons[c.connection_kind] ?? Plug;
  const name = connectionLabel(c);
  const provider = providers[c.connection_kind]?.[c.provider_or_agent];
  const own = c.created_by === session.user.id;
  const owner = session.role === "owner";
  const writable = !session.read_only && session.role !== "viewer";
  const canTest = writable && c.status !== "revoked";
  const localCli = isLocalCliConnection(c);
  const bridge =
    !localCli && (c.connection_kind === "cli_agent_bridge" || c.connection_kind === "mcp_external_client");
  const canManage =
    c.connection_kind === "byok_api"
      ? owner
      : c.connection_kind === "local_openai_compat"
        ? owner || own || session.role === "product_lead"
        : localCli
          ? owner || own
          : own;
  return (
    <div className="ps-block ps-stack tight ps-connection">
      <div className="ps-split">
        <div className="ps-row">
          <span className="ps-icon">
            <Icon />
          </span>
          <div>
            <strong>{name}</strong>
            <p className="ps-caption">
              {localCli
                ? name === provider
                  ? "Local CLI"
                  : (provider ?? "Local CLI") + " · Local CLI"
                : name !== c.name || name === provider
                  ? kindLabel(c.connection_kind)
                  : (provider ?? kindLabel(c.connection_kind))}
              {name === c.name && c.default_model_id ? " · " + c.default_model_id : ""}
              {c.local_cwd ? " · " + c.local_cwd : ""}
              {!localCli && c.last_heartbeat_at ? " · Last seen " + timeAgo(c.last_heartbeat_at) : ""}
            </p>
            {localCli && c.status === "disconnected" && c.last_error && !result && (
              <p className="ps-caption ps-critical">{c.last_error}</p>
            )}
          </div>
        </div>
        <div className="ps-line">
          <Status state={task.busy ? "connecting" : c.status} />
          {canTest && (
            <Button
              size="sm"
              aria-label={"Test " + name}
              loading={task.busy}
              disabled={task.busy}
              leadingIcon={<RefreshCw />}
              onClick={() =>
                task.run(async () => {
                  report(undefined);
                  report(await api<Probe>(url + "/" + c.id + "/test", {}));
                  refresh();
                })
              }
            >
              Test
            </Button>
          )}
          {canTest && canManage && (
            <button
              type="button"
              className="icon-btn"
              disabled={task.busy}
              title={"Manage " + name}
              aria-label={"Manage " + name}
              aria-haspopup="dialog"
              onClick={edit}
            >
              <Pencil />
            </button>
          )}
          {canTest && (owner || (own && c.connection_kind !== "byok_api")) && (
            <button
              type="button"
              disabled={task.busy}
              aria-haspopup="dialog"
              title={"Revoke " + name}
              aria-label={"Revoke " + name}
              className="icon-btn"
              onClick={remove}
            >
              <Trash2 />
            </button>
          )}
        </div>
      </div>
      {result && (
        <p role="status" className={result.reachable ? "ps-good" : "ps-critical"}>
          {result.reachable ? <ShieldCheck /> : <Unplug />} {result.reachable ? "Reachable" : "Unavailable"} ·{" "}
          <span className="ps-num">{result.latency_ms} ms</span>{" "}
          {result.local_cli
            ? (result.local_cli.binary_path ?? result.local_cli.command) + " · " + result.local_cli.cwd
            : result.models?.slice(0, 4).join(" · ")}
          {result.reachable && result.model_priced === false && (
            <span className="ps-probe-help">
              {desktop
                ? "Edit this connection to add the model’s rates before sending requests."
                : "Ask your administrator to add this model’s pricing before sending requests."}
            </span>
          )}
          {result.reachable && !localCli && !bridge && isProbeModelUnlisted(result, c.default_model_id) && (
            <span className="ps-probe-help">
              Model <code>{c.default_model_id}</code> wasn’t listed among the provider’s available models.
              {canManage && (
                <button type="button" className="ps-link" aria-haspopup="dialog" onClick={edit}>
                  Choose a latest model
                </button>
              )}
            </span>
          )}
          {!result.reachable && (
            <span className="ps-probe-help">
              {!canManage
                ? "Ask the connection creator to check the configuration."
                : result.error
                  ? result.error
                  : localCli
                    ? "Check that the CLI is installed and the project folder exists, then test again."
                    : bridge
                      ? "Start the bridge in your terminal, or pair the device again."
                      : "Check the model name, endpoint and credentials, then test again."}
              {canManage && (
                <button className="ps-link" aria-haspopup="dialog" onClick={edit}>
                  {!localCli && bridge
                    ? "Pair again"
                    : localCli
                      ? "Edit folder & settings"
                      : "Edit connection"}
                </button>
              )}
            </span>
          )}
        </p>
      )}
      {task.error && <small role="alert">{task.error}</small>}
    </div>
  );
}

export function Connections() {
  const { params, setParams, session, ask, go } = useApp();
  const setup = params.get("setup");
  const canAdd = !session.read_only && session.role !== "viewer";
  const q = useData<Connection[]>(url);
  const localClis = useData<LocalCliDiscovery>(desktop && canAdd ? localClisUrl : null);
  const detectedAgents = localClis.data?.agents ?? [];
  const installedClis = detectedAgents.filter((a) => a.installed);
  const installedCliIds = new Set(installedClis.map((a) => a.agent));
  const tab =
    params.get("tab") === "mcp_lock"
      ? "mcp"
      : ["routing", "autonomy", "mcp", "charter", "skills"].find((name) => name === params.get("tab")) ||
        "connections";
  const r = useData<Routing>(["autonomy", "routing"].includes(tab) ? routingUrl : null);
  const [edit, setEdit] = useState<{ initial?: Connection; kind: keyof typeof kinds; preferred?: string }>();
  const [remove, setRemove] = useState<Connection>();
  const [pending, setPending] = useState<number | "saving">(0);
  const [destination, setDestination] = useState<string>();
  const [providerFilter, setProviderFilter] = useState("All");
  const [search, setSearch] = useState("");
  const finder = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const allKinds = Object.keys(kinds) as Array<keyof typeof kinds>;
  const providerGroups: Record<string, typeof allKinds> = desktop
    ? {
        All: allKinds,
        "Local CLIs": ["cli_agent_bridge"],
        "API & servers": ["byok_api", "local_openai_compat"],
      }
    : {
        All: allKinds,
        Models: ["local_openai_compat", "byok_api"],
        Agents: ["cli_agent_bridge", "mcp_external_client"],
      };
  const term = search.trim().toLowerCase();
  const matches = new Map(
    allKinds.map((kind) => {
      const entries =
        desktop && kind === "cli_agent_bridge"
          ? sortCliProviders(detectedAgents)
          : Object.entries(providers[kind]);
      return [
        kind,
        entries.filter(([, label]) =>
          (label + " " + kinds[kind] + " " + kindLabel(kind)).toLowerCase().includes(term),
        ),
      ];
    }),
  );
  const families = (providerGroups[providerFilter] ?? allKinds).filter((k) => matches.get(k)?.length);
  const matchCount = families.reduce((n, k) => n + (matches.get(k)?.length ?? 0), 0);
  const conns = q.data ?? [];
  const live = conns.filter((c) => c.status === "connected");
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) q.reload();
    }, 25000);
    return () => clearInterval(timer);
  }, [q.reload]);
  if (setup === "agent" || setup === "assistant") {
    return <ConnectionSetup key={session.workspace_id + setup} agent={setup === "agent"} query={q} />;
  }
  return (
    <section className="ps ps-page ps-connections">
      <Head title="AI connections">
        {canAdd && tab === "connections" && (
          <Button
            size="sm"
            aria-haspopup="dialog"
            finish="smoked"
            leadingIcon={<Plus />}
            onClick={() => setEdit({ kind: "cli_agent_bridge" })}
          >
            Add connection
          </Button>
        )}
      </Head>
      <Tabs
        items={{
          connections: "Connections",
          routing: "Capability routing",
          autonomy: "Autonomy policy",
          mcp: "MCP server",
          charter: "Charter",
          skills: "Skills & monitors",
        }}
        active={tab}
        change={(next) => {
          if (next === tab || pending === "saving") return;
          if (pending) setDestination(next);
          else setParams({ tab: next });
        }}
        label="AI settings"
      />
      {destination && (
        <Dialog width={430} title="Discard unsaved changes?" close={() => setDestination(undefined)}>
          <p>
            {pending === 1 ? "One change" : pending + " changes"} to{" "}
            {tab === "charter" ? "the charter" : tab === "routing" ? "capability routing" : "autonomy policy"}{" "}
            will be lost if you switch tabs.
          </p>
          <div className="ps-btns">
            <button type="button" className="btn" onClick={() => setDestination(undefined)}>
              Keep editing
            </button>
            <button
              type="button"
              className="btn ps-revoke"
              onClick={() => {
                setDestination(undefined);
                setPending(0);
                setParams({ tab: destination });
              }}
            >
              Discard and switch
            </button>
          </div>
        </Dialog>
      )}
      {tab === "connections" && (
        <Load query={q}>
          <div className={canAdd && !conns.length ? "connection-start" : "ps-stack"}>
            <div className="ps-split ps-agent-summary">
              {conns.length ? (
                <div>
                  <div className="ps-line">
                    <h2>Workspace connections</h2>
                    <Status state={live.length ? "connected" : "disconnected"}>
                      {live.length} of {conns.length} connected
                    </Status>
                  </div>
                  {!canAdd ? (
                    <p className="ps-muted">You have read-only access to these connections.</p>
                  ) : (
                    !live.length && (
                      <p className="ps-muted">Test a connection to check that the provider is reachable.</p>
                    )
                  )}
                </div>
              ) : (
                <>
                  {canAdd && <ProviderPaths kindsInView={families} />}
                  <Guidance
                    compact
                    helper={canAdd ? "forge" : undefined}
                    icon={canAdd ? undefined : LockKeyhole}
                    title={
                      desktop && canAdd
                        ? installedClis.length
                          ? "Connect your local CLI"
                          : "Connect your own AI CLI"
                        : canAdd
                          ? "Connect your first agent or model"
                          : "No AI connections yet"
                    }
                    description={
                      desktop && canAdd
                        ? installedClis.length
                          ? "Detected on this computer: " +
                            installedClis.map((cli) => cli.label).join(", ") +
                            ". Connect a local CLI in seconds to power Ask expert and plan reviews, or add an API key or Ollama server."
                          : "Connect Antigravity, Claude Code, Codex CLI, Gemini CLI, or Cursor installed on this computer to power Ask expert and plan reviews. You can also connect a cloud API key or a local Ollama / LM Studio server."
                        : canAdd
                          ? "Connect a model to answer questions, or pair an agent to carry out work you approve."
                          : session.read_only
                            ? "This workspace is read-only. Switch to a workspace with write access to connect a provider."
                            : "Ask an engineer to pair a local agent, or a workspace owner to connect a cloud provider."
                    }
                  />
                  {desktop && canAdd && installedClis.length > 0 && (
                    <div className="ps-detected-clis" role="group" aria-label="Detected local CLIs">
                      {installedClis.map((cli) => (
                        <button
                          key={cli.agent}
                          type="button"
                          className="ps-detected-cli"
                          aria-haspopup="dialog"
                          onClick={() => setEdit({ kind: "cli_agent_bridge", preferred: cli.agent })}
                        >
                          <Terminal size={14} aria-hidden="true" />
                          <span>{cli.label}</span>
                          <span className="ps-detected-badge">Installed</span>
                          <ChevronRight size={13} aria-hidden="true" />
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
              <div className="ps-line">
                {canAdd &&
                  !live.length &&
                  (desktop ? (
                    <>
                      <button
                        className="btn primary"
                        onClick={() => go("/settings/ai?setup=agent&returnTo=connections")}
                      >
                        <Terminal aria-hidden="true" /> Connect a local CLI
                      </button>
                      <button
                        className="btn"
                        onClick={() => go("/settings/ai?setup=assistant&returnTo=connections")}
                      >
                        <KeyRound aria-hidden="true" /> API key or Ollama
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        className="btn"
                        onClick={() => go("/settings/ai?setup=assistant&returnTo=connections")}
                      >
                        <Cpu aria-hidden="true" /> Set up a model
                      </button>
                      <button
                        className="btn"
                        onClick={() => go("/settings/ai?setup=agent&returnTo=connections")}
                      >
                        <Bot aria-hidden="true" /> Pair an agent
                      </button>
                    </>
                  ))}
                {live.length > 0 && !session.read_only && (
                  <button className="btn" onClick={() => ask()}>
                    Open expert
                  </button>
                )}
                <button
                  type="button"
                  className="btn"
                  disabled={q.refreshing || localClis.refreshing}
                  aria-busy={q.refreshing || localClis.refreshing}
                  onClick={() => {
                    q.reload();
                    if (desktop && canAdd) localClis.reload();
                  }}
                >
                  <RefreshCw className={q.refreshing || localClis.refreshing ? "spinning" : ""} />
                  Refresh
                </button>
              </div>
            </div>
            {conns.length > 0 && (
              <div className="ps-box">
                {conns.map((c) => (
                  <ConnectionRow
                    key={[c.id, c.name, c.endpoint_url, c.default_model_id, c.local_cwd].join(":")}
                    item={c}
                    edit={() => setEdit({ initial: c, kind: c.connection_kind })}
                    remove={() => setRemove(c)}
                    refresh={q.reload}
                  />
                ))}
              </div>
            )}
            {canAdd && (
              <section className="ps-stack" aria-label="Available providers">
                <div className="ps-split">
                  <h2>Available providers</h2>
                  <FilterStrip
                    label="Filter providers"
                    value={providerFilter}
                    change={setProviderFilter}
                    options={Object.fromEntries(
                      Object.entries(providerGroups).map(([label, group]) => [
                        label,
                        group.reduce((count, k) => count + (matches.get(k)?.length ?? 0), 0),
                      ]),
                    )}
                  />
                </div>
                <div className="provider-search">
                  <Search aria-hidden="true" size={17} />
                  <input
                    ref={finder}
                    type="search"
                    aria-label="Search providers"
                    placeholder="Find a model or agent"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    onKeyDown={(event) => {
                      if (event.key === "Escape" && search) {
                        event.preventDefault();
                        event.stopPropagation();
                        setSearch("");
                      }
                      if (event.key !== "ArrowDown" && event.key !== "Enter") return;
                      const first = results.current?.querySelector<HTMLButtonElement>("button.ps-row");
                      if (!first) return;
                      event.preventDefault();
                      first.focus();
                      if (event.key === "Enter" && matchCount === 1) first.click();
                    }}
                  />
                  <small role="status">
                    {term ? matchCount + (matchCount === 1 ? " match" : " matches") : ""}
                  </small>
                  {search && (
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label="Clear provider search"
                      onClick={() => {
                        setSearch("");
                        finder.current?.focus();
                      }}
                    >
                      <X size={16} />
                    </button>
                  )}
                </div>
                <div
                  ref={results}
                  className="ps-box ps-providers"
                  onKeyDown={(event) => {
                    if (
                      !(event.target instanceof HTMLButtonElement) ||
                      !event.target.matches("button.ps-row")
                    )
                      return;
                    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                    const buttons = Array.from(
                      event.currentTarget.querySelectorAll<HTMLButtonElement>("button.ps-row"),
                    );
                    const index = buttons.indexOf(event.target);
                    if (event.key === "Escape" || (event.key === "ArrowUp" && index === 0)) {
                      event.preventDefault();
                      event.stopPropagation();
                      finder.current?.focus();
                    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                      event.preventDefault();
                      buttons[index + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
                    }
                  }}
                >
                  {!families.length && (
                    <div className="ps-split">
                      <p>No providers match this search.</p>
                      <button
                        type="button"
                        className="ps-link"
                        onClick={() => {
                          setProviderFilter("All");
                          setSearch("");
                          finder.current?.focus();
                        }}
                      >
                        Show all providers
                      </button>
                    </div>
                  )}
                  {families.map((k) => {
                    const Icon = icons[k];
                    const options = matches.get(k) ?? [];
                    const ownerOnly = k === "byok_api" && session.role !== "owner";
                    const pair = (k === "cli_agent_bridge" && !desktop) || k === "mcp_external_client";
                    const label = kindLabel(k);
                    return (
                      <div className="ps-block ps-provider" key={k} data-kind={k}>
                        <div className="ps-split">
                          <h3 className="ps-row">
                            <span className="ps-icon">
                              <Icon size={19} />
                            </span>
                            {label}
                          </h3>
                          {ownerOnly ? (
                            <span className="ps-row ps-caption">
                              <LockKeyhole size={14} /> Owner only
                            </span>
                          ) : (
                            <button
                              type="button"
                              className="btn"
                              aria-haspopup="dialog"
                              aria-label={(pair ? "Pair device for " : "Connect ") + label}
                              onClick={() =>
                                setEdit({ kind: k, preferred: term ? options[0]?.[0] : undefined })
                              }
                            >
                              <Plus />
                              {pair ? "Pair device" : "Connect"}
                            </button>
                          )}
                        </div>
                        <p>{kindDescription(k)}</p>
                        <div className="ps-line">
                          {ownerOnly ? (
                            <span className="ps-caption">
                              {options.map(([, label]) => label).join(" · ")}
                            </span>
                          ) : (
                            options.map(([id, name]) => {
                              const detected = desktop && k === "cli_agent_bridge" && installedCliIds.has(id);
                              return (
                                <button
                                  type="button"
                                  className="ps-row"
                                  key={id}
                                  aria-haspopup="dialog"
                                  title={detected ? name + " detected on this computer" : undefined}
                                  onClick={() => setEdit({ kind: k, preferred: id })}
                                >
                                  {detected && <span className="ps-installed-dot" aria-hidden="true" />}
                                  {name}
                                  {detected && <span className="ps-visually-hidden"> (installed)</span>}
                                  <ChevronRight size={13} />
                                </button>
                              );
                            })
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}
          </div>
        </Load>
      )}
      {["autonomy", "routing"].includes(tab) && (
        <Load query={tab === "routing" && !q.data ? q : r}>
          {r.data && (
            <RoutingEditor
              routing={r.data}
              key={tab + JSON.stringify(r.data)}
              onPending={setPending}
              connections={conns}
              policy={tab === "autonomy"}
              reload={r.reload}
            />
          )}
        </Load>
      )}
      {tab === "charter" && <Charter changed={setPending} />}
      {tab === "skills" && <SkillRuns />}
      {tab === "mcp" && (
        <>
          <McpSettings />
          <LockPanel connections={conns} />
        </>
      )}
      {edit && (
        <Editor
          initial={edit.initial}
          preferred={edit.preferred}
          kind={edit.kind}
          close={() => setEdit(undefined)}
        />
      )}
      {remove && (
        <Revoke
          title="Revoke connection?"
          detail={"Disconnect " + remove.name + " and stop further requests using its credentials."}
          close={() => setRemove(undefined)}
          success="Connection revoked"
          revoke={async () => {
            await api(url + "/" + remove.id, undefined, "DELETE");
            void refreshData();
          }}
        />
      )}
    </section>
  );
}
