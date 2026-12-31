"use client";
import type { ReactNode } from "react";
export { BuildVsDistSplitBar, type BuildVsDistSplitBarProps } from "./distribution";
export { HealthGauge, CrossProbeSparkline, useTimelineProbe } from "./telemetry";
import {
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  CircleAlert,
  CircleDot,
  CircleHelp,
  CircleMinus,
  ListFilter,
  GitFork,
  Ban,
  TriangleAlert,
} from "lucide-react";
export {
  ChromeProvider,
  Button,
  Avatar,
  CommandPalette,
  FileDropzone,
  Switch,
  SegmentedControl,
  Checkbox,
  Spinner,
  KeyHint,
  HoverCard,
} from "@loreanai/chrome-ui";

const ramps = {
  critical: ["critical", CircleAlert],
  high: ["regression", TriangleAlert],
  medium: ["opportunity", CircleDot],
  low: ["neutral", CircleMinus],
  info: ["neutral", CircleHelp],
  success: ["verified-win", CheckCircle2],
  degraded: ["critical", CircleAlert],
  healthy: ["verified-win", CheckCircle2],
  warning: ["regression", TriangleAlert],
  rejected_generic: ["critical", Ban],
  shortlisted: ["verified-win", CheckCircle2],
  mined: ["opportunity", CircleDot],
  archived: ["neutral", CircleMinus],
  promoted_to_bet: ["verified-win", CheckCircle2],
  pivot: ["pivot", GitFork],
  gap_behind: ["competitor-threat", TriangleAlert],
  parity: ["neutral", CircleMinus],
  moat_ahead: ["verified-win", CheckCircle2],
  unknown: ["neutral", CircleHelp],
} as const;
export function SeverityPill({ value, children }: { value: string; children?: ReactNode }) {
  const key = (value || "unknown").toLowerCase();
  const [ramp, Icon] = ramps[key as keyof typeof ramps] ?? ramps.info;
  return (
    <span
      className="ps-severity"
      style={
        ramp === "pivot"
          ? { background: "var(--pivot-signal-bg)", color: "var(--pivot-signal-text)" }
          : { background: "var(--status-" + ramp + "-bg)", color: "var(--status-" + ramp + "-text)" }
      }
    >
      <Icon size={14} />
      {children ?? key.slice(0, 1).toUpperCase() + key.slice(1).replaceAll("_", " ")}
    </span>
  );
}
export function DeltaBadge({
  value,
  lower = false,
  unit = "%",
}: {
  value: number;
  lower?: boolean;
  unit?: string;
}) {
  if (!Number.isFinite(value)) return null;
  const Icon = value === 0 ? CircleMinus : value > 0 ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={"ps-delta " + (value === 0 ? "muted" : value < 0 === lower ? "win" : "loss")}
      title="Change from previous period"
    >
      <Icon size={14} />
      {value > 0 ? "+" : ""}
      {+value.toFixed(1)}
      {unit}
    </span>
  );
}
export function DiffMatrixCell({
  status,
  onClick,
  children,
}: {
  status: string;
  onClick: () => void;
  children?: ReactNode;
}) {
  return (
    <button className="btn ghost" onClick={onClick}>
      <SeverityPill value={status} />
      {children}
    </button>
  );
}
export function FilterToggle({ active, onToggle }: { active: boolean; onToggle: () => void }) {
  return (
    <button aria-pressed={active} className="btn" onClick={onToggle}>
      <ListFilter size={15} />
      Filters
    </button>
  );
}
