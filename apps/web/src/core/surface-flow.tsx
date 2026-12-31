"use client";
import { useEffect, useMemo, useState, type CSSProperties, type PointerEvent } from "react";
import { Pause, Play, Mountain, Percent, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { num } from "../shared";
import { useTimelineProbe } from "@prodspan/ui";
import type { Surface } from "./models";
import { labelsFor, ticksFor } from "./trend-scale";
import { IntervalRuler, probeStyle } from "./interval-ruler";

const slots = 30;
const maxSeries = 5;

function sampleAt(event: PointerEvent<HTMLInputElement>) {
  const rect = event.currentTarget.getBoundingClientRect();
  return Math.min(slots - 1, Math.max(0, Math.floor((slots * (event.clientX - rect.left)) / rect.width)));
}

export function surfaceInks(rows: Surface[]) {
  // Keep a surface's ink when sorting the table or narrowing to a pair.
  return new Map(
    rows
      .map((row) => row.id)
      .sort()
      .map((id, i) => [id, "var(--signal-" + Math.min(i + 1, maxSeries + 1) + ")"]),
  );
}

export function inkStyle(ink?: string) {
  return { "--surface-ink": ink } as CSSProperties;
}

function stack(rows: Surface[], inks: Map<string, string>) {
  const ordered = [...rows].sort((a, b) => a.id.localeCompare(b.id));
  // Limit the key to six entries but keep every signal in the stack.
  const groups = ordered.slice(0, maxSeries).map((row) => [row]);
  if (ordered.length > maxSeries) groups.push(ordered.slice(maxSeries));
  const totals = Array<number>(slots).fill(0);
  const bands = groups.map((group) => {
    const first = group[0]!;
    const values = totals.map((_, i) => group.reduce((n, s) => n + (s.sparkline[i] ?? 0), 0));
    const floor = [...totals];
    for (const [i, y] of values.entries()) totals[i] = floor[i]! + y;
    return {
      id: first.id,
      name: group.length > 1 ? "Other surfaces" : first.name,
      ink: group.length > 1 ? "var(--text-tertiary)" : inks.get(first.id),
      values,
      floor,
      ceiling: [...totals],
      count: group.reduce((n, s) => n + s.signal_count, 0),
      ids: group.map((s) => s.id),
    };
  });
  const ticks = ticksFor(totals, "count");
  return { bands, totals, ticks, limit: ticks.at(-1) || 1 };
}

// Smooth only between adjacent samples. Matching control points on every
// boundary keep the bands ordered, even when a surface has zero volume.
function edge(values: number[], limit: number, reverse = false) {
  const x = (i: number) => (reverse ? slots - 1 - i : i) * 10;
  const y = (i: number) => +(100 - (100 * values[reverse ? slots - i - 1 : i]!) / limit).toFixed(3);
  let d = (reverse ? "L" : "M") + (x(0) + (reverse ? 5 : -5)) + " " + y(0) + " L" + x(0) + " " + y(0);
  for (let i = 1; i < slots; i++) {
    const middle = (x(i - 1) + x(i)) / 2;
    d += " C" + middle + " " + y(i - 1) + " " + middle + " " + y(i) + " " + x(i) + " " + y(i);
  }
  return d + " L" + (x(slots - 1) + (reverse ? -5 : 5)) + " " + y(slots - 1);
}
function fraction(count: number, total: number) {
  if (!total) return "—";
  const pct = (100 * count) / total;
  if (pct > 0 && pct < 0.1) return "<0.1%";
  return num(Math.round(pct * 10) / 10) + "%";
}

function ShareMark({ count, total }: { count: number; total: number }) {
  const share = total ? count / total : 0;
  return (
    <svg aria-hidden="true" className="flow-share" viewBox="0 0 16 16" fill="none" strokeWidth="3">
      <circle cx="8" cy="8" r="6" stroke="var(--surface-ink)" opacity="0.25" />
      <circle
        cx="8"
        cy="8"
        r="6"
        pathLength="1"
        stroke="var(--surface-ink)"
        strokeDasharray="1"
        strokeDashoffset={1 - share}
        transform="rotate(-90 8 8)"
      />
    </svg>
  );
}
const baseline = Array<number>(slots).fill(0);
const flat = edge(baseline, 1) + edge(baseline, 1, true) + "Z";

export function SurfaceFlow({
  rows,
  inks,
  selected,
  highlight,
  rowHighlight,
  utc,
}: {
  rows: Surface[];
  inks: Map<string, string>;
  selected: boolean;
  highlight: string | null;
  rowHighlight: string | null;
  utc: boolean;
}) {
  const { bands, totals, ticks, limit } = useMemo(() => stack(rows, inks), [rows, inks]);
  const from = rows[0]?.sparkline_from;
  const to = rows[0]?.sparkline_to;
  const timeline = useMemo(
    () =>
      from != null && to != null
        ? labelsFor({ from, to, step: Math.ceil((to - from) / slots) }, utc, slots)
        : null,
    [from, to, utc],
  );
  const [index, setIndex] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const reduced = useReducedMotion();
  const total = rows.reduce((n, s) => n + s.signal_count, 0);
  const [solo, setSolo] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const focus =
    bands.length > 1 ? bands.find((b) => b.ids.includes(highlight ?? preview ?? solo ?? "")) : undefined;
  // A table row points out a band without changing the selected total.
  const accent = focus ?? (rowHighlight ? bands.find((b) => b.ids.includes(rowHighlight)) : undefined);
  const pinned = bands.length > 1 ? bands.find((b) => b.id === solo) : undefined;
  const volumes = pinned?.values ?? totals;
  const peak = volumes.indexOf(Math.max(...volumes));
  const peakLabel = "Peak " + num(volumes[peak]!) + " signals" + (pinned ? " for " + pinned.name : "");
  const current = playing ? index : (hover ?? index);
  useTimelineProbe("surfaces", current == null ? null : current / (slots - 1));
  const value = current ?? peak;
  const label = timeline ? timeline.readings[value] + (utc ? " UTC" : "") : "Interval " + (value + 1);
  const [relative, setRelative] = useState(false);
  const byShare = relative && bands.length > 1 && total > 0;
  const ceiling = byShare ? 100 : limit;
  const denominator = current === null ? total : totals[current]!;
  const paths = useMemo(() => {
    const scale = (series: number[]) =>
      byShare ? series.map((n, i) => (totals[i] ? (100 * n) / totals[i]! : 0)) : series;
    return bands.map((b) => edge(scale(b.ceiling), ceiling) + edge(scale(b.floor), ceiling, true) + "Z");
  }, [bands, byShare, totals, ceiling]);
  const transition = { duration: reduced ? 0 : 0.45, ease: [0.22, 1, 0.36, 1] as const };
  function seek(i: number | null) {
    setPlaying(false);
    setHover(null);
    setIndex(i);
  }
  function toggleReplay() {
    if (!playing) {
      setHover(null);
      if (index == null || index === slots - 1) setIndex(0);
    }
    setPlaying(!playing);
  }
  useEffect(() => {
    if (!playing) return;
    const timer = window.setTimeout(
      () => {
        if (index === slots - 1) {
          setPlaying(false);
          setIndex(null);
        } else setIndex((index ?? -1) + 1);
      },
      reduced ? 850 : 410,
    );
    return () => window.clearTimeout(timer);
  }, [playing, index, reduced]);

  return (
    <div className="volume-flow">
      <div className="flow-header">
        <div>
          <h2>{byShare ? "Signal mix" : "Signal volume"}</h2>
          <div className="flow-reading">
            <strong>
              {num(current != null ? (focus?.values[current] ?? totals[current]!) : (focus?.count ?? total))}
            </strong>
            <span title={current != null ? label : undefined}>
              {current != null ? label : (focus?.name ?? (selected ? "Selected surfaces" : "All surfaces"))}
            </span>
          </div>
        </div>
        <div className="flow-tools">
          {bands.length > 1 && total > 0 && (
            <button
              className="flow-percent"
              type="button"
              aria-label="Show shares by interval"
              aria-pressed={byShare}
              title={byShare ? "Return to signal volume" : "Compare shares of each interval"}
              onClick={() => setRelative((value) => !value)}
            >
              <Percent aria-hidden />
            </button>
          )}
          <button
            type="button"
            aria-label={index != null ? "Clear interval" : peakLabel}
            title={index != null ? "Show the whole period" : peakLabel}
            onClick={() => seek(index != null ? null : peak)}
          >
            {index != null ? (
              <>
                <X /> Clear
              </>
            ) : (
              <>
                <Mountain /> Peak <span>{num(volumes[peak]!)}</span>
              </>
            )}
          </button>
          <button
            type="button"
            aria-label={
              playing
                ? "Pause signal replay"
                : index != null && index < slots - 1
                  ? "Play from this interval"
                  : "Replay signal volume"
            }
            onClick={toggleReplay}
          >
            {playing ? <Pause /> : <Play />}
            {playing ? "Pause" : index != null && index < slots - 1 ? "Play" : "Replay"}
          </button>
        </div>
      </div>
      <div className="flow-stage">
        <div className="flow-graph" style={probeStyle(current, slots)}>
          <div aria-hidden="true" className="flow-grid">
            {(byShare ? [0, 25, 50, 75, 100] : ticks).map((n) => (
              <div key={n} style={{ bottom: (100 * n) / ceiling + "%" }}>
                <span>
                  {num(n)}
                  {byShare ? "%" : ""}
                </span>
              </div>
            ))}
          </div>
          <svg aria-hidden="true" viewBox={"-5 0 " + slots * 10 + " 100"} preserveAspectRatio="none">
            {bands.map((b, i) => (
              <motion.path
                key={b.id}
                fill={b.ink}
                initial={reduced ? false : { d: flat }}
                animate={{ d: paths[i], opacity: accent && b.id !== accent.id ? (focus ? 0.16 : 0.3) : 1 }}
                transition={transition}
                stroke="var(--bg-surface)"
                strokeWidth="1"
                vectorEffect="non-scaling-stroke"
              />
            ))}
          </svg>
          <input
            type="range"
            min={0}
            max={slots - 1}
            step={1}
            value={value}
            aria-label={byShare ? "Signal mix by interval" : "Signal volume by interval"}
            aria-valuetext={[
              label,
              num(totals[value]!) + " signals",
              ...bands.map(
                (b) =>
                  b.name +
                  " " +
                  num(b.values[value]!) +
                  (byShare && totals[value] ? " (" + fraction(b.values[value]!, totals[value]!) + ")" : ""),
              ),
            ].join(", ")}
            onFocus={(event) => {
              if (event.target.matches(":focus-visible")) seek(value);
            }}
            onPointerMove={(e) => {
              if (e.pointerType !== "mouse" || e.buttons || playing) return;
              setHover(sampleAt(e));
            }}
            onPointerLeave={() => setHover(null)}
            onPointerDown={(event) => seek(sampleAt(event))}
            onChange={(event) => seek(event.target.valueAsNumber)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                seek(null);
              } else if (e.key === " ") {
                e.preventDefault();
                toggleReplay();
              }
            }}
          />
          <IntervalRuler count={slots} />
          {current != null && (
            <div className="flow-cursor" aria-hidden="true">
              {bands.map(
                (b) =>
                  b.values[current]! > 0 && (
                    <i
                      key={b.id}
                      style={{
                        bottom: (100 * b.ceiling[current]!) / (byShare ? denominator : limit) + "%",
                        background: b.ink,
                      }}
                    />
                  ),
              )}
            </div>
          )}
          {timeline ? (
            (["full", "narrow"] as const).map((size) => (
              <div key={size} aria-hidden="true" className={"flow-axis " + size}>
                {timeline.axes[size].map((t) => (
                  <span key={t.ratio} style={{ left: 100 * t.ratio + "%" }}>
                    {t.label}
                  </span>
                ))}
              </div>
            ))
          ) : (
            <div className="flow-axis" aria-hidden="true">
              30 intervals
            </div>
          )}
        </div>
      </div>
      <div className="flow-key" role="group" aria-label="Highlight a surface" data-size={bands.length}>
        {bands.map((b) =>
          bands.length === 1 ? (
            <div className="flow-single" key={b.id} style={inkStyle(b.ink)}>
              <i />
              {b.name}
            </div>
          ) : (
            <button
              key={b.id}
              type="button"
              style={inkStyle(b.ink)}
              aria-pressed={b.id === solo}
              aria-description={
                solo === b.id ? "Show every surface" : "Highlight " + b.name + " in the chart"
              }
              title={
                b.name +
                " · " +
                num(current === null ? b.count : b.values[current]!) +
                " signals · " +
                fraction(current === null ? b.count : b.values[current]!, denominator)
              }
              onPointerEnter={(e) => {
                if (e.pointerType === "mouse") setPreview(b.id);
              }}
              onPointerLeave={() => setPreview(null)}
              onFocus={(e) => {
                if (e.currentTarget.matches(":focus-visible")) setPreview(b.id);
              }}
              onBlur={() => setPreview(null)}
              onClick={() => {
                setPreview(null);
                setSolo(b.id === solo ? null : b.id);
              }}
            >
              <ShareMark count={current === null ? b.count : b.values[current]!} total={denominator} />
              <span>{b.name}</span>
              <span className="flow-count">
                <b>{num(current === null ? b.count : b.values[current]!)}</b>
                {byShare && (
                  <span>{fraction(current === null ? b.count : b.values[current]!, denominator)}</span>
                )}
              </span>
            </button>
          ),
        )}
      </div>
    </div>
  );
}
