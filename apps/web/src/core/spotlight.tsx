import { useId, useState, type CSSProperties } from "react";
import { Activity, ShieldAlert } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { answerText } from "../product/answer-text";
import { stepReading } from "../product/step-reading";
import { money, num } from "../shared";
import type { FeedItem } from "./models";

export function subject(kind: string, slug?: string) {
  if (kind === "competitor") return "market";
  if (kind !== "issue") return "alert";
  if (slug === "sso-enterprise") return "access";
  if (slug === "billing") return "payment";
  if (slug === "first-export" || slug === "clip-finder" || slug === "caption-studio") return "film";
  return "report";
}

// A small two-ink illustration of the subject. No quantities are encoded here.
export function ChangeSketch({ type }: { type: ReturnType<typeof subject> }) {
  const id = useId();
  const tint = "var(--scene-tint)",
    paper = "var(--scene-page)",
    ink = "var(--scene-ink)";
  const hatch = "url(#" + id + ")";
  return (
    <svg
      className="change-sketch"
      viewBox="0 0 176 146"
      aria-hidden="true"
      fill="none"
      stroke={ink}
      strokeWidth="1.7"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      <defs>
        <pattern id={id} width="4.5" height="4.5" patternUnits="userSpaceOnUse" patternTransform="rotate(32)">
          <rect width="4.5" height="4.5" fill={tint} stroke="none" />
          <path d="M0 0V5" strokeWidth="1.5" />
        </pattern>
      </defs>
      <g className="scene-fly">
        <circle cx="88" cy="74" r="57" fill={tint} stroke="none" />
        <ellipse cx="88" cy="74" rx="81" ry="40" transform="rotate(-26 88 74)" strokeDasharray="1 4" />
        <path d="M25 54h-8m4-4v8m128 31h9m-4-4v8M94 9v7m-3-3.5h6" />
        <circle cx="32" cy="111" r="3" fill={ink} />
        <circle cx="139" cy="22" r="5" fill={paper} />
      </g>
      <g className="scene-object">
        {type === "access" ? (
          <g transform="rotate(-14 85 72)">
            <path d="M54 67V49a30 30 0 0 1 60 0v18h-11V49a19 19 0 0 0-38 0v18Z" fill={paper} />
            <path d="M57 55V49a27 27 0 0 1 25-27" opacity=".5" />
            <rect x="45" y="62" width="86" height="58" rx="13" fill={hatch} />
            <rect x="40" y="56" width="86" height="58" rx="13" fill={paper} />
            <path d="M49 77v-8q0-5 5-5h13M109 107h4q6 0 6-6v-5" />
            <path d="M80 89a9 9 0 1 1 6 0l2 12H78Z" fill={ink} />
            <path
              className="scene-thread"
              d="M137 112C159 94 167 67 136 69L49 90C12 99 8 78 30 65"
              strokeDasharray="3 4"
            />
            <path d="m21 65 10-1-1 10" strokeWidth="2.5" />
          </g>
        ) : type === "film" ? (
          <g transform="rotate(-12 88 76)">
            <rect x="48" y="42" width="90" height="78" rx="8" fill={hatch} />
            <rect x="39" y="32" width="90" height="78" rx="7" fill={paper} />
            <path d="M40 48h88M40 94h86" />
            {[48, 63, 78, 93, 108].map((x) => (
              <path key={x} d={"M" + x + " 39h5m-5 63h5"} strokeWidth="4" />
            ))}
            <path d="M74 56v30l25-15Z" fill={hatch} />
            <path d="M117 85h30m-10-10 10 10-10 10" strokeWidth="3.5" />
          </g>
        ) : type === "payment" ? (
          <g transform="rotate(-15 88 74)">
            <rect x="39" y="51" width="110" height="64" rx="9" fill={hatch} />
            <rect x="29" y="37" width="110" height="64" rx="9" fill={paper} />
            <path d="M29 53h110v12H29Z" fill={ink} />
            <path d="M42 81h20m7 0h16" />
            <circle cx="120" cy="95" r="21" fill={paper} />
            <path d="M127 87h-10a4 4 0 0 0 0 8h6a4 4 0 0 1 0 8h-10m7-20v24" strokeWidth="2.8" />
          </g>
        ) : type === "market" ? (
          <g transform="rotate(-24 88 73)">
            <path d="m43 63 96-24v67L43 84Z" fill={hatch} />
            <rect x="31" y="62" width="33" height="24" rx="4" fill={paper} />
            <path d="M83 91v34m0-30-28 20m28-20 30 20" strokeWidth="4" />
            <ellipse cx="131" cy="73" rx="17" ry="34" fill={paper} />
            <ellipse cx="132" cy="73" rx="11" ry="26" fill={tint} />
            <path d="m75 56 1 33m23-40v46m29-20q0-13 5-17" />
          </g>
        ) : (
          <g transform="rotate(-10 88 72)">
            <rect x="54" y="35" width="82" height="92" rx="7" fill={hatch} />
            <path d="M48 24h59l20 20v65q0 6-6 6H48q-6 0-6-6V30q0-6 6-6Z" fill={paper} />
            <path d="M106 24v20h20M56 44h29M56 55h42M56 66h16M56 77h23" />
            <circle cx="111" cy="89" r="25" fill={tint} />
            {type === "alert" ? (
              <path d="M111 74v18m0 9v1" strokeWidth="6" />
            ) : (
              <>
                <circle cx="111" cy="89" r="18" fill={paper} />
                <path d="m129 107 14 14" strokeWidth="8" />
                <path d="M99 89h24m-21 7h12" />
              </>
            )}
          </g>
        )}
      </g>
      <path className="scene-star" d="m44 19 3 9 8 3-8 3-3 9-3-9-8-3 8-3Z" fill={paper} />
    </svg>
  );
}

export function ChangeRanking({
  items,
  current,
  select,
}: {
  items: FeedItem[];
  current: number;
  select: (i: number) => void;
}) {
  const [signals, showSignals] = useState(false);
  const motionOff = useReducedMotion();
  const key = useId();
  const hasSignals = items.some((item) => item.signal_count != null);
  const byCount = signals && hasSignals;
  const amount = (item: FeedItem) => (byCount ? item.signal_count : item.arr_at_risk_usd);
  const max = Math.max(1, ...items.map((item) => amount(item) ?? 0));
  return (
    <div className="change-ranking">
      <div className="change-units">
        {byCount ? <Activity aria-hidden /> : <ShieldAlert aria-hidden />}
        <span>{byCount ? "Signal volume" : "Annual revenue at risk"}</span>
        {hasSignals && (
          <div role="group" aria-label="Compare changes by">
            <button
              type="button"
              aria-pressed={!byCount}
              aria-label="ARR, annual revenue at risk"
              onClick={() => showSignals(false)}
            >
              ARR
            </button>
            <button
              type="button"
              aria-pressed={byCount}
              aria-label="Signals by count"
              onClick={() => showSignals(true)}
            >
              Signals
            </button>
          </div>
        )}
      </div>
      <div
        role="group"
        aria-label="Preview changes"
        className="change-options"
        onKeyDown={(event) => stepReading(event, "vertical", select)}
      >
        {items.map((item, index) => {
          const title = answerText(item.title, "Review change");
          const value = amount(item);
          const reading = byCount ? (value == null ? "—" : num(value)) : value ? money(value) : "—";
          const description = byCount
            ? value == null
              ? "No reported signal count"
              : "Signals"
            : value
              ? "At risk per year"
              : "No reported revenue at risk";
          return (
            <button
              type="button"
              key={item.id}
              aria-description={"Preview change. " + description}
              aria-pressed={current === index}
              title={title + " · " + description}
              onClick={() => select(index)}
            >
              {current === index && (
                <motion.span
                  aria-hidden="true"
                  className="change-selection"
                  layoutId={motionOff ? undefined : key}
                  initial={false}
                  transition={{ type: "spring", stiffness: 540, damping: 41 }}
                />
              )}
              <span>{title}</span> <b key={reading}>{reading}</b>
              <i aria-hidden="true">
                <span style={{ "--share": (value ?? 0) / max } as CSSProperties} />
              </i>
            </button>
          );
        })}
      </div>
    </div>
  );
}
