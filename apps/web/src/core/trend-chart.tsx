"use client";

import { type CSSProperties, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createStore } from "zustand/vanilla";
import { money, num, useApp } from "../shared";
import { binCenter, IntervalRuler } from "./interval-ruler";
import {
  labelsFor,
  ticksFor,
  traceShape,
  windowTime,
  type Observations,
  type TrendTime,
  type TrendWindow,
} from "./trend-scale";

export const makeProbe = () =>
  createStore<{ index: number | null; source: string }>(() => ({
    index: null,
    source: "",
  }));

type PlotProps = {
  source: string;
  label: string;
  values: Observations;
  previous?: Observations;
  unit: "count" | "percent" | "usd";
  time?: TrendTime;
  linked?: ReturnType<typeof makeProbe>;
  range?: TrendWindow;
  peak?: number | null;
  zoomAt?: (index: number) => void;
  compact?: boolean;
  columns?: boolean;
};

const numeric = (v: number | null | undefined): v is number => v != null && Number.isFinite(v);

export function formatReading(value: number | null | undefined, unit: PlotProps["unit"]) {
  if (!numeric(value)) return "—";
  if (unit === "usd") return "$" + num(value);
  return num(value) + (unit === "percent" ? "%" : "");
}

// Inspecting an interval leaves the canvas alone. The five linked values,
// guide and point markers update outside React's render path.
function draw(
  canvas: HTMLCanvasElement,
  values: Observations,
  prior: Observations,
  y: (v: number) => number,
  compact: boolean,
  columns: boolean,
) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  if (!w || !h) return;
  canvas.width = Math.round(w * dpr);
  canvas.height = Math.round(h * dpr);
  ctx.scale(dpr, dpr);
  const css = getComputedStyle(canvas);
  const forced = matchMedia("(forced-colors: active)").matches;
  const current = forced ? "CanvasText" : css.color;
  const previous = forced ? "CanvasText" : css.getPropertyValue("--text-tertiary").trim();
  const step = w / values.length;
  const height = (v: number) => y(v) * (h - 2) + 1;
  const active = traceShape(values, height, w, h);
  const historical = traceShape(prior, height, w, h);
  const area = new Path2D(active.area);
  const reference = new Path2D(historical.area);
  if (columns) {
    const width = Math.min(step * 0.72, 36);
    const baseline = height(0);
    ctx.save();
    ctx.fillStyle = current;
    ctx.globalAlpha = forced ? 1 : 0.85;
    ctx.beginPath();
    for (const point of active.points) {
      if (!point) continue;
      const distance = Math.abs(point.y - baseline);
      const cap = Math.min(width / 2, distance, 4);
      const positive = point.y <= baseline;
      ctx.roundRect(
        point.x - width / 2,
        Math.min(point.y, baseline),
        width,
        Math.max(distance, 1),
        positive ? [cap, cap, 0, 0] : [0, 0, cap, cap],
      );
    }
    ctx.fill();
    ctx.restore();
  } else if (!forced) {
    // The difference is the part of the two areas that doesn't overlap.
    // Never shade a gap in either series as a difference from zero.
    ctx.save();
    const shade = ctx.createLinearGradient(0, 0, 0, h);
    shade.addColorStop(0, current);
    shade.addColorStop(1, "transparent");
    ctx.globalAlpha = 0.14;
    ctx.fillStyle = shade;
    ctx.fill(area);
    if (!compact && values.length === prior.length && values.every(numeric) && prior.every(numeric)) {
      const gap = new Path2D(area);
      gap.addPath(reference);
      ctx.clip(gap, "evenodd");
      ctx.fillStyle = current;
      ctx.globalAlpha = 0.13;
      ctx.fill(area);
      ctx.clip(reference);
      ctx.strokeStyle = previous;
      ctx.globalAlpha = 0.32;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let i = -h; i < w; i += 5) {
        ctx.moveTo(i, h);
        ctx.lineTo(i + h, 0);
      }
      ctx.stroke();
    }
    ctx.restore();
  }
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  for (const series of columns ? [historical] : [historical, active]) {
    const comparison = series === historical;
    ctx.strokeStyle = ctx.fillStyle = comparison ? previous : current;
    ctx.lineWidth = comparison ? 1.5 : compact ? 1.75 : 2.4;
    ctx.setLineDash(comparison ? [3, 5] : []);
    if (columns) {
      ctx.save();
      ctx.strokeStyle = css.getPropertyValue("--bg-surface").trim();
      ctx.lineWidth = 4;
      ctx.stroke(new Path2D(series.path));
      ctx.restore();
    }
    ctx.stroke(new Path2D(series.path));
    series.points.forEach((pt, i, points) => {
      if (!pt || points[i - 1] || points[i + 1]) return;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 2.5, 0, Math.PI * 2);
      ctx.fill();
    });
  }
  const last = active.points.at(-1);
  if (last && !columns && !compact && step >= 10) {
    ctx.beginPath();
    ctx.arc(last.x, last.y, 3.5, 0, 2 * Math.PI);
    ctx.fill();
  }
}

const noData: Observations = [];

export function TrendChart({
  source,
  label,
  values: samples,
  previous: history = noData,
  unit,
  time: period,
  linked,
  range,
  peak,
  zoomAt,
  compact = false,
  columns = false,
}: PlotProps) {
  const { theme, params } = useApp();
  const offset = range?.start ?? 0;
  const values = useMemo(
    () => (range ? samples.slice(offset, range.end) : samples),
    [samples, offset, range],
  );
  const previous = useMemo(
    () => (range ? history.slice(offset, range.end) : history),
    [history, offset, range],
  );
  const time = useMemo(() => (range && period ? windowTime(period, range) : period), [range, period]);
  const [local] = useState(makeProbe);
  const cursor = linked ?? local;
  const plot = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const guide = useRef<HTMLDivElement>(null);
  const currentPoint = useRef<HTMLSpanElement>(null);
  const previousPoint = useRef<HTMLSpanElement>(null);
  const tip = useRef<HTMLDivElement>(null);
  const hasData = values.some(numeric);
  const compare = previous.some(numeric);
  // Column lengths always use a zero baseline, including negative margin.
  const ticks = useMemo(() => {
    const series = [...samples, ...history];
    if (columns) series.push(0);
    return ticksFor(series, unit);
  }, [samples, history, unit, columns]);
  const max = ticks.at(-1) ?? 0;
  const min = ticks[0] ?? 0;
  const y = useMemo(() => (v: number) => (max === min ? 1 : (max - v) / (max - min)), [max, min]);
  const utc = params.get("tz") === "UTC";
  const timeline = useMemo(
    () => (time ? labelsFor(time, utc, values.length, !!range) : null),
    [time, utc, values.length, range],
  );
  const intervalLabel = (i: number) =>
    timeline ? timeline.readings[i] + (utc ? " UTC" : "") : "Interval " + (offset + i + 1);
  function difference(i: number) {
    const now = values[i];
    const then = previous[i];
    if (!numeric(now) || !numeric(then)) return "";
    const delta = Number((now - then).toFixed(2));
    const sign = delta > 0 ? "+" : delta < 0 ? "−" : "";
    return sign + (unit === "percent" ? num(Math.abs(delta)) + " pp" : formatReading(Math.abs(delta), unit));
  }
  function descAt(i: number) {
    return [
      intervalLabel(i),
      formatReading(values[i], unit),
      compare && "previous " + formatReading(previous[i], unit),
      compare && difference(i).replace(" pp", " percentage points"),
    ]
      .filter(Boolean)
      .join(", ");
  }
  const first = descAt(0);
  const action = range ? "show the full trend" : "zoom here";

  useLayoutEffect(() => {
    const el = canvas.current;
    if (!el || !values.length) return;
    const paint = () => draw(el, values, previous, y, compact, columns);
    const observer = new ResizeObserver(paint);
    const contrast = matchMedia("(forced-colors: active)");
    observer.observe(el);
    contrast.addEventListener("change", paint);
    paint();
    return () => {
      observer.disconnect();
      contrast.removeEventListener("change", paint);
    };
  }, [values, previous, compact, columns, y, theme]);

  useLayoutEffect(() => {
    const el = plot.current;
    const line = guide.current;
    const tooltip = tip.current;
    if (!el || !line || !tooltip) return;
    const mark = (dot: HTMLSpanElement | null, v: number | null | undefined) => {
      if (!dot) return;
      dot.hidden = !numeric(v);
      if (numeric(v)) dot.style.top = y(v) * 100 + "%";
    };
    function inspect() {
      if (!el || !line || !tooltip) return;
      const { index: sample, source: active } = cursor.getState();
      const index = sample == null ? null : sample - offset;
      const visible = index != null && index >= 0 && index < values.length && (hasData || compare);
      line.hidden = !visible;
      if (index == null || !visible) {
        el.style.removeProperty("--probe-at");
        if (hasData || compare) {
          el.setAttribute("aria-valuenow", String(offset + 1));
          el.setAttribute("aria-valuetext", first);
        }
        return;
      }
      const pos = (index + 0.5) / values.length;
      el.style.setProperty("--probe-at", binCenter(index, values.length));
      mark(currentPoint.current, values[index]);
      mark(previousPoint.current, previous[index]);
      tooltip.hidden = active !== source;
      el.setAttribute("aria-valuenow", String(index + offset + 1));
      el.setAttribute("aria-valuetext", descAt(index));
      if (active !== source) return;
      tooltip.dataset.side = pos < 0.5 ? "right" : "left";
      tooltip.children[0]!.textContent = intervalLabel(index);
      tooltip.children[1]!.textContent = formatReading(values[index], unit);
      if (compare) {
        tooltip.children[2]!.textContent = formatReading(previous[index], unit);
        tooltip.children[3]!.textContent = difference(index);
      }
    }
    const unsubscribe = cursor.subscribe(inspect);
    inspect();
    return () => {
      unsubscribe();
      if (cursor.getState().source === source) cursor.setState({ index: null, source: "" });
    };
  }, [cursor, values, previous, source, unit, y, timeline, hasData, compare, first, offset]);

  const clear = () => cursor.setState({ index: null, source: "" });
  const inspect = (i: number) => {
    if (!hasData && !compare) return;
    const index = offset + Math.min(values.length - 1, Math.max(0, i));
    const last = cursor.getState();
    if (last.index !== index || last.source !== source) cursor.setState({ index, source });
  };
  function point(clientX: number) {
    const rect = plot.current?.getBoundingClientRect();
    if (rect?.width) inspect(Math.floor(((clientX - rect.left) / rect.width) * values.length));
  }
  const summit = peak == null ? -1 : peak - offset;
  const highest = values[summit];
  const tickLabels = ticks.map((v) => (unit === "usd" ? money(v) : formatReading(v, unit)));
  return (
    <div className="trend-chart" data-style={columns ? "columns" : "line"} data-compact={compact}>
      <div
        className="trend-scale"
        aria-hidden="true"
        data-width={tickLabels.reduce((a, b) => (a.length >= b.length ? a : b), "")}
      >
        {ticks.map((v, i) => (
          <span key={v} style={{ top: y(v) * 100 + "%" }}>
            {tickLabels[i]}
          </span>
        ))}
      </div>
      <div
        className="metric-plot"
        ref={plot}
        role={hasData || compare ? "slider" : "img"}
        aria-label={label + " trend" + (hasData || compare ? "" : ", no observations")}
        aria-description={
          hasData || compare
            ? "Use the arrow keys to inspect intervals. Home and End jump to the first and last. Escape clears the guide." +
              (zoomAt ? " Press Enter to " + action + "." : "")
            : undefined
        }
        aria-keyshortcuts={zoomAt ? "Enter" : undefined}
        tabIndex={hasData || compare ? 0 : -1}
        aria-valuemin={hasData || compare ? offset + 1 : undefined}
        aria-valuemax={hasData || compare ? offset + values.length : undefined}
        aria-valuenow={hasData || compare ? offset + 1 : undefined}
        aria-valuetext={hasData || compare ? first : undefined}
        onKeyDown={(event) => {
          if (event.metaKey || event.ctrlKey || event.altKey) return;
          const sample = cursor.getState().index;
          const index = sample == null ? null : sample - offset;
          const keys: Record<string, number> = {
            ArrowRight: (index ?? -1) + 1,
            ArrowLeft: (index ?? values.length) - 1,
            ArrowUp: (index ?? -1) + 1,
            ArrowDown: (index ?? values.length) - 1,
            Home: 0,
            End: values.length - 1,
          };
          if (event.key === "Escape" && index != null) clear();
          else if (event.key === "Enter" && zoomAt) zoomAt(sample ?? offset);
          else if (Object.hasOwn(keys, event.key)) inspect(keys[event.key]!);
          else return;
          event.preventDefault();
          event.stopPropagation();
        }}
        onDoubleClick={(event) => {
          if (!zoomAt) return;
          point(event.clientX);
          const sample = cursor.getState().index;
          if (sample !== null) zoomAt(sample);
        }}
        onPointerDown={(event) => {
          if (event.pointerType === "touch") event.currentTarget.focus({ preventScroll: true });
          point(event.clientX);
        }}
        onPointerMove={(event) => point(event.clientX)}
        onPointerLeave={(event) => {
          if (event.pointerType !== "touch") clear();
        }}
        onPointerCancel={clear}
        onBlur={clear}
      >
        {ticks.map((v) => (
          <span className="trend-rule" key={v} style={{ top: y(v) * 100 + "%" }} />
        ))}
        <div
          aria-hidden="true"
          className="trend-ink"
          style={
            range
              ? ({
                  "--window-start": (offset * 100) / samples.length + "%",
                  "--window-share": values.length / samples.length,
                } as CSSProperties)
              : undefined
          }
        >
          <canvas ref={canvas} />
          {numeric(highest) && (
            <i
              className="trend-summit"
              style={{ left: ((summit + 0.5) * 100) / values.length + "%", top: y(highest) * 100 + "%" }}
            />
          )}
        </div>
        {!hasData && !compare && <span className="trend-empty">No observations in this window</span>}
        <IntervalRuler count={values.length} />
        <div className="trend-guide" hidden ref={guide} aria-hidden="true">
          <span className="trend-dot" ref={currentPoint} />
          <span className="trend-dot previous" ref={previousPoint} />
          <div className="trend-tip" ref={tip}>
            <time />
            <b />
            {compare && <span />}
            {compare && <small />}
            {zoomAt && (
              <em className="trend-action">
                <kbd>Enter</kbd> or double-click to {action}
              </em>
            )}
          </div>
        </div>
      </div>
      <div className="trend-dates" aria-hidden="true">
        {range && (
          <strong className="trend-limits">
            {timeline
              ? timeline.boundary("start") + " – " + timeline.boundary("end") + (utc ? " UTC" : "")
              : "Intervals " + (offset + 1) + " – " + range.end}
          </strong>
        )}
        {timeline &&
          Object.entries(timeline.axes).map(([size, ticks]) => (
            <div key={size} data-size={size}>
              {ticks.map(({ ratio, label }) => (
                <span key={ratio} style={{ left: ratio * 100 + "%" }}>
                  {label}
                </span>
              ))}
            </div>
          ))}
      </div>
      {(hasData || compare) && (
        <div className="ps-visually-hidden">
          <table>
            <caption>{label} by interval</caption>
            <thead>
              <tr>
                <th scope="col">Interval</th>
                <th scope="col">Current</th>
                {compare && <th scope="col">Previous period</th>}
              </tr>
            </thead>
            <tbody>
              {values.map((value, i) => (
                <tr key={i}>
                  <th scope="row">{intervalLabel(i)}</th>
                  <td>{formatReading(value, unit)}</td>
                  {compare && <td>{formatReading(previous[i], unit)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
