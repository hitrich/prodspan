"use client";
import { Button, Switch } from "@loreanai/chrome-ui";
import {
  ArrowUpRight,
  CalendarCheck2,
  CalendarDays,
  ChartNoAxesColumn,
  ChartPie,
  ChevronDown,
  Download,
  FileText,
  FileVideo,
  Flag,
  GitCommitHorizontal,
  ListChecks,
  MessageCircle,
  MessagesSquare,
  Radar,
  Rocket,
  Target,
  Telescope,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Users,
} from "lucide-react";
import { useId, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Guidance } from "../guidance";
import { api, useApp, useData } from "../shared";
import { desktop } from "../desktop";
import { answerText } from "./answer-text";
import { BriefingLaunch, type LaunchReview } from "./briefing-growth";
import { BriefingBeacon } from "./briefing-beacon";
import { usePages, useSearchTerm } from "./pages";
import {
  byName,
  CopyButton,
  Detail,
  Dialog,
  date,
  Field,
  Head,
  Load,
  type Row,
  Segments,
  Select,
  Status,
  Submit,
  type Surface,
  safePath,
  str,
  useTask,
} from "./ui";
import "./briefing.css";
import { PlanningReading } from "./planning-reading";

type Digest = {
  id: string;
  title: string;
  cadence: string;
  created_at: string;
  content_markdown: string;
  citations: Record<string, Row>;
  context_snapshot?: { surface_ids?: string[] };
  sections: {
    title: string;
    metadata?: {
      launches?: LaunchReview[];
      active_alerts?: { id: string; title: string; severity: string }[];
      ignored_competitor_changes?: number;
      ignored_competitor_names?: string[];
      forecast_calibration?: {
        sample_size: number;
        d30_sample_size: number;
        d30_met_pct: number | null;
        within_p90_pct: number | null;
        median_actual_to_estimate: number | null;
      };
    };
    items: { text: string; href: string; evidence_id: string }[];
  }[];
};
type Schedule = {
  daily: boolean;
  weekly: boolean;
  hour: number;
  weekday: number;
  channel_id?: string | null;
};
type Destination = {
  id: string;
  name: string;
  provider: string;
  enabled: boolean;
  routing_filter?: { severities?: string[]; surface_ids?: string[] };
};
const schedulePath = "/v1/briefings/schedule";
const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const formatHour = (hour: number) => String(hour).padStart(2, "0") + ":00";
export function briefingPeriod(created: string, cadence: string) {
  const day = new Date(created);
  if (cadence === "daily") return day.toISOString().slice(0, 10);
  day.setUTCHours(0, 0, 0, 0);
  day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7));
  const year = day.getUTCFullYear();
  const week = Math.ceil(((day.getTime() - Date.UTC(year, 0, 1)) / 86400000 + 1) / 7);
  return year + "-W" + String(week).padStart(2, "0");
}
function hasForecast(score: NonNullable<Digest["sections"][number]["metadata"]>["forecast_calibration"]) {
  return !!score && !!(score.sample_size || score.d30_sample_size || score.within_p90_pct != null);
}
function hasEvidence(section: Digest["sections"][number]) {
  return !!(
    section.items.length ||
    section.metadata?.launches?.length ||
    section.metadata?.active_alerts?.length ||
    section.metadata?.ignored_competitor_changes ||
    hasForecast(section.metadata?.forecast_calibration)
  );
}
const chapters = {
  Trajectory: { label: "Goals", icon: Target },
  "Top changes": { label: "Issues", icon: MessagesSquare },
  "Competitor moves": { label: "Competitors", icon: Radar },
  "Bets to reconsider": { label: "Bets", icon: Telescope },
  "Launch & distribution": { label: "Launches", icon: Rocket },
};

function BriefingContents({ sections, prefix }: { sections: Digest["sections"]; prefix: string }) {
  const reduce = useReducedMotion();
  const contents = sections.flatMap((section, index) => {
    const chapter = chapters[section.title as keyof typeof chapters];
    if (!chapter || !hasEvidence(section)) return [];
    const count = section.metadata?.launches?.length || section.items.length;
    if (!count && !hasForecast(section.metadata?.forecast_calibration)) return [];
    return [{ ...chapter, count, id: prefix + index }];
  });
  if (contents.length < 2) return null;
  return (
    <nav className="brief-contents" aria-label="Briefing sections">
      {contents.map(({ label, icon: Icon, count, id }) => (
        <button
          type="button"
          key={id}
          onClick={() => {
            const heading = document.getElementById(id);
            heading?.focus({ preventScroll: true });
            heading?.scrollIntoView({ block: "start", behavior: reduce ? "instant" : "smooth" });
          }}
        >
          <Icon size={16} aria-hidden />
          <span>{label}</span>
          {!!count && <span className="chapter-count">{count}</span>}
        </button>
      ))}
    </nav>
  );
}
const emptySections: Record<string, [string, string, string]> = {
  "Launch & distribution": ["No launch plans in this briefing.", "Plan a launch", "/launch"],
  Trajectory: [
    "No metric readings or active alerts for this period.",
    "View North Star metrics",
    "/strategy",
  ],
  "Top changes": [
    "No open issues made this briefing.",
    "Review customer signals",
    "/signals?mode=clustered_issues",
  ],
  "Competitor moves": [
    "No competitive changes met the reporting criteria.",
    "View change feed",
    "/competitors?tab=diffs",
  ],
  "Bets to reconsider": ["No bets need a follow-up in this period.", "Review strategic bets", "/bets"],
};
function summary(m: Digest["sections"][number]["metadata"]) {
  const score = m?.forecast_calibration;
  if (score && hasForecast(score))
    return [
      score.d30_met_pct == null
        ? "No 30-day outcomes measured"
        : score.d30_met_pct + "% met their 30-day targets (" + score.d30_sample_size + " measured)",
      score.within_p90_pct == null ? null : score.within_p90_pct + "% shipped within the 90% forecast",
      score.median_actual_to_estimate == null
        ? null
        : "Median duration " +
          Number(score.median_actual_to_estimate).toFixed(2) +
          "× estimate (" +
          score.sample_size +
          " shipped)",
    ]
      .filter(Boolean)
      .join(" · ");
  if (m?.ignored_competitor_changes)
    return (
      m.ignored_competitor_changes +
      " low-impact changes excluded" +
      (m.ignored_competitor_names?.length ? " · " + m.ignored_competitor_names.join(", ") : "")
    );
  return "";
}
// Archived briefings include metric titles, but no live metric roles or slugs.
function goalIcon(title: string) {
  if (/\bweekly active\b/i.test(title)) return Users;
  if (/\bretention\b/i.test(title)) return CalendarCheck2;
  if (/\bgross margin\b/i.test(title)) return ChartPie;
  if (/\bexposed arr\b/i.test(title)) return ShieldAlert;
  if (/\beval pass rate\b/i.test(title)) return ListChecks;
  if (/\bfirst export\b/i.test(title)) return FileVideo;
  return ChartNoAxesColumn;
}

// The report is an archived snapshot. Plot the recorded values even when the live KPI has since changed.
function goalReading(text: string) {
  const [actual = "", goal] = text.split(" against a target of ");
  const n = actual.trim() ? Number(actual.replace(/[,$%]/g, "")) : NaN;
  const target = goal ? Number(goal.replace(/[,$%]/g, "")) : NaN;
  return { actual, goal, n, target };
}

// Keep every target marker aligned when switching from native units to
// relative values. A zero target or a missing measurement has no ratio.
function goalScale(items: Digest["sections"][number]["items"]) {
  if (items.length < 2) return null;
  let peak = 1;
  for (const item of items) {
    const { n, target } = goalReading(storyText(item.text).split(" · ").slice(1).join(" · "));
    if (!(n >= 0 && target > 0) || !Number.isFinite(n / target)) return null;
    peak = Math.max(peak, n / target);
  }
  return peak;
}

function Trajectory({ title, text, scale }: { title: string; text: string; scale: number | null }) {
  const { actual, goal, n, target } = goalReading(text);
  const prefix = actual.startsWith("$") || /\b(arr|revenue|usd)\b/i.test(title) ? "$" : "";
  const label = (text: string) => (text.match(/^[\d,.-]+$/) ? prefix + text : text);
  const peak = scale ? target * scale : Math.max(n, target);
  const reading = scale
    ? (n / target).toLocaleString("en-US", { style: "percent", maximumFractionDigits: 1 })
    : label(actual);
  const comparable = Number.isFinite(peak) && peak > 0 && n >= 0 && target >= 0;
  const unit = actual.endsWith("%") && !goal?.endsWith("%") ? "%" : "";
  const percent = actual.endsWith("%") || goal?.endsWith("%");
  const delta = Math.abs(n - target);
  const difference = delta.toLocaleString("en-US", { maximumFractionDigits: 2 });
  const gap =
    n === target
      ? "At target"
      : delta < 0.01
        ? "Within " + (percent ? "0.01 points" : prefix + "0.01") + " of target"
        : (percent ? difference + (delta === 1 ? " point" : " points") : prefix + difference) +
          (n < target ? " below target" : " above target");
  return (
    <>
      <span className="ps-kpi">
        <b>
          <PlanningReading value={reading} />
        </b>
        {goal && (
          <small>
            {scale ? label(actual) + " / " : "Target "}
            {label(goal)}
            {unit}
          </small>
        )}
      </span>
      {comparable && (
        <>
          <span className="ps-kpi-rail" aria-hidden="true">
            <i style={{ width: (100 * n) / peak + "%" }} />
            <i
              className="ps-kpi-difference"
              data-below={n < target}
              style={{
                insetInlineStart: (100 * Math.min(n, target)) / peak + "%",
                width: (100 * delta) / peak + "%",
              }}
            />
            <i style={{ insetInlineStart: (100 * target) / peak + "%" }} />
          </span>
          <small className="ps-brief-gap">{gap}</small>
        </>
      )}
    </>
  );
}

function DigestNotes({ meta }: { meta: Digest["sections"][number]["metadata"] }) {
  const score = meta?.forecast_calibration;
  if (score && hasForecast(score)) {
    const percent = (n: number | null) => (n == null ? "—" : n + "%");
    return (
      <dl className="ps-forecast">
        <div>
          <dt>Met 30-day target</dt>
          <dd>
            {percent(score.d30_met_pct)} <small>{score.d30_sample_size} measured</small>
          </dd>
        </div>
        <div>
          <dt>Shipped within the 90% forecast</dt>
          <dd>{percent(score.within_p90_pct)}</dd>
        </div>
        <div>
          <dt>Median time vs. estimate</dt>
          <dd>
            {score.median_actual_to_estimate == null
              ? "—"
              : Number(score.median_actual_to_estimate).toFixed(2) + "×"}{" "}
            <small>{score.sample_size} shipped</small>
          </dd>
        </div>
      </dl>
    );
  }
  if (!meta?.ignored_competitor_changes) return null;
  const count = meta.ignored_competitor_changes;
  const label = count + " low-impact " + (count === 1 ? "change" : "changes") + " excluded";
  return meta.ignored_competitor_names?.length ? (
    <Detail heading={label}>
      <p>{meta.ignored_competitor_names.join(", ")}</p>
    </Detail>
  ) : (
    <small>{label}</small>
  );
}

function href(digest: Digest, item: Digest["sections"][number]["items"][number]) {
  const metric = str(digest.citations?.[item.evidence_id]?.sourceId);
  if (metric && item.href.startsWith("/overview?drawer=metric:"))
    return "/strategy?metric=" + encodeURIComponent(metric);
  return safePath(item.href) ? item.href : "";
}
function storyText(text: string) {
  return answerText(
    text.replace(/ after [a-f0-9]{7,64}\b/gi, " after a release").replace(/\bD30\b/g, "30-day"),
  );
}
// Old reports only carry formatted text. Use an exact match for the recorded
// impact line and keep unknown formats intact.
function impactLine(text: string) {
  const match = /^(\$[\d,]+(?:\.\d+)?) at risk across (\d+) accounts?( after a release)?$/.exec(text);
  if (!match) return;
  return {
    risk: Number(match[1]!.replace(/[,$]/g, "")),
    amount: match[1]!,
    accounts: Number(match[2]),
    release: !!match[3],
  };
}

type ActiveAlert = NonNullable<NonNullable<Digest["sections"][number]["metadata"]>["active_alerts"]>[number];
function BriefingAlerts({ alerts }: { alerts: ActiveAlert[] }) {
  const { go } = useApp();
  if (!alerts.length) return null;
  return (
    <div className="ps-brief-alerts">
      {alerts.map((alert) => (
        <button
          key={alert.id}
          className="ps-choice"
          onClick={() => go("/rules", { drawer: "alert:" + alert.id, tab: "alerts" })}
        >
          <Status state={alert.severity} /> {answerText(alert.title, "Review alert")}
          <ArrowUpRight aria-hidden size={14} />
        </button>
      ))}
    </div>
  );
}
function reviewFirst(
  digest: Digest,
):
  | { title: string; detail: string; label: string; path: string; severity?: string; related?: ActiveAlert[] }
  | undefined {
  const alerts = digest.sections.flatMap((s) => s.metadata?.active_alerts || []);
  const urgent = alerts.find((a) => a.severity === "critical") ?? alerts.find((a) => a.severity === "high");
  const alert = urgent || alerts[0];
  const reviewAlert = alert && {
    title: answerText(alert.title, "Check this alert"),
    detail: "",
    severity: alert.severity,
    related: alerts.filter((entry) => entry.id !== alert.id),
    label: "Review alert",
    path: "/rules?tab=alerts&drawer=alert:" + encodeURIComponent(alert.id),
  };
  if (urgent) return reviewAlert;
  const launch = digest.sections
    .flatMap((s) => s.metadata?.launches || [])
    .find((l) => l.observed && l.verdict === "product_bottleneck");
  if (launch)
    return {
      title: answerText(launch.title, "Review the launch"),
      detail: answerText(launch.warning, "Check where customers drop out before increasing spend."),
      label: "Review launch plan",
      path: "/launch?blueprintId=" + encodeURIComponent(launch.id),
    };
  for (const [section, label, action] of [
    ["Top changes", "Review issue", "Check which customers are affected and agree on a fix."],
    [
      "Bets to reconsider",
      "Check outcomes",
      "Compare the latest results with your target before funding more work.",
    ],
    ["Competitor moves", "Review change", "Check whether customers cited this change as a reason to leave."],
  ] as const) {
    const item = digest.sections.find((s) => s.title === section)?.items.find((i) => href(digest, i));
    if (!item) continue;
    const [title, impact] = storyText(item.text).split(" · ");
    const path = href(digest, item);
    return {
      title: title || section,
      detail: impact && section !== "Bets to reconsider" ? impact + ". " + action : action,
      label,
      path: path.startsWith("/bets?") && !path.includes("tab=") ? path + "&tab=verification" : path,
    };
  }
  return reviewAlert;
}

function exportBriefing(digest: Digest, format: "md" | "json") {
  const markdown = ["# " + digest.title];
  const blocks: Row[] = [];
  const title = (text: string) =>
    blocks.push({ type: "header", text: { type: "plain_text", text: text.slice(0, 150) } });
  title(digest.title);
  const line = (text: string, path = "") => {
    const url = path && !desktop ? new URL(path, location.origin).href : "";
    markdown.push("- " + text + (url ? " [Open details](" + url + ")" : ""));
    blocks.push({
      type: "section",
      text: { type: "plain_text", text: text.slice(0, 3000) },
      ...(url
        ? { accessory: { type: "button", text: { type: "plain_text", text: "Open details" }, url } }
        : {}),
    });
  };
  for (const section of digest.sections) {
    markdown.push("\n## " + section.title);
    title(section.title);
    for (const item of section.items) line(storyText(item.text), href(digest, item));
    for (const alert of section.metadata?.active_alerts ?? [])
      line(answerText(alert.title, "Review alert"), "/rules?drawer=alert:" + encodeURIComponent(alert.id));
    const meta = summary(section.metadata);
    if (meta) line(meta);
    else if (!section.items.length && !section.metadata?.active_alerts?.length) line("No changes to report.");
  }
  return format === "md" ? markdown.join("\n") : JSON.stringify({ text: digest.title, blocks }, null, 2);
}
export function Briefing() {
  const reduce = useReducedMotion();
  const headingPrefix = useId();
  const { params, setParams, ask, go, session, toast, openGuide } = useApp();
  const canEdit = !session.read_only && ["owner", "product_lead"].includes(session.role);
  const canImport = canEdit || (!session.read_only && session.role === "engineer");
  const schedule = useData<Schedule>(schedulePath);
  const [preferences, editSchedule] = useState<Schedule>();
  const cadence = params.get("cadence") === "daily" ? "daily" : "weekly";
  const [creating, show] = useState(false);
  const [toolsOpen, showTools] = useState(false);
  const [rank, setRank] = useState<"risk" | "accounts">("risk");
  const [goalMode, setGoalMode] = useState("values");
  const [generated, set] = useState<Digest>();
  const generate = useTask();
  const saveSchedule = useTask();
  const [submitted, setSubmitted] = useState<"schedule" | "generation">();
  const search = useSearchTerm(params.get("archiveQ") || "");
  const channels = useData<Destination[]>(preferences ? "/v1/alert-channels" : null);
  const eligible = channels.data?.filter(
    (c) =>
      c.enabled &&
      ["slack", "webhook"].includes(c.provider) &&
      !c.routing_filter?.surface_ids?.length &&
      !c.routing_filter?.severities?.length,
  );
  const destination = eligible?.find((d) => d.id === preferences?.channel_id);
  const unavailable = !!preferences?.channel_id && !destination;
  const active = preferences?.daily || preferences?.weekly;
  const period = params.get("period") || params.get("thread_id");
  const surface = params.get("surface");
  const slugs = surface && surface !== "all" ? surface.split(",") : [];
  const surfaces = useData<Surface[]>("/v1/surfaces");
  const ids = surfaces.data?.filter((s) => slugs.includes(s.slug)).map((s) => s.id) ?? [];
  const archiveQuery = new URLSearchParams({ cadence, limit: "20" });
  const savedId = period && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(period) ? period : null;
  if (period && !savedId) archiveQuery.set("period", period);
  if (search) archiveQuery.set("q", search);
  if (ids.length) archiveQuery.set("surface_ids", ids.join(","));
  const missingScope = slugs.length !== ids.length;
  const [generationScope, chooseScope] = useState("");
  const archive = usePages<Digest>(missingScope ? null : "/v1/briefings?" + archiveQuery);
  const saved = useData<Digest[]>(savedId ? "/v1/briefings?thread_id=" + savedId + "&limit=1" : null);
  const scoped = !!(search || slugs.length || period);
  const latest = useData<Digest>(scoped ? null : "/v1/briefings/latest?cadence=" + cadence);
  const current = savedId ? saved : missingScope ? surfaces : scoped ? archive : latest;
  const digest =
    generated && generated.id === savedId
      ? generated
      : savedId
        ? saved.data?.[0]
        : missingScope
          ? undefined
          : scoped
            ? archive.data?.[0]
            : latest.data;
  const names = byName(surfaces.data);
  const label = (d: Digest) => {
    const scope = d.context_snapshot?.surface_ids;
    const selection = scope?.length
      ? scope.map((id) => names[id] || "Selected surface").join(", ")
      : "All surfaces";
    return date(d.created_at, true) + " UTC · " + selection;
  };
  const items = Object.fromEntries(
    (archive.data ?? []).filter((v) => v.id !== latest.data?.id).map((d) => [d.id, label(d)]),
  );
  if (savedId && digest) items[digest.id] = label(digest);
  // The latest endpoint returns an unsaved preview when the archive is empty.
  const hasReport = !!digest?.sections.some(hasEvidence);
  const priority = digest && reviewFirst(digest);
  const scale = goalScale(digest?.sections.find((s) => s.title === "Trajectory")?.items ?? []);
  const issues = digest?.sections.find((s) => s.title === "Top changes")?.items ?? [];
  const impact = new Map(
    issues.map((item) => [item, impactLine(storyText(item.text).split(" · ")[1] ?? "")]),
  );
  const ranked = issues.length > 1 && issues.every((item) => !!impact.get(item));
  const peak = Math.max(0, ...issues.map((item) => impact.get(item)?.[rank] ?? 0));
  const canExport =
    !!digest && (!!digest.id || hasReport) && search === (params.get("archiveQ") || "").trim();
  const clearArchive = () => setParams({ period: null, surface: null, thread_id: null, archiveQ: null });
  const save = (format: "md" | "json") => {
    if (!digest || !canExport) return;
    try {
      const url = URL.createObjectURL(
        new Blob([exportBriefing(digest, format)], {
          type: format === "md" ? "text/markdown" : "application/json",
        }),
      );
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      const download = document.createElement("a");
      download.download = "prodspan-" + digest.cadence + "-" + digest.created_at.slice(0, 10) + "." + format;
      download.href = url;
      download.click();
      toast("Download started for " + download.download);
    } catch {
      toast("Could not prepare the download. Try again.");
    }
  };
  const closeSchedule = () => {
    if (!saveSchedule.busy) editSchedule(undefined);
  };
  const closeGeneration = () => {
    if (!generate.busy) show(false);
  };
  const selectedScope =
    generationScope === "current" && !missingScope && ids.length === 1 ? ids[0]! : generationScope;
  const scopeReady =
    !!surfaces.data &&
    !surfaces.error &&
    (!selectedScope ||
      (selectedScope === "current" ? !missingScope && !!ids.length : !!names[selectedScope]));
  return (
    <section className="ps ps-page ps-briefing" data-tools-open={toolsOpen}>
      <Head title="Product briefing">
        <button
          type="button"
          className="btn ps-brief-toggle"
          aria-expanded={toolsOpen}
          onClick={() => showTools(!toolsOpen)}
        >
          <SlidersHorizontal size={15} aria-hidden /> Tools
        </button>
        {(!!digest?.id || hasReport) && (
          <>
            <button
              className="btn"
              onClick={() => save("json")}
              disabled={!canExport}
              title="Download the briefing as a Slack Block Kit JSON file"
            >
              <Download /> Export for Slack
            </button>
            <button
              className="btn"
              onClick={() => save("md")}
              disabled={!canExport}
              title="Download the briefing as Markdown"
            >
              <Download />
              Download text
            </button>
          </>
        )}
        {canEdit && (
          <Button
            size="sm"
            finish="graphite"
            leadingIcon={<RefreshCw />}
            onClick={() => {
              chooseScope(slugs.length ? "current" : "");
              setSubmitted(undefined);
              show(true);
            }}
          >
            Generate briefing
          </Button>
        )}
      </Head>
      <div className="ps-split ps-brief-toolbar">
        <div className="ps-line">
          <Segments
            label="Briefing cadence"
            items={{ daily: "Daily", weekly: "Weekly" }}
            active={cadence}
            change={(cadence) => setParams({ cadence, period: null, thread_id: null })}
          />
          <input
            type="search"
            className="field"
            aria-label="Search briefings"
            placeholder="Search briefings"
            maxLength={240}
            value={params.get("archiveQ") || ""}
            onChange={(event) => setParams({ archiveQ: event.target.value, thread_id: null, period: null })}
          />
          <Select
            label="Briefing scope"
            value={slugs.join(",")}
            items={{
              "": "All surfaces",
              ...Object.fromEntries((surfaces.data ?? []).map((surface) => [surface.slug, surface.name])),
              ...(slugs.length > 1 || missingScope ? { [slugs.join(",")]: slugs.join(", ") } : {}),
            }}
            change={(surface) => setParams({ surface, period: null, thread_id: null })}
          />
          <Select
            label="Saved briefings"
            value={savedId || (scoped && digest ? digest.id : "")}
            items={{ "": !scoped && digest && !digest.id ? "Live preview" : "Latest briefing", ...items }}
            disabled={!scoped && !Object.keys(items).length}
            change={(period) =>
              setParams({
                period,
                thread_id: null,
                ...(period ? {} : { surface: null, archiveQ: null }),
              })
            }
          />
          {archive.more && (
            <button className="btn" disabled={archive.loadingMore} onClick={archive.loadMore}>
              {archive.loadingMore ? "Loading…" : "Load older briefings"}
            </button>
          )}
          {archive.error && current !== archive && (
            <button className="ps-link" onClick={archive.reload}>
              Retry archive
            </button>
          )}
        </div>
        {!schedule.data && !schedule.error && <div className="ps-brief-schedule" aria-hidden="true" />}
        {schedule.data && (
          <div className="ps-line ps-brief-schedule">
            <span className="ps-row ps-caption">
              <CalendarDays />
              {schedule.data[cadence]
                ? (cadence === "weekly" ? weekdays[schedule.data.weekday - 1] + "s" : "Daily") +
                  " at " +
                  formatHour(schedule.data.hour) +
                  " · Workspace time"
                : "Schedule paused"}
            </span>
            {canEdit && (
              <button
                className="btn"
                onClick={() => {
                  setSubmitted(undefined);
                  editSchedule(schedule.data);
                }}
              >
                Edit schedule
              </button>
            )}
          </div>
        )}
        {schedule.error && (
          <button className="ps-link" onClick={schedule.reload}>
            Retry schedule
          </button>
        )}
      </div>
      <Load query={current} rows={12}>
        {!digest && (
          <Guidance
            icon={FileText}
            title={missingScope ? "This surface is unavailable" : "No saved briefing matches these filters"}
            description={
              missingScope
                ? "Choose another product surface or open the latest briefing for the whole workspace."
                : "Try a different search, date or surface, or return to the latest " + cadence + " briefing."
            }
            action={
              <button className="btn" onClick={clearArchive}>
                Show latest briefing
              </button>
            }
          />
        )}
        {digest && !hasReport && !digest.id && (
          <Guidance
            helper="ember"
            title="No activity for this briefing yet"
            description={
              canImport
                ? "Add customer feedback or product events. Once there are changes to report, you’ll see a preview here before saving it to the archive."
                : session.read_only
                  ? "This workspace is read-only. Metric readings, customer issues and alerts will appear here when available."
                  : "Ask your team to import feedback or product events. This preview will show open issues, metric readings and alerts."
            }
            action={
              canImport ? (
                <button className="btn primary" onClick={() => go("/sources", { setup: "import" })}>
                  Import signals
                </button>
              ) : (
                <button className="btn" onClick={() => go("/signals")}>
                  Explore signals
                </button>
              )
            }
            secondary={
              <button className="btn" onClick={openGuide}>
                Workspace guide
              </button>
            }
          />
        )}
        {digest && (digest.id || hasReport) && (
          <article className="ps-box ps-brief ps-fade" key={digest.id}>
            <div className="ps-block ps-split ps-report-header">
              <div className="ps-line">
                <FileText />
                <strong>{digest.title}</strong>
                {!digest.id && <small className="ps-live-preview">Unsaved preview</small>}
              </div>
              <div className="ps-line">
                <time dateTime={digest.created_at} title={briefingPeriod(digest.created_at, digest.cadence)}>
                  {date(digest.created_at, true)} UTC
                </time>
                {!!digest.id && typeof window !== "undefined" && (
                  <CopyButton
                    label={desktop ? "Copy briefing" : "Copy link to this briefing"}
                    text={
                      desktop
                        ? exportBriefing(digest, "md")
                        : new URL(
                            "/briefing?" +
                              new URLSearchParams({ cadence: digest.cadence, period: digest.id }),
                            window.location.origin,
                          ).href
                    }
                  />
                )}
              </div>
            </div>
            {priority && (
              <div className="ps-block ps-brief-first" data-urgent={!!priority.severity}>
                <div className="ps-brief-lead">
                  <small>
                    <Flag size={14} aria-hidden />
                    Review first
                    {priority.severity && <Status state={priority.severity} />}
                  </small>
                  <h2>{priority.title}</h2>
                  {priority.detail && <p>{priority.detail}</p>}
                </div>
                <div className="ps-brief-actions">
                  <button className="btn primary" onClick={() => go(priority.path)}>
                    {priority.label}
                    <ArrowUpRight aria-hidden />
                  </button>
                  {priority.related && <BriefingAlerts alerts={priority.related} />}
                </div>
                <BriefingBeacon key={digest.cadence + digest.id} />
              </div>
            )}
            {hasReport && <BriefingContents sections={digest.sections} prefix={headingPrefix} />}
            {!hasReport && (
              <Guidance
                compact
                icon={FileText}
                title="There were no changes to report"
                description="This briefing reflects the day you saved it. Open Signals to check what’s changed since then."
                action={
                  <button className="btn" onClick={() => go("/signals")}>
                    Review signals
                  </button>
                }
              />
            )}
            {hasReport &&
              digest.sections.map((section, index) => (
                <section className="ps-block ps-brief-section" key={section.title}>
                  <div className="ps-split ps-section-heading">
                    <div className="ps-line">
                      <h2 tabIndex={-1} id={headingPrefix + index}>
                        {section.title === "Trajectory" ? "Progress toward goals" : section.title}
                      </h2>
                    </div>
                    {hasEvidence(section) && (
                      <button
                        className="btn ghost"
                        title="Shift-click to draft the question first"
                        onClick={(e) =>
                          ask(
                            "Which change needs our attention first in “" +
                              section.title +
                              "” for the " +
                              digest.cadence +
                              " briefing? Explain who it affects and what to do next.",
                            {
                              draft: e.shiftKey,
                              lens:
                                [
                                  "outcome_auditor",
                                  "discovery_coach",
                                  "competitive_strategist",
                                  "outcome_auditor",
                                  "gtm_launch_director",
                                ][index] || "cpo_skeptic",
                            },
                          )
                        }
                      >
                        <MessageCircle />
                        Ask expert
                      </button>
                    )}
                  </div>
                  <div className="ps-stack ps-brief-body">
                    {section.title === "Trajectory" && scale !== null && (
                      <div className="ps-line ps-impact-order">
                        <small>Compare</small>
                        <Segments
                          label="Compare goals"
                          active={goalMode}
                          items={{ values: "Values", relative: "% of target" }}
                          change={setGoalMode}
                        />
                      </div>
                    )}
                    {section.title === "Top changes" && ranked && (
                      <div className="ps-line ps-impact-order">
                        <small>Rank by</small>
                        <Segments
                          label="Rank issues by"
                          active={rank}
                          items={{ risk: "ARR at risk", accounts: "Accounts" }}
                          change={(value) => setRank(value === "accounts" ? "accounts" : "risk")}
                        />
                      </div>
                    )}
                    {section.metadata?.launches?.map((launch) => (
                      <BriefingLaunch key={launch.id} reading={launch} />
                    ))}
                    {!section.metadata?.launches && section.items.length > 0 && (
                      <div
                        className={section.title === "Trajectory" ? "ps-trajectory" : "ps-stories"}
                        data-ranking={section.title === "Top changes" && ranked ? rank : undefined}
                      >
                        {(section.title === "Top changes" && ranked
                          ? [...section.items].sort((a, b) => impact.get(b)![rank] - impact.get(a)![rank])
                          : section.items
                        ).map((item, i) => {
                          const [title = "", ...body] = storyText(item.text).split(" · ");
                          const Icon = section.title === "Trajectory" ? goalIcon(title) : null;
                          const target = href(digest, item);
                          const notes = Array.from(new Set(body));
                          const exposure = impact.get(item);
                          if (exposure) notes.shift();
                          const quoteStart = notes.findIndex((t) => /^[“"]/.test(t));
                          const quotes =
                            section.title === "Top changes" && quoteStart >= 0
                              ? notes.splice(quoteStart)
                              : [];
                          const button = (
                            <button
                              className="ps-story"
                              key={item.evidence_id || i}
                              disabled={!target}
                              onClick={() => go(target)}
                            >
                              <span className="ps-split">
                                <strong>
                                  {Icon && <Icon size={15} aria-hidden />}
                                  {title}
                                </strong>
                                {target && <ArrowUpRight aria-hidden />}
                              </span>
                              {section.title === "Trajectory" ? (
                                <Trajectory
                                  title={title}
                                  text={body.join(" · ")}
                                  scale={goalMode === "relative" ? scale : null}
                                />
                              ) : (
                                <>
                                  {exposure && (
                                    <span className="ps-issue-impact">
                                      <span>
                                        <b>{exposure.amount}</b> at risk
                                        <span>
                                          <Users size={14} aria-hidden /> {exposure.accounts}{" "}
                                          {exposure.accounts === 1 ? "account" : "accounts"}
                                        </span>
                                        {exposure.release && (
                                          <span>
                                            <GitCommitHorizontal size={15} aria-hidden /> After a release
                                          </span>
                                        )}
                                      </span>
                                      {ranked && peak > 0 && (
                                        <span aria-hidden="true">
                                          <i style={{ width: (100 * exposure[rank]) / peak + "%" }} />
                                        </span>
                                      )}
                                    </span>
                                  )}
                                  {notes.map((v, j) => (
                                    <span key={j} className={j ? "ps-quote" : ""}>
                                      {v}
                                    </span>
                                  ))}
                                </>
                              )}
                            </button>
                          );
                          if (section.title === "Trajectory") return button;
                          return (
                            <motion.div
                              key={item.evidence_id || i}
                              className="ps-brief-story"
                              layout={
                                !reduce && section.title === "Top changes" && ranked ? "position" : false
                              }
                              layoutDependency={rank}
                              transition={{ duration: 0.24, ease: [0.2, 0, 0, 1] }}
                            >
                              {ranked && exposure && (
                                <span className="brief-position" aria-hidden="true">
                                  <PlanningReading value={String(i + 1).padStart(2, "0")} />
                                </span>
                              )}
                              {button}
                              {!!quotes.length && (
                                <details>
                                  <summary>
                                    <MessagesSquare size={14} aria-hidden />
                                    {quotes.length === 1
                                      ? "Read customer comment"
                                      : "Read " + quotes.length + " customer comments"}
                                    <ChevronDown size={14} aria-hidden />
                                  </summary>
                                  {quotes.map((quote) => (
                                    <blockquote className="ps-quote" key={quote}>
                                      {quote}
                                    </blockquote>
                                  ))}
                                </details>
                              )}
                            </motion.div>
                          );
                        })}
                      </div>
                    )}
                    {!priority?.related && section.metadata?.active_alerts && (
                      <BriefingAlerts alerts={section.metadata.active_alerts} />
                    )}
                    <DigestNotes meta={section.metadata} />
                    {!hasEvidence(section) && (
                      <div className="ps-line ps-brief-next">
                        <p>{emptySections[section.title]?.[0] ?? "No changes to report this period."}</p>
                        {emptySections[section.title] && (
                          <button className="ps-link" onClick={() => go(emptySections[section.title]![2])}>
                            {emptySections[section.title]![1]}
                            <ArrowUpRight size={14} />
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </section>
              ))}
          </article>
        )}
      </Load>
      {preferences && (
        <Dialog title="Briefing schedule" close={closeSchedule} width={460}>
          <form
            className="ps-stack ps-brief-form"
            aria-busy={saveSchedule.busy}
            onSubmit={(e) => {
              e.preventDefault();
              if (unavailable) return;
              setSubmitted("schedule");
              void saveSchedule.run(async () => {
                await api(schedulePath, preferences, "PUT");
                schedule.reload();
                editSchedule(undefined);
              }, "Briefing schedule saved");
            }}
          >
            <p className="ps-notice ps-brief-preview" role="status">
              <CalendarDays aria-hidden />
              {active
                ? [
                    preferences.daily && "Daily",
                    preferences.weekly &&
                      (preferences.daily ? "weekly on " : "Weekly on ") + weekdays[preferences.weekday - 1],
                  ]
                    .filter(Boolean)
                    .join(" and ") +
                  " at " +
                  formatHour(preferences.hour) +
                  " · Workspace time"
                : "Both schedules are paused."}
            </p>
            <label className="ps-split ps-brief-cadence" data-active={preferences.daily}>
              Daily briefing
              <Switch
                checked={preferences.daily}
                disabled={saveSchedule.busy}
                onCheckedChange={(daily) => editSchedule({ ...preferences, daily })}
              />
            </label>
            <label className="ps-split ps-brief-cadence" data-active={preferences.weekly}>
              Weekly briefing
              <Switch
                checked={preferences.weekly}
                disabled={saveSchedule.busy}
                onCheckedChange={(weekly) => editSchedule({ ...preferences, weekly })}
              />
            </label>
            <div className="ps-field-grid">
              <Field label="Weekday">
                <Select
                  label="Weekday"
                  items={Object.fromEntries(weekdays.map((day, i) => [i + 1, day]))}
                  value={String(preferences.weekday)}
                  disabled={!preferences.weekly || saveSchedule.busy}
                  change={(v) => editSchedule({ ...preferences, weekday: Number(v) })}
                />
              </Field>
              <Field label="Generation hour">
                <Select
                  label="Generation hour"
                  items={Object.fromEntries(Array.from({ length: 24 }, (_, i) => [i, formatHour(i)]))}
                  value={String(preferences.hour)}
                  disabled={!active || saveSchedule.busy}
                  change={(v) => editSchedule({ ...preferences, hour: Number(v) })}
                />
              </Field>
            </div>
            <Load query={channels} rows={1}>
              <Field
                label="Delivery"
                hint="Only active Slack and webhook channels without surface or severity filters are eligible."
              >
                <Select
                  label="Delivery"
                  items={{
                    "": "Workspace archive only",
                    ...byName(eligible),
                    ...(unavailable ? { [preferences.channel_id!]: "Unavailable channel" } : {}),
                  }}
                  value={preferences.channel_id || ""}
                  disabled={saveSchedule.busy}
                  change={(id) => editSchedule({ ...preferences, channel_id: id || null })}
                />
              </Field>
              {unavailable && (
                <p role="alert" className="ps-critical">
                  This channel is no longer eligible. Select another channel or the workspace archive.
                </p>
              )}
              {active && destination && (
                <p className="ps-notice">
                  Scheduled delivery to {destination.name}.
                  {preferences.daily && " Daily reports are sent only for active alerts or verified threats."}
                </p>
              )}
              {!eligible?.length && (
                <button type="button" className="ps-link" onClick={() => go("/rules", { tab: "channels" })}>
                  Manage notification channels
                </button>
              )}
            </Load>
            {channels.error && preferences.channel_id && (
              <button
                type="button"
                className="ps-link"
                disabled={saveSchedule.busy}
                onClick={() => editSchedule({ ...preferences, channel_id: null })}
              >
                Switch to workspace archive only
              </button>
            )}
            {channels.error && !preferences.channel_id && (
              <small>Delivery is set to the workspace archive only.</small>
            )}
            {submitted === "schedule" && saveSchedule.error && (
              <p role="alert" className="ps-critical">
                {saveSchedule.error}
              </p>
            )}
            <div className="ps-btns">
              <button className="btn" type="button" disabled={saveSchedule.busy} onClick={closeSchedule}>
                Cancel
              </button>
              <Submit busy={saveSchedule.busy} disabled={unavailable}>
                Save schedule
              </Submit>
            </div>
          </form>
        </Dialog>
      )}
      {creating && (
        <Dialog title="Generate a briefing" close={closeGeneration} width={440}>
          <form
            className="ps-stack"
            onSubmit={(e) => {
              e.preventDefault();
              if (!scopeReady) return;
              setSubmitted("generation");
              const scope = selectedScope === "current" ? ids : selectedScope ? [selectedScope] : undefined;
              void generate.run(async () => {
                const item = await api<Digest>("/v1/briefings/generate", {
                  cadence,
                  surface_ids: scope,
                });
                set({ ...item, context_snapshot: scope ? { surface_ids: scope } : {} });
                setParams({ period: item.id, surface: null, thread_id: null, archiveQ: null });
                show(false);
                archive.reload();
                latest.reload();
              }, "Briefing generated");
            }}
          >
            <Load query={surfaces} rows={1}>
              <Field label="Product surface">
                <select
                  className="field"
                  name="surface"
                  value={selectedScope}
                  disabled={generate.busy}
                  onChange={(e) => chooseScope(e.target.value)}
                >
                  <option value="">All surfaces</option>
                  {slugs.length > 1 && !missingScope && (
                    <option value="current">{ids.map((id) => names[id]).join(", ")}</option>
                  )}
                  {!scopeReady && (
                    <option value={selectedScope} disabled>
                      Choose a surface
                    </option>
                  )}
                  {Object.entries(names).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </Field>
              {!scopeReady && (
                <p className="ps-critical" role="alert">
                  The current selection is unavailable. Choose a new scope.
                </p>
              )}
            </Load>
            <p className="ps-muted">This saves a new {cadence} briefing in the workspace archive.</p>
            {submitted === "generation" && generate.error && (
              <p role="alert" className="ps-critical">
                {generate.error}
              </p>
            )}
            <div className="ps-btns">
              <button className="btn" type="button" disabled={generate.busy} onClick={closeGeneration}>
                Cancel
              </button>
              <Submit busy={generate.busy} disabled={!scopeReady}>
                Generate briefing
              </Submit>
            </div>
          </form>
        </Dialog>
      )}
    </section>
  );
}
