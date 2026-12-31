"use client";
import {
  useRef,
  useState,
  useEffect,
  useLayoutEffect,
  useImperativeHandle,
  type PointerEvent,
  type Ref,
} from "react";
import {
  TrendingUp,
  Percent,
  ChartNoAxesColumn,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Undo2,
  ZoomIn,
} from "lucide-react";
import { useApp, num } from "../shared";
import type { Bucket, ReleaseMarker } from "./models";
import { allowLetters, epoch } from "./url";
import { binCenter, IntervalRuler } from "./interval-ruler";

// Keep series recognizable when filters remove a category or change the sort order.
const colors: Record<string, number> = {
  friction: 1,
  feedback: 2,
  eval_fail: 7,
  margin_spike: 4,
  churn: 5,
  adoption: 3,
  latency_cls: 6,
  competitor_mention: 5,
  release_event: 8,
  distribution: 6,
  gtm_campaign_metric: 6,
  acquisition_funnel_drop: 9,
  viral_referral_event: 3,
  critical: 1,
  high: 4,
  medium: 2,
  low: 3,
  info: 8,
  feature_adoption: 3,
  funnel_dropoff: 4,
  ux_friction: 1,
  token_cogs_bleed: 5,
  rage_click: 7,
  latency_cls_spike: 6,
  ai_eval_regression: 2,
  churn_reason: 1,
  support_ticket: 8,
  user_interview: 6,
  sales_objection: 4,
  community_post: 3,
  nps_csat_feedback: 7,
  github_issue: 5,
  linear_issue: 2,
};
const spelling: Record<string, string> = {
  gtm_campaign_metric: "Campaign result",
  acquisition_funnel_drop: "Acquisition drop-off",
  gtm_attribution: "Campaign tracking",
  ai_eval_regression: "AI quality drop",
  ux_friction: "UX friction",
  token_cogs_bleed: "High AI costs",
  latency_cls_spike: "Slower or unstable page",
  latency_cls: "Page performance",
  github_issue: "GitHub issue",
  nps_csat_feedback: "NPS / CSAT feedback",
};
export const seriesLabel = (name: string) =>
  name ? (spelling[name] ?? name.charAt(0).toUpperCase() + name.slice(1).replaceAll("_", " ")) : "Signal";
export const seriesColor = (name: string) => "var(--signal-" + (colors[name] ?? 8) + ")";

// Both investigation charts plot counts. Reserve headroom and keep every grid line
// on an integer count, even for the single-signal case.
export function countScale(peak: number) {
  if (peak === 0) return { max: 1, ticks: [0] };
  const target = (peak + 1) / 4;
  const order = 10 ** Math.floor(Math.log10(target));
  const step = Math.ceil(order * ([1, 2, 2.5, 3, 4, 5, 6, 8].find((n) => n * order >= target) ?? 10));
  const levels = Math.floor(peak / step) + 1;
  return { max: levels * step, ticks: Array.from({ length: levels + 1 }, (_, i) => i * step) };
}

const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
export function CountAxis({ max, ticks, share }: ReturnType<typeof countScale> & { share?: boolean }) {
  return (
    <div className="signal-scale" aria-hidden="true">
      {ticks.map((value) => (
        <span key={value} style={{ bottom: (value * 100) / max + "%" }}>
          <span>
            {value >= 10000 ? compact.format(value) : num(value)}
            {share && "%"}
          </span>
        </span>
      ))}
    </div>
  );
}

// Equal spans keep the legend's trends aligned with the time axis at every zoom.
function SeriesTrend({ data, name }: { data: Bucket[]; name: string }) {
  const n = Math.min(data.length, 18);
  if (n < 2) return null;
  const bins = Array.from({ length: n }, (_, i) => {
    const first = Math.floor((i * data.length) / n);
    const end = Math.floor(((i + 1) * data.length) / n);
    let sum = 0;
    for (let j = first; j < end; j++) sum += data[j]!.groups[name] ?? 0;
    return sum / (end - first);
  });
  const peak = Math.max(...bins, 1);
  const line = bins.map((v, i) => (i * 46) / (n - 1) + "," + (18 - (15 * v) / peak)).join(" ");
  return (
    <svg className="series-trend" viewBox="0 0 46 20" style={{ color: seriesColor(name) }} aria-hidden="true">
      <polygon points={"0,20 " + line + " 46,20"} fill="currentColor" opacity=".14" />
      <polyline points={line} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" />
      <line x1="0" x2="0" y1="0" y2="20" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

function clock(tz: string | undefined, duration: number) {
  return new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    second: duration < 60000 ? "2-digit" : undefined,
    hourCycle: "h23",
  });
}

// Keep a uniform time step when the compact layout drops alternating ticks.
export function TimeAxis({ start, end, tz }: { start: number; end: number; tz?: string }) {
  const duration = end - start;
  // Seven days divided into six intervals skips one printed calendar date.
  const week = Math.abs(duration - 7 * 86400000) < 60000;
  const sections = week ? 7 : 6;
  const time = clock(tz, duration / sections);
  const date = new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric" });
  return (
    <div className="ticks" aria-hidden="true" data-week={week}>
      {duration > 0 &&
        Array.from({ length: sections + 1 }, (_, i) => {
          const t = start + (duration * i) / sections;
          const day = duration >= 86400000 && date.format(t);
          const hour = duration < 6 * 86400000 && time.format(t);
          return (
            <span key={i} style={{ left: (i * 100) / sections + "%" }}>
              {day && hour ? day + " " + hour : day || hour}
            </span>
          );
        })}
    </div>
  );
}

type WindowRange = { from: string | null; to: string | null; live: string | null };
type Brush = { anchor: number | null; cursor: number | null; pointer: number | null };
const rest: Brush = { anchor: null, cursor: null, pointer: null };

export type RowProbe = (instant?: number) => void;
export function TelemetryHistogram({
  data,
  releases,
  previous,
  loading,
  rowProbe,
}: {
  data: Bucket[];
  previous?: Bucket[];
  releases: ReleaseMarker[];
  loading: boolean;
  rowProbe?: Ref<RowProbe>;
}) {
  const { params, setParams } = useApp();
  const plot = useRef<HTMLDivElement>(null);
  const selection = useRef<HTMLDivElement>(null);
  const readout = useRef<HTMLDivElement>(null);
  const rangeText = useRef<HTMLSpanElement>(null);
  const currentCount = useRef<HTMLElement>(null);
  const previousCount = useRef<HTMLElement>(null);
  const change = useRef<HTMLElement>(null);
  const priorMarker = useRef<HTMLElement>(null);
  const leader = useRef<HTMLSpanElement>(null);
  const leaderName = useRef<HTMLSpanElement>(null);
  const leaderCount = useRef<HTMLElement>(null);
  const releaseText = useRef<HTMLSpanElement>(null);
  const announcement = useRef<HTMLSpanElement>(null);
  const pin = useRef<HTMLButtonElement>(null);
  const legend = useRef<HTMLDivElement>(null);
  const brush = useRef<Brush>(rest);
  const [history, setHistory] = useState<WindowRange[]>([]);
  const [share, setShare] = useState(false);
  const hidden = new Set((params.get("hiddenSeries") ?? "").split(",").filter(Boolean));
  const collapsed = params.get("chart") === "0";
  const count = (x: Bucket) =>
    hidden.size ? Object.entries(x.groups).reduce((a, [k, n]) => (hidden.has(k) ? a : a + n), 0) : x.count;
  const totals = new Map<string, number>();
  for (const d of data) {
    for (const [key, n] of Object.entries(d.groups)) totals.set(key, (totals.get(key) ?? 0) + n);
  }
  const series = [...totals.keys()].sort((a, b) => totals.get(b)! - totals.get(a)! || a.localeCompare(b));
  const hiddenCount = series.filter((k) => hidden.has(k)).length;
  const allHidden = series.length > 0 && hiddenCount === series.length;
  const values = data.map(count);
  const prior = data.length && !allHidden ? previous?.map(count) : undefined;
  const total = values.reduce((sum, n) => sum + n, 0);
  const prevTotal = prior?.reduce((sum, n) => sum + n, 0);
  const peak = Math.max(0, ...values);
  const peakBin = values.indexOf(peak);
  const scale = share
    ? { max: 100, ticks: [0, 25, 50, 75, 100] }
    : countScale(Math.max(peak, ...(prior ?? [])));
  const max = scale.max;
  const last = data.length - 1;
  const tz = params.get("tz") === "UTC" ? "UTC" : undefined;
  const startTime = epoch(data[0]?.timestamp ?? params.get("from") ?? "now-24h");
  const finish = epoch(params.get("to"));
  const step = data[1] ? epoch(data[1].timestamp) - startTime : finish - startTime;
  // Use exact bucket edges, including for the final interval of a relative window.
  const endTime = data.length ? Math.min(startTime + step * data.length, finish) : finish;
  const time = clock(tz, step);
  const date = new Intl.DateTimeFormat("en-US", { timeZone: tz, month: "short", day: "numeric" });
  const peakAt = startTime + peakBin * step;
  const peakLabel = endTime - startTime > 86400000 ? date.format(peakAt) : time.format(peakAt);
  const inspectPeak =
    !collapsed && !history.length && peak > 0 ? (
      <button
        className="zoom-hint"
        title="Inspect the busiest interval. Drag across the chart to zoom."
        aria-label={"Inspect peak " + num(peak) + " " + peakLabel}
        aria-description={
          num(peak) + " signals on " + date.format(peakAt) + " " + time.format(peakAt) + (tz ? " UTC" : "")
        }
        onClick={() => {
          plot.current?.focus({ preventScroll: true });
          probe(peakBin, null, null, true);
        }}
      >
        <TrendingUp size={14} aria-hidden />
        Peak <b>{num(peak)}</b> <span>{peakLabel}</span>
      </button>
    ) : null;
  const markers = new Map<number, { time: number; labels: string[] }>();
  for (const r of releases) {
    const t = Date.parse(r.deployed_at);
    if (!data.length || !Number.isFinite(t) || t < startTime || t >= endTime) continue;
    const bucket = Math.min(last, Math.floor((t - startTime) / step));
    const label = r.version_tag || r.title || "Deployment";
    const existing = markers.get(bucket);
    if (existing) existing.labels.push(label);
    else markers.set(bucket, { time: t, labels: [label] });
  }
  // Cluster labels into one lane above the grid. Keep the exact marker even
  // when there isn't enough room for its text. The probe lists every release.
  let nextLabel = 0;
  const deployments = [...markers]
    .sort(([a], [b]) => a - b)
    .map(([index, { time, labels }]) => {
      const x = (time - startTime) / (step * data.length);
      const label = x >= nextLabel && x < 0.88;
      if (label) nextLabel = x + 0.12;
      return { index, x, labels, label };
    });

  function index(e: PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect();
    return Math.max(0, Math.min(last, Math.floor(((e.clientX - rect.left) * data.length) / rect.width)));
  }

  // Only the two affected bins, tooltip, legend and selection change during
  // a sweep. A pointer click pins the reading, a drag commits a new window.
  function probe(
    cursor: number | null,
    anchor: number | null = null,
    pointer: number | null = null,
    pinned = false,
  ) {
    const el = plot.current;
    const box = selection.current;
    const tip = readout.current;
    if (!el || !box || !tip || !pin.current) return;
    const old = brush.current.cursor;
    if (old !== null) el.children[old]?.removeAttribute("data-highlight");
    brush.current = { cursor, anchor, pointer };
    const active = cursor !== null && data[cursor] !== undefined;
    legend.current?.toggleAttribute("data-probing", active);
    if (cursor !== null && active)
      legend.current?.style.setProperty("--probe-at", binCenter(cursor, data.length));
    const first = Math.min(anchor ?? cursor ?? 0, cursor ?? 0);
    const next = Math.max(anchor ?? 0, cursor ?? 0) + 1;
    tip.hidden = !active;
    pin.current.hidden = !active || !pinned;
    box.hidden = !active || anchor === null;
    if (priorMarker.current) priorMarker.current.hidden = true;
    el.setAttribute("aria-valuenow", String((cursor ?? 0) + 1));
    // All readings derive from the same brush bounds, including a reverse drag.
    let top = "";
    let topCount = 0;
    legend.current?.querySelectorAll("small").forEach((node, i) => {
      const name = series[i]!;
      let n = 0;
      if (active) for (let j = first; j < next; j++) n += data[j]?.groups[name] ?? 0;
      node.textContent = num(active ? n : totals.get(name)!);
      if (n > topCount && !hidden.has(name)) {
        top = name;
        topCount = n;
      }
    });
    let description = "All intervals";
    if (cursor !== null && active) {
      el.style.setProperty("--probe-at", binCenter(cursor, data.length));
      el.children[cursor]?.setAttribute("data-highlight", "true");
      const begin = startTime + first * step;
      const end = Math.min(startTime + next * step, endTime);
      const firstDay = date.format(begin);
      const lastDay = date.format(end);
      const bounds =
        firstDay +
        " " +
        time.format(begin) +
        " – " +
        (firstDay === lastDay ? "" : lastDay + " ") +
        time.format(end) +
        (tz ? " UTC" : "");
      const sum = (v: number[]) => v.slice(first, next).reduce((s, n) => s + n, 0);
      const volume = sum(values);
      const current = num(volume);
      const baseline = prior && prior.length >= next ? sum(prior) : null;
      const prev = baseline == null ? "" : num(baseline);
      const delta = baseline == null ? null : volume - baseline;
      const gap = delta == null ? "" : (delta > 0 ? "+" : delta < 0 ? "−" : "±") + num(Math.abs(delta));
      const names = deployments
        .filter((d) => d.index >= first && d.index < next)
        .flatMap((d) => d.labels)
        .join(", ");
      description =
        bounds +
        " · " +
        current +
        " signals" +
        (top ? " · " + seriesLabel(top) + " " + num(topCount) : "") +
        (prev ? " · " + prev + " previous · change " + gap : "") +
        (names ? " · " + names : "");
      if (rangeText.current) rangeText.current.textContent = bounds;
      if (currentCount.current) currentCount.current.textContent = current;
      if (previousCount.current) previousCount.current.textContent = prev || "—";
      if (change.current) change.current.textContent = gap;
      if (priorMarker.current && baseline !== null && first + 1 === next) {
        priorMarker.current.style.bottom = (baseline * 100) / max + "%";
        priorMarker.current.hidden = false;
      }
      if (leader.current && leaderName.current && leaderCount.current) {
        leader.current.hidden = !top || series.length - hiddenCount <= 1;
        leader.current.style.setProperty("--leading-series", seriesColor(top));
        leader.current.style.setProperty("--leading-share", String(volume ? topCount / volume : 0));
        leaderName.current.textContent = seriesLabel(top);
        leaderCount.current.textContent =
          share && volume ? Math.round((100 * topCount) / volume) + "%" : num(topCount);
      }
      if (releaseText.current) releaseText.current.textContent = names;
      const center = (cursor + 0.5) / data.length;
      tip.style.left = center * 100 + "%";
      tip.dataset.side = center < 0.5 ? "right" : "left";
      if (anchor !== null) {
        box.style.left = (first * 100) / data.length + "%";
        box.style.right = 100 - (next * 100) / data.length + "%";
      }
    } else el.style.removeProperty("--probe-at");
    el.setAttribute("aria-valuetext", description);
    if (announcement.current && (!active || pinned || (anchor !== null && pointer === null)))
      announcement.current.textContent = active ? description : "";
  }

  const hiddenSeries = params.get("hiddenSeries");
  // Link the grid's active row to its interval without re-rendering the table.
  // A pinned or brushed reading always takes precedence over a passive preview.
  useImperativeHandle(rowProbe, () => (instant?: number) => {
    const el = plot.current;
    if (
      !el ||
      collapsed ||
      allHidden ||
      !data.length ||
      !pin.current?.hidden ||
      brush.current.anchor !== null ||
      document.activeElement === el
    )
      return;
    const valid = instant != null && instant >= startTime && instant < endTime && step > 0;
    if (!valid && !el.hasAttribute("data-row-preview")) return;
    el.toggleAttribute("data-row-preview", valid);
    probe(valid ? Math.min(last, Math.floor((instant - startTime) / step)) : null);
  });
  useLayoutEffect(() => {
    if (brush.current.cursor !== null) probe(null);
    plot.current?.removeAttribute("data-row-preview");
    if (plot.current?.hasAttribute("data-isolating")) highlight();
  }, [data, hiddenSeries, collapsed, share, tz]);
  useLayoutEffect(() => {
    const { cursor, anchor, pointer } = brush.current;
    if (cursor !== null) probe(cursor, anchor, pointer, pin.current?.hidden === false);
  }, [previous]);

  function zoom(a: number, b: number) {
    const from = data[Math.min(a, b)]?.timestamp;
    const to = data[Math.max(a, b) + 1]?.timestamp || new Date(endTime).toISOString();
    if (from && epoch(to) > epoch(from)) {
      setHistory((stack) => [
        ...stack,
        { from: params.get("from"), to: params.get("to"), live: params.get("live") },
      ]);
      setParams({ from, to, live: 0 });
    }
    probe(null);
  }
  function undo() {
    const prev = history.at(-1);
    if (prev) {
      probe(null);
      setParams(prev);
      setHistory((stack) => stack.slice(0, -1));
    }
  }
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (
        !e.defaultPrevented &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        allowLetters() &&
        e.key === "z" &&
        !(e.target as HTMLElement)?.closest("input,textarea,select,[contenteditable],dialog,[role=dialog]")
      )
        undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  function highlight(name?: string) {
    const el = plot.current;
    if (!el) return;
    el.toggleAttribute("data-isolating", !!name && !hidden.has(name));
    el.querySelectorAll<HTMLElement>("[data-series]").forEach((part) => {
      part.toggleAttribute("data-emphasis", part.dataset.series === name);
    });
  }

  useLayoutEffect(() => {
    const el = legend.current;
    if (!el) return;
    const update = () => {
      const left = el.scrollLeft > 1;
      const right = el.scrollWidth - el.clientWidth - el.scrollLeft > 1;
      el.parentElement?.toggleAttribute("data-overflow", left || right);
      el.previousElementSibling?.toggleAttribute("disabled", !left);
      el.nextElementSibling?.toggleAttribute("disabled", !right);
    };
    const observer = new ResizeObserver(update);
    observer.observe(el);
    el.addEventListener("scroll", update);
    update();
    return () => {
      el.removeEventListener("scroll", update);
      observer.disconnect();
    };
  }, [data, collapsed]);
  function scrollLegend(direction: number) {
    const el = legend.current;
    if (el)
      el.scrollBy({
        left: direction * el.clientWidth,
        behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
      });
  }
  return (
    <section
      className="distribution"
      aria-label="Signal volume"
      data-collapsed={collapsed}
      data-share={share}
    >
      <div className="between distribution-head" data-comparison={params.get("compare") !== "none"}>
        <div className="volume-label">
          <strong>
            {share && !collapsed ? "Signal mix" : hiddenCount ? "Visible volume" : "Signal volume"}
          </strong>
          <b>{data.length && !allHidden ? num(total) : "—"}</b>
          {!!prevTotal && (
            <span className="volume-change" title="Change in volume vs previous period">
              {total > prevTotal ? "+" : ""}
              {Number(((total / prevTotal - 1) * 100).toFixed(1))}%
            </span>
          )}
        </div>
        {(!!prior?.length || markers.size > 0 || (hiddenCount > 0 && !allHidden) || inspectPeak) && (
          <div className="volume-keys">
            {!!prior?.length && (
              <span className="previous-label">
                Previous period <b>{num(prevTotal!)}</b>
              </span>
            )}
            {markers.size > 0 && <span className="release-key">Releases</span>}
            {hiddenCount > 0 && !allHidden && (
              <button
                type="button"
                className="restore-series"
                title="Show all series"
                aria-label={"Show " + hiddenCount + " hidden series"}
                onClick={() => setParams({ hiddenSeries: null })}
              >
                {hiddenCount} hidden <Undo2 size={12} />
              </button>
            )}
            {inspectPeak}
          </div>
        )}
        <div className="actions">
          {!!history.length && (
            <button className="undo-zoom" onClick={undo} title="Undo zoom (z)" aria-label="Undo zoom">
              <Undo2 size={14} /> <span>Undo zoom</span>
            </button>
          )}
          {!collapsed && (
            <button
              type="button"
              className="volume-share"
              aria-label="Mix, show share of signals per interval"
              aria-pressed={share}
              title={share ? "Show counts per interval" : "Show share of signals per interval"}
              onClick={() => setShare((on) => !on)}
            >
              <Percent size={15} aria-hidden />
              <span>Mix</span>
            </button>
          )}
          <select
            aria-label="Stack histogram by"
            value={params.get("stack") ?? "signal_type"}
            onChange={(e) => setParams({ stack: e.target.value, hiddenSeries: null })}
          >
            <option value="facet_type">Category</option>
            <option value="signal_type">Signal type</option>
            <option value="severity">Severity</option>
          </select>
          <button
            className="icon-btn"
            aria-label={collapsed ? "Show histogram" : "Collapse histogram"}
            aria-expanded={!collapsed}
            onClick={() => setParams({ chart: collapsed ? null : 0 })}
          >
            <ChevronDown />
          </button>
        </div>
      </div>
      <span className="zoom-announcement" aria-live="polite" aria-atomic="true" ref={announcement} />
      <div className="histogram" aria-busy={loading}>
        <CountAxis {...scale} share={share} />
        <div
          className="bars"
          ref={plot}
          tabIndex={data.length && !allHidden ? 0 : -1}
          role="slider"
          aria-label="Zoom to a time range. Use arrows, Space or Shift and arrows to select, Enter to zoom."
          aria-valuemin={1}
          aria-valuemax={Math.max(1, data.length)}
          aria-disabled={!data.length || allHidden}
          aria-valuenow={1}
          aria-valuetext="All intervals"
          onPointerDown={(e) => {
            if (last < 0 || allHidden || !e.isPrimary || e.button !== 0) return;
            e.currentTarget.focus({ preventScroll: true });
            e.currentTarget.setPointerCapture(e.pointerId);
            const i = index(e);
            probe(i, i, e.pointerId);
          }}
          onPointerMove={(e) => {
            const { cursor, anchor, pointer } = brush.current;
            if (!data.length || allHidden || !e.isPrimary || (anchor !== null && e.pointerId !== pointer))
              return;
            if (anchor === null && (pin.current?.hidden === false || e.pointerType === "touch")) return;
            const i = index(e);
            if (i !== cursor) probe(i, anchor, pointer);
          }}
          onPointerLeave={() => {
            if (brush.current.anchor === null && pin.current?.hidden) probe(null);
          }}
          onPointerUp={(e) => {
            const { anchor, pointer } = brush.current;
            if (anchor === null || pointer !== e.pointerId) return;
            const i = index(e);
            if (anchor === i) probe(i, null, null, true);
            else zoom(anchor, i);
          }}
          onPointerCancel={(e) => {
            if (brush.current.pointer === e.pointerId) probe(null);
          }}
          onLostPointerCapture={(e) => {
            if (brush.current.pointer === e.pointerId) probe(null);
          }}
          onBlur={(e) => {
            if (e.relatedTarget !== pin.current) probe(null);
          }}
          onKeyDown={(e) => {
            if (!data.length || allHidden) return;
            const { cursor, anchor } = brush.current;
            const i = cursor ?? 0;
            const keys: Record<string, number> = {
              ArrowLeft: i - 1,
              ArrowRight: i + 1,
              ArrowDown: i - 1,
              ArrowUp: i + 1,
              Home: 0,
              End: last,
            };
            if (Object.hasOwn(keys, e.key)) {
              probe(Math.max(0, Math.min(last, keys[e.key]!)), anchor ?? (e.shiftKey ? i : null));
            } else if (e.key === " ") probe(i, i);
            else if (e.key === "Enter") zoom(anchor ?? i, i);
            else if (e.key === "Escape" && cursor !== null) probe(null);
            else return;
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          {data.map((d, i) => (
            <div key={d.timestamp} className="bin" style={{ animationDelay: (i / data.length) * 125 + "ms" }}>
              {series.map((k) =>
                !hidden.has(k) && d.groups[k] ? (
                  <span
                    data-series={k}
                    data-seam={d.groups[k]! * 100 >= 4 * (share ? values[i]! : max) || undefined}
                    key={k}
                    style={{
                      height: (d.groups[k]! * 100) / (share ? values[i]! : max) + "%",
                      color: seriesColor(k),
                    }}
                  />
                ) : null,
              )}
            </div>
          ))}
          {loading &&
            !data.length &&
            Array.from({ length: 60 }, (_, i) => <i className="loading-bin" key={i} />)}
          {!share && prior && prior.length > 1 && (
            <svg className="prior-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              <polyline
                points={prior
                  .map((n, i) => ((i + 0.5) * 100) / prior.length + "," + (100 - (n * 100) / max))
                  .join(" ")}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.3"
                strokeDasharray="4 4"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
          )}
          {deployments.map(({ index, x, labels, label }) => (
            <span key={index} className="release-mark" aria-hidden="true" style={{ left: x * 100 + "%" }}>
              {label && <span>{labels.length === 1 ? labels[0] : labels.length + " releases"}</span>}
            </span>
          ))}
          <div className="brush" aria-hidden="true" ref={selection} hidden />
          {!share && prior?.length === data.length && data.length > 1 && (
            <i className="prior-marker" aria-hidden="true" ref={priorMarker} hidden />
          )}
          <IntervalRuler count={data.length} />
          <div className="volume-readout" aria-hidden="true" ref={readout} hidden>
            <span className="row-probe-label">
              {params.get("mode") === "raw_signals" ? "Report interval" : "Last seen in this interval"}
            </span>
            <span className="cursor-time" ref={rangeText} />
            <span>
              Signals
              {!!prior?.length && <em ref={change} />}
              <strong ref={currentCount} />
            </span>
            {!!prior?.length && (
              <span>
                Previous period <strong ref={previousCount} />
              </span>
            )}
            <span className="cursor-leader" ref={leader} hidden>
              <span ref={leaderName} />
              <strong ref={leaderCount} />
              <i />
            </span>
            <span className="cursor-release" ref={releaseText} />
          </div>
        </div>
        {!loading && data.length > 0 && !allHidden && !total && (share || !prior?.some(Boolean)) && (
          <div className="volume-empty">
            No matching signals
            {params.get("q") && (
              <button className="btn" onClick={() => setParams({ q: null })}>
                Reset unpinned filters
              </button>
            )}
          </div>
        )}
        {allHidden && (
          <div className="plot-reset">
            <button className="btn" onClick={() => setParams({ hiddenSeries: null })}>
              <ChartNoAxesColumn size={14} /> Show all series
            </button>
          </div>
        )}
      </div>
      <button
        className="zoom-pin"
        hidden
        ref={pin}
        onPointerDown={(e) => e.preventDefault()}
        onClick={() => {
          const i = brush.current.cursor;
          if (i !== null) zoom(i, i);
          plot.current?.focus({ preventScroll: true });
        }}
        onBlur={(e) => {
          if (e.relatedTarget !== plot.current) probe(null);
        }}
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          probe(null);
          plot.current?.focus({ preventScroll: true });
        }}
      >
        <ZoomIn size={14} /> Zoom to interval
      </button>
      <TimeAxis start={startTime} end={data.length ? endTime : startTime} tz={tz} />
      <div className="legend-track">
        <button aria-label="Earlier series" onClick={() => scrollLegend(-1)}>
          <ChevronLeft size={14} />
        </button>
        <div className="chart-key" ref={legend}>
          {series.map((name) => (
            <button
              key={name}
              aria-pressed={!hidden.has(name)}
              title={seriesLabel(name) + " · Shift-click to isolate"}
              onPointerEnter={(e) => {
                if (e.pointerType === "mouse" && matchMedia("(hover: hover)").matches) highlight(name);
              }}
              onPointerLeave={() => highlight()}
              onFocus={(e) => {
                if (e.currentTarget.matches(":focus-visible")) highlight(name);
              }}
              onBlur={() => highlight()}
              onClick={(e) => {
                highlight();
                if (e.shiftKey) {
                  const alone = !hidden.has(name) && series.every((s) => s === name || hidden.has(s));
                  hidden.clear();
                  if (!alone) for (const s of series) if (s !== name) hidden.add(s);
                } else if (hidden.has(name)) hidden.delete(name);
                else hidden.add(name);
                setParams({ hiddenSeries: [...hidden].join(",") });
              }}
            >
              <i style={{ color: seriesColor(name) }} />
              <span>{seriesLabel(name)}</span>
              <SeriesTrend data={data} name={name} />
              <small style={{ minWidth: num(totals.get(name)!).length + "ch" }}>
                {num(totals.get(name)!)}
              </small>
            </button>
          ))}
        </div>
        <button aria-label="Later series" onClick={() => scrollLegend(1)}>
          <ChevronRight size={14} />
        </button>
      </div>
    </section>
  );
}
