"use client";
import { useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  CalendarCheck2,
  ChartNoAxesCombined,
  ChartColumn,
  ChartSpline,
  ChartPie,
  Columns3,
  ListChecks,
  MessageSquare,
  ShieldAlert,
  Users,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { motion } from "motion/react";
import { money, num, useApp } from "../shared";
import type { Summary } from "./models";
import { formatReading, makeProbe, TrendChart } from "./trend-chart";
import {
  labelsFor,
  peakInterval,
  shiftWindow,
  ticksFor,
  traceShape,
  type Observations,
  type TrendWindow,
} from "./trend-scale";
import { TrendNavigator } from "./trend-window";

const kpis = [
  {
    key: "active_users",
    name: "Weekly active",
    Icon: Users,
    unit: "count",
    q: "",
    title: "Active users per interval",
  },
  {
    key: "m3_retention_pct",
    name: "Month 3 retention",
    Icon: CalendarCheck2,
    unit: "percent",
    q: "type:adoption",
    title: "Accounts returning on day 60",
  },
  {
    key: "ai_margin_pct",
    name: "Gross margin",
    Icon: ChartPie,
    unit: "percent",
    q: "type:margin_spike",
    title: "AI gross margin",
  },
  {
    key: "arr_at_risk_usd",
    name: "ARR at risk",
    Icon: ShieldAlert,
    unit: "usd",
    q: "severity:(critical OR high)",
    title: "Annual revenue at risk",
  },
  {
    key: "eval_pass_rate",
    name: "Eval pass rate",
    Icon: ListChecks,
    unit: "percent",
    q: "type:eval_fail",
    title: "Evaluations passed",
  },
] as const;

type Kpi = (typeof kpis)[number];

const missing = {
  active_users: "Activity appears when events include user IDs.",
  m3_retention_pct:
    "Day-60 retention needs account activity from 60 to 89 days before the end of this period.",
  ai_margin_pct: "Gross margin needs AI traces with attributed revenue in this period.",
  arr_at_risk_usd: "This trend needs signals linked to an issue and an account.",
  eval_pass_rate: "Pass rate appears when signals include evaluation results.",
};

function display(value: number | null | undefined, unit: Kpi["unit"]) {
  if (value == null) return "—";
  return unit === "percent" ? value.toFixed(1) + "%" : unit === "usd" ? money(value) : num(value);
}

function changeOf(
  metric: Pick<Kpi, "key" | "unit">,
  value: number | null | undefined,
  prev: number | null | undefined,
) {
  if (value == null || prev == null) return null;
  const points = metric.unit === "percent";
  const delta = points
    ? Number(value.toFixed(1)) - Number(prev.toFixed(1))
    : prev
      ? ((value - prev) * 100) / prev
      : 0;
  const change = +delta.toFixed(1);
  const lower = metric.key === "arr_at_risk_usd";
  const tone = !change ? "muted" : change < 0 === lower ? "win" : "loss";
  const sign = change > 0 ? "+" : change < 0 ? "−" : "";
  const text =
    !prev && !points && value > 0 ? "New" : sign + Math.abs(change).toFixed(1) + (points ? " pp" : "%");
  return (
    <b className={tone} title={points ? text.replace(" pp", " percentage points") : undefined}>
      {text}
    </b>
  );
}

function reading(metric: Kpi, stats: Summary | undefined, compare: boolean) {
  const { key } = metric;
  const data = stats?.trend;
  const cohorts = data?.cohorts;
  const cohort = key === "m3_retention_pct";
  const baseline = cohort || key === "arr_at_risk_usd";
  const current = cohort ? cohorts?.values : data?.current[key];
  const previous = !baseline && compare ? data?.previous[key] : undefined;
  const time =
    cohort && cohorts
      ? {
          from: cohorts.from,
          step: cohorts.step,
          to: cohorts.from + cohorts.step * cohorts.values.length,
        }
      : data;
  return {
    ...metric,
    baseline,
    time,
    current: current ?? stats?.sparklines?.[key] ?? [],
    previous: previous?.some(Number.isFinite) ? previous : undefined,
    value: stats?.degraded && !baseline ? null : stats?.[key],
    prior: stats?.degraded && !baseline ? null : stats?.previous?.[key],
  };
}

function MetricPreview({
  current,
  previous,
  unit,
  cursor,
}: {
  current: Observations;
  previous?: Observations;
  unit: Kpi["unit"];
  cursor: ReturnType<typeof makeProbe>;
}) {
  const marker = useRef<SVGCircleElement>(null);
  const { points, path, area } = useMemo(() => {
    // Keep the full chart's scale and leave a break at each missing interval.
    const ticks = ticksFor(previous ? current.concat(previous) : current, unit);
    const high = ticks.at(-1) ?? 0;
    const span = high - (ticks[0] ?? 0);
    return traceShape(current, (v) => (span ? 3 + ((high - v) * 18) / span : 21), 64, 24, 2);
  }, [current, previous, unit]);

  useLayoutEffect(() => {
    const dot = marker.current;
    if (!dot) return;
    const update = ({ index }: { index: number | null }) => {
      const point = index == null ? null : points[index];
      dot.setAttribute("visibility", point ? "visible" : "hidden");
      if (point) dot.setAttribute("transform", `translate(${point.x} ${point.y})`);
    };
    update(cursor.getState());
    return cursor.subscribe(update);
  }, [cursor, points]);

  if (!path) return null;
  return (
    <svg className="metric-preview" viewBox="0 0 68 24" aria-hidden="true">
      <path d={area} fill="currentColor" opacity="0.12" stroke="none" />
      <path d={path} stroke="currentColor" fill="none" vectorEffect="non-scaling-stroke" />
      <circle ref={marker} visibility="hidden" r="3" fill="currentColor" />
    </svg>
  );
}

export function NorthStarKpiStrip({ stats }: { stats?: Summary }) {
  const { params, go, ask, setParams } = useApp();
  const strip = useRef<HTMLDivElement>(null);
  const selectionId = useId();
  const [cursor] = useState(makeProbe);
  const [columns, setColumns] = useState(false);
  const plotType = columns ? "Show lines" : "Show columns";
  const compare = params.get("compare") !== "none";
  const weekly = (params.get("from") || "now-7d") === "now-7d";
  const utc = params.get("tz") === "UTC";
  const metrics = useMemo(
    () =>
      kpis.map((metric) => ({
        ...reading(metric, stats, compare),
        name: metric.key === "active_users" && !weekly ? "Active users" : metric.name,
      })),
    [stats, compare, weekly],
  );
  const selected = metrics.find((metric) => metric.key === params.get("trend")) ?? metrics[0]!;
  const multiple = params.get("trends") === "all";
  const showComparison = params.get("overlay") !== "none";
  const charts = multiple ? metrics : [selected];
  const hasPrior = charts.some((s) => s.previous);
  const zoomButton = useRef<HTMLButtonElement>(null);
  const [range, setRange] = useState<TrendWindow>();
  const length = selected.current.length;
  const peak = !multiple && length >= 8 ? peakInterval(selected.current) : null;
  const canZoom = peak != null;
  const zoom = canZoom && range && range.end <= length ? range : undefined;
  const zoomLabel = zoom ? "Show full trend" : "Zoom to peak";
  const zoomText = zoom
    ? "Full range"
    : peak != null
      ? "Peak " + display(selected.current[peak], selected.unit)
      : "";
  const clearZoom = () => {
    setRange(undefined);
    zoomButton.current?.focus({ preventScroll: true });
  };
  function zoomAt(index: number) {
    const count = Math.max(5, Math.ceil(length / 3));
    setRange(zoom ? undefined : shiftWindow(length, count, index - Math.floor(count / 2)));
  }
  useLayoutEffect(() => {
    setRange(undefined);
  }, [selected.key, multiple, selected.time?.from, selected.time?.to, length, canZoom]);
  const select = (key: Kpi["key"]) => setParams({ trend: key, trends: null });
  const explore = ({ key, q }: Pick<Kpi, "key" | "q">) => {
    const query = params.get("q");
    go("/signals", {
      // Overview and Signals have different default ranges.
      from: params.get("from") || "now-7d",
      q: query && q ? "(" + query + ") AND (" + q + ")" : q || query,
      mode: key === "arr_at_risk_usd" ? "clustered_issues" : "raw_signals",
    });
  };

  useLayoutEffect(() => {
    const outputs = strip.current?.querySelectorAll("output");
    if (!outputs) return;
    const labels = metrics.map(({ current, time, unit }) => {
      const dates = time ? labelsFor(time, utc, current.length).dates : [];
      return current.map((value, i) => ({
        time: dates[i] ?? "Interval " + (i + 1),
        value: formatReading(value, unit),
      }));
    });
    const update = ({ index }: { index: number | null }) => {
      outputs.forEach((output, k) => {
        const item = index == null ? undefined : labels[k]?.[index];
        output.hidden = index == null;
        if (item) {
          output.dataset.date = item.time;
          output.textContent = item.value;
        } else {
          output.dataset.date = "";
          output.textContent = "—";
        }
      });
    };
    update(cursor.getState());
    return cursor.subscribe(update);
  }, [cursor, metrics, utc]);

  const toggle = multiple ? "Show one trend" : "Show all trends";
  return (
    <section aria-label="Key metrics" aria-busy={!stats} className="metric-tray panel" data-all={multiple}>
      <div className="metrics" ref={strip}>
        {metrics.map((item, i) => {
          const { key, name, Icon, unit, value, prior, baseline } = item;
          const selectedNow = selected.key === key;
          return (
            <div key={key} className="metric" data-metric={key} data-active={selectedNow}>
              {selectedNow && (
                <motion.span
                  aria-hidden="true"
                  className="metric-selection"
                  layoutId={selectionId + (multiple ? "-all" : "-single")}
                  initial={false}
                  style={{ borderRadius: 8 }}
                  transition={{ duration: 0.21, ease: [0.2, 0, 0, 1] }}
                />
              )}
              <button
                className="metric-trigger"
                aria-description={
                  compare && value != null && prior != null
                    ? baseline
                      ? "Compared with the saved baseline"
                      : "Compared with the previous period"
                    : undefined
                }
                aria-controls="metric-history"
                aria-keyshortcuts="ArrowLeft ArrowRight ArrowUp ArrowDown Home End"
                aria-pressed={selectedNow}
                title={item.title}
                onClick={() => select(key)}
                onKeyDown={(event) => {
                  if (event.altKey || event.metaKey || event.ctrlKey) return;
                  const move: Record<string, number> = {
                    ArrowDown: (i + 1) % metrics.length,
                    ArrowUp: (i + metrics.length - 1) % metrics.length,
                    ArrowRight: (i + 1) % metrics.length,
                    ArrowLeft: (i + metrics.length - 1) % metrics.length,
                    Home: 0,
                    End: metrics.length - 1,
                  };
                  const next = move[event.key];
                  if (next == null) return;
                  event.preventDefault();
                  strip.current?.querySelectorAll<HTMLButtonElement>(".metric-trigger")[next]?.focus();
                  select(metrics[next]!.key);
                }}
              >
                <span className="metric-head">
                  <Icon aria-hidden="true" size={16} />
                  {name}
                </span>
                <strong className="metric-reading" title={formatReading(value, unit)}>
                  {display(value, unit)}
                  {!multiple && value != null && (
                    <MetricPreview
                      current={item.current}
                      previous={showComparison ? item.previous : undefined}
                      unit={unit}
                      cursor={cursor}
                    />
                  )}
                </strong>
                <span className="metric-change">
                  <span
                    title={
                      (baseline ? "Saved baseline" : "Previous period") + " · " + formatReading(prior, unit)
                    }
                  >
                    {compare && changeOf(item, value, prior)}
                    {compare && value != null && prior != null ? " vs " + display(prior, unit) : null}
                    {stats &&
                      value == null &&
                      (stats.degraded && !baseline
                        ? "Unavailable"
                        : compare && prior != null
                          ? (baseline ? "Baseline " : "Previously ") + display(prior, unit)
                          : "No reading")}
                  </span>
                  <output hidden aria-live="off" />
                </span>
              </button>
              <button
                className="metric-drill icon-btn"
                disabled={!stats}
                aria-label={"Explore signals for " + name}
                title={"Explore signals for " + name}
                onClick={() => explore(item)}
              >
                <ArrowUpRight />
              </button>
            </div>
          );
        })}
      </div>
      <div
        id="metric-history"
        data-metric={multiple ? undefined : selected.key}
        data-zoomed={!!zoom}
        onKeyDown={(event) => {
          if (zoom && event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            clearZoom();
          }
        }}
      >
        <div className="metric-toolbar">
          <h2 className="trend-key">{multiple ? "All trends" : selected.title}</h2>
          {hasPrior && (
            <button
              className="trend-key previous"
              aria-pressed={showComparison}
              title={showComparison ? "Hide the previous period" : "Show the previous period"}
              onClick={() => setParams({ overlay: showComparison ? "none" : null })}
            >
              Previous<span> period</span>
            </button>
          )}
          <div className="actions">
            {peak != null && (
              <button
                type="button"
                ref={zoomButton}
                className="btn ghost metric-zoom"
                title={zoomLabel + " · " + formatReading(selected.current[peak], selected.unit)}
                aria-label={zoomText + " · " + zoomLabel}
                aria-expanded={!!zoom}
                onClick={() => zoomAt(peak)}
              >
                {zoom ? <ZoomOut /> : <ZoomIn />}
                <span>{zoomText}</span>
              </button>
            )}
            <button
              className="btn ghost metric-ask"
              disabled={!stats}
              aria-label={"Ask about " + selected.name}
              title={"Ask about " + selected.name + " · Shift-click to edit"}
              onClick={(e) =>
                ask(
                  selected.value == null
                    ? "What data do I need to measure " + selected.name + " in this workspace?"
                    : "Explain the change in " +
                        selected.name +
                        " for this period. Which product areas contributed? Recommend one next step and a way to measure it.",
                  {
                    draft: e.shiftKey,
                    lens: selected.key === "ai_margin_pct" ? "unit_economics_cfo" : "outcome_auditor",
                  },
                )
              }
            >
              <MessageSquare />
              <span>Ask</span>
            </button>
            <button
              className="icon-btn metric-mode"
              aria-label={plotType}
              title={plotType}
              aria-controls="metric-history"
              disabled={!stats || !charts.some((series) => series.current.some(Number.isFinite))}
              onClick={() => setColumns(!columns)}
            >
              <span className="state-icons" aria-hidden="true" data-alternate={columns}>
                <ChartColumn />
                <ChartSpline />
              </span>
            </button>
            <button
              className="icon-btn"
              aria-label={toggle}
              aria-controls="metric-history"
              aria-pressed={multiple}
              disabled={!stats}
              title={toggle}
              onClick={() => setParams({ trends: multiple ? null : "all" })}
            >
              <span className="state-icons" aria-hidden="true" data-alternate={multiple}>
                <Columns3 />
                <ChartNoAxesCombined />
              </span>
            </button>
          </div>
        </div>
        <div className="trend-panels" data-multiple={multiple}>
          {charts.map(({ key, title, unit, current, time, previous }) => (
            <div key={key} data-metric={key}>
              {multiple && (
                <button className="trend-focus" disabled={!stats} onClick={() => select(key)}>
                  {title}
                </button>
              )}
              {!stats ? (
                // Keep the same responsive date axis while the readings load.
                <div className="trend-chart" aria-hidden="true">
                  <div className="metric-pending" />
                  <div className="trend-dates" />
                </div>
              ) : current.some(Number.isFinite) || (showComparison && previous) ? (
                <TrendChart
                  source={key}
                  label={title}
                  unit={unit}
                  values={current}
                  previous={showComparison ? previous : undefined}
                  time={time}
                  linked={cursor}
                  compact={multiple}
                  columns={columns}
                  range={zoom}
                  peak={peak}
                  zoomAt={canZoom ? zoomAt : undefined}
                />
              ) : (
                <div className="metric-missing" role="status">
                  {stats.degraded ? "Trend unavailable" : missing[key]}
                </div>
              )}
            </div>
          ))}
        </div>
        {zoom && (
          <TrendNavigator
            values={selected.current}
            time={selected.time}
            unit={selected.unit}
            utc={utc}
            range={zoom}
            change={setRange}
          />
        )}
      </div>
    </section>
  );
}
