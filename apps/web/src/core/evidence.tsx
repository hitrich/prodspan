"use client";
import { Button, Checkbox, KeyHint, SeverityPill, Spinner } from "@prodspan/ui";
import {
  ArrowLeft,
  ArrowRight,
  Banknote,
  BookOpenCheck,
  Boxes,
  ChartNoAxesColumn,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Clipboard,
  Clock3,
  ExternalLink,
  FileText,
  Flag,
  FlaskConical,
  Gauge,
  GitBranch,
  GitPullRequest,
  GripVertical,
  Layers,
  ListTree,
  LockKeyhole,
  Maximize2,
  MessageSquare,
  PanelRight,
  RadioTower,
  RotateCcw,
  Search,
  Split,
  TrendingUp,
  UsersRound,
  X,
} from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import {
  type CSSProperties,
  type FormEvent,
  type PointerEvent,
  type ReactNode,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { desktop } from "../desktop";
import { Guidance } from "../guidance";
import { type Insight, useInsight } from "../helpers/insights";
import { answerText } from "../product/answer-text";
import { DiffChip, type Mutation } from "../product/inbox";
import { Playbook, PlaybookContent, usePlaybook } from "../product/playbook";
import { human, Segments } from "../product/ui";
import { api, Dialog, money, num, refreshData, State, useApp, useData, useMedia } from "../shared";
import type { Connector } from "./connector-model";
import { CountAxis, countScale, seriesLabel, TimeAxis } from "./histogram";
import { IntervalRuler, probeStyle } from "./interval-ruler";
import { Lineage, SurfaceEconomics } from "./lineage";
import type { Bucket, Evidence, Issue, Signal, Surface } from "./models";
import { SurfaceCard } from "./overview";
import { issueAction, sourceLabel } from "./review-guidance";
import { timestamp } from "./signals";
import { detectedOriginForSurface } from "./surface-website";
import { SurfaceWebsitePanel } from "./surface-website-panel";
import { Calibration, TracePanel } from "./traces";
import { allowLetters, epoch, expandedIssue, interval, quoteValue, returnLocation } from "./url";

type Entry = Record<string, unknown>;
const millis = (raw: unknown) => Date.parse(timestamp(String(raw)));
const dateFormatter = (timeZone?: string) =>
  new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone,
  });
const utcDate = dateFormatter("UTC");
const localDate = dateFormatter();
const date = (raw: unknown) => {
  const value = typeof raw === "number" ? raw : millis(raw);
  if (!raw || !Number.isFinite(value)) return "";
  const utc = typeof window === "undefined" || new URLSearchParams(location.search).get("tz") === "UTC";
  return utc ? utcDate.format(value) + " UTC" : localDate.format(value);
};
const clean = (value: unknown) =>
  value == null || value === ""
    ? "—"
    : typeof value === "object"
      ? JSON.stringify(value, null, 2)
      : String(value);

function EvidenceState({
  kind,
  error,
  status,
  retry,
  full,
}: {
  kind: "issue" | "signal" | "surface";
  error: string | null;
  status?: number;
  retry: () => void;
  full?: boolean;
}) {
  const { setParams, params, go } = useApp();
  if (!error)
    return (
      <State>
        <Spinner label={"Loading " + kind} />
      </State>
    );
  const forbidden = status === 403;
  const unavailable = status === 404 || forbidden;
  const leave = (
    <button
      className="btn"
      onClick={() =>
        full ? go(returnLocation(params.get("returnTo"))) : setParams({ drawer: null, tab: null })
      }
    >
      {full ? "Return to results" : "Close inspector"}
    </button>
  );
  return (
    <Guidance
      compact
      error
      icon={forbidden ? LockKeyhole : FileText}
      title={unavailable ? "This " + kind + " is unavailable" : "Couldn’t load the " + kind}
      description={
        forbidden
          ? "Ask your workspace owner for access, then reopen this link."
          : unavailable
            ? "Check that you’re in the right workspace. The record may have been removed."
            : "Check your connection and try again. Your filters are still in place."
      }
      action={
        unavailable ? (
          leave
        ) : (
          <button className="btn" onClick={retry}>
            <RotateCcw /> Try again
          </button>
        )
      }
      secondary={!unavailable && leave}
    />
  );
}

function EvidenceSearch({
  label,
  placeholder,
  value,
  onChange,
  count,
  total,
}: {
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
  count: number;
  total: number;
}) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="evidence-search">
      <Search size={14} aria-hidden="true" />
      <input
        ref={input}
        type="search"
        className="field"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape" && value) {
            e.preventDefault();
            e.stopPropagation();
            onChange("");
          }
        }}
      />
      {value && (
        <button
          type="button"
          className="icon-btn"
          aria-label="Clear search"
          onClick={() => {
            onChange("");
            input.current?.focus();
          }}
        >
          <X />
        </button>
      )}
      <small role="status" aria-live="polite">
        {count} / {total}
      </small>
    </div>
  );
}
function includesFilter(query: string, ...values: unknown[]) {
  return (
    !query.trim() ||
    values.some((v) => v != null && clean(v).toLowerCase().includes(query.trim().toLowerCase()))
  );
}

// Highlight the reading copy only. Never reinsert raw markup or hidden identifiers.
function markedText(text: string, search: string) {
  const term = search.trim();
  if (!term || term.length > text.length || term.length > 1024) return text;
  const literal = term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return text
    .split(new RegExp("(" + literal + ")", "iu"))
    .map((part, index) => (index % 2 ? <mark key={index}>{part}</mark> : part));
}

const acronyms = new Set(["ai", "api", "arr", "cogs", "id", "ost", "pr", "sha", "sso", "url", "usd", "uuid"]);
function attributeLabel(key: string) {
  return key
    .split("_")
    .map((word, index) => {
      if (acronyms.has(word)) return word.toUpperCase();
      return index ? word : word.charAt(0).toUpperCase() + word.slice(1);
    })
    .join(" ");
}

function Table({ record, searchable = false }: { record: Entry; searchable?: boolean }) {
  const [search, setSearch] = useState("");
  const entries = Object.entries(record);
  const visible = entries.filter(([k, v]) => includesFilter(search, k, k.replaceAll("_", " "), v));
  return (
    <>
      {searchable && entries.length > 0 && (
        <EvidenceSearch
          label="Search attributes"
          placeholder="Find a field or value…"
          value={search}
          onChange={setSearch}
          count={visible.length}
          total={entries.length}
        />
      )}
      {!visible.length && (
        <p className="muted">
          {entries.length ? "No attributes match this search." : "No attributes available."}
        </p>
      )}
      <dl className="properties">
        {visible.map(([k, v]) => (
          <div key={k}>
            <dt title={k}>{markedText(attributeLabel(k), search)}</dt>
            <dd
              data-code={
                v != null && (typeof v === "object" || /(^|_)(id|sha|url|uuid|fingerprint)$/.test(k))
              }
            >
              {markedText(clean(v), search)}
            </dd>
          </div>
        ))}
      </dl>
    </>
  );
}
function External({ url, children }: { url: unknown; children: ReactNode }) {
  if (typeof url !== "string" || !/^https?:\/\//i.test(url)) return null;
  return (
    <a className="text-link" href={url} target="_blank" rel="noopener noreferrer nofollow">
      {children}
      <ExternalLink />
    </a>
  );
}
function TechnicalDetails({ record, label = "Technical details" }: { record: Entry; label?: string }) {
  return (
    <details className="inspection-details">
      <summary>{label}</summary>
      <Table record={record} searchable />
    </details>
  );
}

function accountName(account: unknown, fallback = "Customer") {
  const value = String(account ?? "");
  return /^[0-9a-f-]{32,}$/i.test(value) ? fallback : answerText(value, fallback);
}

function SignalPanel({ id, openIssue }: { id: string; openIssue: (id: string) => void }) {
  const { go } = useApp();
  const data = useData<Signal>("/v1/signals/" + encodeURIComponent(id));
  useInsight(
    !data.error && data.data?.trace_id && ["critical", "high"].includes(data.data.severity)
      ? {
          id: "signal-trace",
          helper: "scout",
          priority: 2,
          drawer: true,
          message: "I can help find the step that failed.",
          question: "What does this report tell us about the failure? What should I check next?",
        }
      : null,
  );
  if (!data.data)
    return <EvidenceState kind="signal" error={data.error} status={data.status} retry={data.reload} />;
  const s = data.data;
  return (
    <div className="stack signal-inspector">
      <SeverityPill value={s.severity} />
      <h2>{answerText(s.title, seriesLabel(s.signal_type))}</h2>
      <dl className="signal-facts">
        {(
          [
            [Clock3, "Reported", date(s.timestamp)],
            [RadioTower, "Source", sourceLabel(s.source)],
            [Layers, "Surface", s.surface_slug && sourceLabel(s.surface_slug)],
            [UsersRound, "Account", s.account_name],
            [GitBranch, "Release", s.release_version],
            [Gauge, "Latency", Number(s.latency_ms) > 0 ? num(s.latency_ms) + " ms" : null],
          ] as const
        ).map(
          ([Icon, label, value]) =>
            value && (
              <div key={label}>
                <dt>
                  <Icon aria-hidden size={14} />
                  {label}
                </dt>
                <dd>{value}</dd>
              </div>
            ),
        )}
      </dl>
      {answerText(s.body || s.summary) && answerText(s.body || s.summary) !== answerText(s.title) && (
        <blockquote>{answerText(s.body || s.summary)}</blockquote>
      )}
      {!s.issue_id && <p>No issue is linked yet. Check for similar reports before grouping this one.</p>}
      <div className="actions wrap">
        {s.issue_id && (
          <button className="btn primary" onClick={() => openIssue(s.issue_id!)}>
            Open issue
            <ArrowRight />
          </button>
        )}
        {!s.issue_id && s.surface_slug && (
          <button
            className="btn primary"
            onClick={() =>
              go("/signals", { mode: "clustered_issues", q: "surface:" + quoteValue(s.surface_slug) })
            }
          >
            Find similar issues <ArrowRight />
          </button>
        )}
        {s.trace_id && (
          <button
            className="btn"
            onClick={() =>
              go("/signals", { q: "trace:" + quoteValue(s.trace_id ?? ""), mode: "raw_signals" })
            }
          >
            See related activity
          </button>
        )}
        <External url={s.attributes?.replay_url ?? s.attributes?.["session.replay_url"]}>
          Open replay
        </External>
      </div>
      <TechnicalDetails record={s} />
    </div>
  );
}
function SurfacePanel({ slug, openIssue }: { slug: string; openIssue: (id: string) => void }) {
  const formula = useRef<HTMLDetailsElement>(null);
  const { go, params, session } = useApp(),
    surfaces = useData<Surface[]>("/v1/surfaces?" + interval(params));
  const connectors = useData<Connector[]>(session.role !== "viewer" ? "/v1/connectors" : null);
  const id = surfaces.data?.find((s) => s.slug === slug || s.id === slug)?.id;
  const result = useData<
    Surface & {
      issues: Issue[];
      bets: {
        id: string;
        title: string;
        status: string;
        duration_p50_days: number;
        duration_p90_days: number;
      }[];
    }
  >(id ? "/v1/surfaces/" + id + "?" + interval(params) : null);
  const s = result.data;
  const detectedOrigin = s
    ? detectedOriginForSurface(connectors.data, s.slug, surfaces.data?.length ?? 1)
    : null;
  useInsight(
    !result.error && s?.is_ai_powered && s.ai_margin_pct != null
      ? {
          id: "surface-margin",
          helper: "pico",
          priority: s.ai_margin_pct < 0 ? 3 : 1,
          drawer: true,
          message:
            s.ai_margin_pct < 0
              ? "Margin is negative here. Let’s find the biggest cost driver."
              : "I can check what each AI request costs against revenue.",
          question:
            "Break down AI gross margin on this surface. Which cost driver matters most, and what would cheaper inference change? Label any assumptions.",
        }
      : null,
  );
  if (!s)
    return (
      <EvidenceState
        kind="surface"
        error={surfaces.error ?? result.error ?? (surfaces.data && !id ? "Surface not found" : null)}
        status={surfaces.status ?? result.status ?? (surfaces.data && !id ? 404 : undefined)}
        retry={id ? result.reload : surfaces.reload}
      />
    );
  return (
    <div className="stack surface-inspector">
      <SurfaceCard
        s={s}
        onInspect={() => {
          if (formula.current) {
            formula.current.open = !formula.current.open;
            formula.current.scrollIntoView({ block: "nearest" });
          }
        }}
      />
      <details className="surface-formula" ref={formula}>
        <summary>
          How health is scored <ChevronDown size={14} />
        </summary>
        <dl>
          {(s.is_ai_powered
            ? [
                ["Friction", 30],
                ["Reliability", 25],
                ["AI quality", 25],
                ["Competitive position", 20],
              ]
            : [
                ["Friction", 40],
                ["Reliability", 33],
                ["Competitive position", 27],
              ]
          ).map(([name, weight]) => (
            <div key={name}>
              <dt>{name}</dt>
              <dd>
                <span aria-hidden="true">
                  <i style={{ width: weight + "%" }} />
                </span>
                {weight}%
              </dd>
            </div>
          ))}
        </dl>
      </details>
      <div className="between">
        <span>Owner · {s.owner_name || "Unassigned"}</span>
        <button className="text-link" onClick={() => go("/competitors", { q: "surface:" + s.slug })}>
          Competitive position · {s.parity ? human(s.parity) : "Unknown"}
          <ArrowRight />
        </button>
      </div>
      <SurfaceWebsitePanel
        surface={s}
        detectedOrigin={detectedOrigin}
        onUpdated={() => {
          result.reload();
          surfaces.reload();
          void refreshData();
        }}
      />
      <h3>Active issues</h3>
      {s.issues.length ? (
        s.issues.map((i) => (
          <button key={i.id} className="evidence-item between" onClick={() => openIssue(i.id)}>
            <span>
              <strong>{answerText(i.title, "Open issue")}</strong>
              <small>
                {num(i.unique_accounts_count)} {i.unique_accounts_count === 1 ? "account" : "accounts"} ·{" "}
                {money(i.arr_at_risk_usd)} at risk per year
              </small>
            </span>
            <SeverityPill value={i.severity} />
          </button>
        ))
      ) : (
        <div className="between">
          <p className="muted">No active issues.</p>
          <button
            className="text-link"
            onClick={() => go("/signals", { mode: "raw_signals", q: "surface:" + quoteValue(s.slug) })}
          >
            Inspect signals <ArrowRight />
          </button>
        </div>
      )}
      <details className="inspection-details">
        <summary>Performance and delivery estimates</summary>
        <dl className="properties">
          <div>
            <dt>Signals</dt>
            <dd>{num(s.signal_count)}</dd>
          </div>
          <div>
            <dt>Signals showing friction</dt>
            <dd>{num(s.friction_count)}</dd>
          </div>
          {s.signal_count > 0 && s.p95_latency_ms > 0 && (
            <div>
              <dt>95% of requests finished within</dt>
              <dd>{num(Math.round(s.p95_latency_ms))} ms</dd>
            </div>
          )}
          {s.signal_count > 0 && s.cls_p75 > 0 && (
            <div>
              <dt>Layout shift, 75th percentile</dt>
              <dd>{Number(s.cls_p75).toFixed(3)}</dd>
            </div>
          )}
          {s.eval_pass_rate != null && (
            <div>
              <dt>AI checks passed</dt>
              <dd>{num(s.eval_pass_rate)}%</dd>
            </div>
          )}
          {s.ai_margin_pct != null && (
            <div>
              <dt>AI gross margin</dt>
              <dd>{num(s.ai_margin_pct)}%</dd>
            </div>
          )}
          {s.p50_days != null && (
            <div>
              <dt>Longest bet, median duration</dt>
              <dd>{s.p50_days} days</dd>
            </div>
          )}
          {s.p90_days != null && (
            <div>
              <dt>Longest bet, 90th percentile</dt>
              <dd>{s.p90_days} days</dd>
            </div>
          )}
        </dl>
      </details>
      {s.is_ai_powered && <SurfaceEconomics key={s.id} surface={s} />}
      <h3>Strategic bets</h3>
      {s.bets.length ? (
        s.bets.map((b) => (
          <button
            className="evidence-item between"
            key={b.id}
            onClick={() => go("/bets", { betId: b.id, drawer: "bet:" + b.id })}
          >
            <span>{answerText(b.title, "View bet")}</span>
            <span className="muted">
              {b.duration_p50_days && b.duration_p90_days
                ? b.duration_p50_days + "–" + b.duration_p90_days + " days"
                : human(b.status)}
            </span>
          </button>
        ))
      ) : (
        <div className="between">
          <p className="muted">No bets linked to this surface.</p>
          <button className="text-link" onClick={() => go("/bets")}>
            Browse bets <ArrowRight />
          </button>
        </div>
      )}
      <Playbook entityType="product_surface" entityId={s.id} />
    </div>
  );
}
function Release({ data }: { data: Evidence }) {
  const r = data.release;
  if (!r) return <p className="muted">No linked release.</p>;
  return (
    <div className="release">
      <p>{answerText(r.title, "Linked release")}</p>
      <div className="row wrap">
        {!!r.pr_number && (
          <code>
            <GitPullRequest />
            PR #{String(r.pr_number)}
          </code>
        )}
        <External url={r.pr_url}>View pull request</External>
      </div>
    </div>
  );
}

function RecentOccurrence({ issue }: { issue: Issue }) {
  const { params, setParams } = useApp();
  const range = interval(params);
  const last = millis(issue.last_seen_at);
  if (!Number.isFinite(last) || (epoch(range.get("from")) <= last && epoch(range.get("to")) > last))
    return null;
  const end = Math.min(Date.now(), last + 3600000);
  return (
    <button
      className="text-link"
      title={date(issue.last_seen_at)}
      onClick={() => setParams({ from: end - 86400000, to: end, live: 0 })}
    >
      Show last occurrence <ArrowRight />
    </button>
  );
}

function Trigger({ issue }: { issue: Issue }) {
  const { params } = useApp();
  const data = useData<Bucket[]>(
    "/v1/signals/histogram?" + interval(params) + "&q=issue:" + encodeURIComponent(issue.id),
  );
  const [cursor, inspect] = useState<number | null>(null);
  const probeInput = useRef<HTMLInputElement>(null);
  const ink = useId();
  const { peak, scale, total, points } = useMemo(() => {
    const rows = data.data ?? [];
    const peak = Math.max(0, ...rows.map((b) => b.count));
    const scale = countScale(peak);
    const total = rows.reduce((sum, b) => sum + b.count, 0);
    const points = rows
      .map(({ count }, i) => ((i + 0.5) * 100) / rows.length + "," + (100 - (count * 100) / scale.max))
      .join(" ");
    return { peak, scale, total, points };
  }, [data.data]);
  const series = data.data ?? [];
  const point = cursor === null ? null : series[cursor];
  const start = millis(series[0]?.timestamp);
  const end = epoch(params.get("to"));
  const step = series[1] ? millis(series[1].timestamp) - start : end - start;
  const tz = params.get("tz") === "UTC" ? "UTC" : undefined;
  function sample(event: PointerEvent<HTMLDivElement>) {
    if (!event.isPrimary) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const bin = Math.floor(((event.clientX - rect.left) * series.length) / rect.width);
    inspect(Math.max(0, Math.min(series.length - 1, bin)));
  }
  return (
    <figure className="trigger-graph" aria-busy={data.loading}>
      {data.error ? (
        <button className="text-link" onClick={data.reload}>
          Couldn’t load signal volume. Retry
        </button>
      ) : !total ? (
        <div className="between">
          <p className="muted">{data.loading ? "Loading signal volume…" : "No signals in this window."}</p>
          {!data.loading && <RecentOccurrence issue={issue} />}
        </div>
      ) : (
        <>
          <figcaption className="between wrap">
            <span>
              <strong>{num(total)}</strong> signals in this window
            </span>
            {point ? (
              <span>
                {date(point.timestamp)} · <strong>{num(point.count)}</strong>
              </span>
            ) : (
              <button
                className="trigger-peak"
                aria-label={"Inspect peak " + num(peak) + " reports"}
                onClick={() => {
                  probeInput.current?.focus({ preventScroll: true });
                  inspect(series.findIndex((bin) => bin.count === peak));
                }}
              >
                <TrendingUp size={14} aria-hidden /> Peak <strong>{num(peak)}</strong>
              </button>
            )}
          </figcaption>
          <div
            className="volume-grid"
            style={probeStyle(cursor, series.length)}
            onPointerDown={(event) => {
              probeInput.current?.focus({ preventScroll: true });
              sample(event);
            }}
            onPointerMove={sample}
            onPointerLeave={(event) => {
              if (!event.currentTarget.matches(":focus-within")) inspect(null);
            }}
          >
            <CountAxis {...scale} />
            <svg
              className="volume-series"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id={ink} x1="0" x2="0" y1="0" y2="1">
                  <stop offset="0" stopColor="currentColor" stopOpacity="0.19" />
                  <stop offset="1" stopColor="currentColor" stopOpacity="0" />
                </linearGradient>
              </defs>
              <polygon
                points={50 / series.length + ",100 " + points + " " + (100 - 50 / series.length) + ",100"}
                fill={"url(#" + ink + ")"}
              />
              <polyline
                points={points}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinejoin="round"
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            <IntervalRuler count={series.length} />
            {point && cursor !== null && (
              <i className="volume-guide">
                <i style={{ bottom: (point.count * 100) / scale.max + "%" }} />
              </i>
            )}
            <input
              ref={probeInput}
              type="range"
              aria-label="Inspect signal volume"
              className="volume-input"
              min={0}
              max={series.length - 1}
              value={cursor ?? 0}
              aria-valuetext={
                date((point ?? data.data?.[0])?.timestamp) +
                ", " +
                num(point?.count ?? series[0]?.count ?? 0) +
                " signals"
              }
              onFocus={() => inspect(cursor ?? 0)}
              onBlur={() => inspect(null)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  inspect(null);
                }
              }}
              onChange={(event) => inspect(event.currentTarget.valueAsNumber)}
            />
          </div>
          <TimeAxis start={start} end={Math.min(start + series.length * step, end)} tz={tz} />
        </>
      )}
    </figure>
  );
}

type QuoteAccount = {
  name: string;
  count: number;
  times: number[];
};
type AccountReader = {
  accounts: Map<string, QuoteAccount>;
  active: string;
  choose: (id: string) => void;
};

// Draw only the quotes behind the account buttons. Each thread has the same
// width at both ends, including when several sources reach the same account.
function QuoteFlow({
  quotes,
  reader,
  bySource,
}: {
  quotes: Entry[];
  reader: AccountReader;
  bySource: (source: string) => void;
}) {
  const [hovered, preview] = useState<{ side: "account" | "source"; key: string }>();
  const accounts = [...reader.accounts].sort((a, b) => b[1].count - a[1].count).slice(0, 4);
  if (accounts.length < 2) return null;
  const sources = new Map<string, number[]>();
  for (const quote of quotes) {
    const dest = accounts.findIndex(([key]) => key === String(quote.account_id));
    if (dest < 0) continue;
    const source = sourceLabel(quote.source);
    const counts = sources.get(source) ?? accounts.map(() => 0);
    counts[dest] = counts[dest]! + 1;
    sources.set(source, counts);
  }
  const sum = (ns: number[]) => ns.reduce((total, n) => total + n, 0);
  const ranked = [...sources].sort((a, b) => sum(b[1]) - sum(a[1]));
  const groups =
    ranked.length <= 4
      ? ranked
      : [
          ...ranked.slice(0, 3),
          [null, accounts.map((_, j) => sum(ranked.slice(3).map(([, ns]) => ns[j]!)))] as const,
        ];
  const height = Math.max(groups.length, accounts.length) * 29;
  const unit = Math.min(
    8,
    (height / accounts.length - 12) / accounts[0]![1].count,
    (height / groups.length - 12) / Math.max(...groups.map(([, counts]) => sum(counts))),
  );
  const target = accounts.map(([, a], i) => (height * (i + 0.5)) / accounts.length - (unit * a.count) / 2);
  const focused = hovered?.side === "account" ? hovered.key : hovered ? "" : reader.active;
  const threads = groups.flatMap(([source, counts], i) => {
    let origin = (height * (i + 0.5)) / groups.length - (unit * sum(counts)) / 2;
    return counts.map((count, j) => {
      if (!count) return null;
      const width = count * unit;
      const y = origin,
        end = target[j]!;
      origin += width;
      target[j] = end + width;
      const key = accounts[j]![0];
      const dim = hovered?.side === "source" ? hovered.key !== source : !!focused && key !== focused;
      // For small samples show one strand per quote. Collapse large samples
      // into proportional ribbons when the gaps would be smaller than a pixel.
      const pieces = unit >= 2.5 ? count : 1;
      const thickness = width / pieces;
      return (
        <g key={i + "-" + j} data-dim={dim} data-account={j}>
          {Array.from({ length: pieces }, (_, part) => {
            const a = y + thickness * (part + 0.5),
              b = end + thickness * (part + 0.5);
            return (
              <path
                key={part}
                fill="none"
                stroke="currentColor"
                strokeWidth={thickness * 0.64}
                strokeLinecap="round"
                d={`M2,${a} C54,${a} 46,${b} 98,${b}`}
              />
            );
          })}
          {hovered && !dim && (
            <path
              className="quote-flight"
              fill="none"
              stroke="currentColor"
              pathLength={100}
              d={`M2,${y + width / 2} C54,${y + width / 2} 46,${end + width / 2} 98,${end + width / 2}`}
            />
          )}
        </g>
      );
    });
  });
  return (
    <figure className="quote-flow" aria-label="Customer quotes by source and account">
      <figcaption>
        {reader.accounts.size > accounts.length ? "Quotes from the top four accounts" : "Customer quotes"}
      </figcaption>
      <div className="quote-streams" style={{ height }}>
        <div>
          {groups.map(([source, counts]) =>
            source ? (
              <button
                key={source}
                type="button"
                aria-label={"Show quotes from " + source}
                title={source + " · " + num(sum(counts))}
                onPointerEnter={() => preview({ side: "source", key: source })}
                onPointerLeave={() => preview(undefined)}
                onFocus={() => preview({ side: "source", key: source })}
                onBlur={() => preview(undefined)}
                onClick={() => {
                  preview(undefined);
                  bySource(source);
                }}
              >
                <span>{source}</span>
              </button>
            ) : (
              <span key={source ?? "remaining"}>{source === null ? "Other" : "Unknown"}</span>
            ),
          )}
        </div>
        <svg viewBox={"0 0 100 " + height} preserveAspectRatio="none" aria-hidden="true">
          {threads}
        </svg>
        <div>
          {accounts.map(([key, account], index) => (
            <button
              type="button"
              data-account={index}
              key={key}
              aria-label={
                account.name + " " + num(account.count) + (account.count === 1 ? " quote" : " quotes")
              }
              aria-description="Filter reports by account"
              title={account.name + " · " + num(account.count)}
              onPointerEnter={() => preview({ side: "account", key })}
              onPointerLeave={() => preview(undefined)}
              onFocus={() => preview({ side: "account", key })}
              onBlur={() => preview(undefined)}
              onClick={() => {
                preview(undefined);
                reader.choose(key);
              }}
            >
              <span>{account.name}</span> <b>{num(account.count)}</b>
            </button>
          ))}
        </div>
      </div>
    </figure>
  );
}

// Keep every report in the same time window. Miniatures use a shared vertical scale.
function QuoteAccounts({ reader }: { reader: AccountReader }) {
  const { accounts, active, choose } = reader;
  const ordered = [...accounts].sort((a, b) => b[1].count - a[1].count);
  const times = ordered.flatMap(([, item]) => item.times);
  const min = Math.min(...times);
  const max = Math.max(...times);
  const steps = 12;
  const groups = ordered.map(([id, { count, name, times }]) => {
    const bins = Array.from({ length: steps }, () => 0);
    if (max > min)
      for (const time of times) {
        const slot = Math.min(steps - 1, Math.floor(((time - min) * steps) / (max - min)));
        bins[slot] = (bins[slot] ?? 0) + 1;
      }
    return { id, name, count, bins };
  });
  const peak = Math.max(1, ...groups.flatMap((group) => group.bins));
  const selected = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const current = selected.current;
    const box = current?.parentElement;
    if (!current || !box) return;
    const right = current.offsetLeft + current.offsetWidth - box.clientWidth;
    if (right > box.scrollLeft) box.scrollLeft = right;
    if (current.offsetLeft < box.scrollLeft) box.scrollLeft = current.offsetLeft;
  }, [active]);
  if (!groups.length) return null;
  return (
    <div className="quote-accounts" role="group" aria-label="Filter customer quotes by account">
      <button
        type="button"
        ref={active ? undefined : selected}
        aria-pressed={!active}
        aria-label="All accounts"
        onClick={() => choose("")}
      >
        <UsersRound size={15} aria-hidden />
        <span>
          All<span> accounts</span>
        </span>
      </button>
      {groups.map(({ id, name, count, bins }) => (
        <button
          key={id}
          type="button"
          ref={active === id ? selected : undefined}
          aria-pressed={active === id}
          aria-label={name + ", " + num(count) + (count === 1 ? " quote" : " quotes")}
          onClick={() => choose(active === id ? "" : id)}
          title={name + (max > min ? " · Quotes over time, " + date(min) + " – " + date(max) : "")}
        >
          {max > min && (
            <span className="quote-bins" aria-hidden>
              {bins.map((n, index) => (
                <i key={index} style={{ height: n ? (100 * n) / peak + "%" : undefined }} data-empty={!n} />
              ))}
            </span>
          )}
          <span>{name}</span> <b>{num(count)}</b>
        </button>
      ))}
    </div>
  );
}

function Accounts({
  issue,
  reader,
  heading = false,
}: {
  issue: Issue;
  reader: AccountReader;
  heading?: boolean;
}) {
  const [metric, setMetric] = useState("arr_usd");
  const [expanded, setExpanded] = useState(false);
  const accounts = Object.entries(issue.affected_accounts_map ?? {});
  if (!accounts.length) return null;
  const hasCounts = accounts.some(([, entry]) => Number(entry.signal_count) > 0);
  const activity = hasCounts && metric === "signal_count";
  const key = activity ? "signal_count" : "arr_usd";
  const ranked = accounts
    .map(([id, entry], index) => ({
      id,
      name: accountName(id, "Account " + (index + 1)),
      value: entry[key],
    }))
    .sort((a, b) => (Number(b.value) || 0) - (Number(a.value) || 0));
  const max = Math.max(1, Number(ranked[0]?.value) || 0);
  return (
    <section className="impact-breakdown">
      <div className="between wrap">
        {heading && <strong>Affected accounts</strong>}
        {hasCounts && (
          <Segments
            label="Rank affected accounts by"
            items={{ arr_usd: "Annual revenue", signal_count: "Signals" }}
            active={key}
            change={setMetric}
          />
        )}
      </div>
      <ul
        className="account-impact"
        aria-label={
          activity
            ? "Most signals by affected account"
            : "Highest annual recurring revenue by affected account"
        }
      >
        {(expanded ? ranked : ranked.slice(0, 6)).map(({ id, name, value }) => {
          const account = reader.accounts.get(id);
          return (
            <li key={id} data-reading={id === reader.active}>
              {account ? (
                <button
                  type="button"
                  className="account-quotes"
                  title={
                    "Read " +
                    num(account.count) +
                    (account.count === 1 ? " quote" : " quotes") +
                    " from " +
                    account.name
                  }
                  aria-label={"Read quotes from " + account.name}
                  onClick={() => reader.choose(id)}
                >
                  <span>{account.name}</span>
                  <MessageSquare size={12} aria-hidden />
                </button>
              ) : (
                <span>{name}</span>
              )}
              <span className="impact-track" aria-hidden="true">
                <i style={{ width: ((Number(value) || 0) / max) * 100 + "%" }} />
              </span>
              <span>{value == null ? "—" : activity ? num(value) : money(value)}</span>
            </li>
          );
        })}
      </ul>
      {accounts.length > 6 && (
        <button className="text-link" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Show top six" : "Show all " + num(accounts.length) + " accounts"}
        </button>
      )}
    </section>
  );
}

function Quotation({ quote }: { quote: Entry }) {
  return (
    <blockquote>
      “{answerText(quote.excerpt_redacted, "Quote unavailable")}”
      <small>
        {accountName(quote.account_name || quote.account_id)} · {sourceLabel(quote.source)}
      </small>
    </blockquote>
  );
}

function SampleLatency({ data }: { data: Evidence }) {
  const { go } = useApp();
  const samples = data.signals
    .filter((s) => Number(s.latency_ms) > 0)
    .sort((a, b) => b.latency_ms - a.latency_ms)
    .slice(0, 3);
  if (!samples.length) return null;
  return (
    <div className="tech-samples">
      <small>Longest waits in recent activity</small>
      {samples.map((s) => (
        <button
          key={s.signal_id}
          title={accountName(s.account_name || s.account_id) + " · " + date(s.timestamp)}
          onClick={() =>
            go("/signals", {
              drawer: "signal:" + s.signal_id,
              q: "issue:" + data.issue.id,
              mode: "raw_signals",
            })
          }
        >
          <span>
            {accountName(s.account_name || s.account_id, human(s.signal_type))}
            {s.account_id && <small> · {human(s.signal_type)}</small>}
          </span>
          <span className="impact-track" aria-hidden="true">
            <i style={{ width: (s.latency_ms / samples[0]!.latency_ms) * 100 + "%" }} />
          </span>
          <span>{num(s.latency_ms)} ms</span>
          <ChevronRight size={13} />
        </button>
      ))}
    </div>
  );
}

function TraceRow({
  signal,
  evaluation,
  max,
  issueTitle,
}: {
  signal?: Signal;
  evaluation?: Entry;
  max: number;
  issueTitle?: string;
}) {
  const { go } = useApp();
  const [open, setOpen] = useState(false);
  const record = signal ?? evaluation;
  if (!record) return null;
  const traceId = record.trace_id ? String(record.trace_id) : "";
  const latency = Number(signal?.latency_ms ?? evaluation?.total_latency_ms);
  const hasLatency = Number.isFinite(latency) && latency > 0;
  const label = signal ? answerText(signal.title, seriesLabel(signal.signal_type)) : "AI response";
  const account = signal && accountName(signal.account_name || signal.account_id, "");
  const repeat = signal && account && label === answerText(issueTitle);
  const description = answerText(signal?.body || signal?.summary);
  const source = signal && sourceLabel(signal.source);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <ChevronRight size={14} />
        <span>
          <strong>{repeat ? account : label}</strong>
          <small>
            {signal
              ? [repeat ? seriesLabel(signal.signal_type) : account, source].filter(Boolean).join(" · ")
              : human(String(evaluation?.feature_key ?? "Evaluation").replaceAll(".", " "))}
          </small>
        </span>
        <span className="impact-track" aria-hidden="true">
          {hasLatency && <i style={{ width: (latency / max) * 100 + "%" }} />}
        </span>
        <code>{hasLatency ? num(latency) + " ms" : "—"}</code>
        <time>{date(record.timestamp)}</time>
      </summary>
      {open && (
        <div className="trace-detail">
          {description && description !== label && <p>{description}</p>}
          {signal && <p className="muted">{repeat ? label : seriesLabel(signal.signal_type)}</p>}
          <div className="actions wrap">
            {traceId && (
              <button
                className="text-link"
                onClick={() => go("/signals", { q: "trace:" + quoteValue(traceId), mode: "raw_signals" })}
              >
                See related activity
                <ArrowRight />
              </button>
            )}
            <External url={signal?.attributes?.replay_url ?? signal?.attributes?.["session.replay_url"]}>
              Open replay
            </External>
          </div>
          <TechnicalDetails record={record} />
        </div>
      )}
    </details>
  );
}

function Traces({ data }: { data: Evidence }) {
  const [search, setSearch] = useState("");
  const evals = data.evals.filter((e) =>
    includesFilter(search, "Evaluation", e.trace_id, e.model_id, e.provider),
  );
  const signals = data.signals.filter((s) =>
    includesFilter(
      search,
      s.trace_id,
      s.title,
      s.body,
      s.account_name,
      s.account_id,
      s.signal_type,
      human(s.signal_type),
      seriesLabel(s.signal_type),
      s.source,
      sourceLabel(s.source),
    ),
  );
  const total = data.signals.length + data.evals.length;
  const matches = evals.length + signals.length;
  const max = Math.max(
    1,
    ...data.signals.map((s) => Number(s.latency_ms) || 0),
    ...data.evals.map((e) => Number(e.total_latency_ms) || 0),
  );
  return (
    <>
      {total > 0 && (
        <EvidenceSearch
          label="Search activity"
          placeholder="Report, account or source…"
          value={search}
          onChange={setSearch}
          total={total}
          count={matches}
        />
      )}
      {evals.map((evaluation, n) => (
        <TraceRow key={String(evaluation.trace_id) + n} evaluation={evaluation} max={max} />
      ))}
      {signals.map((signal) => (
        <TraceRow key={signal.signal_id} signal={signal} max={max} issueTitle={data.issue.title} />
      ))}
      {!matches &&
        (total ? (
          <State>No samples match this search.</State>
        ) : (
          <Guidance
            compact
            icon={RadioTower}
            title="No activity in this period"
            description="Try a date when someone reported this problem."
            action={<RecentOccurrence issue={data.issue} />}
          />
        ))}
    </>
  );
}

function IssueRail({ data, quote, reader }: { data: Evidence; quote?: Entry; reader: AccountReader }) {
  const { params, setParams } = useApp();
  const { issue, release } = data;
  const tab = params.get("tab");
  if (tab === "attributes" && !quote && !release) return null;
  return (
    <aside className="issue-rail" aria-label="Issue context">
      {tab !== "attributes" && (
        <section>
          <h3>
            <Layers />
            Account impact
          </h3>
          <Accounts issue={issue} reader={reader} />
          <dl>
            <div>
              <dt>First seen</dt>
              <dd>{date(issue.first_seen_at)}</dd>
            </div>
            <div>
              <dt>Last seen</dt>
              <dd>{date(issue.last_seen_at)}</dd>
            </div>
          </dl>
        </section>
      )}
      {quote && tab !== "quotes" && (
        <section>
          <h3>
            <MessageSquare />
            What customers said
          </h3>
          <Quotation quote={quote} />
          <button className="text-link" onClick={() => reader.choose("")}>
            All quotes
            <ArrowRight />
          </button>
        </section>
      )}
      {release && tab !== "culprit" && (
        <section>
          <h3>
            <GitBranch />
            Linked release {String(release.version_tag ?? "")}
          </h3>
          <Release data={data} />
          <button className="text-link" onClick={() => setParams({ tab: "culprit" })}>
            Inspect release
            <ArrowRight />
          </button>
        </section>
      )}
    </aside>
  );
}

function elapsed(delta: number) {
  const minutes = Math.abs(delta / 60000);
  if (minutes < 1) return delta === 0 ? "0m" : "<1m";
  return (
    (delta < 0 ? "−" : "+") +
    (minutes >= 1440
      ? num(Math.floor(minutes / 1440)) + "d " + Math.floor((minutes % 1440) / 60) + "h"
      : minutes >= 60
        ? Math.floor(minutes / 60) + "h " + Math.floor(minutes % 60) + "m"
        : Math.floor(minutes) + "m")
  );
}

function Waterfall({ data, reader }: { data: Evidence; reader: AccountReader }) {
  const { issue: i, release: r, signals, evals, evidence } = data;
  const { setParams, params } = useApp();
  const stage = params.get("step");
  const [hidden, fold] = useState<string[]>(["technical_trace", "commercial_impact", "release"]);
  const [relative, showRelative] = useState(false);
  const [inspection, inspect] = useState<{ key: string; mark: number } | null>(null);
  const root = useRef<HTMLOListElement>(null);
  useEffect(() => {
    if (!stage) return;
    fold((items) => (items.includes(stage) ? items.filter((item) => item !== stage) : items));
    const frame = requestAnimationFrame(() => {
      root.current?.querySelector('[data-highlighted="true"]')?.scrollIntoView({ block: "nearest" });
    });
    return () => cancelAnimationFrame(frame);
  }, [stage]);
  const quotes = evidence.filter((x) => x.evidence_stage === "qualitative_voice");
  const linkedTrace = evidence.find(
    (x) => x.evidence_stage === "technical_trace" && x.source_type !== "release",
  );
  const steps = [
    {
      Icon: GitBranch,
      title: "Release" + (r?.version_tag ? " " + r.version_tag : ""),
      at: r?.deployed_at,
      content: <Release data={data} />,
    },
    {
      Icon: ChartNoAxesColumn,
      title: "Reports over time",
      at: i.first_seen_at,
      stamps: evidence
        .filter((x) => x.evidence_stage === "quantitative_trigger")
        .map((x) => x.signal_timestamp),
      content: <Trigger issue={i} />,
    },
    {
      Icon: FlaskConical,
      title: "Recent activity",
      at: linkedTrace?.signal_timestamp ?? evals[0]?.timestamp ?? signals[0]?.timestamp,
      stamps: [...evals, ...signals].map((x) => x.timestamp),
      content: (
        <>
          {linkedTrace && <p>{answerText(linkedTrace.excerpt_redacted)}</p>}
          <SampleLatency data={data} />
          <button className="text-link" onClick={() => setParams({ tab: "traces" })}>
            View recent activity
            <ArrowRight />
          </button>
        </>
      ),
    },
    {
      Icon: MessageSquare,
      title: "Customer reports",
      at: quotes[0]?.signal_timestamp,
      stamps: quotes.map((x) => x.signal_timestamp),
      content: quotes.length ? (
        <>
          <Quotation quote={quotes[0]!} />
          <button className="text-link" onClick={() => reader.choose("")}>
            {quotes.length === 1 ? "View report" : "View all " + num(quotes.length) + " reports"}
            <ArrowRight />
          </button>
        </>
      ) : (
        <p className="muted">No linked customer quotes.</p>
      ),
    },
    {
      Icon: Layers,
      title: "Business impact",
      at: i.last_seen_at,
      content: (
        <>
          <p>
            {money(i.arr_at_risk_usd)} in annual revenue at risk across {num(i.unique_accounts_count)}{" "}
            {i.unique_accounts_count === 1 ? "account" : "accounts"}.
          </p>
          <Accounts issue={i} reader={reader} />
        </>
      ),
    },
  ];
  const origin = millis(r?.deployed_at ?? i.first_seen_at);
  const rows = steps.map((row, n) => {
    const marks = [...new Set([row.at, ...(row.stamps ?? [])].map(millis).filter(Number.isFinite))].sort(
      (a, b) => a - b,
    );
    return { ...row, key: String(data.timeline[n]?.stage ?? n), marks };
  });
  const range = rows.flatMap((row) => row.marks);
  const start = Math.min(...range);
  const duration = Math.max(1, Math.max(...range) - start);
  const active =
    inspection && rows.find(({ key }) => inspection.key === key)?.marks.includes(inspection.mark)
      ? inspection
      : null;
  const eventTime = active
    ? relative && Number.isFinite(origin)
      ? elapsed(active.mark - origin)
      : date(active.mark)
    : "";
  const offset = (mark: number) => ((mark - start) / duration) * 100 + "%";
  const allFolded = rows.every((row) => hidden.includes(row.key));
  const anchor = r?.deployed_at ? "release" : "first seen";
  return (
    <section className="waterfall-inspector">
      <div className="waterfall-tools between wrap">
        <h3>Issue timeline</h3>
        <div className="actions">
          {Number.isFinite(origin) && (
            <button
              type="button"
              className="btn ghost"
              aria-pressed={relative}
              title={"Switch between timestamps and elapsed time from " + anchor}
              onClick={() => showRelative(!relative)}
            >
              <Clock3 />
              {relative ? "From " + anchor : "Time"}
            </button>
          )}
          <button
            className="icon-btn"
            aria-label={allFolded ? "Expand all stages" : "Collapse all stages"}
            title={allFolded ? "Expand all stages" : "Collapse all stages"}
            onClick={() => {
              fold(allFolded ? [] : rows.map((row) => row.key));
              if (stage) setParams({ step: null });
            }}
          >
            {allFolded ? <ChevronsUpDown /> : <ChevronsDownUp />}
          </button>
        </div>
      </div>
      <ol
        className="waterfall"
        ref={root}
        style={
          active
            ? ({ "--ruler-offset": offset(active.mark), "--ruler-visible": 1 } as CSSProperties)
            : undefined
        }
      >
        {rows.map(({ Icon, title, at, content, key, marks }) => {
          const isOpen = !hidden.includes(key);
          const timestamp = millis(at);
          const delta = timestamp - origin;
          const relativeLabel = Number.isFinite(delta) ? elapsed(delta) : "";
          const inspected = active?.key === key ? marks.indexOf(active.mark) : -1;
          return (
            <li key={key} id={"step-" + key} data-highlighted={stage === key} data-expanded={isOpen}>
              <h4>
                <button
                  className="stage-title"
                  aria-expanded={isOpen}
                  aria-controls={"stage-" + key}
                  aria-keyshortcuts={marks.length > 1 ? "ArrowLeft ArrowRight Home End" : undefined}
                  aria-description={
                    marks.length > 1 ? "Use left and right arrows to inspect the event times." : undefined
                  }
                  onKeyDown={(event) => {
                    if (marks.length < 2 || event.metaKey || event.ctrlKey || event.altKey) return;
                    const indices: Record<string, number> = {
                      ArrowLeft: inspected < 0 ? marks.length - 1 : Math.max(0, inspected - 1),
                      ArrowRight: Math.min(marks.length - 1, inspected + 1),
                      Home: 0,
                      End: marks.length - 1,
                    };
                    if (event.key === "Escape" && inspected >= 0) inspect(null);
                    else if (Object.hasOwn(indices, event.key))
                      inspect({ key, mark: marks[indices[event.key]!]! });
                    else return;
                    event.preventDefault();
                    event.stopPropagation();
                  }}
                  onBlur={() => inspect(null)}
                  onClick={() => {
                    inspect(null);
                    fold((items) => (isOpen ? [...items, key] : items.filter((v) => v !== key)));
                    setParams({ step: isOpen ? null : key, tab: "waterfall" });
                  }}
                >
                  <span className="stage-icon">
                    <Icon size={17} aria-hidden="true" />
                  </span>
                  <span className="stage-label">{title}</span>
                  <span
                    className="event-ruler"
                    aria-hidden="true"
                    onPointerMove={(event) => {
                      if (!marks.length || event.pointerType === "touch") return;
                      const box = event.currentTarget.getBoundingClientRect();
                      const target = start + ((event.clientX - box.left) * duration) / box.width;
                      const mark = marks.reduce((best, t) =>
                        Math.abs(t - target) < Math.abs(best - target) ? t : best,
                      );
                      if (active?.key !== key || active.mark !== mark) inspect({ key, mark });
                    }}
                    onPointerLeave={() => inspect(null)}
                  >
                    {marks.map((mark) => (
                      <i
                        key={mark}
                        style={{ left: offset(mark) }}
                        data-origin={mark === timestamp}
                        data-current={mark === active?.mark}
                      />
                    ))}
                    <output>{inspected >= 0 && inspected + 1 + " / " + marks.length}</output>
                  </span>
                  <time
                    aria-live="polite"
                    title={
                      active?.key === key
                        ? date(active.mark)
                        : date(at) + (relativeLabel ? " · " + relativeLabel + " from " + anchor : "")
                    }
                  >
                    {inspected >= 0 ? eventTime : relative && relativeLabel ? relativeLabel : date(at)}
                  </time>
                  <ChevronDown size={14} />
                </button>
              </h4>
              <div className="stage-content" id={"stage-" + key} hidden={!isOpen}>
                {content}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

const tabs = [
  ["waterfall", ListTree, "Timeline"],
  ["quotes", MessageSquare, "Quotes"],
  ["playbook", BookOpenCheck, "Playbook"],
  ["traces", RadioTower, "Activity"],
  ["culprit", GitBranch, "Release"],
  ["attributes", Boxes, "Details"],
  ["lineage", ListTree, "Related work"],
] as const;

function issueInsight(data: Evidence, tab: string, drawer: boolean): Insight | null {
  const { issue } = data;
  if (tab === "quotes" && data.evidence.some((entry) => entry.evidence_stage === "qualitative_voice")) {
    return {
      id: "issue-quotes",
      helper: "val",
      priority: 3,
      drawer,
      message: "Let’s put the problem in the customer’s own words.",
      question:
        "Use customer quotes from this issue to explain what people are trying to do. Where do their accounts differ, and what should I ask next?",
    };
  }
  if ((tab === "traces" && data.evals.length) || (tab === "culprit" && data.release)) {
    return {
      id: "issue-regression-test",
      helper: "forge",
      priority: 3,
      drawer,
      message: "I can turn this failure into a release check.",
      question:
        "Design a regression test for this issue. Give me a reproducible case, a passing result and a condition that would block the next release.",
    };
  }
  if (
    tab === "waterfall" &&
    ["critical", "high"].includes(issue.severity) &&
    !["resolved", "wont_fix"].includes(issue.status) &&
    issue.unique_accounts_count > 1
  ) {
    return {
      id: "issue-impact",
      helper: "ember",
      priority: 2,
      drawer,
      message: "Several accounts are affected. I’d weigh the cost of waiting.",
      question:
        "Should we interrupt the current work to fix this issue? Weigh affected accounts, revenue at risk and the cost of waiting. What would change the decision?",
    };
  }
  return null;
}

function IssueDetail({ id, full }: { id: string; full?: boolean }) {
  const { params, setParams, go, ask, toast, session, theme } = useApp();
  const tab = tabs.find(([key]) => params.get("tab") === key)?.[0] ?? "waterfall";
  const tabId = useId();
  const playbook = usePlaybook("clustered_issue", id);
  const inspector = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Keep tab changes in view even if the previous tab was scrolled far down.
    const el = inspector.current;
    const parent = el?.closest(".evidence-scroll, #workspace-content");
    if (!el || !parent || params.get("step")) return;
    if (el.getBoundingClientRect().top < parent.getBoundingClientRect().top) {
      parent.scrollTop = 0;
    }
  }, [tab, id]);
  const result = useData<Evidence>("/v1/issues/" + encodeURIComponent(id) + "/waterfall?" + interval(params));
  const mutations = useData<Mutation[]>(
    params.get("aiDiffs") === "0"
      ? null
      : "/v1/ai/mutations?target_entity_id=" + encodeURIComponent(id) + "&limit=200",
  );
  const [checked, setChecked] = useState<string[]>([]),
    [quoteSearch, setQuoteSearch] = useState(""),
    [quoteAccount, setQuoteAccount] = useState(""),
    [modal, setModal] = useState(""),
    [busy, setBusy] = useState(false),
    [failure, setFailure] = useState("");
  const graph = useData<{ nodes: { id: string; title: string; node_kind: string }[] }>(
    modal === "bet" || modal === "opportunity" ? "/v1/ost/graph?include_metrics=true" : null,
  );
  const members = useData<{ user_id: string; full_name: string }[]>(
    modal === "edit" ? "/v1/workspaces/" + session.workspace_id + "/members" : null,
  );
  useInsight(
    result.data &&
      !result.error &&
      !mutations.loading &&
      !modal &&
      !busy &&
      !(full && params.has("drawer")) &&
      !(tab === "quotes" && (quoteSearch || quoteAccount || checked.length))
      ? issueInsight(result.data, tab, !full)
      : null,
  );
  const explain = (draft: boolean) =>
    ask(
      "What is stopping customers in “" +
        result.data?.issue.title +
        "”? Recommend one next step, how to tell if it worked and what remains uncertain.",
      {
        draft,
        lens: "cpo_skeptic",
      },
    );
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (
        !allowLetters() ||
        !result.data ||
        e.metaKey ||
        e.ctrlKey ||
        e.altKey ||
        e.defaultPrevented ||
        modal ||
        e.key.toLowerCase() !== "e" ||
        (e.target as Element).closest("input,textarea,select,[contenteditable],.copilot,[role=dialog]")
      )
        return;
      e.preventDefault();
      explain(e.shiftKey);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  });
  // Settle the parallel proposal read before placing the waterfall. Adding
  // the variable-height review strip later shifts the entire investigation.
  if (!result.data || mutations.loading || (!playbook.book && playbook.query.loading))
    return (
      <EvidenceState
        kind="issue"
        full={full}
        error={result.error}
        status={result.status}
        retry={result.reload}
      />
    );
  const data = result.data,
    i = data.issue,
    quotes = data.evidence.filter((x) => x.evidence_stage === "qualitative_voice");
  const summary = answerText(i.summary || i.description);
  const next = issueAction(
    i.status,
    quotes.length,
    !!data.release,
    !!playbook.book && !playbook.blocked,
    playbook.nextStep,
  );
  const accountKeys = new Map(
    Object.keys(i.affected_accounts_map ?? {}).map((key, index) => [key, index + 1]),
  );
  const accounts = new Map<string, QuoteAccount>();
  for (const q of quotes) {
    const key = String(q.account_id ?? "");
    if (!key) continue;
    if (!accountKeys.has(key)) accountKeys.set(key, accountKeys.size + 1);
    const previous: QuoteAccount = accounts.get(key) ?? {
      name: accountName(q.account_name || key, "Account " + accountKeys.get(key)),
      count: 0,
      times: [],
    };
    const timestamp = millis(q.signal_timestamp);
    if (Number.isFinite(timestamp)) previous.times.push(timestamp);
    previous.count++;
    accounts.set(key, previous);
  }
  const active = tab === "quotes" && quotes.length > 1 && accounts.has(quoteAccount) ? quoteAccount : "";
  const reader: AccountReader = {
    accounts,
    active,
    choose: (id) => {
      setQuoteAccount(id);
      if (tab !== "quotes") {
        setQuoteSearch("");
        inspectTab("quotes");
      }
    },
  };
  const visibleQuotes = quotes.filter(
    (q) =>
      (!active || String(q.account_id) === active) &&
      includesFilter(
        quoteSearch,
        q.excerpt_redacted,
        q.account_id,
        accounts.get(String(q.account_id))?.name,
        q.account_name,
        q.source,
        sourceLabel(q.source),
      ),
  );
  const quoteLabel = (quote: Entry, index: number) =>
    markedText(
      accounts.get(String(quote.account_id))?.name ??
        accountName(quote.account_name, "Customer report " + (index + 1)),
      quoteSearch,
    );
  const checkedQuotes = checked.filter((id) => quotes.some((q) => String(q.id) === id));
  const visibleIds = visibleQuotes.map((q) => String(q.id));
  const selectedCount = visibleIds.filter((id) => checkedQuotes.includes(id)).length;
  const proposals = (mutations.data ?? []).filter(
    (m) => m.target_entity_id === id && m.status === "proposed",
  );
  // Repeated edits to the same fields must not monopolize both previews.
  // Keep all of the independent review records accessible in the scoped inbox.
  const paths = new Set<string>();
  const previews = proposals.filter((entry) => {
    const fields = entry.patch_ops
      .map((op) => op.path)
      .sort()
      .join("\n");
    if (paths.has(fields)) return false;
    paths.add(fields);
    return true;
  });
  const diffs = proposals.length
    ? previews.slice(0, 2)
    : (mutations.data ?? [])
        .filter((m) => m.target_entity_id === id && ["auto_applied", "approved"].includes(m.status))
        .slice(0, 1);
  const canWrite = !session.read_only && ["owner", "product_lead"].includes(session.role);
  const canEdit = canWrite || (!session.read_only && session.role === "engineer");
  const canGenerate = canEdit && !playbook.book && !playbook.query.loading && !playbook.query.error;
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const fields = Object.fromEntries(new FormData(e.currentTarget));
    for (const key of ["title", "external_ref_id", "external_url", "hypothesis"]) {
      const field = fields[key];
      if (typeof field !== "string") continue;
      fields[key] = field.trim();
      if (!fields[key]) {
        setFailure("Complete the highlighted field before continuing.");
        e.currentTarget.querySelector<HTMLElement>("[name=" + key + "]")?.focus();
        return;
      }
    }
    setBusy(true);
    setFailure("");
    const op = modal === "split" ? "split" : "promote";
    try {
      if (modal === "links" || modal === "edit") {
        if (modal === "links") await api("/v1/issues/" + id + "/links", fields);
        else
          await api(
            "/v1/issues/" + id,
            { ...fields, ...(members.data ? { assignee_user_id: fields.assignee_user_id || null } : {}) },
            "PATCH",
          );
        setModal("");
        void refreshData();
        toast(modal === "links" ? "Ticket linked" : "Issue updated");
        return;
      }
      if (!fields.parent_ost_node_id) delete fields.parent_ost_node_id;
      const entity = await api<{ id: string }>("/v1/issues/" + id + "/" + op, {
        ...fields,
        ...(op === "split" ? { evidence_ids: checkedQuotes } : { target_type: modal }),
      });
      setModal("");
      setChecked([]);
      void refreshData();
      if (modal === "bet") go("/bets", { betId: entity.id, drawer: "bet:" + entity.id });
      else if (modal === "split") go("/issues/" + entity.id);
      else go("/strategy", { ostNode: entity.id, drawer: "node:" + entity.id });
    } catch (e) {
      setFailure((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  function inspectTab(target: string, step: string | null = null) {
    setParams({ tab: target, step });
    const root = inspector.current?.parentElement;
    const stage = step && root?.querySelector<HTMLButtonElement>('[data-highlighted="true"] .stage-title');
    if (stage && params.get("step") === step) {
      stage.focus();
      stage.scrollIntoView({ block: "nearest" });
      return;
    }
    root
      ?.querySelectorAll<HTMLButtonElement>(".evidence-tabs button")
      [tabs.findIndex(([key]) => key === target)]?.focus();
  }
  const releaseGap = millis(i.first_seen_at) - millis(data.release?.deployed_at);
  return (
    <>
      <div className="issue-title" ref={inspector}>
        <div className="issue-overview" data-tab={tab}>
          <div className="issue-intro">
            <div className="row wrap">
              <SeverityPill value={i.severity} />
              <span>{i.surface_name}</span>
              <span className="issue-state">{i.status === "wont_fix" ? "Won’t fix" : human(i.status)}</span>
            </div>
            {full ? <h1>{answerText(i.title, "Issue")}</h1> : <h2>{answerText(i.title, "Issue")}</h2>}
            {summary && summary !== i.title && <p className="issue-summary">{summary}</p>}
            {diffs.length > 0 && (
              <div className="issue-diffs" data-grouped={proposals.length > 1}>
                {diffs.map((diff) => (
                  <DiffChip key={diff.id} mutation={diff} onChange={() => void refreshData()} />
                ))}
                {(proposals.length > 1 || mutations.data?.length === 200) && (
                  <button
                    className="btn ghost"
                    onClick={() => go("/ai/inbox", { target: id, status: "proposed" })}
                  >
                    Review all issue proposals <ArrowRight size={14} aria-hidden />
                  </button>
                )}
              </div>
            )}
          </div>
          <QuoteFlow
            quotes={quotes}
            reader={{
              ...reader,
              choose: (key) => {
                setQuoteSearch("");
                reader.choose(key);
              },
            }}
            bySource={(source) => {
              setQuoteAccount("");
              setQuoteSearch(source);
              inspectTab("quotes");
            }}
          />
        </div>
        <div className="issue-kpis" role="group" aria-label="Explore issue evidence">
          {(
            [
              [
                Banknote,
                "At risk",
                money(i.arr_at_risk_usd),
                "View annual revenue at risk",
                "waterfall",
                "commercial_impact",
              ],
              [
                UsersRound,
                "Accounts",
                num(i.unique_accounts_count),
                "Compare affected accounts",
                "attributes",
                null,
              ],
              [RadioTower, "Signals", num(i.signal_count), "Inspect signal activity", "traces", null],
              [MessageSquare, "Quotes", num(quotes.length), "Read customer quotes", "quotes", null],
            ] as const
          ).map(([Icon, label, value, action, target, step]) => (
            <button
              key={target}
              title={action}
              aria-controls={tabId + "-content"}
              onClick={() => inspectTab(target, step)}
            >
              <span>
                <Icon size={14} aria-hidden />
                {label}
              </span>
              <strong>{value}</strong>
            </button>
          ))}
        </div>
        {mutations.error && (
          <div role="alert" className="row wrap">
            <span>Couldn’t load the latest suggestions.</span>
            <button className="btn" onClick={mutations.reload}>
              Retry AI changes
            </button>
          </div>
        )}
      </div>
      <div className="issue-inspection">
        <div className="issue-investigation">
          <nav className="evidence-tabs" aria-label="Issue details">
            {tabs.map(([t, Icon, label], index) => (
              <button
                key={t}
                aria-current={tab === t ? "page" : undefined}
                aria-controls={tabId + "-content"}
                onKeyDown={(e) => {
                  if (e.altKey || e.metaKey || e.ctrlKey) return;
                  const next =
                    e.key === "ArrowRight"
                      ? (index + 1) % tabs.length
                      : e.key === "ArrowLeft"
                        ? (index + tabs.length - 1) % tabs.length
                        : e.key === "Home"
                          ? 0
                          : e.key === "End"
                            ? tabs.length - 1
                            : -1;
                  const target = tabs[next];
                  if (!target) return;
                  e.preventDefault();
                  e.stopPropagation();
                  e.currentTarget.parentElement?.querySelectorAll("button")[next]?.focus();
                  setParams({ tab: target[0] });
                }}
                onClick={() => setParams({ tab: t })}
              >
                <Icon size={14} />
                {label}
                <span className="evidence-tab-indicator" aria-hidden="true" />
              </button>
            ))}
          </nav>
          <div className="evidence-body" key={tab} id={tabId + "-content"}>
            {tab === "waterfall" && (
              <>
                <section aria-label="Next step" className="issue-action">
                  <div>
                    <span>
                      <BookOpenCheck size={14} aria-hidden />
                      Next step
                    </span>
                    <h3>{next.title}</h3>
                    <p>{next.action}</p>
                    {next.doneWhen && (
                      <details className="issue-success">
                        <summary>How to check the result</summary>
                        <p>{next.doneWhen}</p>
                      </details>
                    )}
                  </div>
                  <button className="btn primary" onClick={() => inspectTab(next.tab)}>
                    {next.button} <ArrowRight />
                  </button>
                </section>
                <Waterfall data={data} reader={reader} />
              </>
            )}
            {tab === "quotes" && (
              <div className="quote-reader">
                {quotes.length > 0 && (
                  <EvidenceSearch
                    label="Search quotes"
                    placeholder="Quote, account or source…"
                    value={quoteSearch}
                    onChange={setQuoteSearch}
                    total={quotes.length}
                    count={visibleQuotes.length}
                  />
                )}
                {quotes.length > 1 && <QuoteAccounts reader={reader} />}
                {canWrite && quotes.length > 0 && (
                  <div className="quote-tools actions wrap">
                    <Checkbox
                      checked={
                        selectedCount ? (selectedCount === visibleIds.length ? true : "indeterminate") : false
                      }
                      disabled={!visibleIds.length}
                      onCheckedChange={(ok) =>
                        setChecked(
                          ok
                            ? [...new Set([...checkedQuotes, ...visibleIds])]
                            : checkedQuotes.filter((id) => !visibleIds.includes(id)),
                        )
                      }
                    >
                      {quoteSearch.trim() || active ? "Select matches" : "Select all"}
                    </Checkbox>
                    {checkedQuotes.length > 0 && (
                      <>
                        <button className="btn" aria-haspopup="dialog" onClick={() => setModal("split")}>
                          <Split />
                          Split {checkedQuotes.length} {checkedQuotes.length === 1 ? "quote" : "quotes"} into
                          a new issue
                        </button>
                        <button
                          className="icon-btn"
                          aria-label="Clear selected quotes"
                          title="Clear selected quotes"
                          onClick={() => setChecked([])}
                        >
                          <X />
                        </button>
                      </>
                    )}
                  </div>
                )}
                {visibleQuotes.length ? (
                  visibleQuotes.map((q, index) => (
                    <div
                      className="quote"
                      key={String(q.id)}
                      data-selected={checkedQuotes.includes(String(q.id))}
                    >
                      <div className="between wrap">
                        {canWrite ? (
                          <Checkbox
                            checked={checkedQuotes.includes(String(q.id))}
                            onCheckedChange={(ok) =>
                              setChecked(
                                ok
                                  ? [...checkedQuotes, String(q.id)]
                                  : checkedQuotes.filter((v) => v !== String(q.id)),
                              )
                            }
                          >
                            {quoteLabel(q, index)}
                          </Checkbox>
                        ) : (
                          quoteLabel(q, index)
                        )}
                        <small>
                          {markedText(sourceLabel(q.source), quoteSearch)} · {date(q.signal_timestamp)}
                        </small>
                      </div>
                      <blockquote>
                        {markedText(answerText(q.excerpt_redacted, "Quote unavailable"), quoteSearch)}
                      </blockquote>
                      <External url={q.external_url}>Open source</External>
                    </div>
                  ))
                ) : quotes.length ? (
                  <State>No customer quotes match this search.</State>
                ) : (
                  <Guidance
                    compact
                    icon={MessageSquare}
                    title="No linked customer quotes"
                    description="Feedback linked to this issue will appear here with its account and source."
                    action={
                      <button className="btn" onClick={() => setParams({ tab: "waterfall" })}>
                        View issue timeline
                      </button>
                    }
                  />
                )}
              </div>
            )}
            {tab === "traces" && (
              <div className="stack trace-inspector">
                <div className="actions wrap">
                  <button
                    className="btn"
                    onClick={() => go("/signals", { mode: "raw_signals", q: "issue:" + i.id })}
                  >
                    Explore signals
                    <ArrowRight />
                  </button>
                  {canEdit && (
                    <button className="btn" onClick={() => setModal("links")}>
                      Link external ticket
                    </button>
                  )}
                </div>
                {data.evidence
                  .filter((e) => e.source_type === "external_ticket")
                  .map((e) => (
                    <External key={String(e.id)} url={e.external_url}>
                      {[answerText(e.external_ref_id, "Open ticket"), answerText(e.excerpt_redacted)]
                        .filter(Boolean)
                        .join(" · ")}
                    </External>
                  ))}
                <Traces data={data} />
              </div>
            )}
            {tab === "culprit" && (
              <>
                {data.release ? (
                  <>
                    <div className="stack">
                      <h3>Release {String(data.release.version_tag ?? "")}</h3>
                      <Release data={data} />
                      <dl className="release-timing">
                        <div>
                          <dt>Released</dt>
                          <dd>{date(data.release.deployed_at) || "Unknown"}</dd>
                        </div>
                        <div>
                          <dt>First report</dt>
                          <dd>{date(i.first_seen_at) || "Unknown"}</dd>
                        </div>
                      </dl>
                      {Number.isFinite(releaseGap) && (
                        <div className="release-gap">
                          <Clock3 size={15} aria-hidden />
                          {releaseGap === 0
                            ? "First report at deployment"
                            : elapsed(Math.abs(releaseGap)).replace("+", "") +
                              (releaseGap < 0 ? " before deployment" : " after deployment")}
                        </div>
                      )}
                      <p>
                        {releaseGap < 0
                          ? "Check earlier versions for the same problem."
                          : "Try the same steps on both versions to check for a regression."}
                      </p>
                      <TechnicalDetails record={data.release} label="Technical release details" />
                    </div>
                  </>
                ) : (
                  <Guidance
                    compact
                    icon={GitBranch}
                    title="No linked release"
                    description="Review the timing of the first reports before attributing this issue to a deployment."
                    action={
                      <button className="btn" onClick={() => setParams({ tab: "waterfall" })}>
                        View issue timeline
                      </button>
                    }
                  />
                )}
              </>
            )}
            {tab === "lineage" && <Lineage data={data} />}
            {tab === "attributes" && (
              <>
                <div className="row wrap">
                  {canEdit && (
                    <button className="btn" onClick={() => setModal("edit")}>
                      Edit issue
                    </button>
                  )}
                  <button
                    className="btn"
                    onClick={(e) =>
                      ask(
                        "Draft a specification and release checks using the customer reports for " + i.title,
                        {
                          draft: e.shiftKey,
                          lens: "spec_eval_architect",
                        },
                      )
                    }
                  >
                    <FileText />
                    Generate spec
                  </button>
                </div>
                <dl className="release-timing">
                  <div>
                    <dt>First report</dt>
                    <dd>{date(i.first_seen_at) || "Unknown"}</dd>
                  </div>
                  <div>
                    <dt>Most recent</dt>
                    <dd>{date(i.last_seen_at) || "Unknown"}</dd>
                  </div>
                </dl>
                <Accounts issue={i} heading reader={reader} />
                <TechnicalDetails record={i} />
              </>
            )}
            {tab === "playbook" && <PlaybookContent model={playbook} />}
          </div>
        </div>
        {full && <IssueRail data={data} quote={quotes[0]} reader={reader} />}
      </div>
      <footer className="evidence-footer">
        {i.promoted_opportunity_id ? (
          <button
            className="btn"
            onClick={() =>
              go("/strategy", {
                ostNode: i.promoted_opportunity_id!,
                drawer: "node:" + i.promoted_opportunity_id,
              })
            }
          >
            View opportunity
          </button>
        ) : i.promoted_bet_id ? (
          <button
            className="btn"
            onClick={() =>
              go("/bets", { betId: i.promoted_bet_id ?? null, drawer: "bet:" + i.promoted_bet_id })
            }
          >
            <Flag />
            View bet
          </button>
        ) : (
          canWrite && (
            <button
              className="btn"
              title="Promote to opportunity or strategic bet"
              onClick={() => setModal("opportunity")}
            >
              <Flag />
              Promote
            </button>
          )
        )}
        {tab !== "playbook" && canGenerate && (
          <button
            className="btn"
            onClick={() => {
              setParams({ tab: "playbook" });
              if (canGenerate) void playbook.make();
            }}
            disabled={playbook.busy}
          >
            <BookOpenCheck />
            Generate playbook
          </button>
        )}
        <Button
          size="sm"
          finish={theme === "dark" ? "polished" : "smoked"}
          leadingIcon={<MessageSquare />}
          onClick={(e) => explain(e.shiftKey)}
        >
          Ask expert{allowLetters() && <KeyHint aria-hidden="true" keys={["E"]} />}
        </Button>
      </footer>
      {modal && (
        <Dialog
          busy={busy}
          title={
            modal === "split"
              ? "Split issue"
              : modal === "edit"
                ? "Edit issue"
                : modal === "links"
                  ? "Link external ticket"
                  : "Promote issue"
          }
          close={() => {
            setModal("");
            setFailure("");
          }}
        >
          <form
            className="stack issue-editor"
            onSubmit={submit}
            onChange={() => setFailure("")}
            aria-busy={busy}
          >
            {modal === "split" && (
              <p className="muted">
                {checkedQuotes.length} selected{" "}
                {checkedQuotes.length === 1 ? "quote will move" : "quotes will move"} to the new issue.
                {checkedQuotes.length > selectedCount && (
                  <> Your filters hide {checkedQuotes.length - selectedCount} of these quotes.</>
                )}
              </p>
            )}
            {(modal === "bet" || modal === "opportunity") && (
              <label>
                Destination
                <select
                  className="field"
                  value={modal}
                  disabled={busy}
                  onChange={(e) => setModal(e.target.value)}
                >
                  <option value="bet">Strategic bet</option>
                  <option value="opportunity">Opportunity tree</option>
                </select>
              </label>
            )}
            <label>
              Title
              <input
                className="field"
                name="title"
                defaultValue={modal === "split" ? "" : i.title}
                placeholder={modal === "split" ? "Name the new issue" : undefined}
                autoFocus={modal === "split"}
                required
                maxLength={200}
              />
            </label>
            {modal === "links" && (
              <>
                <label>
                  Provider
                  <select name="provider" className="field">
                    <option value="github">GitHub</option>
                    <option value="linear">Linear</option>
                  </select>
                </label>
                <label>
                  Ticket ID
                  <input
                    name="external_ref_id"
                    className="field"
                    placeholder="e.g. ENG-418"
                    autoFocus
                    required
                    maxLength={120}
                  />
                </label>
                <label>
                  Ticket URL
                  <input
                    name="external_url"
                    type="url"
                    pattern="https://.+"
                    placeholder="https://…"
                    title="Use an HTTPS ticket link"
                    className="field"
                    required
                  />
                </label>
              </>
            )}
            {modal === "edit" && (
              <>
                <label>
                  Status
                  <select name="status" className="field" defaultValue={i.status}>
                    {[
                      "new",
                      "triaging",
                      "confirmed",
                      "routed_to_quick_fix",
                      "monitoring",
                      "resolved",
                      "wont_fix",
                      "regressed",
                      ...(i.status === "promoted_to_opportunity" ? [i.status] : []),
                    ].map((s) => (
                      <option key={s} value={s}>
                        {s === "wont_fix" ? "Won’t fix" : human(s)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Severity
                  <select name="severity" className="field" defaultValue={i.severity}>
                    {["info", "low", "medium", "high", "critical"].map((s) => (
                      <option key={s} value={s}>
                        {human(s)}
                      </option>
                    ))}
                  </select>
                </label>
                {members.data && (
                  <label>
                    Assigned to
                    <select className="field" name="assignee_user_id" defaultValue={i.assignee_user_id || ""}>
                      <option value="">Unassigned</option>
                      {i.assignee_user_id && !members.data.some((m) => m.user_id === i.assignee_user_id) && (
                        <option value={i.assignee_user_id}>Keep current assignee</option>
                      )}
                      {members.data.map((m) => (
                        <option key={m.user_id} value={m.user_id}>
                          {m.full_name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {members.loading && (
                  <div className="row">
                    <Spinner size="sm" label="Loading members" />
                    Loading members…
                  </div>
                )}
                {members.error && (
                  <div role="alert" className="row wrap">
                    <span>Couldn’t load the team. The current assignment will stay in place.</span>
                    <button type="button" className="btn" onClick={members.reload}>
                      Retry members
                    </button>
                  </div>
                )}
              </>
            )}
            {(modal === "bet" || modal === "opportunity") && (
              <label>
                Parent in opportunity tree
                <select className="field" key={modal} name="parent_ost_node_id" disabled={graph.loading}>
                  <option value="">{graph.loading ? "Loading tree…" : "No parent"}</option>
                  {graph.data?.nodes
                    .filter((n) =>
                      modal === "bet"
                        ? n.node_kind === "opportunity"
                        : ["outcome", "opportunity", "objective"].includes(n.node_kind),
                    )
                    .map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.title}
                      </option>
                    ))}
                </select>
              </label>
            )}
            {(modal === "bet" || modal === "opportunity") && graph.error && (
              <div role="alert" className="row wrap">
                <span>Couldn’t load opportunities. Retry to choose where this belongs.</span>
                <button type="button" className="btn" onClick={graph.reload}>
                  Retry tree
                </button>
              </div>
            )}
            {modal === "bet" && (
              <label>
                Hypothesis
                <textarea
                  className="field"
                  name="hypothesis"
                  placeholder="If we make this change, we expect…"
                  required
                  rows={4}
                />
              </label>
            )}
            {failure && (
              <p role="alert" className="loss">
                {failure}
              </p>
            )}
            <button className="btn primary" disabled={busy || (modal === "split" && !checkedQuotes.length)}>
              {busy && <Spinner size="sm" label="Saving" />}
              {modal === "split"
                ? "Split issue"
                : modal === "links"
                  ? "Link ticket"
                  : modal === "edit"
                    ? "Save changes"
                    : "Create " + modal}
            </button>
          </form>
        </Dialog>
      )}
    </>
  );
}
export function IssuePage() {
  const { path, go, share, params } = useApp();
  return (
    <div className="full-issue evidence">
      <div className="between evidence-tools">
        <button className="btn ghost" onClick={() => go(returnLocation(params.get("returnTo")))}>
          <ArrowLeft />
          {params.has("returnTo") ? "Back to results" : "Signals"}
        </button>
        <button className="btn ghost" onClick={share}>
          <Clipboard /> {desktop ? "Share" : "Copy issue link"}
        </button>
      </div>
      <IssueDetail key={path} id={path.split("/")[2] ?? ""} full />
    </div>
  );
}
export function EvidenceDrawer({ drawer, dual }: { drawer: string; dual: boolean }) {
  const { params, setParams, go, share, path } = useApp(),
    [kind, ...parts] = drawer.split(":"),
    id = parts.join(":");
  const mobile = useMedia("(max-width: 1023px)");
  const ref = useRef<HTMLDialogElement>(null);
  const reduced = useReducedMotion();
  const laptop = useMedia("(max-width: 1279px)");
  const [preferredWidth, resize] = useState<number>();
  const [origin, setOrigin] = useState<{ from: string; to: string }>();
  function openIssue(issueId: string) {
    const to = "issue:" + issueId;
    setOrigin({ from: drawer, to });
    setParams({ drawer: to, tab: "waterfall", step: null });
  }
  const drag = useRef<{ pointer: number; x: number; width: number } | null>(null);
  const width = preferredWidth ?? (laptop ? 560 : 640);
  const clamp = (n: number) => Math.min(960, Math.max(480, Math.round(n)));
  // The inspector can contain hundreds of quotes. Resize its frame directly
  // during a drag and commit one React update when the pointer is released.
  function previewWidth(handle: HTMLElement, next: number) {
    if (!ref.current) return;
    ref.current.style.width = next + "px";
    document.documentElement.style.setProperty("--inspection-width", next + "px");
    handle.setAttribute("aria-valuenow", String(next));
    handle.setAttribute("aria-valuetext", next + " pixels");
  }
  useEffect(() => {
    const root = document.documentElement;
    root.style.setProperty("--inspection-width", (dual ? 1000 : width) + "px");
    return () => {
      root.style.removeProperty("--inspection-width");
    };
  }, [width, dual]);
  useEffect(() => {
    const panel = ref.current;
    if (!panel) return;
    const before = document.activeElement as HTMLElement | null;
    if (mobile) panel.showModal();
    else panel.show();
    panel
      .querySelector<HTMLButtonElement>('button[aria-label="Close evidence"]')
      ?.focus({ preventScroll: true });
    return () => {
      panel.close();
      if (before?.isConnected && (!document.activeElement || document.activeElement === document.body))
        before.focus({ preventScroll: true });
    };
  }, [mobile]);
  const close = () => setParams({ drawer: null, tab: null, step: null });
  return (
    <motion.dialog
      className="evidence drawer"
      ref={ref}
      aria-label="Evidence drawer"
      aria-modal={mobile}
      initial={{ x: reduced ? 0 : "100%", opacity: 0 }}
      animate={{ x: 0, opacity: 1 }}
      exit={{
        x: reduced ? 0 : "100%",
        opacity: 0,
        transition: { duration: 0.12, ease: [0.2, 0, 0, 1] },
      }}
      transition={{ duration: 0.18, ease: [0.2, 0, 0, 1] }}
      style={{ width: mobile ? undefined : dual ? 560 : width, right: dual ? 440 : 0 }}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      {!mobile && !dual && (
        <div
          role="separator"
          tabIndex={0}
          aria-label="Resize drawer"
          aria-orientation="vertical"
          aria-valuemin={480}
          aria-valuemax={960}
          aria-valuenow={width}
          aria-valuetext={width + " pixels"}
          className="resize"
          title="Drag or use arrow keys to resize. Double-click or press Enter to switch width."
          onDoubleClick={() => resize(width === 840 ? undefined : 840)}
          onPointerDown={(e) => {
            if (!e.isPrimary || e.button !== 0) return;
            e.preventDefault();
            e.currentTarget.focus({ preventScroll: true });
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = { pointer: e.pointerId, x: e.clientX, width };
          }}
          onPointerMove={(e) => {
            const start = drag.current;
            if (start?.pointer === e.pointerId)
              previewWidth(e.currentTarget, clamp(start.width + start.x - e.clientX));
          }}
          onPointerUp={(e) => {
            const start = drag.current;
            if (start?.pointer !== e.pointerId) return;
            const next = clamp(start.width + start.x - e.clientX);
            previewWidth(e.currentTarget, next);
            resize(next);
            drag.current = null;
          }}
          onLostPointerCapture={(e) => {
            if (drag.current?.pointer === e.pointerId) previewWidth(e.currentTarget, drag.current.width);
            drag.current = null;
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape" && drag.current) {
              previewWidth(e.currentTarget, drag.current.width);
              if (e.currentTarget.hasPointerCapture(drag.current.pointer))
                e.currentTarget.releasePointerCapture(drag.current.pointer);
              drag.current = null;
            } else if (e.key === "Enter") {
              resize(width === 840 ? undefined : 840);
            } else if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
              resize(clamp(width + (e.key === "ArrowLeft" ? 1 : -1) * (e.shiftKey ? 96 : 24)));
            } else if (e.key === "Home" || e.key === "End") resize(e.key === "Home" ? 480 : 960);
            else return;
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          <GripVertical size={14} />
        </div>
      )}
      <div className="drawer-toolbar evidence-tools actions">
        {origin?.to === drawer && (
          <button
            className="icon-btn"
            title={origin.from.startsWith("signal:") ? "Back to signal" : "Back to surface"}
            aria-label={origin.from.startsWith("signal:") ? "Back to signal" : "Back to surface"}
            onClick={() => {
              setParams({ drawer: origin.from, tab: null });
              setOrigin(undefined);
            }}
          >
            <ArrowLeft />
          </button>
        )}
        <span className="inspector-kind">
          <PanelRight size={15} />
          {kind === "trace"
            ? "Review AI answer"
            : kind === "calibration"
              ? "Grading reliability"
              : kind === "signal"
                ? "Signal"
                : kind === "surface"
                  ? "Surface"
                  : "Issue"}
        </span>
        <button
          className="icon-btn"
          aria-label={desktop ? "Share" : "Copy link"}
          title={desktop ? "Share" : "Copy link"}
          onClick={share}
        >
          <Clipboard />
        </button>
        {kind === "issue" && (
          <button
            className="icon-btn"
            aria-label="Expand issue"
            title="Expand issue"
            onClick={() => go("/issues/" + id, expandedIssue(params, path))}
          >
            <Maximize2 />
          </button>
        )}
        <button className="icon-btn" aria-label="Close evidence" title="Close panel" onClick={close}>
          <X />
        </button>
      </div>
      <div className="evidence-scroll" key={drawer}>
        {kind === "trace" ? (
          <TracePanel id={id} />
        ) : kind === "calibration" ? (
          <Calibration suite={id} />
        ) : kind === "signal" ? (
          <SignalPanel key={id} id={id} openIssue={openIssue} />
        ) : kind === "surface" ? (
          <SurfacePanel key={id} slug={id} openIssue={openIssue} />
        ) : (
          <IssueDetail key={id} id={id} />
        )}
      </div>
    </motion.dialog>
  );
}
