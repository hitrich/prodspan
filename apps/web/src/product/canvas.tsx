"use client";
import "@xyflow/react/dist/style.css";
import { Divider, IconButton, KeyHint, Toolbar, Tooltip } from "@loreanai/chrome-ui";
import {
  Background,
  BaseEdge,
  getSmoothStepPath,
  Handle,
  MiniMap,
  type Node,
  type NodeProps,
  type EdgeProps,
  type Edge,
  Panel,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useNodesState,
  useReactFlow,
  useStore,
} from "@xyflow/react";
import {
  ArrowDownUp,
  ArrowRightLeft,
  ChevronRight,
  Focus,
  LayoutGrid,
  Map as MapIcon,
  Minus,
  Network,
  Users,
  Plus,
} from "lucide-react";
import ELK from "elkjs/lib/elk-api.js";
import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { allowLetters } from "../core/url";
import { api, money, num, useApp, useMedia } from "../shared";
import { indexGraph, type Bet, type Graph, type Metric, type TreeNode } from "./graph";
import { human, Select, Status, useShortcuts } from "./ui";
import { ReadingScale } from "./strategy-reading";
import { DiffChip, type Mutation } from "./inbox";
import { BetStatus, DurationLabel, ForecastRail, NodeKind, Risks, usePlanningAccess } from "./strategy-data";

type Coord = { x: number; y: number };
type PositionMap = Record<string, Coord>;
type CardNode = Node<
  {
    node: TreeNode;
    horizontal: boolean;
    collapsed: boolean;
    children: number;
    overlay: string;
    metric?: Metric;
    bet?: Bet;
    change?: Mutation;
    onCollapse: () => void;
  },
  "product"
>;
type Props = {
  graph: Graph;
  preview?: string;
  metrics: Metric[];
  bets: Bet[];
  reload: () => void;
  selected?: string;
  open: (n: TreeNode) => void;
  proposals: Map<string, Mutation>;
  collapsed: Set<string>;
  toggle: (id: string) => void;
};
function color(n: TreeNode) {
  if (n.node_kind === "desired_outcome") return "var(--accent-graphic)";
  if (n.status === "invalidated") return "var(--status-critical-icon)";
  if (n.status === "validated") return "var(--status-verified-win-icon)";
  if (n.node_kind.includes("opportunity") && !n.evidence_summary?.unique_accounts)
    return "var(--status-regression-icon)";
  if (n.node_kind.includes("opportunity")) return "var(--chart-2)";
  return n.node_kind === "solution" ? "var(--chart-6)" : "var(--chart-4)";
}
function fmt(n: number | string | undefined | null, unit?: string) {
  return n == null
    ? "—"
    : unit === "usd"
      ? money(Number(n))
      : num(Number(n)) + (unit === "percent" ? "%" : unit === "ms" ? " ms" : "");
}
const NodeCard = memo(function NodeCard({ data }: NodeProps<CardNode>) {
  const level = useStore((state) =>
    state.transform[2] < 0.55 ? "small" : state.transform[2] < 0.73 ? "medium" : "full",
  );
  const { node: n, metric, bet, overlay, change } = data;
  const arr = n.arr_at_risk_usd ?? n.evidence_summary?.affected_arr_usd;
  const accounts = n.evidence_summary?.unique_accounts;
  const compact = level === "small";
  const outcome = n.node_kind === "desired_outcome";
  const experiment = n.node_kind === "assumption_test";
  return (
    <div className={"ps-node " + level} data-kind={n.node_kind} data-proposal={change ? "true" : undefined}>
      <Handle type="target" position={data.horizontal ? Position.Left : Position.Top} />
      <div className="ps-node-head">
        <NodeKind kind={n.node_kind} />
        {data.children > 0 ? (
          <button
            type="button"
            className="nodrag ps-node-toggler"
            aria-label={
              (data.collapsed ? "Expand " : "Collapse ") +
              data.children +
              (data.children === 1 ? " child of " : " children of ") +
              n.title
            }
            aria-expanded={!data.collapsed}
            onClick={(e) => {
              e.stopPropagation();
              data.onCollapse();
            }}
          >
            {data.children}
            <ChevronRight size={14} />
          </button>
        ) : (
          !compact && <Status state={n.status} />
        )}
      </div>
      <strong title={n.title}>{n.title}</strong>
      {!compact && (change || overlay !== "none") && (
        <div className="ps-split ps-node-meta" key={change?.id || overlay}>
          {change ? (
            <div className="nodrag ps-node-diff">
              <DiffChip mutation={change} />
            </div>
          ) : outcome && metric ? (
            <>
              <b>{fmt(metric.current_value, metric.unit)}</b>
              {metric.current_value != null && metric.target_value != null && (
                <ReadingScale
                  current={metric.current_value}
                  reference={metric.target_value}
                  domain={[metric.baseline_value]}
                />
              )}
              <span>Target {fmt(metric.target_value, metric.unit)}</span>
            </>
          ) : overlay === "duration" && bet ? (
            bet.duration_p50_days && bet.duration_p90_days ? (
              <>
                <DurationLabel median={bet.duration_p50_days} outer={bet.duration_p90_days} />
                <ForecastRail
                  median={bet.duration_p50_days}
                  outer={bet.duration_p90_days}
                  maximum={bet.duration_p90_days}
                />
              </>
            ) : (
              <span>Awaiting forecast</span>
            )
          ) : overlay === "risks" && bet ? (
            <>
              <Risks bet={bet} />
              <Status state={bet.lno_category} />
            </>
          ) : overlay !== "evidence" && bet ? (
            <>
              <b>
                <span
                  className="ps-confidence-dot"
                  style={{ "--confidence": bet.confidence_score + "%" } as React.CSSProperties}
                  aria-hidden
                />
                {bet.confidence_score}% confidence
              </b>
              <BetStatus state={bet.status} />
            </>
          ) : overlay !== "evidence" && experiment && n.evidence_summary?.confidence_score != null ? (
            <>
              <b>
                <span
                  className="ps-confidence-dot"
                  style={{ "--confidence": n.evidence_summary.confidence_score + "%" } as React.CSSProperties}
                  aria-hidden
                />
                {n.evidence_summary.confidence_score}% confidence
              </b>
              <span>
                <Users size={13} /> {accounts ?? "—"}
              </span>
            </>
          ) : (
            <>
              <b>{arr == null ? "Revenue unknown" : money(Number(arr)) + " at risk"}</b>
              <span className={accounts === 0 ? "ps-no-evidence" : undefined}>
                {accounts === 0
                  ? "No reports"
                  : (accounts ?? "—") + (accounts === 1 ? " account" : " accounts")}
              </span>
            </>
          )}
        </div>
      )}
      <Handle type="source" position={data.horizontal ? Position.Right : Position.Bottom} />
    </div>
  );
});

function RouteSignal({ path, delay }: { path: string; delay: number }) {
  const movement = useRef<SVGAnimateMotionElement>(null);
  useEffect(() => {
    movement.current?.beginElementAt?.(delay / 1000);
  }, [delay]);
  return (
    <circle
      r={3.5}
      className="ps-route-signal"
      style={{ animationDelay: delay + "ms" }}
      fill="var(--accent-graphic)"
      pointerEvents="none"
      aria-hidden="true"
    >
      <animateMotion ref={movement} path={path} begin="indefinite" dur="0.26s" fill="freeze" />
    </circle>
  );
}

function Connector({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  style,
  data,
}: EdgeProps) {
  const [path] = getSmoothStepPath({
    sourceX,
    sourceY,
    targetX,
    targetY,
    sourcePosition,
    targetPosition,
    borderRadius: 7,
  });
  return (
    <>
      <BaseEdge id={id} path={path} style={style} />
      {typeof data?.delay === "number" && (
        <RouteSignal key={String(data.trace)} path={path} delay={data.delay} />
      )}
    </>
  );
}
function Tool({
  label,
  shortcut,
  action,
  disabled,
  pressed,
  children,
}: {
  label: string;
  shortcut?: string;
  action: () => void;
  disabled?: boolean;
  pressed?: boolean;
  children: ReactNode;
}) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>
        <IconButton
          size="sm"
          finish="ghost"
          aria-label={label}
          disabled={disabled}
          onClick={action}
          aria-pressed={pressed}
        >
          {children}
        </IconButton>
      </Tooltip.Trigger>
      <Tooltip.Content side="top" className="ps-strategy-tip">
        {label}
        {shortcut && allowLetters() && <KeyHint keys={[shortcut]} />}
      </Tooltip.Content>
    </Tooltip.Root>
  );
}

const nodeTypes = { product: NodeCard };
const edgeTypes = { line: Connector };
function readViewport(v: string | null) {
  if (!v || !/^[-\d]+,[-\d]+,[\d.]+$/.test(v)) return null;
  const [x = 0, y = 0, zoom = 1] = v.split(",").map(Number);
  return Number.isFinite(x + y + zoom) && zoom >= 0.15 && zoom <= 2 ? { x, y, zoom } : null;
}
function Workspace({
  graph,
  bets,
  metrics,
  selected,
  preview,
  reload,
  open,
  collapsed,
  toggle,
  proposals,
}: Props) {
  const { ask, params, setParams, toast } = useApp();
  const { writable } = usePlanningAccess();
  const flow = useReactFlow<CardNode>();
  const [nodes, setNodes, onNodesChange] = useNodesState<CardNode>([]);
  const [level, setLevel] = useState(() => readViewport(params.get("vp"))?.zoom ?? 1);
  const desktop = useMedia("(min-width:1024px)");
  const canvas = useRef<HTMLDivElement>(null);
  const reduced = useMedia("(prefers-reduced-motion:reduce)");
  const mini = useMedia("(min-width:1440px)");
  const hoverEnabled = useMedia("(hover: hover)");
  const [map, showMap] = useState<boolean>();
  const [hover, focus] = useState("");
  const [keyboardFocus, setKeyboardFocus] = useState("");
  const manualMove = useRef(false);
  const [auto, setAuto] = useState<PositionMap>({});
  const [revision, layout] = useState(0);
  const [moving, setMoving] = useState(false);
  const [saving, setSaving] = useState(false);
  const origin = useRef<Coord | undefined>(undefined);
  const moved = useRef<PositionMap>({});
  const viewTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const focusTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const initial = useRef(readViewport(params.get("vp")));
  const horizontal = params.get("layout") !== "tb";
  const overlay = params.get("overlay") || "metrics";
  const width = params.get("density") === "brief" ? 304 : 292;
  const index = useMemo(() => indexGraph(graph), [graph]);
  const tree = useMemo(() => index.levels(collapsed), [index, collapsed]);
  const subject = hover || keyboardFocus || preview || selected || "";
  const active = useMemo(() => (index.byId.has(subject) ? index.lineage(subject) : null), [index, subject]);
  const duration = reduced ? 0 : 220;
  const measure = useCallback(
    (animated = true) => {
      // Fit stays available as the full overview. On a narrow canvas, start at a
      // legible root and leave a glimpse of its children to invite panning.
      const pane = canvas.current;
      const root = tree[0] && flow.getNode(tree[0].node.id);
      if (!animated && pane && pane.clientWidth < 760 && root && !selected) {
        const zoom = Math.min(0.9, (pane.clientWidth - 54) / width);
        void flow.setViewport({
          x: 14 - root.position.x * zoom,
          y: Math.max(14, (pane.clientHeight - 84 - 120 * zoom) / 2) - root.position.y * zoom,
          zoom,
        });
        return;
      }
      void flow.fitView({
        padding: { top: "15px", right: "18px", bottom: "66px", left: "18px" },
        minZoom: 0.15,
        maxZoom: 1,
        duration: animated ? duration : 0,
      });
    },
    [flow, duration, tree, width, selected],
  );
  useEffect(
    () => () => {
      clearTimeout(viewTimer.current);
      clearTimeout(focusTimer.current);
    },
    [],
  );
  useEffect(() => {
    if (
      !revision &&
      horizontal &&
      graph.nodes.every(
        (n) =>
          n.canvas_position && Number.isFinite(n.canvas_position.x) && Number.isFinite(n.canvas_position.y),
      ) &&
      new Set(graph.nodes.map((n) => JSON.stringify(n.canvas_position))).size === graph.nodes.length
    )
      return;
    setMoving(true);
    const job = new Worker(new URL("./layout.worker.ts", import.meta.url));
    const elk = new ELK({ workerFactory: () => job });
    let cancelled = false;
    const stop = () => {
      cancelled = true;
      job.terminate();
    };
    const fail = () => {
      if (!cancelled) {
        stop();
        toast("Automatic layout unavailable. Try the outline view.");
        setMoving(false);
      }
    };
    job.addEventListener("error", fail);
    void elk
      .layout({
        id: "strategy",
        layoutOptions: {
          "elk.algorithm": "layered",
          "elk.direction": horizontal ? "RIGHT" : "DOWN",
          "elk.spacing.nodeNode": "22",
          "elk.layered.spacing.nodeNodeBetweenLayers": "54",
          "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
        },
        children: graph.nodes.map(({ id }) => ({ id, width, height: 120 })),
        edges: graph.edges.map(({ id, source_node_id, target_node_id }) => ({
          id,
          sources: [source_node_id],
          targets: [target_node_id],
        })),
      })
      .then((result) => {
        if (cancelled) return;
        moved.current = {};
        setAuto(Object.fromEntries((result.children ?? []).map((n) => [n.id, { x: n.x ?? 0, y: n.y ?? 0 }])));
        stop();
        setMoving(false);
      })
      .catch(fail);
    return stop;
  }, [graph, horizontal, width, revision, toast]);
  const fallback = useMemo(() => {
    const levels = new Map<number, number>();
    const out: PositionMap = {};
    for (const { node: n, depth } of tree) {
      const col = levels.get(depth) ?? 0;
      const a = (depth - 1) * (horizontal ? width + 56 : 178);
      const b = col * (horizontal ? 146 : width + 28);
      out[n.id] = horizontal ? { x: a, y: b } : { x: b, y: a };
      levels.set(depth, col + 1);
    }
    return out;
  }, [tree, horizontal, width]);
  useEffect(() => {
    const metricById = new Map(metrics.map((m) => [m.id, m]));
    const betByNode = new Map<string, Bet>();
    for (const b of bets)
      if (b.opportunity_node_id && !betByNode.has(b.opportunity_node_id))
        betByNode.set(b.opportunity_node_id, b);
    const arranged = tree.map(({ node: n }): CardNode => {
      const m = n.north_star_metric_id ? metricById.get(n.north_star_metric_id) : undefined;
      const bet = betByNode.get(n.id);
      const point = n.canvas_position;
      const saved = point && Number.isFinite(point.x) && Number.isFinite(point.y) ? point : undefined;
      return {
        id: n.id,
        type: "product",
        ariaLabel: human(n.node_kind) + ". " + n.title + ". " + human(n.status),
        position: moved.current[n.id] ?? auto[n.id] ?? saved ?? fallback[n.id] ?? { x: 0, y: 0 },
        width,
        height: 120,
        data: {
          node: n,
          horizontal,
          metric: m,
          overlay,
          bet,
          change:
            proposals.get(n.id) ??
            (bet ? proposals.get(bet.id) : undefined) ??
            (n.node_kind === "desired_outcome" && m ? proposals.get(m.id) : undefined),
          collapsed: collapsed.has(n.id),
          children: index.children.get(n.id)?.length ?? 0,
          onCollapse: () => toggle(n.id),
        },
      };
    });
    setNodes(arranged);
  }, [
    metrics,
    bets,
    auto,
    width,
    horizontal,
    fallback,
    tree,
    overlay,
    collapsed,
    index,
    proposals,
    toggle,
    setNodes,
  ]);
  const visibleNodes = useMemo(
    () =>
      nodes.map((n) => ({
        ...n,
        className: n.id === subject ? "ps-focus" : active?.has(n.id) ? "ps-lineage" : "",
      })),
    [active, nodes, subject],
  );
  const edges = useMemo(() => {
    const depths = new Map(tree.map(({ node, depth }) => [node.id, depth]));
    return graph.edges
      .filter((e) => depths.has(e.source_node_id) && depths.has(e.target_node_id))
      .map((e): Edge => {
        const selected = active?.has(e.source_node_id) && active.has(e.target_node_id);
        const target = index.byId.get(e.target_node_id);
        const pending = target?.node_kind.includes("opportunity")
          ? !target.evidence_summary?.unique_accounts
          : target?.node_kind === "assumption_test" && target.status === "active";
        return {
          id: e.id,
          type: "line",
          source: e.source_node_id,
          target: e.target_node_id,
          className: selected ? "ps-route-on" : "",
          // Read the branch from root to leaf, with a bounded sweep on deep trees.
          data:
            selected && !reduced && active && active.size <= 32
              ? { trace: subject, delay: Math.min(3, depths.get(e.source_node_id)! - 1) * 105 }
              : undefined,
          style: { strokeDasharray: pending ? "4 3" : "none" },
        };
      });
  }, [graph, tree, index, active, reduced, subject]);
  const fitted = useRef<PositionMap | null>(null);
  useEffect(() => {
    // Fit only after XYFlow has received the new ELK coordinates, including in reduced motion.
    if (fitted.current === auto || !nodes.length || (!revision && initial.current)) return;
    if (!nodes.every((n) => auto[n.id]?.x === n.position.x && auto[n.id]?.y === n.position.y)) return;
    const token = requestAnimationFrame(() => {
      fitted.current = auto;
      measure(!!revision);
    });
    return () => cancelAnimationFrame(token);
  }, [auto, nodes, measure, revision]);
  const positioned = useRef("");
  useEffect(() => {
    if (!nodes.length) return;
    const key = selected || "initial";
    if (positioned.current === key) return;
    const point = nodes.find((n) => n.id === selected)?.position;
    if (point) {
      // On desktop the inspector overlays the graph. Keep the selected node in the exposed area.
      const room = Math.max(0, (canvas.current?.clientWidth ?? 0) - width - 32);
      const inset = desktop ? Math.min(640, room) : 0;
      void flow.setCenter(point.x + (width + inset) / 2, point.y + 60, { zoom: 1, duration });
    } else if (!positioned.current && !initial.current) measure(false);
    positioned.current = key;
  }, [nodes, selected, flow, width, duration, desktop, measure]);
  const zoomIn = () => {
    if (level >= 2) return;
    manualMove.current = true;
    void flow.zoomIn({ duration });
  };
  const zoomOut = () => {
    if (level <= 0.15) return;
    manualMove.current = true;
    void flow.zoomOut({ duration });
  };
  const fit = () => {
    manualMove.current = true;
    measure();
  };
  const arrange = (rotate = false) => {
    if (moving || saving) return;
    clearTimeout(viewTimer.current);
    clearTimeout(focusTimer.current);
    manualMove.current = false;
    initial.current = null;
    layout((n) => n + 1);
    setParams(rotate ? { layout: horizontal ? "tb" : "lr", vp: null } : { vp: null });
  };
  useShortcuts({
    "+": zoomIn,
    "-": zoomOut,
    "=": zoomIn,
    "0": fit,
    l: () => arrange(),
  });
  function keyboard(e: React.KeyboardEvent<HTMLDivElement>) {
    const item = (e.target as HTMLElement).closest<HTMLElement>(".react-flow__node");
    if (e.nativeEvent.isComposing || (e.key.length === 1 && e.key !== " " && !allowLetters())) return;
    if (!item || e.target !== item || e.altKey || e.metaKey || e.ctrlKey) return;
    const id = item.dataset.id || "";
    const node = index.byId.get(id);
    if (!node) return;
    const parent = index.parents.get(id)?.[0],
      siblings = parent
        ? index.children.get(parent)
        : graph.nodes.filter((n) => !index.parents.has(n.id)).map((n) => n.id);
    const i = siblings?.indexOf(id) ?? 0;
    const next = index.children.get(id)?.[0];
    const towardChild = horizontal ? "ArrowRight" : "ArrowDown";
    const target = (
      {
        [horizontal ? "ArrowLeft" : "ArrowUp"]: parent,
        [towardChild]: next,
        [horizontal ? "ArrowUp" : "ArrowLeft"]: siblings?.[i - 1],
        [horizontal ? "ArrowDown" : "ArrowRight"]: siblings?.[i + 1],
      } as Record<string, string | undefined>
    )[e.key];
    if (e.key === towardChild && collapsed.has(id)) {
      e.preventDefault();
      e.stopPropagation();
      toggle(id);
      return;
    }
    if (target) {
      const point = flow.getNode(target)?.position;
      if (!point) return;
      void flow.setCenter(point.x + width / 2, point.y + 60, {
        zoom: Math.max(flow.getZoom(), 0.8),
        duration,
      });
      const root = e.currentTarget;
      clearTimeout(focusTimer.current);
      focusTimer.current = setTimeout(() => {
        if (document.activeElement !== item && document.activeElement !== document.body) return;
        root
          .querySelector<HTMLElement>('.react-flow__node[data-id="' + CSS.escape(target) + '"]')
          ?.focus({ preventScroll: true });
      }, duration + 50);
    } else if (e.key === "Enter" || e.key === "o") open(node);
    else if (e.key === " " && next) toggle(id);
    else if (e.key.toLowerCase() === "e") {
      setParams({ ostNode: node.id });
      ask("What do we still need to learn about " + node.title + "?", {
        lens: "discovery_coach",
        draft: e.shiftKey,
      });
    } else return;
    e.stopPropagation();
    e.preventDefault();
  }
  return (
    <div
      ref={canvas}
      className="ps-flow ps-strategy-canvas"
      data-focus-lineage={active ? "true" : undefined}
      data-editable={writable}
      onKeyDownCapture={keyboard}
      onFocusCapture={(e) => {
        const n = (e.target as HTMLElement).closest<HTMLElement>(".react-flow__node");
        setKeyboardFocus(n && (e.target as HTMLElement).matches(":focus-visible") ? n.dataset.id || "" : "");
      }}
      onBlurCapture={() => setKeyboardFocus("")}
    >
      <ReactFlow<CardNode>
        nodes={visibleNodes}
        edges={edges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        nodesDraggable={writable && !moving && !saving}
        nodesConnectable={writable && !moving && !saving}
        multiSelectionKeyCode={null}
        selectionKeyCode={null}
        onNodesChange={onNodesChange}
        onNodeClick={(_, n) => open(n.data.node)}
        onNodeMouseEnter={(_, n) => {
          if (hoverEnabled) focus(n.id);
        }}
        onNodeMouseLeave={() => focus("")}
        onNodeDragStart={(_, n) => {
          origin.current = { ...n.position };
        }}
        onNodeDragStop={(_, n) => {
          const prev = origin.current;
          origin.current = undefined;
          const p = { x: Math.round(n.position.x), y: Math.round(n.position.y) };
          moved.current[n.id] = p;
          setSaving(true);
          void api("/v1/ost/nodes/" + n.id, { position: p }, "PATCH")
            .catch((e) => {
              if (prev && moved.current[n.id] === p) {
                moved.current[n.id] = prev;
                setNodes((current) =>
                  current.map((node) => (node.id === n.id ? { ...node, position: prev } : node)),
                );
              }
              toast(e.message);
              reload();
            })
            .finally(() => setSaving(false));
        }}
        isValidConnection={(c) => index.canParent(c.source, c.target) && index.canConnect(c.source, c.target)}
        onConnect={(c) => {
          void api("/v1/ost/edges", { source_node_id: c.source, target_node_id: c.target })
            .then(() => reload())
            .catch((e) => toast(e.message));
        }}
        onMoveEnd={(event, v) => {
          setLevel(v.zoom);
          if (!event && !manualMove.current) return;
          manualMove.current = false;
          clearTimeout(viewTimer.current);
          viewTimer.current = setTimeout(
            () => setParams({ vp: [Math.round(v.x), Math.round(v.y), v.zoom.toFixed(3)].join(",") }),
            400,
          );
        }}
        onlyRenderVisibleElements
        minZoom={0.15}
        maxZoom={2}
        defaultViewport={initial.current ?? undefined}
        disableKeyboardA11y
        deleteKeyCode={null}
        nodesFocusable
        edgesFocusable={false}
      >
        <Background id="strategy-dot" color="var(--border-default)" gap={26} size={1.25} />
        <Panel position="bottom-left" className="ps-canvas-dock">
          <Tooltip.Provider delayDuration={300}>
            <Toolbar label="Tree navigation">
              <Tool label="Zoom out" shortcut="−" action={zoomOut} disabled={level <= 0.15}>
                <Minus />
              </Tool>
              <button
                type="button"
                className="ps-num ps-zoom-reset"
                aria-label={"Reset zoom to 100%, currently " + Math.round(level * 100) + "%"}
                title="Reset zoom to 100%"
                onClick={() => {
                  if (flow.getZoom() === 1) return;
                  manualMove.current = true;
                  void flow.zoomTo(1, { duration });
                }}
              >
                {Math.round(level * 100)}%
              </button>
              <Tool label="Zoom in" shortcut="+" action={zoomIn} disabled={level >= 2}>
                <Plus />
              </Tool>
              <Divider orientation="vertical" />
              <Tool label="Fit tree" shortcut="0" action={fit}>
                <Focus />
              </Tool>
              <Tool
                label="Auto-arrange nodes"
                shortcut="L"
                disabled={moving || saving}
                action={() => arrange()}
              >
                <LayoutGrid />
              </Tool>
              <Tool label="Change tree orientation" disabled={moving || saving} action={() => arrange(true)}>
                {horizontal ? <ArrowRightLeft /> : <ArrowDownUp />}
              </Tool>
              <Tool label="Toggle minimap" pressed={map ?? mini} action={() => showMap(!(map ?? mini))}>
                <MapIcon />
              </Tool>
            </Toolbar>
          </Tooltip.Provider>
          <Select
            label="Node overlay"
            items={{
              metrics: "Metrics",
              evidence: "Customer reports",
              risks: "Risks",
              duration: "Duration",
              none: "No overlay",
            }}
            value={overlay}
            change={(overlay) => setParams({ overlay })}
          />
        </Panel>
        <Panel position="bottom-right" className="ps-canvas-readout">
          <Network size={14} />
          {saving ? (
            <span role="status">Saving position…</span>
          ) : moving ? (
            "Arranging tree…"
          ) : active ? (
            <span key={subject} className="ps-cut">
              {index.byId.get(subject)?.title} · {tree.filter(({ node }) => active.has(node.id)).length} in
              path
            </span>
          ) : (
            <span>Select a path above to focus the tree</span>
          )}
        </Panel>
        {(map ?? mini) && (
          <MiniMap<CardNode>
            position="top-left"
            nodeColor={(n) =>
              active
                ? n.id === subject
                  ? "var(--accent-graphic)"
                  : active.has(n.id)
                    ? "var(--text-primary)"
                    : "var(--border-default)"
                : color(n.data.node)
            }
            nodeBorderRadius={3}
            style={{ width: 160, height: 104 }}
            pannable
            zoomable
            maskColor="color-mix(in srgb,var(--bg-canvas) 65%,transparent)"
          />
        )}
      </ReactFlow>
    </div>
  );
}
export default function Canvas(props: Props) {
  return (
    <ReactFlowProvider>
      <Workspace {...props} />
    </ReactFlowProvider>
  );
}
