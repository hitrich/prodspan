"use client";
import { answerText } from "./answer-text";
import { useInsight } from "../helpers/insights";
import { Button, Checkbox, Spinner } from "@loreanai/chrome-ui";
import { newId } from "./id";
import { surfaceFilter } from "./context";
import {
  ArrowDown,
  ArrowDownRight,
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  ArrowUp,
  ArrowUpRight,
  Banknote,
  ChevronsLeftRight,
  CircleHelp,
  ClipboardPlus,
  Equal,
  FileText,
  GitCompare,
  Grid2X2,
  Link2,
  MessagesSquare,
  Plus,
  Radar,
  RefreshCw,
  ShieldAlert,
  Tag,
  Trash2,
} from "lucide-react";
import { useEffect, useId, useState } from "react";
import { api, money, num, refreshData, requestHeaders, timeAgo, useApp, useData } from "../shared";
import type { Graph } from "./graph";
import { DiffChip, useDiffs } from "./inbox";
import { Playbook } from "./playbook";
import { Readings } from "./readings";
import { PlanningReading } from "./planning-reading";
import { stepReading } from "./step-reading";
import { Guidance } from "../guidance";
import { PlanningFilters, usePlanningAccess, withoutPins } from "./strategy-data";
import "./competitors.css";
import {
  byName,
  date,
  Detail,
  Dialog,
  Field,
  Gauge,
  Head,
  human,
  Load,
  options,
  rec,
  type Row,
  rowKey,
  Select,
  Stats,
  Status,
  str,
  Submit,
  type Surface,
  Tabs,
  TableRows,
  useShortcuts,
  useTask,
  value,
} from "./ui";

const base = "/v1/competitors";
const parity = { behind: "Behind", parity: "Even", ahead: "Ahead", unknown: "Unrated" };
const dhm = {
  delight: "Customer appeal",
  hard_to_copy: "Hard to copy",
  margin_enhancing: "Margin potential",
};
type Profile = {
  id: string;
  slug: string;
  name: string;
  icp_overlap_score: number;
  positioning_note?: string;
  domain: string;
  dhm_moat_score: Row;
  teardowns: Row[];
  sources: Row[];
  quotes: Row[];
  greenwald_moat_profile: Row;
  churn_mentions: number;
  correlated_arr_exposed_usd: number;
};
type Cell = {
  id: string;
  capability_name: string;
  capability_key: string;
  capability_category: string;
  competitor_id: string;
  surface_id: string;
  surface_name: string;
  competitor_name: string;
  parity_status: string;
  our_rating: number;
  competitor_rating: number;
  arr_at_risk_usd: number;
  evidence_summary: string;
  evidence_diff_ids: string[];
  customer_mention_count: number;
  churn_attribution_count: number;
  pending_proposal?: Row;
};
type Change = {
  id: string;
  competitor_id: string;
  competitor_name: string;
  event_type: string;
  classification: string;
  title: string;
  summary: string;
  significance_score: number;
  detected_at: string;
  threat_score: number;
  noise_filtered: boolean;
  pricing_deltas: Row[];
  correlated_arr_exposed_usd: number;
  correlated_churn_count: number;
  signals: Row[];
  before?: string;
  after?: string;
  prev_snapshot_id: string;
  curr_snapshot_id: string;
  has_screenshot?: boolean;
  linked_opportunity_ids?: string[];
};

function ProfileForm({ close }: { close: () => void }) {
  const task = useTask(),
    { setParams } = useApp();
  return (
    <Dialog close={close} title="Track a competitor">
      <form
        className="ps-stack"
        onSubmit={(e) => {
          e.preventDefault();
          const f = Object.fromEntries(new FormData(e.currentTarget));
          void task.run(async () => {
            const c = await api<Profile>(base, { ...f, icp_overlap_score: Number(f.icp_overlap_score) });
            close();
            void refreshData();
            setParams({
              tab: "sources",
              competitorId: c.id,
              compA: null,
              drawer: null,
              teardownId: null,
              diff: null,
            });
          }, "Competitor added");
        }}
      >
        <Field label="Company name">
          <input required maxLength={120} pattern=".*\S.*" name="name" />
        </Field>
        <Field label="Website">
          <input required type="url" maxLength={2048} name="website_url" placeholder="https://" />
        </Field>
        <div className="ps-field-grid">
          <Field label="Market position">
            <select name="tier">
              {["direct", "adjacent", "incumbent", "emerging_ai_native"].map((k) => (
                <option value={k} key={k}>
                  {human(k)}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Customer overlap (%)">
            <input name="icp_overlap_score" type="number" min={0} max={100} defaultValue={50} required />
          </Field>
        </div>
        <Field label="Positioning">
          <textarea name="positioning_note" maxLength={5000} />
        </Field>
        {task.error && (
          <p role="alert" className="ps-critical">
            {task.error}
          </p>
        )}
        <div className="ps-btns">
          <button className="btn" type="button" disabled={task.busy} onClick={close}>
            Cancel
          </button>
          <Submit busy={task.busy}>Add competitor</Submit>
        </div>
      </form>
    </Dialog>
  );
}

function Rating({ rating }: { rating: number }) {
  return (
    <span className="ps-rating" title={rating + " out of 5"}>
      {[1, 2, 3, 4, 5].map((i) => (
        <i key={i} data-lit={rating >= i} data-half={rating === i - 0.5} />
      ))}
      <span>{rating ?? "—"}</span>
    </span>
  );
}

function RatingRace({ cell }: { cell: Cell }) {
  return (
    <span className="ps-gap-scores">
      {(
        [
          ["Us", cell.our_rating],
          [cell.competitor_name, cell.competitor_rating],
        ] as const
      ).map(([name, rating], i) => (
        <span key={i}>
          <span>{name}</span>
          <b>
            <PlanningReading value={rating} />
            <span>/5</span>
          </b>
          <i aria-hidden="true">
            <i style={{ width: (100 * rating) / 5 + "%" }} />
          </i>
        </span>
      ))}
    </span>
  );
}

const positions = [
  { key: "ahead", Icon: ArrowUpRight },
  { key: "parity", Icon: Equal },
  { key: "behind", Icon: ArrowDownRight },
  { key: "unknown", Icon: CircleHelp },
] as const;

function assessmentStep(row: Cell) {
  switch (row.parity_status) {
    case "behind":
      if (Number(row.churn_attribution_count) > 0)
        return "Check why customers left. Ask whether closing this gap would have changed their decision.";
      if (Number(row.customer_mention_count) > 0)
        return "Read the customer mentions. Find out which task people still struggle to finish.";
      return "Ask a buyer to compare this task in both products before prioritizing a change.";
    case "ahead":
      return "Show this difference in your next demo and ask how much time it would save.";
    case "parity":
      return "Ask a buyer what else would influence their choice when both products cover this task.";
    default:
      return "Try the same task in each product, then record what worked and update the ratings.";
  }
}

function Position({ cell }: { cell: Cell }) {
  const { key, Icon } = positions.find((p) => p.key === cell.parity_status) ?? positions[3];
  return (
    <span className="ps-position" data-position={key}>
      <Icon size={15} aria-hidden="true" />
      {parity[key]}
    </span>
  );
}

function PositionBreakdown({ cells }: { cells?: Cell[] }) {
  const { params, setParams } = useApp();
  const strip = useId();
  const selected = params.get("matrixFilter");
  const [hover, preview] = useState<string>();
  const [mark, inspect] = useState<Cell>();
  const segments = positions.map(({ key }) => {
    const matches = cells?.filter((c) => c.parity_status === key);
    return { key, count: matches?.length, matches };
  });
  const reading = segments.find(({ key }) => key === (hover ?? selected));
  // Give each comparison a mark while there's enough room to distinguish it.
  const discrete = cells != null && cells.length <= 48;
  return (
    <div
      className="ps-positions"
      role="group"
      aria-label="Filter capability matrix by position"
      onKeyDown={(event) => stepReading(event, "horizontal")}
    >
      <div className="ps-split">
        <strong title={mark && [mark.capability_name, mark.competitor_name].join(" · ")}>
          {mark ? mark.capability_name + " · " + mark.competitor_name : "Our position"}
        </strong>
        <small>
          {reading && reading.count != null && cells?.length
            ? parity[reading.key] +
              " · " +
              num(reading.count) +
              " of " +
              num(cells.length) +
              " (" +
              num(Math.round((reading.count * 100) / cells.length)) +
              "%)"
            : (cells == null ? "—" : num(cells.length)) +
              (cells?.length === 1 ? " comparison" : " comparisons")}
        </small>
      </div>
      {/* A mark is a second hit area for its legend button, with a single
          keyboard stop per position and identical filter behavior. */}
      <div
        className="ps-position-strip"
        data-discrete={discrete}
        aria-hidden="true"
        title={discrete ? "Taller bars show larger rating gaps" : undefined}
        onPointerLeave={() => inspect(undefined)}
      >
        {segments.map(({ key, count, matches }) =>
          count ? (
            <label
              key={key}
              htmlFor={strip + key}
              data-position={key}
              data-selected={reading?.key === key}
              style={{ flex: count }}
              onPointerEnter={(event) => {
                if (event.pointerType === "mouse") preview(key);
              }}
              onPointerLeave={() => preview(undefined)}
            >
              <i>
                {discrete &&
                  matches?.map((cell, i) => {
                    const gap =
                      key === "unknown" || cell.competitor_rating == null || cell.our_rating == null
                        ? 0
                        : Math.abs(cell.our_rating - cell.competitor_rating);
                    return (
                      <span
                        key={cell.id}
                        title={
                          cell.capability_name +
                          " · " +
                          cell.competitor_name +
                          (key === "unknown" ? " · Unrated" : " · " + num(gap) + " point gap")
                        }
                        onPointerEnter={(event) => {
                          if (event.pointerType === "mouse") inspect(cell);
                        }}
                        onPointerLeave={() => inspect(undefined)}
                        style={{
                          height: Math.min(100, 28 + gap * 18) + "%",
                          animationDelay: Math.min(i * 14, 154) + "ms",
                        }}
                      />
                    );
                  })}
              </i>
            </label>
          ) : null,
        )}
      </div>
      <div className="ps-position-key">
        {segments.map(({ key, count }) => (
          <button
            key={key}
            type="button"
            id={strip + key}
            aria-label={parity[key] + " " + (count ?? "—")}
            data-position={key}
            aria-pressed={selected === key}
            aria-description={
              count != null && cells?.length
                ? num(Math.round((count * 100) / cells.length)) + "% of comparisons"
                : undefined
            }
            onPointerEnter={(event) => {
              if (event.pointerType === "mouse") preview(key);
            }}
            onPointerLeave={() => preview(undefined)}
            onFocus={(event) => {
              if (event.target.matches(":focus-visible")) preview(key);
            }}
            onBlur={() => preview(undefined)}
            title={
              selected === key
                ? "Show all positions"
                : "Only show capabilities rated " + parity[key].toLowerCase()
            }
            onClick={() =>
              setParams({
                tab: "matrix",
                matrixFilter: selected === key ? null : key,
                diff: null,
                drawer: null,
                teardownId: null,
              })
            }
          >
            {parity[key]} <b>{count ?? "—"}</b>
          </button>
        ))}
      </div>
    </div>
  );
}
function MatrixEditor({
  row,
  all,
  preferred,
  reload,
  close,
}: {
  row?: Cell;
  all: Profile[];
  preferred?: Profile;
  reload: () => void;
  close: () => void;
}) {
  const { setParams, go, params } = useApp();
  const { writable, reason } = usePlanningAccess();
  const company = all.find((p) => p.id === row?.competitor_id);
  const changes = useData<Change[]>(
    row?.evidence_diff_ids?.length ? base + "/diffs?include_noise=true&limit=200" : null,
  );
  const proposal = str(row?.pending_proposal?.proposed_status);
  const proposedPosition = Object.hasOwn(parity, proposal) ? parity[proposal as keyof typeof parity] : null;
  const surfaces = useData<Surface[]>("/v1/surfaces");
  const task = useTask(),
    diff = useDiffs(reload);
  const change = row && diff.byTarget.get(row.id);
  const [play, view] = useState(false);
  return (
    <Dialog drawer={!!row} title={row?.capability_name || "Add capability"} close={close}>
      {row && (
        <>
          <div className="ps-comparison-guidance">
            <div className="ps-split">
              <strong>{row.surface_name}</strong>
              <Position cell={row} />
            </div>
            {row.parity_status !== "unknown" && row.competitor_rating != null && row.our_rating != null ? (
              <RatingRace cell={row} />
            ) : (
              <dl className="ps-rating-pair">
                <div>
                  <dt>Our rating</dt>
                  <dd>
                    <Rating rating={row.our_rating} />
                  </dd>
                </div>
                <div>
                  <dt>{row.competitor_name}</dt>
                  <dd>
                    {row.parity_status === "unknown" ? "Unrated" : <Rating rating={row.competitor_rating} />}
                  </dd>
                </div>
              </dl>
            )}
            <p>{assessmentStep(row)}</p>
          </div>
          <Stats
            items={[
              ["Annual revenue at risk", money(row.arr_at_risk_usd)],
              ["Mentions", row.customer_mention_count],
              ["Churn reports", row.churn_attribution_count],
            ]}
          />
          {change && <DiffChip mutation={change} onChange={diff.changed} />}
          {company && (
            <div className="ps-line">
              <button
                className={Number(row.customer_mention_count) > 0 ? "btn primary" : "btn"}
                onClick={() => go("/signals", { q: "competitor:" + company.slug, mode: "raw_signals" })}
              >
                Explore mentions
              </button>
              <button
                className="btn"
                onClick={() =>
                  go("/rules/new", {
                    fromCompetitor: company.slug,
                    template: "competitor_top_churn",
                    seedPql: "competitor:" + company.slug,
                    backtestDays: 30,
                  })
                }
              >
                Create competitor check
              </button>
            </div>
          )}
          {!!row.evidence_diff_ids?.length && (
            <details className="ps-comparison-links">
              <summary>Related changes ({row.evidence_diff_ids.length})</summary>
              <div className="ps-stack tight">
                {row.evidence_diff_ids.map((id, i) => (
                  <button
                    key={id}
                    className="ps-link"
                    onClick={() => setParams({ tab: "diffs", diff: id, drawer: null, hideNoise: 0 })}
                  >
                    {answerText(
                      changes.data?.find((c) => c.id === id)?.title,
                      "Review change " + (i + 1) + " at " + row.competitor_name,
                    )}
                    <ArrowUpRight />
                  </button>
                ))}
              </div>
            </details>
          )}
          <Tabs
            label="Capability details"
            items={{ details: "Assessment", playbook: "Playbook" }}
            active={play ? "playbook" : "details"}
            change={(v) => view(v === "playbook")}
          />
        </>
      )}
      {row && play && <Playbook entityId={row.id} entityType="capability_matrix_cell" />}
      <div hidden={play}>
        <form
          className="ps-stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (!writable) return;
            const f = Object.fromEntries(new FormData(e.currentTarget));
            void task.run(async () => {
              await api(
                base + "/matrix/cells/" + (row?.id || newId()),
                { ...f, our_rating: Number(f.our_rating), competitor_rating: Number(f.competitor_rating) },
                "PUT",
              );
              close();
              reload();
            }, "Assessment saved");
          }}
        >
          {!row && (
            <>
              <Field label="Capability name">
                <input required name="capability_name" maxLength={100} pattern=".*\S.*" />
              </Field>
              <div className="ps-field-grid">
                <Field label="Competitor">
                  <select name="competitor_id" required defaultValue={preferred?.id}>
                    {all.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </Field>
                <Load query={surfaces} rows={1}>
                  <Field label="Surface">
                    <select name="surface_id" required defaultValue={surfaceFilter(params, surfaces.data)}>
                      <option value="" disabled>
                        {surfaces.data?.length ? "Choose a surface" : "No surfaces available"}
                      </option>
                      {surfaces.data?.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                </Load>
              </div>
            </>
          )}
          <div className="ps-field-grid">
            <Field label="Our rating (0–5)">
              <input
                disabled={!writable}
                name="our_rating"
                type="number"
                required
                min={0}
                max={5}
                defaultValue={row?.our_rating || 0}
              />
            </Field>
            <Field label="Competitor rating (0–5)">
              <input
                disabled={!writable}
                name="competitor_rating"
                type="number"
                required
                min={0}
                max={5}
                defaultValue={row?.competitor_rating || 0}
              />
            </Field>
            <Field label="Our position">
              <select
                disabled={!writable}
                name="parity_status"
                defaultValue={row?.parity_status || "unknown"}
              >
                {Object.entries(parity).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </Field>
          </div>
          <Field label="Assessment notes">
            <textarea
              readOnly={!writable}
              name="notes"
              placeholder="What did customers say or do that supports this comparison?"
              defaultValue={row?.evidence_summary}
              required
              rows={4}
              maxLength={3000}
            />
          </Field>
          {row?.pending_proposal && (
            <div className="ps-notice ps-warning ps-stack">
              <strong>Proposed assessment</strong>
              <p>
                {proposedPosition
                  ? "Change our position from " +
                    human(row.parity_status) +
                    " to " +
                    proposedPosition +
                    " for " +
                    row.capability_name +
                    "."
                  : "The proposed position is missing. Dismiss this suggestion or update the assessment yourself."}
              </p>
              {answerText(row.pending_proposal.reason) && <p>{answerText(row.pending_proposal.reason)}</p>}
              <div className="ps-line">
                {["accept", "dismiss"].map((action) => (
                  <button
                    type="button"
                    className="btn"
                    disabled={task.busy || !writable || (action === "accept" && !proposedPosition)}
                    key={action}
                    onClick={() =>
                      task.run(
                        async () => {
                          await api(base + "/matrix/cells/" + row.id, { proposal_action: action }, "PUT");
                          close();
                          reload();
                        },
                        action === "accept" ? "Assessment accepted" : "Proposal dismissed",
                      )
                    }
                  >
                    {human(action)} proposal
                  </button>
                ))}
              </div>
            </div>
          )}
          {task.error && (
            <p role="alert" className="ps-critical">
              {task.error}
            </p>
          )}
          <div className="ps-btns">
            {reason && <small>{reason}</small>}
            <button type="button" className="btn" disabled={task.busy} onClick={close}>
              {writable ? "Cancel" : "Done"}
            </button>
            {writable && (
              <Submit busy={task.busy} disabled={!row && !surfaces.data?.length}>
                Save assessment
              </Submit>
            )}
          </div>
        </form>
      </div>
    </Dialog>
  );
}
function useComparison(all: Profile[]) {
  const { params } = useApp();
  const surfaces = useData<Surface[]>("/v1/surfaces");
  const surfaceId = surfaceFilter(params, surfaces.data);
  const category = params.get("category") || "all",
    status = params.get("matrixFilter") || "all",
    only = params.get("onlyArrBacked") === "1";
  const resolve = (key: string) => all.find((p) => p.slug === params.get(key) || p.id === params.get(key));
  const primary = resolve("compA"),
    secondary = resolve("compB");
  const comparison = Array.from(new Set([primary, secondary].filter((v): v is Profile => !!v)));
  const columns = comparison.length ? comparison : all;
  const included = (c: Cell) =>
    (!surfaceId || c.surface_id === surfaceId) &&
    (!comparison.length || comparison.some((p) => p.id === c.competitor_id));
  const matches = (c: Cell) =>
    (!only || Number(c.arr_at_risk_usd) > 0) && (category === "all" || c.capability_category === category);
  return { surfaces, surfaceId, category, status, only, primary, secondary, columns, included, matches };
}

function Matrix({
  all,
  cells,
  preview,
  reload,
  scope,
}: {
  all: Profile[];
  cells: Cell[];
  preview?: string;
  reload: () => void;
  scope: ReturnType<typeof useComparison>;
}) {
  const { params, setParams, go, session } = useApp();
  const [add, show] = useState(false);
  const { writable, reason } = usePlanningAccess();
  const diff = useDiffs(reload);
  const { surfaces, surfaceId, category, status, only, primary, secondary, columns, included, matches } =
    scope;
  const selected = cells.find((c) => "cell:" + c.id === params.get("drawer"));
  const choices = (exclude?: Profile) =>
    Object.fromEntries(all.filter((p) => p.id !== exclude?.id).map((p) => [p.slug, p.name]));
  const groups = new Map<string, Cell[]>();
  const amount = (rows: Cell[]) => {
    const values = rows
      .filter(matches)
      .flatMap((c) => (c.arr_at_risk_usd == null ? [] : [Number(c.arr_at_risk_usd)]));
    return values.length ? Math.max(...values) : undefined;
  };
  for (const c of cells) {
    if (!included(c)) continue;
    const key = c.surface_id + ":" + c.capability_key;
    const rows = groups.get(key) ?? [];
    rows.push(c);
    groups.set(key, rows);
  }
  const rows = [...groups.values()]
    .filter((g) => g.some((c) => matches(c) && (status === "all" || c.parity_status === status)))
    .sort((a, b) => {
      const left = amount(a);
      const right = amount(b);
      if (left == null || right == null) return Number(left == null) - Number(right == null);
      return params.get("sort") === "arr_threat:asc" ? left - right : right - left;
    });
  const largestExposure = rows.reduce((max, g) => Math.max(max, amount(g) ?? 0), 0);
  useShortcuts({ A: () => setParams({ onlyArrBacked: only ? 0 : 1 }) });
  function move(e: React.KeyboardEvent<HTMLTableElement>) {
    const cell = (e.target as HTMLElement).closest("td");
    if (
      !cell ||
      !(e.target as HTMLElement).closest(".ps-matrix-btn") ||
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      !["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)
    )
      return;
    const tr = cell.parentElement as HTMLTableRowElement;
    const dx = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0;
    const dy = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0;
    e.preventDefault();
    if (e.key === "Home" || e.key === "End") {
      const buttons = tr.querySelectorAll<HTMLButtonElement>(".ps-matrix-btn");
      buttons[e.key === "Home" ? 0 : buttons.length - 1]?.focus();
      return;
    }
    let next: Element | null = tr;
    let index = cell.cellIndex;
    while (next) {
      next = dy < 0 ? next.previousElementSibling : dy > 0 ? next.nextElementSibling : next;
      index += dx;
      if (!next || index < 2 || index >= tr.cells.length - 1) break;
      const target = next.children[index]?.querySelector<HTMLButtonElement>("button.ps-matrix-btn");
      if (target) {
        target.focus();
        break;
      }
    }
  }
  const filtered = !!(surfaceId || primary || secondary || only || category !== "all" || status !== "all");
  const reset = () =>
    setParams({
      compA: null,
      compB: null,
      surfaceId: null,
      category: null,
      matrixFilter: null,
      onlyArrBacked: null,
      q: null,
      pin: withoutPins(params, "surface"),
      drawer: null,
    });
  const hasSurface = !!surfaces.data?.length;
  const start = () =>
    hasSurface ? show(true) : go("/sources", { setup: "surface", returnTo: "competitors" });
  return (
    <>
      {!!cells.length && (
        <div className="ps-line ps-compare-tools">
          <PlanningFilters label="Compare" filtered={filtered}>
            <Select
              label="Primary competitor"
              value={primary?.slug || ""}
              items={{ "": secondary ? "Choose competitor" : "All competitors", ...choices(secondary) }}
              change={(compA) => setParams({ compA, drawer: null })}
            />
            <Select
              label="Compare with"
              value={secondary?.slug || ""}
              items={{ "": "Compare with…", ...choices(primary) }}
              change={(compB) => setParams({ compB, drawer: null })}
            />
            <Select
              label="Surface"
              value={surfaceId}
              change={(surfaceId) => setParams({ surfaceId, q: null, pin: withoutPins(params, "surface") })}
              items={{ "": "All surfaces", ...byName(surfaces.data) }}
            />
            <Select
              label="Category"
              value={category}
              change={(category) => setParams({ category })}
              items={{
                all: "All categories",
                ...options([...new Set(cells.map((c) => c.capability_category))]),
              }}
            />
            <Select
              label="Position"
              value={status}
              change={(matrixFilter) => setParams({ matrixFilter })}
              items={{ all: "All positions", ...parity }}
            />
            <Checkbox
              checked={only}
              aria-label="Revenue at risk (ARR-backed only)"
              aria-keyshortcuts="Shift+A"
              title="Only positions backed by revenue · Shift+A"
              onCheckedChange={(checked) => setParams({ onlyArrBacked: checked === true ? 1 : 0 })}
            >
              Revenue at risk
            </Checkbox>
            <span className="ps-grow" />
            {filtered && !!rows.length && (
              <button className="ps-link" type="button" onClick={reset}>
                Clear filters
              </button>
            )}
          </PlanningFilters>
          <Button
            size="sm"
            finish="graphite"
            leadingIcon={<Plus />}
            disabled={!writable}
            title={reason}
            onClick={start}
          >
            {hasSurface ? "Add capability" : "Add a surface"}
          </Button>
        </div>
      )}
      {!cells.length ? (
        <Guidance
          helper="wisp"
          title={writable && !hasSurface ? "Choose a surface to compare" : "Compare your first capability"}
          description={
            !writable
              ? session.read_only
                ? "This workspace is read-only. Explore the change feed for updates from tracked companies."
                : "An owner or product lead can add a comparison. You can already review changes from tracked companies."
              : hasSurface
                ? "Pick a feature your customers care about. Rate it alongside a competitor and record what customers told you."
                : "A comparison belongs to a part of your product. Add a surface first, then rate a feature against a competitor."
          }
          action={
            writable && (
              <button className="btn primary" onClick={start}>
                <Plus />
                {hasSurface ? "Add capability" : "Add a surface"}
              </button>
            )
          }
          secondary={
            <button className="btn" onClick={() => setParams({ tab: "diffs", drawer: null })}>
              View changes
            </button>
          }
        />
      ) : !rows.length ? (
        <Guidance
          icon={Grid2X2}
          title="No matching capabilities"
          description="Clear the comparison filters to see all assessed features and competitors."
          action={
            <button className="btn" onClick={reset}>
              Clear matrix filters
            </button>
          }
        />
      ) : (
        <>
          <div className="ps-table-wrap">
            <table className="ps-table ps-matrix" role="grid" aria-label="Capability matrix" onKeyDown={move}>
              <thead>
                <tr>
                  <th>Capability</th>
                  <th className="ps-end">Us</th>
                  {columns.map((p) => (
                    <th key={p.id}>{p.name}</th>
                  ))}
                  <th
                    className="ps-end"
                    aria-sort={params.get("sort") === "arr_threat:asc" ? "ascending" : "descending"}
                  >
                    <button
                      type="button"
                      className="ps-link"
                      onClick={() =>
                        setParams({
                          sort:
                            params.get("sort") === "arr_threat:asc" ? "arr_threat:desc" : "arr_threat:asc",
                        })
                      }
                    >
                      Exposed ARR
                      {params.get("sort") === "arr_threat:asc" ? (
                        <ArrowUp size={13} />
                      ) : (
                        <ArrowDown size={13} />
                      )}
                    </button>
                  </th>
                </tr>
              </thead>
              <TableRows rows={rows} estimate={72}>
                {(g) => {
                  const first = g[0];
                  const exposure = amount(g);
                  if (!first) return null;
                  return (
                    <tr key={first.id}>
                      <th className="ps-description" scope="row">
                        {first.capability_name}
                        <br />
                        <small>{first.surface_name}</small>
                      </th>
                      <td className="ps-own-rating">
                        <span className="ps-matrix-name">Us</span>
                        <Rating rating={first.our_rating} />
                      </td>
                      {columns.map((p) => {
                        const c = g.find((c) => c.competitor_id === p.id);
                        if (!c)
                          return (
                            <td key={p.id}>
                              <span className="ps-matrix-name">{p.name}</span>—
                            </td>
                          );
                        const change = diff.byTarget.get(c.id);
                        return (
                          <td key={p.id}>
                            <button
                              type="button"
                              title={answerText(c.evidence_summary)}
                              className="ps-matrix-btn"
                              data-position={c.parity_status}
                              aria-description={
                                p.name +
                                " · " +
                                c.capability_name +
                                (c.competitor_rating == null ? " · Unrated" : "")
                              }
                              aria-haspopup="dialog"
                              aria-expanded={selected?.id === c.id}
                              data-selected={selected?.id === c.id}
                              data-preview={preview === c.id}
                              onClick={() => setParams({ drawer: "cell:" + c.id })}
                            >
                              <span className="ps-matrix-name">{p.name}</span>
                              <Position cell={c} />
                              {c.parity_status !== "unknown" && c.competitor_rating != null && (
                                <small>{c.competitor_rating}/5</small>
                              )}
                            </button>
                            {change && (
                              <div>
                                <DiffChip mutation={change} onChange={diff.changed} />
                              </div>
                            )}
                          </td>
                        );
                      })}
                      <td className="ps-end">
                        <strong className="value-trace">
                          {exposure == null ? "—" : money(exposure)}
                          {exposure != null && exposure > 0 && largestExposure > 0 && (
                            <i aria-hidden="true">
                              <i style={{ width: (Math.max(0, exposure) / largestExposure) * 100 + "%" }} />
                            </i>
                          )}
                        </strong>
                      </td>
                    </tr>
                  );
                }}
              </TableRows>
            </table>
          </div>
          <p className="ps-caption">Exposed ARR is the largest annual revenue at risk for each capability.</p>
        </>
      )}
      {!selected && !add && params.get("drawer")?.startsWith("cell:") && (
        <Dialog drawer title="Capability details" close={() => setParams({ drawer: null })}>
          <Guidance
            compact
            icon={Grid2X2}
            title="This assessment is unavailable"
            description="It may have been removed or belong to another workspace."
            action={
              <button className="btn" onClick={() => setParams({ drawer: null })}>
                Back to matrix
              </button>
            }
          />
        </Dialog>
      )}
      {(add || selected) && (
        <MatrixEditor
          key={selected?.id}
          all={all}
          preferred={primary ?? secondary}
          row={selected}
          close={() => {
            show(false);
            setParams({ drawer: null });
          }}
          reload={() => {
            if (add && !cells.length) reset();
            reload();
          }}
        />
      )}
    </>
  );
}

function Snapshot({ change: c }: { change: Change }) {
  const { setParams } = useApp();
  const [attempt, retry] = useState(0);
  const [ratio, setRatio] = useState(50);
  const [images, set] = useState<string[]>([]);
  const [error, fail] = useState("");
  useEffect(() => {
    if (!c.has_screenshot || !c.prev_snapshot_id) return;
    const urls: string[] = [];
    const abort = new AbortController();
    Promise.all(
      [c.curr_snapshot_id, c.prev_snapshot_id].map(async (id) => {
        const r = await fetch(base + "/snapshots/" + id + "/artifact?kind=screenshot", {
          headers: requestHeaders(),
          signal: abort.signal,
        });
        if (!r.ok) throw new Error("Both snapshots need a screenshot for visual comparison.");
        const blob = await r.blob();
        if (abort.signal.aborted) return "";
        const src = URL.createObjectURL(blob);
        urls.push(src);
        return src;
      }),
    )
      .then((v) => {
        if (!abort.signal.aborted) set(v);
      })
      .catch((e) => {
        if (!abort.signal.aborted) fail(e.message);
      });
    return () => {
      abort.abort();
      urls.forEach((url) => URL.revokeObjectURL(url));
    };
  }, [c.prev_snapshot_id, c.curr_snapshot_id, c.has_screenshot, attempt]);
  if (!c.has_screenshot || !c.prev_snapshot_id || error)
    return (
      <Guidance
        compact
        icon={GitCompare}
        error={!!error}
        title={error ? "Screenshots unavailable" : "No comparable screenshots"}
        description={
          error ||
          "A visual comparison needs two screenshots from the same source. The text is still available."
        }
        action={
          <button className="btn" onClick={() => setParams({ diffMode: "raw" })}>
            Compare text
          </button>
        }
        secondary={
          error && (
            <button
              className="btn"
              onClick={() => {
                set([]);
                fail("");
                retry((n) => n + 1);
              }}
            >
              Retry screenshots
            </button>
          )
        }
      />
    );
  if (!images.length)
    return (
      <div className="ps-line ps-pad" role="status">
        <Spinner size="sm" />
        Loading snapshots…
      </div>
    );
  return (
    <div className="ps-stack tight">
      <div className="ps-snapshots">
        {images.map((src, i) => (
          <img
            alt={i ? "Before" : "After"}
            style={i ? { clipPath: "inset(0 " + (100 - ratio) + "% 0 0)" } : undefined}
            src={src}
            key={src}
            onError={() => fail("One of these screenshots could not be displayed.")}
          />
        ))}
        <span className="ps-compare-grip" style={{ left: ratio + "%" }} aria-hidden="true">
          <ChevronsLeftRight size={16} />
        </span>
        <input
          type="range"
          min={0}
          max={100}
          value={ratio}
          aria-label="Reveal before snapshot"
          aria-valuetext={ratio + "% before, " + (100 - ratio) + "% after"}
          onChange={(e) => setRatio(e.target.valueAsNumber)}
        />
      </div>
      <div className="ps-split">
        <button className="ps-link" type="button" aria-pressed={ratio === 100} onClick={() => setRatio(100)}>
          Before
        </button>
        <button className="btn" type="button" disabled={ratio === 50} onClick={() => setRatio(50)}>
          Reset split
        </button>
        <button className="ps-link" type="button" aria-pressed={ratio === 0} onClick={() => setRatio(0)}>
          After
        </button>
      </div>
    </div>
  );
}

// Saved edits and monitored snapshots have different field names. A missing
// price indicates a newly added or removed tier, never a zero-dollar offer.
function PriceShift({ delta, inspect }: { delta: Row; inspect?: () => void }) {
  const from = delta.old_price_usd ?? delta.from ?? delta.before;
  const to = delta.new_price_usd ?? delta.to ?? delta.after;
  const unit = str(delta.billing_unit ?? delta.unit).replace(/^credits$/, "credit");
  const currency = str(delta.currency);
  const numeric = (item: unknown) =>
    str(item).trim() !== "" && Number.isFinite(Number(item)) && Number(item) >= 0;
  const peak = Math.max(numeric(from) ? Number(from) : 0, numeric(to) ? Number(to) : 0);
  const change =
    numeric(from) && numeric(to) && Number(from) > 0 ? 100 * (Number(to) / Number(from) - 1) : null;
  const body = (
    <>
      <span className="ps-split">
        <strong>
          {[str(delta.tier_name), currency, unit && unit !== "custom" ? "per " + unit : ""]
            .filter(Boolean)
            .join(" ") || "Price"}
        </strong>
        {change != null && (
          <b>
            {change > 0 ? "+" : ""}
            {num(Math.round(change * 10) / 10)}%
          </b>
        )}
        {inspect && <ArrowUpRight aria-hidden="true" size={15} />}
      </span>
      {(
        [
          ["Before", from],
          ["After", to],
        ] as const
      ).map(([label, amount]) => (
        <span key={label} className="ps-price-row">
          <small>{label}</small>
          <i aria-hidden="true">
            {peak > 0 && numeric(amount) && <i style={{ width: (100 * Number(amount)) / peak + "%" }} />}
          </i>
          <strong>{value(amount)}</strong>
        </span>
      ))}
    </>
  );
  return inspect ? (
    <button type="button" className="ps-price-shift" title="Compare recorded prices" onClick={inspect}>
      {body}
    </button>
  ) : (
    <div className="ps-price-shift">{body}</div>
  );
}

function ChangeDetails({ id }: { id: string }) {
  const { params, setParams, ask, go } = useApp();
  const { writable, reason } = usePlanningAccess();
  const q = useData<Change>(base + "/diffs/" + encodeURIComponent(id));
  const c = q.data,
    mode = params.get("diffMode") || "semantic";
  const [convert, setConvert] = useState(false);
  const graph = useData<Graph>(convert ? "/v1/ost/graph?include_metrics=true" : null);
  const task = useTask(),
    diff = useDiffs(q.reload),
    pending = diff.byTarget.get(id);
  useInsight(
    !q.error &&
      !convert &&
      c &&
      !c.noise_filtered &&
      Number(c.correlated_churn_count) > 0 &&
      (params.get("diff") === id || params.get("drawer") === "diff:" + id)
      ? {
          id: "competitor-churn",
          helper: "wisp",
          priority: 2,
          drawer: params.has("drawer"),
          message: "I spotted churn alongside this change. Let’s check the link.",
          question:
            "What evidence links this competitor change to customer churn? Look for a competing explanation and tell me whether a response can wait.",
        }
      : null,
  );
  if (q.status === 404)
    return (
      <Guidance
        compact
        icon={GitCompare}
        title="This change is unavailable"
        description="It may have been removed or belong to another workspace."
        action={
          <button
            className="btn"
            onClick={() => setParams({ tab: "diffs", drawer: null, diff: null, diffMode: null })}
          >
            Back to change feed
          </button>
        }
      />
    );
  return (
    <Load query={q}>
      {c && (
        <>
          <div className="ps-split">
            <strong>{c.competitor_name}</strong>
            <small>{date(c.detected_at, true)} UTC</small>
          </div>
          <h2>{answerText(c.title)}</h2>
          <dl className="ps-change-impact">
            <div>
              <dt>
                <Banknote size={15} aria-hidden />
                ARR at risk
              </dt>
              <dd>{money(c.correlated_arr_exposed_usd)}</dd>
            </div>
            <div>
              <dt>
                <MessagesSquare size={15} aria-hidden />
                Churn reports
              </dt>
              <dd>{num(c.correlated_churn_count)}</dd>
            </div>
            <div>
              <dt>
                <ShieldAlert size={15} aria-hidden />
                Threat
              </dt>
              <dd>
                {num(c.threat_score)}
                <small> / 100</small>
              </dd>
              {c.threat_score != null && <Gauge value={c.threat_score} color="var(--accent-graphic)" />}
            </div>
          </dl>
          {pending && <DiffChip mutation={pending} onChange={diff.changed} />}
          <Tabs
            active={mode}
            change={(diffMode) => setParams({ diffMode })}
            items={{
              semantic: "Summary",
              pricing: "Pricing",
              visual: "Visual",
              raw: "Raw text",
              playbook: "Playbook",
            }}
            label="Compare changes"
          />
          {mode === "playbook" ? (
            <Playbook entityType="competitor_diff" entityId={id} />
          ) : mode === "pricing" ? (
            c.pricing_deltas?.length ? (
              <div className="ps-stack">
                {c.pricing_deltas.map((d, i) => (
                  <PriceShift key={i} delta={d} />
                ))}
              </div>
            ) : (
              <Guidance
                compact
                icon={Tag}
                title="No pricing change detected"
                description="This update has no recorded price differences. Open the summary to review what changed."
                action={
                  <button className="btn" onClick={() => setParams({ diffMode: "semantic" })}>
                    View summary
                  </button>
                }
              />
            )
          ) : mode === "visual" ? (
            <Snapshot change={c} />
          ) : mode === "raw" ? (
            <div className="ps-change">
              <del>{c.before || "No earlier snapshot"}</del>
              <ins>{c.after || c.summary}</ins>
            </div>
          ) : (
            <>
              {answerText(c.summary) && answerText(c.summary) !== answerText(c.title) && (
                <p>{answerText(c.summary)}</p>
              )}
              {c.pricing_deltas?.[0] && (
                <PriceShift delta={c.pricing_deltas[0]} inspect={() => setParams({ diffMode: "pricing" })} />
              )}
              <p className="ps-caption">
                {c.noise_filtered || c.classification === "feature_envy_noise"
                  ? "Wait for customer requests before changing the roadmap."
                  : Number(c.correlated_churn_count) > 0
                    ? "Did departing customers mention this change? Timing alone can’t establish a cause."
                    : c.event_type === "PRICING_CHANGE"
                      ? "Compare costs for a typical team before adjusting prices."
                      : "Watch a customer try the same task in both products."}
              </p>
              {!!c.signals?.length && (
                <details className="ps-comparison-links">
                  <summary>Read customer reports ({c.signals.length})</summary>
                  <div className="ps-stack tight">
                    {c.signals.map((s) => (
                      <button
                        className="ps-choice"
                        key={str(s.signal_id)}
                        onClick={() => go("/signals", { drawer: "signal:" + s.signal_id })}
                      >
                        <strong>{answerText(s.title, "Customer report")}</strong>
                        {answerText(s.body)}
                        {s.account_arr_usd != null && (
                          <small>{money(Number(s.account_arr_usd))} a year</small>
                        )}
                      </button>
                    ))}
                  </div>
                </details>
              )}
            </>
          )}
          <div className="ps-line">
            {c.linked_opportunity_ids?.[0] ? (
              <button
                className="btn"
                onClick={() => go("/strategy", { drawer: "node:" + c.linked_opportunity_ids?.[0] })}
              >
                View opportunity
              </button>
            ) : (
              <button
                className="btn primary"
                disabled={!writable}
                title={reason}
                onClick={() => setConvert(true)}
              >
                Create opportunity
              </button>
            )}
            <button
              className="btn"
              onClick={(e) => {
                setParams({ diff: c.id });
                ask(
                  "Should we respond to " +
                    answerText(c.title) +
                    "? Check why customers left and suggest one next step.",
                  {
                    draft: e.shiftKey,
                    lens: "competitive_strategist",
                  },
                );
              }}
            >
              Assess response
            </button>
          </div>
          {convert && (
            <Dialog close={() => setConvert(false)} title="Create opportunity">
              <form
                className="ps-stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void task.run(async () => {
                    const node = await api<{ id: string }>(base + "/diffs/" + id + "/counter-opportunity", {
                      title: f.get("title"),
                      parent_ost_node_id: f.get("parent") || undefined,
                    });
                    void refreshData();
                    setConvert(false);
                    go("/strategy", { view: "ost", drawer: "node:" + node.id, ostNode: node.id });
                  });
                }}
              >
                <Field label="Customer opportunity">
                  <input
                    required
                    maxLength={240}
                    pattern=".*\S.*"
                    defaultValue={("Respond to " + c.title).slice(0, 240)}
                    name="title"
                  />
                </Field>
                <Field label="Desired outcome">
                  <select name="parent">
                    <option value="">Unassigned</option>
                    {graph.data?.nodes
                      .filter((n) => n.node_kind === "desired_outcome")
                      .map((n) => (
                        <option key={n.id} value={n.id}>
                          {n.title}
                        </option>
                      ))}
                  </select>
                </Field>
                {task.error && (
                  <p role="alert" className="ps-critical">
                    {task.error}
                  </p>
                )}
                <div className="ps-btns">
                  <button
                    className="btn"
                    type="button"
                    disabled={task.busy}
                    onClick={() => setConvert(false)}
                  >
                    Cancel
                  </button>
                  <Submit busy={task.busy}>Add to opportunity tree</Submit>
                </div>
              </form>
            </Dialog>
          )}
        </>
      )}
    </Load>
  );
}

function Feed({ changes }: { changes: Change[] }) {
  const { params, setParams } = useApp();
  const noise = params.get("hideNoise") !== "0";
  const only = params.get("onlyArrBacked") === "1";
  const requested = params.get("diff") || params.get("drawer")?.match(/^diff:([\w-]+)$/)?.[1];
  const list = changes.filter(
    (c) =>
      requested === c.id ||
      ((!only || Number(c.correlated_arr_exposed_usd) > 0) &&
        (!noise || (!c.noise_filtered && c.classification !== "feature_envy_noise"))),
  );
  const id = requested || list[0]?.id;
  const toggleArr = () => setParams({ onlyArrBacked: only ? 0 : 1, diff: null, drawer: null });
  useShortcuts({ A: toggleArr });
  if (!id)
    return changes.length ? (
      <Guidance
        icon={GitCompare}
        title="No matching changes"
        description="The current filters hide all updates. Show lower-impact changes and updates without a revenue estimate."
        action={
          <button
            className="btn"
            onClick={() => setParams({ hideNoise: 0, onlyArrBacked: 0, diff: null, drawer: null })}
          >
            Show all changes
          </button>
        }
      />
    ) : (
      <Guidance
        helper="wisp"
        title="No changes detected yet"
        description="Changes appear here when a monitored page differs from its previous snapshot. Review your sources to see when each page was last checked."
        action={
          <button className="btn" onClick={() => setParams({ tab: "sources", diff: null, drawer: null })}>
            Review sources
          </button>
        }
      />
    );
  return (
    <>
      <div className="ps-split">
        <strong>{list.length === 1 ? "1 change" : list.length + " changes"}</strong>
        <Checkbox
          checked={only}
          onCheckedChange={toggleArr}
          aria-keyshortcuts="Shift+A"
          aria-label="Revenue at risk (ARR-backed only)"
        >
          Revenue at risk
        </Checkbox>
        <Checkbox
          checked={noise}
          onCheckedChange={(v) => setParams({ hideNoise: v === true ? 1 : 0, diff: null, drawer: null })}
        >
          Hide low-impact changes
        </Checkbox>
      </div>
      <div className="ps-box ps-feed">
        <div className="ps-scroll">
          {list.map((c) => (
            <div
              key={c.id}
              tabIndex={0}
              role="button"
              className="ps-block ps-stack tight"
              aria-pressed={c.id === id}
              onClick={() => setParams({ diff: c.id, drawer: null })}
              onKeyDown={(e) => {
                if (e.key === " ") {
                  e.preventDefault();
                  e.currentTarget.click();
                } else rowKey(e, () => setParams({ diff: c.id, drawer: null }));
              }}
            >
              <div className="ps-split">
                <small className="ps-change-name">{c.competitor_name}</small>
                <small>{timeAgo(c.detected_at)}</small>
              </div>
              <strong>{answerText(c.title)}</strong>
              <div className="ps-split">
                <Status state={c.event_type.toLowerCase()} />
                {Number(c.correlated_arr_exposed_usd) > 0 && <b>{money(c.correlated_arr_exposed_usd)}</b>}
              </div>
            </div>
          ))}
          {!list.length && (
            <button
              type="button"
              className="ps-link"
              onClick={() => setParams({ hideNoise: 0, onlyArrBacked: 0, diff: null, drawer: null })}
            >
              View recent changes
            </button>
          )}
        </div>
        <div key={id} className="ps-scroll ps-stack ps-pad">
          {id && <ChangeDetails id={id} />}
        </div>
      </div>
    </>
  );
}

function monitoringFrequency(value: unknown) {
  const minutes = Number(value);
  if (!Number.isFinite(minutes) || minutes <= 0) return "";
  if (minutes === 1440) return "Daily";
  if (minutes === 10080) return "Weekly";
  if (minutes === 60) return "Hourly";
  if (minutes % 60 === 0) return "Every " + minutes / 60 + " hours";
  return "Every " + minutes + " min";
}

function CustomerQuotes({ quotes }: { quotes: Row[] }) {
  const { go } = useApp();
  const [cursor, setCursor] = useState(0);
  const grouped = new Map<string, Row[]>();
  for (const quote of quotes) {
    const body = answerText(quote.body, "Quote unavailable");
    const reports = grouped.get(body);
    if (reports) reports.push(quote);
    else grouped.set(body, [quote]);
  }
  const entries = Array.from(grouped);
  const index = cursor < entries.length ? cursor : 0;
  const current = entries[index];
  if (!current) return null;
  const [body, reports] = current;
  const step = (delta: number) => setCursor((index + delta + entries.length) % entries.length);
  const report = (entry: Row, i: number) => (
    <button
      key={str(entry.signal_id)}
      type="button"
      className="ps-link"
      onClick={() => go("/signals", { drawer: "signal:" + entry.signal_id })}
    >
      {reports.length === 1 ? "Open report" : "Report " + (i + 1)}
      {entry.account_arr_usd != null && <small> · {money(Number(entry.account_arr_usd))} a year</small>}
      <ArrowUpRight aria-hidden="true" />
    </button>
  );
  return (
    <div className="ps-customer-quotes">
      {entries.length > 1 && (
        <div className="ps-split">
          <small>
            Quote {index + 1} of {entries.length}
          </small>
          <div className="ps-gap-step">
            <button
              type="button"
              className="icon-btn"
              onClick={() => step(-1)}
              aria-label="Previous customer quote"
            >
              <ArrowLeft />
            </button>
            <button
              type="button"
              className="icon-btn"
              onClick={() => step(1)}
              aria-label="Next customer quote"
            >
              <ArrowRight />
            </button>
          </div>
        </div>
      )}
      <div>
        <blockquote dir="auto" aria-live="polite">
          <span key={body}>“{body}”</span>
        </blockquote>
        {reports.length === 1 ? (
          report(reports[0]!, 0)
        ) : (
          <details key={body} className="ps-comparison-links">
            <summary>{reports.length} reports with this quote</summary>
            <div className="ps-stack tight">{reports.map(report)}</div>
          </details>
        )}
      </div>
    </div>
  );
}

function Teardowns({
  profiles,
  sources,
  clip,
  closeClip,
  startClip,
}: {
  profiles: Profile[];
  sources: boolean;
  clip: boolean;
  closeClip: () => void;
  startClip: () => void;
}) {
  const { params, setParams, go } = useApp();
  const source = params.get("drawer")?.match(/^source:(.+)$/)?.[1];
  const { writable, reason } = usePlanningAccess();
  const teardown = params.get("teardownId");
  const selected =
    profiles.find((c) => c.id === params.get("competitorId")) ??
    profiles.find((c) => c.slug === params.get("compA") || c.id === params.get("compA")) ??
    profiles[0];
  const q = useData<Profile>(selected ? base + "/" + selected.id : null),
    p = q.data;
  const [form, setForm] = useState(false),
    [remove, setRemove] = useState<string>();
  const [notes, write] = useState("");
  const task = useTask();
  const [checking, setChecking] = useState("");
  const dismissForm = () => {
    write("");
    setForm(false);
    closeClip();
  };
  if (!selected) return null;
  const record = base + "/" + selected.id;
  return (
    <>
      <div className="ps-split">
        <Select
          label="Tracked company"
          items={byName(profiles)}
          value={selected.id}
          change={(competitorId) => setParams({ competitorId, teardownId: null, drawer: null, compA: null })}
        />
        <div className="ps-line">
          <button
            className="btn"
            onClick={() =>
              go("/rules/new", {
                fromCompetitor: selected.slug,
                template: "competitor_top_churn",
                seedPql: "competitor:" + selected.slug,
              })
            }
          >
            Add check rule
          </button>
          {sources && !!p?.sources.length && (
            <button className="btn" disabled={!writable} title={reason} onClick={() => setForm(true)}>
              <Link2 />
              Monitor URL
            </button>
          )}
        </div>
      </div>
      <Load query={q}>
        {p && (
          <>
            {sources ? (
              <div className="ps-box ps-source-watch">
                {p.sources
                  .filter((s) => !source || s.id === source)
                  .map((s) => (
                    <div className="ps-block ps-split" key={str(s.id)}>
                      <div className="ps-stack tight">
                        <div className="ps-line">
                          <strong className="ps-row">
                            <Link2 size={15} aria-hidden />
                            {human(str(s.source_kind))}
                          </strong>
                          <Status state={str(s.status)} />
                          {monitoringFrequency(s.poll_interval_minutes) && (
                            <small className="ps-row">
                              <CalendarClock size={14} aria-hidden />
                              {monitoringFrequency(s.poll_interval_minutes)}
                            </small>
                          )}
                        </div>
                        <p className="ps-monitor-url">{str(s.url)}</p>
                        <small>
                          {answerText(s.health_reason) ||
                            (s.last_fetched_at
                              ? "Last checked " + date(str(s.last_fetched_at), true)
                              : "Awaiting first check")}
                        </small>
                      </div>
                      <div className="ps-line">
                        <button
                          className="btn"
                          disabled={task.busy || s.status !== "active" || !writable}
                          aria-busy={checking === s.id}
                          title={
                            reason ||
                            (s.status !== "active"
                              ? str(s.health_reason) || "Only active sources can be checked"
                              : undefined)
                          }
                          onClick={() =>
                            task.run(async () => {
                              setChecking(str(s.id));
                              try {
                                await api(record + "/crawl", { source_id: s.id });
                                q.reload();
                              } finally {
                                setChecking("");
                              }
                            }, "Check queued")
                          }
                        >
                          {checking === s.id ? (
                            <>
                              <Spinner size="sm" />
                              Queuing…
                            </>
                          ) : (
                            <>
                              <RefreshCw />
                              Check now
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          className="icon-btn"
                          aria-label="Remove source"
                          title={reason || "Remove " + str(s.url)}
                          disabled={task.busy || !writable}
                          onClick={() => setRemove(str(s.id))}
                        >
                          <Trash2 />
                        </button>
                      </div>
                    </div>
                  ))}
                {source && !!p.sources.length && !p.sources.some((s) => s.id === source) && (
                  <p className="ps-muted ps-pad">This URL is no longer monitored for {p.name}.</p>
                )}
                {source && !!p.sources.length && (
                  <button className="btn" onClick={() => setParams({ drawer: null })}>
                    Show all monitored URLs
                  </button>
                )}
                {!p.sources.length && (
                  <Guidance
                    compact
                    icon={Radar}
                    title="No monitored URLs"
                    description={
                      writable
                        ? "Add a public changelog or pricing page for " +
                          p.name +
                          ". The first check creates a baseline for future changes."
                        : "An owner or product lead can add a public page to monitor. Subsequent checks will show what changed."
                    }
                    action={
                      writable && (
                        <button className="btn primary" type="button" onClick={() => setForm(true)}>
                          <Link2 />
                          Monitor a URL
                        </button>
                      )
                    }
                  />
                )}
              </div>
            ) : (
              <div className="ps-grid">
                <div className="ps-box">
                  <div className="ps-block ps-stack">
                    <h2>{p.name}</h2>
                    {p.positioning_note && <p>{answerText(p.positioning_note)}</p>}
                    {Object.entries(dhm)
                      .filter(([key]) => p.dhm_moat_score?.[key] != null)
                      .map(([key, name]) => (
                        <div key={key} className="ps-split">
                          <span>{name}</span>
                          <Rating rating={Number(p.dhm_moat_score[key])} />
                        </div>
                      ))}
                    <div>
                      <span className="ps-split">
                        Customer overlap<strong>{p.icp_overlap_score}%</strong>
                      </span>
                      <Gauge value={p.icp_overlap_score} color="var(--accent-graphic)" />
                    </div>
                  </div>
                  <div className="ps-block ps-stack tight">
                    <h3 className="ps-row">
                      <MessagesSquare size={16} aria-hidden />
                      What customers said
                    </h3>
                    <CustomerQuotes key={p.id} quotes={p.quotes} />
                    {!p.quotes.length && (
                      <p className="ps-muted">
                        No matching churn quotes yet.{" "}
                        <button
                          className="ps-link"
                          onClick={() => go("/signals", { q: "competitor:" + p.slug, mode: "raw_signals" })}
                        >
                          Explore mentions
                        </button>
                      </p>
                    )}
                  </div>
                </div>
                <div className="ps-box ps-pad ps-stack">
                  <h2>Teardowns</h2>
                  {teardown &&
                    !!p.teardowns.length &&
                    !p.teardowns.some((entry) => entry.id === teardown) && (
                      <p className="ps-muted">This teardown is unavailable for {p.name}.</p>
                    )}
                  {teardown && !!p.teardowns.length && (
                    <button className="btn" onClick={() => setParams({ teardownId: null })}>
                      Show all teardowns
                    </button>
                  )}
                  {p.teardowns
                    .filter((t) => !teardown || t.id === teardown)
                    .map((t, index) => (
                      <Detail heading={str(t.title)} key={str(t.id)} initial={index === 0}>
                        <p>{answerText(rec(t.dhm_payload).notes)}</p>
                        {!teardown && (
                          <button
                            className="ps-link"
                            onClick={() => setParams({ teardownId: str(t.id), competitorId: p.id })}
                          >
                            Focus teardown
                          </button>
                        )}
                        <small>
                          {human(str(rec(t.dhm_payload).disposition))} · {date(str(t.created_at))}
                        </small>
                      </Detail>
                    ))}
                  {!p.teardowns.length && (
                    <Guidance
                      compact
                      icon={FileText}
                      title="No teardown notes yet"
                      description={
                        writable
                          ? "Capture a release note, a product observation or a customer quote to support your assessment."
                          : "Your team’s assessments and release notes will appear here."
                      }
                      action={
                        writable && (
                          <button className="btn" onClick={startClip}>
                            <ClipboardPlus /> Add the first note
                          </button>
                        )
                      }
                    />
                  )}
                </div>
              </div>
            )}
            <div>
              <button
                className="btn ghost"
                disabled={!writable}
                title={reason}
                onClick={() => setRemove("profile")}
              >
                Stop tracking {p.name}
              </button>
            </div>
          </>
        )}
      </Load>
      {(form || clip) && (
        <Dialog title={(clip ? "Add a note · " : "Monitor a URL · ") + selected.name} close={dismissForm}>
          <form
            className="ps-stack"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              void task.run(
                async () => {
                  const model = Object.fromEntries(Object.keys(dhm).map((k) => [k, Number(f.get(k))]));
                  await api(
                    record + (clip ? "/teardowns" : "/sources"),
                    clip
                      ? {
                          title: f.get("title"),
                          url: f.get("url") || undefined,
                          notes,
                          dhm_moat_score: model,
                          disposition: f.get("barrier"),
                        }
                      : {
                          source_kind: f.get("kind"),
                          url: f.get("url"),
                          poll_interval_minutes: Number(f.get("interval")),
                          capture_screenshot: f.has("capture"),
                        },
                  );
                  dismissForm();
                  setParams({ drawer: null, teardownId: null, tab: clip ? "teardowns" : "sources" });
                  q.reload();
                },
                clip ? "Assessment saved" : "Monitor created",
              );
            }}
          >
            <Field label="Source URL">
              <input name="url" type="url" required={!clip} maxLength={2048} placeholder="https://" />
            </Field>
            {clip ? (
              <>
                <Field label="Title">
                  <input name="title" required maxLength={160} pattern=".*\S.*" />
                </Field>
                <Field label="What you noticed">
                  <textarea
                    rows={5}
                    required
                    maxLength={100000}
                    value={notes}
                    onChange={(e) => write(e.target.value)}
                  />
                </Field>
                <Field
                  label="Import text or Markdown"
                  hint="Up to 100 KB. Imports replace the observations above."
                >
                  <input
                    type="file"
                    className="ps-clip-import"
                    accept=".txt,.md"
                    onChange={(e) => {
                      const file = e.currentTarget.files?.[0];
                      if (file)
                        void task.run(async () => {
                          if (file.size > 100000) throw new Error("Maximum upload size is 100 KB");
                          write(await file.text());
                        });
                    }}
                  />
                </Field>
                <div className="ps-field-grid">
                  {Object.entries(dhm).map(([k, v]) => (
                    <Field key={k} label={v + " (0–5)"}>
                      <input
                        type="number"
                        name={k}
                        min={0}
                        max={5}
                        step={0.5}
                        required
                        defaultValue={Number(p?.dhm_moat_score?.[k] ?? 0)}
                      />
                    </Field>
                  ))}
                </div>
                <Field label="Barrier to entry">
                  <select name="barrier">
                    {[
                      "none",
                      "supply_side_cost_advantage",
                      "demand_side_captivity",
                      "economies_of_scale",
                      "regulatory_or_platform_lock",
                    ].map((k) => (
                      <option key={k} value={k}>
                        {human(k)}
                      </option>
                    ))}
                  </select>
                </Field>
              </>
            ) : (
              <>
                <Field label="Source">
                  <select name="kind">
                    {[
                      "changelog",
                      "rss",
                      "pricing",
                      "docs",
                      "marketing",
                      "github_releases",
                      "status",
                      "community_feed",
                    ].map((k) => (
                      <option value={k} key={k}>
                        {human(k)}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field
                  label="Interval in minutes"
                  hint="Enter 360 for a check every six hours or 1,440 for a daily check."
                >
                  <input name="interval" type="number" min={30} max={10080} required defaultValue={360} />
                </Field>
                <label className="ps-line">
                  <input type="checkbox" name="capture" />
                  Capture screenshots when available
                </label>
              </>
            )}
            {task.error && (
              <p role="alert" className="ps-critical">
                {task.error}
              </p>
            )}
            <div className="ps-btns">
              <button type="button" className="btn" disabled={task.busy} onClick={dismissForm}>
                Cancel
              </button>
              <Submit busy={task.busy}>{clip ? "Save teardown" : "Start monitoring"}</Submit>
            </div>
          </form>
        </Dialog>
      )}
      {remove && (
        <Dialog
          title={remove === "profile" ? "Stop tracking " + selected.name + "?" : "Remove monitored source?"}
          close={() => setRemove(undefined)}
        >
          <p>Future checks will stop. Existing snapshots will be retained.</p>
          {remove !== "profile" && (
            <p className="ps-monitor-url">{str(p?.sources.find((s) => s.id === remove)?.url)}</p>
          )}
          {task.error && (
            <p className="ps-critical" role="alert">
              {task.error}
            </p>
          )}
          <div className="ps-btns">
            <button className="btn" disabled={task.busy} onClick={() => setRemove(undefined)}>
              Cancel
            </button>
            <button
              className="btn primary"
              disabled={task.busy}
              onClick={() =>
                task.run(async () => {
                  await api(record + (remove === "profile" ? "" : "/sources/" + remove), undefined, "DELETE");
                  setRemove(undefined);
                  setParams(
                    remove === "profile"
                      ? { competitorId: null, drawer: null, teardownId: null, compA: null, compB: null }
                      : { drawer: null, tab: "sources" },
                  );
                  void refreshData();
                }, "Monitoring stopped")
              }
            >
              {task.busy ? "Stopping…" : remove === "profile" ? "Stop tracking" : "Remove source"}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}

export function Competitors() {
  const { params, setParams, openGuide, session } = useApp();
  const { writable, reason } = usePlanningAccess();
  const q = useData<Profile[]>(base),
    matrix = useData<Cell[]>(base + "/matrix"),
    changes = useData<Change[]>(base + "/diffs?include_noise=true&limit=200");
  const profiles = q.data ?? [],
    cells = matrix.data ?? [],
    events = changes.data ?? [];
  const scope = useComparison(profiles);
  const compared = matrix.data?.filter((c) => scope.included(c) && scope.matches(c));
  const gaps = compared?.filter((c) => c.parity_status === "behind");
  const drawer = params.get("drawer");
  const tab = drawer?.startsWith("source:")
    ? "sources"
    : drawer?.startsWith("diff:") || params.get("diff")
      ? "diffs"
      : drawer?.startsWith("cell:")
        ? "matrix"
        : params.get("tab") || (params.get("teardownId") ? "teardowns" : "matrix");
  const [preview, setPreview] = useState<string>();
  const ranked =
    tab === "matrix" && (scope.status === "all" || scope.status === "behind")
      ? (gaps ?? []).sort(
          (a, b) =>
            Number(b.arr_at_risk_usd) - Number(a.arr_at_risk_usd) ||
            Number(b.churn_attribution_count) - Number(a.churn_attribution_count) ||
            Number(b.customer_mention_count) - Number(a.customer_mention_count),
        )
      : [];
  const position = Math.max(
    0,
    ranked.findIndex((item) => item.id === preview),
  );
  const priority = ranked[position];
  const stepGap = (step: number) => setPreview(ranked[(position + step + ranked.length) % ranked.length]?.id);
  const hasRevenueRisk = Number(priority?.arr_at_risk_usd) > 0;
  const GapIcon = hasRevenueRisk ? ShieldAlert : MessagesSquare;
  const [add, setAdd] = useState(false),
    [clip, setClip] = useState(false);
  const select = (tab: string) => setParams({ tab, diff: null, drawer: null, teardownId: null });
  const record = () => {
    if (!writable) return;
    if (!profiles.length) {
      setAdd(true);
      return;
    }
    select("teardowns");
    setClip(true);
  };
  useShortcuts({
    n: record,
    "1": () => select("matrix"),
    "2": () => select("diffs"),
    "3": () => select("teardowns"),
    "4": () => select("sources"),
  });
  return (
    <section className="ps ps-page ps-competitors">
      <Head title="Competitors">
        {!!profiles.length && (
          <button type="button" className="btn" disabled={!writable} title={reason} onClick={record}>
            <ClipboardPlus />
            Add a note
          </button>
        )}
        <Button
          size="sm"
          finish="smoked"
          leadingIcon={<Plus />}
          disabled={!writable}
          title={reason}
          onClick={() => setAdd(true)}
        >
          Add competitor
        </Button>
      </Head>
      <Tabs
        items={{
          matrix: (
            <>
              <Grid2X2 />
              <span className="ps-complete-name">Capability matrix</span>
              <span className="ps-short-name" aria-hidden="true">
                Matrix
              </span>
            </>
          ),
          diffs: (
            <>
              <GitCompare />
              <span className="ps-complete-name">Change feed</span>
              <span className="ps-short-name" aria-hidden="true">
                Changes
              </span>
            </>
          ),
          teardowns: (
            <>
              <FileText />
              Teardowns
            </>
          ),
          sources: (
            <>
              <Radar />
              Sources
            </>
          ),
        }}
        active={tab}
        change={select}
        label="Competitor views"
      />
      <Load query={q}>
        {profiles.length ? (
          tab === "matrix" ? (
            <Load query={scope.surfaces.loading || scope.surfaces.error ? scope.surfaces : matrix}>
              {!!cells.length &&
                (priority ? (
                  <div className="ps-box ps-readings">
                    <div className="ps-gap-review">
                      <button
                        type="button"
                        className="ps-gap-focus"
                        aria-haspopup="dialog"
                        onClick={() => setParams({ drawer: "cell:" + priority.id })}
                      >
                        <span className="ps-gap-copy" aria-live="polite" aria-atomic="true">
                          <strong className="gap-label">
                            <GapIcon size={14} aria-hidden />
                            {position === 0 && hasRevenueRisk ? "Largest revenue risk" : "Capability gap"}
                            {ranked.length > 1 && (
                              <span>
                                {position + 1} / {ranked.length}
                              </span>
                            )}
                          </strong>
                          <span className="ps-gap-title">
                            {priority.capability_name} <ArrowUpRight size={16} aria-hidden="true" />
                          </span>
                          <small>
                            Behind {priority.competitor_name} ·{" "}
                            {hasRevenueRisk ? (
                              <>
                                <b>{money(priority.arr_at_risk_usd)}</b> at risk
                              </>
                            ) : Number(priority.customer_mention_count) > 0 ? (
                              num(priority.customer_mention_count) +
                              (Number(priority.customer_mention_count) === 1 ? " mention" : " mentions")
                            ) : (
                              "No mentions"
                            )}
                          </small>
                        </span>
                        {priority.our_rating != null && priority.competitor_rating != null && (
                          <RatingRace cell={priority} />
                        )}
                      </button>
                      {ranked.length > 1 && (
                        <div className="ps-gap-step">
                          <button
                            type="button"
                            className="icon-btn"
                            onClick={() => stepGap(-1)}
                            aria-label="Previous capability gap"
                          >
                            <ArrowLeft />
                          </button>
                          <button
                            type="button"
                            className="icon-btn"
                            onClick={() => stepGap(1)}
                            aria-label="Next capability gap"
                          >
                            <ArrowRight />
                          </button>
                        </div>
                      )}
                    </div>
                    <div className="ps-readings-chart">
                      <PositionBreakdown cells={compared} />
                    </div>
                  </div>
                ) : (
                  <Readings
                    items={[
                      { icon: Radar, label: "Tracked", count: q.data?.length },
                      {
                        icon: ArrowDownRight,
                        label: "Capability gaps",
                        count: gaps?.length,
                        tone: "competitor-threat",
                      },
                      {
                        icon: Banknote,
                        label: "Gaps with risk",
                        count: gaps?.filter((c) => Number(c.arr_at_risk_usd) > 0).length,
                      },
                      {
                        icon: Tag,
                        label: "Pricing changes",
                        count: changes.data?.filter((c) => c.event_type === "PRICING_CHANGE").length,
                      },
                    ]}
                  >
                    <PositionBreakdown cells={compared} />
                  </Readings>
                ))}
              <Matrix
                all={profiles}
                cells={cells}
                reload={matrix.reload}
                scope={scope}
                preview={priority?.id}
              />
            </Load>
          ) : tab === "diffs" ? (
            <Load query={changes}>
              <Feed changes={events} />
            </Load>
          ) : (
            <Teardowns
              profiles={profiles}
              sources={tab === "sources"}
              clip={clip}
              closeClip={() => setClip(false)}
              startClip={record}
            />
          )
        ) : (
          <Guidance
            helper="wisp"
            title="No competitors tracked yet"
            description={
              writable
                ? "Start with a company your customers compare you with. Add its website, then choose a pricing page or changelog to monitor."
                : session.read_only
                  ? "This workspace is read-only. Competitor profiles, changes and comparisons will appear here."
                  : "Ask an owner or product lead to add a competitor. You’ll be able to review changes and compare features here."
            }
            action={
              writable ? (
                <button className="btn primary" onClick={() => setAdd(true)}>
                  <Plus />
                  Add the first competitor
                </button>
              ) : (
                <button className="btn" onClick={openGuide}>
                  Workspace guide
                </button>
              )
            }
          />
        )}
      </Load>
      {add && <ProfileForm close={() => setAdd(false)} />}
    </section>
  );
}
