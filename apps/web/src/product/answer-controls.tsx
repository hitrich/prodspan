"use client";

import { ArrowRight, type LucideIcon } from "lucide-react";
import { type CSSProperties, type ReactNode } from "react";
import { useApp } from "../shared";
import { answerText } from "./answer-text";
import { safePath } from "./ui";
import "./answer-motion.css";

// A native range handles touch, keyboard and drag. Each large tick represents
// one real item. There are no intermediate values or automatic page changes.
export function AnswerScrubber({
  label,
  position,
  count,
  select,
  done,
}: {
  label: string;
  position: number;
  count: number;
  select: (index: number) => void;
  done?: (index: number) => boolean;
}) {
  if (count < 2 || count > 24) return null;
  return (
    <span className="ps-answer-scrub" style={{ "--slot": 100 / count + "%" } as CSSProperties}>
      <span aria-hidden>
        {Array.from({ length: count }, (_, i) => (
          <span key={i} data-current={i === position} data-complete={done?.(i)}>
            <b />
          </span>
        ))}
      </span>
      {position >= 0 && (
        <input
          type="range"
          aria-label={"Preview " + label}
          aria-valuetext={position + 1 + " of " + count}
          min={1}
          max={count}
          value={position + 1}
          onChange={(event) => select(event.currentTarget.valueAsNumber - 1)}
        />
      )}
    </span>
  );
}

export function Recommendation({
  subject,
  marker: Marker,
  title,
  children,
}: {
  subject?: unknown;
  marker?: LucideIcon;
  title: string;
  children?: ReactNode;
}) {
  const name = answerText(subject);
  return (
    <div className="ps-recommendation">
      {name && name !== title && (
        <small dir="auto">
          {Marker && <Marker size={15} aria-hidden />}
          {name}
        </small>
      )}
      <h3 dir="auto">{title}</h3>
      {children}
    </div>
  );
}

export function Open({
  href,
  children,
  secondary,
}: {
  href: string;
  children: ReactNode;
  secondary?: boolean;
}) {
  const { go } = useApp();
  if (!safePath(href)) return null;
  return (
    <button
      type="button"
      className={secondary ? "btn" : "btn primary"}
      onClick={() => go(href, { copilot: null, threadId: null })}
    >
      {children}
      {!secondary && <ArrowRight size={14} aria-hidden />}
    </button>
  );
}

// Keep a shared zero point when a loss and a profit appear in the same comparison.
export function Comparison({
  items,
  max,
  highlight,
}: {
  items: [string, number, string][];
  max: number;
  highlight?: number;
}) {
  const rows = items.filter(([, n]) => Number.isFinite(n));
  if (!rows.length) return null;
  const values = rows.map(([, v]) => v);
  const low = Math.min(0, ...values);
  const span = Math.max(max, ...values) - low || 1;
  return (
    <dl className="ps-comparison">
      {rows.map(([label, v, formatted], index) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>
            <span className="ps-comparison-track" aria-hidden>
              <i
                style={{
                  insetInlineStart: ((Math.min(0, v) - low) / span) * 100 + "%",
                  transform: "scaleX(" + Math.abs(v) / span + ")",
                }}
                data-emphasis={index === highlight || undefined}
                data-loss={v < 0}
              />
              {low < 0 && <b style={{ insetInlineStart: (-low / span) * 100 + "%" }} />}
            </span>
            <strong className={v < 0 ? "ps-critical" : undefined}>{formatted}</strong>
          </dd>
        </div>
      ))}
    </dl>
  );
}
