"use client";

import { useLayoutEffect, useMemo, useRef } from "react";
import {
  labelsFor,
  shiftWindow,
  ticksFor,
  traceShape,
  type Observations,
  type TrendTime,
  type TrendWindow,
} from "./trend-scale";

type Drag = {
  id: number;
  edge: "start" | "end" | "pan";
  origin: number;
  width: number;
  range: TrendWindow;
};

export function TrendNavigator({
  values,
  time,
  utc,
  unit,
  range,
  change,
}: {
  values: Observations;
  time?: TrendTime;
  unit: "count" | "percent" | "usd";
  utc: boolean;
  range: TrendWindow;
  change: (next: TrendWindow) => void;
}) {
  const count = values.length;
  const strip = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  useLayoutEffect(() => {
    strip.current?.scrollIntoView({
      block: "nearest",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
    });
  }, []);
  const minWidth = Math.max(3, Math.ceil(count / 5));
  const { start, end } = range;
  const shape = useMemo(() => {
    const ticks = ticksFor(values, unit);
    const top = ticks.at(-1) ?? 0;
    const span = top - (ticks[0] ?? 0);
    return traceShape(values, (v) => (span ? ((top - v) * 26) / span + 2 : 28), 300, 30);
  }, [values, unit]);
  const labels = useMemo(() => time && labelsFor(time, utc, count).readings, [time, utc, count]);
  const percent = (v: number) => (100 * v) / count + "%";
  const edgeLabel = (i: number) => (labels ? labels[i] + (utc ? " UTC" : "") : "Interval " + (i + 1));
  return (
    <div
      ref={strip}
      className="trend-navigator"
      role="group"
      aria-label="Trend zoom"
      onPointerDown={(event) => {
        if (!event.isPrimary || event.button !== 0) return;
        event.preventDefault();
        const el = event.currentTarget;
        const { left, width } = el.getBoundingClientRect();
        const x = event.clientX - left;
        const from = (width * start) / count;
        const to = (width * end) / count;
        const edge = Math.abs(x - from) <= 15 ? "start" : Math.abs(x - to) <= 15 ? "end" : "pan";
        const jump = edge === "pan" && (x < from || x > to);
        const next = jump
          ? shiftWindow(count, end - start, Math.round((x * count) / width - (end - start) / 2))
          : range;
        el.setPointerCapture(event.pointerId);
        drag.current = { id: event.pointerId, origin: event.clientX, width, edge, range: next };
        if (jump) change(next);
      }}
      onPointerMove={(event) => {
        const active = drag.current;
        if (!active || active.id !== event.pointerId) return;
        const delta = Math.round(((event.clientX - active.origin) * count) / active.width);
        const { start: a, end: b } = active.range;
        const next =
          active.edge === "start"
            ? { start: Math.min(b - minWidth, Math.max(0, a + delta)), end: b }
            : active.edge === "end"
              ? { start: a, end: Math.max(a + minWidth, Math.min(count, b + delta)) }
              : shiftWindow(count, b - a, a + delta);
        if (next.start !== start || next.end !== end) change(next);
      }}
      onLostPointerCapture={() => {
        drag.current = null;
      }}
    >
      <svg viewBox="0 0 300 30" preserveAspectRatio="none" aria-hidden="true">
        <path d={shape.area} fill="currentColor" opacity=".1" />
        <path
          d={shape.path}
          fill="none"
          stroke="currentColor"
          strokeLinecap="round"
          strokeWidth="1.4"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
      <div className="trend-window" style={{ left: percent(start), right: percent(count - end) }}>
        {(["start", "end"] as const).map((edge) => (
          <span className="trend-grip" key={edge} data-edge={edge}>
            <input
              type="range"
              min={edge === "start" ? 1 : start + minWidth}
              max={edge === "start" ? end - minWidth + 1 : count}
              value={edge === "start" ? start + 1 : end}
              aria-label={edge === "start" ? "First interval" : "Last interval"}
              aria-valuetext={edgeLabel(edge === "start" ? start : end - 1)}
              aria-description="Use arrow keys to adjust the window. Escape restores the full trend."
              onChange={(event) =>
                change(
                  edge === "start"
                    ? { start: event.currentTarget.valueAsNumber - 1, end }
                    : { start, end: event.currentTarget.valueAsNumber },
                )
              }
            />
            <i aria-hidden="true" />
          </span>
        ))}
      </div>
    </div>
  );
}
