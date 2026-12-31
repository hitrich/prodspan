"use client";
import { biggestShortfall, launchGoal } from "./launch-guidance";
import { useInsight } from "../helpers/insights";
import { computeHookChannelBanditAllocation } from "@prodspan/idea-gtm/decisions";
import { Split } from "./decision-tools";
import { useEffect, useId, useMemo, useState, type CSSProperties } from "react";
import { Button } from "@loreanai/chrome-ui";
import {
  ArrowDown,
  ArrowDownRight,
  BadgePercent,
  Banknote,
  CalendarCheck2,
  ChartNoAxesCombined,
  CheckCircle2,
  ChevronDown,
  Circle,
  CircleAlert,
  CircleMinus,
  CircleDashed,
  Clock3,
  MessageCircle,
  MoveHorizontal,
  RotateCcw,
  Wallet,
  ArrowUpRight,
  Code2,
  Mail,
  Megaphone,
  MousePointerClick,
  Share2,
  Table2,
  ChartBar,
  ArrowRight,
  ArrowUp,
  CalendarDays,
  ClipboardList,
  CreditCard,
  ExternalLink,
  Eye,
  Film,
  Layers3,
  LockKeyhole,
  type LucideIcon,
  Pencil,
  Play,
  Plus,
  Square,
  RefreshCw,
  Search,
  Target,
  UserPlus,
  Zap,
} from "lucide-react";
import { mutate } from "swr";
import { api, useApp, useData } from "../shared";
import {
  channelName,
  primaryMotions,
  opsProgress,
  itemStates,
  ratio,
  type PrimaryGtmMotion,
  type TrackedBlueprint,
  type TrackedCampaign,
} from "@prodspan/idea-gtm/launch";
import {
  Dialog,
  Head,
  Load,
  Select,
  Segments,
  Status,
  TableRows,
  Tabs,
  rowKey,
  useShortcuts,
  useTask,
} from "./ui";
import { usePlanningAccess } from "./strategy-data";
import { BuildVsDistSplitBar } from "./distribution-split";
import { GrowthHandoff, Playbook } from "./playbook";
import { useDiffs, DiffChip } from "./inbox";
import {
  PlanEditor,
  CampaignEditor,
  ChannelGuide,
  AttributionHelp,
  Stat,
  launchInputs,
  plansPath,
  usd,
  pct,
  count,
  dec,
  named,
  nameOf,
  type Save,
} from "./launch-controls";
import { ClipStudio } from "./launch-clips";
import { stepReading } from "./step-reading";
import "./launch.css";
import { PlanningReading } from "./planning-reading";

type Plan = TrackedBlueprint;
type Campaign = TrackedCampaign;
const tabNames = { channels: "Channels", clips: "Clip studio", ops: "Readiness", timeline: "Timeline" };
const icons = { channels: Layers3, clips: Film, ops: ClipboardList, timeline: CalendarDays };
const verdicts = {
  pre_launch: "Before launch",
  product_bottleneck: "Where people drop off",
  distribution_bottleneck: "Who to reach next",
  balanced_scaling: "Balanced growth",
};
const metric = (plan: Plan) => {
  const { metrics, diagnosis } = plan.summary;
  switch (diagnosis.primaryLeakStage) {
    case "landing_copy":
      return [pct(metrics.landingToSignupPct), "signup rate", "3% target"];
    case "onboarding_activation":
      return [pct(metrics.signupToAhaPct), "activation", "20% target"];
    case "paywall_pricing":
      return [pct(metrics.paywallToPaidPct), "paywall conversion", "4% target"];
    case "core_retention":
      return [pct(metrics.d30RetentionPct), "day 30 retention", "15% target"];
    case "top_of_funnel":
      return [count(metrics.weeklySignups), "signups", "Last 7 days"];
    default:
      return [usd(metrics.effectiveCacUsd), "cost per customer", "Last 7 days"];
  }
};

function LaunchGlider() {
  const hatch = useId();
  const paused = typeof window !== "undefined" && localStorage.getItem("prodspan.helpers.still") === "true";
  return (
    <svg
      className="launch-glider"
      data-still={paused}
      viewBox="0 0 130 112"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <defs>
        <pattern id={hatch} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(30)">
          <rect width="4" height="4" fill="var(--bg-surface)" stroke="none" />
          <path d="M1 0v5" strokeWidth="1.2" />
        </pattern>
      </defs>
      <circle cx="65" cy="57" r="45" fill="currentColor" opacity=".12" stroke="none" />
      <path d="M22 37v12m-6-6h12m57 53h6m-3-3v6M53 10v6m-3-3h6" />
      <path className="glider-trail" d="M6 102c12-25 55-28 34-10-16 14-19-11 6-23" strokeDasharray="2 4" />
      <g className="glider-fold">
        <path d="m27 50 93-38-26 76-30-21-18 10 5-19Z" fill="var(--bg-surface)" />
        <path d="m51 58 69-46-56 55-18 10Z" fill={"url(#" + hatch + ")"} />
        <path d="m46 77 13-16 6 6Z" fill="currentColor" />
        <path d="m59 61 35 27M90 78l-18-13M39 50l21-9" />
      </g>
      <path d="M108 68q0 9 8 9-8 0-8 9 0-9-8-9 8 0 8-9Z" fill="var(--bg-surface)" />
    </svg>
  );
}

function Diagnosis({ plan, connect, reload }: { plan: Plan; connect: () => void; reload: () => void }) {
  const { go, setParams } = useApp();
  const [figure, unit, target] = metric(plan);
  const live = plan.telemetry === "live";
  const fundedChannels = plan.channel_plans_json.filter((c) => c.monthlyBudgetUsd > 0).length;
  const lost = plan.telemetry === "unavailable";
  const { diagnosis: d, metrics, activated, paid } = plan.summary;
  const goal = launchGoal(d.primaryLeakStage, {
    landing_visits: metrics.weeklyLandingVisits,
    signups: metrics.weeklySignups,
    activated_users: activated,
    paywall_views: plan.campaigns.reduce((sum, c) => sum + (c.weekly?.paywall_views ?? 0), 0),
    paid_conversions: paid,
  });
  const priority = biggestShortfall(d.primaryLeakStage, plan.campaigns);
  const alert = live && d.verdict === "product_bottleneck";
  return (
    <div className="launch-diagnosis" data-live={live}>
      {live && <Funnel key={plan.id} plan={plan} />}
      <div className="launch-advice">
        <div className="launch-insight">
          {live && !goal && (
            <div className="launch-figure" data-risk={alert}>
              <b>{figure}</b>
              <span>{unit}</span>
              <small>{target}</small>
            </div>
          )}
          <div className="launch-message">
            <div className="launch-direction">
              <div>
                <span>{lost ? "Results unavailable" : live ? verdicts[d.verdict] : "Campaign tracking"}</span>
                <h2>
                  {lost
                    ? "Campaign totals are still available"
                    : live
                      ? d.headline
                      : plan.campaigns.length
                        ? "Connect this week’s traffic"
                        : "Start tracking a campaign"}
                </h2>
              </div>
              <LaunchGlider />
            </div>
            {live && goal && <GoalSummary key={plan.id + d.primaryLeakStage} goal={goal} />}
            <p>
              {lost
                ? "Last saved results are shown below. Retry to refresh this week’s funnel."
                : live
                  ? d.nextWeekPriorityAction
                  : "Send impressions, visits and signups to find the first point where customers drop out."}
            </p>
            {live && <p className="launch-hold">{d.stopAction}</p>}
            <div className="ps-line">
              {lost ? (
                <button className="btn" onClick={reload}>
                  <RefreshCw /> Retry
                </button>
              ) : live ? (
                <>
                  {priority ? (
                    <button
                      title={
                        "Largest shortfall among active campaigns · " +
                        count(priority.gap) +
                        " more to reach the target"
                      }
                      className="btn primary launch-priority"
                      onClick={() => setParams({ drawer: "campaign:" + priority.campaign.id })}
                    >
                      <span>Review {priority.campaign.campaign_name}</span> <ArrowRight />
                    </button>
                  ) : d.verdict === "pre_launch" ? (
                    <button className="btn" onClick={() => setParams({ tab: "ops" })}>
                      Review launch checks <ArrowRight />
                    </button>
                  ) : d.primaryLeakStage === "core_retention" ? (
                    <button className="btn" onClick={() => go("/pivot", { surfaceId: plan.surface_id })}>
                      Open Pivot Studio <ArrowRight />
                    </button>
                  ) : null}
                  <GrowthHandoff id={plan.id} />
                </>
              ) : (
                <button className="btn" onClick={connect}>
                  Connect events <ArrowRight />
                </button>
              )}
            </div>
          </div>
        </div>
        <div className="launch-focus">
          <div className="ps-split">
            <h3>Effort split</h3>
            <Status state={plan.status} />
          </div>
          <BuildVsDistSplitBar
            product={plan.product_weight_pct}
            rationaleTooltip="Suggested share of team effort, based on market category, competition and how easily people share results."
          />
          <div className="ps-split">
            <span>
              {fundedChannels > 1
                ? "Across " + fundedChannels + " channels"
                : channelName[plan.primary_gtm_motion]}
            </span>
            <span>{usd(launchInputs(plan).monthly_gtm_budget_usd)} / mo</span>
          </div>
        </div>
      </div>
    </div>
  );
}

function GoalSummary({ goal }: { goal: NonNullable<ReturnType<typeof launchGoal>> }) {
  const [preview, change] = useState<number | null>(null);
  const target = preview ?? goal.percent;
  const required = Math.ceil((goal.base * target) / 100);
  const gap = Math.max(0, required - goal.observed);
  return (
    <div className="launch-goal">
      <div className="ps-split">
        <b>{pct((100 * goal.observed) / goal.base)}</b>
        <button
          className="launch-goal-toggle"
          type="button"
          aria-expanded={preview !== null}
          onClick={() => change(preview === null ? goal.percent : null)}
        >
          <Target size={14} aria-hidden />
          {goal.percent}% target
          <ChevronDown size={15} aria-hidden />
        </button>
      </div>
      <span aria-hidden="true">
        <i style={{ scale: Math.min(1, goal.observed / required) + " 1" }} />
      </span>
      <p>
        {count(goal.observed)} {goal.outcome} from {count(goal.base)} {goal.label}.{" "}
        {preview === null && (
          <strong>{goal.gap ? count(goal.gap) + " more to hit the target." : "Target met."}</strong>
        )}
      </p>
      {preview !== null && (
        <div className="launch-scenario">
          <div className="ps-split">
            <strong>Preview · {target}%</strong>
            <button
              type="button"
              className="btn ghost"
              onClick={() => change(goal.percent)}
              disabled={target === goal.percent}
            >
              <RotateCcw /> Reset
            </button>
          </div>
          <input
            type="range"
            aria-label="Preview conversion target"
            aria-valuetext={target + "%"}
            min={1}
            max={100}
            step={1}
            value={target}
            onChange={(e) => change(e.target.valueAsNumber)}
          />
          <p role="status">
            <strong>{count(required)} needed</strong> · {gap ? count(gap) + " more" : "Already met"}
          </p>
        </div>
      )}
    </div>
  );
}

function Funnel({ plan }: { plan: Plan }) {
  const { params } = useApp();
  const s = plan.summary,
    m = s.metrics;
  const contacts = plan.campaigns.reduce((sum, c) => sum + (c.weekly?.paywall_views ?? 0), 0);
  const impressions = plan.campaigns.some((c) => c.weekly?.impression_events);
  const clicks = plan.campaigns.some((c) => c.weekly?.click_events);
  const conversions = plan.campaigns.some((c) => c.weekly?.funnel_events);
  const stages: [string, number | null, string, number | null, string, LucideIcon][] = [
    ["Impressions", impressions ? m.weeklyImpressions : null, "clicks", null, "reach", Eye],
    [
      "Visits",
      conversions ? m.weeklyLandingVisits : null,
      "of views",
      conversions && impressions ? ratio(m.weeklyLandingVisits, m.weeklyImpressions) : null,
      "visits",
      MousePointerClick,
    ],
    [
      "Signups",
      conversions ? m.weeklySignups : null,
      "of visits",
      ratio(m.weeklySignups, m.weeklyLandingVisits),
      "landing_copy",
      UserPlus,
    ],
    [
      "Activated",
      conversions ? s.activated : null,
      "of signups",
      ratio(s.activated, m.weeklySignups),
      "onboarding_activation",
      Zap,
    ],
    [
      "Paywall visits",
      conversions ? contacts : null,
      "of activated",
      ratio(contacts, s.activated),
      "paywall",
      LockKeyhole,
    ],
    [
      "Paid",
      conversions ? s.paid : null,
      "of paywall visits",
      ratio(s.paid, contacts),
      "paywall_pricing",
      CreditCard,
    ],
  ];
  const [selected, select] = useState<string>();
  const [preview, setPreview] = useState<number>();
  const [playhead, play] = useState<number | null>(null);
  const chartId = useId();
  const [view, setView] = useState("volume");
  const rates = view === "rates";
  const active = stages.findIndex((row) => row[4] === (selected ?? s.diagnosis.primaryLeakStage));
  const pinned =
    selected || (active >= 0 && stages[active]?.[1] != null)
      ? Math.max(0, active)
      : Math.max(
          0,
          stages.findLastIndex(([, value]) => value !== null),
        );
  const current = preview ?? playhead ?? pinned;
  const [name, total, , , , StageIcon] = stages[current]!;
  // Playback is a reversible preview. It never selects a new diagnosis.
  useEffect(() => {
    if (playhead === null) return;
    const timer = window.setTimeout(() => {
      play(playhead + 1 < stages.length ? playhead + 1 : null);
    }, 1600);
    return () => window.clearTimeout(timer);
  }, [playhead, stages.length]);
  const previous = stages[current - 1];
  const gap = total != null && previous?.[1] != null ? total - previous[1] : null;
  const focusStage = stages.find((stage) => stage[4] === s.diagnosis.primaryLeakStage);
  // Only deliberate selections should change the expert's suggestion. Mouse
  // scrubbing is a reversible preview of the figures and the chart.
  const [stage, amount, , , key] = stages[pinned]!;
  const source = stages[pinned - 1];
  function commit(id?: string) {
    play(null);
    setPreview(undefined);
    select(id);
  }
  useInsight(
    plan.status !== "archived" &&
      !params.has("drawer") &&
      (!params.get("bottleneck") || params.get("blueprintId") === plan.id) &&
      source?.[1] != null &&
      amount != null &&
      amount < source[1] &&
      (selected || s.diagnosis.verdict === "product_bottleneck")
      ? {
          id: "launch-funnel-gap",
          helper: "ember",
          lens: "gtm_launch_director",
          priority: selected ? 2 : 1,
          message:
            key === "onboarding_activation"
              ? "Signups outpace activation. I’d test onboarding before buying traffic."
              : "This stage loses volume. I can check if it deserves priority.",
          question:
            "In this launch, compare the drop from " +
            source[0] +
            " to " +
            stage +
            " with other funnel stages. What should we test first, and how would we know it worked?",
        }
      : null,
  );
  // Each stage samples the same log scale. A gap means no report, a zero pinches to the baseline.
  const max = Math.log1p(Math.max(1, ...stages.map((row) => row[1] ?? 0)));
  const heights = stages.map(([, n]) => (n === null ? null : (76 * Math.log1p(n)) / max));
  // Impressions are the starting population. All subsequent rates compare adjacent stages.
  // Some event sources count repeat visits, so the scale must allow rates over 100%.
  const values = stages.map(([, n, , fraction], i) =>
    n == null ? null : i > 0 ? fraction : n > 0 ? 100 : null,
  );
  const ceiling = Math.ceil(Math.max(100, ...values.map((v) => v ?? 0)) / 10) * 10;
  const reading = (index: number) => (rates ? pct(values[index]) : count(stages[index]![1]));
  const describe = (index: number, expanded = false) => {
    const [, n, description, fraction] = stages[index]!;
    if (n == null) return "No report";
    if (!rates) {
      if (index === 0) return clicks ? count(s.clicks) + " clicks" : "No click data";
      return fraction == null ? "No rate" : pct(fraction) + " " + description;
    }
    if (!index) return count(n) + " views";
    if (!expanded || values[index] == null) return count(n);
    const source = stages[index - 1]!;
    return count(n) + " of " + count(source[1]) + " " + source[0].toLowerCase();
  };
  return (
    <section
      className="launch-funnel"
      aria-label="Campaign funnel, last seven days"
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          play(null);
          setPreview(undefined);
        }
      }}
    >
      <div className="ps-split stream-header">
        <h2>
          Conversion funnel <span>Last 7 days</span>
        </h2>
        <Segments
          label="Funnel view"
          active={view}
          change={(mode) => {
            play(null);
            setView(mode);
          }}
          items={{ volume: "Volume", rates: "Rates" }}
        />
      </div>
      <div
        className="stream-reading"
        aria-live={preview === undefined && playhead === null ? "polite" : "off"}
        aria-atomic="true"
      >
        <StageIcon className="stream-stage" size={23} aria-hidden />
        <b>
          <PlanningReading value={reading(current)} />
        </b>
        <div>
          {name}
          <small>{describe(current, true)}</small>
        </div>
        {gap !== null && previous ? (
          <span className="stream-delta">
            {gap < 0 ? <ArrowDownRight size={16} /> : gap > 0 ? <ArrowUpRight size={16} /> : null}
            {gap === 0
              ? "Same total as " + previous[0].toLowerCase()
              : count(Math.abs(gap)) + (gap > 0 ? " more than " : " fewer than ") + previous[0].toLowerCase()}
          </span>
        ) : (
          <span className="stream-delta">
            {!previous && impressions && clicks && m.weeklyImpressions > 0
              ? pct(ratio(s.clicks, m.weeklyImpressions)) + " click-through rate"
              : previous
                ? "No comparison available"
                : "First stage"}
          </span>
        )}
      </div>
      <div
        className="stream-plot"
        role="group"
        aria-label="Compare funnel stages"
        onPointerEnter={() => play(null)}
        onFocus={() => play(null)}
        onKeyDown={(event) => {
          setPreview(undefined);
          stepReading(event, "horizontal", (i) => commit(stages[i]![4]));
        }}
        onPointerLeave={() => setPreview(undefined)}
      >
        <svg viewBox="0 0 600 160" preserveAspectRatio="none" aria-hidden="true">
          <defs>
            <linearGradient id={chartId + "-ink"} x1="0" y1="0" x2="0" y2="1">
              <stop stopColor="var(--chart-6)" />
              <stop offset="1" stopColor="var(--chart-2)" />
            </linearGradient>
            <pattern id={chartId + "-hatch"} width="6" height="6" patternUnits="userSpaceOnUse">
              <path d="M-1 1l2-2 M0 6l6-6 M5 7l2-2" stroke="var(--dial-rail)" strokeWidth="1.5" />
            </pattern>
          </defs>
          {rates ? (
            <g>
              {values.map((value, i) => {
                const height = (148 * (value ?? 0)) / ceiling;
                return (
                  <g key={stages[i]![4]} transform={"translate(" + (50 + 100 * i) + " 0)"}>
                    {value == null ? (
                      <path d="M0 6v148" stroke="var(--border-default)" strokeDasharray="3 4" />
                    ) : (
                      <>
                        <rect
                          x="-24"
                          y="6"
                          width="48"
                          height="148"
                          rx="5"
                          fill={"url(#" + chartId + "-hatch)"}
                        />
                        <rect
                          className="stream-column"
                          style={{ animationDelay: 32 * i + "ms" }}
                          x="-24"
                          y={154 - height}
                          width="48"
                          height={height}
                          rx={Math.min(height / 2, 5)}
                          fill={current === i ? "var(--accent-graphic)" : "url(#" + chartId + "-ink)"}
                        />
                        {current === i && (
                          <path
                            d={"M-30 " + (154 - height) + "h60"}
                            stroke="var(--text-primary)"
                            strokeWidth="2"
                            strokeLinecap="round"
                            vectorEffect="non-scaling-stroke"
                          />
                        )}
                      </>
                    )}
                  </g>
                );
              })}
            </g>
          ) : (
            <>
              {heights.map((h, i) => {
                const end = heights[i + 1];
                if (h == null || end == null) return null;
                const curve = (level: number) =>
                  "M0 " +
                  (80 + h * level) +
                  " C46 " +
                  (80 + h * level) +
                  " 54 " +
                  (80 + end * level) +
                  " 100 " +
                  (80 + end * level);
                return (
                  <g
                    key={stages[i]![4]}
                    transform={"translate(" + (50 + 100 * i) + " 0)"}
                    color={current === i + 1 ? "var(--accent-graphic)" : "var(--chart-6)"}
                  >
                    <path
                      d={
                        curve(-1) +
                        " V" +
                        (80 + end) +
                        " C54 " +
                        (80 + end) +
                        " 46 " +
                        (80 + h) +
                        " 0 " +
                        (80 + h) +
                        "Z"
                      }
                      fill={current === i + 1 ? "currentColor" : "url(#" + chartId + "-ink)"}
                      opacity={current === i + 1 ? 0.26 : 0.14}
                    />
                    {Array.from({ length: 11 }, (_, n) => n - 5).map((k) => (
                      <path
                        key={k}
                        d={curve(k / 5)}
                        className={
                          current === i + 1 && Math.abs(k) !== 5 && h > 0 && end > 0
                            ? "stream-flow"
                            : undefined
                        }
                        strokeDasharray={Math.abs(k) === 5 ? undefined : "0.6 5"}
                        style={{ strokeDashoffset: (k % 2) * 2.8 }}
                        strokeLinecap="round"
                        strokeWidth={Math.abs(k) === 5 ? 1 : 1.5}
                        vectorEffect="non-scaling-stroke"
                        stroke="currentColor"
                        opacity={Math.abs(k) === 5 || current === i + 1 ? 0.84 : 0.54}
                        fill="none"
                      />
                    ))}
                  </g>
                );
              })}
              {heights.map((h, i) => (
                <g key={stages[i]![4]} transform={"translate(" + (50 + 100 * i) + " 0)"}>
                  <path d="M0 0V160" stroke="var(--border-default)" strokeDasharray="3 4" />
                  {h !== null && (
                    <path
                      d={"M0 " + (80 - h) + "V" + (80 + h)}
                      stroke={current === i ? "var(--accent-graphic)" : "var(--chart-6)"}
                      strokeWidth={current === i ? 6 : 3}
                      strokeLinecap="round"
                      vectorEffect="non-scaling-stroke"
                    />
                  )}
                </g>
              ))}
            </>
          )}
        </svg>
        <input
          className="stream-inspect"
          type="range"
          aria-label="Inspect funnel stage"
          aria-valuetext={stage + ", " + reading(pinned) + ", " + describe(pinned, true)}
          min={0}
          max={stages.length - 1}
          step={1}
          value={pinned}
          onPointerMove={(event) => {
            if (event.pointerType !== "mouse" || event.buttons) return;
            const { left, width } = event.currentTarget.getBoundingClientRect();
            const index = Math.floor(((event.clientX - left) / width) * stages.length);
            setPreview(Math.max(0, Math.min(index, stages.length - 1)));
          }}
          onPointerDown={() => setPreview(undefined)}
          onChange={(event) => commit(stages[event.currentTarget.valueAsNumber]![4])}
        />
        <span
          className="stream-handle"
          aria-hidden
          data-location={!rates ? "center" : (values[current] ?? 0) > ceiling / 2 ? "bottom" : "top"}
          style={{ left: ((current + 0.5) * 100) / stages.length + "%" }}
        >
          <MoveHorizontal size={18} />
        </span>
        {stages.map(([label, , , , id, Icon], i) => (
          <button
            type="button"
            key={id}
            onClick={() => commit(id)}
            onPointerEnter={(e) => {
              if (e.pointerType === "mouse") setPreview(i);
            }}
            aria-pressed={pinned === i}
            data-reading={current === i}
          >
            <span>
              <Icon size={14} aria-hidden />
              {label}
            </span>
            <b>{reading(i)}</b>
            <small>{describe(i)}</small>
          </button>
        ))}
      </div>
      <div className="ps-split stream-caption">
        <button
          type="button"
          className="stream-play"
          data-playing={playhead !== null}
          aria-label={
            playhead === null
              ? "Replay funnel stages"
              : playhead + 1 + " / " + stages.length + ", stop funnel playback"
          }
          onClick={() => play(playhead === null ? 0 : null)}
        >
          {playhead === null ? (
            <Play size={13} fill="currentColor" />
          ) : (
            <Square size={12} fill="currentColor" />
          )}
          {playhead === null ? "Replay" : playhead + 1 + " / " + stages.length}
        </button>
        {focusStage && focusStage[1] != null && focusStage[4] !== key ? (
          <button className="ps-link" onClick={() => commit()}>
            Back to {focusStage[4] === "onboarding_activation" ? "activation" : focusStage[0].toLowerCase()}
          </button>
        ) : (
          <small className="stream-hint">Drag or tap to select</small>
        )}
        {rates ? (
          <small>vs. prior stage · 0–{ceiling}%</small>
        ) : (
          <small title="Logarithmic scale">Small stages enlarged</small>
        )}
      </div>
    </section>
  );
}

const channelIcons = {
  clip_farming_ugc: Film,
  paid_performance: MousePointerClick,
  plg_viral_loop: Share2,
  devrel_oss_clg: Code2,
  founder_build_in_public: Megaphone,
  programmatic_seo_geo: Search,
  outbound_enterprise: Mail,
};
const sorting = {
  attributed_arr: "Attributed ARR",
  cac: "Acquisition cost",
  spend: "Spend",
  signups: "Signups",
  impressions: "Impressions",
};
// Missing spend is not a free acquisition. Use the same observation window
// and null semantics for the table, sort order and campaign drawer.
function campaignFigures(c: Campaign, live: boolean) {
  const w = c.weekly;
  if (!live)
    return {
      impressions: c.impressions,
      clicks: c.clicks,
      spend: c.spend_usd,
      cac: c.effective_cac_usd,
      assets: c.clips_or_assets_shipped,
      signups: c.signups,
      paid: c.paid_conversions,
      attributed_arr: c.attributed_arr_usd,
    };
  return {
    impressions: w?.impression_events ? w.impressions : null,
    clicks: w?.click_events ? w.clicks : null,
    spend: w?.spend_events ? w.total_spend_usd : null,
    cac: w?.spend_events ? w.effective_cac_usd : null,
    assets: w?.metric_events ? w.active_assets : null,
    signups: w?.funnel_events ? w.signups : null,
    paid: w?.funnel_events ? w.paid_conversions : null,
    attributed_arr: w?.funnel_events ? w.attributed_arr_usd : null,
  };
}
function Channels({
  plan,
  start,
  guide,
}: {
  plan: Plan;
  start: (m?: PrimaryGtmMotion) => void;
  guide: () => void;
}) {
  const { params, setParams, session } = useApp();
  const { writable } = usePlanningAccess();
  const motion = primaryMotions.find((m) => m === params.get("motion"));
  const [filter, search] = useState(params.get("q") ?? "");
  useEffect(() => {
    if (filter === (params.get("q") ?? "")) return;
    const update = window.setTimeout(() => setParams({ q: filter || null }), 180);
    return () => window.clearTimeout(update);
  }, [filter, params, setParams]);
  const field = params.get("sort")?.split(":")[0] ?? "attributed_arr";
  const sort = Object.hasOwn(sorting, field) ? (field as keyof typeof sorting) : "attributed_arr";
  const asc = params.get("sort")?.endsWith(":asc") ?? false;
  const visible = plan.campaigns.filter(
    (c) =>
      (!motion || motion === c.channel_type) &&
      [c.campaign_name, c.utm_campaign, channelName[c.channel_type]]
        .join(" ")
        .toLowerCase()
        .includes(filter.trim().toLowerCase()),
  );
  const live = plan.telemetry === "live";
  const allocation = useMemo(() => {
    const keys = [...new Set(plan.campaigns.filter((c) => c.status === "active").map((c) => c.channel_type))];
    return computeHookChannelBanditAllocation(
      keys.map((key) => {
        const cap = plan.channel_plans_json.find((r) => r.motion === key)?.targetCacUsd;
        const samples = plan.campaigns
          .filter((c) => c.channel_type === key && ["active", "completed"].includes(c.status))
          .map((c) => campaignFigures(c, live))
          .filter((s) => cap != null && Number(s.spend) > 0 && s.paid != null);
        const wins = samples.filter(
          (s) => s.cac != null && s.cac <= Number(cap) && Number(s.paid) > 0,
        ).length;
        return { key, wins, losses: samples.length - wins };
      }),
    );
  }, [plan, live]);
  visible.sort((a, b) => {
    const x = campaignFigures(a, live)[sort];
    const y = campaignFigures(b, live)[sort];
    return x === y
      ? a.campaign_name.localeCompare(b.campaign_name)
      : x === null
        ? 1
        : y === null
          ? -1
          : (x - y) * (asc ? 1 : -1);
  });
  const [details, showDetails] = useState(false);
  const measures = visible.map((row) => campaignFigures(row, live)[sort]).filter((n) => n !== null);
  const maximum = measures.reduce((max, n) => Math.max(max, n), 0);
  const leading = sort === "cac" ? measures.reduce((min, n) => Math.min(min, n), Infinity) : maximum;
  const active = params.get("drawer");
  const total = plan.summary;
  const grossProfit = (launchInputs(plan).arpu_monthly_usd * launchInputs(plan).gross_margin_pct) / 100;
  return (
    <div className="ps-stack">
      <div className="ps-split launch-actions">
        <h2>
          Campaigns <span>{live ? "Last 7 days" : "Saved totals"}</span>
        </h2>
        <div className="ps-line">
          <button className="btn" onClick={guide}>
            Channel plans
          </button>
          {writable && (
            <button className="btn primary" onClick={() => start(motion)}>
              <Plus /> New campaign
            </button>
          )}
        </div>
      </div>

      {plan.campaigns.length > 0 && (
        <>
          <div className="launch-filters">
            <label>
              <Search size={15} />
              <input
                className="field"
                type="search"
                placeholder="Find a campaign"
                aria-label="Find a campaign"
                value={filter}
                onChange={(e) => search(e.target.value)}
              />
            </label>
            <Select
              label="Filter channel"
              items={{ all: "All channels", ...channelName }}
              value={motion ?? "all"}
              change={(v) => setParams({ motion: v === "all" ? null : v })}
            />
            <Select
              label="Sort campaigns by"
              value={sort}
              items={sorting}
              change={(k) => setParams({ sort: k + (k === "cac" ? ":asc" : ":desc") })}
            />
            <button
              className="icon-btn"
              aria-label={asc ? "Sort descending" : "Sort ascending"}
              title={asc ? "Sort descending" : "Sort ascending"}
              onClick={() => setParams({ sort: sort + (asc ? ":desc" : ":asc") })}
            >
              {asc ? <ArrowUp /> : <ArrowDown />}
            </button>
            <button
              className="icon-btn campaign-mode"
              aria-label={details ? "Show comparisons" : "Show all metrics"}
              title={details ? "Show comparisons" : "Show all metrics"}
              onClick={() => showDetails(!details)}
            >
              {details ? <ChartBar /> : <Table2 />}
            </button>
          </div>
          {visible.length && !details ? (
            <div className="launch-board campaign-ranking">
              <table aria-label="Campaign performance">
                <TableRows rows={visible} estimate={84}>
                  {(c) => {
                    const Icon = channelIcons[c.channel_type];
                    const stats = campaignFigures(c, live);
                    const value = stats[sort];
                    const selected = "campaign:" + c.id;
                    const open = () => setParams({ blueprintId: plan.id, drawer: selected });
                    return (
                      <tr
                        key={c.id}
                        tabIndex={0}
                        data-active={active === selected}
                        aria-haspopup="dialog"
                        onKeyDown={(e) => rowKey(e, open)}
                        onClick={open}
                      >
                        <td>
                          <div className="campaign-line">
                            <Icon aria-hidden="true" />
                            <span className="campaign-name">
                              <b>{c.campaign_name}</b>
                              <small>
                                {channelName[c.channel_type]} · {c.status}
                              </small>
                              {c.status === "active" && (
                                <Split arm={allocation.find((a) => a.key === c.channel_type)} />
                              )}
                            </span>
                            <span className="campaign-reach">
                              {count(stats.impressions)} views<small>{count(stats.signups)} signups</small>
                            </span>
                            <span>
                              {count(stats.paid)} paid
                              <small title="Cost per new customer">{usd(stats.cac)} CAC</small>
                            </span>
                            <span className="campaign-scale" data-leading={maximum > 0 && value === leading}>
                              <span>
                                <small>{sorting[sort]}</small>
                                <b>
                                  {sort === "signups" || sort === "impressions" ? count(value) : usd(value)}
                                </b>
                              </span>
                              <i aria-hidden="true">
                                <i
                                  style={{
                                    width: maximum && value !== null ? (value / maximum) * 100 + "%" : 0,
                                  }}
                                />
                              </i>
                            </span>
                            <ArrowUpRight aria-hidden="true" />
                          </div>
                        </td>
                      </tr>
                    );
                  }}
                </TableRows>
              </table>
            </div>
          ) : visible.length ? (
            <div className="ps-table-wrap launch-board">
              <table className="ps-table" aria-label="Campaign performance">
                <thead>
                  <tr>
                    <th>Campaign</th>
                    <th>Assets</th>
                    <th>Views</th>
                    <th>Clicks</th>
                    <th>Signups</th>
                    <th>Paid</th>
                    <th>Spend</th>
                    <th>Attributed ARR</th>
                  </tr>
                </thead>
                <TableRows rows={visible} estimate={56}>
                  {(c) => {
                    const w = c.weekly;
                    const {
                      impressions: views,
                      clicks,
                      spend,
                      cac,
                      paid,
                      signups,
                      assets,
                      attributed_arr: arr,
                    } = campaignFigures(c, live);
                    const selected = "campaign:" + c.id;
                    const open = () => setParams({ blueprintId: plan.id, drawer: selected });
                    return (
                      <tr
                        key={c.id}
                        tabIndex={0}
                        aria-haspopup="dialog"
                        data-active={active === selected}
                        onKeyDown={(e) => rowKey(e, open)}
                        onClick={open}
                      >
                        <td>
                          <b>{c.campaign_name}</b>
                          <small>
                            {channelName[c.channel_type]} · {c.status}
                          </small>
                        </td>
                        <td data-label="Assets">
                          {count(assets)}
                          <small>
                            {c.channel_type === "clip_farming_ugc"
                              ? count(c.metadata_json.active_clippers_count) + " creators"
                              : w?.viral_k_factor != null
                                ? "K " + dec(w.viral_k_factor)
                                : "shipped"}
                          </small>
                        </td>
                        <td data-label="Views">
                          {count(views)}
                          <small>{usd(views && spend !== null ? (spend / views) * 1000 : null)} CPM</small>
                        </td>
                        <td data-label="Clicks">
                          {count(clicks)}
                          <small>{pct(views && clicks !== null ? ratio(clicks, views) : null)} CTR</small>
                        </td>
                        <td data-label="Signups">
                          {count(signups)}
                          <small>{count(w?.funnel_events ? w.hdyhau_signups : null)} reported</small>
                        </td>
                        <td data-label="Paid">
                          {count(paid)}
                          <small title="Cost per new customer">{usd(cac)} CAC</small>
                        </td>
                        <td data-label="Spend">
                          {usd(spend)}
                          <small>
                            {dec(cac !== null && grossProfit > 0 ? cac / grossProfit : null, " mo")} payback
                          </small>
                        </td>
                        <td data-label="Attributed ARR">
                          <b>{usd(arr)}</b>
                          <small>
                            {c.last_synced_at
                              ? new Date(c.last_synced_at).toISOString().slice(0, 10)
                              : "No sync"}
                          </small>
                        </td>
                      </tr>
                    );
                  }}
                </TableRows>
              </table>
            </div>
          ) : (
            <div className="launch-empty">
              No matching campaigns.{" "}
              <button
                className="ps-link"
                onClick={() => {
                  search("");
                  setParams({ motion: null, q: null });
                }}
              >
                Clear filters
              </button>
            </div>
          )}
          {plan.telemetry === "live" && !motion && !filter && (
            <dl className="launch-stats launch-totals">
              <Stat icon={Wallet} name="Acquisition cost" value={usd(total.metrics.effectiveCacUsd)} />
              <Stat icon={Clock3} name="Payback" value={dec(total.paybackMonths, " mo")} />
              <Stat
                icon={MessageCircle}
                name="Self-reported source"
                value={pct(ratio(total.reportedSignups, total.metrics.weeklySignups))}
              />
              <Stat icon={Share2} name="Average referrals per user" value={dec(total.metrics.viralKFactor)} />
              <Stat icon={CalendarDays} name="Day 30 retention" value={pct(total.metrics.d30RetentionPct)} />
              <Stat
                icon={CalendarCheck2}
                name="Month 3 retention"
                value={pct(total.metrics.m3CohortRetentionPct)}
              />
            </dl>
          )}
        </>
      )}
      {!plan.campaigns.length && (
        <div className="launch-empty">
          {session.read_only || !writable
            ? "A product lead can add the first campaign."
            : "Create a campaign to get a tracking code and compare acquisition costs."}
        </div>
      )}
    </div>
  );
}

function CampaignDrawer({
  plan,
  campaign,
  edit,
  connect,
  close,
}: {
  plan: Plan;
  campaign: Campaign;
  edit?: () => void;
  connect: () => void;
  close: () => void;
}) {
  const { go } = useApp();
  const r = campaign.weekly;
  const figures = campaignFigures(campaign, true);
  const diagnosis = plan.summary.diagnosis;
  const goal = r?.funnel_events ? launchGoal(diagnosis.primaryLeakStage, r) : null;
  const target = plan.channel_plans_json.find((c) => c.motion === campaign.channel_type)?.targetCacUsd;
  const input = launchInputs(plan);
  const [view, show] = useState("results");
  const track = () =>
    go("/signals", {
      mode: "raw_signals",
      q: 'type:distribution attr.campaign_id:"' + campaign.id + '"',
      from: "now-7d",
      to: "now",
      drawer: null,
    });
  return (
    <Dialog drawer width={530} title={campaign.campaign_name} close={close}>
      <div className="ps-stack launch-form">
        <div className="ps-split">
          <Status state={campaign.status} />
          <span>{channelName[campaign.channel_type]}</span>
          {edit && (
            <button className="btn" onClick={edit}>
              <Pencil /> Edit campaign
            </button>
          )}
        </div>
        <Tabs
          label="Campaign views"
          items={{ results: "Results", brief: "Launch plan", playbook: "Playbook" }}
          active={view}
          change={show}
        />
        {view === "results" ? (
          <>
            <h3>Last 7 days</h3>
            {r ? (
              <>
                <div className="launch-preview">
                  {goal && <GoalSummary key={campaign.id + diagnosis.primaryLeakStage} goal={goal} />}
                  {goal?.gap ? (
                    <p>{diagnosis.nextWeekPriorityAction}</p>
                  ) : figures.cac != null && target != null ? (
                    <p>
                      Each new customer cost {usd(figures.cac)} against a target of {usd(target)}.{" "}
                      {figures.cac > target
                        ? "Check where people leave before increasing spend."
                        : "Check that these customers return before increasing spend."}
                    </p>
                  ) : !r.funnel_events ? (
                    <p>Connect signups and purchases to see which visits led to customers.</p>
                  ) : (
                    !goal && <p>{diagnosis.nextWeekPriorityAction}</p>
                  )}
                </div>
                <dl className="launch-stats">
                  <Stat icon={UserPlus} name="Signups" value={count(figures.signups)} />
                  <Stat
                    icon={Zap}
                    name="Activated"
                    value={count(r.funnel_events ? r.activated_users : null)}
                  />
                  <Stat icon={CreditCard} name="Paid conversions" value={count(figures.paid)} />
                  <Stat icon={Banknote} name="Spend" value={usd(figures.spend)} />
                  <Stat icon={Wallet} name="Cost per customer" value={usd(figures.cac)} />
                  <Stat
                    icon={ChartNoAxesCombined}
                    name="Activation rate"
                    value={pct(r.funnel_events ? ratio(r.activated_users, r.signups) : null)}
                  />
                </dl>
                <details className="launch-more">
                  <summary>More campaign results</summary>
                  <dl className="launch-stats">
                    <Stat name="Impressions" value={count(figures.impressions)} />
                    <Stat name="Clicks" value={count(figures.clicks)} />
                    <Stat name="Landing visits" value={count(r.funnel_events ? r.landing_visits : null)} />
                    <Stat name="Paywall visits" value={count(r.funnel_events ? r.paywall_views : null)} />
                    <Stat name="Reported a source" value={count(r.funnel_events ? r.hdyhau_signups : null)} />
                    <Stat name="Referrals per user" value={dec(r.viral_k_factor)} />
                  </dl>
                </details>
              </>
            ) : (
              <p>
                {plan.telemetry === "unavailable"
                  ? "Live results are unavailable. Retry from the launch page."
                  : "No activity recorded this week. Connect events to follow new signups and purchases."}
              </p>
            )}
            <h3>Campaign totals</h3>
            <dl className="launch-stats">
              <Stat name="Budget" value={usd(campaign.budget_usd)} />
              <Stat name="Spend to date" value={usd(campaign.spend_usd)} />
              <Stat name="Shipped" value={count(campaign.clips_or_assets_shipped)} />
            </dl>
            <details className="launch-more">
              <summary>Tracking details</summary>
              <div className="ps-stack tight">
                <b>Tracking code</b>
                <code>{campaign.utm_campaign}</code>
                <button className="ps-link" onClick={track}>
                  Inspect signals <ExternalLink size={14} />
                </button>
              </div>
            </details>
            <div className="ps-line">
              <button className="btn" onClick={connect}>
                Connect events
              </button>
              <GrowthHandoff id={plan.id} />
            </div>
          </>
        ) : view === "brief" ? (
          <>
            <h3>{plan.title}</h3>
            <BuildVsDistSplitBar product={plan.product_weight_pct} primaryMotion={plan.primary_gtm_motion} />
            <p>{plan.summary.diagnosis.nextWeekPriorityAction}</p>
            <dl className="launch-stats">
              <Stat icon={Wallet} name="Monthly budget" value={usd(input.monthly_gtm_budget_usd)} />
              <Stat icon={BadgePercent} name="Gross margin" value={pct(input.gross_margin_pct)} />
              <Stat
                icon={CalendarCheck2}
                name="Month 3 retention"
                value={pct(plan.summary.metrics.m3CohortRetentionPct)}
              />
            </dl>
            <GrowthHandoff id={plan.id} />
          </>
        ) : (
          <Playbook entityType="gtm_launch_blueprint" entityId={plan.id} />
        )}
      </div>
    </Dialog>
  );
}

type PatchPlan = (patch: Record<string, unknown>) => void;
function Readiness({ plan, patch, busy }: { plan: Plan; patch?: PatchPlan; busy: boolean }) {
  const [open, show] = useState(false);
  const [picked, pick] = useState<number>();
  const rowId = useId();
  const items = plan.non_code_ops_checklist_json;
  const { done, total, blockers } = opsProgress(items);
  // Keep groups anchored while somebody checks off tasks. Reorder only when opening the plan.
  const [priority] = useState(
    () => new Set(items.filter((item) => opsProgress([item]).blockers).map((item) => item.group)),
  );
  const sections = Array.from(new Set(items.map((item) => item.group))).sort(
    (a, b) => Number(priority.has(b)) - Number(priority.has(a)),
  );
  const visible = items
    .map((item, index) => ({ ...item, index, blocker: opsProgress([item]).blockers > 0 }))
    .filter((item) => !open || item.blocker);
  const checks = sections.flatMap((group) =>
    visible.filter((item) => item.group === group && item.status !== "not_applicable"),
  );
  const target =
    checks.find((item) => item.index === picked) ??
    checks.find((item) => item.blocker) ??
    checks.find((item) => item.status !== "done") ??
    checks[0];
  const position = target ? checks.indexOf(target) : -1;
  function jumpToCheck() {
    if (!target) return;
    const row = document.getElementById(rowId + target.index);
    if (!row) return;
    const details = row.closest("details");
    if (details) details.open = true;
    (row.querySelector<HTMLElement>("select:enabled") ?? row).focus({ preventScroll: true });
    row.scrollIntoView({ block: "center" });
  }
  return (
    <section className="ps-stack">
      <div className="ps-split">
        <h2>
          Launch readiness{" "}
          <span>
            {done} of {total} complete
          </span>
        </h2>
        <label className="ps-line">
          <input
            type="checkbox"
            checked={open}
            onChange={(e) => {
              pick(undefined);
              show(e.target.checked);
            }}
          />
          Only blockers ({blockers})
        </label>
      </div>
      {total > 0 && (
        <div className="launch-readiness">
          <p className="launch-readiness-note" role="status">
            {blockers ? (
              <>
                <CircleAlert size={16} aria-hidden />{" "}
                {blockers === 1 ? "One required check remains." : blockers + " required checks remain."}
              </>
            ) : (
              <>
                <CheckCircle2 size={16} aria-hidden />
                All required checks are complete.
              </>
            )}
          </p>
          {target && (
            <>
              <div className="launch-scrub">
                <div
                  className="launch-progress"
                  role="progressbar"
                  aria-label="Launch readiness"
                  aria-valuemin={0}
                  aria-valuemax={total}
                  aria-valuenow={done}
                  aria-valuetext={
                    done + " of " + total + " complete, " + blockers + " required checks remaining"
                  }
                >
                  {checks.map((item, i) => (
                    <span
                      key={item.index}
                      data-state={item.blocker ? "required" : item.status}
                      data-current={i === position}
                      data-neighbor={Math.abs(position - i) === 1}
                    />
                  ))}
                </div>
                <input
                  aria-label="Inspect readiness checks"
                  type="range"
                  min={0}
                  max={checks.length - 1}
                  value={position}
                  aria-valuetext={
                    target.title + ", " + (target.blocker ? "Required, " : "") + nameOf(target.status)
                  }
                  style={{ "--stops": checks.length } as CSSProperties}
                  onChange={(e) => pick(checks[e.currentTarget.valueAsNumber]!.index)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") jumpToCheck();
                  }}
                />
              </div>
              <button type="button" className="launch-check-link" onClick={jumpToCheck}>
                <span>
                  <small>
                    {position + 1} / {checks.length} · {target.group} · {nameOf(target.status)}
                  </small>
                  {target.title}
                </span>
                <ArrowDown size={18} aria-hidden />
              </button>
            </>
          )}
        </div>
      )}
      {sections.map((group) => {
        const match = visible.filter((item) => item.group === group);
        const progress = opsProgress(match);
        return match.length ? (
          <details key={group} className="launch-checks" open={open || progress.done < progress.total}>
            <summary>
              <strong>{group}</strong>
              <small>
                {progress.blockers
                  ? progress.blockers + (progress.blockers === 1 ? " blocker" : " blockers")
                  : progress.total
                    ? progress.done + " of " + progress.total + " complete"
                    : "Not applicable"}
              </small>
            </summary>
            <div>
              {match.map((item) => (
                <div
                  key={item.title}
                  id={rowId + item.index}
                  tabIndex={-1}
                  className="launch-check"
                  data-done={item.status === "done"}
                >
                  <span className="launch-check-name">
                    {item.status === "done" ? (
                      <CheckCircle2 size={16} aria-hidden />
                    ) : item.status === "not_applicable" ? (
                      <CircleMinus size={16} aria-hidden />
                    ) : item.status === "in_progress" ? (
                      <CircleDashed size={16} aria-hidden />
                    ) : (
                      <Circle size={16} aria-hidden />
                    )}
                    {item.title}
                    {item.blockingLaunch && !["done", "not_applicable"].includes(item.status) && (
                      <small>Required for launch</small>
                    )}
                  </span>
                  <Select
                    label={item.title}
                    disabled={!patch || busy}
                    value={item.status}
                    items={named(itemStates)}
                    change={(status) => patch?.({ checklist: { index: item.index, status } })}
                  />
                </div>
              ))}
            </div>
          </details>
        ) : null;
      })}
    </section>
  );
}

const day = 86400000;
function Timeline({
  plan,
  patch,
  busy,
  edit,
}: {
  plan: Plan;
  patch?: PatchPlan;
  busy: boolean;
  edit: () => void;
}) {
  const { go } = useApp();
  const [remaining, filter] = useState(false);
  const [selectedDay, chooseDay] = useState<number>();
  const milestones = plan.launch_timeline_json.filter((m) => !remaining || !m.completed);
  const zero = plan.launch_target_date ? Date.parse(plan.launch_target_date) : null;
  const today = zero === null ? null : Math.floor((Date.now() - zero) / day);
  const when = (d: number) =>
    d === 0
      ? "Launch day"
      : Math.abs(d) + (Math.abs(d) === 1 ? " day " : " days ") + (d < 0 ? "before launch" : "after launch");
  const date = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
  const now = today !== null && today >= -30 && today <= 30 ? today : null;
  const cursor = selectedDay ?? now ?? 0;
  const keyDate = zero === null ? when(cursor) : date.format(zero + day * cursor);
  const active = milestones.filter((m) => m.offsetDays <= cursor && cursor <= m.endDays);
  const caption = active.length ? active.map((m) => m.title).join(" · ") : "No milestone on this day";
  return (
    <section className="ps-stack">
      <div className="ps-split">
        <h2>
          Launch timeline{" "}
          <span>
            {zero === null
              ? "No launch date"
              : date.format(zero) + ", " + new Date(zero).getUTCFullYear() + " UTC"}
          </span>
        </h2>
        <div className="ps-line">
          <label className="ps-line">
            <input type="checkbox" checked={remaining} onChange={(e) => filter(e.target.checked)} />
            Remaining only
          </label>
          {patch && (
            <button className="btn" onClick={edit}>
              Set launch date
            </button>
          )}
          <button className="btn" onClick={() => go("/rules")}>
            Check rules <ArrowRight />
          </button>
        </div>
      </div>
      <div className="launch-timeline">
        {milestones.length > 0 && (
          <div className="launch-time-row launch-day">
            <div className="launch-current-day">
              <CalendarDays size={18} aria-hidden />
              <strong>{keyDate}</strong>
              <button type="button" className="ps-link" onClick={() => chooseDay(undefined)}>
                {now === null ? "Launch day" : "Today"}
              </button>
            </div>
            <div>
              <div className="launch-scrub">
                <div className="launch-ruler" aria-hidden>
                  {Array.from({ length: 61 }, (_, i) => (
                    <i
                      key={i}
                      data-current={i === cursor + 30}
                      data-neighbor={Math.abs(i - cursor - 30) === 1}
                      data-major={i % 5 === 0}
                    />
                  ))}
                </div>
                <input
                  aria-label="Inspect launch day"
                  aria-valuetext={keyDate + ", " + caption}
                  type="range"
                  min={-30}
                  max={30}
                  value={cursor}
                  style={{ "--stops": 61 } as CSSProperties}
                  onChange={(e) => chooseDay(e.currentTarget.valueAsNumber)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") chooseDay(undefined);
                  }}
                />
              </div>
              <div className="launch-day-caption">{caption}</div>
            </div>
          </div>
        )}
        <div className="launch-time-row launch-axis">
          <span>Milestone</span>
          <div>
            <span>{zero === null ? "−30d" : date.format(zero - 30 * day)}</span>
            <span>{zero === null ? "−15d" : date.format(zero - 15 * day)}</span>
            <b>Launch day</b>
            <span>{zero === null ? "+15d" : date.format(zero + 15 * day)}</span>
            <span>{zero === null ? "+30d" : date.format(zero + 30 * day)}</span>
          </div>
        </div>
        {!milestones.length && (
          <p className="ps-muted" role="status">
            {remaining ? "No milestones remaining." : "No milestones yet."}
          </p>
        )}
        {milestones.map((m) => (
          <div key={m.offsetDays} className="launch-time-row" data-current={active.includes(m)}>
            <label className="ps-line">
              <input
                type="checkbox"
                disabled={busy || !patch}
                checked={m.completed}
                onChange={(e) =>
                  patch?.({ milestone: { offsetDays: m.offsetDays, completed: e.target.checked } })
                }
              />
              <span>
                {m.title}
                <small>
                  {zero !== null && date.format(zero + m.offsetDays * day) + " · "}
                  {when(m.offsetDays)}
                </small>
              </span>
            </label>
            <div>
              <div className="launch-track" aria-label={when(m.offsetDays) + " to " + when(m.endDays)}>
                <i
                  data-completed={m.completed}
                  style={{
                    left: ((m.offsetDays + 30) / 61) * 100 + "%",
                    width: ((m.endDays - m.offsetDays + 1) / 61) * 100 + "%",
                  }}
                />
                <span
                  title={keyDate + " · " + caption}
                  style={{ left: ((cursor + 30.5) / 61) * 100 + "%" }}
                />
              </div>
              <details>
                <summary>{m.deliverable}</summary>
                <p>{m.doneCriteria}</p>
              </details>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function Launch() {
  const { params, setParams, session, toast } = useApp();
  const query = useData<Plan[]>(plansPath, true);
  const { writable, reason } = usePlanningAccess();
  const diffs = useDiffs(query.reload);
  const [form, open] = useState<"new" | "edit" | "campaign" | "change" | "connect" | "guide" | null>(null);
  const [initialMotion, setMotion] = useState<PrimaryGtmMotion>();
  const [refreshing, refresh] = useState(false);
  const id = params.get("blueprintId");
  const drawer = params.get("drawer");
  const requested = id ?? (drawer?.startsWith("blueprint:") ? drawer.slice(10) : null);
  const campaignId = drawer?.startsWith("campaign:") ? drawer.slice(9) : null;
  const plans = query.data ?? [];
  const bottleneck = params.get("bottleneck") ?? "";
  const matchingPlans = Object.hasOwn(verdicts, bottleneck)
    ? plans.filter((p) => p.bottleneck_verdict === bottleneck)
    : plans;
  const plan = requested
    ? plans.find((p) => p.id === requested)
    : campaignId
      ? plans.find((p) => p.campaigns.some((c) => c.id === campaignId))
      : matchingPlans[0];
  const campaign = plan?.campaigns.find((c) => c.id === campaignId);
  const change = plan && diffs.byTarget.get(plan.id);
  const tab = params.get("tab") || "channels";
  const sourceId = params.get("targetId") || params.get("fromOpportunity") || params.get("fromPivot");
  const sourceKind =
    params.get("new") ||
    params.get("targetType") ||
    (params.has("fromOpportunity")
      ? "market_opportunity"
      : params.has("fromPivot")
        ? "pivot_analysis"
        : null);
  const matchingId =
    sourceId && sourceKind
      ? plans.find(
          (p) =>
            p.target_entity_id === sourceId && p.target_entity_type === sourceKind && p.status !== "archived",
        )?.id
      : null;
  const clearTarget = { new: null, targetId: null, targetType: null, fromOpportunity: null, fromPivot: null };
  const createCampaign = params.get("setup") === "campaign";
  useEffect(() => {
    // A just-created launch may still be missing from the cached list. Wait for
    // the current response and never silently attach a campaign to the first row.
    if (!createCampaign || query.refreshing || query.error || !query.data) return;
    if (new URLSearchParams(location.search).get("setup") !== "campaign") return;
    setParams({ setup: null, drawer: null, tab: null });
    if (!writable) toast(reason || "Ask a product lead to add a campaign.");
    else if (!id || id !== plan?.id || plan.status === "archived")
      toast("Choose an available launch before adding a campaign.");
    else {
      setMotion(plan.primary_gtm_motion);
      open("campaign");
    }
  }, [
    createCampaign,
    query.refreshing,
    query.error,
    query.data,
    setParams,
    writable,
    reason,
    id,
    plan,
    toast,
  ]);
  useEffect(() => {
    if (matchingId)
      setParams({
        blueprintId: matchingId,
        new: null,
        targetId: null,
        targetType: null,
        fromPivot: null,
        fromOpportunity: null,
        drawer: null,
        tab: null,
      });
  }, [matchingId, setParams]);
  const close = () => {
    open(null);
    if (sourceKind) setParams(clearTarget);
  };
  const switchPlan = (k: string) =>
    setParams({
      blueprintId: k,
      drawer: null,
      motion: null,
      sort: null,
      q: null,
      clipCampaign: null,
      bottleneck: null,
    });
  const start = (motion?: PrimaryGtmMotion) => {
    setMotion(motion);
    open("campaign");
  };
  const saved: Save = async (next) => {
    await Promise.all([
      mutate(plansPath),
      mutate((key) => typeof key === "string" && key.startsWith("/v1/gtm/campaigns?")),
    ]);
    if (next && next !== plan?.id) switchPlan(next);
  };
  const task = useTask();
  const patch: PatchPlan = (input) => {
    if (!plan) return;
    void task.run(async () => {
      await api(plansPath + "/" + plan.id, { ...input, expected_updated_at: plan.updated_at }, "PATCH");
      await saved();
    }, "Launch updated");
  };
  useShortcuts(
    {
      n: () => {
        if (writable) {
          if (plan) start();
          else open("new");
        }
      },
    },
    !form && !drawer && !sourceKind,
  );
  const progress = plan && opsProgress(plan.non_code_ops_checklist_json);
  const loading = query.data === undefined && query.loading;
  return (
    <section className="ps ps-page ps-launch">
      <Head title="Launch">
        {plan && (
          <Select
            label="Launch plan"
            value={plan.id}
            change={switchPlan}
            items={Object.fromEntries(plans.map((p) => [p.id, p.title]))}
          />
        )}
        {plan && writable && (
          <button
            className="icon-btn"
            title="Edit launch"
            aria-label="Edit launch"
            onClick={() => open("edit")}
          >
            <Pencil />
          </button>
        )}
        {plan && (
          <button
            className="icon-btn"
            aria-label="Refresh launch"
            title="Refresh launch"
            disabled={refreshing || task.busy || query.refreshing}
            onClick={async () => {
              refresh(true);
              try {
                if (writable) patch({ refresh_bottleneck: true });
                else await saved();
              } finally {
                refresh(false);
              }
            }}
          >
            <RefreshCw />
          </button>
        )}
        {writable && (
          <Button
            aria-label="New launch"
            title="New launch"
            size="sm"
            finish="graphite"
            leadingIcon={<Plus />}
            onClick={() => open("new")}
          >
            <span className="launch-new-title">New launch</span>
          </Button>
        )}
      </Head>
      {loading ? (
        <div aria-label="Loading launch" aria-busy="true" className="launch-placeholder">
          <i />
          <i />
          <i />
        </div>
      ) : (
        <Load query={query}>
          {plan ? (
            <>
              <Tabs
                label="Launch views"
                items={Object.fromEntries(
                  Object.entries(tabNames).map(([key, label]) => {
                    const Icon = icons[key as keyof typeof icons];
                    return [
                      key,
                      <span key={key}>
                        <Icon size={15} />
                        {label}
                        {key === "ops" && progress && (
                          <small>
                            {" "}
                            {progress.done}/{progress.total}
                          </small>
                        )}
                      </span>,
                    ];
                  }),
                )}
                active={Object.hasOwn(tabNames, tab) ? tab : "channels"}
                change={(key) => setParams({ tab: key === "channels" ? null : key, drawer: null })}
              />
              {!["clips", "ops", "timeline"].includes(tab) && (
                <Diagnosis
                  key={"diagnosis:" + plan.id}
                  plan={plan}
                  connect={() => open("connect")}
                  reload={query.reload}
                />
              )}
              {change && <DiffChip mutation={change} onChange={diffs.changed} />}
              {!writable && (
                <p className="ps-muted">{reason}. You can inspect campaign performance and model costs.</p>
              )}
              {task.error && (
                <div className="ps-notice" role="alert">
                  {task.error}
                  <button className="btn" onClick={query.reload}>
                    Refresh results
                  </button>
                </div>
              )}
              {tab === "clips" ? (
                <ClipStudio
                  key={plan.id}
                  plan={plan}
                  writable={writable}
                  save={saved}
                  start={() => start("clip_farming_ugc")}
                />
              ) : tab === "ops" ? (
                <Readiness key={plan.id} plan={plan} patch={writable ? patch : undefined} busy={task.busy} />
              ) : tab === "timeline" ? (
                <Timeline
                  plan={plan}
                  patch={writable ? patch : undefined}
                  busy={task.busy}
                  edit={() => open("edit")}
                />
              ) : (
                <Channels key={plan.id} plan={plan} start={start} guide={() => open("guide")} />
              )}
              {campaign && (
                <CampaignDrawer
                  plan={plan}
                  campaign={campaign}
                  edit={writable ? () => open("change") : undefined}
                  connect={() => open("connect")}
                  close={() => setParams({ drawer: null })}
                />
              )}
              {campaignId && !campaign && (
                <Dialog title="Campaign unavailable" close={() => setParams({ drawer: null })}>
                  <p>This campaign is no longer part of the selected launch.</p>
                </Dialog>
              )}
              {form === "guide" && (
                <ChannelGuide plan={plan} close={close} start={writable ? start : undefined} />
              )}
              {(form === "campaign" || form === "change") && writable && (
                <CampaignEditor
                  plan={plan}
                  initialMotion={initialMotion}
                  existing={form === "change" ? campaign : undefined}
                  close={close}
                  saved={saved}
                />
              )}
            </>
          ) : !requested && !campaignId && plans.length && !matchingPlans.length ? (
            <div className="launch-empty">
              No launches match this bottleneck.{" "}
              <button className="ps-link" onClick={() => setParams({ bottleneck: null })}>
                Show every launch
              </button>
            </div>
          ) : requested || campaignId ? (
            <div className="launch-empty">
              This launch is unavailable.{" "}
              <button className="ps-link" onClick={() => setParams({ drawer: null, blueprintId: null })}>
                View launches
              </button>
            </div>
          ) : (
            <div className="launch-first">
              <h2>Plan your first launch</h2>
              <p>
                Choose a bet, pivot or shortlisted idea to estimate the work, then track how many visitors
                become customers.
              </p>
              <div className="ps-line">
                {writable ? (
                  <button className="btn primary" onClick={() => open("new")}>
                    Create launch plan <ArrowRight />
                  </button>
                ) : (
                  <p>
                    {session.read_only
                      ? "This workspace is read only."
                      : "Ask a product lead to create a launch."}
                  </p>
                )}
                <button className="btn" onClick={() => open("connect")}>
                  Connect campaign events
                </button>
              </div>
            </div>
          )}
        </Load>
      )}
      {writable && (form === "new" || form === "edit" || (sourceKind && query.data && !matchingId)) && (
        <PlanEditor
          plan={form === "edit" ? plan : undefined}
          sourceId={sourceId}
          sourceKind={sourceKind}
          close={close}
          saved={saved}
        />
      )}
      {form === "connect" && (
        <AttributionHelp
          close={close}
          surfaceId={plan?.surface_id}
          campaign={campaign ?? (plan?.campaigns.length === 1 ? plan.campaigns[0] : undefined)}
        />
      )}
    </section>
  );
}
