import { median, type replay, type Rule } from "@prodspan/query-lang";
import { answerText } from "./answer-text";

type Sample = ReturnType<typeof replay>["series"][number];
export type Reading = {
  timestamp: string;
  value: number | null;
  baseline: number | null;
  low?: number;
  high?: number;
  start: number;
  end: number;
};

const shortDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC",
  day: "numeric",
  month: "short",
});
const detail = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const axis = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 4 });

export function groupLabel(
  key: Record<string, string>,
  position: number,
  names: Record<string, string>,
  metrics: Record<string, string>,
) {
  const labels = Object.entries(key).flatMap(([kind, value]) => {
    if (kind === "guardrail_key") return [];
    if (kind.endsWith("_id")) return names[value] ? [answerText(names[value])] : [];
    const text = answerText(value).replaceAll("_", " ");
    if (!text) return [];
    if (kind === "metric") return [Object.hasOwn(metrics, value) ? metrics[value]! : text];
    if (kind === "guardrail") return [text];
    return [kind.replaceAll("_", " ") + " · " + text];
  });
  return [...new Set(labels.filter(Boolean))].join(" · ") || "Group " + position;
}

export function ruleUnit(rule: Rule, group?: Record<string, string>) {
  if (rule.rule_type === "competitor_trigger") return "";
  if (rule.rule_type === "bet_outcome_guardrail" && !group?.guardrail_key) return "%";
  const name = String(group?.metric ?? rule.condition.metric ?? "");
  if (rule.condition.denominator_pql || /(_pct|_rate)$/.test(name)) return "%";
  if (name.endsWith("_usd")) return "$";
  if (name.endsWith("_ms")) return "ms";
  return "";
}
export function readingText(n: number | null, unit: string, compact = false) {
  if (n == null || !Number.isFinite(n)) return "—";
  const number = (compact ? axis : detail).format(n);
  if (unit === "$") return "$" + number;
  return number + (unit === "ms" ? " ms" : unit);
}

export function shortDay(timestamp: string) {
  return shortDate.format(new Date(timestamp));
}

// The replay API emits contiguous, equally spaced buckets. Position daily windows by
// their actual start and end indices so even partial UTC days retain their true width.
export function readings(samples: Sample[], daily: boolean): Reading[] {
  if (!daily)
    return samples.map(({ timestamp, baseline, value }, i) => ({
      timestamp,
      baseline,
      value,
      start: i,
      end: i + 1,
    }));
  const result: Reading[] = [];
  let start = 0;
  while (start < samples.length) {
    const timestamp = samples[start]!.timestamp;
    const day = timestamp.slice(0, 10);
    const values: number[] = [];
    const baselines: number[] = [];
    let end = start;
    while (end < samples.length && samples[end]!.timestamp.startsWith(day)) {
      const sample = samples[end++]!;
      if (sample.value != null) values.push(sample.value);
      if (sample.baseline != null) baselines.push(sample.baseline);
    }
    result.push({
      start,
      end,
      timestamp,
      value: values.length ? median(values) : null,
      baseline: baselines.length ? median(baselines) : null,
      low: values.length ? Math.min(...values) : undefined,
      high: values.length ? Math.max(...values) : undefined,
    });
    start = end;
  }
  return result;
}

export function rangeScale(samples: Sample[], guides: number[], unit: string, count = false) {
  let bottom = Math.min(0, ...guides);
  let peak = Math.max(0, ...guides);
  for (const p of samples) {
    bottom = Math.min(bottom, p.value ?? 0, p.baseline ?? 0);
    peak = Math.max(peak, p.value ?? 0, p.baseline ?? 0);
  }
  // Rates have a meaningful ceiling. Negative margins and over-100% ratios
  // expand the scale just as they do for signed units and currencies.
  if (unit === "%" && bottom >= 0 && peak >= 55 && peak <= 100)
    return { low: 0, high: 100, ticks: [0, 25, 50, 75, 100] };
  const span = Math.max(1, peak - bottom);
  const order = 10 ** Math.floor(Math.log10(span / 4));
  const nice = ([1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].find((n) => n * order >= span / 5) ?? 10) * order;
  const step = count ? Math.ceil(nice) : nice;
  const first = Math.floor(bottom / step);
  const last = Math.max(first + 3, Math.ceil((peak + span * 0.04) / step));
  const ticks = Array.from({ length: last - first + 1 }, (_, i) =>
    Number(((first + i) * step).toPrecision(12)),
  );
  return { low: ticks[0]!, high: ticks[ticks.length - 1]!, ticks };
}

export function trace(
  points: Reading[],
  key: "value" | "baseline",
  x: (point: Reading) => number,
  y: (value: number) => number,
) {
  const runs: string[] = [];
  const isolated: string[] = [];
  for (const [i, point] of points.entries()) {
    const value = point[key];
    if (value == null) continue;
    const starts = points[i - 1]?.[key] == null;
    const xy = x(point).toFixed(3) + "," + y(value).toFixed(3);
    // A lone point has no line segment. Render it as a dot with a round stroke cap.
    if (starts && points[i + 1]?.[key] == null) isolated.push("M" + xy + "h0");
    else runs.push((starts ? "M" : "L") + xy);
  }
  return { line: runs.join(""), dots: isolated.join("") };
}
