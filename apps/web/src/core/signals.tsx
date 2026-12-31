"use client";
import { useInsight } from "../helpers/insights";
import {
  memo,
  useRef,
  useState,
  useEffect,
  useLayoutEffect,
  useMemo,
  useCallback,
  type ReactNode,
} from "react";
import { useReactTable, getCoreRowModel, type Cell, type ColumnDef, flexRender } from "@tanstack/react-table";
import { useVirtualizer } from "@tanstack/react-virtual";
import useSWR from "swr";
import {
  Activity,
  AlertCircle,
  type LucideIcon,
  Banknote,
  Pointer,
  MessagesSquare,
  Gauge,
  Megaphone,
  UserPlus,
  UserMinus,
  GitBranch,
  ChartNoAxesColumn,
  Ticket,
  Bot,
  MousePointerClick,
  TrendingDown,
  ArrowDown,
  ArrowUp,
  Bookmark,
  ChartNoAxesCombined,
  Columns3,
  Copy,
  Download,
  Ellipsis,
  EqualNot,
  FileJson2,
  FileSpreadsheet,
  Filter,
  GitCompareArrows,
  GitMerge,
  Layers3,
  LockKeyhole,
  PanelLeft,
  Pause,
  Play,
  RotateCcw,
  Save,
  SearchX,
  Upload,
  Users,
  X,
  ChevronRight,
  Trash2,
} from "lucide-react";
import { TraceExplorer } from "./traces";
import { Checkbox, SegmentedControl, SeverityPill, Spinner } from "@prodspan/ui";
import { Meter } from "@loreanai/chrome-ui";
import { Guidance } from "../guidance";
import {
  ApiError,
  Dialog,
  State,
  api,
  useApp,
  useData,
  num,
  money,
  requestHeaders,
  timeAgo,
  useMedia,
} from "../shared";
import type { Bucket, Explore, Facets, Issue, Signal, SavedView } from "./models";
import {
  effectiveQuery,
  interval,
  epoch,
  conflicts,
  allowLetters,
  viewConfig,
  viewPatch,
  viewKeys,
  quoteValue,
} from "./url";
import { TriageReport, QueryFilterBar, FacetSidebar } from "./filters";
import { PageHeading } from "./time";
import { sourceLabel } from "./review-guidance";
import { TelemetryHistogram, type RowProbe, seriesColor, seriesLabel } from "./histogram";
import { DiffChip, type Mutation } from "../product/inbox";
import { answerText } from "../product/answer-text";
const signalIcons: Record<string, LucideIcon> = {
  feature_adoption: MousePointerClick,
  funnel_dropoff: TrendingDown,
  acquisition_funnel_drop: TrendingDown,
  gtm_campaign_metric: ChartNoAxesColumn,
  gtm_attribution: Megaphone,
  viral_referral_event: UserPlus,
  churn_reason: UserMinus,
  support_ticket: Ticket,
  linear_issue: Ticket,
  github_issue: Ticket,
  ux_friction: Pointer,
  rage_click: Pointer,
  ai_eval_regression: Bot,
  user_interview: MessagesSquare,
  nps_csat_feedback: MessagesSquare,
  community_post: MessagesSquare,
  token_cogs_bleed: Banknote,
  latency_cls_spike: Gauge,
  release_event: GitBranch,
};
type Row = Issue | Signal;
const rowId = (r: Row) => ("signal_id" in r ? r.signal_id : r.id);
const rowTitle = (row: Row) =>
  answerText(
    row.title,
    "signal_type" in row ? answerText(row.body, seriesLabel(row.signal_type)) : "Untitled issue",
  );
export const timestamp = (s: string) => (/^\d{4}-\d\d-\d\d /.test(s) ? s.replace(" ", "T") + "Z" : s);
const clock = (local: boolean) =>
  new Intl.DateTimeFormat("en-GB", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    timeZone: local ? undefined : "UTC",
  });
const utcTime = clock(false),
  localTime = clock(true);
const formatTime = (s: string, local: boolean) =>
  (local ? localTime : utcTime).format(new Date(timestamp(s)));

// Both row endpoints expose the opaque cursor in the response header.
async function loadRows<T extends Row>(url: string, signal?: AbortSignal) {
  const response = await fetch(url, {
    headers: requestHeaders(),
    signal: signal ?? AbortSignal.timeout(30000),
    cache: "no-store",
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    const message = error?.detail ?? error?.message;
    throw new ApiError(
      typeof message === "string" ? message : "Could not load results (" + response.status + ")",
      response.status,
      error,
    );
  }
  return { rows: (await response.json()) as T[], next: response.headers.get("X-Next-Cursor") };
}

function SignalResultsGuide({ raw, signals }: { raw: boolean; signals: number }) {
  const { params, setParams, session, go } = useApp();
  const filtered = !!effectiveQuery(params).trim();
  const pinned = !!params.get("pin");
  const canImport = !session.read_only && session.role !== "viewer";
  const range = interval(params);
  const expand = (range.get("from") !== "now-90d" || range.get("to") !== "now") && (
    <button className="btn" onClick={() => setParams({ from: "now-90d", to: "now" })}>
      Search last 90 days
    </button>
  );
  const clear = (
    <button className="btn" onClick={() => setParams({ q: null, pin: null })}>
      {pinned ? "Clear all filters" : "Clear query"}
    </button>
  );
  if (!raw && signals > 0) {
    const count = num(signals) + (signals === 1 ? " signal" : " signals");
    return (
      <Guidance
        compact
        icon={Layers3}
        title="No clustered issues in this view"
        description={`Inspect ${count} individually to see the original events, sources and timestamps.`}
        action={
          <button
            className="btn primary"
            onClick={() =>
              setParams({ mode: "raw_signals", sort: null, cols: null, widths: null, drawer: null })
            }
          >
            <Activity /> View raw signals
          </button>
        }
        secondary={filtered ? clear : expand}
      />
    );
  }
  if (filtered) {
    return (
      <Guidance
        compact
        icon={SearchX}
        title={raw ? "No signals match this view" : "No issues match this view"}
        description={
          pinned
            ? "Pinned filters apply across the workspace. Remove them to search all sources in this time range."
            : "Clear your query to see everything in this time range."
        }
        action={clear}
        secondary={
          pinned && params.get("q") ? (
            <button className="btn" onClick={() => setParams({ q: null })}>
              Keep pinned filters
            </button>
          ) : (
            expand
          )
        }
      />
    );
  }
  return (
    <Guidance
      helper="scout"
      title="No signals in this time range"
      description={
        canImport
          ? "Import customer feedback or a CSV of events. You can inspect each signal here and see which ones form an issue."
          : "This workspace is read-only for you. Ask a teammate with write access to import feedback or connect a source."
      }
      action={
        canImport ? (
          <button className="btn primary" onClick={() => go("/sources", { setup: "import" })}>
            <Upload /> Import signals
          </button>
        ) : (
          <button className="btn" onClick={() => go("/sources")}>
            View data sources
          </button>
        )
      }
      secondary={expand}
    />
  );
}

export function Signals() {
  return useApp().params.get("mode") === "ai_traces" ? <TraceExplorer /> : <SignalExplorer />;
}
function SignalExplorer() {
  const rowProbe = useRef<RowProbe>(null);
  const previewRow = useCallback((row?: Row) => {
    rowProbe.current?.(
      row ? Date.parse(timestamp("signal_id" in row ? row.timestamp : row.last_seen_at)) : undefined,
    );
  }, []);
  const { params, setParams, toast, go, session } = useApp();
  const compact = useMedia("(max-width: 900px)");
  const raw = params.get("mode") === "raw_signals",
    triage = params.get("triage") === "1",
    live = params.get("live") === "1";
  const range = interval(params),
    query = effectiveQuery(params);
  const sort = params.get("sort") || (raw ? "timestamp:desc" : "arr_at_risk_usd:desc");
  const search = new URLSearchParams(range);
  search.set("q", query);
  search.set("limit", "250");
  search.set("group_by", params.get("stack") || "signal_type");
  if (raw) search.set("sort", sort);
  const blocked = conflicts(params, params.get("q") || "").length > 0;
  const result = useData<Explore>(blocked ? null : "/v1/signals/explore?" + search, true);
  const issueQuery = new URLSearchParams(range);
  issueQuery.set("q", query);
  issueQuery.set("limit", "500");
  issueQuery.set("sort", sort);
  const allIssues = useSWR(
    raw || blocked ? null : "/v1/issues?" + issueQuery,
    (key: string) => loadRows<Issue>(key),
    { keepPreviousData: true, shouldRetryOnError: false, revalidateOnFocus: false },
  );
  const [now] = useState(Date.now);
  const control = new URLSearchParams(range);
  const comparing = params.get("compare") !== "none";
  const prior = new URLSearchParams(control);
  control.set("q", query);
  const group = new URLSearchParams(control);
  const predicate = params.get("triageGroup") || "severity:(critical OR high)";
  group.set(
    "q",
    [query, predicate]
      .filter(Boolean)
      .map((c) => "(" + c + ")")
      .join(" AND "),
  );
  if (comparing) {
    const a = range.get("from") ?? "now-7d",
      b = range.get("to") ?? "now";
    const reference = { a: epoch(a, now), b: epoch(b, now) };
    prior.set("from", String(2 * reference.a - reference.b));
    prior.set("to", String(reference.a));
    prior.set("q", query);
  }
  const baseline = useData<Facets>(triage && !blocked ? "/v1/signals/facets?" + control : null);
  const anomaly = useData<Facets>(triage && !blocked ? "/v1/signals/facets?" + group : null);
  const comparison = useData<Bucket[]>(
    comparing && !blocked
      ? "/v1/signals/histogram?" +
          prior +
          "&group_by=" +
          encodeURIComponent(params.get("stack") || "signal_type")
      : null,
  );
  const views = useData<SavedView[]>("/v1/views");
  const canExport = ["owner", "product_lead", "engineer"].includes(session.role);
  const canSave = !session.read_only && canExport;
  const view = views.data?.find((v) => v.id === params.get("view") && v.route === "/signals");
  const saved = view ? viewPatch(view) : null;
  const modified = saved && ["q", ...viewKeys].some((k) => (params.get(k) ?? "") !== String(saved[k] ?? ""));
  const saveData = { route: "/signals", pql_query: params.get("q") ?? "", view_config: viewConfig(params) };
  const resetView = () => {
    if (saved) setParams({ ...Object.fromEntries(viewKeys.map((k) => [k, null])), ...saved, drawer: null });
  };
  const [modal, setModal] = useState(""),
    [busy, setBusy] = useState(false);
  const [viewSearch, searchViews] = useState("");
  const [removing, setRemoving] = useState<SavedView>();
  const [modalError, setModalError] = useState("");
  const [format, setFormat] = useState("");
  const matchedViews = views.data?.filter((v) =>
    [v.name, v.pql_query, v.route].join(" ").toLowerCase().includes(viewSearch.trim().toLowerCase()),
  );
  function showModal(value: string) {
    setModalError("");
    searchViews("");
    setModal(value);
  }
  const [liveError, setLiveError] = useState(false);
  const source = blocked ? undefined : result.data;
  const stateError = (!raw && allIssues.error?.message) || result.error;
  const forbidden = result.status === 403 || (!raw && allIssues.error?.status === 403);
  const invalid =
    [400, 422].includes(result.status ?? 0) || (!raw && [400, 422].includes(allIssues.error?.status));
  const awaitingRows = result.loading || (!raw && allIssues.isLoading);
  const filteredEmpty =
    !!query.trim() &&
    !blocked &&
    !awaitingRows &&
    !stateError &&
    !modal &&
    !params.has("drawer") &&
    source &&
    (raw ? !source.pagination.total : allIssues.data?.rows.length === 0);
  useInsight(
    filteredEmpty && source
      ? source.pagination.total > 0
        ? {
            id: "signals-ungrouped",
            helper: "scout",
            priority: 2,
            message: "No issues matched, but I found raw signals worth checking.",
            question:
              "Which patterns repeat in these raw signals? Check whether they span accounts before suggesting a new issue.",
          }
        : {
            id: "signals-empty-filter",
            helper: "scout",
            priority: 3,
            message: "No matches. I’d loosen one filter at a time.",
            question:
              "This signal search came back empty. Which filter or date range would you change first to find related evidence while keeping the search focused?",
          }
      : null,
  );
  const emptyWindow =
    !query &&
    !awaitingRows &&
    !stateError &&
    source?.pagination.total === 0 &&
    (raw || allIssues.data?.rows.length === 0) &&
    !comparison.data?.some((bucket) => bucket.count);
  const showFacets = params.has("facets") ? params.get("facets") === "1" : !compact && !emptyWindow;
  const key = search.toString() + "-" + sort + "-" + raw;
  const reload = useCallback(() => {
    result.reload();
    if (!raw) void allIssues.mutate();
  }, [result.reload, allIssues.mutate, raw]);
  useEffect(() => {
    if (!live || blocked) return;
    const sse = new EventSource(
      "/v1/signals/stream?q=" +
        encodeURIComponent(query) +
        "&workspace_id=" +
        encodeURIComponent(session.workspace_id),
    );
    let pending = 0;
    sse.onopen = () => setLiveError(false);
    sse.onmessage = () => {
      if (!pending)
        pending = window.setTimeout(() => {
          reload();
          pending = 0;
        }, 350);
    };
    sse.onerror = () => setLiveError(true);
    return () => {
      sse.close();
      clearTimeout(pending);
    };
  }, [live, blocked, query, reload, session.workspace_id]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        (e.target as HTMLElement).closest("textarea,select,input,[contenteditable],dialog,[role=dialog]")
      )
        return;
      if (e.key === "]" && allowLetters()) {
        e.preventDefault();
        setParams({ facets: showFacets ? 0 : 1 });
      }
      if (canSave && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        showModal("save");
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [showFacets, canSave, setParams]);
  function cancelRemoval() {
    if (busy) return;
    setModalError("");
    setRemoving(undefined);
  }
  async function removeSavedView() {
    if (!removing || busy || !canSave || removing.owner_user_id !== session.user.id) return;
    setModalError("");
    setBusy(true);
    try {
      await api("/v1/views/" + removing.id, undefined, "DELETE");
      if (params.get("view") === removing.id) setParams({ view: null });
      setRemoving(undefined);
      views.reload();
      setModal("");
      toast("Saved view deleted.");
    } catch (err) {
      setModalError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function download(format: string) {
    if (busy) return;
    setFormat(format);
    setModalError("");
    setBusy(true);
    try {
      const res = await fetch("/v1/signals/export", {
        method: "POST",
        headers: { ...requestHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ q: query, ...Object.fromEntries(range), format, ...(raw ? { sort } : {}) }),
      });
      if (!res.ok) {
        const problem = await res.json().catch(() => null);
        throw new Error(problem?.detail ?? problem?.message ?? "Export failed (" + res.status + ")");
      }
      const url = URL.createObjectURL(await res.blob()),
        a = document.createElement("a");
      a.href = url;
      a.download = "signals." + format;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      setModal((value) => (value === "export" ? "" : value));
      toast("Download started");
    } catch (err) {
      setModalError((err as Error).message);
    } finally {
      setBusy(false);
      setFormat("");
    }
  }
  return (
    <div className="signals-page">
      <PageHeading title="Signals" refresh={reload}>
        <button
          className="btn square"
          onClick={() => showModal("views")}
          aria-haspopup="dialog"
          aria-label="Saved views"
          title="Saved views"
        >
          <Bookmark />
        </button>
        <button
          className="btn square"
          onClick={() => showModal("save")}
          aria-haspopup="dialog"
          aria-label="Save view"
          disabled={!canSave}
          title={canSave ? "Save view (⌘ / Ctrl + S)" : "Saving views requires workspace write access"}
        >
          <Save />
        </button>
        <button
          className="btn square"
          onClick={() => showModal("export")}
          aria-haspopup="dialog"
          disabled={blocked || !canExport}
          aria-label="Export signals"
          title={
            !canExport
              ? "Export requires an engineer, product lead or owner role"
              : blocked
                ? "Resolve conflicting filters to export"
                : "Export signals"
          }
        >
          <Download />
        </button>
      </PageHeading>
      {view && (
        <div className="view-state row">
          <Bookmark size={14} />
          <strong>{view.name}</strong>
          {modified && (
            <>
              <span className="muted">Modified</span>
              <button className="btn" onClick={resetView}>
                Reset
              </button>
              {canSave && session.user.id === view.owner_user_id && (
                <button
                  className="btn"
                  disabled={busy}
                  onClick={async () => {
                    try {
                      setBusy(true);
                      await api("/v1/views/" + view.id, saveData, "PATCH");
                      views.reload();
                      toast("View updated");
                    } catch (err) {
                      toast((err as Error).message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Update view
                </button>
              )}
            </>
          )}
          <button
            className="icon-btn"
            aria-label="Leave saved view"
            onClick={() => setParams({ view: null })}
          >
            <X />
          </button>
        </div>
      )}
      <QueryFilterBar facets={source?.facets ?? {}} />
      {!emptyWindow && (
        <TelemetryHistogram
          rowProbe={rowProbe}
          loading={result.loading}
          previous={comparison.data}
          data={source?.histogram ?? []}
          releases={source?.releases ?? []}
        />
      )}
      {comparing && comparison.error && (
        <p className="row" role="alert">
          {comparison.error}
          <button className="btn" onClick={comparison.reload}>
            Retry comparison
          </button>
        </p>
      )}
      {triage && !blocked && (
        <TriageReport
          sample={anomaly.data}
          baseline={baseline.data}
          error={anomaly.error || baseline.error}
          predicate={predicate}
        />
      )}
      <div
        aria-busy={result.refreshing || (!raw && allIssues.isValidating)}
        className={"explorer" + (showFacets ? " with-facets" : "")}
      >
        {showFacets && (
          <FacetSidebar facets={anomaly.data ?? source?.facets ?? {}} baseline={baseline.data} />
        )}
        <div className="result-stack">
          <div className="results-tools">
            <button
              className="icon-btn"
              onClick={() => setParams({ facets: showFacets ? 0 : 1 })}
              aria-expanded={showFacets}
              aria-label={showFacets ? "Hide filters" : "Show filters"}
              aria-controls={showFacets ? "signal-facets" : undefined}
              title={showFacets ? "Hide filters (])" : "Show filters (])"}
            >
              <PanelLeft />
            </button>
            <SegmentedControl
              size="sm"
              aria-label="Results"
              value={raw ? "raw_signals" : "clustered_issues"}
              onValueChange={(mode) =>
                setParams({ mode, sort: null, cols: null, widths: null, drawer: null })
              }
              items={[
                {
                  value: "clustered_issues",
                  icon: <Layers3 />,
                  label: (
                    <>
                      Issues
                      {!raw && allIssues.data && !awaitingRows && !stateError && !blocked && (
                        <small>
                          {num(allIssues.data.rows.length)}
                          {allIssues.data.next && "+"}
                        </small>
                      )}
                    </>
                  ),
                },
                {
                  value: "raw_signals",
                  icon: <Activity />,
                  label: (
                    <>
                      Raw signals
                      {source && !result.loading && !result.error && (
                        <small>{num(source.pagination.total)}</small>
                      )}
                    </>
                  ),
                },
                { value: "ai_traces", label: "AI answers" },
              ]}
            />
            <div className="actions">
              <button
                className="btn"
                title="Triage"
                onClick={() => setParams({ triage: triage ? 0 : 1, facets: 1 })}
                aria-pressed={triage}
              >
                <ChartNoAxesCombined />
                <span>Triage</span>
              </button>
              {!raw && (
                <button
                  className="btn"
                  aria-label="Show AI changes"
                  aria-pressed={params.get("aiDiffs") !== "0"}
                  title={params.get("aiDiffs") === "0" ? "Show AI changes" : "Hide AI changes"}
                  onClick={() => setParams({ aiDiffs: params.get("aiDiffs") === "0" ? 1 : 0 })}
                >
                  <GitCompareArrows />
                  <span>AI changes</span>
                </button>
              )}
              <button
                className="btn live-control"
                disabled={blocked}
                data-reconnecting={live && liveError}
                aria-label={live ? (liveError ? "Reconnecting" : "Pause") : "Live"}
                title={live ? "Pause live updates" : "Start live updates"}
                onClick={() => setParams({ live: live ? 0 : 1, ...(!live ? { to: "now" } : {}) })}
                aria-pressed={live}
              >
                <i className="state-icons" aria-hidden="true" data-alternate={live}>
                  <Play />
                  <Pause />
                </i>
                <span>{live ? (liveError ? "Reconnecting" : "Pause") : "Live"}</span>
              </button>
              <button
                className="btn square"
                aria-label="Visible columns"
                aria-haspopup="dialog"
                title="Visible columns"
                disabled={!!stateError || awaitingRows || !source || (!raw && !allIssues.data)}
                onClick={() => showModal("cols")}
              >
                <Columns3 />
              </button>
            </div>
          </div>
          {blocked ? (
            <State>Resolve the pinned filter conflict to continue.</State>
          ) : stateError ? (
            <div className="result-guide">
              <Guidance
                compact
                error
                icon={forbidden ? LockKeyhole : AlertCircle}
                title={
                  forbidden
                    ? "Access required"
                    : invalid
                      ? "Check your filters and dates"
                      : "Couldn’t load results"
                }
                description={forbidden ? "Ask the workspace owner for access to these signals." : stateError}
                action={
                  invalid ? (
                    <button
                      className="btn"
                      onClick={() =>
                        setParams({ from: null, to: null, q: null, pin: null, sort: null, stack: null })
                      }
                    >
                      <RotateCcw /> Reset search and dates
                    </button>
                  ) : (
                    <button
                      className="btn"
                      onClick={reload}
                      disabled={result.refreshing || allIssues.isValidating}
                    >
                      <RotateCcw /> Try again
                    </button>
                  )
                }
                secondary={
                  !forbidden &&
                  !invalid &&
                  query && (
                    <button className="btn" onClick={() => setParams({ q: null, pin: null })}>
                      Clear all filters
                    </button>
                  )
                }
              />
            </div>
          ) : awaitingRows || !source || (!raw && !allIssues.data) ? (
            <State>
              <Spinner label={raw ? "Loading signals" : "Loading issues"} />
            </State>
          ) : (
            <VirtualizedSignalTable
              key={key}
              previewRow={previewRow}
              raw={raw}
              issues={allIssues.data?.rows ?? []}
              issueCursor={allIssues.data?.next ?? null}
              source={source}
              query={(raw ? search : issueQuery).toString()}
              sort={sort}
              modal={modal}
              close={() => setModal("")}
              onChange={reload}
            />
          )}
        </div>
      </div>
      {modal === "save" && (
        <Dialog title="Save view" busy={busy} close={() => setModal("")}>
          <form
            className="stack"
            onSubmit={async (e) => {
              e.preventDefault();
              if (busy) return;
              const form = new FormData(e.currentTarget);
              const name = String(form.get("name") ?? "").trim();
              if (!name) {
                setModalError("Enter a name for this view.");
                return;
              }
              setModalError("");
              setBusy(true);
              try {
                const created = await api<SavedView>("/v1/views", {
                  name,
                  ...saveData,
                  is_shared: form.has("share"),
                });
                views.reload();
                setParams({ view: created.id });
                toast("View saved");
                setModal((value) => (value === "save" ? "" : value));
              } catch (err) {
                setModalError((err as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <label htmlFor="saved-view-name">View name</label>
            <input
              id="saved-view-name"
              className="field"
              autoFocus
              name="name"
              required
              maxLength={120}
              placeholder="e.g. Checkout regressions"
              onChange={() => setModalError("")}
              aria-describedby="saved-view-scope"
            />
            <small className="muted" id="saved-view-scope">
              Includes the current filters, time range, chart and columns.
            </small>
            <Checkbox name="share">Share with workspace</Checkbox>
            {modalError && (
              <p className="loss" role="alert">
                {modalError}
              </p>
            )}
            <button className="btn primary" disabled={busy}>
              {busy ? <Spinner size="sm" label="Saving" /> : <Bookmark />}
              Save view
            </button>
          </form>
        </Dialog>
      )}
      {modal === "views" && (
        <Dialog title="Saved views" close={() => setModal("")}>
          {views.error || !views.data ? (
            <State error={views.error} retry={views.reload} />
          ) : !views.data.length ? (
            <div className="stack">
              <p className="muted">
                {canSave
                  ? "Save the current filters to open them again here."
                  : "No saved views have been shared with you."}
              </p>
              {canSave && (
                <button className="btn" onClick={() => showModal("save")}>
                  <Bookmark />
                  Save current view
                </button>
              )}
            </div>
          ) : (
            <>
              {(views.data.length > 4 || viewSearch) && (
                <input
                  className="field"
                  type="search"
                  aria-label="Search saved views"
                  placeholder="Find a view or filter…"
                  value={viewSearch}
                  onChange={(e) => searchViews(e.target.value)}
                />
              )}
              <div className="saved-view-list">
                {!matchedViews?.length && (
                  <div className="between wrap">
                    <p role="status" className="muted">
                      No matching views.
                    </p>
                    <button className="btn" onClick={() => searchViews("")}>
                      Clear search
                    </button>
                  </div>
                )}
                {matchedViews?.map((v) => (
                  <div key={v.id} className="saved-view-item">
                    <button
                      aria-label={v.name}
                      aria-current={view?.id === v.id ? "page" : undefined}
                      onClick={() => {
                        go(v.route, {
                          ...Object.fromEntries(viewKeys.map((key) => [key, null])),
                          ...viewPatch(v),
                        });
                        setModal("");
                      }}
                    >
                      {v.is_shared ? <Users aria-label="Shared" /> : <Bookmark aria-label="Private" />}
                      <span>
                        <b>{v.name}</b>
                        <small>
                          {v.route.replace(/^\//, "")}
                          {v.pql_query && " · " + v.pql_query}
                        </small>
                      </span>
                      <ChevronRight />
                    </button>
                    {canSave && session.user.id === v.owner_user_id && (
                      <button
                        className="icon-btn"
                        aria-label={"Delete " + v.name}
                        title="Delete view"
                        disabled={busy}
                        onClick={() => {
                          setModalError("");
                          setRemoving(v);
                        }}
                      >
                        <Trash2 />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              {!removing && modalError && (
                <p role="alert" className="loss">
                  {modalError}
                </p>
              )}
            </>
          )}
        </Dialog>
      )}
      {removing && (
        <Dialog title="Delete saved view?" close={cancelRemoval} busy={busy}>
          <p className="saved-view-warning">
            Delete <strong>“{removing.name}”</strong>
            {removing.is_shared ? " for everyone in this workspace" : ""}? Your signals and the current
            filters will stay in place.
          </p>
          {modalError && (
            <p role="alert" className="loss">
              {modalError}
            </p>
          )}
          <div className="actions saved-view-confirm">
            <button className="btn" type="button" disabled={busy} onClick={cancelRemoval}>
              Cancel
            </button>
            <button className="btn primary" disabled={busy} type="button" onClick={removeSavedView}>
              {busy ? <Spinner size="sm" label="Deleting" /> : <Trash2 />}
              Delete view
            </button>
          </div>
        </Dialog>
      )}
      {modal === "export" && (
        <Dialog title="Export raw signals" busy={busy} close={() => setModal("")}>
          <p className="muted">Download up to 50,000 matching signals in this window.</p>
          <div className="signal-formats">
            {[
              { id: "csv", icon: FileSpreadsheet, detail: "For spreadsheets" },
              { id: "ndjson", icon: FileJson2, detail: "One JSON object per line" },
            ].map(({ id, icon: Icon, detail }) => (
              <button
                key={id}
                disabled={busy}
                aria-label={"Download " + id.toUpperCase()}
                onClick={() => download(id)}
              >
                <Icon />
                <span>
                  <b>Download {id.toUpperCase()}</b>
                  <small>{detail}</small>
                </span>
                {format === id ? <Spinner size="sm" label="Exporting" /> : <Download />}
              </button>
            ))}
          </div>
          {modalError && (
            <p role="alert" className="loss">
              {modalError}
            </p>
          )}
        </Dialog>
      )}
    </div>
  );
}
const aliases: Record<string, string> = {
  severity: "severity",
  signal_type: "signal",
  surface_slug: "surface",
  source: "source",
  release_sha: "release",
  latency_ms: "latency_ms",
  account_arr_usd: "arr",
  cost_usd: "ai_cost",
};
const baseWidth = 36;
type CellMenu = { row: Row; field: string };
const cellValue = (row: Row, field: string) => String(Reflect.get(row, field) ?? "");

const SignalRow = memo(function SignalRow({
  index,
  start,
  height,
  template,
  selected,
  active,
  label,
  cells,
  open,
  toggle,
  setMenu,
}: {
  index: number;
  start: number;
  height: number;
  template: string;
  selected: boolean;
  active: boolean;
  label: string;
  cells: Cell<Row, unknown>[];
  open: (i: number) => void;
  toggle: (i: number, range: boolean) => void;
  setMenu: (menu: CellMenu) => void;
}) {
  return (
    <div
      role="row"
      id={"result-" + index}
      aria-rowindex={index + 2}
      aria-selected={selected}
      className="virtual-row"
      data-active={active}
      style={{
        height,
        gridTemplateColumns: template,
        transform: "translate3d(0," + start + "px,0)",
      }}
      onClick={() => open(index)}
    >
      <div role="gridcell" onClick={(e) => e.stopPropagation()}>
        <Checkbox
          aria-label={"Select " + label}
          checked={selected}
          onClick={(e) => {
            if (e.shiftKey) {
              e.preventDefault();
              toggle(index, true);
            }
          }}
          onCheckedChange={() => toggle(index, false)}
        />
      </div>
      {cells.map((cell) => (
        <div
          role="gridcell"
          data-field={cell.column.id}
          key={cell.id}
          onContextMenu={(e) => {
            if (!cellValue(cell.row.original, cell.column.id)) return;
            e.preventDefault();
            setMenu({ row: cell.row.original, field: cell.column.id });
          }}
        >
          {flexRender(cell.column.columnDef.cell, cell.getContext())}
        </div>
      ))}
    </div>
  );
});

function VirtualizedSignalTable({
  previewRow,
  raw,
  source,
  issues,
  issueCursor,
  query,
  sort,
  modal,
  close,
  onChange,
}: {
  previewRow: (row?: Row) => void;
  raw: boolean;
  source: Explore;
  issues: Issue[];
  issueCursor: string | null;
  query: string;
  sort: string;
  modal: string;
  close: () => void;
  onChange: () => void;
}) {
  const { params, setParams, ask, toast, session } = useApp();
  useEffect(() => () => previewRow(), [previewRow]);
  const wrap = useRef<HTMLDivElement>(null);
  const [cursor, setCursor] = useState(-1),
    [selected, select] = useState<Set<string>>(new Set()),
    anchor = useRef(0);
  const [more, setMore] = useState<{ first: Row[]; rows: Row[]; next: string | null }>();
  const [pageError, setPageError] = useState("");
  const [menu, setMenu] = useState<CellMenu>();
  const [mergeTarget, chooseMergeTarget] = useState("");
  const [merging, setMerging] = useState(false);
  const [mergeError, setMergeError] = useState("");
  const canMerge = !session.read_only && ["owner", "product_lead"].includes(session.role);
  const value = menu ? cellValue(menu.row, menu.field) : "";
  const property = menu ? aliases[menu.field] : null;
  const loading = useRef(false);
  const init = useRef(new Date().toISOString());
  const live = params.get("live") === "1";
  const first = raw ? source.signals : issues;
  const rows: Row[] = more?.first === first ? more.rows : first;
  const largestRisk = useMemo(
    () =>
      raw
        ? 0
        : rows.reduce(
            (largest, row) =>
              "arr_at_risk_usd" in row ? Math.max(largest, Number(row.arr_at_risk_usd) || 0) : largest,
            0,
          ),
    [raw, rows],
  );
  // Live updates can evict rows. Never act on a selection that is no longer in the table.
  useEffect(() => {
    if (!selected.size) return;
    const present = new Set(rows.map(rowId));
    const retained = [...selected].filter((id) => present.has(id));
    if (retained.length !== selected.size) {
      select(new Set(retained));
      chooseMergeTarget("");
    }
  }, [rows, selected]);
  const next = more?.first === first ? more.next : raw ? source.pagination.next_cursor : issueCursor;
  const changes = useData<Mutation[]>(
    !raw && rows.length && params.get("aiDiffs") !== "0"
      ? "/v1/ai/mutations?target_entity_type=clustered_issue"
      : null,
  );
  // A docked inspector can leave less space than a tablet. Fit whole columns to
  // the grid itself, preserving explicit column choices and all cell actions.
  const [space, setSpace] = useState(Infinity);
  useLayoutEffect(() => {
    const grid = wrap.current;
    if (!grid) return;
    const measure = () => setSpace(grid.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    return () => observer.disconnect();
  }, [!!rows.length]);
  const narrow = space < 544;
  const colParam = params.get("cols");
  const showContext = narrow && !colParam;
  const changesByIssue = useMemo(() => {
    const pending = new Map<string, Mutation>();
    for (const change of changes.data ?? []) {
      const id = change.target_entity_id;
      if (id && !pending.has(id) && change.status === "proposed") pending.set(id, change);
    }
    return pending;
  }, [changes.data]);
  const local = params.get("tz") !== "UTC";
  const cols = useMemo(() => {
    const defs: ColumnDef<Row>[] = [];
    const add = (
      id: string,
      header: string,
      size: number,
      show: (row: Row) => ReactNode,
      sortable = true,
    ) => {
      defs.push({ id, header, size, cell: (ctx) => show(ctx.row.original), enableSorting: sortable });
    };
    if (raw)
      add("timestamp", "Time" + (local ? "" : " · UTC"), 154, (r) => (
        <code>{formatTime((r as Signal).timestamp, local)}</code>
      ));
    add("severity", "Severity", 92, (r) => <SeverityPill value={r.severity} />);
    add(raw ? "signal_type" : "title", raw ? "Signal" : "Issue", narrow ? 138 : raw ? 260 : 264, (r) => {
      const mutation = changesByIssue.get(rowId(r));
      const title = rowTitle(r);
      const Glyph = ("signal_type" in r && signalIcons[r.signal_type]) || Activity;
      const when = showContext && "signal_type" in r ? formatTime(r.timestamp, local) : "";
      return (
        <div className="row-name">
          {"signal_type" in r && (
            <span
              className="signal-glyph"
              style={{ color: seriesColor(r.signal_type) }}
              title={seriesLabel(r.signal_type)}
            >
              <Glyph size={15} aria-hidden />
            </span>
          )}
          <div className="row-identity">
            <button
              className="row-title"
              title={title}
              aria-description={raw ? "View this signal" : "Review this issue and see the next step"}
            >
              {title}
            </button>
            {!showContext && "unique_accounts_count" in r && (
              <span className="row-context">
                <Users aria-hidden size={13} /> {num(r.unique_accounts_count)}{" "}
                {r.unique_accounts_count === 1 ? "account" : "accounts"}
                {r.surface_name && " · " + r.surface_name}
                {r.release_version && " · " + r.release_version}
              </span>
            )}
            {showContext && (
              <small>
                {"signal_type" in r ? (
                  <>
                    <span>{when.slice(0, -8)}</span>
                    {when.slice(-8)}
                    {local ? "" : " UTC"} · {sourceLabel(r.source)}
                  </>
                ) : (
                  <>
                    {money(r.arr_at_risk_usd)}
                    {" at risk"}
                    <span> · {num(r.signal_count)} signals</span>
                  </>
                )}
              </small>
            )}
          </div>
          {mutation && <DiffChip mutation={mutation} onChange={changes.reload} />}
          <button
            className="cell-menu-toggle"
            aria-label={"Cell actions for " + title}
            title="Cell actions (Shift + F10)"
            aria-haspopup="dialog"
            onClick={(e) => {
              e.stopPropagation();
              setMenu({ row: r, field: "signal_type" in r ? "signal_type" : "title" });
            }}
          >
            <Ellipsis size={15} />
          </button>
        </div>
      );
    });
    add(
      "surface_slug",
      "Surface",
      129,
      (r) => {
        const slug = Reflect.get(r, "surface_slug") as string | undefined;
        const name = ("surface_name" in r && r.surface_name) || slug || "Unmapped";
        return <code title={name}>{name}</code>;
      },
      raw,
    );
    if (raw) {
      add("source", "Source", 132, (r) => sourceLabel((r as Signal).source) || "Unspecified");
      add("account_arr_usd", "Account ARR", 108, (r) => {
        const value = (r as Signal).account_arr_usd;
        return value == null ? "—" : money(value);
      });
      add("latency_ms", "Latency", 93, (r) => {
        const value = (r as Signal).latency_ms;
        return value == null ? "—" : num(Math.round(value)) + " ms";
      });
      add(
        "release_sha",
        "Release",
        115,
        (r) => (
          <code title={(r as Signal).release_sha}>
            {(r as Signal).release_version || ((r as Signal).release_sha ? "Linked release" : "—")}
          </code>
        ),
        false,
      );
      add("cost_usd", "AI cost", 95, (r) => {
        const value = (r as Signal).cost_usd;
        if (value == null) return "—";
        return value > 0 && value < 0.01 ? "<$0.01" : "$" + Number(value).toFixed(2);
      });
    } else {
      add("arr_at_risk_usd", "At risk", 108, (r) => (
        <b className="issue-risk" title="Annual revenue at risk relative to the largest loaded issue">
          {money((r as Issue).arr_at_risk_usd)}
          {largestRisk > 0 && (
            <span aria-hidden>
              <i style={{ width: ((Number((r as Issue).arr_at_risk_usd) || 0) / largestRisk) * 100 + "%" }} />
            </span>
          )}
        </b>
      ));
      add("signal_count", "Signals", 76, (r) => num((r as Issue).signal_count));
      add("impact_score", "Impact", 92, (r) => (
        <span className="impact-score">
          <Meter value={(r as Issue).impact_score} segments={8} showValue={false} aria-label="Impact score" />
          {num((r as Issue).impact_score)}
        </span>
      ));
      add("last_seen_at", "Last seen", 86, (r) => (
        <time dateTime={(r as Issue).last_seen_at}>{timeAgo((r as Issue).last_seen_at)}</time>
      ));
    }
    return defs;
  }, [raw, narrow, showContext, changesByIssue, local, changes.reload, largestRisk]);
  // Keep the table's visible cell arrays stable during scrolling. A new column
  // definition (e.g. a proposal or time-zone change) invalidates the cached rows.
  const columnState = useMemo(() => {
    const required = raw ? "signal_type" : "title";
    const priority = raw
      ? [
          "severity",
          required,
          "timestamp",
          "source",
          "surface_slug",
          "account_arr_usd",
          "latency_ms",
          "release_sha",
          "cost_usd",
        ]
      : ["severity", required, "arr_at_risk_usd", "signal_count", "last_seen_at"];
    const defaults = new Set<string>();
    let remaining = space - baseWidth;
    const sorted = sort.split(":")[0];
    // Preserve a chosen sort indicator whenever its column fits.
    if (sorted && !priority.includes(sorted) && cols.some((column) => column.id === sorted))
      priority.push(sorted);
    if (sorted && priority.includes(sorted) && priority.indexOf(sorted) > 2) {
      priority.splice(priority.indexOf(sorted), 1);
      priority.splice(2, 0, sorted);
    }
    for (const id of priority) {
      const size = cols.find((col) => col.id === id)?.size ?? 0;
      if ((narrow || size > remaining) && id !== "severity" && id !== required) continue;
      remaining -= size;
      defaults.add(id);
    }
    const visible = colParam?.split(",") ?? cols.map((col) => col.id!).filter((id) => defaults.has(id));
    return {
      columnOrder: visible,
      columnVisibility: Object.fromEntries(
        cols.map((c) => [c.id!, visible.includes(c.id!) || c.id === required]),
      ),
    };
  }, [colParam, narrow, space, raw, cols, sort]);
  const widths: Record<string, number> = Object.fromEntries(
    (params.get("widths") ?? "").split(",").flatMap((pair) => {
      const [field, width] = pair.split(":");
      return field && cols.some((c) => c.id === field) && Number.isFinite(Number(width))
        ? [[field, Math.max(76, Math.min(640, Number(width)))]]
        : [];
    }),
  );
  const sizeField = (id: string, w?: number) => {
    if (w === undefined) delete widths[id];
    else widths[id] = Math.max(76, Math.min(640, Math.round(w)));
    setParams({
      widths: Object.entries(widths)
        .map(([k, v]) => k + ":" + v)
        .join(","),
    });
  };
  const resizing = useRef({ x: 0, width: 0, pointer: -1 });
  const table = useReactTable({
    data: rows,
    columns: cols,
    getCoreRowModel: getCoreRowModel(),
    getRowId: rowId,
    state: {
      columnSizing: widths,
      ...columnState,
    },
  });
  const model = table.getRowModel().rows,
    columns = table.getVisibleLeafColumns();
  const template =
    baseWidth +
    "px " +
    columns
      .map((c) =>
        ["signal_type", "title"].includes(c.id)
          ? "minmax(var(--column-" + c.id + "," + c.getSize() + "px),1fr)"
          : "var(--column-" + c.id + "," + c.getSize() + "px)",
      )
      .join(" ");
  const minWidth = baseWidth + table.getTotalSize();
  const brief = (params.get("density") || document.documentElement.dataset.density) === "brief";
  const height = showContext ? (brief ? 84 : 74) : !raw ? (brief ? 64 : 54) : brief ? 44 : 32;
  const virtual = useVirtualizer({
    count: model.length,
    getScrollElement: () => wrap.current,
    estimateSize: () => height,
    overscan: 10,
  });
  useEffect(() => virtual.measure(), [height, virtual]);
  const items = virtual.getVirtualItems();
  const tail = items.at(-1)?.index ?? 0;
  useEffect(() => {
    if (!next || loading.current || tail < model.length - 32 || pageError || live) return;
    const controls = new AbortController();
    loading.current = true;
    const search = new URLSearchParams(query);
    search.set("cursor", next);
    if (search.get("to") === "now") search.set("to", init.current);
    if (search.get("from")?.startsWith("now-") && source.histogram[0])
      search.set("from", source.histogram[0].timestamp);
    loadRows<Row>((raw ? "/v1/signals?" : "/v1/issues?") + search, controls.signal)
      .then((chunk) => {
        if (!controls.signal.aborted) setMore({ first, rows: [...rows, ...chunk.rows], next: chunk.next });
      })
      .catch((e) => {
        if (!controls.signal.aborted) setPageError(e.message);
      })
      .finally(() => {
        if (!controls.signal.aborted) loading.current = false;
      });
    return () => {
      controls.abort();
      loading.current = false;
    };
  }, [next, tail >= model.length - 32, source, first, pageError, live]);
  const open = useCallback(
    (i: number) => {
      const row = rows[i];
      if (row) {
        setCursor(i);
        setParams({
          drawer: (raw ? "signal:" : "issue:") + rowId(row),
          tab: raw ? "attributes" : "waterfall",
        });
      }
    },
    [rows, raw, setParams],
  );
  const toggle = useCallback(
    (i: number, range: boolean) => {
      const first = range ? Math.min(i, anchor.current) : i,
        last = range ? Math.max(i, anchor.current) : i;
      const next = new Set(selected);
      for (let j = first; j <= last; j++) {
        const r = rows[j];
        if (!r) continue;
        const id = rowId(r);
        if (!range && next.has(id)) next.delete(id);
        else next.add(id);
      }
      anchor.current = i;
      select(next);
    },
    [rows, selected],
  );
  useEffect(() => {
    const keys = (e: KeyboardEvent) => {
      if (
        !rows.length ||
        e.ctrlKey ||
        e.altKey ||
        e.metaKey ||
        e.defaultPrevented ||
        (e.target as HTMLElement).closest(
          "input,textarea,select,dialog:modal,[role=dialog],[contenteditable],.bars,.expert-panel",
        )
      )
        return;
      const k = e.key.toLowerCase();
      if ((k.length === 1 && !allowLetters()) || (e.target as HTMLElement).closest("[role=separator]"))
        return;
      const dir = ["j", "arrowdown"].includes(k) ? 1 : ["k", "arrowup"].includes(k) ? -1 : 0;
      if (k.startsWith("arrow") && (e.target as HTMLElement).closest(".drawer,button,a,summary")) return;
      const i = Math.max(0, Math.min(cursor + dir, rows.length - 1));
      if ((k === "contextmenu" || (k === "f10" && e.shiftKey)) && wrap.current?.contains(e.target as Node)) {
        const rowIndex = (e.target as HTMLElement).closest(".virtual-row")?.getAttribute("aria-rowindex");
        const row = rows[rowIndex ? Number(rowIndex) - 2 : i];
        if (row) setMenu({ row, field: raw ? "signal_type" : "title" });
      } else if (dir && rows.length) {
        setCursor(i);
        virtual.scrollToIndex(i, { align: "auto" });
        wrap.current?.focus({ preventScroll: true });
        previewRow(rows[i]);
        if (params.get("drawer")) open(i);
      } else if ((e.target as HTMLElement).closest(".drawer")) return;
      else if ((k === "enter" || k === "o") && !(e.target as HTMLElement).closest("button,a")) open(i);
      else if (k === "x") toggle(i, e.shiftKey);
      else if (k === "e" && !params.has("drawer"))
        ask(
          "Who is affected by “" +
            (rows[i] ? rowTitle(rows[i]) : "this issue") +
            "”? Explain the likely cause and one step to try next.",
          {
            draft: e.shiftKey,
            lens: raw ? "discovery_coach" : "cpo_skeptic",
          },
        );
      else if (k === "escape" && !params.has("drawer") && !params.has("copilot")) select(new Set());
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  });
  async function merge() {
    const id = [...selected].find((id) => id !== mergeTarget);
    if (merging || !id || !selected.has(mergeTarget)) return;
    setMerging(true);
    setMergeError("");
    try {
      await api("/v1/issues/" + id + "/merge", { target_issue_id: mergeTarget });
      if (params.get("drawer") === "issue:" + id) setParams({ drawer: "issue:" + mergeTarget });
      onChange();
      chooseMergeTarget("");
      select(new Set());
      toast("Merged issues");
    } catch (e) {
      setMergeError((e as Error).message);
    } finally {
      setMerging(false);
    }
  }
  return (
    <>
      {selected.size > 0 && (
        <div className="selection actions">
          <b>{selected.size} selected</b>
          {!raw && canMerge && selected.size === 2 && (
            <button
              className="btn"
              aria-haspopup="dialog"
              disabled={merging}
              onClick={() => {
                setMergeError("");
                chooseMergeTarget([...selected][0]!);
              }}
            >
              <GitMerge />
              Merge issues
            </button>
          )}
          <button
            className="btn"
            onClick={() =>
              ask(
                "Compare these " +
                  (raw ? "signals" : "issues") +
                  " and recommend what to tackle first. " +
                  rows
                    .filter((row) => selected.has(rowId(row)))
                    .map((row) => "“" + rowTitle(row) + "”")
                    .join(", "),
              )
            }
          >
            Ask expert
          </button>
          <button className="icon-btn" onClick={() => select(new Set())} aria-label="Clear selection">
            <X />
          </button>
        </div>
      )}
      {mergeTarget && (
        <Dialog title="Merge issues" busy={merging} close={() => chooseMergeTarget("")}>
          <div className="stack">
            <label htmlFor="keep-issue">Issue to keep</label>
            <select
              className="field"
              id="keep-issue"
              value={mergeTarget}
              disabled={merging}
              onChange={(e) => chooseMergeTarget(e.target.value)}
            >
              {rows
                .filter((row) => selected.has(rowId(row)))
                .map((row) => (
                  <option key={rowId(row)} value={rowId(row)}>
                    {rowTitle(row)}
                  </option>
                ))}
            </select>
            <p>
              The reports from{" "}
              <strong>
                {rows.find((r) => selected.has(rowId(r)) && rowId(r) !== mergeTarget)?.title ||
                  "the other issue"}
              </strong>{" "}
              will move into this issue. The source issue will close.
            </p>
            {mergeError && (
              <p className="loss" role="alert">
                {mergeError}
              </p>
            )}
            <div className="actions">
              <button className="btn" onClick={() => chooseMergeTarget("")} disabled={merging}>
                Cancel
              </button>
              <button className="btn primary" disabled={merging} onClick={merge}>
                {merging ? <Spinner size="sm" label="Merging" /> : <GitMerge />} Merge issues
              </button>
            </div>
          </div>
        </Dialog>
      )}
      {!model.length ? (
        <div className="result-guide">
          <SignalResultsGuide raw={raw} signals={source.pagination.total} />
        </div>
      ) : (
        <div
          className="virtual-grid"
          onPointerOver={(e) => {
            if (e.pointerType !== "mouse") return;
            const entry = (e.target as HTMLElement).closest(".virtual-row");
            if (entry && e.relatedTarget instanceof Node && entry.contains(e.relatedTarget)) return;
            previewRow(entry ? rows[Number(entry.getAttribute("aria-rowindex")) - 2] : undefined);
          }}
          onPointerLeave={() => previewRow()}
          onBlur={() => previewRow()}
          tabIndex={0}
          role="grid"
          aria-label={raw ? "Raw signals" : "Issues"}
          aria-description={
            raw
              ? "Select a signal to read the report."
              : "Select an issue to see who is affected and what to do next."
          }
          aria-multiselectable="true"
          aria-colcount={columns.length + 1}
          aria-activedescendant={items.some((v) => v.index === cursor) ? "result-" + cursor : undefined}
          onScroll={(e) => {
            if (live && e.currentTarget.scrollTop > height) setParams({ live: 0 });
          }}
          aria-rowcount={raw ? source.pagination.total + 1 : next ? -1 : rows.length + 1}
          ref={wrap}
        >
          <div role="row" className="virtual-head" style={{ gridTemplateColumns: template, minWidth }}>
            <div role="columnheader">
              <Checkbox
                aria-label="Select loaded rows"
                checked={selected.size === rows.length ? true : selected.size ? "indeterminate" : false}
                onCheckedChange={(v) => select(new Set(v === true ? rows.map(rowId) : []))}
              />
            </div>
            {columns.map((col) => (
              <div
                role="columnheader"
                key={col.id}
                data-field={col.id}
                aria-sort={
                  sort.startsWith(col.id + ":")
                    ? sort.endsWith("desc")
                      ? "descending"
                      : "ascending"
                    : undefined
                }
              >
                {col.columnDef.enableSorting ? (
                  <button
                    title={
                      "Sort " +
                      String(col.columnDef.header) +
                      (sort === col.id + ":desc" ? " ascending" : " descending")
                    }
                    onClick={() =>
                      setParams({ sort: col.id + (sort === col.id + ":desc" ? ":asc" : ":desc") })
                    }
                  >
                    {String(col.columnDef.header)}
                    {sort.startsWith(col.id + ":") &&
                      (sort.endsWith("desc") ? <ArrowDown size={13} /> : <ArrowUp size={13} />)}
                  </button>
                ) : (
                  String(col.columnDef.header)
                )}
                <span
                  tabIndex={0}
                  role="separator"
                  aria-label={"Resize " + col.columnDef.header}
                  aria-orientation="vertical"
                  aria-valuenow={col.getSize()}
                  aria-valuetext={col.getSize() + " pixels"}
                  aria-valuemin={76}
                  aria-valuemax={640}
                  title="Drag or use arrow keys to resize. Double-click or press Enter to reset."
                  className="column-grip"
                  onPointerDown={(e) => {
                    if (!e.isPrimary || e.button !== 0) return;
                    e.preventDefault();
                    e.currentTarget.focus({ preventScroll: true });
                    e.currentTarget.setPointerCapture(e.pointerId);
                    resizing.current = { x: e.clientX, width: col.getSize(), pointer: e.pointerId };
                  }}
                  onPointerMove={(e) => {
                    if (
                      e.currentTarget.hasPointerCapture(e.pointerId) &&
                      resizing.current.pointer === e.pointerId
                    )
                      wrap.current?.style.setProperty(
                        "--column-" + col.id,
                        Math.min(640, Math.max(76, resizing.current.width + e.clientX - resizing.current.x)) +
                          "px",
                      );
                  }}
                  onPointerUp={(e) => {
                    if (
                      e.currentTarget.hasPointerCapture(e.pointerId) &&
                      resizing.current.pointer === e.pointerId
                    ) {
                      sizeField(col.id, resizing.current.width + e.clientX - resizing.current.x);
                      wrap.current?.style.removeProperty("--column-" + col.id);
                    }
                  }}
                  onLostPointerCapture={() => {
                    resizing.current.pointer = -1;
                    wrap.current?.style.removeProperty("--column-" + col.id);
                  }}
                  onDoubleClick={() => sizeField(col.id)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape" && e.currentTarget.hasPointerCapture(resizing.current.pointer)) {
                      e.currentTarget.releasePointerCapture(resizing.current.pointer);
                      wrap.current?.style.removeProperty("--column-" + col.id);
                      resizing.current.pointer = -1;
                    } else if (["ArrowLeft", "ArrowRight"].includes(e.key)) {
                      sizeField(
                        col.id,
                        col.getSize() + (e.key === "ArrowRight" ? 1 : -1) * (e.shiftKey ? 48 : 12),
                      );
                    } else if (e.key === "Home" || e.key === "End")
                      sizeField(col.id, e.key === "Home" ? 76 : 640);
                    else if (e.key === "Enter") sizeField(col.id);
                    else return;
                    e.preventDefault();
                    e.stopPropagation();
                  }}
                />
              </div>
            ))}
          </div>
          <div role="rowgroup" style={{ height: virtual.getTotalSize(), position: "relative", minWidth }}>
            {items.map((v) => {
              const row = model[v.index]!;
              return (
                <SignalRow
                  key={row.id}
                  index={v.index}
                  start={v.start}
                  height={height}
                  template={template}
                  label={rowTitle(row.original)}
                  selected={selected.has(row.id)}
                  active={cursor === v.index || !!params.get("drawer")?.endsWith(row.id)}
                  cells={row.getVisibleCells()}
                  open={open}
                  toggle={toggle}
                  setMenu={setMenu}
                />
              );
            })}
          </div>
        </div>
      )}
      {menu && (
        <Dialog title="Cell actions" close={() => setMenu(undefined)}>
          <select
            className="field"
            aria-label="Cell field"
            value={menu.field}
            onChange={(e) => setMenu({ ...menu, field: e.target.value })}
          >
            {cols
              .filter((c) => c.id && cellValue(menu.row, c.id))
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {String(c.header)}
                </option>
              ))}
          </select>
          <p className="cell-value">{value}</p>
          <div className="actions">
            <button
              className="btn"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(value);
                  setMenu(undefined);
                  toast("Value copied");
                } catch {
                  toast("Select the value and copy it with your keyboard.");
                }
              }}
            >
              <Copy /> Copy
            </button>
            {property &&
              ["Include", "Exclude"].map((label, index) => (
                <button
                  key={label}
                  className="btn"
                  onClick={() => {
                    const clause = property + (index ? "!=" : ":") + quoteValue(value);
                    setParams({ q: params.get("q") ? "(" + params.get("q") + ") AND " + clause : clause });
                    setMenu(undefined);
                  }}
                >
                  {index ? <EqualNot /> : <Filter />}
                  {label}
                </button>
              ))}
          </div>
        </Dialog>
      )}
      {pageError && (
        <button className="btn" onClick={() => setPageError("")}>
          {pageError}. Retry
        </button>
      )}
      {modal === "cols" && (
        <Dialog title="Visible columns" close={close}>
          <div className="signal-columns">
            {cols.map((c) => (
              <Checkbox
                key={c.id}
                disabled={["signal_type", "title"].includes(c.id!)}
                checked={columns.some((v) => v.id === c.id)}
                onCheckedChange={(v) =>
                  setParams({
                    cols: [
                      ...columns.map((c) => c.id).filter((id) => id !== c.id),
                      ...(v ? [c.id!] : []),
                    ].join(","),
                  })
                }
              >
                <span>{String(c.header)}</span>
                <small>
                  {["signal_type", "title"].includes(c.id!) ? "Required" : (widths[c.id!] ?? c.size) + " px"}
                </small>
              </Checkbox>
            ))}
          </div>
          <div className="between">
            <button
              className="btn"
              disabled={!params.has("cols") && !params.has("widths")}
              onClick={() => setParams({ cols: null, widths: null })}
            >
              <RotateCcw /> Reset columns
            </button>
            <button className="btn primary" onClick={close}>
              Done
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
