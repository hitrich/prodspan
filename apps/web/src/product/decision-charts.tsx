"use client";

import { ArrowLeft, ArrowRight, UsersRound } from "lucide-react";
import { useId, useState } from "react";
import { num } from "../shared";
import { stepReading } from "./step-reading";
import "./decision-charts.css";

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const rounded = (n: number) => Number(n.toFixed(2));
const signed = (n: number) => (n < 0 ? "−" : n > 0 ? "+" : "");

function Readings({
  label,
  items,
  selected,
  select,
}: {
  label: string;
  items: [string, string, string][];
  selected: number;
  select: (index: number) => void;
}) {
  return (
    <div
      className="ps-plot-readings"
      role="group"
      aria-label={label}
      onKeyDown={(event) => stepReading(event, "horizontal", select)}
    >
      {items.map(([name, value, tip], index) => (
        <button
          type="button"
          key={name}
          title={items.length > 2 ? tip : undefined}
          aria-description={tip}
          aria-pressed={selected === index}
          onClick={() => select(index)}
          onFocus={() => select(index)}
        >
          <span>{name}</span>
          <strong key={value}>{value}</strong>
        </button>
      ))}
    </div>
  );
}

export function MarginFigure({
  current,
  projected,
  power,
  cost,
}: {
  current: number;
  projected: number;
  power: number;
  cost: boolean;
}) {
  const [focus, select] = useState(1);
  const [byUsage, setByUsage] = useState(false);
  const hatch = useId();
  if (![current, projected].every(Number.isFinite)) return null;
  const fmt = (value: number) => (cost ? usd.format(value) : num(value) + "%");
  // Power-user margin is available for the projection only. Compare these
  // groups within that projection, never against the overall current margin.
  const canCompare = !cost && Number.isFinite(power);
  const usage = canCompare && byUsage;
  const first = usage ? projected : current;
  const second = usage ? power : projected;
  const delta = rounded(second - first);
  // Two scenarios, not time samples. Keep a true zero even when a margin turns negative.
  const low = Math.min(0, first, second);
  const high = Math.max(cost ? 0 : 100, first, second);
  const y = (value: number) => 78 - (68 * (value - low)) / (high - low || 1);
  const left = y(first);
  const right = y(second);
  const base = focus ? left : right;
  const end = focus ? right : left;
  return (
    <figure
      className="ps-decision-figure ps-margin-figure"
      aria-label={
        usage
          ? "Projected gross margin by usage"
          : cost
            ? "Monthly AI cost comparison"
            : "Gross margin comparison"
      }
    >
      <h3 className="ps-plot-delta" aria-live="polite" aria-atomic="true">
        <strong key={delta}>
          {signed(delta)}
          {cost ? usd.format(Math.abs(delta)) : num(Math.abs(delta))}
        </strong>
        <span>
          {cost
            ? "per month"
            : usage
              ? "projected gap in points"
              : Math.abs(delta) === 1
                ? "percentage point"
                : "percentage points"}
        </span>
      </h3>
      <Readings
        label={usage ? "Compare projected margins" : "Inspect scenarios"}
        selected={focus}
        select={select}
        items={
          usage
            ? [
                ["All users", fmt(first), "Projected gross margin across all users"],
                ["Heavy users", fmt(second), "Projected gross margin for heavy users"],
              ]
            : [
                [
                  "Current",
                  fmt(current),
                  "Current " + (cost ? "monthly AI cost" : "gross margin") + " · " + fmt(current),
                ],
                [
                  "Projected",
                  fmt(projected),
                  "Projected " + (cost ? "monthly AI cost" : "gross margin") + " · " + fmt(projected),
                ],
              ]
        }
      />
      <div className="ps-scenario-slope" aria-hidden>
        <svg aria-hidden viewBox="0 0 320 88" preserveAspectRatio="none">
          <defs>
            <pattern id={hatch} width="6" height="6" patternUnits="userSpaceOnUse">
              <path d="M-1 1L1 -1M0 6L6 0M5 7L7 5" stroke="currentColor" opacity=".45" />
            </pattern>
          </defs>
          <path d="M12 6V78M308 6V78" stroke="var(--ps-line)" strokeDasharray="3 3" />
          <path d={"M12 " + y(0) + "H308"} stroke="var(--text-secondary)" opacity=".52" />
          <path
            className="ps-slope-area"
            d={"M12 " + left + "L308 " + right + "V" + base + "H12Z"}
            fill={"url(#" + hatch + ")"}
          />
          <path d={"M12 " + base + "H308"} stroke="currentColor" strokeDasharray="4 4" />
          <path
            className="ps-slope-line"
            pathLength="1"
            d={"M12 " + left + "L308 " + right}
            stroke="currentColor"
            strokeWidth="2.5"
          />
        </svg>
        <span className="ps-plot-zero" style={{ top: (y(0) / 88) * 100 + "%" }}>
          {cost ? "$0" : "0%"}
        </span>
        <i className="ps-plot-point" style={{ left: "3.75%", top: (left / 88) * 100 + "%" }} />
        <i className="ps-plot-point" style={{ left: "96.25%", top: (right / 88) * 100 + "%" }} />
        <i
          className="ps-plot-halo"
          style={{ left: focus ? "96.25%" : "3.75%", top: (end / 88) * 100 + "%" }}
        />
      </div>
      {canCompare && (
        <figcaption>
          <button
            type="button"
            className="ps-usage-switch"
            onClick={() => {
              setByUsage(!usage);
              select(1);
            }}
          >
            {usage ? (
              <>
                <ArrowLeft size={16} aria-hidden /> Back to current vs projected
              </>
            ) : (
              <>
                <UsersRound size={16} aria-hidden /> Projected for heavy users
                <b className={power < 0 ? "ps-critical" : undefined}>{fmt(power)}</b>
                <ArrowRight size={16} aria-hidden />
              </>
            )}
          </button>
        </figcaption>
      )}
    </figure>
  );
}

type Scenario = { cache: number; retry: number; margin: number; cost: number };
const cacheRates = [0, 50, 90];
const retries = [1, 2, 3];

export function ScenarioGrid({
  cells,
  cache,
  retry,
  disabled,
  choose,
}: {
  cells: Scenario[];
  cache: string;
  retry: string;
  disabled: boolean;
  choose: (cell: Scenario) => void;
}) {
  const [preview, inspect] = useState<number>();
  if (!cells.length) return null;
  const selected =
    cache && retry ? cells.find((c) => c.cache === Number(cache) && c.retry === Number(retry)) : undefined;
  const active = preview == null ? selected : (cells[preview] ?? selected);
  return (
    <div className="ps-stack tight">
      <strong>Gross margin by cache hits and attempts</strong>
      <div
        className="ps-sensitivity"
        role="group"
        aria-label="Choose a cache and retry scenario"
        onPointerLeave={() => inspect(undefined)}
        onBlur={() => inspect(undefined)}
        onKeyDown={(event) => {
          if (event.altKey || event.metaKey || event.ctrlKey) return;
          const slot = Number((event.target as HTMLElement).dataset.slot);
          const x = slot % 3;
          const y = slot - x;
          const targets: Record<string, number> = {
            ArrowDown: (slot + 3) % 9,
            ArrowUp: (slot + 6) % 9,
            ArrowLeft: y + ((x + 2) % 3),
            ArrowRight: y + ((x + 1) % 3),
            Home: y,
            End: y + 2,
          };
          const target = targets[event.key];
          if (target == null) return;
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.querySelector<HTMLButtonElement>('[data-slot="' + target + '"]')?.focus();
        }}
      >
        <small>Cache</small>
        {retries.map((v) => (
          <small key={v} data-axis={active?.retry === v}>
            {v}×
          </small>
        ))}
        {cacheRates.map((rate, row) => (
          <div key={rate} className="ps-sensitivity-row">
            <small data-axis={active?.cache === rate}>{rate}%</small>
            {retries.map((attempt, column) => {
              const index = cells.findIndex((c) => c.cache === rate && c.retry === attempt);
              const cell = cells[index];
              if (!cell || !Number.isFinite(cell.margin)) return <span key={attempt}>—</span>;
              const margin = num(cell.margin) + "%";
              return (
                <button
                  type="button"
                  key={attempt}
                  disabled={disabled}
                  data-slot={row * 3 + column}
                  aria-pressed={cell === selected}
                  aria-label={rate + "% cache hits, " + attempt + "× retries, " + margin + " margin"}
                  onPointerEnter={(e) => {
                    if (e.pointerType === "mouse") inspect(index);
                  }}
                  onFocus={() => inspect(index)}
                  onClick={() => choose(cell)}
                  className={cell.margin < 0 ? "ps-critical" : "ps-good"}
                >
                  {margin}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <small className="ps-scenario-reading" role="status" aria-atomic="true">
        {active ? (
          <>
            <span>
              {active === selected ? "Selected" : "Preview"} · {num(active.margin)}% margin
            </span>
            {Number.isFinite(active.cost) && <b key={active.cost}>{usd.format(active.cost)} AI cost / mo</b>}
          </>
        ) : (
          "Choose a margin to fill in the two fields below."
        )}
      </small>
    </div>
  );
}

export function OutcomeFigure({
  baseline,
  actual,
  target,
  metric,
  unit,
}: {
  baseline: number;
  actual: number;
  target: number;
  metric: string;
  unit: string;
}) {
  const [focus, select] = useState(1);
  const low = Math.min(baseline, actual, target);
  const span = Math.max(baseline, actual, target) - low;
  // A range between observations. The baseline is a tick, never an implied zero.
  const x = (value: number) => (span ? 4 + ((value - low) * 92) / span : 50);
  const fmt = (v: number, difference = false) => {
    const amount = v.toLocaleString("en-US", { maximumFractionDigits: 6 });
    if (unit === "usd") return "$" + amount;
    return amount + (unit === "pct" ? (difference ? " pts" : "%") : unit === "ms" ? " ms" : "");
  };
  const change = actual - baseline;
  const gap = actual - target;
  const plan = target - baseline;
  const difference = focus === 0 ? change : focus === 2 ? plan : gap;
  const relation =
    focus === 0
      ? "since baseline"
      : focus === 2
        ? "planned change"
        : gap < 0
          ? "below target"
          : gap > 0
            ? "above target"
            : "on target";
  return (
    <figure className="ps-decision-figure ps-outcome-figure" aria-label={metric + " at day 30"}>
      <small>Day 30 · {metric}</small>
      <div className="ps-plot-delta" aria-live="polite" aria-atomic="true">
        <strong key={focus}>
          {focus === 1 ? "" : signed(difference)}
          {fmt(Math.abs(difference), true)}
        </strong>
        <span>{relation}</span>
      </div>
      <div className="ps-outcome-range" aria-hidden>
        <div
          className="ps-outcome-plan"
          style={{
            left: Math.min(x(target), x(baseline)) + "%",
            width: Math.abs(x(target) - x(baseline)) + "%",
          }}
        />
        <i className="ps-outcome-start" style={{ left: x(baseline) + "%" }} />
        <i className="ps-outcome-goal" style={{ left: x(target) + "%" }} />
        <i className="ps-plot-point" style={{ left: x(actual) + "%" }} />
        <i
          className="ps-plot-halo"
          style={{ left: x(focus === 0 ? baseline : focus === 2 ? target : actual) + "%" }}
        />
      </div>
      <Readings
        label="Compare day 30 results"
        selected={focus}
        select={select}
        items={[
          ["Baseline", fmt(baseline), "Compare the observation with the starting value"],
          ["Actual", fmt(actual), "Compare the observed value with the target"],
          ["Target", fmt(target), "Compare the original target with the baseline"],
        ]}
      />
    </figure>
  );
}
