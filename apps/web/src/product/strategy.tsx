"use client";
import { useInsight } from "../helpers/insights";
import { Button, IconButton, Skeleton } from "@loreanai/chrome-ui";
import "./strategy.css";
import {
  ArrowUpRight,
  ChartNoAxesGantt,
  BadgeCheck,
  ChevronRight,
  CircleDot,
  ClipboardCheck,
  GitBranch,
  Lightbulb,
  Table2,
  CornerDownRight,
  Pencil,
  Plus,
  Target,
  Trash2,
  Users,
  X as XIcon,
} from "lucide-react";
import dynamic from "next/dynamic";
import { type ReactNode, useCallback, useMemo, useState } from "react";
import { api, money, num, useApp, useData, useMedia } from "../shared";
import {
  type Bet,
  type Graph,
  indexGraph,
  type Metric,
  type TreeNode,
  childKinds as children,
} from "./graph";
import { ReadingScale } from "./strategy-reading";
import { PlanningReading } from "./planning-reading";
import { stepReading } from "./step-reading";
import { answerText } from "./answer-text";
import { DiffChip, useDiffs, type Mutation } from "./inbox";
import { Guidance } from "../guidance";
import { BetStatus, NodeKind, usePlanningAccess, withoutPins } from "./strategy-data";
import { Playbook } from "./playbook";
import { surfaceFilter } from "./context";
import { interval } from "../core/url";
import { triage } from "./ui";
import {
  byName,
  Dialog,
  Field,
  Head,
  human,
  Load,
  options,
  rowKey,
  Segments,
  Select,
  Stats,
  Status,
  Submit,
  type Surface,
  Tabs,
  TableRows,
  useShortcuts,
  useTask,
} from "./ui";

function TreeSkeleton() {
  return (
    <div className="ps-flow ps-loading-tree" role="status" aria-label="Loading opportunity tree">
      {[1, 3, 3].map((count, i) => (
        <div className="ps-stack" key={i}>
          {Array.from({ length: count }, (_, j) => (
            <Skeleton key={j} height={112} />
          ))}
        </div>
      ))}
    </div>
  );
}
const Tree = dynamic(() => import("./canvas"), { ssr: false, loading: TreeSkeleton });
const kinds = ["desired_outcome", "opportunity", "sub_opportunity", "solution", "assumption_test"];
export function StrategyHead({
  actions,
  title,
  active,
}: {
  actions: ReactNode;
  title: string;
  active: string;
}) {
  const { go, params } = useApp();
  const select = (key: string) =>
    go(key === "ost" ? "/strategy" : "/bets", {
      sub: key === "ost" ? null : key,
      surfaceId: params.get("surfaceId"),
      q: params.get("q"),
      status: key === "ost" ? null : params.get("status"),
      sort: key === "ost" ? null : params.get("sort"),
      risk: key === "ost" ? null : params.get("risk"),
      duration_drift: key === "timeline" || key === "table" ? params.get("duration_drift") : null,
      outcomeId: params.get("outcomeId"),
      groupBy: params.get("groupBy"),
      lno: params.get("lno"),
    });
  useShortcuts({
    "1": () => select("ost"),
    "2": () => select("table"),
    "3": () => select("timeline"),
    "4": () => select("ledger"),
  });
  return (
    <>
      <Head title={title}>{actions}</Head>
      <Tabs
        items={{
          ost: (
            <>
              <GitBranch />
              <span className="ps-view-full">Opportunity tree</span>
              <span className="ps-view-short" aria-hidden="true">
                Tree
              </span>
            </>
          ),
          table: (
            <>
              <Table2 />
              <span className="ps-view-full">Strategic bets</span>
              <span className="ps-view-short" aria-hidden="true">
                Bets
              </span>
            </>
          ),
          timeline: (
            <>
              <ChartNoAxesGantt />
              Timeline
            </>
          ),
          ledger: (
            <>
              <BadgeCheck />
              Results
            </>
          ),
        }}
        active={active}
        change={select}
        label="Strategy views"
      />
    </>
  );
}

function MetricForm({ metric, close, reload }: { metric?: Metric; close: () => void; reload: () => void }) {
  const task = useTask();
  const presets = {
    "type:adoption": "Product adoption",
    "type:friction": "Customer friction",
    "type:margin_spike": "Margin changes",
    "type:eval_fail": "Failed AI checks",
  };
  const priorFilter = metric?.pql_definition ?? "";
  const [scope, setScope] = useState(
    !metric ? "" : Object.hasOwn(presets, priorFilter) ? priorFilter : "custom",
  );
  const [custom, setCustom] = useState(priorFilter);
  return (
    <Dialog title={metric ? "Edit North Star metric" : "New North Star metric"} close={close}>
      <form
        className="ps-stack"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void task.run(async () => {
            await api(
              "/v1/north-star" + (metric ? "/" + metric.id : ""),
              {
                name: f.get("name"),
                unit: f.get("unit"),
                target_value: Number(f.get("target")),
                pql_definition: f.get("pql"),
                pql_metric_expr: f.get("pql"),
              },
              metric ? "PATCH" : "POST",
            );
            close();
            reload();
          }, "Metric saved");
        }}
      >
        <Field label="Metric name">
          <input name="name" required pattern=".*\S.*" defaultValue={metric?.name} />
        </Field>
        <Field label="Which signals should count?">
          <select
            required
            name={scope === "custom" ? undefined : "pql"}
            value={scope}
            onChange={(e) => setScope(e.target.value)}
          >
            <option value="" disabled>
              Choose a signal type
            </option>
            {Object.entries(presets).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
            <option value="custom">Custom filter</option>
          </select>
        </Field>
        {scope === "custom" && (
          <Field label="Signal filter (PQL)">
            <input
              name="pql"
              required
              pattern=".*\S.*"
              value={custom}
              onChange={(e) => setCustom(e.target.value)}
              placeholder="type:adoption"
            />
          </Field>
        )}
        <div className="ps-field-grid">
          <Field label="Target">
            <input type="number" step="any" name="target" required defaultValue={metric?.target_value} />
          </Field>
          <Field label="Unit">
            <select name="unit" defaultValue={metric?.unit || "count"}>
              {["count", "percent", "usd", "ratio", "score", "ms"].map((k) => (
                <option key={k} value={k}>
                  {human(k)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {task.error && (
          <p role="alert" className="ps-critical">
            {task.error}
          </p>
        )}
        <div className="ps-btns">
          <button type="button" className="btn" disabled={task.busy} onClick={close}>
            Cancel
          </button>
          <Submit busy={task.busy}>Save metric</Submit>
        </div>
      </form>
    </Dialog>
  );
}
function NodeForm({
  graph,
  item,
  parent,
  metrics,
  surfaces,
  close,
  reload,
}: {
  graph: Graph;
  item?: TreeNode;
  parent?: string;
  metrics: Metric[];
  surfaces: Surface[];
  close: () => void;
  reload: (id: string) => void;
}) {
  const task = useTask();
  const [parentId, setParent] = useState(parent || "");
  const related = graph.nodes.find((n) => n.id === parentId);
  const allowed = related ? (children[related.node_kind] ?? kinds) : kinds;
  const [kind, choose] = useState(item?.node_kind || allowed[0] || "opportunity");
  const baseline = item ?? related;
  const baselineSurface = baseline?.surface_id ?? baseline?.surface_ids?.[0] ?? "";
  return (
    <Dialog title={item ? "Edit node" : "Add to opportunity tree"} close={close}>
      <form
        className="ps-stack"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          void task.run(
            async () => {
              const surface = f.get("surface") || null;
              const result = await api<TreeNode>(
                "/v1/ost/nodes" + (item ? "/" + item.id : ""),
                {
                  title: f.get("title"),
                  description: f.get("description"),
                  node_kind: kind,
                  status: f.get("status"),
                  parent_node_id: parentId || undefined,
                  north_star_metric_id: f.get("metric") || null,
                  surface_id: surface,
                  surface_ids:
                    item?.surface_ids && (surface ?? "") === baselineSurface
                      ? item.surface_ids
                      : surface
                        ? [surface]
                        : [],
                },
                item ? "PATCH" : "POST",
              );
              close();
              reload(result.id);
            },
            item ? "Node updated" : "Node created",
          );
        }}
      >
        {!item && (
          <Field label="Parent">
            <Select
              label="Parent"
              items={{
                "": "No parent",
                ...Object.fromEntries(
                  graph.nodes.filter((n) => children[n.node_kind]).map((n) => [n.id, n.title]),
                ),
              }}
              value={parentId}
              change={(id) => {
                setParent(id);
                const kindsForParent =
                  children[graph.nodes.find((n) => n.id === id)?.node_kind || ""] ?? kinds;
                if (!kindsForParent.includes(kind)) choose(kindsForParent[0] || "opportunity");
              }}
            />
          </Field>
        )}
        <div className="ps-field-grid">
          <Field label="Node type">
            <Select
              value={kind}
              items={options(allowed)}
              change={choose}
              label="Node type"
              disabled={!!item}
            />
          </Field>
          <Field label="Status">
            <select name="status" defaultValue={item?.status || "active"}>
              {["active", "validated", "invalidated", "parked", "archived"].map((k) => (
                <option key={k} value={k}>
                  {human(k)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Title">
          <input name="title" maxLength={240} required pattern=".*\S.*" defaultValue={item?.title} />
        </Field>
        <Field label="Description">
          <textarea name="description" defaultValue={item?.description} />
        </Field>
        <div className="ps-field-grid">
          <Field label="Surface">
            <select name="surface" key={"s" + parentId} defaultValue={baselineSurface}>
              <option value="">All surfaces</option>
              {surfaces.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Metric">
            <select
              name="metric"
              key={"m" + parentId}
              defaultValue={baseline?.north_star_metric_id ?? (item ? "" : metrics[0]?.id)}
            >
              <option value="">Unassigned</option>
              {metrics.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {task.error && (
          <p className="ps-critical" role="alert">
            {task.error}
          </p>
        )}
        <div className="ps-btns">
          <button type="button" className="btn" disabled={task.busy} onClick={close}>
            Cancel
          </button>
          <Submit busy={task.busy}>{item ? "Save changes" : "Add node"}</Submit>
        </div>
      </form>
    </Dialog>
  );
}

function Outline({
  graph,
  preview,
  collapsed,
  toggle,
  open,
  selected,
  proposals,
}: {
  graph: Graph;
  preview?: string;
  selected?: string;
  proposals: Map<string, Mutation>;
  collapsed: Set<string>;
  toggle: (id: string) => void;
  open: (n: TreeNode) => void;
}) {
  const idx = useMemo(() => indexGraph(graph), [graph]);
  const rows = useMemo(() => idx.levels(collapsed), [idx, collapsed]);
  const [hover, setHover] = useState<string>();
  const [focused, setFocused] = useState<string>();
  const subject = hover ?? focused ?? preview ?? selected;
  const path = useMemo(() => (subject ? idx.lineage(subject) : null), [idx, subject]);
  const largestRisk = rows.reduce(
    (max, { node }) =>
      Math.max(max, Number(node.arr_at_risk_usd ?? node.evidence_summary?.affected_arr_usd) || 0),
    0,
  );
  return (
    <div className="ps-table-wrap">
      <table
        role="treegrid"
        aria-label="Opportunity tree"
        aria-rowcount={rows.length + 1}
        className="ps-table ps-tree-outline"
        onPointerLeave={() => setHover(undefined)}
      >
        <thead>
          <tr>
            <th>Opportunity tree</th>
            <th>Type</th>
            <th>Status</th>
            <th className="ps-end">Accounts</th>
            <th className="ps-end">Revenue at risk</th>
          </tr>
        </thead>
        <TableRows rows={rows} estimate={46}>
          {({ node: n, depth }) => {
            const branch = idx.children.has(n.id);
            const change = proposals.get(n.id);
            const arr = n.arr_at_risk_usd ?? n.evidence_summary?.affected_arr_usd;
            return (
              <tr
                key={n.id}
                role="row"
                aria-level={depth}
                data-active={selected === n.id}
                data-linked={path?.has(n.id)}
                data-node-id={n.id}
                data-kind={n.node_kind}
                aria-expanded={branch ? !collapsed.has(n.id) : undefined}
                tabIndex={0}
                onPointerEnter={(e) => {
                  if (e.pointerType === "mouse") setHover(n.id);
                }}
                onFocus={() => setFocused(n.id)}
                onBlur={() => setFocused(undefined)}
                onClick={() => open(n)}
                onKeyDown={(e) => {
                  setHover(undefined);
                  if (e.target !== e.currentTarget || e.altKey || e.ctrlKey || e.metaKey) return;
                  if (![" ", "ArrowLeft", "ArrowRight"].includes(e.key)) {
                    rowKey(e, () => open(n));
                    return;
                  }
                  e.preventDefault();
                  const right = e.key === "ArrowRight";
                  if (branch && (e.key === " " || collapsed.has(n.id) === right)) {
                    toggle(n.id);
                    return;
                  }
                  if (e.key === " ") {
                    open(n);
                    return;
                  }
                  const target = (right ? idx.children : idx.parents).get(n.id)?.[0];
                  if (target)
                    e.currentTarget.parentElement
                      ?.querySelector<HTMLElement>('[data-node-id="' + CSS.escape(target) + '"]')
                      ?.focus();
                }}
              >
                <td className="ps-description">
                  <div
                    className="ps-row ps-outline-title"
                    style={{ paddingInlineStart: "min(" + (depth - 1) + " * var(--outline-step), 22cqi)" }}
                  >
                    {branch ? (
                      <button
                        className="icon-btn"
                        aria-label={(collapsed.has(n.id) ? "Expand " : "Collapse ") + n.title}
                        aria-expanded={!collapsed.has(n.id)}
                        onClick={(e) => {
                          e.stopPropagation();
                          toggle(n.id);
                        }}
                      >
                        <ChevronRight />
                      </button>
                    ) : (
                      <span className="ps-outline-end">
                        {depth > 1 ? <CornerDownRight size={14} /> : <CircleDot size={13} />}
                      </span>
                    )}
                    <span>
                      <strong>{n.title}</strong>
                      <small className="ps-narrow-only">
                        <NodeKind kind={n.node_kind} />
                        {n.evidence_summary?.unique_accounts != null && (
                          <span className="ps-outline-evidence">
                            <Users size={13} aria-hidden /> {num(n.evidence_summary.unique_accounts)}
                            <span className="ps-visually-hidden"> accounts</span>
                          </span>
                        )}
                        {arr != null && (
                          <span>
                            {money(Number(arr))}
                            <span className="ps-visually-hidden"> at risk</span>
                          </span>
                        )}
                      </small>
                      {change && <DiffChip mutation={change} />}
                    </span>
                  </div>
                </td>
                <td>
                  <NodeKind kind={n.node_kind} />
                </td>
                <td>
                  <Status state={n.status} />
                </td>
                <td className="ps-end ps-num">{n.evidence_summary?.unique_accounts ?? "—"}</td>
                <td className="ps-end ps-num">
                  <span className="value-trace">
                    {arr == null ? "—" : money(Number(arr))}
                    {arr != null && arr > 0 && largestRisk > 0 && (
                      <i aria-hidden="true">
                        <i style={{ width: (100 * Number(arr)) / largestRisk + "%" }} />
                      </i>
                    )}
                  </span>
                </td>
              </tr>
            );
          }}
        </TableRows>
      </table>
    </div>
  );
}
const emptyGraph: Graph = { nodes: [], edges: [] };
const BetsView = dynamic(() => import("./bets").then((m) => m.Bets));
export function Strategy() {
  const { params } = useApp();
  return params.get("view") === "bets" ? <BetsView /> : <OpportunityTree />;
}
function LinkedIssue({ id, position }: { id: string; position: number }) {
  const { go } = useApp();
  const { data, loading } = useData<{
    title: string;
    unique_accounts_count: number;
    arr_at_risk_usd: number;
  }>("/v1/issues/" + encodeURIComponent(id));
  if (loading) return <Skeleton height={52} />;
  const accounts = data?.unique_accounts_count;
  return (
    <button className="ps-choice" onClick={() => go("/issues/" + encodeURIComponent(id))}>
      <span className="ps-stack tight">
        <strong>{answerText(data?.title, "Open linked issue " + position)}</strong>
        {accounts != null && (
          <small>
            {num(accounts)} {accounts === 1 ? "account" : "accounts"}
            {Number(data?.arr_at_risk_usd) > 0 && " · " + money(Number(data?.arr_at_risk_usd)) + " at risk"}
          </small>
        )}
      </span>
      <ArrowUpRight aria-hidden />
    </button>
  );
}
function LinkedIssues({ ids }: { ids: string[] }) {
  const [visible, setVisible] = useState(4);
  return (
    <>
      {ids.slice(0, visible).map((id, i) => (
        <LinkedIssue key={id} id={id} position={i + 1} />
      ))}
      {ids.length > visible && (
        <button className="ps-link" onClick={() => setVisible(visible + 4)}>
          Show more issues ({ids.length - visible} left)
        </button>
      )}
    </>
  );
}
function MetricReading({ metric, scale }: { metric: Metric; scale: (v: number | null) => string }) {
  const [compare, choose] = useState("Target");
  const refs = [
    { label: "Target", value: metric.target_value },
    { label: "Baseline", value: metric.baseline_value },
    { label: "Previous", value: metric.measurement_status === "live" ? metric.previous_value : undefined },
  ].filter(
    (item): item is { label: string; value: number } =>
      item.value != null && Number.isFinite(Number(item.value)),
  );
  const reference = refs.find((item) => item.label === compare) ?? refs[0];
  const current = metric.current_value;
  if (current == null || metric.measurement_status === "insufficient_data") {
    return (
      <div className="ps-north-value">
        <small>Not enough data</small>
        {reference && (
          <small>
            {reference.label} {scale(reference.value)}
          </small>
        )}
      </div>
    );
  }
  if (!reference) return <b>{scale(current)}</b>;
  const difference = current - reference.value;
  const gap =
    reference.label === "Previous" && metric.period_delta_pct != null
      ? num(Math.abs(metric.period_delta_pct)) + "%"
      : metric.unit === "percent"
        ? num(Math.abs(difference)) + " pts"
        : scale(Math.abs(difference));
  return (
    <div className="ps-north-value">
      <div className="ps-north-delta" aria-live="polite" aria-atomic="true">
        <b>{scale(current)}</b>
        <small>
          {difference === 0 ? "At " : gap + (difference > 0 ? " above " : " below ")}
          {reference.label.toLowerCase()}
        </small>
        <ReadingScale current={current} reference={reference.value} domain={refs.map(({ value }) => value)} />
      </div>
      <div
        className="ps-north-refs"
        role="group"
        aria-label="Compare current value with"
        onKeyDown={(event) => stepReading(event, "horizontal", (index) => choose(refs[index]!.label))}
      >
        {refs.map(({ label, value }) => (
          <button
            key={label}
            type="button"
            aria-pressed={label === reference.label}
            tabIndex={label === reference.label ? 0 : -1}
            onClick={() => choose(label)}
          >
            {label} <strong>{scale(value)}</strong>
          </button>
        ))}
      </div>
    </div>
  );
}

function BranchGuide({
  graph,
  selected,
  preview,
  inspect,
  choose,
}: {
  graph: Graph;
  selected: string | null;
  preview?: string;
  inspect: (id?: string) => void;
  choose: (id: string | null) => void;
}) {
  // Compare peers with a reading. Nested opportunities can refer to
  // the same customer accounts, so never sum their revenue.
  const ranked = useMemo(
    () =>
      graph.nodes
        .flatMap((node) => {
          const amount = node.arr_at_risk_usd ?? node.evidence_summary?.affected_arr_usd;
          return node.node_kind === "opportunity" &&
            amount != null &&
            Number.isFinite(Number(amount)) &&
            Number(amount) >= 0
            ? [{ node, amount: Number(amount) }]
            : [];
        })
        .sort((a, b) => b.amount - a.amount),
    [graph],
  );
  const maximum = ranked[0]?.amount;
  const items = ranked.slice(0, 7);
  const pinned = items.find(({ node }) => node.id === selected);
  const current = items.find(({ node }) => node.id === preview) ?? pinned ?? items[0];
  if (!current || !maximum || items.length < 2 || (selected && !pinned)) return null;
  return (
    <div className="ps-branch-guide">
      <div
        className="ps-branch-marks"
        role="group"
        aria-label={"Revenue at risk by opportunity" + (items.length < ranked.length ? " · top seven" : "")}
        onKeyDown={(event) => stepReading(event, "horizontal")}
      >
        {items.map(({ node, amount }) => (
          <button
            type="button"
            key={node.id}
            aria-label={node.title + ", " + money(amount) + " at risk"}
            aria-pressed={node.id === selected}
            title={node.id === selected ? "Show all paths" : node.title + " · " + money(amount) + " at risk"}
            data-preview={current.node.id === node.id}
            tabIndex={current.node.id === node.id ? 0 : -1}
            onFocus={() => inspect(node.id)}
            onBlur={() => inspect(undefined)}
            onPointerEnter={(event) => {
              if (event.pointerType === "mouse") inspect(node.id);
            }}
            onPointerLeave={() => inspect(undefined)}
            onClick={() => choose(node.id === selected ? null : node.id)}
          >
            <i style={{ height: (100 * amount) / maximum + "%" }} />
          </button>
        ))}
      </div>
      <button
        type="button"
        className="ps-branch-open"
        title={current.node.id === selected ? "Show all paths" : "Focus on " + current.node.title}
        onClick={() => choose(current.node.id === selected ? null : current.node.id)}
      >
        <span>
          <small>
            <PlanningReading value={money(current.amount)} /> at risk
          </small>
          <strong>{current.node.title}</strong>
        </span>
        {current.node.id === selected ? (
          <XIcon size={15} aria-label="Clear path" />
        ) : (
          <ArrowUpRight size={15} aria-label="Focus path" />
        )}
      </button>
    </div>
  );
}

function OpportunityTree() {
  const { go, params, setParams, ask, session, openGuide } = useApp();
  const { writable, reason } = usePlanningAccess();
  const small = useMedia("(max-width:895px)");
  const mode = params.get("canvasMode") || (small ? "outline" : "graph");
  const graphQ = useData<Graph>("/v1/ost/graph?include_metrics=true");
  const betsQ = useData<Bet[]>("/v1/bets");
  const surfacesQ = useData<Surface[]>("/v1/surfaces");
  const windowed = params.has("from") || params.has("to");
  const metricsQ = useData<Metric[]>("/v1/north-star" + (windowed ? "?" + interval(params) : ""));
  const metrics = metricsQ.data ?? [];
  const metric =
    metrics.find((m) => m.id === params.get("metric")) ?? metrics.find((m) => m.is_primary) ?? metrics[0];
  const graph = graphQ.data ?? emptyGraph;
  const surface = surfaceFilter(params, surfacesQ.data);
  const outcome = params.get("outcomeId");
  const filtered = useMemo(() => {
    if (!surface && !outcome) return graph;
    const index = indexGraph(graph);
    const branch = outcome ? index.lineage(outcome) : null;
    const keep = new Set<string>();
    const include = (id: string) => {
      if (keep.has(id) || (branch && !branch.has(id))) return;
      keep.add(id);
      for (const parent of index.parents.get(id) ?? []) include(parent);
    };
    for (const n of graph.nodes)
      if (!surface || n.surface_id === surface || n.surface_ids?.includes(surface)) include(n.id);
    return {
      nodes: graph.nodes.filter((n) => keep.has(n.id)),
      edges: graph.edges.filter((e) => keep.has(e.source_node_id) && keep.has(e.target_node_id)),
    };
  }, [surface, outcome, graph]);
  const id = params.get("drawer")?.match(/^node:(.+)$/)?.[1] || params.get("ostNode");
  const selected = graph.nodes.find((n) => n.id === id);
  const [collapsed, collapse] = useState(new Set<string>());
  const [preview, inspect] = useState<string>();
  const chooseBranch = (id: string | null) => {
    collapse(new Set());
    inspect(undefined);
    setParams({ outcomeId: id, vp: null, ostNode: null, drawer: null });
  };
  const toggle = useCallback(
    (id: string) =>
      collapse((set) => {
        const v = new Set(set);
        if (v.has(id)) v.delete(id);
        else v.add(id);
        return v;
      }),
    [],
  );
  const [form, show] = useState<{ node?: TreeNode; parent?: string }>();
  const formDependency = [graphQ, surfacesQ, metricsQ].find(
    (query) => !query.data && (query.loading || query.error),
  );
  const [editMetric, setMetric] = useState<{ item?: Metric }>();
  const [erase, setErase] = useState<{ kind: "nodes" | "edges"; id: string }>();
  const diff = useDiffs(graphQ.reload);
  const change = selected && diff.byTarget.get(selected.id);
  const linked = useMemo(() => {
    if (!selected) return [];
    const graphIndex = indexGraph(graph);
    return graph.edges.flatMap((e) => {
      const parent = e.target_node_id === selected.id;
      if (!parent && e.source_node_id !== selected.id) return [];
      const node = graphIndex.byId.get(parent ? e.source_node_id : e.target_node_id);
      return node ? [{ node, id: e.id, parent }] : [];
    });
  }, [selected, graph]);
  const task = useTask();
  const open = (n: TreeNode) => setParams({ drawer: "node:" + n.id, ostNode: n.id, tab: "overview" });
  const modeSwitch = () => setParams({ canvasMode: mode === "graph" ? "outline" : "graph" });
  useShortcuts({
    n: () => {
      if (writable) show({});
    },
    O: modeSwitch,
  });
  const scale = (v: number | null) =>
    v == null
      ? "—"
      : metric?.unit === "usd"
        ? money(v)
        : num(Number(v)) + (metric?.unit === "percent" ? "%" : metric?.unit === "ms" ? " ms" : "");
  const tab = params.get("tab") || "overview";
  const relatedBets = (betsQ.data ?? []).filter((b) => b.opportunity_node_id === selected?.id);
  const surfaceRow = surfacesQ.data?.find(
    (s) => s.id === (selected?.surface_id ?? selected?.surface_ids?.[0]),
  );
  const hasEvidence = !!(
    selected?.linked_issue_ids?.length ||
    selected?.issue_count ||
    selected?.evidence_summary?.unique_accounts ||
    selected?.arr_at_risk_usd ||
    selected?.evidence_summary?.affected_arr_usd ||
    selected?.evidence_summary?.confidence_score
  );
  useInsight(
    tab === "evidence" &&
      selected &&
      ["opportunity", "sub_opportunity"].includes(selected.node_kind) &&
      !hasEvidence &&
      !graphQ.error &&
      !form &&
      !erase
      ? {
          id: "strategy-evidence-gap",
          helper: "bloom",
          priority: 2,
          drawer: params.has("drawer"),
          message: "No customer feedback is linked yet. Which assumption should we test first?",
          question:
            "What assumption about this opportunity should I test first? Give me a neutral interview question and one answer that would challenge the idea.",
        }
      : null,
  );
  const resetTree = () =>
    setParams({
      surfaceId: null,
      outcomeId: null,
      q: null,
      pin: withoutPins(params, "surface"),
      vp: null,
      ostNode: null,
      drawer: null,
      tab: null,
    });
  return (
    <section className="ps ps-page ps-strategy">
      <StrategyHead
        title="Strategy"
        active="ost"
        actions={
          <>
            <Segments
              label="Tree view"
              items={{ graph: "Canvas", outline: "Outline" }}
              active={mode}
              change={(canvasMode) => setParams({ canvasMode })}
            />
            <Button
              size="sm"
              finish="graphite"
              leadingIcon={<Plus />}
              disabled={!writable}
              title={reason}
              onClick={() => show({})}
            >
              Add node
            </Button>
          </>
        }
      />
      {!surface && (
        <BranchGuide
          graph={graph}
          selected={outcome}
          preview={preview}
          inspect={inspect}
          choose={chooseBranch}
        />
      )}
      <div className="ps-split ps-tree-options">
        <div className="ps-line ps-north-star">
          <span className="ps-row">
            <Target />
            <strong>North Star</strong>
          </span>
          {metricsQ.loading && <Skeleton width={230} height={32} />}
          {metricsQ.error && (
            <button className="btn" onClick={metricsQ.reload}>
              Metrics delayed · Retry
            </button>
          )}
          {metric && (
            <>
              <Select
                label="North Star metric"
                items={byName(metrics)}
                value={metric.id}
                change={(metric) => setParams({ metric })}
              />
              <MetricReading key={metric.id} metric={metric} scale={scale} />
              {windowed && metric.measurement_status === "stored" && <small>Saved value</small>}
              <IconButton
                finish="ghost"
                size="sm"
                aria-label="Edit metric"
                disabled={!writable}
                title={reason || "Edit metric"}
                onClick={() => setMetric({ item: metric })}
              >
                <Pencil />
              </IconButton>
            </>
          )}
          {!metric && !metricsQ.error && !metricsQ.loading ? (
            writable ? (
              <button className="btn" onClick={() => setMetric({})}>
                <Plus /> Add metric
              </button>
            ) : (
              <small>No metric selected</small>
            )
          ) : metric ? (
            <IconButton
              size="sm"
              finish="ghost"
              aria-label="Add metric"
              disabled={!writable}
              title={reason || "Add metric"}
              onClick={() => setMetric({})}
            >
              <Plus />
            </IconButton>
          ) : null}
        </div>
        {!!graph.nodes.length && (
          <div className="ps-line ps-tree-filters">
            <select
              className="field"
              aria-label="Filter tree by outcome or opportunity"
              title={
                graph.nodes.find((n) => n.id === outcome)?.title ?? "Follow one opportunity from goal to test"
              }
              value={outcome || ""}
              onChange={(e) => chooseBranch(e.currentTarget.value || null)}
            >
              <option value="">All paths</option>
              {(["desired_outcome", "opportunity", "sub_opportunity"] as const).map((kind) => {
                const nodes = graph.nodes.filter((n) => n.node_kind === kind);
                const label = {
                  desired_outcome: "Outcomes",
                  opportunity: "Opportunities",
                  sub_opportunity: "Sub-opportunities",
                }[kind];
                return nodes.length ? (
                  <optgroup key={kind} label={label}>
                    {nodes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.title}
                      </option>
                    ))}
                  </optgroup>
                ) : null;
              })}
            </select>
            <Select
              label="Filter tree by surface"
              value={surface}
              items={{ "": "All surfaces", ...byName(surfacesQ.data) }}
              change={(surfaceId) =>
                setParams({
                  surfaceId,
                  vp: null,
                  q: null,
                  ostNode: null,
                  drawer: null,
                  pin: withoutPins(params, "surface"),
                })
              }
            />
          </div>
        )}
      </div>
      {surfacesQ.error && (
        <div className="ps-notice ps-danger" role="alert">
          <span className="ps-grow">Surface names are unavailable. {surfacesQ.error}</span>
          <button className="btn" onClick={surfacesQ.reload}>
            Retry surfaces
          </button>
        </div>
      )}
      {graphQ.loading && mode === "graph" ? (
        <TreeSkeleton />
      ) : (
        <Load query={graphQ} rows={12}>
          {!graph.nodes.length ? (
            <Guidance
              helper="bloom"
              title="Start with a desired outcome"
              description={
                writable
                  ? "Name a change you want to see, like more teams finishing setup. Then add the customer problems that stand in the way."
                  : session.read_only
                    ? "This workspace is read-only. Outcomes and the customer problems behind them will appear here."
                    : "Ask a product lead or owner to add an outcome. You’ll be able to explore the related opportunities and customer feedback here."
              }
              action={
                writable ? (
                  <button className="btn primary" onClick={() => show({})}>
                    <Plus /> Add a desired outcome
                  </button>
                ) : (
                  <button className="btn" onClick={() => go("/signals", { mode: "clustered_issues" })}>
                    Explore customer issues
                  </button>
                )
              }
              secondary={
                writable ? (
                  <button
                    className="btn"
                    onClick={(e) =>
                      ask(
                        "Draft a starter opportunity tree from the issues with the strongest customer evidence. Which outcomes could we test?",
                        { draft: e.shiftKey, lens: "discovery_coach" },
                      )
                    }
                  >
                    Draft from customer issues
                  </button>
                ) : (
                  <button className="btn" onClick={openGuide}>
                    Workspace guide
                  </button>
                )
              }
            />
          ) : !filtered.nodes.length ? (
            <Guidance
              icon={GitBranch}
              title="No matching opportunities"
              description="This surface and path have no matches. Clear the filters to see the whole tree."
              action={
                <button className="btn" onClick={resetTree}>
                  Show all opportunities
                </button>
              }
            />
          ) : mode === "outline" ? (
            <Outline
              preview={preview}
              graph={filtered}
              collapsed={collapsed}
              toggle={toggle}
              open={open}
              selected={selected?.id}
              proposals={diff.byTarget}
            />
          ) : (
            <Tree
              preview={preview}
              key={surface + outcome}
              graph={filtered}
              metrics={metrics}
              bets={betsQ.data ?? []}
              selected={selected?.id || params.get("ostNode") || undefined}
              collapsed={collapsed}
              toggle={toggle}
              open={open}
              reload={graphQ.reload}
              proposals={diff.byTarget}
            />
          )}
        </Load>
      )}
      {id && !selected && graphQ.data && !graphQ.error && !graphQ.refreshing && (
        <Dialog
          drawer
          title="Node unavailable"
          close={() => setParams({ drawer: null, tab: null, ostNode: null })}
        >
          <Guidance
            compact
            icon={GitBranch}
            title="This node is missing"
            description="It may have been removed or belong to another workspace."
            action={
              <button className="btn" onClick={resetTree}>
                Back to tree
              </button>
            }
          />
        </Dialog>
      )}
      {selected && (
        <Dialog
          title={human(selected.node_kind)}
          drawer
          navigation={triage(
            indexGraph(filtered)
              .levels(collapsed)
              .map((row) => row.node),
            selected.id,
            open,
          )}
          close={() => setParams({ drawer: null, tab: null, ostNode: null })}
        >
          <div className="ps-strategy-record">
            <h2>{answerText(selected.title, human(selected.node_kind))}</h2>
            <div className="ps-line">
              <Status state={selected.status} />
              {surfaceRow?.name}
              <span className="ps-grow" />
              <button
                className="btn"
                disabled={!writable}
                title={reason}
                onClick={() => show({ node: selected })}
              >
                <Pencil />
                Edit
              </button>
              <button
                className="icon-btn"
                aria-label="Remove node"
                disabled={!writable}
                title={reason || "Remove node"}
                onClick={() => setErase({ kind: "nodes", id: selected.id })}
              >
                <Trash2 />
              </button>
            </div>
          </div>
          {change && <DiffChip mutation={change} onChange={diff.changed} />}
          <Tabs
            label="Node details"
            items={{ overview: "Overview", evidence: "Feedback", bets: "Bets", playbook: "Playbook" }}
            active={tab}
            change={(tab) => setParams({ tab })}
          />
          <div className="ps-stack ps-strategy-detail" key={selected.id + tab}>
            {tab === "playbook" ? (
              <Playbook entityType="opportunity_node" entityId={selected.id} />
            ) : tab === "bets" ? (
              <Load query={betsQ} rows={2}>
                {relatedBets.map((b) => (
                  <button
                    className="ps-choice"
                    key={b.id}
                    onClick={() => go("/bets", { drawer: "bet:" + b.id })}
                  >
                    <span className="ps-stack tight">
                      <strong>{answerText(b.title, "Open bet")}</strong>
                    </span>
                    <BetStatus state={b.status} />
                  </button>
                ))}
                {!relatedBets.length && (
                  <Guidance
                    compact
                    icon={ClipboardCheck}
                    title="No linked bets"
                    description={
                      writable && ["opportunity", "sub_opportunity"].includes(selected.node_kind)
                        ? "Use Promote to bet below to turn this opportunity into a draft with its title and surface already filled in."
                        : "Bets link to opportunities. Open the portfolio to see what the team has planned."
                    }
                    action={
                      <button className="btn" onClick={() => go("/bets")}>
                        View strategic bets
                      </button>
                    }
                  />
                )}
              </Load>
            ) : (
              <>
                {selected.description && <p>{answerText(selected.description)}</p>}
                {tab === "overview" && (
                  <div className="ps-strategy-next">
                    <strong>
                      {relatedBets.length
                        ? "Check what your team has committed to"
                        : hasEvidence
                          ? "Check the problem before choosing a solution"
                          : "Test the assumption with customers"}
                    </strong>
                    <p>
                      {relatedBets.length
                        ? "Compare the outcome you want with the targets in your linked bets."
                        : hasEvidence
                          ? "Look for the same problem across accounts and check what customers tried first."
                          : "Look for customers who mentioned this problem. Ask how they handle it today."}
                    </p>
                    <button
                      className="btn"
                      onClick={() => setParams({ tab: relatedBets.length ? "bets" : "evidence" })}
                    >
                      {relatedBets.length
                        ? "Review linked bets"
                        : hasEvidence
                          ? "Review feedback"
                          : "Find feedback"}
                      <ChevronRight aria-hidden />
                    </button>
                  </div>
                )}
                {hasEvidence && (
                  <Stats
                    items={[
                      ["Linked accounts", selected.evidence_summary?.unique_accounts ?? "—"],
                      [
                        "Annual revenue at risk",
                        selected.arr_at_risk_usd != null ||
                        selected.evidence_summary?.affected_arr_usd != null
                          ? money(
                              Number(selected.arr_at_risk_usd ?? selected.evidence_summary?.affected_arr_usd),
                            )
                          : "—",
                      ],
                      [
                        "Confidence",
                        selected.evidence_summary?.confidence_score != null
                          ? selected.evidence_summary.confidence_score + "%"
                          : "—",
                      ],
                    ]}
                  />
                )}
                {tab === "evidence" ? (
                  <>
                    {!hasEvidence && (
                      <p className="ps-muted">
                        No customer feedback is linked yet. Look for reports that support or challenge this
                        idea.
                      </p>
                    )}
                    {!!selected.linked_issue_ids?.length && <LinkedIssues ids={selected.linked_issue_ids} />}
                    <button
                      className="btn"
                      onClick={() =>
                        go("/signals", {
                          q: selected.linked_issue_ids?.length
                            ? "issue:[" + selected.linked_issue_ids.join(",") + "]"
                            : surfaceRow
                              ? "surface:" + surfaceRow.slug
                              : null,
                          mode: "raw_signals",
                        })
                      }
                    >
                      Explore {selected.linked_issue_ids?.length ? "linked" : surfaceRow?.name || "all"}{" "}
                      signals
                    </button>
                  </>
                ) : (
                  <>
                    <h3>Connections</h3>
                    {linked.length === 0 && (
                      <small>
                        {writable && children[selected.node_kind]
                          ? "Use the button below to add a related " +
                            human(children[selected.node_kind]![0]!).toLowerCase() +
                            "."
                          : "Nothing is connected to this item yet."}
                      </small>
                    )}
                    <div className="ps-related">
                      {linked.map(({ node, parent, id }) => (
                        <div key={id} className="ps-row">
                          <button className="ps-node-jump" onClick={() => open(node)}>
                            <span className="ps-row">
                              <span className="ps-bet-ref">{parent ? "Supports" : "Leads to"}</span>
                              <NodeKind kind={node.node_kind} />
                            </span>
                            <strong>{answerText(node.title, human(node.node_kind))}</strong>
                          </button>
                          <IconButton
                            size="sm"
                            finish="ghost"
                            aria-label={"Unlink " + node.title}
                            disabled={!writable}
                            title={reason || "Unlink " + node.title}
                            onClick={() => setErase({ kind: "edges", id })}
                          >
                            <XIcon />
                          </IconButton>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </>
            )}
          </div>
          <div className="ps-line ps-strategy-actions">
            {children[selected.node_kind] && (
              <button
                className="btn"
                disabled={!writable}
                title={reason}
                onClick={() => show({ parent: selected.id })}
              >
                <Plus />
                Add {human(children[selected.node_kind]![0]!).toLowerCase()}
              </button>
            )}
            {(selected.node_kind === "opportunity" || selected.node_kind === "sub_opportunity") && (
              <button
                className="btn"
                disabled={!writable}
                title={reason}
                onClick={() => go("/bets", { create: 1, ostNode: selected.id })}
              >
                <ClipboardCheck />
                Promote to bet
              </button>
            )}
            <button
              className="btn"
              onClick={(e) =>
                ask(
                  "Which assumption about “" +
                    selected.title +
                    "” should we test first, and how would we know we’re wrong?",
                  { draft: e.shiftKey, lens: "discovery_coach" },
                )
              }
            >
              <Lightbulb />
              What should we test?
            </button>
          </div>
        </Dialog>
      )}
      {form && formDependency && (
        <Dialog title={form.node ? "Edit node" : "Add to opportunity tree"} close={() => show(undefined)}>
          <Load query={formDependency} rows={4}>
            {null}
          </Load>
        </Dialog>
      )}
      {form && !formDependency && (
        <NodeForm
          item={form.node}
          parent={form.parent}
          graph={graph}
          surfaces={surfacesQ.data ?? []}
          metrics={metrics}
          close={() => show(undefined)}
          reload={(id) => {
            graphQ.reload();
            setParams({
              drawer: "node:" + id,
              ostNode: id,
              tab: "overview",
              surfaceId: null,
              ...(!form.node && !form.parent && !graph.nodes.length
                ? { outcomeId: null, q: null, pin: withoutPins(params, "surface") }
                : {}),
            });
          }}
        />
      )}
      {editMetric && (
        <MetricForm metric={editMetric.item} close={() => setMetric(undefined)} reload={metricsQ.reload} />
      )}
      {erase && (
        <Dialog
          title={erase.kind === "nodes" ? "Remove this node and its links?" : "Remove this link?"}
          close={() => setErase(undefined)}
        >
          <p>Other nodes and associated bets will remain in the workspace.</p>
          {task.error && (
            <p className="ps-critical" role="alert">
              {task.error}
            </p>
          )}
          <div className="ps-btns">
            <button className="btn" disabled={task.busy} onClick={() => setErase(undefined)}>
              Cancel
            </button>
            <button
              className="btn primary"
              disabled={task.busy}
              onClick={() =>
                task.run(async () => {
                  await api("/v1/ost/" + erase.kind + "/" + erase.id, undefined, "DELETE");
                  if (erase.kind === "nodes")
                    setParams({
                      drawer: null,
                      ostNode: null,
                      tab: null,
                      outcomeId: outcome === erase.id ? null : outcome,
                    });
                  setErase(undefined);
                  graphQ.reload();
                }, "Tree updated")
              }
            >
              {task.busy ? "Removing…" : "Remove"}
            </button>
          </div>
        </Dialog>
      )}
    </section>
  );
}
