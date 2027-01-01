"use client";
import { Checkbox, CrossProbeSparkline, HealthGauge, SegmentedControl, SeverityPill } from "@prodspan/ui";
import {
  Activity,
  ArrowDown,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  ArrowUpRight,
  Bot,
  CalendarDays,
  Captions,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CloudUpload,
  CodeXml,
  CreditCard,
  FileOutput,
  Globe,
  Layers,
  Link2,
  LockKeyhole,
  type LucideIcon,
  MessageSquare,
  MessagesSquare,
  MousePointerClick,
  PanelsTopLeft,
  Pin,
  PinOff,
  Plus,
  ScanEye,
  Scissors,
  SearchX,
  ShieldAlert,
  Smartphone,
  UserPlus,
} from "lucide-react";
import { motion } from "motion/react";
import dynamic from "next/dynamic";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Guidance } from "../guidance";
import { type Insight, useInsight } from "../helpers/insights";
import { canSetUp, useJourney } from "../journey-choice";
import { answerText } from "../product/answer-text";
import { DiffChip, type Mutation } from "../product/inbox";
import { TableRows } from "../product/ui";
import { Dialog, money, num, refreshData, timeAgo, useApp, useData } from "../shared";
import { NorthStarKpiStrip } from "./metric-tray";
import type { FeedItem, Summary, Surface } from "./models";
import { ChangeRanking, ChangeSketch, subject } from "./spotlight";
import { inkStyle, SurfaceFlow, surfaceInks } from "./surface-flow";
import { surfaceWebsiteBadge } from "./surface-website";
import { PageHeading, TimeRangePicker } from "./time";
import { allowLetters, effectiveQuery, interval, pins } from "./url";

const percent = (n: number) => Number(n).toFixed(1) + "%";

function signalScope(params: URLSearchParams, clause: string) {
  const query = params.get("q")?.trim();
  return {
    from: params.get("from") || "now-7d",
    q: query && query !== clause ? `(${query}) AND (${clause})` : clause,
    mode: "raw_signals",
  };
}

function useLiveRefresh(live: boolean) {
  useEffect(() => {
    if (!live) return;
    const timer = setInterval(() => void refreshData(), 15000);
    return () => clearInterval(timer);
  }, [live]);
}

function ChangeDates() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="btn" aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
        <CalendarDays /> Change dates
      </button>
      {open && <TimeRangePicker onClose={() => setOpen(false)} />}
    </>
  );
}

function ClearScope() {
  const { setParams } = useApp();
  return (
    <button className="btn" onClick={() => setParams({ q: null, pin: null, view: null, health: null })}>
      Clear filters
    </button>
  );
}

function NoSurfaces({ compact = false }: { compact?: boolean }) {
  const { go, session, openGuide, params } = useApp();
  const manage = !session.read_only && ["owner", "product_lead"].includes(session.role);
  const canImport = !session.read_only && session.role !== "viewer";
  if (effectiveQuery(params).trim()) {
    return (
      <Guidance
        compact={compact}
        icon={SearchX}
        title="No surfaces match these filters"
        description="Only surfaces with matching signals in this period appear here."
        action={<ClearScope />}
        secondary={<ChangeDates />}
      />
    );
  }
  return (
    <Guidance
      compact={compact}
      helper="orbit"
      title={manage ? "Add your first product surface" : "No product surfaces yet"}
      description={
        manage
          ? "Start with a part of your product, like checkout. Import feedback or events to see where people run into trouble."
          : session.read_only
            ? "This workspace is read only. Open the guide to see how product surfaces group signals and issues."
            : "Ask a workspace owner or product lead to add a surface so you can track its health here."
      }
      action={
        manage ? (
          <button className="btn primary" onClick={() => go("/sources", { setup: "surface" })}>
            <Plus /> Add a surface
          </button>
        ) : (
          <button className="btn" onClick={openGuide}>
            View setup guide
          </button>
        )
      }
      secondary={
        canImport && (
          <button className="btn" onClick={() => go("/sources", { setup: "import" })}>
            <CloudUpload /> Import signals
          </button>
        )
      }
    />
  );
}

function NoSignals({
  surface,
  selected,
  compact = true,
}: {
  surface?: Surface;
  selected?: boolean;
  compact?: boolean;
}) {
  const { go, session, params } = useApp();
  const filtered = !!effectiveQuery(params).trim();
  const canImport = !session.read_only && session.role !== "viewer";
  const scope = surface?.name || (selected ? "The selected surfaces" : "Your surfaces");
  return (
    <Guidance
      compact={compact}
      helper="scout"
      icon={filtered ? SearchX : Activity}
      title={filtered ? "No signals match these filters" : "No signals in this period"}
      description={
        filtered
          ? "Clear the filters to see all activity for these dates, or try a wider time range."
          : canImport
            ? `${scope} will show activity here once you import feedback or events.`
            : "Choose a wider time range or ask a workspace owner to connect a data source."
      }
      action={
        filtered ? (
          <ClearScope />
        ) : canImport ? (
          <button
            className="btn primary"
            onClick={() => go("/sources", { setup: "import", surface: surface?.slug ?? null })}
          >
            <CloudUpload /> Import signals
          </button>
        ) : (
          <ChangeDates />
        )
      }
      secondary={(filtered || canImport) && <ChangeDates />}
    />
  );
}

function Unavailable({
  name,
  source,
  compact = true,
}: {
  name: string;
  source: Pick<ReturnType<typeof useData>, "status" | "reload" | "refreshing">;
  compact?: boolean;
}) {
  const { params } = useApp();
  const denied = source.status === 403;
  const invalid = source.status === 400 || source.status === 422;
  return (
    <Guidance
      compact={compact}
      error
      icon={denied ? LockKeyhole : CircleAlert}
      title={
        denied
          ? `Access required for ${name}`
          : invalid
            ? "Check your filters and dates"
            : `Could not load ${name}`
      }
      description={
        denied
          ? "Ask a workspace owner for access, then check again."
          : invalid
            ? "This view contains an invalid query or time range. Adjust it to see your data."
            : "Check your connection and try again. Your filters and time range are saved."
      }
      action={
        invalid ? (
          <ChangeDates />
        ) : (
          <button
            className="btn"
            onClick={source.reload}
            aria-busy={source.refreshing}
            disabled={source.refreshing}
          >
            {denied ? "Check access" : "Try again"}
          </button>
        )
      }
      secondary={invalid && effectiveQuery(params).trim() ? <ClearScope /> : null}
    />
  );
}

function PendingRows({ label }: { label: string }) {
  return (
    <div className="overview-pending-rows" role="status" aria-label={label} aria-busy="true">
      {[0, 1, 2].map((i) => (
        <span aria-hidden="true" key={i} />
      ))}
    </div>
  );
}

// A period without raw signals can still have cohort history, issue exposure,
// AI traces, or a comparison period worth seeing. A measured 0% is a reading.
function noReadings(stats: Summary) {
  return (
    !stats.degraded &&
    stats.signal_count === 0 &&
    !stats.open_critical_issues &&
    !stats.active_users &&
    !stats.arr_at_risk_usd &&
    stats.m3_retention_pct == null &&
    stats.eval_pass_rate == null &&
    stats.ai_margin_pct == null &&
    !stats.previous?.signal_count &&
    !stats.previous?.active_users &&
    !stats.previous?.arr_at_risk_usd &&
    stats.previous?.m3_retention_pct == null &&
    stats.previous?.eval_pass_rate == null &&
    stats.previous?.ai_margin_pct == null &&
    !stats.trend?.cohorts?.values.some(Number.isFinite) &&
    !stats.sparklines?.m3_retention_pct?.some(Number.isFinite)
  );
}

type SurfaceMark = [LucideIcon, "blue" | "violet" | "cyan" | "slate"];
const surfaceIcons = new Map<string, SurfaceMark>([
  ["sso-enterprise", [LockKeyhole, "blue"]],
  ["first-export", [FileOutput, "blue"]],
  ["clip-finder", [Scissors, "violet"]],
  ["caption-studio", [Captions, "slate"]],
  ["review-room", [MessagesSquare, "cyan"]],
  ["billing", [CreditCard, "slate"]],
  ["ai_feature", [Bot, "violet"]],
  ["api", [CodeXml, "blue"]],
  ["web_flow", [PanelsTopLeft, "blue"]],
  ["mobile_flow", [Smartphone, "cyan"]],
  ["onboarding", [UserPlus, "cyan"]],
]);

function ProductIcon({ surface }: { surface?: Surface & { surface_type?: string } }) {
  const [Icon, tone]: SurfaceMark =
    surfaceIcons.get(surface?.slug ?? "") ??
    surfaceIcons.get(surface?.surface_type ?? "") ??
    (surface?.is_ai_powered ? [Bot, "violet"] : [Layers, "slate"]);
  return (
    <span className="product-icon" data-tone={tone} aria-hidden="true">
      <Icon />
    </span>
  );
}
function health(s: Surface) {
  return s.health_score == null
    ? "Unknown"
    : s.health_score < 70
      ? "Critical"
      : s.health_score < 85
        ? "Degraded"
        : "Healthy";
}
function rate(s: Surface) {
  return s.signal_count ? percent((100 * s.friction_count) / s.signal_count) : "—";
}
export function SurfaceCard({
  s,
  extra,
  onInspect,
  ink,
}: {
  s: Surface;
  ink?: string;
  extra?: ReactNode;
  onInspect?: () => void;
}) {
  const { params, go, setParams } = useApp();
  const status = health(s),
    StatusIcon = status === "Unknown" ? CircleDashed : status === "Healthy" ? CircleCheck : CircleAlert;
  const clause = "surface:" + s.slug,
    all = pins(params),
    pinned = all.includes(clause);
  const details = () => {
    onInspect?.();
    setParams({ drawer: "surface:" + s.slug, tab: null });
  };
  const openIssues = (sort: "last_seen_at:desc" | "arr_at_risk_usd:desc") =>
    go("/signals", { ...signalScope(params, clause), mode: "clustered_issues", sort });
  const friction = s.signal_count
    ? num(s.friction_count) + " of " + num(s.signal_count) + " signals indicate friction on " + s.name
    : "No signals for " + s.name + " this period";
  const website = surfaceWebsiteBadge(s);
  return (
    <article
      className="panel surface-card"
      style={inkStyle(ink)}
      data-status={status}
      onKeyDown={(e) => {
        if (allowLetters() && e.key === "o" && !e.altKey && !e.metaKey && !e.ctrlKey && !e.defaultPrevented) {
          e.preventDefault();
          details();
        }
      }}
    >
      <div className="surface-head">
        <button
          className="surface-name"
          onClick={() => openIssues("arr_at_risk_usd:desc")}
          aria-description="Explore related issues"
          title={"Explore " + s.name + " issues"}
        >
          <ProductIcon surface={s} />
          <span>
            <b>{s.name}</b>
            <small>
              {answerText(s.latest_release, "No releases")}
              {s.firing_rules_count > 0
                ? " · " + s.firing_rules_count + (s.firing_rules_count === 1 ? " alert" : " alerts")
                : ""}
              {website
                ? " · " +
                  website.host +
                  (website.scanned
                    ? ` (${num(website.pages)} ${website.pages === 1 ? "page" : "pages"})`
                    : "")
                : ""}
            </small>
          </span>
        </button>
        <button
          aria-label={(pinned ? "Unpin " : "Pin ") + s.name}
          title={(pinned ? "Unpin " : "Pin ") + s.name}
          aria-pressed={pinned}
          className={"icon-btn pin-surface" + (pinned ? " pinned" : "")}
          onClick={() =>
            setParams({ pin: (pinned ? all.filter((v) => v !== clause) : [...all, clause]).join(";") })
          }
        >
          <span className="state-icons" aria-hidden="true" data-alternate={pinned}>
            <Pin />
            <PinOff />
          </span>
        </button>
        {s.health_score != null && (
          <button
            onClick={details}
            className="health"
            aria-haspopup="dialog"
            aria-label={Math.round(s.health_score) + " · Inspect " + s.name + " health"}
            title={
              s.is_ai_powered
                ? "Health score weights · 30% friction, 25% reliability, 25% AI quality, 20% competitive position"
                : "Health score weights · 40% friction, 33% reliability, 27% competitive position"
            }
          >
            <HealthGauge score={s.health_score} />
          </button>
        )}
      </div>
      {!s.signal_count && !s.active_issues_count && s.eval_pass_rate == null && s.ai_margin_pct == null ? (
        <button className="surface-idle" onClick={details} title={"Inspect " + s.name}>
          <Activity size={17} />
          {num(s.signal_count)} signals this period
          {website && (
            <span className="surface-idle-site">
              <Globe size={13} aria-hidden="true" />
              {website.scanned
                ? `${num(website.pages)} ${website.pages === 1 ? "page" : "pages"} indexed`
                : "Scan site"}
            </span>
          )}
          <span>
            Details <ChevronRight size={14} />
          </span>
        </button>
      ) : (
        <div className="surface-stats" role="group" aria-label={s.name}>
          <button
            onClick={() =>
              s.active_issues_count
                ? openIssues("last_seen_at:desc")
                : go("/signals", signalScope(params, clause))
            }
            title={
              s.active_issues_count ? "Review recent issues on " + s.name : "View " + s.name + " signals"
            }
          >
            <span>
              <CircleDot aria-hidden /> Open issues
            </span>
            <b>{num(s.active_issues_count)}</b>
          </button>
          <button
            onClick={() => go("/signals", signalScope(params, clause + " type:friction"))}
            title={friction}
          >
            <span>
              <MousePointerClick aria-hidden /> Friction
            </span>
            <b>{rate(s)}</b>
          </button>
          <button
            onClick={() => openIssues("arr_at_risk_usd:desc")}
            title={"Review " + s.name + " issues by annual revenue at risk · $" + num(s.arr_at_risk_usd)}
          >
            <span>
              <ShieldAlert aria-hidden /> At risk
            </span>
            <b>{money(s.arr_at_risk_usd)}</b>
          </button>
        </div>
      )}
      <div className="surface-foot">
        <button onClick={() => go("/bets", { q: clause, sub: "timeline" })} aria-description={s.name}>
          <Link2 />
          {s.linked_bets_count} {s.linked_bets_count === 1 ? "bet" : "bets"}
          <ArrowUpRight className="open-bets" />
        </button>
        {s.p50_days != null ? (
          <button onClick={details} title="Longest active bet forecast in days" className="surface-horizon">
            <CalendarDays />
            <span>
              {s.p50_days}
              {s.p90_days != null && s.p90_days !== s.p50_days ? "–" + s.p90_days : ""} days
            </span>
          </button>
        ) : (
          <span className="muted">No forecast</span>
        )}
        <button
          className={
            status === "Healthy"
              ? "win"
              : status === "Critical"
                ? "loss"
                : status === "Unknown"
                  ? "muted"
                  : "warning"
          }
          onClick={details}
          aria-description={"Inspect " + s.name + " health"}
          aria-haspopup="dialog"
          title={status === "Unknown" ? "A health score needs signals in the selected period" : undefined}
        >
          <StatusIcon />
          {status === "Unknown" ? "No score" : status}
        </button>
      </div>
      {extra}
    </article>
  );
}
const OverviewSetup = dynamic(() => import("../journey").then((m) => m.OverviewSetup));
export function Overview() {
  const { params, session } = useApp();
  const { stage, hidden } = useJourney();
  const range = interval(params).toString() + "&q=" + encodeURIComponent(effectiveQuery(params));
  return (
    <div className="overview">
      <PageHeading title="Overview" />
      {stage && !hidden && canSetUp(session) && <OverviewSetup stage={stage} key={stage} />}
      <OverviewData key={range} range={range} />
    </div>
  );
}

function overviewInsight(
  stats: Summary,
  degradedSelection: boolean,
  compare: boolean,
  attention: FeedItem[],
): Insight | null {
  if (degradedSelection) {
    return {
      id: "overview-degraded",
      helper: "orbit",
      priority: 2,
      message: "I’d check which health dip reaches the most customers.",
      question:
        "Which degraded surface deserves attention first? Compare affected accounts, revenue at risk and recent changes. Call out missing evidence.",
    };
  }
  const priorPass = stats.previous?.eval_pass_rate;
  if (compare && priorPass != null && stats.eval_pass_rate != null && priorPass - stats.eval_pass_rate >= 5) {
    return {
      id: "overview-eval-drop",
      helper: "orbit",
      priority: 1,
      message: "Eval pass rate fell. I’d check whether the test mix changed.",
      question:
        "Eval pass rate dropped in this window. Compare it with the previous period. Which surface changed, and what would distinguish a regression from a different mix of tests?",
    };
  }
  if (
    stats.open_critical_issues > 0 &&
    attention.some((row) => row.kind === "issue" && row.severity === "critical" && row.arr_at_risk_usd > 0)
  ) {
    return {
      id: "overview-critical",
      helper: "orbit",
      priority: 1,
      message: "A critical issue puts revenue at risk. I can trace who’s affected.",
      question:
        "Which open critical issue puts the most revenue at risk? Trace it to the affected surface and accounts, cite the evidence and identify what we still need to confirm.",
    };
  }
  return null;
}

// Keep the previous page visible while loading more, but never carry it into
// a different time range or query.
function OverviewData({ range }: { range: string }) {
  const { params, go, setParams, ask } = useApp();
  const summary = useData<Summary>("/v1/overview/summary?" + range);
  const surfaces = useData<Surface[]>("/v1/surfaces?" + range);
  const [limit, showMore] = useState(10);
  const [expanded, setExpanded] = useState(false);
  const [preview, setPreview] = useState("");
  const feed = useData<{ items: FeedItem[]; total: number; suppressed: number }>(
    "/v1/overview/attention-feed?include_counts=1&limit=" + limit + "&" + range,
    true,
  );
  const diffs = useData<Mutation[]>(params.get("aiDiffs") === "0" ? null : "/v1/ai/mutations");
  const filtered = params.get("health") === "degraded";
  const all = surfaces.error ? [] : (surfaces.data ?? []);
  const surfaceById = new Map(all.map((s) => [s.id, s]));
  const cards = all.filter((s) => !filtered || (s.health_score != null && s.health_score < 85)).slice(0, 3);
  const moreFailed = !!feed.error && limit > 10 && (feed.status ?? 500) >= 500 && !!feed.data?.items.length;
  const rows = feed.error && !moreFailed ? [] : (feed.data?.items ?? []);
  const ranking = rows.slice(0, 3);
  const ranked = !expanded && ranking.length > 1 && ranking.some((item) => item.arr_at_risk_usd > 0);
  const current = ranked
    ? Math.max(
        0,
        ranking.findIndex((item) => item.id === preview),
      )
    : 0;
  const suppressed = feed.data?.suppressed ?? 0;
  const emptySummary =
    summary.data && !summary.error && noReadings(summary.data) && !all.some((s) => s.signal_count > 0);
  const emptyFeed = !feed.error && feed.data?.total === 0 && !suppressed;
  const emptySurfaces = !surfaces.error && surfaces.data?.length === 0;
  const awaitingEmptyView =
    (summary.loading || surfaces.loading || feed.loading) &&
    (summary.loading || emptySummary) &&
    (surfaces.loading || emptySurfaces) &&
    (feed.loading || emptyFeed);
  const scoped = !!effectiveQuery(params).trim();
  const stats = summary.data;
  useInsight(
    !params.has("drawer") && !summary.error && stats && !stats.degraded
      ? overviewInsight(
          stats,
          filtered && cards.length > 0,
          params.get("compare") !== "none",
          feed.error ? [] : rows,
        )
      : null,
  );
  const explore = () => go("/signals", { from: params.get("from") || "now-7d", q: params.get("q") });
  const cursor = useRef(-1);
  const feedToggle = useRef<HTMLButtonElement>(null);
  const stepper = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  function stepChange(dir: number) {
    selectChange((current + dir + ranking.length) % ranking.length);
    requestAnimationFrame(() =>
      stepper.current?.querySelectorAll("button")[dir > 0 ? 1 : 0]?.focus({ preventScroll: true }),
    );
  }
  function selectChange(index: number) {
    setPreview(ranking[index]!.id);
    cursor.current = index;
  }
  const collapse = () => {
    setExpanded(false);
    setPreview("");
    cursor.current = -1;
    feedToggle.current?.focus({ preventScroll: true });
    feedToggle.current?.scrollIntoView({ block: "nearest" });
  };
  const investigate = (item: FeedItem, draft: boolean) =>
    ask(
      "What changed in “" +
        item.title +
        "”? Tell me who’s affected, one step to take now and how to measure recovery.",
      {
        draft,
        lens: item.kind === "competitor" ? "competitive_strategist" : "cpo_skeptic",
      },
    );
  function open(item: FeedItem) {
    if (item.kind === "issue") setParams({ drawer: "issue:" + item.id, tab: "waterfall" });
    else if (item.kind === "competitor")
      go("/competitors", { tab: "diffs", diff: item.id, drawer: "diff:" + item.id });
    else go(item.href);
  }
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (
        (!allowLetters() && e.key.length === 1) ||
        e.ctrlKey ||
        e.metaKey ||
        e.altKey ||
        e.defaultPrevented ||
        e.isComposing ||
        document.querySelector("dialog:modal") ||
        (e.target as HTMLElement).closest(
          "input,textarea,select,dialog,[role=dialog],[role=tablist],[role=slider],.rail,.expert-panel,.drawer,[contenteditable]",
        )
      )
        return;
      const target = e.target as HTMLElement;
      if (e.key.startsWith("Arrow") && target.closest("button,a") && !target.closest(".feed-row")) return;
      const dir = ["ArrowDown", "j"].includes(e.key) ? 1 : ["ArrowUp", "k"].includes(e.key) ? -1 : 0;
      if (dir && rows.length) {
        e.preventDefault();
        cursor.current = Math.max(0, Math.min(rows.length - 1, cursor.current + dir));
        const item = rows[cursor.current];
        if (!expanded && cursor.current !== current) {
          setExpanded(true);
          requestAnimationFrame(() => document.getElementById("feed-" + item?.id)?.focus());
        } else document.getElementById("feed-" + item?.id)?.focus();
        if (params.has("drawer") && item?.kind === "issue") open(item);
      }
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  });
  useLiveRefresh(params.get("live") === "1");
  if (
    summary.error &&
    surfaces.error &&
    feed.error &&
    summary.status === surfaces.status &&
    summary.status === feed.status
  ) {
    return (
      <Unavailable
        name="the overview"
        compact={false}
        source={{
          ...summary,
          refreshing: summary.refreshing || surfaces.refreshing || feed.refreshing,
          reload: () => {
            summary.reload();
            surfaces.reload();
            feed.reload();
          },
        }}
      />
    );
  }
  if (emptySummary && emptySurfaces && emptyFeed) {
    return scoped ? <NoSignals compact={false} /> : <NoSurfaces />;
  }
  return (
    <>
      {!(emptyFeed && (emptySummary || emptySurfaces)) && (
        <section className="overview-band attention" aria-label="Needs attention" aria-busy={feed.loading}>
          <div className="between band-title">
            <h2>
              Needs attention{" "}
              <span className="count">
                {(feed.error && !moreFailed) || !feed.data ? "—" : num(feed.data.total)}
              </span>
            </h2>
            {rows.length > 1 ? (
              <button
                className="text-link attention-toggle"
                ref={feedToggle}
                aria-expanded={expanded}
                aria-controls="attention-list"
                onClick={() => {
                  if (!expanded && feed.data && feed.data.total > rows.length && limit < 500) {
                    showMore((n) => Math.min(n + 25, 500));
                  }
                  setPreview("");
                  setExpanded(!expanded);
                  cursor.current = -1;
                }}
              >
                {expanded ? "Show top change" : "Show more changes"} <ChevronDown />
              </button>
            ) : (
              <button className="text-link" onClick={explore}>
                Explore signals <ArrowRight />
              </button>
            )}
          </div>
          {feed.error && !moreFailed ? (
            <Unavailable name="the attention feed" source={feed} />
          ) : (feed.loading && !rows.length) || awaitingEmptyView ? (
            <PendingRows label="Loading changes" />
          ) : !rows.length ? (
            <Guidance
              compact
              icon={scoped ? SearchX : CircleCheck}
              title={scoped && !suppressed ? "No changes match these filters" : "No changes need attention"}
              description={
                suppressed
                  ? `${num(suppressed)} ${suppressed === 1 ? "change falls" : "changes fall"} below the workspace threshold. Open the explorer to review the underlying signals.`
                  : "Issues, alerts and competitor changes appear here when they meet your workspace criteria."
              }
              action={scoped ? <ClearScope /> : <ChangeDates />}
            />
          ) : (
            <div
              className="feed"
              data-ranked={ranked}
              id="attention-list"
              data-scene={
                ranked
                  ? subject(ranking[current]!.kind, surfaceById.get(ranking[current]!.surface_id)?.slug)
                  : undefined
              }
            >
              {rows.map((item, i) => {
                const mutation = diffs.data?.find(
                  (d) => d.target_entity_id === item.id && d.status === "proposed",
                );
                const title = answerText(item.title, "Review change");
                const summary = answerText(item.summary);
                const release = item.release && !/^[0-9a-f]{7,64}$/i.test(item.release) ? item.release : "";
                const action =
                  item.kind === "issue"
                    ? "Review issue"
                    : item.kind === "competitor"
                      ? "See what changed"
                      : "Review alert";
                return (
                  <div
                    className="feed-row"
                    key={item.id}
                    hidden={i !== current && !expanded}
                    data-selected={params.get("drawer") === "issue:" + item.id}
                    data-severity={item.severity}
                  >
                    {ranked && i === current && (
                      <ChangeSketch type={subject(item.kind, surfaceById.get(item.surface_id)?.slug)} />
                    )}
                    <div
                      className="feed-copy"
                      onTouchStart={(e) => {
                        const finger = e.touches[0];
                        touch.current =
                          ranked && finger && e.touches.length === 1
                            ? { x: finger.clientX, y: finger.clientY }
                            : null;
                      }}
                      onTouchCancel={() => {
                        touch.current = null;
                      }}
                      onTouchEnd={(e) => {
                        const start = touch.current,
                          end = e.changedTouches[0];
                        touch.current = null;
                        if (!ranked || !end || !start || e.touches.length) return;
                        const dx = end.clientX - start.x;
                        if (Math.abs(dx) > Math.max(42, Math.abs(end.clientY - start.y) * 1.4))
                          selectChange((current + (dx < 0 ? 1 : -1) + ranking.length) % ranking.length);
                      }}
                    >
                      <div className="feed-context">
                        <SeverityPill value={item.severity} />
                        {item.kind !== "issue" && (
                          <span>{item.kind === "competitor" ? "Competitor" : "Alert"}</span>
                        )}
                        <span className="feed-inline-surface">
                          {item.surface_name && <ProductIcon surface={surfaceById.get(item.surface_id)} />}
                          {item.surface_name ?? "Workspace"}
                        </span>
                        {release && <span className="feed-inline-release feed-release">{release}</span>}
                        {!!item.signal_count && (
                          <span className="feed-signal-count">
                            {num(item.signal_count)} {item.signal_count === 1 ? "signal" : "signals"}
                          </span>
                        )}
                        {item.created_at && <span className="feed-recency">{timeAgo(item.created_at)}</span>}
                      </div>
                      <button
                        className="feed-title"
                        id={"feed-" + item.id}
                        onClick={() => open(item)}
                        onFocus={() => (cursor.current = i)}
                        onKeyDown={(e) => {
                          if (!allowLetters() || e.metaKey || e.ctrlKey || e.altKey) return;
                          if (e.key === "o") open(item);
                          if (e.key.toLowerCase() === "e") {
                            e.preventDefault();
                            investigate(item, e.shiftKey);
                          }
                        }}
                      >
                        {title}
                      </button>
                      {summary && summary !== title && <p>{summary}</p>}
                      {mutation && !ranked && (
                        <div className="feed-diff">
                          <DiffChip mutation={mutation} onChange={() => void refreshData()} />
                        </div>
                      )}
                    </div>
                    <div className="feed-actions">
                      {ranked && current === i && (
                        <div ref={stepper} className="change-stepper">
                          <button
                            className="icon-btn"
                            aria-label="Previous change"
                            onClick={() => stepChange(-1)}
                          >
                            <ChevronLeft />
                          </button>
                          <span>
                            {i + 1} / {ranking.length}
                          </span>
                          <button className="icon-btn" aria-label="Next change" onClick={() => stepChange(1)}>
                            <ChevronRight />
                          </button>
                        </div>
                      )}
                      {item.arr_at_risk_usd > 0 && (
                        <p
                          className="feed-arr"
                          title={"Annual revenue at risk · $" + num(item.arr_at_risk_usd)}
                        >
                          <ShieldAlert aria-hidden />
                          <span className="risk-label">Annual revenue at risk</span>
                          <b>{money(item.arr_at_risk_usd)}</b>
                          <span className="risk-inline">at risk per year</span>
                        </p>
                      )}
                      <div className="change-actions">
                        <button className="btn primary" onClick={() => open(item)} aria-description={title}>
                          {action} <ArrowRight />
                        </button>
                        <button
                          className="btn"
                          onClick={(e) => investigate(item, e.shiftKey)}
                          aria-description={title}
                        >
                          <MessageSquare /> Ask expert
                        </button>
                        {mutation && ranked && (
                          <div className="feed-diff">
                            <DiffChip mutation={mutation} onChange={() => void refreshData()} />
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
              {ranked && (
                <span className="sr-only" role="status">
                  {preview ? ranking[current]?.title : ""}
                </span>
              )}
              {ranked && <ChangeRanking items={ranking} current={current} select={selectChange} />}
            </div>
          )}
          {moreFailed && <Unavailable name="more changes" source={feed} />}
          {(expanded || rows.length <= 1) &&
            !feed.error &&
            feed.data &&
            feed.data.total > rows.length &&
            limit < 500 && (
              <button
                disabled={feed.loading}
                className="btn"
                onClick={() => showMore((n) => Math.min(n + 25, 500))}
              >
                {feed.loading ? "Loading changes…" : "Load more changes"}
              </button>
            )}
          {expanded && rows.length > 3 && (
            <button className="text-link feed-collapse" onClick={collapse}>
              <ArrowUp /> Back to top change
            </button>
          )}
          {(expanded || rows.length === 1) && !!rows.length && !!suppressed && (
            <p className="feed-noise muted">
              {num(suppressed)} {suppressed === 1 ? "item falls" : "items fall"} below the workspace
              threshold.
            </p>
          )}
        </section>
      )}
      {summary.error ? (
        <Unavailable name="key metrics" source={summary} />
      ) : emptySummary && !awaitingEmptyView ? (
        !emptySurfaces && <NoSignals surface={all.length === 1 ? all[0] : undefined} />
      ) : (
        <NorthStarKpiStrip stats={awaitingEmptyView ? undefined : summary.data} />
      )}
      {!summary.error && summary.data?.degraded && (
        <p role="alert" className="history-warning">
          <CircleAlert aria-hidden="true" size={16} />
          Signal history is unavailable. <button onClick={summary.reload}>Retry</button>
        </p>
      )}
      <section className="overview-band">
        <div className="between band-title">
          <h2>
            Product surfaces{" "}
            <span className="count">
              {surfaces.error || !surfaces.data
                ? "—"
                : cards.length < all.length
                  ? cards.length + " of " + num(all.length)
                  : num(all.length)}
            </span>
          </h2>
          {(surfaces.loading || awaitingEmptyView || !!all.length) && (
            <div className="actions">
              <SegmentedControl
                size="sm"
                aria-label="Filter product surfaces"
                value={filtered ? "degraded" : "all"}
                items={[
                  { value: "all", label: "All" },
                  { value: "degraded", label: "Degraded" },
                ]}
                onValueChange={(v) => setParams({ health: v === "all" ? null : v })}
              />
              <button className="text-link" onClick={() => go("/surfaces", { q: params.get("q") })}>
                All surfaces <ArrowRight />
              </button>
            </div>
          )}
        </div>
        {surfaces.error ? (
          <Unavailable name="product surfaces" source={surfaces} />
        ) : surfaces.loading || awaitingEmptyView ? (
          <div
            className="surface-grid"
            data-count="3"
            role="status"
            aria-label="Loading product surfaces"
            aria-busy="true"
          >
            {[0, 1, 2].map((i) => (
              <div key={i} className="panel surface-placeholder" aria-hidden="true" />
            ))}
          </div>
        ) : !all.length ? (
          <NoSurfaces compact />
        ) : !cards.length ? (
          <Guidance
            compact
            icon={CircleCheck}
            title="No degraded surfaces"
            description="This filter shows surfaces with a health score below 85. Surfaces without signals have no score."
            action={
              <button className="btn" onClick={() => setParams({ health: null })}>
                Show all surfaces
              </button>
            }
          />
        ) : (
          <div className="surface-grid" data-count={cards.length}>
            {cards.map((s) => (
              <SurfaceCard key={s.id} s={s} />
            ))}
          </div>
        )}
      </section>
    </>
  );
}
function SurfaceReadings({
  rowHighlight,
  quickCompare,
  rows,
  selection,
  inks,
}: {
  rowHighlight: string | null;
  quickCompare: (ids: string[]) => void;
  rows: Surface[];
  selection: string[];
  inks: Map<string, string>;
}) {
  const { go, params } = useApp();
  const [showCount, setShowCount] = useState(false);
  const [highlight, setHighlight] = useState<string | null>(null);
  const scope = selection.length ? rows.filter((s) => selection.includes(s.id)) : rows;
  const total = scope.reduce((n, s) => n + s.signal_count, 0);
  if (!total) {
    return (
      <section aria-label="Surface activity" className="surface-guidance">
        <NoSignals surface={scope.length === 1 ? scope[0] : undefined} selected={!!selection.length} />
      </section>
    );
  }
  const friction = (s: Surface) => (showCount ? s.friction_count : (100 * s.friction_count) / s.signal_count);
  const top = scope
    .filter((s) => s.signal_count)
    .sort((a, b) => friction(b) - friction(a) || a.id.localeCompare(b.id));
  // Keep one scale even when the strongest signal is outside the comparison.
  const lead = top[0];
  const scaleMax = rows.reduce((max, s) => (s.signal_count ? Math.max(max, friction(s)) : max), 0);
  return (
    <section
      aria-label="Surface activity"
      className="panel surface-readings"
      data-surfaces={Math.min(5, rows.filter((s) => s.signal_count).length)}
    >
      <SurfaceFlow
        rows={top}
        inks={inks}
        selected={!!selection.length}
        highlight={highlight}
        rowHighlight={rowHighlight}
        utc={params.get("tz") === "UTC"}
      />
      <div className="surface-ranking">
        <div className="between">
          <h2>{showCount ? "Friction signals" : "Friction rate"}</h2>
          <SegmentedControl
            size="sm"
            aria-label="Measure friction"
            items={[
              { value: "rate", label: "Rate" },
              { value: "count", label: "Count" },
            ]}
            value={showCount ? "count" : "rate"}
            onValueChange={(value) => setShowCount(value === "count")}
          />
        </div>
        {scope.length === 1 && (
          <p className="friction-total">
            {num(scope[0]!.friction_count)} of {num(total)} signals
          </p>
        )}
        <ul
          className="chrome-bar-list"
          aria-label={
            showCount ? "Surfaces ranked by friction signals" : "Surfaces ranked by share of friction signals"
          }
        >
          {top.map((s) => (
            <motion.li
              key={s.id}
              data-highlight={s.id === rowHighlight}
              layout="position"
              transition={{ duration: 0.24, ease: "easeOut" }}
              style={inkStyle(inks.get(s.id))}
            >
              <button
                type="button"
                title={"Open " + s.name + " friction signals"}
                onPointerEnter={(e) => {
                  if (e.pointerType === "mouse") setHighlight(s.id);
                }}
                onPointerLeave={() => setHighlight(null)}
                onFocus={() => setHighlight(s.id)}
                onBlur={() => setHighlight(null)}
                onClick={() => go("/signals", signalScope(params, "surface:" + s.slug + " type:friction"))}
              >
                <ProductIcon surface={s} />
                <span className="surface-rank-name">{s.name}</span>
                <span className="chrome-bar-list__track" aria-hidden="true">
                  <span
                    className="chrome-pill"
                    style={{ width: (scaleMax ? (100 * friction(s)) / scaleMax : 0) + "%" }}
                  />
                </span>
                <span className="chrome-bar-list__value">{showCount ? num(s.friction_count) : rate(s)}</span>
              </button>
            </motion.li>
          ))}
        </ul>
        <div className="friction-actions">
          {lead && lead.friction_count > 0 && (
            <button
              className="text-link friction-lead"
              onClick={() =>
                go("/signals", {
                  ...signalScope(params, "surface:" + lead.slug),
                  mode: lead.active_issues_count ? "clustered_issues" : "raw_signals",
                })
              }
            >
              <span>
                Review {lead.active_issues_count ? "issues" : "signals"} on {lead.name}
              </span>{" "}
              <ArrowRight />
            </button>
          )}
          {!selection.length && top.length >= 2 && (
            <button
              type="button"
              className="btn ghost quick-pair"
              aria-haspopup="dialog"
              title={"Compare " + top[0]!.name + " and " + top[1]!.name}
              onClick={() => quickCompare(top.slice(0, 2).map((item) => item.id))}
            >
              <ArrowLeftRight />
              Compare top two
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
export function Surfaces() {
  const { params, session } = useApp();
  // Reordering the same results retains keyboard focus and the current rows.
  // Never reuse them for another workspace, time range or filter.
  const range = interval(params) + "&q=" + encodeURIComponent(effectiveQuery(params));
  return <SurfacesData key={session.workspace_id + ":" + range} range={range} />;
}

const measures = [
  {
    value: "friction",
    label: "Friction",
    description: "friction",
    read: (s: Surface) => (s.signal_count ? (100 * s.friction_count) / s.signal_count : null),
    format: (n: number) => n.toFixed(1) + "%",
  },
  {
    value: "volume",
    label: "Signals",
    description: "signal volume",
    read: (s: Surface) => s.signal_count,
    format: num,
  },
  {
    value: "risk",
    label: "ARR at risk",
    description: "annual revenue at risk",
    read: (s: Surface) => s.arr_at_risk_usd,
    format: money,
  },
  {
    value: "health",
    label: "Health",
    description: "health score",
    read: (s: Surface) => (s.health_score == null ? null : Math.round(s.health_score)),
    format: num,
  },
];
function ComparisonSummary({ pair, inks }: { pair: Surface[]; inks: Map<string, string> }) {
  const [measure, setMeasure] = useState("friction");
  const current = measures.find((m) => m.value === measure)!;
  const [a, b] = pair;
  if (!a || !b) return null;
  const left = current.read(a),
    right = current.read(b);
  // The gap should match the two visible rates at the displayed precision.
  const difference =
    left == null || right == null
      ? null
      : measure === "friction"
        ? Number(left.toFixed(1)) - Number(right.toFixed(1))
        : left - right;
  const magnitude = Math.abs(difference ?? 0);
  const gap = measure === "friction" ? magnitude.toFixed(1) : current.format(magnitude);
  const unit =
    measure === "friction"
      ? " percentage " + (gap === "1.0" ? "point" : "points")
      : measure === "volume"
        ? magnitude === 1
          ? " signal"
          : " signals"
        : measure === "health"
          ? magnitude === 1
            ? " point"
            : " points"
          : "";
  const max = measure === "health" ? 100 : Math.max(1, left ?? 0, right ?? 0);
  const higher = (difference ?? 0) > 0 ? a : b;
  return (
    <section className="surface-comparison">
      <SegmentedControl
        aria-label="Compare surfaces by"
        size="sm"
        items={measures.map(({ value, label }) => ({ value, label }))}
        value={measure}
        onValueChange={setMeasure}
      />
      <div className="friction-gap">
        <p role="status" key={measure}>
          {difference == null ? (
            (left == null ? a : b).name +
            (measure === "friction"
              ? " has no signals in this period. Try a longer date range to compare friction."
              : " has no reading in this period.")
          ) : !magnitude || gap === "0.0" ? (
            "Similar " + current.description + " on both surfaces."
          ) : (
            <>
              <strong>
                {gap}
                {unit}
              </strong>
              <span>
                Higher {current.description} on {higher.name}
              </span>
            </>
          )}
        </p>
        <div>
          {pair.map((item) => {
            const value = current.read(item);
            return (
              <div key={item.id} className="friction-reading" style={inkStyle(inks.get(item.id))}>
                <span>
                  <ProductIcon surface={item} />
                  {item.name}
                </span>
                <div aria-hidden="true">
                  <i style={{ transform: "scaleX(" + (value ?? 0) / max + ")" }} />
                </div>
                <b title={value == null ? undefined : num(value)}>
                  {value == null ? "—" : current.format(value)}
                </b>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}

function SurfacesData({ range }: { range: string }) {
  const { params, go, setParams, session } = useApp(),
    [selected, setSelected] = useState<string[]>([]),
    [comparison, setComparison] = useState<string[]>([]);
  const [hoverRow, setHoverRow] = useState<string | null>(null);
  const [focusRow, setFocusRow] = useState<string | null>(null);
  const sort = params.get("sort") || params.get("surfaceSort") || "health_score:asc";
  const result = useData<Surface[]>("/v1/surfaces?" + range + "&sort=" + encodeURIComponent(sort), true);
  const diffs = useData<Mutation[]>(params.get("aiDiffs") === "0" ? null : "/v1/ai/mutations");
  const data = result.data ?? [];
  const available = selected.filter((id) => data.some((s) => s.id === id));
  const canCompare = data.length > 1;
  const pair = data.filter((s) => available.includes(s.id));
  const comparing = comparison.flatMap((id) => data.filter((s) => s.id === id));
  const inks = surfaceInks(data);
  const canManage = !session.read_only && ["owner", "product_lead"].includes(session.role);
  useEffect(() => {
    if (!result.loading && comparison.length && comparing.length !== 2) setComparison([]);
  }, [result.loading, comparing.length, comparison.length]);
  useLiveRefresh(params.get("live") === "1");
  function ordering(key: string) {
    return sort === key + ":asc"
      ? ("ascending" as const)
      : sort === key + ":desc"
        ? ("descending" as const)
        : undefined;
  }
  function header(key: string, label: string) {
    const descending = sort === key + ":asc";
    const SortIcon = descending ? ArrowUp : ArrowDown;
    const instruction = "Sort by " + label + (descending ? ", descending" : ", ascending");
    return (
      <button
        title={instruction}
        aria-description={instruction}
        onClick={() =>
          setParams({ surfaceSort: null, sort: key + (sort === key + ":asc" ? ":desc" : ":asc") })
        }
      >
        {label} <SortIcon aria-hidden="true" size={14} />
      </button>
    );
  }
  if (result.error || !data.length) {
    return (
      <>
        <PageHeading title="Surfaces" />
        {result.error ? (
          <Unavailable name="product surfaces" source={result} compact={false} />
        ) : result.loading ? (
          <>
            <div
              className="panel surface-readings"
              role="status"
              aria-label="Loading surface activity"
              aria-busy="true"
            >
              <div />
              <div />
            </div>
            <PendingRows label="Loading product surfaces" />
          </>
        ) : (
          <NoSurfaces />
        )}
      </>
    );
  }
  return (
    <>
      <PageHeading title="Surfaces" />
      <SurfaceReadings
        rowHighlight={hoverRow ?? focusRow}
        quickCompare={setComparison}
        rows={data}
        selection={available}
        inks={inks}
      />
      <div className="between surface-actions">
        <div className="surface-selection">
          <h2>
            {num(data.length)} {data.length === 1 ? "product surface" : "surfaces"}
          </h2>
          <span className="muted" role="status">
            {canCompare ? (
              available.length === 2 ? (
                <>
                  <span className="pair-names">Comparing {pair.map((s) => s.name).join(" and ")}</span>
                  <span className="pair-count">2 selected</span>
                </>
              ) : available.length ? (
                "Select one more"
              ) : (
                "Select two to compare"
              )
            ) : null}
            {result.loading && " · Sorting…"}
          </span>
        </div>
        <div className="actions">
          {!!available.length && (
            <button className="btn ghost" aria-label="Clear selection" onClick={() => setSelected([])}>
              Clear
            </button>
          )}
          {canCompare && available.length === 2 ? (
            <button
              className="btn primary"
              aria-haspopup="dialog"
              aria-label="Compare 2 of 2"
              title="Compare the two selected surfaces"
              onClick={() => setComparison(pair.map((x) => x.id))}
            >
              <ScanEye />
              Compare
            </button>
          ) : null}
          {!available.length && !effectiveQuery(params).trim() && canManage ? (
            <button className="btn" onClick={() => go("/sources", { setup: "surface" })}>
              <Plus /> Add a surface
            </button>
          ) : null}
        </div>
      </div>
      <div className="panel table-wrap surfaces-table" data-comparable={canCompare}>
        <table className="ps-table" aria-label="Product surfaces" aria-busy={result.loading}>
          <thead>
            <tr>
              <th aria-label="Select" />
              <th aria-sort={ordering("name")}>{header("name", "Surface")}</th>
              <th aria-sort={ordering("health_score")}>{header("health_score", "Health")}</th>
              <th aria-sort={ordering("signal_count")}>{header("signal_count", "Signals")}</th>
              <th>AI margin</th>
              <th title="Median and 90th percentile for the longest active bet">Time estimate</th>
              <th>Competition</th>
              <th>Alerts</th>
              <th>Owner</th>
              <th aria-sort={ordering("arr_at_risk_usd")}>{header("arr_at_risk_usd", "ARR at risk")}</th>
            </tr>
          </thead>
          <TableRows rows={data} estimate={76}>
            {(s) => {
              const selectedNow = selected.includes(s.id);
              const diff = diffs.data?.find((d) => d.target_entity_id === s.id && d.status === "proposed");
              return (
                <tr
                  key={s.id}
                  data-selected={selectedNow}
                  onPointerEnter={(e) => {
                    if (e.pointerType === "mouse") setHoverRow(s.id);
                  }}
                  onPointerLeave={() => setHoverRow(null)}
                  onFocusCapture={(e) => {
                    if (e.target.matches(":focus-visible")) setFocusRow(s.id);
                  }}
                  onBlurCapture={() => setFocusRow(null)}
                  style={inkStyle(inks.get(s.id))}
                >
                  <td>
                    {canCompare && (
                      <Checkbox
                        aria-label={"Compare " + s.name}
                        checked={selectedNow}
                        disabled={available.length === 2 && !selectedNow}
                        onCheckedChange={(v) =>
                          setSelected(v ? [...available, s.id] : available.filter((x) => x !== s.id))
                        }
                      />
                    )}
                  </td>
                  <td>
                    <button
                      className="text-link"
                      aria-haspopup="dialog"
                      onClick={() => setParams({ drawer: "surface:" + s.slug, tab: null })}
                    >
                      <ProductIcon surface={s} />
                      {s.name}
                      <ChevronRight />
                    </button>
                    {(() => {
                      const site = surfaceWebsiteBadge(s);
                      if (!site) return null;
                      return (
                        <small className="surface-table-site">
                          <Globe size={12} aria-hidden="true" />
                          {site.host}
                          {" · "}
                          {site.scanned
                            ? `${num(site.pages)} ${site.pages === 1 ? "page" : "pages"} indexed`
                            : "Not scanned"}
                        </small>
                      );
                    })()}
                    {diff && <DiffChip mutation={diff} onChange={diffs.reload} />}
                  </td>
                  <td>
                    {s.health_score != null ? (
                      <HealthGauge score={s.health_score} />
                    ) : (
                      <span className="muted">No score</span>
                    )}
                  </td>
                  <td data-field="Signals">
                    <button
                      aria-label={s.signal_count ? undefined : "0 signals for " + s.name}
                      aria-keyshortcuts={
                        s.signal_count > 0 ? "ArrowLeft ArrowRight Home End Escape" : undefined
                      }
                      aria-description={
                        s.signal_count > 0
                          ? "Use arrow keys to compare intervals. Press Enter to open signals."
                          : undefined
                      }
                      onClick={() => go("/signals", signalScope(params, "surface:" + s.slug))}
                    >
                      <span className="signal-count">{num(s.signal_count)}</span>
                      {s.signal_count > 0 && (
                        <CrossProbeSparkline
                          interactive
                          group="surfaces"
                          label={"Signals for " + s.name}
                          values={s.sparkline}
                          format={num}
                          series={2}
                        />
                      )}
                    </button>
                  </td>
                  <td data-field="AI margin">{s.ai_margin_pct == null ? "—" : percent(s.ai_margin_pct)}</td>
                  <td data-field="Time estimate" data-compact="Estimate">
                    <button
                      aria-description={"Open the bet timeline for " + s.name}
                      onClick={() => go("/bets", { q: "surface:" + s.slug, sub: "timeline" })}
                    >
                      {s.p50_days != null
                        ? s.p50_days +
                          (s.p90_days != null && s.p90_days !== s.p50_days ? "–" + s.p90_days : "") +
                          " days"
                        : "No forecast"}
                    </button>
                  </td>
                  <td data-field="Competition" data-parity={s.parity}>
                    <button
                      aria-description={"Compare competitors for " + s.name}
                      onClick={() => go("/competitors", { q: "surface:" + s.slug })}
                    >
                      <SeverityPill
                        value={
                          s.parity === "behind"
                            ? "gap_behind"
                            : s.parity === "ahead"
                              ? "moat_ahead"
                              : s.parity || "unknown"
                        }
                      >
                        {s.parity === "behind"
                          ? "Behind"
                          : s.parity === "ahead"
                            ? "Ahead"
                            : s.parity === "parity"
                              ? "Parity"
                              : "Unknown"}
                      </SeverityPill>
                    </button>
                  </td>
                  <td data-field="Alerts">
                    <button
                      aria-label={s.firing_rules_count + " rules firing for " + s.name}
                      onClick={() => go("/rules", { surfaceId: s.id, state: "firing" })}
                      className={s.firing_rules_count ? "warning" : "muted"}
                    >
                      {s.firing_rules_count}
                    </button>
                  </td>
                  <td data-field="Owner">{s.owner_name || "Unassigned"}</td>
                  <td data-field="ARR at risk">
                    <b title={"$" + num(s.arr_at_risk_usd)}>{money(s.arr_at_risk_usd)}</b>
                  </td>
                </tr>
              );
            }}
          </TableRows>
        </table>
      </div>
      {comparing.length === 2 && (
        <Dialog title="Compare surfaces" close={() => setComparison([])}>
          <ComparisonSummary pair={comparing} inks={inks} />
          <div className="surface-pair">
            {comparing.map((s) => (
              <SurfaceCard key={s.id} s={s} ink={inks.get(s.id)} onInspect={() => setComparison([])} />
            ))}
          </div>
          <button
            className="btn primary compare-signals"
            onClick={() =>
              go("/signals", {
                ...signalScope(params, "surface:(" + comparing.map((x) => x.slug).join(" OR ") + ")"),
                triage: 1,
              })
            }
          >
            Compare signals
            <ArrowRight />
          </button>
        </Dialog>
      )}
    </>
  );
}
