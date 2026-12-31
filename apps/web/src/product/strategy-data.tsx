"use client";
import { type ReactNode, useId, useState } from "react";
import "./strategy-filters.css";
import {
  ChevronDown,
  CircleDashed,
  Crosshair,
  FlaskConical,
  Lightbulb,
  SlidersHorizontal,
  Target,
  Waypoints,
} from "lucide-react";
import { fieldOf, pins } from "../core/url";
import { num, useApp } from "../shared";
import type { Bet } from "./graph";
import { human, rec, str, Status } from "./ui";

export function BetStatus({ state }: { state: string }) {
  const labels: Record<string, string> = {
    flat_missed: "Missed target",
    verified_win: "Met target",
    partial_win: "Partly met",
    regressed_rolled_back: "Rolled back",
    verifying_outcome: "Checking results",
    killed: "Stopped",
  };
  return <Status state={state}>{Object.hasOwn(labels, state) ? labels[state] : undefined}</Status>;
}

/** Strategy and competitor edits share the product lead role gate. */
export function usePlanningAccess() {
  const { session } = useApp();
  const writable = !session.read_only && ["owner", "product_lead"].includes(session.role);
  const reason = writable
    ? undefined
    : session.read_only
      ? "Read-only workspace"
      : "Requires product lead access";
  return { writable, reason };
}

/** Keep unrelated workspace pins when clearing a planning view. */
export function withoutPins(params: URLSearchParams, ...fields: string[]) {
  return (
    pins(params)
      .filter((clause) => !fields.includes(fieldOf(clause.replace(/^-/, ""))?.toLowerCase() ?? ""))
      .join(";") || null
  );
}

/** Keep the same form controls and filter state when the workspace gets narrow. */
export function PlanningFilters({
  label,
  summary,
  filtered,
  children,
}: {
  label: string;
  summary?: string;
  filtered: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <button
        className="btn ps-filter-toggle"
        type="button"
        aria-expanded={open}
        aria-controls={id}
        aria-label={filtered ? label + ", filters active" : undefined}
        onClick={() => setOpen(!open)}
      >
        <SlidersHorizontal size={15} />
        {label}
        {filtered && <span className="ps-filter-indicator" aria-hidden="true" />}
        <ChevronDown size={14} />
      </button>
      {summary && (
        <small className="ps-filter-summary" role="status">
          {summary}
        </small>
      )}
      <div id={id} className="ps-filter-fields" data-open={open}>
        {children}
      </div>
    </>
  );
}

export function NodeKind({ kind }: { kind: string }) {
  const Icon =
    kind === "desired_outcome"
      ? Target
      : kind === "opportunity"
        ? Crosshair
        : kind === "sub_opportunity"
          ? Waypoints
          : kind === "solution"
            ? Lightbulb
            : kind === "assumption_test"
              ? FlaskConical
              : CircleDashed;
  return (
    <span className="ps-kind" data-kind={kind}>
      <Icon size={15} aria-hidden="true" />
      {human(kind)}
    </span>
  );
}

export const risks = ["value", "usability", "feasibility", "viability"];
export const riskQuestions: Record<string, string> = {
  value: "Will customers choose this over what they use today?",
  usability: "Can a new customer finish the task without help?",
  feasibility: "Can the team deliver this with the time and resources available?",
  viability: "Will this work for the business at the expected cost?",
};
export function risk(b: Bet | undefined, k: string) {
  const r = b?.cagan_four_risks?.[k];
  return str(rec(r).rating ?? rec(r).level, str(r, "unvalidated"));
}
export function Risks({ bet }: { bet: Bet }) {
  const levels = risks.map((k) => risk(bet, k));
  const highest = ["high", "unvalidated", "medium", "low"].find((v) => levels.includes(v));
  const count = levels.filter((v) => v === highest).length;
  const title = risks.map((k, i) => human(k) + " · " + human(levels[i]!)).join(", ");
  const label =
    highest === "unvalidated"
      ? count + " unchecked"
      : highest === "low"
        ? "All low"
        : highest
          ? count + " " + highest
          : "Review risks";
  return (
    <span className="ps-row ps-risks ps-risk-quad">
      <span role="img" data-level={highest} title={title} aria-label={title}>
        {label}
      </span>
    </span>
  );
}

const day = 86400000;
const utcDay = (iso: string) => Math.floor(Date.parse(iso) / day);

// Compare calendar days in UTC. A shipment on its target date is on time, even after midnight.
export function delivery(b: Bet, today: number) {
  const target = b.target_ship_date ? utcDay(b.target_ship_date) : undefined;
  const shipped = b.shipped_at ? utcDay(b.shipped_at) : undefined;
  const start = shipped != null && b.created_at ? utcDay(b.created_at) : today;
  const remaining = target != null ? target - start : undefined;
  const median = Number(b.duration_p50_days);
  const outer = Number(b.duration_p90_days);
  const slip = (duration: number) =>
    target == null ? 0 : shipped != null ? shipped - target : duration > 0 ? start + duration - target : 0;
  return { remaining, median, outer, drift: slip(median), tailDrift: slip(outer) };
}
export const todayUTC = () => Math.floor(Date.now() / day);

export function ForecastRail({
  median,
  outer,
  maximum,
  target,
  drift,
}: {
  median: number;
  outer: number;
  maximum: number;
  target?: number;
  drift?: boolean;
}) {
  if (!(median > 0 && outer >= median && maximum > 0)) return null;
  const position = (v: number) => Math.min(100, Math.max(0, (100 * v) / maximum)) + "%";
  return (
    <span className="ps-forecast-track" aria-hidden="true">
      <span className="ps-forecast-bar" style={{ width: position(outer) }}>
        <i style={{ width: (100 * median) / outer + "%" }} />
      </span>
      {target != null && Number.isFinite(target) && target <= maximum && (
        <i className="ps-forecast-pin" data-late={drift} style={{ left: position(target) }} />
      )}
    </span>
  );
}

export function DurationLabel({ median, outer }: { median: number; outer: number }) {
  return (
    <span className="ps-duration-label ps-num">
      <b>{num(median)}d</b> <span>/</span> {num(outer)}d
    </span>
  );
}
