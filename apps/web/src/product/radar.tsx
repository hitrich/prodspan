"use client";
import { useInsight } from "../helpers/insights";
import { answerText } from "./answer-text";
import { Discovery } from "./decision-tools";
import "./radar.css";
import { PlanningReading } from "./planning-reading";
import type { AntiSlopGateResult, MarketPainCitation, UnicornCandidateInput } from "@prodspan/idea-gtm/radar";
import { Button } from "@prodspan/ui";
import {
  ArrowRight,
  ArrowLeft,
  ArrowUpRight,
  Ban,
  Banknote,
  FileSearch,
  MessageSquareQuote,
  CircleCheck,
  CircleAlert,
  Users,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { api, useApp, useData } from "../shared";
import { BuildVsDistSplitBar } from "./distribution-split";
import { usePages, useSearchTerm } from "./pages";
import { stepReading } from "./step-reading";
import {
  byName,
  CopyButton,
  date,
  Dialog,
  Empty,
  Field,
  Head,
  human,
  Load,
  Select,
  Submit,
  TableRows,
  Tabs,
  triage,
  useShortcuts,
  useTask,
  type Surface,
} from "./ui";
import { RadarEditor, powers, sourceNames } from "./radar-editor";
import { draftKey, readDraft } from "./radar-draft";

export type Opportunity = {
  id: string;
  title: string;
  category: string;
  created_at: string;
  status: string;
  helmer_power_type: string | null;
  icp_profile_json: {
    persona: string;
    company_size?: string;
    candidate?: Omit<UnicornCandidateInput, "painCitations">;
    synthetic?: boolean;
    ceiling_diagnosis?: AntiSlopGateResult["ceilingDiagnosis"];
  };
  genericity_rejection_score: number;
  rejection_audit_json: AntiSlopGateResult;
  why_now_catalyst: string;
  asymmetric_wedge: string;
  buyer_budget_line: string;
  pain_evidence_count: number;
  unicorn_ceiling_score: number;
  distribution_feasibility_score: number;
  product_weight_pct: number;
  promoted_bet_id: string | null;
  first_report?: MarketPainCitation;
};
export type Dossier = Opportunity & { evidence_citations_json: MarketPainCitation[] };
const list = "/v1/radar/opportunities";
const statuses = {
  shortlisted: "Shortlist",
  rejected_generic: "Needs revision",
  promoted_to_bet: "Promoted",
};
const explanations = {
  venture_scale_unicorn: "Venture scale",
  profitable_cash_cow: "Durable niche",
  indie_trap_capped: "Limited scale",
};
const display = (s: string | null | undefined) => (s ? human(s) : "—");
const num = new Intl.NumberFormat("en-US");
const USD = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
  minimumFractionDigits: 0,
});

export function Radar() {
  const { session, params, setParams, toast, go } = useApp();
  const canReview = !session.read_only && ["product_lead", "owner"].includes(session.role);
  const tab = params.get("tab") || "";
  const status = Object.hasOwn(statuses, tab) ? tab : "shortlisted";
  const rejected = status === "rejected_generic";
  const selected = params.get("opportunityId");
  const requested = params.get("setup") === "idea";
  const [search, setSearch] = useState(params.get("radarSearch") || "");
  const term = useSearchTerm(search);
  const ceiling = params.get("minCeiling") || "",
    feasibility = params.get("minReach") || "",
    power = params.get("power") || "";
  const filters = [power, ceiling, feasibility].filter(Boolean).length;
  const [showFilters, setFilters] = useState(filters > 0);
  const order = params.get("rankBy") || (rejected ? "genericity" : "ceiling");
  const q = new URLSearchParams({ status, sort: order });
  if (term) q.set("q", term);
  if (power) q.set("helmer_power", power);
  if (ceiling) q.set("min_ceiling", ceiling);
  if (feasibility) q.set("min_dist_feasibility", feasibility);
  const results = usePages<Opportunity>(list + "?" + q);
  const rows = results.data || [],
    lead = rows[0];
  const total = Number(results.headers?.get("X-Total-Count") || rows.length);
  const allDemo = total === rows.length && rows.every((row) => row.icp_profile_json.synthetic);
  const detail = useData<Dossier>(selected ? list + "/" + encodeURIComponent(selected) : null);
  const editor = requested && canReview && (!selected || (detail.data && !detail.data.promoted_bet_id));
  const open = (row: Opportunity) => setParams({ opportunityId: row.id, copilot: null, setup: null });
  const create = () => setParams({ setup: "idea", opportunityId: null, copilot: null });
  useShortcuts({ n: create }, canReview && !editor && !selected);
  useEffect(() => {
    setSearch(params.get("radarSearch") || "");
  }, [params.get("radarSearch")]);
  const clear = () => {
    setSearch("");
    setParams({ minCeiling: null, minReach: null, power: null, radarSearch: null });
  };
  const sorts = {
    ceiling: "Highest potential",
    distribution: "Easiest to reach",
    evidence: "Most reports",
    ...(rejected ? { genericity: "Most work needed" } : {}),
  };
  return (
    <section className="ps ps-page ps-radar">
      <Head title="Idea Radar">
        {canReview ? (
          <Button size="sm" finish="smoked" leadingIcon={<Plus />} onClick={create}>
            Review idea
          </Button>
        ) : (
          <small>{session.read_only ? "Read only" : "Owners and product leads can submit ideas."}</small>
        )}
      </Head>
      {requested && !canReview && (
        <div className="ps-split radar-resume" role="status">
          <p>
            {session.read_only
              ? "Browse the reports here. Switch to a writable workspace to review your idea."
              : "Ask an owner or product lead to submit your review. You can still read the reports."}
          </p>
          <button className="btn" onClick={() => go("/get-started")}>
            Back to setup
          </button>
        </div>
      )}
      {canReview && !editor && !selected && <ResumeDraft key={draftKey(session)} resume={create} />}
      <Tabs
        label="Opportunity status"
        items={statuses}
        active={status}
        change={(tab) => {
          setSearch("");
          setParams({
            tab,
            setup: null,
            rankBy: null,
            opportunityId: null,
            minCeiling: null,
            minReach: null,
            power: null,
            radarSearch: null,
          });
        }}
      />
      {(lead || results.loading || search || term || filters > 0 || showFilters) && (
        <div className="radar-tools">
          <div className="radar-search">
            <Search />
            <input
              aria-label="Search ideas"
              className="field"
              type="search"
              maxLength={120}
              placeholder="Idea or buyer"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setParams({ radarSearch: e.target.value || null });
              }}
            />
          </div>
          <button className="btn" aria-expanded={showFilters} onClick={() => setFilters(!showFilters)}>
            <SlidersHorizontal />
            Filters{filters ? " · " + filters : ""}
          </button>
          <Select
            label="Rank opportunities by"
            value={order}
            items={sorts}
            change={(rankBy) => setParams({ rankBy })}
          />
        </div>
      )}
      {showFilters && (
        <div className="radar-filters">
          <Select
            label="Competitive advantage"
            value={power}
            change={(power) => setParams({ power })}
            items={{ "": "All advantages", ...powers }}
          />
          <Select
            label="Minimum ceiling"
            value={ceiling}
            change={(minCeiling) => setParams({ minCeiling })}
            items={{
              "": "Any potential",
              "42": "Potential ≥ 42",
              "70": "Potential ≥ 70",
              "85": "Potential ≥ 85",
            }}
          />
          <Select
            label="Minimum reach"
            value={feasibility}
            change={(minReach) => setParams({ minReach })}
            items={{ "": "Any reach", "50": "Reach ≥ 50", "75": "Reach ≥ 75", "90": "Reach ≥ 90" }}
          />
          {filters > 0 && (
            <button
              className="btn ghost"
              onClick={() => setParams({ minCeiling: null, minReach: null, power: null })}
            >
              <X />
              Clear filters
            </button>
          )}
        </div>
      )}
      <Load query={results}>
        {lead ? (
          <IdeaBoard key={q.toString()} {...{ rows, rejected, open, allDemo, total, order }}>
            {results.more && (
              <div className="ps-split ps-pad">
                <small>
                  {rows.length} of {total} ideas
                </small>
                <button className="btn" disabled={results.loadingMore} onClick={results.loadMore}>
                  {results.loadingMore ? "Loading…" : "Load more"}
                </button>
              </div>
            )}
          </IdeaBoard>
        ) : (
          <Empty
            title={
              term || filters
                ? "No ideas match these filters"
                : rejected
                  ? "No rejected ideas"
                  : status === "promoted_to_bet"
                    ? "No ideas promoted yet"
                    : "No ideas on the shortlist yet"
            }
          >
            {term || filters ? (
              <button className="btn" onClick={clear}>
                Clear search and filters
              </button>
            ) : rejected ? (
              <p>When an idea misses the shortlist, you’ll see what to change here.</p>
            ) : status === "promoted_to_bet" ? (
              <>
                <p>Promote a shortlisted idea to start a draft bet and a launch plan.</p>
                <button className="btn" onClick={() => setParams({ tab: null, rankBy: null })}>
                  View shortlist
                </button>
              </>
            ) : (
              <>
                <p>
                  Describe the problem a buyer needs to solve. You can save a draft and add customer reports
                  later.
                </p>
                {canReview && (
                  <button className="btn" onClick={create}>
                    Review your first idea
                  </button>
                )}
              </>
            )}
          </Empty>
        )}
      </Load>
      {selected && !editor && (
        <Dialog
          title="Idea review"
          drawer
          close={() => setParams({ opportunityId: null, setup: null })}
          navigation={triage(rows, selected, open)}
        >
          <Load query={detail}>
            {detail.data && (
              <Review
                key={selected}
                row={detail.data}
                canReview={canReview}
                revise={() => setParams({ setup: "idea", copilot: null })}
                changed={() => {
                  results.reload();
                  detail.reload();
                }}
              />
            )}
          </Load>
        </Dialog>
      )}
      {editor && (
        <RadarEditor
          key={draftKey(session, selected || undefined)}
          initial={selected ? detail.data : undefined}
          close={() => setParams({ setup: null })}
          saved={(result) => {
            setSearch("");
            setParams({
              setup: null,
              tab: result.status,
              opportunityId: result.id,
              copilot: null,
              radarSearch: null,
              rankBy: null,
              power: null,
              minCeiling: null,
              minReach: null,
            });
            results.reload();
            toast(result.status === "shortlisted" ? "Added to shortlist" : "Review saved in rejection audit");
          }}
        />
      )}
    </section>
  );
}

function ResumeDraft({ id, resume }: { id?: string; resume: () => void }) {
  const { session } = useApp();
  const [draft] = useState(() => readDraft(draftKey(session, id)));
  if (!draft) return null;
  return (
    <div className="ps-split radar-resume">
      <div className="ps-grow">
        <strong>{draft.fields.title.trim() || "Untitled idea"}</strong>
        <small>
          {id ? "Revision" : "Draft"} on this device · Step {draft.step + 1} of 3 · {draft.reports.length}{" "}
          {draft.reports.length === 1 ? "report" : "reports"}
        </small>
      </div>
      <button className="btn" onClick={resume}>
        Resume draft <ArrowRight />
      </button>
    </div>
  );
}

const ticks = Array.from({ length: 100 }, (_, index) => index);

// Each column pair is a single idea, in the same order as the list. Revision
// mode compares counts on a fresh scale, never counts against scores.
function IdeaComparison({
  rows,
  current,
  rejected,
  setFocus,
  open,
}: {
  rows: Opportunity[];
  current: Opportunity;
  rejected: boolean;
  setFocus: (id: string) => void;
  open: (row: Opportunity) => void;
}) {
  const plot = useRef<HTMLDivElement>(null);
  const held = useRef(false);
  useEffect(() => {
    const rail = plot.current;
    const mark = rail?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if (!rail || !mark || rail.scrollWidth <= rail.clientWidth) return;
    const frame = rail.getBoundingClientRect();
    const box = mark.getBoundingClientRect();
    if (box.left < frame.left) rail.scrollLeft += box.left - frame.left;
    if (box.right > frame.right) rail.scrollLeft += box.right - frame.right;
  }, [current.id]);
  const primary = (row: Opportunity) =>
    rejected ? row.rejection_audit_json.distinctOriginDomains : row.unicorn_ceiling_score;
  const secondary = (row: Opportunity) =>
    rejected ? row.pain_evidence_count : row.distribution_feasibility_score;
  const a = rejected ? "Sites" : "Potential";
  const b = rejected ? "Reports" : "Reach";
  const ceiling = rejected
    ? Math.max(2, 2 * Math.ceil(Math.max(...rows.map((row) => Math.max(primary(row), secondary(row)))) / 2))
    : 100;
  return (
    <div className="idea-compare">
      <div className="idea-legend">
        <button type="button" aria-label={"Open review for " + current.title} onClick={() => open(current)}>
          <span>{current.title}</span> <ArrowUpRight size={14} aria-hidden />
        </button>
        <small>
          {a}{" "}
          <b>
            <PlanningReading value={primary(current)} />
          </b>
        </small>
        <small>
          {b}{" "}
          <b>
            <PlanningReading value={secondary(current)} />
          </b>
        </small>
      </div>
      <div className="idea-columns">
        <div className="idea-scale" aria-hidden>
          <span>{ceiling}</span>
          <span>{ceiling / 2}</span>
          <span>0</span>
        </div>
        <div
          className="idea-positions"
          role="group"
          ref={plot}
          aria-label={rejected ? "Compare reports and sites" : "Compare idea scores"}
          onPointerLeave={() => {
            held.current = false;
          }}
          onKeyDown={(event) => stepReading(event, "horizontal")}
        >
          {rows.map((row, i) => (
            <button
              type="button"
              key={row.id}
              aria-label={
                i + 1 + ". " + row.title + ", " + a + " " + primary(row) + ", " + b + " " + secondary(row)
              }
              aria-pressed={current.id === row.id}
              tabIndex={current.id === row.id ? 0 : -1}
              onPointerEnter={(e) => {
                if (e.pointerType === "mouse" && !held.current) setFocus(row.id);
              }}
              onFocus={() => setFocus(row.id)}
              onClick={() => {
                held.current = true;
                setFocus(row.id);
              }}
            >
              <span aria-hidden>
                <i style={{ height: (primary(row) / ceiling) * 100 + "%" }} />
                <i style={{ height: (secondary(row) / ceiling) * 100 + "%" }} />
              </span>
              {i + 1}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}

function IdeaBoard({
  rows,
  rejected,
  open,
  allDemo,
  total,
  children,
  order,
}: {
  rows: Opportunity[];
  rejected: boolean;
  open: (row: Opportunity) => void;
  allDemo: boolean;
  total: number;
  order: string;
  children: ReactNode;
}) {
  const [focus, setFocus] = useState<string>();
  const [axis, setAxis] = useState(order === "distribution" ? "reach" : "score");
  const [showBudget, setShowBudget] = useState(false);
  const position = Math.max(
    0,
    rows.findIndex((row) => row.id === focus),
  );
  const current = rows[position]!;
  const score = (row: Opportunity) => row.unicorn_ceiling_score;
  const label = "Potential";
  const reach = current.distribution_feasibility_score;
  // Pagination can leave ideas off screen. The mark describes only the loaded comparison set.
  const median = useMemo(() => {
    const values = rows
      .map((row) => (axis === "reach" ? row.distribution_feasibility_score : row.unicorn_ceiling_score))
      .filter(Number.isFinite)
      .sort((a, b) => a - b);
    if (values.length < 2) return null;
    const mid = Math.floor(values.length / 2);
    return values.length % 2 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2;
  }, [rows, axis]);
  const domains = current.rejection_audit_json.distinctOriginDomains;
  const report = current.first_report;
  const budget = !rejected && current.buyer_budget_line;
  const canCompare = Boolean(budget && report);
  const budgetVisible = !!budget && (!report || showBudget);
  const promoted = !!current.promoted_bet_id;
  return (
    <div className="idea-board">
      <div className="idea-index">
        <div className="idea-count">
          <strong role="status">
            {total} {allDemo ? "demo " : ""}
            {total === 1 ? "idea" : "ideas"}
          </strong>
          <span>{rejected ? "Review the missing pieces" : "Scores out of 100"}</span>
        </div>
        {rows.length > 1 && (
          <IdeaComparison rows={rows} current={current} rejected={rejected} setFocus={setFocus} open={open} />
        )}
        <div className="radar-grid">
          <table aria-label={rejected ? "Rejected ideas" : "Market opportunities"}>
            <TableRows rows={rows} estimate={102}>
              {(row, index) => (
                <tr
                  key={row.id}
                  onPointerEnter={(e) => {
                    if (e.pointerType === "mouse") setFocus(row.id);
                  }}
                  data-current={current.id === row.id}
                >
                  <td>
                    <div className="idea-option">
                      <span className="idea-rank">{index + 1}</span>
                      <span className="idea-name">
                        <button
                          type="button"
                          onFocus={() => setFocus(row.id)}
                          onClick={() => open(row)}
                          aria-label={"Inspect " + row.title}
                          aria-describedby={"audience-" + row.id + " reports-" + row.id + " scores-" + row.id}
                        >
                          {row.title}
                        </button>
                        <small className="idea-audience" id={"audience-" + row.id}>
                          <span>
                            <Users aria-hidden size={14} />
                            {!allDemo && row.icp_profile_json.synthetic ? "Demo · " : ""}
                            {row.icp_profile_json.persona || row.category}
                          </span>
                          <span>
                            <MessageSquareQuote size={14} aria-hidden />
                            {row.pain_evidence_count} {row.pain_evidence_count === 1 ? "report" : "reports"}
                          </span>
                        </small>
                        <small
                          className="idea-differentiator"
                          data-rejected={rejected}
                          id={"reports-" + row.id}
                        >
                          {rejected
                            ? reason(row)
                            : answerText(
                                row.icp_profile_json.candidate?.problemStatement || row.asymmetric_wedge,
                              )}
                        </small>
                      </span>
                      <span className="idea-pair" id={"scores-" + row.id}>
                        {rejected ? (
                          <span className="idea-report-count">
                            <small>Sites</small>
                            <b>{row.rejection_audit_json.distinctOriginDomains}</b>
                          </span>
                        ) : (
                          <span>
                            <small>{label}</small>
                            <b>{score(row)}</b>
                          </span>
                        )}
                        <span>
                          <small>Reach</small>
                          <b>{row.distribution_feasibility_score}</b>
                        </span>
                      </span>
                      <ArrowUpRight aria-hidden="true" />
                    </div>
                  </td>
                </tr>
              )}
            </TableRows>
          </table>
          {children}
        </div>
      </div>
      <section className="idea-lens" aria-label="Idea preview">
        {rows.length > 1 && (
          <div className="ps-split idea-browse">
            <small>
              Idea {position + 1} of {rows.length}
            </small>
            <div className="ps-line">
              <button
                className="icon-btn"
                aria-label="Preview previous idea"
                onClick={() => setFocus(rows[(position + rows.length - 1) % rows.length]!.id)}
              >
                <ArrowLeft />
              </button>
              <button
                className="icon-btn"
                aria-label="Preview next idea"
                onClick={() => setFocus(rows[(position + 1) % rows.length]!.id)}
              >
                <ArrowRight />
              </button>
            </div>
          </div>
        )}
        <div className="idea-story" aria-live="polite">
          <small>
            {rejected ? "Needs revision" : current.icp_profile_json.persona || current.category} · {domains}{" "}
            {domains === 1 ? "source site" : "source sites"}
          </small>
          <h2>{current.title}</h2>
          <p>
            {rejected
              ? answerText(current.rejection_audit_json.rejectionReasons?.[0]?.detail, reason(current))
              : answerText(current.icp_profile_json.candidate?.proposedSolution || current.asymmetric_wedge)}
          </p>
          {canCompare && (
            <div
              className="idea-proof"
              role="group"
              aria-label="Supporting evidence"
              onKeyDown={(event) => stepReading(event, "horizontal", (i) => setShowBudget(i === 1))}
            >
              <button aria-pressed={!showBudget} onClick={() => setShowBudget(false)}>
                <MessageSquareQuote size={15} aria-hidden /> Buyer report
              </button>
              <button aria-pressed={showBudget} onClick={() => setShowBudget(true)}>
                <Banknote size={15} aria-hidden /> Budget
              </button>
            </div>
          )}
          {report && !budgetVisible && (
            <figure>
              <blockquote>“{answerText(report.excerptRedacted)}”</blockquote>
              <figcaption>
                {current.icp_profile_json.synthetic ? "Demo report" : report.sourceDomain} ·{" "}
                {date(report.observedAt)}
              </figcaption>
            </figure>
          )}
          {budgetVisible && (
            <figure>
              <blockquote>{answerText(current.buyer_budget_line)}</blockquote>
              <figcaption>Confirm this budget with the buyer.</figcaption>
            </figure>
          )}
          <button className="btn primary" onClick={() => open(current)}>
            {rejected ? "See what to change" : promoted ? "Review next steps" : "View recommendation"}{" "}
            <ArrowRight />
          </button>
        </div>
        {!rejected && (
          <div className="idea-instrument">
            <div className="idea-dial" aria-hidden="true">
              <svg viewBox="0 0 216 216" fill="none">
                {ticks.map((i) => (
                  <path
                    key={i}
                    stroke="currentColor"
                    strokeWidth={i % 5 ? 1 : 1.5}
                    d={i % 5 ? "M108 4v4" : "M108 2v9"}
                    transform={"rotate(" + i * 3.6 + " 108 108)"}
                  />
                ))}
                {[score(current), reach].map((n, i) => (
                  <g
                    key={i}
                    transform="rotate(-90 108 108)"
                    strokeWidth={i === (axis === "reach" ? 1 : 0) ? 10 : 6}
                  >
                    <circle cx="108" cy="108" r={i ? 74 : 89} stroke="var(--dial-rail)" />
                    <circle
                      cx="108"
                      cy="108"
                      r={i ? 74 : 89}
                      pathLength="100"
                      strokeDasharray="100"
                      strokeDashoffset={100 - n}
                      stroke={i ? "var(--chart-6)" : "var(--accent-graphic)"}
                    />
                  </g>
                ))}
                <g
                  className="idea-needle"
                  style={{ rotate: (axis === "reach" ? reach : score(current)) * 3.6 + "deg" }}
                >
                  <circle
                    cx="108"
                    cy={axis === "reach" ? 34 : 19}
                    r="5.5"
                    fill="var(--bg-surface)"
                    stroke={axis === "reach" ? "var(--chart-6)" : "var(--accent-graphic)"}
                    strokeWidth="3"
                  />
                </g>
                {median != null && (
                  <g className="idea-benchmark" style={{ rotate: median * 3.6 + "deg" }}>
                    <rect
                      x="103"
                      y="14"
                      width="10"
                      height="10"
                      rx="2"
                      style={{ translate: axis === "reach" ? "0 15px" : "0 0" }}
                      transform="rotate(45 108 19)"
                      stroke="var(--bg-surface)"
                      strokeWidth="2.5"
                      fill="var(--text-primary)"
                    />
                  </g>
                )}
              </svg>
              <span>
                <b>
                  <PlanningReading value={axis === "reach" ? reach : score(current)} />
                </b>
                {axis === "reach" ? "Reach" : label}
              </span>
            </div>
            <div
              className="idea-axis"
              role="group"
              aria-label="Inspect idea scores"
              onKeyDown={(event) => stepReading(event, "vertical", (i) => setAxis(i ? "reach" : "score"))}
            >
              <button type="button" aria-pressed={axis === "score"} onClick={() => setAxis("score")}>
                {label}
                <b>{score(current)}</b>
              </button>
              <button type="button" aria-pressed={axis === "reach"} onClick={() => setAxis("reach")}>
                Reach<b>{reach}</b>
              </button>
              <small>
                {axis === "reach"
                  ? "How easily you can reach this buyer."
                  : "Market size and how hard it is to copy the solution."}
              </small>
              {median != null && (
                <span className="idea-midpoint" aria-live="polite" aria-atomic="true">
                  <span className="ps-visually-hidden">{axis === "reach" ? "Reach" : label} </span>
                  Median {median.toLocaleString("en-US")} · {rows.length}{" "}
                  {rows.length < total ? "loaded" : "ideas"}
                </span>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function reason(row: Opportunity) {
  const r = row.rejection_audit_json.rejectionReasons?.[0]?.code;
  const names: Record<string, string> = {
    SLOP_AI_WRAPPER: "Common assistant feature",
    INSUFFICIENT_PAIN_EVIDENCE_DOM_INV_16: "Too few reports",
    SINGLE_DOMAIN_ECHO_CHAMBER: "Single source site",
    STALE_MARKET_EVIDENCE: "Outdated reports",
    ZERO_STRUCTURAL_MOAT: "No barrier to entry",
    MISSING_WEDGE_OR_BUDGET_LINE: "Unclear buyer budget",
    MISSING_WHY_NOW_INFLECTION: "Missing date for the change",
    SLOP_VAGUE_WHY_NOW: "Unclear timing",
  };
  return r ? (names[r] ?? human(r.replace(/^SLOP_/, ""))) : "Review failed";
}

function BuyerReports({ row }: { row: Dossier }) {
  const reports = row.evidence_citations_json;
  const [index, select] = useState(0);
  const [all, showAll] = useState(false);
  const active = index % Math.max(reports.length, 1);
  const { distinctPainCount, distinctOriginDomains } = row.rejection_audit_json;
  if (!reports.length) return <p>No reports yet. Add a customer quote and a link to the original post.</p>;
  const report = (item: MarketPainCitation, i: number) => {
    const quote = answerText(item.excerptRedacted);
    return (
      <figure key={item.citationId} hidden={!all && active !== i}>
        <blockquote dir="auto">{quote ? "“" + quote + "”" : "No excerpt available."}</blockquote>
        {item.additionalExcerpts?.map((t) => (
          <blockquote key={t} dir="auto">
            “{answerText(t)}”
          </blockquote>
        ))}
        <figcaption className="ps-split">
          <span>
            {row.icp_profile_json.synthetic ? (
              <strong>{sourceNames[item.sourceKind]} · Demo</strong>
            ) : (
              <a href={item.sourceUrl} target="_blank" rel="noreferrer noopener" className="ps-link">
                {item.sourceDomain}
                <ArrowUpRight />
              </a>
            )}
            {" · "}
            {date(item.observedAt)}
            {item.manual && item.sourceKind !== "manual_pain_drop" ? " · Imported" : ""}
          </span>
          {quote && <CopyButton label="Copy customer quote" text={quote} />}
        </figcaption>
      </figure>
    );
  };
  return (
    <>
      <p>
        {distinctPainCount} independent {distinctPainCount === 1 ? "report" : "reports"} across{" "}
        {distinctOriginDomains} {distinctOriginDomains === 1 ? "site" : "sites"}
      </p>
      {reports.length > 1 && (
        <div className="ps-split radar-report-tools">
          <div className="ps-line">
            {!all && (
              <>
                <button
                  className="icon-btn"
                  aria-label="Previous buyer report"
                  onClick={() => select((active + reports.length - 1) % reports.length)}
                >
                  <ArrowLeft />
                </button>
                <small role="status">
                  {active + 1} of {reports.length}
                </small>
                <button
                  className="icon-btn"
                  aria-label="Next buyer report"
                  onClick={() => select((active + 1) % reports.length)}
                >
                  <ArrowRight />
                </button>
              </>
            )}
          </div>
          <button className="btn ghost" aria-expanded={all} onClick={() => showAll(!all)}>
            {all ? "One at a time" : "Show all"}
          </button>
        </div>
      )}
      <div aria-live={all ? "off" : "polite"}>{reports.map(report)}</div>
    </>
  );
}

function Review({
  row,
  canReview,
  revise,
  changed,
}: {
  row: Dossier;
  canReview: boolean;
  revise: () => void;
  changed: () => void;
}) {
  const { go, toast, params } = useApp(),
    task = useTask();
  const [promoting, promote] = useState(false);
  const [section, choose] = useState(row.status === "rejected_generic" ? "audit" : "evidence");
  const [surface, assign] = useState("");
  const options = useData<Surface[]>(promoting ? "/v1/surfaces" : null);
  const audit = row.rejection_audit_json;
  const profile = row.icp_profile_json,
    c = profile.candidate;
  const ready = row.status === "shortlisted";
  useInsight(
    promoting || params.has("drawer")
      ? null
      : row.status === "rejected_generic" && section === "audit"
        ? {
            id: "radar-rejection",
            helper: "scout",
            priority: 2,
            lens: "gtm_launch_director",
            message: "Let’s check what would move this idea onto the shortlist.",
            question:
              "Which check stopped this rejected idea from making the shortlist? What independent evidence would change that decision?",
          }
        : ready && section === "evidence" && row.evidence_citations_json.length > 1
          ? {
              id: "radar-reports",
              helper: "bloom",
              priority: 2,
              lens: "gtm_launch_director",
              message: "People report this problem. Who would pay to solve it?",
              question:
                "Review the independent reports for this shortlisted idea. Which ones support a real buyer budget, and what question would uncover a reason not to buy?",
            }
          : null,
  );
  return (
    <div className="ps-stack radar-review">
      <div>
        <small>
          {profile.synthetic ? "Sample idea · " : ""}
          {[profile.persona || row.category, profile.company_size, date(row.created_at)]
            .filter(Boolean)
            .join(" · ")}
        </small>
        <h2>{row.title}</h2>
        <p>{answerText(c?.problemStatement || row.asymmetric_wedge)}</p>
      </div>
      {canReview && !row.promoted_bet_id && <ResumeDraft id={row.id} resume={revise} />}
      <section className="radar-outcome">
        <h3>{ready ? "What to test next" : row.promoted_bet_id ? "Ready to plan" : "What to change"}</h3>
        {ready ? (
          <>
            <p>Ask the buyer what their last workaround cost and who could approve a pilot.</p>
            {section !== "strategy" && row.buyer_budget_line && (
              <p>
                <strong>
                  <Banknote aria-hidden size={15} /> Budget to confirm
                </strong>{" "}
                {answerText(row.buyer_budget_line)}
              </p>
            )}
            <small>
              {canReview
                ? "Promoting creates a draft bet and launch plan. Nothing goes live."
                : "An owner or product lead can turn this idea into a draft bet and launch plan."}
            </small>
          </>
        ) : row.promoted_bet_id ? (
          <p>Check the success criteria on the bet, then use its launch plan to reach the first buyers.</p>
        ) : (
          <p>
            {audit.distinctPainCount < 5
              ? `Collect ${5 - audit.distinctPainCount} more independent ${audit.distinctPainCount === 4 ? "report" : "reports"}${audit.distinctOriginDomains < 2 ? " across at least two sites in total" : ""}.`
              : reason(row) + ". Review the checks before resubmitting."}{" "}
            {canReview
              ? "Revise this idea to run the checks again."
              : "An owner or product lead can revise this idea."}
          </p>
        )}
      </section>
      <div className="ps-line radar-actions">
        {ready && canReview && (
          <>
            <button className="btn primary" onClick={() => promote(true)}>
              Promote to bet <ArrowRight />
            </button>
            <button
              className="btn"
              aria-label="Generate launch plan"
              onClick={() => go("/launch", { new: "market_opportunity", targetId: row.id })}
            >
              <span className="radar-long">Generate launch plan</span>
              <span className="radar-compact">Launch plan</span>
            </button>
          </>
        )}
        {row.promoted_bet_id && (
          <>
            <button className="btn" onClick={() => go("/bets", { betId: row.promoted_bet_id })}>
              Open bet <ArrowUpRight />
            </button>
            <button
              className="btn"
              onClick={() => go("/launch", { targetType: "strategic_bet", targetId: row.promoted_bet_id })}
            >
              Launch plan <ArrowRight />
            </button>
          </>
        )}
        {!row.promoted_bet_id && canReview && (
          <button className="btn ghost" onClick={revise} aria-label="Revise idea" title="Revise idea">
            <Pencil size={15} aria-hidden="true" />
            <span>Revise idea</span>
          </button>
        )}
      </div>
      <Tabs
        label="Opportunity detail"
        items={{ evidence: "Reports · " + row.pain_evidence_count, strategy: "Strategy", audit: "Checks" }}
        active={section}
        change={choose}
      />
      {section === "evidence" && (
        <div className="radar-citations">
          <BuyerReports key={row.id} row={row} />
        </div>
      )}
      {section === "strategy" && (
        <>
          <BuildVsDistSplitBar product={row.product_weight_pct} />
          <dl className="radar-facts">
            <dt>What changed{c?.catalystDate ? " · " + date(c.catalystDate) : ""}</dt>
            <dd>{answerText(row.why_now_catalyst, "No dated change supplied")}</dd>
            <dt>Proposed solution</dt>
            <dd>{answerText(c?.proposedSolution, "No solution proposed yet.")}</dd>
            <dt>Why it could be hard to copy</dt>
            <dd>
              {answerText(row.asymmetric_wedge !== c?.proposedSolution ? row.asymmetric_wedge : "")}{" "}
              {answerText(c?.incumbentCannibalizationProof)}
              <p>
                {display(row.helmer_power_type)} · {display(c?.greenwaldBarrier)}
              </p>
            </dd>
            <dt>Buyer budget</dt>
            <dd>{answerText(row.buyer_budget_line, "No budget supplied")}</dd>
            <dt>How to reach buyers · {row.distribution_feasibility_score} / 100</dt>
            <dd>
              {c &&
                [
                  c.requiresEnterpriseFieldSalesForFirst100 ? "Field sales needed" : "Self-serve entry",
                  c.hasReachableNicheCommunities ? "Community access" : "No identified community",
                  c.estimatedCacPaybackMonths + " months to recover acquisition cost",
                ].join(" · ")}
            </dd>
            <dt>Potential · {row.unicorn_ceiling_score} / 100</dt>
            <dd>
              {profile.ceiling_diagnosis && explanations[profile.ceiling_diagnosis]}
              {c && (
                <p>
                  {num.format(c.addressableAccountsCount)} possible accounts × {USD.format(c.estimatedAcvUsd)}{" "}
                  per year = {USD.format(c.addressableAccountsCount * c.estimatedAcvUsd)} potential annual
                  market. Estimates use {c.grossMarginEstimatePct}% gross margin and{" "}
                  {c.expansionMultiplierNrr}× net retention.
                </p>
              )}
            </dd>
          </dl>
          <Discovery key={row.id} />
        </>
      )}
      {section === "audit" && (
        <div className="radar-checks">
          <h3>{audit.passed ? "Shortlist checks passed" : "Why this idea missed the shortlist"}</h3>
          <dl className="radar-thresholds">
            {[
              {
                label: "Independent reports",
                value: audit.distinctPainCount,
                threshold: "At least 5",
                pass: audit.distinctPainCount >= 5,
              },
              {
                label: "Source sites",
                value: audit.distinctOriginDomains,
                threshold: "At least 2",
                pass: audit.distinctOriginDomains >= 2,
              },
              {
                label: "Penalty points",
                value: row.genericity_rejection_score + " / 100",
                threshold: "Under 40",
                pass: row.genericity_rejection_score < 40,
              },
            ].map(({ label, value, threshold, pass }) => (
              <div key={label}>
                <dt>
                  {pass ? (
                    <CircleCheck size={16} aria-label="Met" />
                  ) : (
                    <CircleAlert size={16} aria-label="Needs work" />
                  )}
                  {label}
                </dt>
                <dd>
                  <b>{value}</b>
                  <small>{threshold}</small>
                </dd>
              </div>
            ))}
          </dl>
          <p>The shortlist also requires a clear advantage, a recent change and a buyer budget.</p>
          {audit.counterPositioningOverrideApplied && (
            <p>+15 for saturation after accounting for incumbent revenue risk.</p>
          )}
          {audit.rejectionReasons?.map((issue) => (
            <div key={issue.code}>
              <Ban size={16} />
              <p>{answerText(issue.detail)}</p>
              <b>+{issue.penalty}</b>
            </div>
          ))}
          <small>
            This review uses submitted reports and estimates. Verify the original sources before investing.
          </small>
        </div>
      )}
      {promoting && (
        <Dialog title="Promote to bet" close={() => !task.busy && promote(false)}>
          <form
            className="ps-stack"
            onSubmit={(e) => {
              e.preventDefault();
              void task.run(async () => {
                const result = await api<{ bet_id: string; blueprint_id: string }>(
                  list + "/" + row.id + "/promote",
                  { surface_id: surface || null },
                );
                changed();
                toast("Draft bet and launch plan created");
                go("/launch", { blueprintId: result.blueprint_id });
              });
            }}
          >
            <p>
              Create a draft bet and an editable launch plan for <b>{row.title}</b>. The idea moves to
              Promoted and the plan opens next. Nothing goes live.
            </p>
            <Load query={options}>
              <Field
                label="Product surface"
                hint="Choose an existing product area or leave it unassigned for now."
              >
                <Select
                  label="Product surface"
                  value={surface}
                  items={{ "": "Leave unassigned", ...byName(options.data) }}
                  change={assign}
                />
              </Field>
            </Load>
            {task.error && (
              <p role="alert" className="ps-critical">
                {task.error}
              </p>
            )}
            <div className="ps-btns">
              <button className="btn" type="button" disabled={task.busy} onClick={() => promote(false)}>
                Cancel
              </button>
              <Submit busy={task.busy}>Create bet and plan</Submit>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}
