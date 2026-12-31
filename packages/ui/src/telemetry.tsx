"use client";

import { useEffect, useRef } from "react";
import { createStore } from "zustand/vanilla";

// The endpoints of the 180° sweep sit on the same baseline as the score.
const marks = Array.from({ length: 40 }, (_, i) => -90 + (i + 0.5) * 4.5);
export function HealthGauge({ score }: { score: number }) {
  const n = Math.max(0, Math.min(100, Math.round(score)));
  const lit = Math.round((n * marks.length) / 100);
  const ramp = n < 70 ? "--chart-1" : n < 85 ? "--chart-4" : "--chart-3";
  return (
    <span
      className="health-gauge"
      role="meter"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={n}
      aria-label="Surface health"
      title={"Health " + n + " of 100"}
      style={{ color: "var(" + ramp + ")" }}
    >
      <svg viewBox="0 0 100 55" aria-hidden="true">
        {marks.map((angle, i) => (
          <path
            key={angle}
            d="M48.8 1H51.2L51 13H49Z"
            transform={"rotate(" + angle + " 50 51)"}
            fill={i < lit ? "currentColor" : "var(--dial-rail)"}
            style={{ animationDelay: i * 3 + "ms" }}
          />
        ))}
      </svg>
      <b key={n}>{n}</b>
    </span>
  );
}

type Cursor = {
  group: string;
  position: number | null;
  owner: HTMLCanvasElement | null;
  keyboard: boolean;
};
const idle: Cursor = { group: "", position: null, owner: null, keyboard: false };
const probe = createStore<Cursor>(() => idle);

// Publish a shared timeline without rerendering a table of canvases.
// A local pointer or keypress on a row takes over from the timeline.
export function useTimelineProbe(group: string, position: number | null) {
  useEffect(() => {
    if (position == null) return;
    const cursor = { group, position, owner: null, keyboard: false };
    probe.setState(cursor, true);
    return () => {
      if (probe.getState() === cursor) probe.setState(idle, true);
    };
  }, [group, position]);
}

// Render the data layer once per data, size or theme change. The animation and
// shared pointer then blit one bitmap per frame, without rebuilding the paths.
function plot(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  points: number[],
  ink: string,
  dpr: number,
) {
  const step = (w - 10) / Math.max(1, points.length - 1);
  const path = new Path2D();
  points.forEach((y, i) => {
    if (i === 0) path.moveTo(5, y);
    else path.lineTo(5 + i * step, y);
  });
  // These drawings share a row with totals. Keep the outline legible at 28px.
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.strokeStyle = ink;
  ctx.lineCap = "round";
  ctx.lineWidth = h < 38 ? 1.25 : 1.6;
  ctx.lineJoin = "round";
  ctx.stroke(path);
  ctx.restore();
}

export function CrossProbeSparkline({
  values,
  series,
  label,
  format,
  group = "trend",
  interactive = false,
}: {
  values: number[];
  series: number;
  label: string;
  format: (n: number) => string;
  group?: string;
  interactive?: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const tooltip = useRef<HTMLOutputElement>(null);
  const revealed = useRef(false);
  useEffect(() => {
    const el = ref.current,
      ctx = el?.getContext("2d"),
      tip = tooltip.current;
    const layer = document.createElement("canvas"),
      raster = layer.getContext("2d");
    if (!el || !ctx || !tip || !raster || !values.length) return;
    const reduced = matchMedia("(prefers-reduced-motion: reduce)");
    const contrast = matchMedia("(forced-colors: active)");
    const button = el.closest("button");
    let w = 0,
      h = 0,
      frame = 0,
      ink = "",
      accent = "",
      base = "",
      points: number[] = [];
    const start = performance.now();
    let previous = start;
    let focus = 0;
    let held = 0;
    let hovered = false;
    let shown = -1;
    const paint = () => {
      frame = 0;
      if (w < 12 || h < 1 || !points.length) return;
      const cursor = probe.getState();
      const pos = cursor.group === group ? cursor.position : null;
      const now = performance.now();
      const t =
        pos !== null || reduced.matches || (interactive && revealed.current)
          ? 1
          : Math.min(1, (now - start) / (interactive ? 380 : 220));
      if (t === 1) revealed.current = true;
      const progress = 1 - (1 - t) ** 3;
      const right = 5 + progress * (w - 10);
      // Snap every row to the same sample. Only the guide and marker ease
      // in and out, so reversing direction never makes the value lag.
      const target = pos === null ? 0 : 1;
      const delta = Math.min(32, now - previous) / 140;
      previous = now;
      focus =
        !interactive || reduced.matches
          ? target
          : Math.min(1, Math.max(0, focus + (target ? delta : -delta)));
      const emphasis = focus * focus * (3 - 2 * focus);
      if (pos !== null) {
        held = pos;
        hovered = cursor.owner === el;
      }
      const last = points.length - 1;
      const index = Math.round(held * last);
      const x = 5 + (index / last) * (w - 10);
      ctx.clearRect(0, 0, w, h);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, progress === 1 ? w : right, h);
      ctx.clip();
      ctx.drawImage(layer, 0, 0, w, h);
      ctx.restore();
      if (pos === null && !tip.hidden) tip.hidden = true;
      if (focus < 1) {
        const edge = progress * last;
        const i = Math.floor(edge);
        const y = (points[i] ?? 0) + (edge - i) * ((points[i + 1] ?? 0) - (points[i] ?? 0));
        ctx.globalAlpha = 1 - emphasis;
        ctx.fillStyle = ink;
        ctx.beginPath();
        ctx.arc(right, y, h < 38 ? 2 : 3.15, 0, 2 * Math.PI);
        ctx.fill();
        ctx.globalAlpha = 1;
      }
      if (focus > 0) {
        const y = points[index] ?? 0;
        ctx.save();
        ctx.strokeStyle = interactive && hovered ? accent : ink;
        ctx.fillStyle = ctx.strokeStyle;
        ctx.globalAlpha = 0.095 * emphasis;
        ctx.fillRect(x - 5, 0, 10, h);
        ctx.globalAlpha = emphasis;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, y * (1 - emphasis));
        ctx.lineTo(x, y + (h - y) * emphasis);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(x, y, 2 + 2 * emphasis, 0, 2 * Math.PI);
        ctx.fillStyle = base;
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.stroke();
        ctx.restore();
      }
      if (pos !== null) {
        const observation = Math.min(index, values.length - 1);
        const live = interactive && hovered && cursor.keyboard ? "polite" : "off";
        if (tip.getAttribute("aria-live") !== live) tip.setAttribute("aria-live", live);
        if (tip.hidden || shown !== observation) {
          shown = observation;
          const value = format(values[observation] ?? 0);
          const description =
            label + ", observation " + (observation + 1) + " of " + values.length + ", " + value;
          tip.hidden = false;
          tip.textContent = value;
          tip.setAttribute("aria-label", description);
          tip.style.transform = "translateX(" + Math.min(Math.max(0, x - 34), Math.max(0, w - 68)) + "px)";
        }
      }
      if (t < 1 || focus !== target) frame = requestAnimationFrame(paint);
    };
    const draw = () => {
      if (!frame) frame = requestAnimationFrame(paint);
    };
    const reset = () => {
      if (probe.getState().owner === el) probe.setState(idle, true);
    };
    const resize = () => {
      w = el.clientWidth;
      h = el.clientHeight;
      shown = -1;
      if (w < 12 || h < 1) {
        tip.hidden = true;
        reset();
        return;
      }
      const dpr = window.devicePixelRatio || 1;
      layer.width = el.width = Math.round(w * dpr);
      layer.height = el.height = Math.round(h * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const style = getComputedStyle(el);
      ink = contrast.matches
        ? "CanvasText"
        : style.getPropertyValue("--probe-ink").trim() ||
          style.getPropertyValue("--chart-" + series).trim() ||
          style.color ||
          "CanvasText";
      accent = contrast.matches
        ? ink
        : style.getPropertyValue("--probe-focus").trim() ||
          style.getPropertyValue("--accent-graphic").trim() ||
          ink;
      base = contrast.matches ? "Canvas" : style.getPropertyValue("--bg-surface").trim() || "Canvas";
      const min = Math.min(...values),
        max = Math.max(...values);
      points = values.map((v) => (max === min ? h / 2 : h - 6 - ((h - 12) * (v - min)) / (max - min)));
      if (points.length === 1) points.push(points[0] ?? 0);
      plot(raster, w, h, points, ink, dpr);
      draw();
    };
    const navigate = (event: KeyboardEvent) => {
      if (event.altKey || event.metaKey || event.ctrlKey) return;
      if (event.key === "Escape" && probe.getState().group === group) {
        event.preventDefault();
        event.stopPropagation();
        probe.setState(idle, true);
        return;
      }
      if (w < 12 || h < 1) return;
      if (interactive && (event.key === "Home" || event.key === "End")) {
        event.preventDefault();
        event.stopPropagation();
        probe.setState({ group, position: event.key === "Home" ? 0 : 1, owner: el, keyboard: true }, true);
        return;
      }
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      event.stopPropagation();
      const cursor = probe.getState();
      const previous = cursor.group === group ? cursor.position : null;
      const step = 1 / Math.max(1, values.length - 1);
      const right = event.key === "ArrowRight";
      const position =
        previous == null ? (right ? 0 : 1) : Math.min(1, Math.max(0, previous + (right ? step : -step)));
      probe.setState({ group, position, owner: el, keyboard: true }, true);
    };
    const resizer = new ResizeObserver(resize),
      theme = new MutationObserver(resize);
    resizer.observe(el);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    const unsubscribe = probe.subscribe((next, old) => {
      if (next.group === group || old.group === group) draw();
    });
    contrast.addEventListener("change", resize);
    reduced.addEventListener("change", draw);
    button?.addEventListener("keydown", navigate);
    button?.addEventListener("blur", reset);
    resize();
    return () => {
      cancelAnimationFrame(frame);
      unsubscribe();
      resizer.disconnect();
      theme.disconnect();
      contrast.removeEventListener("change", resize);
      reduced.removeEventListener("change", draw);
      button?.removeEventListener("keydown", navigate);
      button?.removeEventListener("blur", reset);
      tip.hidden = true;
      reset();
    };
  }, [values, series, group, label, format, interactive]);
  function clear() {
    const cursor = probe.getState();
    if (cursor.owner === ref.current && !cursor.keyboard) probe.setState(idle, true);
  }
  if (!values.length) return null;
  return (
    <span className="probe">
      <canvas
        ref={ref}
        role="img"
        aria-label={label + " trend, " + values.length + " observations"}
        onPointerMove={(e) => {
          if (e.pointerType === "touch") return;
          const rect = e.currentTarget.getBoundingClientRect();
          const position = Math.min(
            1,
            Math.max(0, (e.clientX - rect.left - 5) / Math.max(1, rect.width - 10)),
          );
          probe.setState({ group, position, owner: e.currentTarget, keyboard: false }, true);
        }}
        onPointerLeave={clear}
        onPointerCancel={clear}
      />
      <output ref={tooltip} aria-live="off" hidden />
    </span>
  );
}
