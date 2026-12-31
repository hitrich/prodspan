import {
  categoryNames,
  primaryMotions,
  type LaunchInput,
  type LaunchSummary,
} from "@prodspan/idea-gtm/launch";
import { metricDirection } from "@prodspan/query-lang";
import type { Bet } from "./graph";

// The outcome worker evaluates these slugs on the selected surface after shipment.
export const measures = {
  active_users: { label: "Active users", unit: "users" },
  conversion_rate: { label: "Funnel conversion rate", unit: "%" },
  friction_rate: { label: "Friction rate", unit: "%" },
  eval_pass_rate: { label: "AI evaluation pass rate", unit: "%" },
  ai_cost_usd: { label: "AI cost", unit: "USD" },
  p95_latency_ms: { label: "95th percentile latency", unit: "ms" },
  signal_count: { label: "Signal count", unit: "signals" },
};
export const steps = ["Product", "Target", "Channel", "Review"] as const;
export const emptyBuild = {
  step: "Product" as (typeof steps)[number],
  surface: "",
  bet: "",
  title: "",
  hypothesis: "",
  metric: "",
  target: "",
  baseline: "",
  checkpoint: "30",
  launch: "",
  category: "",
  channel: "",
  budget: "",
  day: "",
};
export type BuildDraft = typeof emptyBuild;

export function measure(metric: string) {
  if (!Object.hasOwn(measures, metric)) return;
  const { label, unit } = measures[metric as keyof typeof measures];
  const direction = metricDirection(metric);
  const count = unit === "users" || unit === "signals";
  return {
    label,
    unit,
    direction,
    lower: direction === "lower_is_better",
    max: unit === "%" ? 100 : Number.MAX_SAFE_INTEGER,
    step: count ? 1 : 0.01,
  };
}

export function goal(draft: BuildDraft) {
  const metric = measure(draft.metric);
  if (!metric || !["7", "30", "90"].includes(draft.checkpoint)) return;
  const valid = (raw: string) =>
    raw.trim() &&
    Number.isFinite(+raw) &&
    +raw >= 0 &&
    +raw <= metric.max &&
    (metric.step !== 1 || Number.isInteger(+raw));
  if (!valid(draft.target) || (!metric.lower && +draft.target === 0)) return;
  if (draft.baseline && !valid(draft.baseline)) return;
  return {
    metric_slug: draft.metric,
    direction: metric.direction,
    checkpoint_days: Number(draft.checkpoint),
    target: Number(draft.target),
    ...(draft.baseline ? { baseline: Number(draft.baseline) } : {}),
  };
}

export function launchRequest(draft: BuildDraft): LaunchInput | undefined {
  const channel = primaryMotions.find((m) => m === draft.channel);
  if (
    !draft.bet ||
    !draft.launch.trim() ||
    draft.launch.length > 240 ||
    !Object.hasOwn(categoryNames, draft.category) ||
    !channel ||
    !draft.budget.trim() ||
    !Number.isFinite(+draft.budget) ||
    +draft.budget < 0 ||
    Number(Number(draft.budget).toFixed(2)) !== +draft.budget ||
    +draft.budget > 99999999999.99
  )
    return;
  if (draft.day) {
    const day = new Date(draft.day);
    if (
      !Number.isFinite(day.valueOf()) ||
      day.toISOString().slice(0, 10) !== draft.day ||
      draft.day < new Date().toISOString().slice(0, 10) ||
      draft.day > "9998-12-31"
    )
      return;
  }
  return {
    target_entity_type: "strategic_bet",
    target_entity_id: draft.bet,
    title: draft.launch.trim(),
    category: draft.category,
    preferred_motions: [channel],
    monthly_gtm_budget_usd: Number(draft.budget),
    launch_target_date: draft.day || null,
  };
}

export function relatedPlan(plans: LaunchSummary[], bet: string) {
  return plans.find(
    (p) => p.target_entity_type === "strategic_bet" && p.target_entity_id === bet && p.status !== "archived",
  );
}

export function canLaunch(bet: Bet) {
  return !["killed", "regressed_rolled_back"].includes(bet.status);
}

// Keep unpublished writing, dates and amounts in this tab. Only workspace record
// references need to survive quitting the browser.
export function rememberBuild(key: string, draft?: BuildDraft) {
  try {
    if (draft) {
      const { surface, bet } = draft;
      localStorage.setItem(key, JSON.stringify({ surface, bet }));
      sessionStorage.setItem(key, JSON.stringify(draft));
    } else {
      sessionStorage.removeItem(key);
      localStorage.removeItem(key);
    }
  } catch {
    // Private storage can be disabled. The in-memory flow still works.
  }
}

export function restoreBuild(key: string, preferred: string, surfaces: { id: string }[]) {
  const draft = { ...emptyBuild };
  try {
    const raw = JSON.parse(sessionStorage.getItem(key) || localStorage.getItem(key) || "{}");
    draft.step = steps.find((step) => step === raw?.step) ?? "Product";
    for (const field of Object.keys(draft) as (keyof BuildDraft)[]) {
      if (field !== "step" && typeof raw?.[field] === "string" && raw[field].length <= 2000)
        draft[field] = raw[field];
    }
  } catch {
    return { ...emptyBuild, surface: preferred || (surfaces.length === 1 ? surfaces[0]!.id : "") };
  }
  const surface = preferred || draft.surface || (surfaces.length === 1 ? surfaces[0]!.id : "");
  if (!surfaces.some((s) => s.id === surface)) return { ...emptyBuild };
  if (surface !== draft.surface) return { ...emptyBuild, surface };
  if (!draft.bet && (!draft.title.trim() || !draft.hypothesis.trim())) draft.step = "Product";
  if (!draft.bet && (draft.step === "Review" || draft.step === "Channel")) draft.step = "Product";
  if (draft.step === "Review" && !launchRequest(draft)) draft.step = "Channel";
  return draft;
}
