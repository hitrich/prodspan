"use client";
import { useInsight } from "../helpers/insights";
import { Guidance } from "../guidance";
import { triage } from "./ui";
import { Button, Checkbox, Spinner, Switch } from "@loreanai/chrome-ui";
import { astToPills, parsePql, type replay, type Rule, type RuleType } from "@prodspan/query-lang";
import useSWRInfinite from "swr/infinite";
import {
  Activity,
  ArrowUpRight,
  BellOff,
  BellRing,
  Check,
  ChevronLeft,
  CircleAlert,
  CircleCheck,
  Clock3,
  CircleDollarSign,
  GitBranch,
  Gauge,
  MessagesSquare,
  ShoppingCart,
  Slack,
  Github,
  Target,
  Ticket,
  Webhook,
  Plus,
  Radio,
  RefreshCw,
  Send,
  SlidersHorizontal,
  ChartNoAxesColumnDecreasing,
  SquareFunction,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { api, num, refreshData, requestHeaders, timeAgo, useApp, useData } from "../shared";
import { desktop, TeamAccess } from "../desktop";
import { answerText } from "./answer-text";
import type { Bet } from "./graph";
import { DiffChip, useDiffs } from "./inbox";
import { Playbook } from "./playbook";
import { PlanningReading } from "./planning-reading";
import { stepReading } from "./step-reading";
import "./readings.css";
import {
  groupLabel,
  readings,
  readingText,
  rangeScale,
  ruleUnit,
  shortDay,
  trace,
  type Reading,
} from "./rules-series";
import "./rules.css";
import {
  array,
  byName,
  CopyButton,
  date,
  Detail,
  Dialog,
  Field,
  Head,
  human,
  Load,
  options,
  type Row,
  rowKey,
  Segments,
  Select,
  Stats,
  Status,
  str,
  Submit,
  type Surface,
  Tabs,
  TableRows,
  useShortcuts,
  useTask,
  value,
} from "./ui";

type Draft = Rule & {
  name: string;
  description: string;
  severity: string;
  linked_bet_id?: string | null;
  surface_id?: string | null;
  eval_interval_sec: number;
  evaluation_delay_sec?: number;
  cooldown_sec: number;
  channel_ids: string[];
  enabled: boolean;
};
type Saved = Draft & {
  id: string;
  current_state: string;
  last_fired_at?: string;
  last_evaluated_at?: string;
};
type Alert = {
  id: string;
  check_rule_id: string;
  status: string;
  severity: string;
  title: string;
  triggered_value: number | null;
  threshold_value: number | null;
  fired_at: string;
  resolved_at?: string;
  explorer_deep_link_pql: string;
  culprit_release_sha?: string;
  enrichment?: Row;
};
type Channel = { id: string; name: string; provider: string; enabled: boolean };
type Preview = ReturnType<typeof replay> & {
  query_duration_ms: number;
  groups?: PlotGroup[];
};
const endpoint = "/v1/rules",
  channels = "/v1/alert-channels";
const kinds = {
  threshold_ratio: "Threshold or ratio",
  anomaly_burst: "Unusual activity",
  ai_error_budget_burn: "AI reliability and cost",
  competitor_trigger: "Competitor change",
  bet_outcome_guardrail: "Bet progress",
};
const comparisons: Record<string, string> = {
  gt: "Above",
  gte: "At or above",
  lt: "Below",
  lte: "At or below",
  rel_drop_gt: "Relative drop (%)",
  rel_rise_gt: "Relative rise (%)",
  abs_drop_gt: "Absolute drop",
  abs_increase_gt: "Absolute increase",
};
const templates = {
  checkout_dropoff: "Checkout conversion",
  ai_margin: "AI margin",
  burn: "AI error budget",
  competitor_top_churn: "Competitor churn",
  bet_d30_miss: "Bet outcome",
  burst: "Friction spike",
};
const templateIcons = {
  checkout_dropoff: ShoppingCart,
  ai_margin: CircleDollarSign,
  burn: Gauge,
  competitor_top_churn: Radio,
  bet_d30_miss: Target,
  burst: Activity,
};
const metrics: Record<string, string> = {
  signal_count: "Number of reports",
  signal_rate_per_1k_sessions: "Reports per 1,000 sessions",
  funnel_conversion_rate: "Conversion rate",
  ai_gross_margin_pct: "AI gross margin",
  ai_eval_pass_rate_pct: "AI answers that pass review",
  p95_latency_ms: "Response time for 95% of requests",
  avg_sentiment: "Average sentiment",
  affected_arr_usd: "Affected annual revenue",
  negative_sentiment_rate: "Share of negative feedback",
};
function filterSummary(query: string) {
  if (!query.trim()) return "All reports in this scope";
  try {
    const pills = astToPills(parsePql(query));
    return pills
      .map((p) => {
        if (!p.field || p.op !== "=" || p.kind !== "field") return "Custom filter";
        const label = answerText(p.value);
        return label ? human(p.field) + (p.negated ? " excludes " : " is ") + label : "Custom filter";
      })
      .join(" · ");
  } catch {
    return "Check your filter in the query editor.";
  }
}
function alertDelay(seconds: number) {
  if (!seconds) return "Immediately";
  if (seconds % 3600 === 0) return num(seconds / 3600) + " hr";
  return seconds < 60 ? seconds + " sec" : num(seconds / 60) + " min";
}

function draft(key: string, demo?: string): Draft {
  const simple: Draft = {
    name: templates[key as keyof typeof templates] || "New check rule",
    description: "",
    rule_type: "threshold_ratio",
    severity: "high",
    pql_query: "",
    condition: {
      metric: "signal_count",
      comparator: "gt",
      critical_threshold: 50,
      degraded_threshold: 30,
      min_samples: 1,
      recovery_hysteresis: 2,
    },
    eval_interval_sec: 300,
    evaluation_delay_sec: 60,
    for_duration_sec: 900,
    keep_firing_for_sec: 300,
    cooldown_sec: 3600,
    on_no_data: "keep_last_state",
    channel_ids: [],
    enabled: true,
  };
  switch (key) {
    case "checkout_dropoff":
      return {
        ...simple,
        // The demo records checkout conversion at the enterprise SSO step.
        pql_query: demo === "cutroom" ? "surface:checkout-billing" : demo ? "surface:sso-enterprise" : "",
        condition: {
          ...simple.condition,
          metric: "funnel_conversion_rate",
          comparator: "lt",
          degraded_threshold: 75,
          critical_threshold: 65,
        },
      };
    case "burn":
      return {
        ...simple,
        rule_type: "ai_error_budget_burn",
        for_duration_sec: 0,
        condition: {
          metric: "pass_pow_k",
          k: 3,
          slo_pct: 99,
          hourly_budget_usd: 10,
          degraded_threshold: 6,
          critical_threshold: 14.4,
        },
      };
    case "ai_margin":
      return {
        ...simple,
        pql_query: demo === "cutroom" ? "surface:clip-finder" : demo ? "surface:ai-copilot" : "",
        condition: {
          ...simple.condition,
          metric: "ai_gross_margin_pct",
          comparator: "lt",
          degraded_threshold: 62,
          critical_threshold: 55,
        },
      };
    case "competitor_top_churn":
      return {
        ...simple,
        rule_type: "competitor_trigger",
        condition: { min_threat_score: 60, critical_threshold: 85, min_churn_signals: 1 },
        for_duration_sec: 0,
      };
    case "bet_d30_miss":
      return {
        ...simple,
        rule_type: "bet_outcome_guardrail",
        condition: { final_miss_tolerance_pct: 85, d7_early_warning_min_progress_pct: 40 },
        for_duration_sec: 0,
      };
    case "burst":
      return {
        ...simple,
        rule_type: "anomaly_burst",
        pql_query: "type:friction",
        condition: {
          metric: "signal_count",
          algorithm: "auto",
          direction: "upper",
          critical_z_score: 5,
          degraded_z_score: 3.5,
          min_absolute_count: 10,
          min_distinct_accounts: 3,
        },
      };
    default:
      return simple;
  }
}
function Levels(r: Rule) {
  switch (r.rule_type) {
    case "ai_error_budget_burn":
    case "threshold_ratio":
      return { critical_threshold: "Critical", degraded_threshold: "Degraded" };
    case "anomaly_burst":
      return { critical_z_score: "Critical z-score", degraded_z_score: "Degraded z-score" };
    case "competitor_trigger":
      return { critical_threshold: "Critical score", min_threat_score: "Minimum threat score" };
    case "bet_outcome_guardrail":
      return {
        final_miss_tolerance_pct: "Final target (%)",
        d7_early_warning_min_progress_pct: "Day 7 progress (%)",
      };
  }
}
type Drag = { key: string; value: number };

// Keep at most one replay in flight. A fast drag replaces the queued value, never the sample buffer.
function useDragCount(rule: Rule, preview: Preview, enabled: boolean) {
  const [count, setCount] = useState<number>();
  const request = useRef<(next?: Rule) => void>(() => {});
  const samples = useRef<Worker | null>(null);
  useEffect(() => {
    if (!enabled || typeof Worker === "undefined") return;
    const worker = new Worker(new URL("./rules.worker.ts", import.meta.url));
    samples.current = worker;
    let queued: Rule | undefined;
    let running = false;
    let active = false;
    const send = (next: Rule) => {
      running = true;
      worker.postMessage({ rule: next });
    };
    request.current = (next) => {
      active = !!next;
      if (!next) setCount(undefined);
      if (running) queued = next;
      else if (next) send(next);
    };
    worker.onmessage = ({ data }: MessageEvent<number>) => {
      running = false;
      if (active) setCount(data);
      if (queued) {
        send(queued);
        queued = undefined;
      }
    };
    return () => {
      request.current = () => {};
      samples.current = null;
      worker.terminate();
    };
  }, [enabled]);
  useEffect(() => {
    samples.current?.postMessage({ groups: preview.groups?.map((g) => g.series) ?? [preview.series] });
  }, [preview, enabled]);
  const replay = (drag?: Drag) => {
    request.current(drag ? { ...rule, condition: { ...rule.condition, [drag.key]: drag.value } } : undefined);
  };
  return { replay, count: (enabled ? count : undefined) ?? preview.summary.would_have_fired_count };
}

// Only the active guide moves on each frame. The plot and editor update when
// the simulated count changes or the user commits a new threshold.
function Threshold({
  field,
  label,
  value,
  secondary,
  unit,
  low,
  high,
  plot,
  preview,
  commit,
}: {
  field: string;
  label: string;
  value: number;
  secondary: boolean;
  unit: string;
  low: number;
  high: number;
  plot: React.RefObject<HTMLDivElement | null>;
  preview: (next?: Drag) => void;
  commit: (field: string, value: number) => void;
}) {
  const [draft, setDraft] = useState<number>();
  const origin = useRef<{ y: number; units: number; value: number; pointer: number } | undefined>(undefined);
  const frame = useRef(0);
  const current = draft ?? value;
  const dragging = draft !== undefined;
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  function clamp(n: number) {
    return Math.max(low, Math.min(high, Math.round(n * 100) / 100));
  }
  function read(clientY: number) {
    const start = origin.current;
    return start ? clamp(start.value + (start.y - clientY) * start.units) : null;
  }
  function cancel() {
    if (!origin.current) return;
    cancelAnimationFrame(frame.current);
    origin.current = undefined;
    setDraft(undefined);
    preview();
  }
  function move(next: number) {
    setDraft(next);
    preview({ key: field, value: next });
  }
  return (
    <div className="ps-threshold" data-secondary={secondary}>
      <span className="ps-guide-key" aria-hidden="true">
        {label} <b>{readingText(current, unit)}</b>
      </span>
      <div
        className="ps-guide-line"
        style={{
          transform: "translateY(calc(var(--plot-height) * " + (high - current) / (high - low) + "))",
        }}
      >
        <button
          type="button"
          role="slider"
          aria-label={label}
          aria-valuemin={low}
          aria-valuemax={high}
          aria-valuenow={current}
          aria-valuetext={readingText(current, unit)}
          aria-orientation="vertical"
          data-dragging={dragging}
          title={label + " · Drag or use the arrow keys"}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0 || origin.current) return;
            const pixels = plot.current?.getBoundingClientRect().height;
            if (!pixels) return;
            origin.current = { y: e.clientY, value, units: (high - low) / pixels, pointer: e.pointerId };
            e.currentTarget.setPointerCapture(e.pointerId);
            move(value);
          }}
          onPointerMove={(e) => {
            if (origin.current?.pointer !== e.pointerId) return;
            cancelAnimationFrame(frame.current);
            const next = read(e.clientY);
            if (next !== null && next !== draft) frame.current = requestAnimationFrame(() => move(next));
          }}
          onPointerUp={(e) => {
            if (origin.current?.pointer !== e.pointerId) return;
            const next = read(e.clientY);
            cancel();
            if (next !== null && next !== value) commit(field, next);
          }}
          onPointerCancel={cancel}
          onLostPointerCapture={cancel}
          onKeyDown={(e) => {
            if (e.key === "Escape" && origin.current) {
              e.preventDefault();
              e.stopPropagation();
              const id = origin.current.pointer;
              cancel();
              if (e.currentTarget.hasPointerCapture(id)) e.currentTarget.releasePointerCapture(id);
              return;
            }
            if (!["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) return;
            e.preventDefault();
            if (origin.current) return;
            const next =
              e.key === "Home"
                ? low
                : e.key === "End"
                  ? high
                  : current + (["ArrowUp", "ArrowRight"].includes(e.key) ? 1 : -1) * (e.shiftKey ? 1 : 0.1);
            commit(field, clamp(next));
          }}
        >
          <span aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

// Keep scrubbing local. React only updates the cursor and the measured numbers,
// even when a 90-day history contains several thousand buckets.
type PlotGroup = ReturnType<typeof replay> & { group_key?: Record<string, string> };
function RuleGraph({
  rule,
  group,
  guides,
  unit,
  onChange,
  simulate,
  dragging,
}: {
  rule: Rule;
  group: PlotGroup;
  guides: boolean;
  unit: string;
  onChange: (key: string, n: number) => void;
  simulate: (drag?: Drag) => void;
  dragging: React.RefObject<boolean>;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const { series, incidents } = group;
  const [raw, setRaw] = useState(false);
  const [probe, setProbe] = useState<number>();
  const canGroup = useMemo(
    () => series.length > 96 && series.filter((p) => p.value != null).length >= 48,
    [series],
  );
  const daily = canGroup && !raw;
  const levels = useMemo(
    () =>
      guides
        ? Object.entries(Levels(rule)).flatMap(([field, label], i) => {
            const value = rule.condition[field];
            return value != null && value !== "" && Number.isFinite(Number(value))
              ? [{ field, label, value: Number(value), secondary: i > 0 }]
              : [];
          })
        : [],
    [rule, guides],
  );
  const integer = rule.condition.metric === "signal_count" && unit === "";
  const { low, high, ticks } = useMemo(
    () =>
      rangeScale(
        series,
        levels.map(({ value }) => value),
        unit,
        integer,
      ),
    [series, levels, unit, integer],
  );
  const points = useMemo(() => readings(series, daily), [series, daily]);
  const y = (value: number) => ((high - value) * 100) / (high - low);
  const x = (r: Reading) => (50 * (r.start + r.end)) / series.length;
  const graph = useMemo(() => {
    const firstSample = series.findIndex((p) => p.value != null);
    const missing = firstSample > 0 ? (firstSample * 100) / series.length : 0;
    const observed = trace(points, "value", x, y);
    const reference = trace(points, "baseline", x, y);
    const index = new Map(series.map((p, i) => [p.timestamp, i]));
    const dates = Array.from({ length: 5 }, (_, n) => {
      const at = Math.round(((series.length - 1) * n) / 4);
      return shortDay(series[at]!.timestamp);
    });
    const ranges = points.flatMap((r) =>
      r.low != null && r.high != null && r.high > r.low
        ? [
            <rect
              key={r.timestamp}
              x={x(r) - (34 * (r.end - r.start)) / series.length}
              width={(68 * (r.end - r.start)) / series.length}
              y={y(r.high)}
              height={y(r.low) - y(r.high)}
            />,
          ]
        : [],
    );
    const hasBaseline = Boolean(reference.line || reference.dots);
    return {
      hasBaseline,
      missing,
      hasRange: ranges.length > 0,
      chart: (
        <svg
          role="img"
          aria-label={daily ? "Daily median and range of observations" : "Observed series"}
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          <g className="ps-observed-range">{ranges}</g>
          {(
            [
              ["observed", observed],
              ["reference", reference],
            ] as const
          ).map(([name, mark]) => (
            <g key={name} className={"ps-curve-" + name} fill="none" stroke="currentColor">
              <path
                d={mark.line}
                strokeWidth={name === "reference" ? 1.4 : daily ? 2.2 : 1.4}
                strokeDasharray={name === "reference" ? "4 4" : undefined}
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
              <path d={mark.dots} strokeWidth={5} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
            </g>
          ))}
        </svg>
      ),
      rail: (
        <div className="ps-replay-axis" aria-hidden="true">
          {incidents.length > 0 && (
            <div className="ps-replay-rail">
              {incidents.map((incident) => {
                const start = index.get(incident.start);
                const end = (incident.end ? index.get(incident.end) : undefined) ?? series.length;
                if (start == null) return null;
                return (
                  <i
                    key={incident.start}
                    style={{
                      left: (100 * start) / series.length + "%",
                      width: (100 * (end - start)) / series.length + "%",
                    }}
                  />
                );
              })}
            </div>
          )}
          <div className="ps-axis-dates">
            {dates.map((label, i) => (
              <span key={i}>{label}</span>
            ))}
          </div>
        </div>
      ),
    };
  }, [series, points, incidents, low, high, daily]);
  const active = probe != null ? points[probe] : undefined;
  const index = active ? probe! : points.length - 1;
  const reading = points[index]!;
  const stamp = date(reading.timestamp, !daily) + " UTC";
  const observed = readingText(reading.value, unit);
  const baseline = readingText(reading.baseline, unit);
  const range =
    reading.low == null || reading.high == null
      ? "—"
      : readingText(reading.low, unit) + "–" + readingText(reading.high, unit);
  function inspect(e: React.PointerEvent<HTMLButtonElement>) {
    if (dragging.current) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const bucket = Math.min(
      series.length - 1,
      Math.max(0, Math.floor(((e.clientX - rect.left) / rect.width) * series.length)),
    );
    setProbe(daily ? points.findIndex((point) => point.end > bucket) : bucket);
  }
  return (
    <div className="ps-plot-area">
      <div className="ps-split ps-plot-tools">
        <div className="ps-plot-legend">
          <span className="ps-curve-observed">{daily ? "Median" : "Observed"}</span>
          {graph.hasRange && <span className="ps-range-key">Range</span>}
          {graph.hasBaseline && <span className="ps-curve-reference">Baseline</span>}
          {incidents.length > 0 && <span className="ps-incident-key">Incident</span>}
        </div>
        {canGroup && (
          <Segments
            label="Chart detail"
            items={{ daily: "Daily", raw: "Raw" }}
            active={daily ? "daily" : "raw"}
            change={(key) => {
              setRaw(key === "raw");
              setProbe(undefined);
            }}
          />
        )}
      </div>
      <div className="ps-plot-frame" data-guides={levels.length > 0}>
        <div className="ps-plot" ref={ref}>
          {ticks.map((tick) => (
            <div key={tick} className="ps-rule-tick" style={{ top: y(tick) + "%" }}>
              <span>{readingText(tick, unit, true)}</span>
            </div>
          ))}
          {graph.missing > 0 && (
            <div className="ps-rule-gap" style={{ width: graph.missing + "%" }}>
              <span>No readings</span>
            </div>
          )}
          {graph.chart}
          {active && daily && (
            <div
              className="ps-rule-window"
              style={{
                left: (active.start * 100) / series.length + "%",
                width: ((active.end - active.start) * 100) / series.length + "%",
              }}
            />
          )}
          {levels.map((level) => (
            <Threshold
              key={level.field}
              {...level}
              unit={unit}
              low={low}
              high={high}
              plot={ref}
              preview={(drag) => {
                if (drag && !dragging.current) setProbe(undefined);
                simulate(drag);
              }}
              commit={onChange}
            />
          ))}
          <button
            className="ps-rule-scrub"
            type="button"
            role="slider"
            aria-label="Inspect backtest"
            aria-valuemin={0}
            aria-valuemax={points.length - 1}
            aria-valuenow={index}
            aria-valuetext={[
              stamp,
              (daily ? "Median " : "Observed ") + observed,
              graph.hasRange && "Range " + range,
              graph.hasBaseline && "Baseline " + baseline,
            ]
              .filter(Boolean)
              .join(", ")}
            onPointerDown={(e) => {
              if (e.pointerType !== "mouse") e.currentTarget.setPointerCapture(e.pointerId);
              inspect(e);
            }}
            onPointerMove={inspect}
            onPointerLeave={(e) => {
              if (e.pointerType !== "touch") setProbe(undefined);
            }}
            onPointerCancel={() => setProbe(undefined)}
            onFocus={(e) => {
              if (e.currentTarget.matches(":focus-visible")) setProbe(index);
            }}
            onBlur={() => setProbe(undefined)}
            onKeyDown={(e) => {
              const steps: Record<string, number> = {
                ArrowLeft: -1,
                ArrowRight: 1,
                ArrowUp: 1,
                ArrowDown: -1,
                PageDown: -10,
                PageUp: 10,
              };
              const shift = steps[e.key];
              if (e.key === "Escape") setProbe(undefined);
              else if (e.key === "Home") setProbe(0);
              else if (e.key === "End") setProbe(points.length - 1);
              else if (shift) setProbe(Math.max(0, Math.min(points.length - 1, index + shift)));
              else return;
              e.preventDefault();
            }}
          />
          {active && (
            <div className="ps-rule-crosshair" style={{ left: x(active) + "%" }}>
              {active.value != null && <i style={{ top: y(active.value) + "%" }} />}
              {active.baseline != null && (
                <i className="ps-ref-dot" style={{ top: y(active.baseline) + "%" }} />
              )}
            </div>
          )}
        </div>
        {graph.rail}
      </div>
      <div className="ps-replay-result" data-tracking={Boolean(active)}>
        <span>{stamp}</span>
        <span>
          {daily ? "Median" : "Observed"} <b>{observed}</b>
        </span>
        {graph.hasRange && (
          <span>
            Range <b>{range}</b>
          </span>
        )}
        {graph.hasBaseline && (
          <span>
            Baseline <b>{baseline}</b>
          </span>
        )}
      </div>
    </div>
  );
}

function Plot({
  days,
  scope,
  names,
  rule,
  preview,
  onChange,
}: {
  days: string;
  scope?: Surface;
  names: Record<string, string>;
  rule: Draft;
  preview: Preview;
  onChange: (key: string, n: number) => void;
}) {
  const { go, setParams } = useApp();
  const dragging = useRef(false);
  const [selected, setSelected] = useState("");
  const groups = preview.groups ?? [];
  const groupKey = (g: PlotGroup) => JSON.stringify(g.group_key ?? {});
  const group: PlotGroup = groups.find((g) => groupKey(g) === selected) ?? groups[0] ?? preview;
  const has = useMemo(() => group.series.some((p) => p.value != null), [group.series]);
  const absolute =
    rule.rule_type === "competitor_trigger" ||
    (rule.rule_type === "threshold_ratio" &&
      rule.condition.mode !== "rolling_baseline_delta" &&
      ["gt", "gte", "lt", "lte", ">", "<", ">=", "<="].includes(
        str(rule.condition.comparator ?? rule.condition.operator, "gt"),
      ));
  const { count, replay } = useDragCount(rule, preview, absolute && has);
  return (
    <>
      {(has || groups.length > 1 || count > 0) && (
        <div className="ps-split ps-backtest-summary">
          <div className="ps-line">
            <strong>{num(count)}</strong>
            <span>
              {count === 1 ? "alert" : "alerts"} in a replay of the last {days} days
            </span>
          </div>
          <small>
            {groups.length > 1 ? num(groups.length) + " groups · " : ""}
            {count > 5
              ? "Narrow your filter if too many alerts would interrupt the team."
              : count > 0
                ? "Check whether each alert would have been useful."
                : "Try a longer period or a wider filter."}
          </small>
        </div>
      )}
      {groups.length > 1 && (
        <div className="ps-line ps-plot-group">
          <Select
            label="Backtest group"
            value={groupKey(group)}
            change={setSelected}
            items={Object.fromEntries(
              groups.map((g, index) => [
                groupKey(g),
                groupLabel(g.group_key || {}, index + 1, names, metrics),
              ]),
            )}
          />
          <small>{num(group.incidents.length)} in this group</small>
        </div>
      )}
      {!has ? (
        <Guidance
          compact
          icon={Activity}
          title="No observations in this window"
          description={
            days === "90"
              ? "Check the source and scope. Without matching observations, this backtest can’t estimate how often the rule would fire."
              : "Try a longer lookback or check the scope. This window has no measurements to test against."
          }
          action={
            days !== "90" && (
              <button type="button" className="btn" onClick={() => setParams({ backtestDays: 90 })}>
                Try 90 days
              </button>
            )
          }
          secondary={
            <button
              type="button"
              className="btn"
              onClick={() => {
                if (rule.rule_type === "bet_outcome_guardrail")
                  go(
                    "/bets",
                    rule.linked_bet_id ? { drawer: "bet:" + rule.linked_bet_id } : { sub: "ledger" },
                  );
                else if (rule.rule_type === "competitor_trigger") go("/competitors", { tab: "diffs" });
                else
                  go("/signals", {
                    q: [scope && "surface:" + scope.slug, rule.pql_query && "(" + rule.pql_query + ")"]
                      .filter(Boolean)
                      .join(" AND "),
                    from: "now-" + days + "d",
                    to: "now",
                    mode: rule.rule_type === "ai_error_budget_burn" ? "ai_traces" : "raw_signals",
                  });
              }}
            >
              {rule.rule_type === "bet_outcome_guardrail"
                ? "Review bets"
                : rule.rule_type === "competitor_trigger"
                  ? "Review changes"
                  : rule.rule_type === "ai_error_budget_burn"
                    ? "Inspect AI traces"
                    : "Inspect matching signals"}
            </button>
          }
        />
      ) : (
        <RuleGraph
          key={groupKey(group)}
          rule={rule}
          group={group}
          guides={absolute}
          unit={ruleUnit(rule, group.group_key)}
          onChange={onChange}
          dragging={dragging}
          simulate={(drag) => {
            dragging.current = !!drag;
            replay(drag);
          }}
        />
      )}
      {has &&
        preview.summary.tuning_tips?.map((t) => (
          <p key={t} className="ps-muted">
            {t}
          </p>
        ))}
    </>
  );
}
function Builder({ item }: { item?: Saved }) {
  const { go, params, setParams, toast, session } = useApp();
  const sample = session.demo
    ? session.workspaces.find((w) => w.workspace_id === session.workspace_id)?.slug
    : undefined;
  const canWrite = !session.read_only && ["owner", "product_lead"].includes(session.role);
  const [template, setTemplate] = useState(() =>
    item
      ? ""
      : params.get("template") ||
        (params.get("fromCompetitor")
          ? "competitor_top_churn"
          : params.get("fromBetId")
            ? "bet_d30_miss"
            : "checkout_dropoff"),
  );
  const [rule, set] = useState<Draft>(() => {
    if (item) return item;
    const base = draft(template, sample);
    return {
      ...base,
      pql_query: params.get("seedPql") ?? (params.get("fromSurface") ? "" : base.pql_query),
      linked_bet_id: params.get("fromBetId") || null,
      condition: params.get("fromCompetitor")
        ? { ...base.condition, competitor_ids: [params.get("fromCompetitor")] }
        : base.condition,
    };
  });
  const [prompt, write] = useState(params.get("nlSeed") || "");
  const [preview, show] = useState<Preview>();
  const [previewPayload, setPreviewPayload] = useState("");
  const [warning, warn] = useState(false);
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(true);
  const [trigger, force] = useState(0);
  const task = useTask();
  const translation = useTask();
  const channelQ = useData<Channel[]>(channels),
    surfaceQ = useData<Surface[]>("/v1/surfaces");
  const betQ = useData<Bet[]>(rule.rule_type === "bet_outcome_guardrail" ? "/v1/bets" : null);
  const compQ = useData<Surface[]>(rule.rule_type === "competitor_trigger" ? "/v1/competitors" : null);
  useEffect(() => {
    if (!compQ.data) return;
    const origin = params.get("fromCompetitor");
    const match = compQ.data.find((c) => c.slug === origin);
    if (!match) return;
    set((r) =>
      array(r.condition.competitor_ids)[0] === origin
        ? { ...r, condition: { ...r.condition, competitor_ids: [match.id] } }
        : r,
    );
  }, [compQ.data, params]);
  const form = useRef<HTMLFormElement>(null);
  const days = params.get("backtestDays")?.match(/^(7|14|30|90)$/)?.[1] || "30";
  const editorMode = params.get("editorMode") === "pql" ? "pql" : "visual";
  const c = rule.condition,
    threshold = rule.rule_type === "threshold_ratio",
    burst = rule.rule_type === "anomaly_burst";
  const setCondition = (key: string, v: unknown) =>
    set((r) => ({ ...r, condition: { ...r.condition, [key]: v } }));
  const patch = (fields: Partial<Draft>) => set((r) => ({ ...r, ...fields }));
  const level = (key: string, label: string, defaultValue = 0) => (
    <Field key={key} label={label}>
      <input
        type="number"
        required
        step={
          ["min_samples", "min_churn_signals", "min_absolute_count", "min_distinct_accounts"].includes(key)
            ? 1
            : "any"
        }
        min={key.startsWith("min_") || key === "recovery_hysteresis" ? 0 : undefined}
        value={str(c[key], String(defaultValue))}
        onChange={(e) => setCondition(key, e.target.value === "" ? "" : Number(e.target.value))}
      />
    </Field>
  );
  const scope =
    rule.surface_id ??
    surfaceQ.data?.find((x) => x.slug === params.get("fromSurface") || x.id === params.get("fromSurface"))
      ?.id ??
    null;
  const translate = () => {
    if (!prompt.trim() || translation.busy || task.busy) return;
    void translation.run(async () => {
      const result = await api<{ pql: string; explanation: string }>("/v1/signals/nl-to-pql", { prompt });
      parsePql(result.pql);
      patch({ pql_query: result.pql });
      toast(result.explanation || "Filter updated");
    });
  };
  const payload = useMemo(
    () =>
      JSON.stringify({
        rule_draft: { ...rule, name: rule.name || "Untitled check", surface_id: scope },
        lookback_days: Number(days),
      }),
    [rule, days, scope],
  );
  useEffect(() => {
    const abort = new AbortController();
    setBusy(true);
    fail("");
    const timeout = setTimeout(async () => {
      try {
        parsePql(rule.pql_query);
        const r = await fetch(endpoint + "/preview", {
          method: "POST",
          headers: { ...requestHeaders(), "Content-Type": "application/json" },
          body: payload,
          signal: AbortSignal.any([abort.signal, AbortSignal.timeout(30000)]),
        });
        const data = await r.json().catch(() => null);
        if (!r.ok || !data?.summary) throw new Error(data?.detail ?? data?.message ?? "Preview failed");
        if (!abort.signal.aborted) {
          show(data);
          setPreviewPayload(payload);
          fail("");
        }
      } catch (e) {
        if (!abort.signal.aborted) fail((e as Error).message);
      } finally {
        if (!abort.signal.aborted) setBusy(false);
      }
    }, 350);
    return () => {
      abort.abort();
      clearTimeout(timeout);
    };
  }, [payload, rule.pql_query, trigger]);
  const missingSurface = !!params.get("fromSurface") && !scope;
  const canSave =
    canWrite &&
    !missingSurface &&
    !busy &&
    !task.busy &&
    !translation.busy &&
    !error &&
    !!preview &&
    previewPayload === payload;
  // Use the same noise threshold as the save warning. A draft is local, so
  // give the expert only the backtest total, never the rule or destination.
  const firings = preview?.summary.would_have_fired_count ?? 0;
  const noisy = firings > 12;
  useInsight(
    canSave && noisy && !warning && !params.has("drawer")
      ? {
          id: "rule-noise",
          helper: "volt",
          priority: 3,
          message: "That’s a busy alert. I’d test a longer hold time.",
          question:
            "My draft rule would have fired " +
            firings +
            " times in " +
            days +
            " days. How should I test a longer hold time against a different threshold without missing real regressions?",
        }
      : null,
  );
  const save = () =>
    task.run(async () => {
      const saved = await api<Saved>(
        endpoint + (item ? "/" + item.id : ""),
        { ...rule, surface_id: scope },
        item ? "PATCH" : "POST",
      );
      void refreshData();
      go("/rules", { drawer: "rule:" + saved.id });
    }, "Check rule saved");
  useShortcuts({ p: () => force((n) => n + 1) });
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (document.querySelector("dialog[open]")) return;
        form.current?.requestSubmit();
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  return (
    <form
      className="ps ps-page ps-rule-editor"
      ref={form}
      onSubmit={(e) => {
        e.preventDefault();
        if (!canSave || warning) return;
        if (noisy) warn(true);
        else void save();
      }}
    >
      <Head title={item ? "Edit check rule" : "New check rule"}>
        <button type="button" className="btn" disabled={task.busy} onClick={() => go("/rules")}>
          <ChevronLeft />
          Catalog
        </button>
        <Submit busy={task.busy} disabled={!canSave}>
          Save rule
        </Submit>
      </Head>
      {!canWrite && (
        <p className="ps-notice">
          You can backtest changes here. Saving requires a writable workspace and product lead access.
        </p>
      )}
      {task.error && (
        <p className="ps-critical" role="alert">
          {task.error}
        </p>
      )}
      {missingSurface && !surfaceQ.loading && (
        <div role="alert" className="ps-notice ps-danger">
          <span className="ps-grow">
            The linked surface is unavailable. Choose another scope before saving.
          </span>
          {surfaceQ.error && (
            <button type="button" className="btn" onClick={surfaceQ.reload}>
              Retry surfaces
            </button>
          )}
          <button type="button" className="btn" onClick={() => setParams({ fromSurface: null })}>
            Use all surfaces
          </button>
        </div>
      )}
      <fieldset className="ps-stack ps-rule-fields" disabled={task.busy}>
        <div className="ps-line ps-rule-templates">
          <small>Templates</small>
          {Object.entries(templates).map(([k, v]) => {
            const Icon = templateIcons[k as keyof typeof templates];
            return (
              <button
                className="btn"
                type="button"
                key={k}
                aria-pressed={template === k}
                disabled={translation.busy}
                onClick={() => {
                  set(draft(k, sample));
                  setTemplate(k);
                  write("");
                  setParams({
                    template: k,
                    fromSurface: null,
                    fromBetId: null,
                    fromCompetitor: null,
                    seedPql: null,
                    nlSeed: null,
                  });
                }}
              >
                <Icon aria-hidden size={15} /> {v}
              </button>
            );
          })}
        </div>
        <div className="ps-builder">
          <div className="ps-box ps-stack ps-pad ps-rule-preview">
            <div className="ps-split ps-rule-section">
              <h2>
                <Activity size={17} />
                Test against past activity
              </h2>
              <div className="ps-line">
                {busy && <Spinner />}
                <button
                  type="button"
                  disabled={busy}
                  title="Run backtest (P)"
                  aria-label="Run backtest"
                  className="icon-btn"
                  onClick={() => force((n) => n + 1)}
                >
                  <RefreshCw />
                </button>
                <Segments
                  label="Lookback window"
                  items={{ "7": "7d", "14": "14d", "30": "30d", "90": "90d" }}
                  active={days}
                  change={(backtestDays) => setParams({ backtestDays })}
                />
              </div>
            </div>
            {error && (
              <div className="ps-notice ps-danger" role="alert">
                {error}
                <button type="button" className="btn" onClick={() => force((n) => n + 1)}>
                  Retry
                </button>
              </div>
            )}
            {!error && (
              <div className="ps-stack ps-backtest" aria-busy={busy}>
                {preview ? (
                  <Plot
                    days={days}
                    names={{
                      ...byName(surfaceQ.data),
                      ...byName(compQ.data),
                      ...Object.fromEntries((betQ.data ?? []).map((b) => [b.id, b.title])),
                    }}
                    scope={surfaceQ.data?.find((s) => s.id === scope)}
                    rule={rule}
                    preview={preview}
                    onChange={setCondition}
                  />
                ) : (
                  <div className="ps-backtest-placeholder" role="status">
                    {busy ? "Running backtest…" : "Check the rule conditions to update the preview."}
                  </div>
                )}
                {preview && busy && <small role="status">Updating the previous backtest…</small>}
              </div>
            )}
          </div>
          <div className="ps-box ps-stack ps-pad ps-rule-conditions">
            <h2 className="ps-rule-section">
              <SquareFunction size={17} />
              Rule conditions
            </h2>
            <Field label="Rule name">
              <input
                required
                maxLength={160}
                pattern=".*\S.*"
                value={rule.name}
                onChange={(e) => patch({ name: e.target.value })}
              />
            </Field>
            <Field label="Rule type">
              <Select
                label="Rule type"
                value={rule.rule_type}
                disabled={translation.busy}
                items={kinds}
                change={(kind) => {
                  const seed = draft(
                    (
                      {
                        threshold_ratio: "",
                        anomaly_burst: "burst",
                        ai_error_budget_burn: "burn",
                        competitor_trigger: "competitor_top_churn",
                        bet_outcome_guardrail: "bet_d30_miss",
                      } as Record<string, string>
                    )[kind] || "",
                  );
                  const preserveFilter =
                    (threshold || burst) && ["threshold_ratio", "anomaly_burst"].includes(kind);
                  setTemplate("");
                  if (!preserveFilter) write("");
                  setParams({ template: null, fromSurface: null, fromBetId: null, fromCompetitor: null });
                  patch({
                    rule_type: kind as RuleType,
                    pql_query: preserveFilter ? rule.pql_query : seed.pql_query,
                    surface_id: preserveFilter ? scope : null,
                    name:
                      Object.values(templates).includes(rule.name) || rule.name === "New check rule"
                        ? seed.name
                        : rule.name,
                    condition: seed.condition,
                    for_duration_sec: seed.for_duration_sec,
                    linked_bet_id: null,
                  });
                }}
              />
            </Field>
            {(threshold || burst) && (
              <>
                {!missingSurface && surfaceQ.error && (
                  <button type="button" className="btn" onClick={surfaceQ.reload}>
                    Retry loading surfaces
                  </button>
                )}
                <Field label="Surface">
                  <Select
                    label="Surface"
                    items={{ "": "All surfaces", ...byName(surfaceQ.data) }}
                    value={scope || ""}
                    change={(surface_id) => {
                      patch({ surface_id: surface_id || null });
                      setParams({ fromSurface: null });
                    }}
                  />
                </Field>
                <Segments
                  label="Query editor"
                  items={{ visual: "Describe a filter", pql: "Edit query" }}
                  active={editorMode}
                  change={(editorMode) => setParams({ editorMode })}
                />
                {editorMode === "visual" && (
                  <div className="ps-line">
                    <input
                      className="ps-grow"
                      aria-label="Describe a signal filter"
                      value={prompt}
                      disabled={translation.busy}
                      onKeyDown={(e) => {
                        if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                        e.preventDefault();
                        translate();
                      }}
                      onChange={(e) => write(e.target.value)}
                      placeholder="e.g. Checkout problems on mobile"
                    />
                    <button
                      type="button"
                      disabled={!prompt.trim() || translation.busy}
                      className="btn"
                      aria-busy={translation.busy}
                      onClick={translate}
                    >
                      {translation.busy && <Spinner size="sm" />}
                      Apply filter
                    </button>
                    {translation.error && (
                      <small role="alert" className="ps-critical">
                        {translation.error}
                      </small>
                    )}
                  </div>
                )}
                {editorMode === "visual" ? (
                  <div className="ps-line">
                    <small>{filterSummary(rule.pql_query)}</small>
                    {rule.pql_query && (
                      <button
                        className="ps-link"
                        type="button"
                        disabled={translation.busy}
                        onClick={() => {
                          patch({ pql_query: "" });
                          write("");
                        }}
                      >
                        Clear filter
                      </button>
                    )}
                  </div>
                ) : (
                  <Field label="Signal query (PQL)">
                    <textarea
                      className="ps-query-source"
                      readOnly={translation.busy}
                      maxLength={8192}
                      spellCheck={false}
                      value={rule.pql_query}
                      onChange={(e) => patch({ pql_query: e.target.value })}
                    />
                  </Field>
                )}
                <Field label="Measure">
                  <Select
                    label="Measure"
                    items={metrics}
                    value={str(c.metric, "signal_count")}
                    change={(v) => setCondition("metric", v)}
                  />
                </Field>
              </>
            )}
            {threshold ? (
              <>
                <Field label="Comparison">
                  <Select
                    label="Comparison"
                    items={comparisons}
                    value={str(c.comparator, "gt")}
                    change={(v) => setCondition("comparator", v)}
                  />
                </Field>
                <Detail
                  heading={c.denominator_pql ? "Ratio filter in use" : "Calculate a ratio instead"}
                  initial={!!c.denominator_pql}
                >
                  <Field
                    label="Denominator PQL (optional)"
                    hint="Divide matching reports by the total that matches this filter."
                  >
                    <input
                      maxLength={8192}
                      value={str(c.denominator_pql)}
                      onChange={(e) => setCondition("denominator_pql", e.target.value)}
                    />
                  </Field>
                </Detail>
              </>
            ) : burst ? (
              <>
                <Field label="Baseline">
                  <Select
                    label="Baseline"
                    value={str(c.algorithm, "auto")}
                    items={{
                      auto: "Automatic",
                      seasonal_ewma: "Weighted moving average",
                      seasonal_mad: "Median absolute deviation",
                    }}
                    change={(v) => setCondition("algorithm", v)}
                  />
                </Field>
                <Field label="Direction">
                  <Select
                    label="Direction"
                    value={str(c.direction, "upper")}
                    items={{ upper: "Above normal", lower: "Below normal", both: "Either direction" }}
                    change={(v) => setCondition("direction", v)}
                  />
                </Field>
                {level("min_distinct_accounts", "Distinct accounts", 3)}
                {level("min_absolute_count", "Minimum count", 10)}
              </>
            ) : rule.rule_type === "ai_error_budget_burn" ? (
              <>
                <Field label="Trace filter">
                  <input
                    value={rule.pql_query}
                    placeholder="surface:ai-copilot"
                    onChange={(e) => patch({ pql_query: e.target.value })}
                  />
                </Field>
                <Field label="Budget">
                  <Select
                    label="Budget"
                    items={{ pass_pow_k: "All trials pass", error_cost_usd: "Error cost" }}
                    value={str(c.metric)}
                    change={(v) => setCondition("metric", v)}
                  />
                </Field>
                {c.metric === "error_cost_usd" ? (
                  level("hourly_budget_usd", "Hourly loss budget ($)", 10)
                ) : (
                  <>
                    {level("slo_pct", "Reliability target (%)", 99)}
                    {level("k", "Attempts per task", 3)}
                  </>
                )}
                <p className="ps-muted">
                  Alerts require both the last hour and the six-hour average to exceed your limit.
                  {c.metric !== "error_cost_usd" && " Tasks with too few attempts are excluded."}
                </p>
              </>
            ) : rule.rule_type === "competitor_trigger" ? (
              <>
                <Field label="Competitor">
                  <Select
                    label="Competitor"
                    items={{ "": "All competitors", ...byName(compQ.data) }}
                    value={str(array(c.competitor_ids)[0])}
                    change={(v) => {
                      const slug = compQ.data?.find((x) => x.id === v)?.slug;
                      patch({
                        condition: { ...c, competitor_ids: v ? [v] : [] },
                        pql_query: slug ? "competitor:" + slug : "",
                      });
                    }}
                  />
                </Field>
                {compQ.error && (
                  <button type="button" className="btn" onClick={compQ.reload}>
                    Retry competitors
                  </button>
                )}
                {compQ.data?.length === 0 && (
                  <small>Track a competitor in Competitors to start evaluating this rule.</small>
                )}
                {level("min_churn_signals", "Minimum churn mentions", 1)}
                <label className="ps-line">
                  <input
                    type="checkbox"
                    checked={c.require_active_ost === true}
                    onChange={(e) => setCondition("require_active_ost", e.target.checked)}
                  />
                  Require a linked opportunity
                </label>
              </>
            ) : (
              <>
                <Field label="Bet">
                  <Select
                    label="Bet"
                    value={rule.linked_bet_id || ""}
                    items={{
                      "": "All shipped bets",
                      ...Object.fromEntries((betQ.data ?? []).map((b) => [b.id, b.title])),
                    }}
                    change={(v) => patch({ linked_bet_id: v || null })}
                  />
                </Field>
                {betQ.error && (
                  <button type="button" className="btn" onClick={betQ.reload}>
                    Retry bets
                  </button>
                )}
                {betQ.data?.length === 0 && (
                  <small>This rule will start checking outcomes once a bet ships.</small>
                )}
              </>
            )}
            <div className="ps-field-grid">{Object.entries(Levels(rule)).map(([k, v]) => level(k, v))}</div>
          </div>
          <div className="ps-box ps-stack ps-pad">
            <h2 className="ps-rule-section">
              <BellRing size={17} />
              Alert controls
            </h2>
            <div className="ps-rule-sentence">
              <strong>{triggerText(rule)}</strong>
              <p>
                {rule.for_duration_sec > 0
                  ? "Alert if this lasts " + alertDelay(rule.for_duration_sec) + "."
                  : "Alert on the first match."}{" "}
                {rule.eval_interval_sec > 0 && "Check every " + alertDelay(rule.eval_interval_sec) + "."}
              </p>
            </div>
            <div className="ps-field-grid">
              {(
                [
                  ["eval_interval_sec", "Check every (seconds)"],
                  ["evaluation_delay_sec", "Allow for late data (seconds)"],
                  ["for_duration_sec", "Wait before alerting (seconds)"],
                  ["keep_firing_for_sec", "Confirm recovery after (seconds)"],
                  ["cooldown_sec", "Time between alerts (seconds)"],
                ] as const
              ).map(([k, label]) => (
                <Field label={label} key={k}>
                  <input
                    type="number"
                    required
                    min={k === "eval_interval_sec" ? 60 : 0}
                    max={2592000}
                    value={rule[k] ?? 60}
                    onChange={(e) => patch({ [k]: e.target.value === "" ? "" : e.target.valueAsNumber })}
                  />
                </Field>
              ))}
              {threshold && level("recovery_hysteresis", "Recovery margin")}
              {level("min_samples", "Minimum samples", 1)}
              <Field label="No data">
                <Select
                  label="No data"
                  value={rule.on_no_data}
                  items={{
                    keep_last_state: "Keep the last result",
                    ok: "Treat as healthy",
                    alert_degraded: "Flag as degraded",
                  }}
                  change={(v) => patch({ on_no_data: v as Rule["on_no_data"] })}
                />
              </Field>
              <Field label="Severity">
                <Select
                  label="Severity"
                  value={rule.severity}
                  items={options(["critical", "high", "medium", "low", "info"])}
                  change={(severity) => patch({ severity })}
                />
              </Field>
            </div>
            <Field label="Description">
              <input
                maxLength={3000}
                value={rule.description || ""}
                onChange={(e) => patch({ description: e.target.value })}
              />
            </Field>
            <h3>Where to send alerts</h3>
            <div className="ps-line ps-rule-channels">
              {channelQ.loading && <Spinner />}
              {channelQ.error && (
                <p role="alert">
                  {channelQ.error}{" "}
                  <button type="button" className="btn" onClick={channelQ.reload}>
                    Retry
                  </button>
                </p>
              )}
              {channelQ.data?.map((ch) => (
                <Checkbox
                  key={ch.id}
                  disabled={
                    !rule.channel_ids.includes(ch.id) && (!ch.enabled || rule.channel_ids.length >= 10)
                  }
                  checked={rule.channel_ids.includes(ch.id)}
                  onCheckedChange={(checked) =>
                    patch({
                      channel_ids:
                        checked === true
                          ? [...rule.channel_ids, ch.id]
                          : rule.channel_ids.filter((x) => x !== ch.id),
                    })
                  }
                >
                  {ch.name}
                  {!ch.enabled && " (disabled)"}
                </Checkbox>
              ))}
              {rule.channel_ids.length >= 10 && <small>Up to 10 channels per rule.</small>}
              {channelQ.data?.length === 0 && (
                <p className="ps-muted">No channels configured. Alerts stay in the firing log.</p>
              )}
            </div>
            <label className="ps-line">
              <Switch checked={rule.enabled} onCheckedChange={(enabled) => patch({ enabled })} />
              Turn on this check
            </label>
          </div>
        </div>
      </fieldset>
      {warning && (
        <Dialog title="This rule may be noisy" close={() => warn(false)}>
          <p>
            The backtest produced {preview?.summary.would_have_fired_count} incidents. Increase the hold time
            or adjust your thresholds before saving.
          </p>
          <div className="ps-btns">
            <button type="button" className="btn" onClick={() => warn(false)}>
              Keep editing
            </button>
            <button
              type="button"
              className="btn primary"
              disabled={!canSave}
              onClick={() => {
                warn(false);
                void save();
              }}
            >
              Save anyway
            </button>
          </div>
        </Dialog>
      )}
    </form>
  );
}
function SlackBot({ interactive }: { interactive: boolean }) {
  const { session } = useApp();
  const callbackUrl = location.origin + "/v1/integrations/slack/actions";
  const [actors, assign] = useState([0]);
  const members = useData<{ user_id: string; full_name: string; role: string }[]>(
    interactive ? "/v1/workspaces/" + session.workspace_id + "/members" : null,
  );
  return (
    <>
      <Field label="Bot token">
        <input name="token" type="password" autoComplete="new-password" required maxLength={4096} />
      </Field>
      <Field label="Channel ID">
        <input name="channel" required maxLength={80} placeholder="C0123456789" />
      </Field>
      {interactive && (
        <>
          <p>Use this request URL for Slack interactivity.</p>
          <div className="ps-code ps-row">
            <code className="ps-grow">{callbackUrl}</code>
            <CopyButton text={callbackUrl} label="Copy Slack request URL" />
          </div>
          <Field label="Slack workspace ID">
            <input name="slack_team_id" required pattern="T[A-Z0-9]+" placeholder="T0123456789" />
          </Field>
          <Field label="Signing secret">
            <input
              name="signing_secret"
              type="password"
              autoComplete="new-password"
              required
              minLength={16}
              maxLength={512}
            />
          </Field>
          <h3>Authorized responders</h3>
          <p>Engineers can acknowledge and resolve alerts. Owners and product leads can also snooze them.</p>
          <Load query={members} rows={1}>
            {actors.map((i) => (
              <div className="ps-line ps-responder" key={i}>
                <Field label="Slack user ID">
                  <input
                    name="slack_uid"
                    required
                    pattern="[UW][A-Z0-9]+"
                    autoCapitalize="characters"
                    placeholder="U0123456789"
                  />
                </Field>
                <Field label="Workspace member">
                  <select name="member" required defaultValue="">
                    <option value="">Choose a member</option>
                    {members.data
                      ?.filter((m) => m.role !== "viewer")
                      .map((m) => (
                        <option key={m.user_id} value={m.user_id}>
                          {m.full_name} · {human(m.role)}
                        </option>
                      ))}
                  </select>
                </Field>
                {actors.length > 1 && (
                  <button
                    className="icon-btn"
                    type="button"
                    aria-label="Remove responder"
                    onClick={() => assign(actors.filter((a) => a !== i))}
                  >
                    <Trash2 />
                  </button>
                )}
              </div>
            ))}
          </Load>
          <button
            className="btn"
            type="button"
            disabled={members.loading || !!members.error}
            onClick={() => assign([...actors, Math.max(...actors) + 1])}
          >
            <Plus />
            Add responder
          </button>
        </>
      )}
    </>
  );
}

const deliveryOptions = [
  {
    id: "slack",
    name: "Slack",
    icon: Slack,
    description: "Post to a team channel",
    needs: "a Slack webhook or bot token",
  },
  {
    id: "linear",
    name: "Linear",
    icon: Ticket,
    description: "Open a team issue",
    needs: "a team ID and access token",
  },
  {
    id: "github",
    name: "GitHub",
    icon: Github,
    description: "File a repository issue",
    needs: "a repository name and access token",
  },
  {
    id: "webhook",
    name: "Webhook",
    icon: Webhook,
    description: "Send a signed request",
    needs: "an HTTPS endpoint and signing secret",
  },
] as const;

function Channels({ rules }: { rules?: Saved[] }) {
  const [mode, setMode] = useState("webhook");
  const { session, setParams } = useApp();
  const canWrite = !session.read_only && ["owner", "product_lead"].includes(session.role);
  const q = useData<Channel[]>(channels);
  const [adding, add] = useState(false);
  const [provider, select] = useState("slack");
  const [choice, choose] = useState<(typeof deliveryOptions)[number]>(deliveryOptions[0]);
  const [receipt, set] = useState<{ id: string; status: number; latency_ms: number }>();
  const [testing, setTesting] = useState("");
  const [edited, setEdited] = useState(false);
  const delivery = useTask();
  const task = useTask();
  const start = () => {
    setEdited(true);
    select(choice.id);
    setMode("webhook");
    add(true);
  };
  return (
    <>
      {!!q.data?.length && (
        <div className="ps-split">
          <h2>Notification destinations</h2>
          {canWrite && (
            <button className="btn" disabled={delivery.busy} onClick={start}>
              <Plus />
              Add channel
            </button>
          )}
        </div>
      )}
      <Load query={q}>
        {!q.data?.length ? (
          canWrite ? (
            <section className="channel-setup ps-box" aria-label="Notification destinations">
              <div>
                <h2>Where should alerts go?</h2>
                <p>Alerts stay in the firing log until you connect a channel and link it to a rule.</p>
                <div
                  className="channel-options"
                  role="group"
                  aria-label="Alert destination"
                  onKeyDown={(event) =>
                    stepReading(event, "vertical", (index) => choose(deliveryOptions[index]!))
                  }
                >
                  {deliveryOptions.map((option) => (
                    <button
                      key={option.id}
                      type="button"
                      aria-pressed={choice === option}
                      onClick={() => choose(option)}
                    >
                      <option.icon aria-hidden size={19} />
                      <span>
                        {option.name}
                        <small>{option.description}</small>
                      </span>
                      {choice === option && <Check aria-hidden size={16} />}
                    </button>
                  ))}
                </div>
              </div>
              <div className="channel-next" aria-live="polite">
                <div key={choice.id} aria-hidden className="channel-route">
                  <span>
                    <BellRing />
                  </span>
                  <i />
                  <span>
                    <choice.icon />
                  </span>
                </div>
                <h3>Connect {choice.id === "webhook" ? "a webhook" : choice.name}</h3>
                <p>Have {choice.needs} ready.</p>
                <div className="ps-line">
                  <button className="btn primary" onClick={start}>
                    <Plus />
                    Add channel
                  </button>
                  <button className="btn ghost" onClick={() => setParams({ tab: "alerts", alertDate: null })}>
                    View firing log
                  </button>
                </div>
              </div>
            </section>
          ) : (
            <Guidance
              icon={Radio}
              title="No channels configured"
              description="Alerts stay in the firing log. An owner or product lead can set up notifications in a writable workspace."
              secondary={
                <button className="btn" onClick={() => setParams({ tab: "alerts", alertDate: null })}>
                  View firing log
                </button>
              }
            />
          )
        ) : (
          <div className="ps-box">
            {q.data?.map((c) => {
              const Icon =
                c.provider === "slack"
                  ? MessagesSquare
                  : c.provider === "linear"
                    ? Ticket
                    : c.provider === "github"
                      ? GitBranch
                      : Webhook;
              const linked = rules?.filter((r) => r.channel_ids?.includes(c.id));
              return (
                <div className="ps-split ps-block" key={c.id}>
                  <div className="ps-line">
                    <Icon aria-hidden />
                    <strong>{c.name}</strong>
                    <small>{human(c.provider)}</small>
                    <Status state={c.enabled ? "active" : "disabled"} />
                    {linked &&
                      (linked.length ? (
                        <details className="ps-rule-destinations">
                          <summary>
                            {linked.length} linked {linked.length === 1 ? "check" : "checks"}
                          </summary>
                          {linked.map((r) => (
                            <button
                              key={r.id}
                              className="ps-link"
                              type="button"
                              onClick={() =>
                                setParams({ drawer: "rule:" + r.id, ruleId: null, playbook: null })
                              }
                            >
                              {answerText(r.name, kinds[r.rule_type])}
                              {!r.enabled && " (disabled)"}
                              <ArrowUpRight size={14} aria-hidden />
                            </button>
                          ))}
                        </details>
                      ) : (
                        <small>No linked checks</small>
                      ))}
                  </div>
                  <div className="ps-line">
                    {receipt?.id === c.id && (
                      <small role="status">
                        HTTP {receipt.status} · {receipt.latency_ms} ms
                      </small>
                    )}
                    {testing === c.id && delivery.error && (
                      <small role="alert" className="ps-critical">
                        {delivery.error}
                      </small>
                    )}
                    <button
                      className="btn"
                      disabled={!canWrite || delivery.busy || !c.enabled}
                      aria-busy={delivery.busy && testing === c.id}
                      title={
                        !canWrite
                          ? "Testing requires product lead access in a writable workspace"
                          : !c.enabled
                            ? "Channel disabled"
                            : "Send a test to " + c.name
                      }
                      onClick={() =>
                        delivery.run(async () => {
                          setTesting(c.id);
                          set(undefined);
                          const response = await api<{ status: number; latency_ms: number }>(
                            channels + "/" + c.id + "/test",
                            {},
                          );
                          set({ ...response, id: c.id });
                        }, "Test alert delivered")
                      }
                    >
                      {delivery.busy && testing === c.id ? <Spinner size="sm" /> : <Send />}
                      Send test alert
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </Load>
      {adding && (
        <Dialog title="New notification channel" close={() => !task.busy && add(false)}>
          <form
            className="ps-stack ps-channel-editor"
            aria-busy={task.busy}
            onChange={() => setEdited(true)}
            onSubmit={(e) => {
              e.preventDefault();
              setEdited(false);
              const data = new FormData(e.currentTarget);
              const name = data.get("name");
              const uids = data.getAll("slack_uid").map(String),
                members = data.getAll("member").map(String);
              for (const key of ["name", "slack_uid", "member"]) data.delete(key);
              const config: Row = Object.fromEntries(data);
              void task.run(async () => {
                if (provider === "slack" && mode === "interactive") {
                  if (!uids.length || members.length !== uids.length || new Set(uids).size !== uids.length)
                    throw new Error("Link each Slack user to one workspace member.");
                  config.actors = Object.fromEntries(uids.map((uid, i) => [uid, members[i]]));
                }
                await api(channels, { name, provider, config });
                add(false);
                q.reload();
              }, "Channel added");
            }}
          >
            <fieldset className="ps-stack ps-rule-fields" disabled={task.busy}>
              <Field label="Name">
                <input required name="name" maxLength={120} pattern=".*\S.*" />
              </Field>
              <Field label="Provider">
                <Select
                  label="Provider"
                  value={provider}
                  change={(next) => {
                    setMode("webhook");
                    select(next);
                  }}
                  items={{ slack: "Slack", linear: "Linear", github: "GitHub", webhook: "Webhook" }}
                />
              </Field>
              <div className="ps-stack" key={provider}>
                {provider === "slack" && (
                  <Field label="Slack delivery">
                    <Select
                      label="Slack delivery"
                      items={
                        desktop
                          ? { webhook: "Incoming webhook", bot: "Bot" }
                          : { webhook: "Incoming webhook", bot: "Bot", interactive: "Interactive bot" }
                      }
                      value={mode}
                      change={setMode}
                    />
                  </Field>
                )}
                {desktop && provider === "slack" && (
                  <TeamAccess>
                    You can send alerts to Slack here. Responding from Slack needs a team workspace.
                  </TeamAccess>
                )}
                {provider === "slack" && mode !== "webhook" ? (
                  <SlackBot key={mode} interactive={mode === "interactive"} />
                ) : ["slack", "webhook"].includes(provider) ? (
                  <>
                    <Field label="Webhook URL">
                      <input
                        type="url"
                        name="url"
                        required
                        autoComplete="off"
                        pattern={provider === "slack" ? "https://hooks\\.slack\\.com/.*" : "https://.+"}
                        title={
                          provider === "slack"
                            ? "Use an HTTPS URL from hooks.slack.com"
                            : "Use an HTTPS destination"
                        }
                        placeholder={provider === "slack" ? "https://hooks.slack.com/services/…" : "https://"}
                      />
                    </Field>
                    {provider === "webhook" && (
                      <Field label="Signing secret">
                        <input
                          type="password"
                          required
                          autoComplete="new-password"
                          minLength={16}
                          name="secret"
                        />
                      </Field>
                    )}
                  </>
                ) : (
                  <>
                    <Field label={provider === "linear" ? "Team ID" : "Repository (owner/name)"}>
                      <input
                        required
                        name={provider === "linear" ? "team_id" : "repo"}
                        pattern={
                          provider === "linear"
                            ? "[a-fA-F0-9]{8}(-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}"
                            : "[\\w.\\-]+/[\\w.\\-]+"
                        }
                        title={provider === "linear" ? "Use the team's UUID" : "Use owner/repository"}
                      />
                    </Field>
                    <Field label="Access token">
                      <input
                        required
                        type="password"
                        name="token"
                        maxLength={4096}
                        autoComplete="new-password"
                      />
                    </Field>
                  </>
                )}
              </div>
            </fieldset>
            {task.error && !edited && (
              <p role="alert" className="ps-critical">
                {task.error}
              </p>
            )}
            <Submit busy={task.busy}>Save channel</Submit>
          </form>
        </Dialog>
      )}
    </>
  );
}

const historyDays = 30;
const oneDay = 86_400_000;
const alertPageSize = 100;
const states = [
  { id: "firing", icon: BellRing, label: "Firing", ink: "var(--accent-graphic)" },
  { id: "pending", icon: Clock3, label: "Pending", ink: "var(--chart-4)" },
  { id: "ok", icon: CircleCheck, label: "OK", ink: "var(--chart-3)" },
  { id: "snoozed", icon: BellOff, label: "Snoozed", ink: "var(--chart-2)" },
];

function StateWheel({
  rules,
  selected,
  select,
}: {
  rules?: Saved[];
  selected: string;
  select: (state: string) => void;
}) {
  const [hover, preview] = useState<string>();
  const enabled = rules?.filter((rule) => rule.enabled);
  const total = enabled?.length || 0;
  const groups = states.map((state) => ({
    ...state,
    count: enabled?.filter((rule) => rule.current_state === state.id).length,
  }));
  const active = groups.find(({ id }) => id === (hover ?? selected));
  return (
    <div className="ps-state-wheel">
      <div className="ps-check-mix">
        <svg viewBox="0 0 100 100" aria-hidden="true" fill="none" strokeWidth="9">
          <circle cx="50" cy="50" r="43" stroke="var(--border-default)" />
          {groups.map(({ id, count, ink }, index) => {
            if (!count) return null;
            const share = (100 * count) / total;
            const start = (100 * groups.slice(0, index).reduce((n, g) => n + (g.count ?? 0), 0)) / total;
            const span = count === total ? share : share - Math.min(1, share / 6);
            return (
              <circle
                key={id}
                cx="50"
                cy="50"
                r="43"
                pathLength="100"
                data-emphasis={active ? id === active.id : undefined}
                stroke={ink}
                strokeDasharray={span + " 100"}
                strokeDashoffset={-start}
                transform="rotate(-90 50 50)"
              />
            );
          })}
        </svg>
        <strong>
          <PlanningReading value={enabled ? num(active?.count ?? total) : "—"} />
        </strong>
        <small>{active?.label ?? "Enabled"}</small>
      </div>
      <div
        className="ps-readings-values"
        role="group"
        aria-label="Filter checks by state"
        onKeyDown={(event) => stepReading(event, "horizontal")}
      >
        {groups.map(({ id, label, count, icon: Icon, ink }) => (
          <button
            key={id}
            type="button"
            title={"Filter rules by state · " + label}
            aria-pressed={selected === id}
            onPointerEnter={(event) => {
              if (event.pointerType === "mouse") preview(id);
            }}
            onPointerLeave={() => preview(undefined)}
            onFocus={(event) => {
              if (event.currentTarget.matches(":focus-visible")) preview(id);
            }}
            onBlur={() => preview(undefined)}
            onClick={() => select(id)}
          >
            <span>
              <Icon size={15} aria-hidden="true" color={ink} />
              {label}
            </span>
            <strong>{count == null ? "—" : num(count)}</strong>
          </button>
        ))}
      </div>
    </div>
  );
}

// A date filter needs its own cursor. Filtering just the loaded pages can
// report an empty day even when more alerts are available for it.
function useFiringLog(day?: string | null) {
  const range = day
    ? "&" +
      new URLSearchParams({
        from: day + "T00:00:00Z",
        to: new Date(Date.parse(day) + oneDay).toISOString(),
      })
    : "";
  const { data, error, mutate, isLoading, isValidating, setSize } = useSWRInfinite<Alert[], Error>(
    (i, last: Alert[] | null) => {
      if (day === null || (last && last.length < alertPageSize)) return null;
      return "/v1/alerts?limit=" + alertPageSize + range + (i && last ? "&cursor=" + last.at(-1)?.id : "");
    },
    (path: string) => api<Alert[]>(path),
    { revalidateOnFocus: false, shouldRetryOnError: false },
  );
  return {
    data: useMemo(() => data?.flat(), [data]),
    loading: isLoading,
    error: error?.message ?? null,
    refreshing: isValidating,
    reload: () => void mutate(),
    more: data?.at(-1)?.length === alertPageSize,
    loadMore: () => void setSize((n) => n + 1),
  };
}

// Group once per page change. UTC day boundaries match dates in the firing log and shared links.
function incidentHistory(alerts: Alert[], today: number) {
  const first = today - historyDays + 1;
  const days = Array.from({ length: historyDays }, (_, i) => ({
    date: new Date((first + i) * oneDay).toISOString().slice(0, 10),
    count: 0,
  }));
  const byRule = new Map<string, { total: number; daily: number[] }>();
  let total = 0;
  for (const a of alerts) {
    const index = Math.floor(Date.parse(a.fired_at) / oneDay) - first;
    const day = days[index];
    if (!day) continue;
    day.count++;
    total++;
    const rule = byRule.get(a.check_rule_id) ?? { total: 0, daily: Array<number>(historyDays).fill(0) };
    rule.daily[index] = (rule.daily[index] ?? 0) + 1;
    rule.total++;
    byRule.set(a.check_rule_id, rule);
  }
  return { days, total, byRule, first: first * oneDay };
}

function IncidentChart({
  highlight,
  filtered,
  history,
  selected,
  partial,
  ready,
  probe,
  setProbe,
}: {
  highlight?: Saved;
  filtered: boolean;
  history: ReturnType<typeof incidentHistory>;
  selected: string | null;
  partial: boolean;
  ready: boolean;
  probe?: number;
  setProbe: (date?: number) => void;
}) {
  const { setParams } = useApp();
  const { days, total } = history;
  const max = Math.max(1, ...days.map((day) => day.count));
  const active = probe ?? days.findIndex((day) => day.date === selected);
  const current = days[active];
  const traced = highlight && ready && !current ? highlight : undefined;
  const trace = traced && history.byRule.get(traced.id);
  const label = current
    ? date(current.date) + " UTC"
    : filtered
      ? "Filtered checks · 30d"
      : "Daily incidents · 30d";
  const n = current?.count ?? total;
  const quantity = ready ? num(n) + (partial ? " loaded" : n === 1 ? " incident" : " incidents") : "—";
  const peak = ready && !partial ? days.findLast((day) => day.count === max) : undefined;
  function inspect(day?: string) {
    setProbe(undefined);
    setParams({ tab: "alerts", alertDate: day ?? null, alert: null, ruleId: null, drawer: null });
  }
  const indexAt = (e: React.MouseEvent<HTMLButtonElement>) => {
    const bounds = e.currentTarget.getBoundingClientRect();
    return Math.max(
      0,
      Math.min(days.length - 1, Math.floor(((e.clientX - bounds.left) * days.length) / bounds.width)),
    );
  };
  return (
    <div className="ps-incident-daily" data-tracing={!!traced}>
      <div className="ps-split">
        <span>
          <strong>{traced ? answerText(traced.name, kinds[traced.rule_type]) : label}</strong>{" "}
          <small>
            {traced ? num(trace?.total ?? 0) + " of " : ""}
            {quantity}
          </small>
        </span>
        {peak && (
          <button
            className="ps-incident-peak"
            type="button"
            aria-label={"Peak " + num(peak.count) + "/day on " + date(peak.date) + " UTC"}
            onPointerEnter={(e) => {
              if (e.pointerType === "mouse") setProbe(days.indexOf(peak));
            }}
            onPointerLeave={() => setProbe(undefined)}
            onFocus={(e) => {
              if (e.currentTarget.matches(":focus-visible")) setProbe(days.indexOf(peak));
            }}
            onBlur={() => setProbe(undefined)}
            onClick={() => inspect(peak.date)}
          >
            Peak {num(peak.count)}/day <ArrowUpRight size={14} aria-hidden />
          </button>
        )}
      </div>
      <button
        type="button"
        className="ps-incident-chart"
        aria-label={label + " " + quantity}
        aria-description="Use arrow keys to compare days. Page Up and Page Down skip quiet days. Press Enter to open the firing log."
        onPointerMove={(e) => {
          if (e.pointerType !== "touch") setProbe(indexAt(e));
        }}
        onPointerLeave={() => setProbe(undefined)}
        onBlur={() => setProbe(undefined)}
        onKeyDown={(e) => {
          if (e.key === "PageUp" || e.key === "PageDown") {
            e.preventDefault();
            const direction = e.key === "PageUp" ? -1 : 1;
            const start = active < 0 && direction < 0 ? 0 : active;
            for (let step = 1; step <= days.length; step++) {
              const index = (start + step * direction + days.length) % days.length;
              if (days[index]?.count) {
                setProbe(index);
                break;
              }
            }
            return;
          }
          if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) return;
          e.preventDefault();
          if (e.key === "End") setProbe(days.length - 1);
          else if (e.key === "Home") setProbe(0);
          else if (e.key === "ArrowRight") setProbe((active + 1) % days.length);
          else setProbe(active <= 0 ? days.length - 1 : active - 1);
        }}
        onClick={(e) => inspect((e.detail ? days[indexAt(e)] : current)?.date)}
      >
        <span className="ps-incidents" aria-hidden="true">
          {days.map((day, i) => (
            <span
              key={day.date}
              data-current={i === active}
              data-loading={!ready}
              data-distance={active < 0 ? undefined : Math.abs(i - active)}
            >
              <i style={{ height: (100 * day.count) / max + "%" }} />
              <b style={{ height: (100 * (trace?.daily[i] ?? 0)) / max + "%" }} />
            </span>
          ))}
        </span>
      </button>
      <span className="ps-axis-dates" aria-hidden="true">
        {[0, 7, 14, 21, 28].map((i) => (
          <span key={i} style={{ left: (100 * (i + 0.5)) / days.length + "%" }}>
            {shortDay(days[i]!.date)}
          </span>
        ))}
      </span>
    </div>
  );
}

function triggerText(rule: Draft) {
  const c = rule.condition;
  const metric = str(c.metric);
  const label = metrics[metric] || human(metric);
  const op = str(c.comparator ?? c.operator, "gt");
  const threshold = c.degraded_threshold ?? c.threshold ?? c.critical_threshold;
  switch (rule.rule_type) {
    case "ai_error_budget_burn":
      return (
        (metric === "error_cost_usd" ? "Error costs" : "AI failures") +
        " reach " +
        str(threshold, "6") +
        "× the allowed rate"
      );
    case "anomaly_burst":
      return (
        (label || "Activity") +
        " " +
        (c.direction === "lower" ? "falls below" : c.direction === "both" ? "moves outside" : "rises above") +
        " the usual range"
      );
    case "competitor_trigger":
      return "Competitor threat score reaches " + str(c.min_threat_score, "60");
    case "bet_outcome_guardrail":
      return "A bet falls behind its target or exceeds a safety limit";
    case "threshold_ratio":
      if (
        label &&
        typeof threshold === "number" &&
        c.mode !== "rolling_baseline_delta" &&
        ["gt", "lt", "gte", "lte"].includes(op)
      )
        return label + " " + comparisons[op]?.toLowerCase() + " " + readingText(threshold, ruleUnit(rule));
      return label + " changes from its usual level";
  }
}
function TriggerSummary({ rule }: { rule: Saved }) {
  return <small className="rule-trigger">{triggerText(rule)}</small>;
}
function alertReading(alert: Alert, rule?: Saved, threshold = false) {
  const n = threshold ? alert.threshold_value : alert.triggered_value;
  if (n == null) return "—";
  if (rule?.rule_type === "ai_error_budget_burn") return readingText(n, "×");
  if (
    rule &&
    threshold &&
    (rule.condition.mode === "rolling_baseline_delta" || str(rule.condition.comparator).startsWith("rel_"))
  )
    return readingText(n, "%");
  return readingText(n, rule && rule.rule_type !== "bet_outcome_guardrail" ? ruleUnit(rule) : "");
}

function ThresholdGap({ alert, rule }: { alert: Alert; rule?: Saved }) {
  const { triggered_value: actual, threshold_value: limit } = alert;
  // Relative comparisons and guardrails can report incompatible units.
  if (
    !rule ||
    actual == null ||
    limit == null ||
    !Number.isFinite(actual) ||
    !Number.isFinite(limit) ||
    actual < 0 ||
    limit < 0 ||
    actual === limit
  )
    return null;
  if (
    rule.rule_type !== "ai_error_budget_burn" &&
    !(
      rule.rule_type === "threshold_ratio" &&
      rule.condition.mode !== "rolling_baseline_delta" &&
      ["gt", "gte", "lt", "lte"].includes(str(rule.condition.comparator ?? rule.condition.operator, "gt"))
    )
  )
    return null;
  const unit = rule.rule_type === "ai_error_budget_burn" ? "×" : ruleUnit(rule);
  const difference = Math.abs(actual - limit);
  const amount =
    unit === "%"
      ? readingText(difference, "") + (difference === 1 ? " point" : " points")
      : readingText(difference, unit);
  const peak = unit === "%" && Math.max(actual, limit) <= 100 ? 100 : Math.max(actual, limit) * 1.1;
  return (
    <div className="ps-rule-gap">
      <div aria-hidden="true">
        <i style={{ width: (actual / peak) * 100 + "%" }} />
        <i style={{ left: (limit / peak) * 100 + "%" }} />
      </div>
      <small>
        {amount} {actual < limit ? "below" : "above"} the threshold when this fired
      </small>
    </div>
  );
}

function ReviewRule({ rule, alert }: { rule: Saved; alert?: Alert }) {
  const { go } = useApp();
  const bet = rule.rule_type === "bet_outcome_guardrail";
  const competitor = rule.rule_type === "competitor_trigger";
  const ai = rule.rule_type === "ai_error_budget_burn";
  const inspect = () => {
    const query = alert?.explorer_deep_link_pql ?? rule.pql_query;
    go("/signals", {
      q: rule.surface_id ? "surface_id:" + rule.surface_id + (query ? " (" + query + ")" : "") : query,
      mode: ai ? "ai_traces" : "raw_signals",
      ...(alert
        ? {
            from: new Date(Date.parse(alert.fired_at) - 900000).toISOString(),
            to: alert.resolved_at ? new Date(Date.parse(alert.resolved_at) + 900000).toISOString() : "now",
          }
        : {}),
    });
  };
  const action = bet
    ? () =>
        go("/bets", {
          sub: "ledger",
          ...(rule.linked_bet_id ? { drawer: "bet:" + rule.linked_bet_id, tab: "verification" } : {}),
        })
    : competitor
      ? () => go("/competitors", { tab: "diffs" })
      : inspect;
  const active = alert
    ? ["firing", "acknowledged"].includes(alert.status)
    : rule.enabled && rule.current_state === "firing";
  const guidance = bet
    ? "Compare the latest result with the target before committing more time."
    : competitor
      ? "Check whether customers mention the change when they leave."
      : ai
        ? "Look for repeated mistakes across similar requests."
        : "Check which customers and workflows are affected.";
  return (
    <div className="ps-rule-review">
      <strong>{triggerText(rule)}</strong>
      <p>
        {active
          ? guidance
          : alert
            ? "This alert is closed. Review the reports around the time it fired."
            : !rule.enabled
              ? "This check is off. Test it against past results before turning it on."
              : rule.current_state === "snoozed"
                ? "Notifications are on hold until the snooze ends."
                : rule.current_state === "pending"
                  ? "The check is waiting to see whether the change lasts."
                  : "Review what this check covers and test it against recent results."}
      </p>
      <div className="ps-line">
        <button className={active ? "btn primary" : "btn"} onClick={action}>
          {bet
            ? "Check outcomes"
            : competitor
              ? "Review competitor changes"
              : ai
                ? "Review AI answers"
                : "Review matching reports"}
        </button>
        {(bet || competitor) && (
          <button className="ps-link" onClick={inspect}>
            Inspect signals
          </button>
        )}
      </div>
    </div>
  );
}

function IncidentTicks({
  row,
  partial,
  ready,
  probe,
}: {
  row?: { total: number; daily: number[] };
  partial: boolean;
  ready: boolean;
  probe?: number;
}) {
  const max = Math.max(1, ...(row?.daily ?? []));
  return (
    <span
      className="ps-incident-row"
      data-probing={probe != null}
      data-match={probe != null && !!row?.daily[probe]}
    >
      <span>
        {ready ? (probe != null ? (row?.daily[probe] ?? 0) : (row?.total ?? 0)) : "—"}
        {ready && partial ? "+" : ""}
      </span>
      <svg viewBox="0 0 120 18" preserveAspectRatio="none" aria-hidden="true">
        <path d="M0 17H120" stroke="var(--border-default)" strokeWidth="2" strokeDasharray="3 1" />
        {row && (
          <path
            d={row.daily.map((n, i) => (n ? "M" + (4 * i + 1.5) + " 18v-" + (18 * n) / max : "")).join("")}
            stroke="currentColor"
            strokeWidth="3"
          />
        )}
        {probe != null && <rect x={probe * 4} width="3" height="18" fill="currentColor" opacity=".32" />}
      </svg>
    </span>
  );
}

function Catalog() {
  const { params, setParams, go, ask, session } = useApp();
  const canWrite = !session.read_only && ["owner", "product_lead"].includes(session.role);
  const canRespond = !session.read_only && session.role !== "viewer";
  const q = useData<Saved[]>(endpoint),
    log = useFiringLog();
  const rows = q.data ?? [],
    alerts = log.data ?? [];
  const tab =
    params.get("drawer")?.startsWith("alert:") || params.get("alert")
      ? "alerts"
      : ["channels", "alerts"].find((name) => name === params.get("tab")) || "catalog";
  const today = Math.floor(Date.now() / oneDay);
  const [probe, setProbe] = useState<number>();
  const [traceId, traceRule] = useState<string>();
  const requestedDay = tab === "alerts" ? params.get("alertDate") : null;
  const day =
    requestedDay &&
    /^\d{4}-\d{2}-\d{2}$/.test(requestedDay) &&
    Number.isFinite(Date.parse(requestedDay)) &&
    new Date(requestedDay).toISOString().slice(0, 10) === requestedDay
      ? requestedDay
      : null;
  const dateLog = useFiringLog(day);
  const activeLog = day ? dateLog : log;
  const surfaceId = params.get("surfaceId");
  const scope = useData<Surface[]>(surfaceId ? "/v1/surfaces" : null);
  const surfaceName = scope.data?.find((s) => s.id === surfaceId)?.name;
  const state =
      ["firing", "pending", "ok", "muted", "snoozed", "disabled"].find((v) => v === params.get("state")) ||
      "all",
    kind = Object.keys(kinds).find((v) => v === params.get("ruleType")) || "all";
  const filtered = !!surfaceId || kind !== "all" || state !== "all";
  const resetFilters = () => setParams({ state: null, ruleType: null, surfaceId: null });
  const scoped = useMemo(
    () =>
      (q.data ?? []).filter(
        (r) => (!surfaceId || r.surface_id === surfaceId) && (kind === "all" || r.rule_type === kind),
      ),
    [q.data, surfaceId, kind],
  );
  const visible = useMemo(
    () => scoped.filter((r) => state === "all" || (r.enabled ? r.current_state : "disabled") === state),
    [scoped, state],
  );
  const scopeIds = useMemo(
    () => (filtered ? new Set(visible.map((rule) => rule.id)) : null),
    [visible, filtered],
  );
  const history = useMemo(() => {
    const all = log.data ?? [];
    return incidentHistory(scopeIds ? all.filter((entry) => scopeIds.has(entry.check_rule_id)) : all, today);
  }, [log.data, scopeIds, today]);
  const partial = log.more && Date.parse(alerts.at(-1)?.fired_at ?? "") >= history.first;
  const entries = useMemo(() => {
    const all = activeLog.data ?? [];
    return scopeIds ? all.filter((entry) => scopeIds.has(entry.check_rule_id)) : all;
  }, [activeLog.data, scopeIds]);
  const selected = params.get("drawer");
  const alertId = selected?.match(/^alert:(.+)$/)?.[1] ?? params.get("alert");
  const ruleId = selected?.match(/^rule:(.+)$/)?.[1] ?? params.get("ruleId");
  const alert = activeLog.data?.find((a) => a.id === alertId);
  const item = rows.find(
    (r) => "rule:" + r.id === selected || r.id === params.get("ruleId") || r.id === alert?.check_rule_id,
  );
  const task = useTask(),
    [remove, mark] = useState<string>();
  const diff = useDiffs(q.reload);
  const change = item && diff.byTarget.get(item.id);
  const edit = () =>
    go("/rules/new", {
      ...(q.data?.length === 0 ? { template: "burst" } : {}),
      ...(surfaceName ? { fromSurface: surfaceId } : {}),
    });
  const close = () => {
    mark(undefined);
    setParams({ drawer: null, ruleId: null, alert: null, playbook: null });
  };
  const rulesById = new Map(rows.map((r) => [r.id, r]));
  const activeByRule = new Map<string, Alert>();
  for (const incident of alerts) {
    if (!["firing", "acknowledged"].includes(incident.status)) continue;
    const current = activeByRule.get(incident.check_rule_id);
    if (!current || Date.parse(incident.fired_at) > Date.parse(current.fired_at))
      activeByRule.set(incident.check_rule_id, incident);
  }
  const snoozed = item?.current_state === "snoozed";
  useShortcuts({ n: edit });
  return (
    <section className="ps ps-page ps-rules">
      <Head title="Check rules">
        <Button size="sm" finish="smoked" leadingIcon={<Plus />} onClick={edit}>
          {canWrite ? "New rule" : "Backtest a rule"}
        </Button>
      </Head>
      <Tabs
        label="Rule views"
        items={{
          catalog: (
            <>
              <SlidersHorizontal />
              Catalog
            </>
          ),
          alerts: (
            <>
              <BellRing />
              Firing log
            </>
          ),
          channels: (
            <>
              <Radio />
              Channels
            </>
          ),
        }}
        active={tab}
        change={(tab) => setParams({ tab, drawer: null, alert: null, ruleId: null, alertDate: null })}
      />
      {tab === "channels" ? (
        <Channels rules={q.data} />
      ) : (
        <>
          {/* Reserve the chart above the table while the two independent reads settle. */}
          {(q.loading || log.loading || !!rows.length || !!alerts.length) && (
            <div className="ps-box ps-readings">
              <StateWheel
                rules={q.data ? scoped : undefined}
                selected={tab === "catalog" ? state : "all"}
                select={(id) =>
                  setParams({
                    tab: "catalog",
                    state: tab === "catalog" && state === id ? null : id,
                    alert: null,
                    alertDate: null,
                    drawer: null,
                    ruleId: null,
                  })
                }
              />
              <div className="ps-readings-chart">
                <IncidentChart
                  highlight={tab === "catalog" ? visible.find((r) => r.id === traceId) : undefined}
                  probe={probe}
                  setProbe={setProbe}
                  filtered={filtered}
                  history={history}
                  selected={day}
                  partial={partial}
                  ready={!!log.data && (!filtered || !!q.data)}
                />
              </div>
            </div>
          )}
          {partial && (
            <div className="ps-split">
              <small>
                Counts include the latest {num(alerts.length)} alerts. Earlier days may be incomplete.
              </small>
              <Button size="sm" loading={log.refreshing} onClick={log.loadMore}>
                Load earlier alerts
              </Button>
            </div>
          )}
          {log.error && (tab === "catalog" || !!day) && (
            <div role="alert" className="ps-line">
              <span className="ps-critical">Incident history unavailable. {log.error}</span>
              <button type="button" className="btn" onClick={log.reload}>
                Retry
              </button>
            </div>
          )}
          {tab === "catalog" ? (
            <>
              {(q.loading || !!rows.length || filtered) && (
                <div className="ps-line ps-rule-filters">
                  <Select
                    label="Rule type"
                    items={{ all: "All types", ...kinds }}
                    value={kind}
                    change={(ruleType) => setParams({ ruleType: ruleType === "all" ? null : ruleType })}
                  />
                  <Select
                    label="Rule state"
                    items={{
                      all: "All states",
                      ...options(["firing", "pending", "ok", "muted", "snoozed", "disabled"]),
                    }}
                    value={state}
                    change={(state) => setParams({ state: state === "all" ? null : state })}
                  />
                  {surfaceId && (
                    <Button
                      size="sm"
                      leadingIcon={<X />}
                      aria-label={"Remove surface filter · " + (surfaceName ?? "Selected surface")}
                      onClick={() => setParams({ surfaceId: null })}
                    >
                      {surfaceName ?? "Selected surface"}
                    </Button>
                  )}
                  {filtered && (
                    <button type="button" className="btn ghost" onClick={resetFilters}>
                      Clear filters
                    </button>
                  )}
                  <span className="ps-grow" />
                  <Button
                    size="sm"
                    leadingIcon={<RefreshCw />}
                    aria-label="Refresh"
                    title="Refresh"
                    loading={q.refreshing || log.refreshing}
                    onClick={() => {
                      q.reload();
                      log.reload();
                    }}
                  >
                    <span className="ps-rule-refresh-label">Refresh</span>
                  </Button>
                </div>
              )}
              <Load query={q}>
                {!rows.length ? (
                  <Guidance
                    helper="volt"
                    title={canWrite ? "Set up your first check" : "Try your first backtest"}
                    description={
                      canWrite
                        ? "Try the friction spike template. Test it against recent signals, adjust the threshold and choose where alerts should go."
                        : "You can try templates against recent signals. An owner or product lead can save them in a writable workspace."
                    }
                    action={
                      <button className="btn primary" onClick={edit}>
                        {canWrite ? "Create a rule" : "Try a backtest"}
                      </button>
                    }
                    secondary={
                      <button className="btn" onClick={() => setParams({ tab: "channels" })}>
                        View channels
                      </button>
                    }
                  />
                ) : !visible.length ? (
                  <Guidance
                    icon={SlidersHorizontal}
                    title="No matching checks"
                    description="Clear the current filters to review checks across all surfaces, types and states."
                    action={
                      <button className="btn" onClick={resetFilters}>
                        Show all checks
                      </button>
                    }
                  />
                ) : (
                  <div className="ps-table-wrap">
                    <table className="ps-table ps-checks check-monitor">
                      <thead>
                        <tr>
                          <th>Check rule</th>
                          <th>Status</th>
                          <th>Severity</th>
                          <th>Alert after</th>
                          <th>
                            {probe != null
                              ? shortDay(history.days[probe]!.date) + " UTC"
                              : "Alerts in 30 days"}
                          </th>
                          <th>Last alert</th>
                        </tr>
                      </thead>
                      <TableRows rows={visible}>
                        {(r) => {
                          const open = () => setParams({ drawer: "rule:" + r.id, ruleId: null });
                          const live = activeByRule.get(r.id);
                          const proposal = diff.byTarget.get(r.id);
                          const Mark =
                            r.rule_type === "competitor_trigger"
                              ? Radio
                              : r.rule_type === "anomaly_burst"
                                ? Activity
                                : r.rule_type === "bet_outcome_guardrail"
                                  ? CircleCheck
                                  : ChartNoAxesColumnDecreasing;
                          return (
                            <tr
                              key={r.id}
                              tabIndex={0}
                              data-active={r.id === item?.id}
                              data-state={r.enabled ? r.current_state : "disabled"}
                              onPointerEnter={(event) => {
                                if (event.pointerType === "mouse") traceRule(r.id);
                              }}
                              onPointerLeave={() => traceRule(undefined)}
                              onFocus={(event) => {
                                if (event.target.matches(":focus-visible")) traceRule(r.id);
                              }}
                              onBlur={() => traceRule(undefined)}
                              onClick={open}
                              onKeyDown={(e) =>
                                rowKey(e, open, () => {
                                  open();
                                  ask("Explain the threshold for " + r.name);
                                })
                              }
                            >
                              <td className="ps-description">
                                <span className="check-indicator" aria-hidden="true">
                                  <Mark />
                                </span>
                                <strong>{answerText(r.name, kinds[r.rule_type])}</strong>
                                <br />
                                <TriggerSummary rule={r} />
                                <small className="ps-narrow-only">
                                  {human(r.severity)} · {alertDelay(r.for_duration_sec)}
                                </small>
                                {proposal && (
                                  <div>
                                    <DiffChip mutation={proposal} onChange={diff.changed} />
                                  </div>
                                )}
                              </td>
                              <td>
                                {r.enabled && r.current_state === "firing" ? (
                                  <button
                                    type="button"
                                    className="ps-review-alert"
                                    aria-label={"Review alert for " + answerText(r.name, kinds[r.rule_type])}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      if (live)
                                        setParams({
                                          drawer: "alert:" + live.id,
                                          alert: null,
                                          ruleId: null,
                                          playbook: null,
                                          alertDate: null,
                                        });
                                      else open();
                                    }}
                                  >
                                    Review alert <ArrowUpRight aria-hidden size={14} />
                                  </button>
                                ) : (
                                  <Status state={r.enabled ? r.current_state : "disabled"} />
                                )}
                                {log.data && (
                                  <small className="ps-narrow-only">
                                    {probe != null
                                      ? num(history.byRule.get(r.id)?.daily[probe] ?? 0) +
                                        " · " +
                                        shortDay(history.days[probe]!.date)
                                      : num(history.byRule.get(r.id)?.total ?? 0) +
                                        " " +
                                        (partial ? "loaded" : "in 30d")}
                                  </small>
                                )}
                              </td>
                              <td>{human(r.severity)}</td>
                              <td>{alertDelay(r.for_duration_sec)}</td>
                              <td>
                                <IncidentTicks
                                  probe={probe}
                                  row={history.byRule.get(r.id)}
                                  partial={partial}
                                  ready={!!log.data}
                                />
                              </td>
                              <td>{r.last_fired_at ? timeAgo(r.last_fired_at) : "—"}</td>
                            </tr>
                          );
                        }}
                      </TableRows>
                    </table>
                  </div>
                )}
              </Load>
            </>
          ) : (
            <Load query={filtered && (q.loading || q.error) ? q : activeLog}>
              {filtered && (
                <div className="ps-line ps-log-filters">
                  <SlidersHorizontal aria-hidden size={15} />
                  <span>
                    {visible.length} matching {visible.length === 1 ? "check" : "checks"}
                  </span>
                  {surfaceId && <small>{surfaceName ?? "Selected surface"}</small>}
                  {kind !== "all" && <small>{kinds[kind as keyof typeof kinds]}</small>}
                  {state !== "all" && <small>Currently {state === "ok" ? "OK" : state}</small>}
                  <button className="ps-link" type="button" onClick={resetFilters}>
                    Clear filters
                  </button>
                </div>
              )}
              {day && !!entries.length && (
                <div className="ps-line">
                  <Button
                    size="sm"
                    trailingIcon={<X size={14} />}
                    onClick={() => setParams({ alertDate: null })}
                    aria-description="Show all dates"
                    title="Show all dates"
                  >
                    {date(day)} UTC
                  </Button>
                  <small>
                    {entries.length}
                    {activeLog.more ? "+" : ""} {entries.length === 1 ? "alert" : "alerts"}
                  </small>
                </div>
              )}
              {!entries.length ? (
                filtered ? (
                  <Guidance
                    icon={Clock3}
                    title="No matching alerts"
                    description={
                      (day ? date(day) + " UTC. " : "") +
                      (activeLog.more
                        ? "Load earlier alerts or clear the check filters."
                        : "Clear the check filters to see alerts from other checks.")
                    }
                    action={
                      day ? (
                        <button className="btn" onClick={() => setParams({ alertDate: null })}>
                          Show all dates
                        </button>
                      ) : undefined
                    }
                  />
                ) : day ? (
                  <Guidance
                    icon={Clock3}
                    title="No alerts found for this day"
                    description={
                      "No checks fired on " +
                      date(day) +
                      " UTC. Review the full log to see activity on other dates."
                    }
                    action={
                      <button className="btn" onClick={() => setParams({ alertDate: null })}>
                        Show all dates
                      </button>
                    }
                  />
                ) : (
                  <Guidance
                    icon={BellRing}
                    title="No alerts have fired"
                    description={
                      q.data?.length === 0
                        ? "Add a check to start monitoring. Its alerts will appear here, even without a notification channel."
                        : "When a check fires, you’ll see the observed value, threshold and time here."
                    }
                    action={
                      <button
                        className="btn"
                        onClick={() => setParams({ tab: "catalog", ruleId: null, alert: null, drawer: null })}
                      >
                        Review checks
                      </button>
                    }
                    secondary={
                      <button className="btn" onClick={log.reload} disabled={log.refreshing}>
                        <RefreshCw /> Refresh log
                      </button>
                    }
                  />
                )
              ) : (
                <div className="ps-table-wrap">
                  <table className="ps-table ps-checks">
                    <thead>
                      <tr>
                        <th>Alert</th>
                        <th>State</th>
                        <th>Severity</th>
                        <th>Observed</th>
                        <th>Threshold</th>
                        <th>Fired</th>
                      </tr>
                    </thead>
                    <TableRows rows={entries}>
                      {(a) => {
                        const open = () => setParams({ drawer: "alert:" + a.id, alert: null });
                        return (
                          <tr
                            key={a.id}
                            tabIndex={0}
                            data-active={a.id === alert?.id}
                            onClick={open}
                            onKeyDown={(e) => rowKey(e, open)}
                          >
                            <td className="ps-description">
                              <strong>{answerText(a.title, "Alert")}</strong>
                              <small className="ps-narrow-only">
                                {a.triggered_value != null &&
                                  "Observed " + alertReading(a, rulesById.get(a.check_rule_id))}
                                {a.triggered_value != null && a.threshold_value != null && " · "}
                                {a.threshold_value != null &&
                                  "Limit " + alertReading(a, rulesById.get(a.check_rule_id), true)}
                              </small>
                              <small className="ps-narrow-only">
                                {human(a.severity)} · {date(a.fired_at, true)}
                              </small>
                            </td>
                            <td>
                              <Status state={a.status} />
                            </td>
                            <td>
                              <Status state={a.severity} />
                            </td>
                            <td>{alertReading(a, rulesById.get(a.check_rule_id))}</td>
                            <td>{alertReading(a, rulesById.get(a.check_rule_id), true)}</td>
                            <td>{date(a.fired_at, true)}</td>
                          </tr>
                        );
                      }}
                    </TableRows>
                  </table>
                </div>
              )}
              {activeLog.more && (!partial || !!day) && (
                <Button size="sm" loading={activeLog.refreshing} onClick={activeLog.loadMore}>
                  {day ? "Load more from this day" : "Load earlier alerts"}
                </Button>
              )}
            </Load>
          )}
        </>
      )}
      {!item && !alert && !!(alertId || ruleId) && (
        <Dialog drawer title={alertId ? "Alert details" : "Check rule"} close={close}>
          <Load query={alertId ? activeLog : q} rows={3}>
            {alertId && activeLog.more ? (
              <Guidance
                compact
                icon={BellRing}
                title="This alert is outside the loaded history"
                description="Load earlier alerts to look for it, or return to the firing log."
                action={
                  <button className="btn" onClick={activeLog.loadMore} disabled={activeLog.refreshing}>
                    {activeLog.refreshing ? "Loading…" : "Load earlier alerts"}
                  </button>
                }
                secondary={
                  <button className="btn" onClick={close}>
                    Back to log
                  </button>
                }
              />
            ) : (
              <Guidance
                compact
                icon={CircleAlert}
                title={alertId ? "Alert unavailable" : "Check unavailable"}
                description="This link may be out of date or belong to a different workspace."
                action={
                  <button className="btn" onClick={close}>
                    {alertId ? "Back to log" : "Back to catalog"}
                  </button>
                }
              />
            )}
          </Load>
        </Dialog>
      )}
      {(item || alert) && (
        <Dialog
          drawer
          title={alert ? "Alert details" : "Check rule"}
          close={close}
          navigation={
            alert
              ? triage(entries, alert.id, (r) => setParams({ drawer: "alert:" + r.id, alert: null }))
              : triage(visible, item?.id, (r) => setParams({ drawer: "rule:" + r.id, ruleId: null }))
          }
        >
          <h2>{answerText(alert?.title || item?.name, "Check rule")}</h2>
          {alert && (
            <>
              <div className="ps-line">
                <Status state={alert.status} />
                <Status state={alert.severity} />
                <small>{date(alert.fired_at, true)} UTC</small>
              </div>
              <Stats
                items={[
                  ["When the alert fired", alertReading(alert, item)],
                  ["Alert threshold", alertReading(alert, item, true)],
                ]}
              />
              <ThresholdGap alert={alert} rule={item} />
              {answerText(alert.enrichment?.quote) && (
                <p className="ps-quote">{answerText(alert.enrichment?.quote)}</p>
              )}
              {item && <ReviewRule rule={item} alert={alert} />}
              {canRespond && (alert.status === "firing" || alert.status === "acknowledged") && (
                <p className="ps-muted">
                  {alert.status === "firing" && "Acknowledge to let your team know you’re looking into it. "}
                  Resolve once you’ve confirmed the problem is fixed.
                </p>
              )}
              <div className="ps-line">
                {canRespond &&
                  ["ack", "resolve"].map(
                    (action) =>
                      (alert.status === "firing" ||
                        (alert.status === "acknowledged" && action === "resolve")) && (
                        <button
                          className="btn"
                          key={action}
                          disabled={task.busy}
                          onClick={() =>
                            task.run(async () => {
                              await api("/v1/alerts/" + alert.id + "/" + action, {});
                              log.reload();
                              if (day) dateLog.reload();
                              q.reload();
                            }, "Alert updated")
                          }
                        >
                          <Check />
                          {action === "ack" ? "Acknowledge" : "Resolve"}
                        </button>
                      ),
                  )}
              </div>
            </>
          )}
          {item && (
            <>
              <div className="ps-line">
                <Status state={item.enabled ? item.current_state : "disabled"} />
                <small>
                  {kinds[item.rule_type]} · Last evaluated{" "}
                  {item.last_evaluated_at ? timeAgo(item.last_evaluated_at) : "never"}
                </small>
              </div>
              {!alert && <ReviewRule rule={item} />}
              {change && <DiffChip mutation={change} onChange={diff.changed} />}
              <Tabs
                label="Rule details"
                items={{ details: "Details", playbook: "Alert playbook" }}
                active={params.get("playbook") ? "playbook" : "details"}
                change={(k) => setParams({ playbook: k === "playbook" ? 1 : null })}
              />
              {params.get("playbook") ? (
                <Playbook entityType="check_rule" entityId={item.id} />
              ) : (
                <>
                  {item.description && answerText(item.description) !== triggerText(item) && (
                    <p>{answerText(item.description)}</p>
                  )}
                  <div className="ps-line">
                    <button className="btn" onClick={() => go("/rules/" + item.id)}>
                      {canWrite ? "Edit and test rule" : "Test rule"}
                    </button>
                    {canWrite && (
                      <button
                        className="btn"
                        disabled={task.busy}
                        onClick={() =>
                          task.run(async () => {
                            const m = await api<{ id: string }>(endpoint + "/" + item.id + "/auto-tune", {});
                            diff.changed();
                            go("/ai/inbox", { drawer: "mutation:" + m.id });
                          })
                        }
                      >
                        Suggest an adjustment
                      </button>
                    )}
                  </div>
                  <Detail heading="How this check works">
                    <p>
                      Alert after{" "}
                      {item.for_duration_sec ? alertDelay(item.for_duration_sec) : "the first match"}
                    </p>
                    {item.pql_query && <p>{filterSummary(item.pql_query)}</p>}
                    <Detail heading="Technical details">
                      {item.pql_query && <pre>{item.pql_query}</pre>}
                      {alert?.culprit_release_sha && (
                        <p>
                          Related release <code>{alert.culprit_release_sha}</code>
                        </p>
                      )}
                      {Object.entries(item.condition).map(([k, v]) => (
                        <div key={k} className="ps-split">
                          <small>{human(k)}</small>
                          <span>
                            {typeof v === "string" && k === "comparator"
                              ? (comparisons[v] ?? v)
                              : typeof v === "string" && k === "metric"
                                ? (metrics[v] ?? human(v))
                                : value(v)}
                          </span>
                        </div>
                      ))}
                    </Detail>
                  </Detail>
                  {canWrite && (
                    <div className="ps-line">
                      <button
                        className="btn"
                        disabled={task.busy}
                        onClick={() =>
                          task.run(
                            async () => {
                              await api(endpoint + "/" + item.id + "/mute", {
                                muted_until: snoozed ? null : new Date(Date.now() + 86400000).toISOString(),
                              });
                              q.reload();
                            },
                            snoozed ? "Snooze ended" : "Snoozed for a day",
                          )
                        }
                      >
                        {snoozed ? "End snooze" : "Snooze for 24 hours"}
                      </button>
                      <button
                        className="btn"
                        disabled={task.busy}
                        onClick={() =>
                          task.run(
                            async () => {
                              await api(endpoint + "/" + item.id, { enabled: !item.enabled }, "PATCH");
                              q.reload();
                            },
                            item.enabled ? "Check disabled" : "Check enabled",
                          )
                        }
                      >
                        {item.enabled ? "Disable" : "Enable"}
                      </button>
                      <button className="btn ghost" disabled={task.busy} onClick={() => mark(item.id)}>
                        <Trash2 />
                        Delete
                      </button>
                    </div>
                  )}
                  {remove === item.id && (
                    <Dialog title="Delete rule?" close={() => !task.busy && mark(undefined)}>
                      <p>Future evaluations for {item.name} will stop.</p>
                      {task.error && (
                        <p className="ps-critical" role="alert">
                          {task.error}
                        </p>
                      )}
                      <div className="ps-btns">
                        <button className="btn" disabled={task.busy} onClick={() => mark(undefined)}>
                          Cancel
                        </button>
                        <button
                          className="btn ps-delete-rule"
                          disabled={task.busy}
                          aria-busy={task.busy}
                          onClick={() =>
                            task.run(async () => {
                              await api(endpoint + "/" + item.id, undefined, "DELETE");
                              mark(undefined);
                              q.reload();
                              close();
                            }, "Check removed")
                          }
                        >
                          {task.busy && <Spinner size="sm" />} Delete
                        </button>
                      </div>
                    </Dialog>
                  )}
                </>
              )}
            </>
          )}
        </Dialog>
      )}
    </section>
  );
}
export function Rules() {
  const { path } = useApp();
  const segment = path.split("/")[2];
  const q = useData<Saved>(
    segment && segment !== "new" ? endpoint + "/" + encodeURIComponent(segment) : null,
  );
  return segment ? (
    segment === "new" ? (
      <Builder />
    ) : (
      <Load query={q}>{q.data && <Builder key={q.data.id} item={q.data} />}</Load>
    )
  ) : (
    <Catalog />
  );
}
