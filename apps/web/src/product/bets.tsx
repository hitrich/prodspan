"use client";
import { useInsight } from "../helpers/insights";
import { Button, IconButton, Spinner } from "@loreanai/chrome-ui";
import "./bets.css";
import { answerText } from "./answer-text";
import { Discovery } from "./decision-tools";
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  BookOpen,
  CalendarDays,
  Banknote,
  ChevronRight,
  CircleAlert,
  FileCode2,
  GitPullRequest,
  Pencil,
  Plus,
  RefreshCw,
  ScanSearch,
  Rocket,
  GitFork,
  Waypoints,
} from "lucide-react";
import { useCallback, useLayoutEffect, useMemo, useState } from "react";
import { effectiveQuery } from "../core/url";
import { api, money, num, refreshData, useApp, useData } from "../shared";
import { Guidance } from "../guidance";
import { surfaceFilter } from "./context";
import { DiffChip, useDiffs } from "./inbox";
import { indexGraph, type Bet, type Graph, type Metric } from "./graph";
import { Playbook } from "./playbook";
import { StrategyHead } from "./strategy";
import {
  Confidence,
  forecastLate,
  highRisk,
  Horizon,
  ImpactPlot,
  LedgerCell,
  PortfolioBar,
  PortfolioFollowUp,
  RiskCell,
} from "./bet-readings";
import {
  BetStatus,
  delivery,
  ForecastRail,
  PlanningFilters,
  risk,
  riskQuestions,
  risks,
  todayUTC,
  usePlanningAccess,
  withoutPins,
} from "./strategy-data";
import { triage } from "./ui";
import {
  array,
  byName,
  date,
  Detail,
  Dialog,
  Field,
  human,
  Load,
  options,
  rec,
  type Row,
  rowKey,
  Select,
  Status,
  str,
  Submit,
  type Surface,
  TableRows,
  Tabs,
  useShortcuts,
  useTask,
  value,
} from "./ui";

const path = "/v1/bets";
const nextStates: Record<string, string[]> = {
  draft: ["discovery", "risk_review", "killed"],
  discovery: ["risk_review", "draft", "killed"],
  risk_review: ["discovery", "committed", "killed"],
  committed: ["in_delivery", "risk_review", "killed"],
  in_delivery: ["shipped", "killed"],
  shipped: ["verifying_outcome", "regressed_rolled_back"],
  verifying_outcome: ["verified_win", "partial_win", "flat_missed", "regressed_rolled_back", "killed"],
  verified_win: ["regressed_rolled_back"],
  partial_win: ["regressed_rolled_back"],
  flat_missed: ["killed"],
  killed: [],
  regressed_rolled_back: [],
};
const days = [7, 30, 90];
const dayLabel = (n: number) => (n === 90 ? "M3" : "D" + n);
const sections = ["Basics", "Decision", "Delivery", "Targets", "Risks"];
const measures = [
  "conversion_rate",
  "friction_rate",
  "eval_pass_rate",
  "ai_cost_usd",
  "active_users",
  "p95_latency_ms",
  "signal_count",
];
function Editor({
  item,
  close,
  after,
  surfaces,
}: {
  item?: Bet;
  close: () => void;
  after: (id: string) => void;
  surfaces: Surface[];
}) {
  const { params } = useApp();
  const graph = useData<Graph>("/v1/ost/graph?include_metrics=true");
  const metrics = useData<Metric[]>("/v1/north-star");
  const related = graph.data?.nodes.find(
    (n) => n.id === (item ? item.opportunity_node_id : params.get("ostNode")),
  );
  const [section, setSection] = useState("Basics");
  const task = useTask(),
    hypothesis = rec(item?.hypothesis),
    criteria = array(item?.success_criteria).map(rec);
  const cost = rec(item?.opportunity_cost);
  const measure = str(criteria[0]?.metric_slug, "conversion_rate");
  const draft = !item || item.status === "draft";
  const requiresPlan =
    !!item && ["discovery", "risk_review", "committed", "in_delivery"].includes(item.status);
  const shipped = !!item?.shipped_at;
  return (
    <Dialog title={item ? "Edit strategic bet" : "New strategic bet"} close={close}>
      <Load query={graph.loading || graph.error ? graph : metrics}>
        <form
          className="ps-stack ps-bet-editor"
          onFocusCapture={(event) => {
            const current = event.target.closest<HTMLElement>("[data-bet-section]")?.dataset.betSection;
            if (current) setSection(current);
          }}
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void task.run(async () => {
              const riskMap = Object.fromEntries(
                risks.map((k) => [
                  k,
                  { ...rec(item?.cagan_four_risks?.[k]), rating: f.get(k), mitigation: f.get(k + "_plan") },
                ]),
              );
              const result = await api<Bet>(
                path + (item ? "/" + item.id : ""),
                {
                  title: f.get("title"),
                  surface_id: shipped ? undefined : f.get("surface"),
                  north_star_metric_id: f.get("metric") || null,
                  opportunity_node_id: f.get("node") || null,
                  hypothesis: {
                    ...hypothesis,
                    statement: f.get("hypothesis"),
                    kill_criteria: f.get("stop"),
                    disconfirming_criteria: f.get("stop"),
                    kill_threshold: f.get("kill") ? Number(f.get("kill")) : undefined,
                  },
                  opportunity_cost: {
                    ...cost,
                    explicit_non_goals: String(f.get("exclude") || "")
                      .split("\n")
                      .map((s) => s.trim())
                      .filter(Boolean),
                  },
                  lno_category: f.get("lno"),
                  confidence_score: Number(f.get("confidence")),
                  expected_arr_impact_usd: Number(f.get("arr")),
                  target_ship_date: f.get("date") || null,
                  estimated_effort_days: Number(f.get("effort")),
                  cagan_four_risks: riskMap,
                  success_criteria: shipped
                    ? undefined
                    : [
                        ...days
                          .filter((day) => f.get("d" + day) !== "")
                          .map((day) => {
                            const original = criteria.find((v) => v.checkpoint_days === day);
                            return {
                              ...original,
                              checkpoint_days: day,
                              target: Number(f.get("d" + day)),
                              metric_slug:
                                original && f.get("measure") === measure
                                  ? original.metric_slug
                                  : f.get("measure"),
                              pql_query:
                                original && f.get("query") === str(criteria[0]?.pql_query)
                                  ? original.pql_query
                                  : f.get("query") || "",
                            };
                          }),
                        ...criteria.filter(
                          (v, i) =>
                            !days.includes(Number(v.checkpoint_days)) ||
                            criteria.findIndex((other) => other.checkpoint_days === v.checkpoint_days) !== i,
                        ),
                      ],
                },
                item ? "PATCH" : "POST",
              );
              after(result.id);
            }, "Strategic bet saved");
          }}
        >
          <div className="ps-editor-nav" role="group" aria-label="Jump to bet section">
            {sections.map((label) => (
              <button
                type="button"
                key={label}
                aria-current={section === label ? "location" : undefined}
                onClick={(event) => {
                  const target = event.currentTarget.form?.querySelector<HTMLElement>(
                    '[data-bet-section="' + label + '"]',
                  );
                  if (!target) return;
                  target
                    .querySelector<HTMLElement>(
                      "input:enabled, textarea:enabled, select:enabled, h3[tabindex]",
                    )
                    ?.focus({ preventScroll: true });
                  target.scrollIntoView({
                    block: "start",
                    behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
                      ? "instant"
                      : "smooth",
                  });
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <section className="ps-stack" data-bet-section="Basics">
            <Field label="Title">
              <input
                name="title"
                required
                maxLength={220}
                pattern=".*\S.*"
                defaultValue={item?.title || related?.title || params.get("title") || ""}
              />
            </Field>
            <div className="ps-field-grid">
              <Field label="Surface">
                <select
                  name="surface"
                  disabled={shipped}
                  required
                  defaultValue={
                    item?.surface_id ||
                    related?.surface_id ||
                    related?.surface_ids?.[0] ||
                    surfaceFilter(params, surfaces)
                  }
                >
                  <option value="">Select a surface</option>
                  {surfaces.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field
                label="Opportunity tree node"
                hint={
                  related && !["opportunity", "sub_opportunity"].includes(related.node_kind)
                    ? "This bet links to a solution. Select its active opportunity before saving."
                    : undefined
                }
              >
                <select name="node" required={requiresPlan} defaultValue={related?.id || ""}>
                  <option value="">Unlinked</option>
                  {related &&
                    !["opportunity", "sub_opportunity"].includes(related.node_kind) &&
                    !requiresPlan && <option value={related.id}>{related.title}</option>}
                  {graph.data?.nodes
                    .filter((n) => ["opportunity", "sub_opportunity"].includes(n.node_kind))
                    .map((n) => (
                      <option
                        key={n.id}
                        value={n.id}
                        disabled={requiresPlan && !["active", "validated"].includes(n.status)}
                      >
                        {n.title}
                        {["active", "validated"].includes(n.status) ? "" : " · " + human(n.status)}
                      </option>
                    ))}
                </select>
              </Field>
              <Field label="North Star metric">
                <select
                  key={metrics.data?.length}
                  required={requiresPlan}
                  name="metric"
                  defaultValue={(item ? item.north_star_metric_id : related?.north_star_metric_id) ?? ""}
                >
                  <option value="">Choose a metric</option>
                  {metrics.data?.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="LNO category">
                <select name="lno" defaultValue={item?.lno_category || "leverage"}>
                  {["leverage", "neutral", "overhead"].map((k) => (
                    <option key={k} value={k}>
                      {human(k)}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          </section>
          <section className="ps-stack" data-bet-section="Decision">
            <h3>Decision criteria</h3>
            <Field label="Hypothesis">
              <textarea
                name="hypothesis"
                maxLength={16384}
                required
                placeholder="If we change…, then… because…"
                defaultValue={str(hypothesis.statement, str(item?.hypothesis))}
              />
            </Field>
            {draft && (
              <small>
                Add a linked opportunity, metric, stopping condition, threshold and non-goals before moving to
                discovery.
              </small>
            )}
            <div className="ps-field-grid">
              <Field label="Stop when">
                <input
                  name="stop"
                  defaultValue={str(hypothesis.kill_criteria ?? hypothesis.disconfirming_criteria)}
                  required={requiresPlan}
                  maxLength={16384}
                  placeholder="Conversion falls below…"
                />
              </Field>
              <Field label="Stop threshold">
                <input
                  type="number"
                  step="any"
                  required={requiresPlan}
                  name="kill"
                  defaultValue={str(hypothesis.kill_threshold)}
                />
              </Field>
            </div>
            <Field label="Out of scope" hint="One non-goal per line">
              <textarea
                name="exclude"
                required={requiresPlan}
                rows={2}
                defaultValue={array(cost.explicit_non_goals).join("\n")}
              />
            </Field>
          </section>
          <section className="ps-stack" data-bet-section="Delivery">
            <h3>Return and delivery</h3>
            <div className="ps-field-grid">
              <Field label="Confidence (%)">
                <input
                  type="number"
                  name="confidence"
                  min={0}
                  max={100}
                  required
                  defaultValue={item?.confidence_score ?? 50}
                />
              </Field>
              <Field label="Expected ARR impact ($)">
                <input
                  type="number"
                  step="0.01"
                  name="arr"
                  min={0}
                  defaultValue={item?.expected_arr_impact_usd ?? 0}
                />
              </Field>
              <Field label="Engineering days">
                <input
                  type="number"
                  name="effort"
                  min={1}
                  max={365}
                  required
                  defaultValue={item?.estimated_effort_days || 10}
                />
              </Field>
              <Field label="Target ship date">
                <input type="date" name="date" defaultValue={item?.target_ship_date?.slice(0, 10)} />
              </Field>
            </div>
          </section>
          <section className="ps-stack" data-bet-section="Targets">
            <h3 tabIndex={shipped ? -1 : undefined}>Success criteria</h3>
            {shipped && <small>Surface and success criteria are locked after shipment.</small>}
            <div className="ps-field-grid">
              <Field label="Outcome measure">
                <select disabled={shipped} name="measure" defaultValue={measure}>
                  {[...new Set([measure, ...measures])].map((k) => (
                    <option key={k} value={k}>
                      {human(k)}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="PQL scope">
                <input
                  name="query"
                  maxLength={8192}
                  disabled={shipped}
                  defaultValue={str(criteria[0]?.pql_query)}
                  placeholder="All signals on this surface"
                />
              </Field>
              {days.map((day) => (
                <Field key={day} label={dayLabel(day) + " target"}>
                  <input
                    type="number"
                    step="any"
                    name={"d" + day}
                    disabled={shipped}
                    defaultValue={str(criteria.find((v) => v.checkpoint_days === day)?.target)}
                  />
                </Field>
              ))}
            </div>
          </section>
          <section className="ps-stack" data-bet-section="Risks">
            <h3>Product risks</h3>
            {risks.map((k) => (
              <div className="ps-field-grid ps-risk-edit" key={k}>
                <Field label={human(k)} hint={riskQuestions[k]}>
                  <select name={k} defaultValue={risk(item, k)}>
                    {["unvalidated", "low", "medium", "high"].map((r) => (
                      <option key={r} value={r}>
                        {human(r)}
                      </option>
                    ))}
                  </select>
                </Field>
                <Field label="How to reduce this risk">
                  <input
                    aria-label={human(k) + " mitigation"}
                    maxLength={16384}
                    name={k + "_plan"}
                    defaultValue={str(rec(item?.cagan_four_risks?.[k]).mitigation)}
                  />
                </Field>
              </div>
            ))}
          </section>
          <div className="ps-stack tight ps-editor-footer">
            {task.error && (
              <p className="ps-critical" role="alert">
                {task.error}
              </p>
            )}
            <div className="ps-btns">
              <Button type="button" finish="ghost" size="sm" onClick={close} disabled={task.busy}>
                Cancel
              </Button>
              <Submit busy={task.busy}>{item ? "Save changes" : "Create draft"}</Submit>
            </div>
          </div>
        </form>
      </Load>
    </Dialog>
  );
}
function Forecast({ bet, reload }: { bet: Bet; reload: () => void }) {
  const task = useTask();
  const { go } = useApp();
  const [proposing, setProposing] = useState(false);
  const [result, set] = useState<Row>();
  const proposal = str(rec(result?.proposal).id);
  return (
    <Detail
      heading={
        <>
          <CalendarDays />
          Forecast delivery
        </>
      }
    >
      <form
        className="ps-stack"
        onSubmit={(e) => {
          e.preventDefault();
          const data = Object.fromEntries(
            Array.from(new FormData(e.currentTarget).entries()).map(([k, v]) => [k, Number(v)]),
          );
          const propose = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "proposal";
          void task.run(
            async () => {
              setProposing(propose);
              set(undefined);
              const estimate = await api<Row>(path + "/" + bet.id + "/forecast", {
                ...data,
                propose,
                surface_id: bet.surface_id,
                feasibility_risk_level: risk(bet, "feasibility"),
              });
              set(rec(estimate.forecast ?? estimate));
              if (propose) void refreshData();
              else reload();
            },
            propose ? "Forecast sent for review" : "Forecast and target date updated",
          );
        }}
      >
        <div className="ps-field-grid">
          {Object.entries({
            base_scope_story_points_or_eng_days: [
              "Engineering days",
              bet.estimated_effort_days || bet.estimated_duration_days || 10,
              1,
              365,
            ],
            engineers_allocated: ["Engineers", 2, 0.5, 12],
            open_dependency_blockers: ["Open dependencies", 0, 0, 20],
            blocker_avg_wait_days: ["Average wait (days)", 3.5, 0, 30],
          } as const).map(([k, [label, v, min, max]]) => (
            <Field key={k} label={label}>
              <input
                name={k}
                type="number"
                min={min}
                max={max}
                step={k === "open_dependency_blockers" ? 1 : 0.5}
                defaultValue={v}
                required
              />
            </Field>
          ))}
        </div>
        <p className="ps-muted">
          Send a forecast to your inbox for review or update the forecast and target date immediately.
        </p>
        <div className="ps-btns">
          <button
            type="submit"
            className="btn"
            value="proposal"
            disabled={task.busy}
            aria-busy={task.busy && proposing}
          >
            {task.busy && proposing && <Spinner size="sm" />}
            Send for review
          </button>
          <Submit busy={task.busy && !proposing} disabled={task.busy}>
            {(!task.busy || proposing) && <RefreshCw />}
            Update forecast and date now
          </Submit>
        </div>
        {result?.duration_p50_days != null && (
          <div className="ps-forecast-summary" role="status">
            <div className="ps-split">
              <strong>
                Typical {str(result.duration_p50_days)} days · 90% within {str(result.duration_p90_days)} days
              </strong>
              <Confidence score={Number(result.duration_confidence)} label="Forecast confidence" />
            </div>
            <ForecastRail
              median={Number(result.duration_p50_days)}
              outer={Number(result.duration_p90_days)}
              maximum={Number(result.duration_p90_days)}
            />
          </div>
        )}
        {proposal && (
          <button
            type="button"
            className="ps-link"
            onClick={() => go("/ai/inbox", { drawer: "mutation:" + proposal, copilot: null })}
          >
            Review proposed forecast
          </button>
        )}
        {str(result?.ai_duration_rationale ?? bet.ai_duration_rationale) && (
          <p>{answerText(result?.ai_duration_rationale ?? bet.ai_duration_rationale)}</p>
        )}
        {task.error && (
          <p role="alert" className="ps-critical">
            {task.error}
          </p>
        )}
      </form>
    </Detail>
  );
}
function Ledger({ bet, reload }: { bet: Bet; reload: () => void }) {
  const task = useTask();
  const { go, params } = useApp();
  const { writable, reason } = usePlanningAccess();
  const [checking, setChecking] = useState(0);
  const revealCheckpoint = useCallback((element: HTMLElement | null) => {
    if (element)
      requestAnimationFrame(() => {
        if (element.isConnected) element.scrollIntoView({ block: "nearest" });
      });
  }, []);
  return (
    <>
      <div className="ps-ledger-path">
        {days.map((d) => {
          const row = array(bet.outcome_ledger)
            .map(rec)
            .find((r) => Number(r.checkpoint_days) === d);
          const target = array(bet.success_criteria)
            .map(rec)
            .find((r) => r.checkpoint_days === d);
          const due = bet.shipped_at ? new Date(new Date(bet.shipped_at).getTime() + d * 86400000) : null;
          return (
            <section
              className="ps-stack tight"
              key={d}
              data-checked={!!row}
              data-checkpoint={params.get("checkpoint") === String(d) ? "selected" : undefined}
              ref={params.get("checkpoint") === String(d) ? revealCheckpoint : undefined}
            >
              <div className="ps-split">
                <h3>Day {d} check</h3>
                {row ? (
                  <BetStatus state={str(row.verdict, "pending")} />
                ) : (
                  <small>{due ? "Due " + date(due.toISOString()) : "Awaiting release"}</small>
                )}
              </div>
              <div className="ps-split">
                <span>
                  {human(str(target?.metric_slug, "Metric").replaceAll("-", " "))} · Target{" "}
                  {value(target?.target ?? row?.target_value)}
                </span>
                <b>Actual {value(row?.actual_value)}</b>
              </div>
              {row ? (
                <p className="ps-caption">
                  {date(str(row.evaluated_at), true)} ·{" "}
                  {answerText(row.notes, str(rec(array(row.results)[0]).samples, "0") + " samples")}
                </p>
              ) : (
                <div>
                  <button
                    className="btn"
                    disabled={task.busy || !due || due.getTime() > Date.now() || !writable}
                    title={
                      reason ||
                      (due
                        ? "Available from " + date(due.toISOString(), true) + " UTC"
                        : "Record a release first")
                    }
                    aria-label={"Verify outcome for " + dayLabel(d)}
                    aria-busy={checking === d && task.busy}
                    onClick={() =>
                      task.run(async () => {
                        setChecking(d);
                        await api(path + "/" + bet.id + "/outcome-check", {
                          window: dayLabel(d).toLowerCase(),
                        });
                        reload();
                      }, "Outcome checked")
                    }
                  >
                    {checking === d && task.busy ? "Checking…" : "Verify outcome"}
                  </button>
                </div>
              )}
            </section>
          );
        })}
      </div>
      {task.error && (
        <p role="alert" className="ps-critical">
          {task.error}
        </p>
      )}
      <div>
        <button
          className="btn"
          onClick={() => go("/rules/new", { template: "bet_d30_miss", fromBetId: bet.id, backtestDays: 30 })}
        >
          Alert me if results fall behind
        </button>
      </div>
    </>
  );
}

function SpecChecks({ document: spec, reload }: { document: Row; reload: () => void }) {
  const task = useTask();
  const { session } = useApp();
  const checks = array(spec.acceptance_evals).map(rec);
  const edit = !session.read_only && session.role !== "viewer" && spec.status !== "archived";
  return (
    <form
      className="ps-stack"
      onSubmit={(e) => {
        e.preventDefault();
        const data = new FormData(e.currentTarget);
        const approve = (e.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "approve";
        void task.run(
          async () => {
            await api(
              "/v1/specs/" + spec.id,
              {
                status: approve ? "approved" : undefined,
                acceptance_evals: checks.map((check, i) => ({
                  ...check,
                  result: data.get("result" + i) || "pending",
                })),
              },
              "PATCH",
            );
            reload();
          },
          approve ? "Specification approved" : "Acceptance results saved",
        );
      }}
    >
      <div className="ps-line">
        <Status state={str(spec.status, "draft")} />
        <small>Version {str(spec.version, "1")}</small>
      </div>
      {checks.map((check, i) => (
        <div key={i} className="ps-split">
          <div>
            <strong>{answerText(check.binary_pass_criteria, "Acceptance check " + (i + 1))}</strong>
            {str(check.automated_pql) ? (
              <Detail heading="How it’s measured">
                <pre>{str(check.automated_pql)}</pre>
              </Detail>
            ) : (
              <p>{answerText(check.non_metric_infra_reason)}</p>
            )}
            {check.blocking === true && <small>Required for shipment</small>}
          </div>
          <select
            aria-label={"Acceptance result " + (i + 1)}
            name={"result" + i}
            disabled={!edit || task.busy}
            defaultValue={str(check.result ?? check.status, "pending")}
          >
            {["pending", "pass", "fail", "skipped"].map((value) => (
              <option key={value} value={value}>
                {human(value)}
              </option>
            ))}
          </select>
        </div>
      ))}
      {task.error && (
        <p role="alert" className="ps-critical">
          {task.error}
        </p>
      )}
      {edit && checks.length > 0 && (
        <div className="ps-line">
          <button type="submit" className="btn" disabled={task.busy}>
            Save results
          </button>
          {spec.status !== "approved" && (
            <button className="btn primary" type="submit" value="approve" disabled={task.busy}>
              Approve specification
            </button>
          )}
        </div>
      )}
    </form>
  );
}

function Documents({ bet }: { bet: Bet }) {
  const { ask, setParams, go, session } = useApp();
  const { writable, reason } = usePlanningAccess();
  const canWriteSpec = !session.read_only && session.role !== "viewer";
  const specs = useData<Row[]>("/v1/specs?bet_id=" + bet.id);
  const decisions = useData<Row[]>("/v1/decisions?bet_id=" + bet.id);
  const [editing, edit] = useState("");
  const [infra, setInfra] = useState(false);
  const [publish, choose] = useState<Row>();
  const [connector, select] = useState("");
  const connectors = useData<{ id: string; provider: string; name: string; status: string; config?: Row }[]>(
    publish && !session.demo ? "/v1/connectors" : null,
  );
  const github = connectors.data?.filter((c) => c.provider === "github" && c.status === "active") ?? [];
  const current = github.find((c) => c.id === connector) ?? github[0];
  const repos = current?.config?.repo
    ? [str(current.config.repo)]
    : array(current?.config?.repos)
        .map((v) => str(v))
        .filter(Boolean);
  const task = useTask();
  return (
    <>
      <div className="ps-line">
        <button
          className="btn"
          disabled={!canWriteSpec}
          onClick={() => {
            setInfra(false);
            edit("spec");
          }}
        >
          <Plus />
          New specification
        </button>
        <button className="btn" disabled={!writable} title={reason} onClick={() => edit("decision")}>
          <Plus />
          Log decision
        </button>
        <button
          className="btn"
          onClick={(e) =>
            ask("Draft a product specification and clear acceptance checks for " + bet.title, {
              draft: e.shiftKey,
              lens: "spec_eval_architect",
            })
          }
        >
          <FileCode2 />
          Draft with expert
        </button>
      </div>
      <Load query={specs} rows={2}>
        {specs.data?.map((x) => (
          <Detail
            key={str(x.id)}
            heading={answerText(x.title, "Specification")}
            initial={specs.data?.length === 1}
          >
            <div className="ps-stack">
              <div className="ps-bet-brief">
                {answerText(x.content_markdown ?? x.markdown_body)
                  .split("\n")
                  .filter(Boolean)
                  .map((line, i) => {
                    const text = line.replace(/\*\*([^*]+)\*\*/g, "$1");
                    return /^#{1,6} /.test(text) ? (
                      <h3 key={i}>{text.replace(/^#{1,6} /, "")}</h3>
                    ) : (
                      <p key={i}>{text.replace(/^[-*] /, "• ")}</p>
                    );
                  })}
              </div>
              <Detail heading="View original specification">
                <pre>{str(x.content_markdown ?? x.markdown_body)}</pre>
              </Detail>
              <SpecChecks document={x} key={str(x.version)} reload={specs.reload} />
              <div className="ps-line">
                {/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/pull\/\d+$/.test(
                  str(rec(x.git_sync_ref).pr_url),
                ) && (
                  <a
                    className="ps-link"
                    href={str(rec(x.git_sync_ref).pr_url)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    View pull request
                  </a>
                )}
                <button className="btn" disabled={!canWriteSpec} onClick={() => choose(x)}>
                  <GitPullRequest />
                  Open GitHub PR
                </button>
              </div>
            </div>
          </Detail>
        ))}
      </Load>
      <Load query={decisions} rows={2}>
        {decisions.data?.map((x) => (
          <Detail key={str(x.id)} heading={answerText(x.title, "Decision")}>
            <Status state={str(x.status)} />
            <strong>{answerText(x.decision_markdown)}</strong>
            <p>{answerText(x.context_markdown)}</p>
            <p>{answerText(x.consequences_markdown)}</p>
          </Detail>
        ))}
      </Load>
      {specs.data?.length === 0 && decisions.data?.length === 0 && (
        <Guidance
          compact
          icon={FileCode2}
          title="No documents for this bet yet"
          description={
            canWriteSpec
              ? "Create a specification above to capture acceptance criteria before delivery."
              : "Specifications and decisions appear here when your team adds them."
          }
        />
      )}
      {editing && (
        <Dialog title={editing === "spec" ? "New specification" : "Log a decision"} close={() => edit("")}>
          <form
            className="ps-stack"
            onSubmit={(e) => {
              e.preventDefault();
              const data = Object.fromEntries(new FormData(e.currentTarget));
              const spec = editing === "spec";
              void task.run(async () => {
                const common = { bet_id: bet.id, surface_id: bet.surface_id, title: data.title };
                await api(
                  spec ? "/v1/specs" : "/v1/decisions",
                  spec
                    ? {
                        ...common,
                        content_markdown: data.markdown,
                        markdown_body: data.markdown,
                        acceptance_evals: [
                          {
                            binary_pass_criteria: data.test,
                            automated_pql: data.pql,
                            non_metric_infra_reason: data.reason,
                            blocking: data.blocking === "on",
                            result: "pending",
                          },
                        ],
                      }
                    : {
                        ...common,
                        doc_type: data.doc_type,
                        status: data.accept === "on" ? "accepted" : "proposed",
                        linked_bet_id: bet.id,
                        decision: data.decision,
                        context: data.context,
                        consequences: data.consequences,
                        context_markdown: data.context,
                        decision_markdown: data.decision,
                        consequences_markdown: data.consequences,
                      },
                );
                if (spec) specs.reload();
                else decisions.reload();
                edit("");
              }, "Document saved");
            }}
          >
            <Field label="Title">
              <input required pattern=".*\S.*" name="title" defaultValue={bet.title} />
            </Field>
            {editing === "spec" ? (
              <>
                <Field label="SPEC.md">
                  <textarea required name="markdown" rows={10} />
                </Field>
                <Field label="Acceptance test">
                  <input name="test" required />
                </Field>
                <label className="ps-line">
                  <input type="checkbox" name="blocking" defaultChecked />
                  Require a passing result before shipment
                </label>
                <label className="ps-line">
                  <input type="checkbox" checked={infra} onChange={(e) => setInfra(e.target.checked)} />
                  Infrastructure change without a metric
                </label>
                {infra ? (
                  <Field label="Infrastructure exemption reason">
                    <textarea name="reason" maxLength={16384} required />
                  </Field>
                ) : (
                  <Field label="PQL guardrail">
                    <input name="pql" maxLength={8192} required />
                  </Field>
                )}
              </>
            ) : (
              <>
                <Field label="Type">
                  <select name="doc_type">
                    <option>PDR</option>
                    <option>ADR</option>
                  </select>
                </Field>
                <Field label="Context">
                  <textarea required name="context" />
                </Field>
                <Field label="Decision">
                  <textarea required name="decision" />
                </Field>
                <Field label="Consequences">
                  <textarea name="consequences" />
                </Field>
                {session.role === "owner" && (
                  <>
                    <label className="ps-line">
                      <input type="checkbox" name="accept" />
                      Record my acceptance as workspace owner
                    </label>
                    <small>
                      An accepted product decision record allows this bet to proceed with unresolved risks.
                    </small>
                  </>
                )}
              </>
            )}
            {task.error && (
              <p role="alert" className="ps-critical">
                {task.error}
              </p>
            )}
            <div className="ps-btns">
              <button className="btn" type="button" disabled={task.busy} onClick={() => edit("")}>
                Cancel
              </button>
              <Submit busy={task.busy}>Save document</Submit>
            </div>
          </form>
        </Dialog>
      )}
      {publish && (
        <Dialog title="Export to GitHub" close={() => choose(undefined)}>
          {session.demo ? (
            <p>Exporting a specification to GitHub requires a private workspace.</p>
          ) : (
            <Load query={connectors} rows={2}>
              {!current ? (
                <Guidance
                  compact
                  icon={GitPullRequest}
                  title="Connect GitHub to publish"
                  description={
                    writable
                      ? "Add an active GitHub connector before opening a pull request with this specification and its tests."
                      : "Ask a product lead or owner to connect GitHub before opening a pull request."
                  }
                  action={
                    <button
                      className="btn"
                      onClick={() => go("/sources", writable ? { setup: "connector" } : {})}
                    >
                      Open data sources
                    </button>
                  }
                />
              ) : (
                <form
                  className="ps-stack"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const payload = Object.fromEntries(new FormData(e.currentTarget));
                    void task.run(async () => {
                      await api("/v1/specs/" + publish.id + "/export-github", payload);
                      choose(undefined);
                      specs.reload();
                    }, "Pull request created");
                  }}
                >
                  <Field label="GitHub connector">
                    <select
                      required
                      name="connector_id"
                      value={current.id}
                      onChange={(e) => select(e.target.value)}
                    >
                      {github.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <Field label="Repository">
                    {repos.length ? (
                      <select required key={current.id} name="repo">
                        {repos.map((repo) => (
                          <option key={repo}>{repo}</option>
                        ))}
                      </select>
                    ) : (
                      <input name="repo" placeholder="owner/repository" required />
                    )}
                  </Field>
                  <Field label="Branch">
                    <input name="branch_name" defaultValue={"spec/" + bet.bet_code.toLowerCase()} required />
                  </Field>
                  <Field label="File">
                    <input name="file_path" required defaultValue="SPEC.md" />
                  </Field>
                  <p>
                    This creates a branch with the specification, its acceptance checks and a draft pull
                    request on GitHub.
                  </p>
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
                      onClick={() => choose(undefined)}
                    >
                      Cancel
                    </button>
                    <Submit busy={task.busy}>Create draft pull request</Submit>
                  </div>
                </form>
              )}
            </Load>
          )}
        </Dialog>
      )}
    </>
  );
}

type Release = { id: string; version_tag: string; commit_sha: string };
function ReleasePicker({ surface }: { surface: string }) {
  const query = useData<Release[]>("/v1/releases?surface_id=" + encodeURIComponent(surface));
  const [add, show] = useState(false);
  const [selected, select] = useState("");
  const task = useTask();
  return (
    <>
      <select
        name="shipped_release_id"
        aria-label="Shipped release"
        required
        value={selected}
        onChange={(e) => select(e.target.value)}
      >
        <option value="">
          {query.loading
            ? "Loading releases…"
            : query.data?.length === 0
              ? "Record a release first"
              : "Select a deployed release"}
        </option>
        {query.data?.map((r) => (
          <option key={r.id} value={r.id}>
            {r.version_tag} · {r.commit_sha?.slice(0, 7)}
          </option>
        ))}
      </select>
      {query.error && (
        <button className="btn" type="button" onClick={query.reload}>
          Retry releases
        </button>
      )}
      <button className="btn" type="button" onClick={() => show(true)}>
        Record release
      </button>
      {add && (
        <Dialog title="Record a deployed release" close={() => show(false)}>
          <form
            className="ps-stack"
            onSubmit={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const data = new FormData(e.currentTarget);
              void task.run(async () => {
                const r = await api<Release>("/v1/releases", {
                  surface_id: surface,
                  version_tag: data.get("version"),
                  commit_sha: data.get("commit"),
                  deployed_at: data.get("deployed")
                    ? new Date(String(data.get("deployed"))).toISOString()
                    : undefined,
                });
                query.reload();
                select(r.id);
                show(false);
              }, "Release recorded");
            }}
          >
            <Field label="Version tag">
              <input name="version" required placeholder="v1.2.0" />
            </Field>
            <Field label="Commit SHA">
              <input
                name="commit"
                required
                pattern="[a-fA-F0-9]{7,64}"
                title="7 to 64 hexadecimal characters"
              />
            </Field>
            <Field label="Deployed at" hint="Local time. Leave blank for now.">
              <input name="deployed" type="datetime-local" />
            </Field>
            {task.error && (
              <p role="alert" className="ps-critical">
                {task.error}
              </p>
            )}
            <div className="ps-btns">
              <button className="btn" type="button" disabled={task.busy} onClick={() => show(false)}>
                Cancel
              </button>
              <Submit busy={task.busy}>Save release</Submit>
            </div>
          </form>
        </Dialog>
      )}
    </>
  );
}

function NextBetStep({ bet, today }: { bet: Bet; today: number }) {
  const { ask, setParams } = useApp();
  const open = (tab: string) => () => setParams({ tab, checkpoint: null });
  const unchecked = risks.find((k) => risk(bet, k) === "unvalidated");
  const high = risks.find((k) => risk(bet, k) === "high");
  const step = (title: string, detail: string, label: string, action: () => void) => (
    <div className="ps-strategy-next">
      <strong>{title}</strong>
      <p>{detail}</p>
      <button className="btn" onClick={action}>
        {label}
        <ChevronRight aria-hidden />
      </button>
    </div>
  );
  if (["killed", "regressed_rolled_back"].includes(bet.status))
    return step(
      "Keep a record of what happened",
      "Capture why the team stopped this work and what would change the decision.",
      "Review decisions",
      open("spec"),
    );
  if (bet.shipped_at) {
    const checked = new Set(array(bet.outcome_ledger).map((v) => Number(rec(v).checkpoint_days)));
    const due = days.find(
      (day) => !checked.has(day) && Date.parse(bet.shipped_at!) + day * 86400000 <= Date.now(),
    );
    return due
      ? step(
          "The day " + due + " check is due",
          "Compare the result with your target before deciding what to do next.",
          "Check results",
          () => setParams({ tab: "verification", checkpoint: String(due) }),
        )
      : step(
          "Did the release deliver?",
          "Compare measured outcomes with the original promise and check upcoming review dates.",
          "Review outcomes",
          open("verification"),
        );
  }
  if (high)
    return step(
      human(high) + " needs attention",
      answerText(rec(bet.cagan_four_risks?.[high]).mitigation, riskQuestions[high]),
      "Review risks",
      open("risks"),
    );
  if (forecastLate(bet, today)) {
    const { tailDrift, drift } = delivery(bet, today);
    return step(
      "The target date is at risk",
      (drift > 0 ? "The typical estimate" : "The 90% estimate") +
        " is " +
        num(drift > 0 ? drift : tailDrift) +
        " days past target. Check which work can wait.",
      "Ask how to protect the date",
      () =>
        ask(
          "What could we leave out of “" +
            bet.title +
            "” to protect its target date while still helping customers?",
          { lens: "outcome_auditor" },
        ),
    );
  }
  if (unchecked)
    return step("Check the " + unchecked + " risk", riskQuestions[unchecked]!, "Review risks", open("risks"));
  return step(
    "Plan the next step",
    "Review the work to do and how the team will know it’s finished.",
    "Open playbook",
    open("playbook"),
  );
}

function Inspector({
  bet: b,
  edit,
  reload,
  list,
}: {
  bet: Bet;
  edit: () => void;
  reload: () => void;
  list: Bet[];
}) {
  const { go, params, setParams, ask } = useApp();
  const { writable, reason } = usePlanningAccess();
  const tab = params.get("tab") || "overview";
  const task = useTask();
  const states = nextStates[b.status] ?? [];
  const [next, choose] = useState("");
  const today = todayUTC();
  const reading = delivery(b, today);
  const diff = useDiffs(reload),
    change = diff.byTarget.get(b.id);
  useInsight(
    tab === "verification" && b.shipped_at
      ? {
          id: "bet-verify",
          helper: "regent",
          priority: 2,
          drawer: params.has("drawer"),
          message: "Shipped. Now let’s check the outcome against the promise.",
          question:
            "Audit this shipped bet against its original success criteria. Which results can we verify, and which readings are still missing?",
        }
      : tab === "overview" && !next && forecastLate(b, today)
        ? {
            id: "bet-forecast-drift",
            helper: "regent",
            priority: 2,
            drawer: params.has("drawer"),
            message: "Delivery could slip past your target date. What can wait?",
            question:
              "Compare the 90% delivery estimate with this bet’s target date. Which assumptions drive the gap, and what can wait?",
          }
        : null,
  );
  return (
    <Dialog
      drawer
      title="Strategic bet"
      navigation={triage(list, b.id, (r) => setParams({ drawer: "bet:" + r.id, betId: null }))}
      close={() => setParams({ drawer: null, betId: null, tab: null, checkpoint: null })}
    >
      <div className="ps-strategy-record">
        <div className="ps-split">
          <h2>{answerText(b.title, "Bet details")}</h2>
          <button className="btn" disabled={!writable} title={reason} onClick={edit}>
            <Pencil />
            Edit bet
          </button>
        </div>
        <div className="ps-line">
          <BetStatus state={b.status} />
          <span className="ps-lno-label" data-kind={b.lno_category}>
            {human(b.lno_category)}
          </span>
          <span className="ps-grow" />
          <span className="ps-bet-confidence">
            <Confidence score={b.confidence_score} label="Bet confidence" />
            <small>confidence</small>
          </span>
        </div>
      </div>
      {change && <DiffChip mutation={change} onChange={diff.changed} />}
      <Tabs
        label="Bet details"
        items={{
          overview: "Overview",
          risks: "Risks",
          verification: "Outcomes",
          spec: (
            <>
              <span className="ps-bet-tab-full">Spec & decisions</span>
              <span className="ps-bet-tab-short" aria-hidden="true">
                Spec
              </span>
            </>
          ),
          playbook: "Playbook",
        }}
        active={tab}
        change={(tab) => setParams({ tab, checkpoint: null })}
      />
      <div className="ps-stack ps-strategy-detail" key={b.id + tab}>
        {tab === "playbook" ? (
          <Playbook entityId={b.id} entityType="strategic_bet" />
        ) : tab === "spec" ? (
          <Documents bet={b} />
        ) : tab === "verification" ? (
          <Ledger bet={b} reload={reload} />
        ) : tab === "risks" ? (
          <>
            <div className="ps-risk-path">
              {risks.map((k) => {
                const info = rec(b.cagan_four_risks?.[k]);
                return (
                  <div className="ps-stack tight" key={k}>
                    <div className="ps-split">
                      <h3>{human(k)}</h3>
                      <Status state={risk(b, k)} />
                    </div>
                    <p>{answerText(info.rationale, riskQuestions[k])}</p>
                    {answerText(info.mitigation) && (
                      <p>
                        <b>Next step</b> · {answerText(info.mitigation)}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
            <button
              className="btn"
              onClick={(e) =>
                ask(
                  "What could go wrong with “" +
                    b.title +
                    "”? Prioritize the biggest risk and give me one practical way to test it.",
                  {
                    draft: e.shiftKey,
                    lens: "cpo_skeptic",
                  },
                )
              }
            >
              <ScanSearch />
              Critique this bet
            </button>
          </>
        ) : (
          <>
            <div className="ps-stack tight">
              <h3>What we expect</h3>
              <p>
                {answerText(
                  rec(b.hypothesis).statement ?? b.hypothesis,
                  answerText(b.summary, "Add a prediction to make this bet measurable."),
                )}
              </p>
              {str(rec(b.hypothesis).kill_criteria) && (
                <p className="ps-notice">
                  <CircleAlert size={16} />{" "}
                  <span>
                    <b>When to stop</b> · {answerText(rec(b.hypothesis).kill_criteria)}
                  </span>
                </p>
              )}
            </div>
            <div className="ps-bet-estimate">
              <div className="ps-split">
                <div>
                  <small className="ps-row">
                    <Banknote size={15} aria-hidden />
                    Expected annual revenue
                  </small>
                  <strong>{money(b.expected_arr_impact_usd)}</strong>
                </div>
                <div>
                  <small className="ps-row">
                    <CalendarDays size={15} aria-hidden />
                    Target
                  </small>
                  <strong>{date(b.target_ship_date)}</strong>
                </div>
              </div>
              <div className="ps-split">
                <span>
                  Typical <b>{b.duration_p50_days ? num(b.duration_p50_days) + "d" : "—"}</b>
                </span>
                <span>
                  90% within <b>{b.duration_p90_days ? num(b.duration_p90_days) + "d" : "—"}</b>
                </span>
              </div>
              {reading.median > 0 && reading.outer >= reading.median && (
                <div className="ps-forecast-summary">
                  <ForecastRail
                    median={reading.median}
                    outer={reading.outer}
                    maximum={Math.max(reading.outer, reading.remaining ?? 0)}
                    target={reading.remaining}
                    drift={reading.tailDrift > 0}
                  />
                  <div className="ps-split">
                    <small>
                      {b.duration_confidence != null
                        ? b.duration_confidence + "% delivery confidence"
                        : "Confidence unavailable"}
                    </small>
                    {reading.tailDrift > 0 && (
                      <small className="ps-critical">
                        {b.shipped_at ? "Shipped" : "90% estimate"} {num(reading.tailDrift)}d late
                      </small>
                    )}
                  </div>
                </div>
              )}
            </div>
            <NextBetStep bet={b} today={today} />
            <Discovery
              key={b.id}
              saved={b.voi_top_assumption_json}
              upside={b.expected_arr_impact_usd}
              save={
                writable
                  ? async (probe) => {
                      await api(path + "/" + b.id, { voi_top_assumption_json: probe }, "PATCH");
                      reload();
                    }
                  : undefined
              }
            />
            {(writable || b.surface_id) && (
              <div className="ps-line ps-growth-links">
                {writable && (
                  <button
                    className="btn"
                    onClick={() => go("/launch", { new: "strategic_bet", targetId: b.id })}
                  >
                    <Rocket /> Launch plan
                  </button>
                )}
                {b.surface_id && (
                  <button className="btn" onClick={() => go("/pivot", { surfaceId: b.surface_id })}>
                    <GitFork /> Check traction
                  </button>
                )}
              </div>
            )}
            {writable && states.length > 0 && (
              <form
                className="ps-line"
                onSubmit={(e) => {
                  e.preventDefault();
                  const form = new FormData(e.currentTarget);
                  const status = form.get("status");
                  void task.run(async () => {
                    await api(
                      path + "/" + b.id,
                      {
                        status,
                        shipped_release_id: status === "shipped" ? form.get("shipped_release_id") : undefined,
                      },
                      "PATCH",
                    );
                    choose("");
                    reload();
                  }, "Status changed");
                }}
              >
                <select
                  name="status"
                  aria-label="Next status"
                  disabled={task.busy}
                  required
                  value={next}
                  onChange={(e) => choose(e.target.value)}
                >
                  <option value="">Next status</option>
                  {states.map((k) => (
                    <option key={k} value={k}>
                      {human(k)}
                    </option>
                  ))}
                </select>
                {next === "shipped" && <ReleasePicker surface={b.surface_id} />}
                {next === "committed" && b.lno_category === "leverage" && (
                  <p className="ps-notice">
                    Check all four risks and link an outcome guardrail before committing.{" "}
                    <button
                      type="button"
                      className="ps-link"
                      onClick={() =>
                        go("/rules/new", {
                          template: "bet_d30_miss",
                          fromBetId: b.id,
                          fromSurface: b.surface_id,
                        })
                      }
                    >
                      Set up guardrail
                    </button>
                  </p>
                )}
                <button type="submit" className="btn" disabled={task.busy || !next}>
                  {task.busy ? "Updating…" : "Update status"}
                </button>
              </form>
            )}
            {task.error && (
              <p role="alert" className="ps-critical">
                {task.error}
              </p>
            )}
            {writable && !b.shipped_at && <Forecast bet={b} reload={reload} />}
            {b.opportunity_node_id && (
              <button
                className="ps-link"
                onClick={() => go("/strategy", { drawer: "node:" + b.opportunity_node_id })}
              >
                <Waypoints />
                Open linked opportunity
              </button>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}

function FirstBet({
  hasSurface,
  create,
  compact = false,
}: {
  hasSurface: boolean;
  create: () => void;
  compact?: boolean;
}) {
  const { go, openGuide, session, params } = useApp();
  const { writable } = usePlanningAccess();
  if (!writable)
    return (
      <Guidance
        helper="regent"
        compact={compact}
        title="No strategic bets yet"
        description={
          session.read_only
            ? "This workspace is read-only. You can review opportunities while the portfolio is empty."
            : "Ask an owner or product lead to draft a bet. Each one connects an opportunity to a measurable result."
        }
        action={
          <button className="btn" onClick={() => go("/strategy")}>
            View opportunity tree
          </button>
        }
        secondary={
          <button className="btn" onClick={openGuide}>
            Workspace guide
          </button>
        }
      />
    );
  return (
    <Guidance
      helper="regent"
      compact={compact}
      title={hasSurface ? "Draft your first bet" : "Add a surface for this bet"}
      description={
        hasSurface
          ? "Choose the part of your product you want to change and describe the result you expect. You can set targets before discovery."
          : "A bet needs a product surface, like onboarding or checkout. Add one first, then return here to draft your hypothesis."
      }
      action={
        <button
          className="btn primary"
          onClick={
            hasSurface
              ? create
              : () => go("/sources", { setup: "surface", returnTo: "bets", ostNode: params.get("ostNode") })
          }
        >
          <Plus /> {hasSurface ? "Create a draft" : "Add a surface"}
        </button>
      }
      secondary={
        !compact && (
          <button className="btn" onClick={() => go("/strategy")}>
            View opportunity tree
          </button>
        )
      }
    />
  );
}

export function Bets() {
  const { params, setParams, ask, session, betOrder } = useApp();
  const { writable, reason } = usePlanningAccess();
  const q = useData<Bet[]>(path),
    surfaces = useData<Surface[]>("/v1/surfaces");
  const id = params.get("drawer")?.match(/^bet:(.+)$/)?.[1] || params.get("betId");
  const detail = useData<Bet>(id ? path + "/" + encodeURIComponent(id) : null);
  const active = params.get("sub") || "table",
    state = params.get("status") || "",
    surface = surfaceFilter(params, surfaces.data);
  const add = () => {
    if (writable) setParams({ create: 1, title: null, ostNode: null });
  };
  const [editing, setEditing] = useState<Bet>();
  const reload = () => {
    q.reload();
    if (id) detail.reload();
  };
  const changes = useDiffs(reload);
  useShortcuts({ n: add });
  const groupBy = params.get("groupBy") || "none";
  const outcome = params.get("outcomeId");
  const tree = useData<Graph>(groupBy === "outcome" || outcome ? "/v1/ost/graph?include_metrics=true" : null);
  const outcomeIndex = useMemo(() => {
    const roots = new Map<string, string[]>();
    let selectedBranch: Set<string> | undefined;
    if (tree.data) {
      const graph = indexGraph(tree.data);
      if (outcome && graph.byId.has(outcome)) selectedBranch = graph.descendants(outcome);
      for (const n of tree.data.nodes)
        if (n.node_kind === "desired_outcome") {
          for (const nodeId of graph.descendants(n.id)) {
            const ids = roots.get(nodeId) ?? [];
            ids.push(n.id);
            roots.set(nodeId, ids);
          }
        }
    }
    return { roots, selectedBranch };
  }, [tree.data, outcome]);
  const titles = Object.fromEntries(tree.data?.nodes.map((n) => [n.id, n.title]) ?? []);
  const scope = effectiveQuery(params);
  const lno = params.get("lno") || /(?:^|[ (])lno:(leverage|neutral|overhead)\b/.exec(scope)?.[1];
  const wanted = state || /(?:^|[ (])status:([\w,]+)/.exec(scope)?.[1];
  const excluded = /(?:^|[ (])-status:([\w,]+)/.exec(scope)?.[1]?.split(",");
  const available = (q.data ?? []).filter(
    (b) =>
      (!surface || surface === b.surface_id) &&
      (!wanted || wanted.split(",").includes(b.status)) &&
      !excluded?.includes(b.status) &&
      (!outcome || outcomeIndex.selectedBranch?.has(b.opportunity_node_id || "")),
  );
  const today = todayUTC();
  const riskFilter = params.get("risk") === "high";
  const driftFilter = params.get("duration_drift") === "1";
  const rows = available.filter(
    (b) =>
      (!lno || lno === b.lno_category) &&
      (!riskFilter || highRisk(b)) &&
      (!driftFilter || forecastLate(b, today)),
  );
  const ledger = active === "ledger";
  const hasOutcome = (b: Bet) => !!(b.shipped_at || b.outcome_ledger?.length);
  const list = rows.filter((b) => !ledger || hasOutcome(b));
  // Include the target when it falls beyond p90. Otherwise the chart drops
  // the ship date marker for a bet with plenty of time to spare.
  const largestImpact = list.reduce((max, b) => Math.max(max, Math.abs(b.expected_arr_impact_usd)), 0);
  const longest = list.reduce((max, bet) => {
    const { outer, remaining } = delivery(bet, today);
    return Math.max(max, outer || 0, remaining || 0);
  }, 1);
  const maximum = 4 * Math.ceil(longest / 4);
  const open = (
    id: string,
    tab: string | null = active === "ledger" ? "verification" : null,
    checkpoint: number | null = null,
  ) =>
    setParams({
      drawer: "bet:" + id,
      tab,
      create: null,
      ostNode: null,
      betId: null,
      title: null,
      checkpoint,
    });
  const filtered = !!(
    params.get("surfaceId") ||
    state ||
    outcome ||
    riskFilter ||
    driftFilter ||
    params.get("lno") ||
    params.get("q") ||
    surface ||
    lno ||
    wanted ||
    excluded
  );
  const reset = () =>
    setParams({
      surfaceId: null,
      status: null,
      outcomeId: null,
      risk: null,
      duration_drift: null,
      lno: null,
      q: null,
      pin: withoutPins(params, "surface", "status", "lno"),
    });
  const chosen = detail.data ?? rows.find((b) => b.id === id);
  const names = byName(surfaces.data);
  const [sort, direction] = (params.get("sort") || "confidence:desc").split(":");
  const asc = direction === "asc" || (sort === "title" && !direction);
  const group = (b: Bet) =>
    groupBy === "surface"
      ? names[b.surface_id] || "No surface"
      : groupBy === "lno"
        ? human(b.lno_category)
        : groupBy === "status"
          ? human(b.status)
          : groupBy === "outcome"
            ? outcomeIndex.roots
                .get(b.opportunity_node_id || "")
                ?.map((id) => titles[id])
                .join(" · ") || "No outcome"
            : "";
  list.sort(
    (a, b) =>
      group(a).localeCompare(group(b)) ||
      (asc ? 1 : -1) *
        (sort === "title"
          ? a.title.localeCompare(b.title)
          : sort === "arr"
            ? a.expected_arr_impact_usd - b.expected_arr_impact_usd
            : sort === "duration"
              ? a.duration_p90_days - b.duration_p90_days
              : a.confidence_score - b.confidence_score),
  );
  const grouped: (Bet | string)[] = [];
  for (const bet of list) {
    const label = group(bet);
    const previous = grouped.at(-1);
    if (label && (!previous || typeof previous === "string" || group(previous) !== label))
      grouped.push(label);
    grouped.push(bet);
  }
  // Keep the placeholder above the fold until the portfolio and its annotations are ready.
  const waitingForPortfolio = surfaces.loading || changes.loading;
  const loading = q.loading || waitingForPortfolio || tree.loading;
  // Publish the filtered order, including virtualized rows, only while this view is mounted.
  useLayoutEffect(() => {
    betOrder.current = loading ? [] : list.map((bet) => bet.id);
    return () => {
      betOrder.current = [];
    };
  }, [betOrder, list, loading]);
  const hasBets = !!q.data?.length;
  const closeEditor = () => {
    setEditing(undefined);
    setParams({ create: null, ostNode: null, title: null });
  };
  return (
    <section className="ps ps-page ps-portfolio">
      <StrategyHead
        title="Strategic bets"
        active={active}
        actions={
          <>
            {(hasBets || q.loading) && (
              <button
                className="btn"
                disabled={!hasBets}
                onClick={(e) =>
                  ask("Audit this portfolio for feature factory risks. Which bets should we kill or park?", {
                    draft: e.shiftKey,
                    lens: "outcome_auditor",
                  })
                }
              >
                <ScanSearch /> Audit portfolio
              </button>
            )}
            <Button
              size="sm"
              finish="smoked"
              leadingIcon={<Plus />}
              disabled={!writable}
              title={reason}
              onClick={add}
            >
              New bet
            </Button>
          </>
        }
      />
      {!waitingForPortfolio && !!available.length && (
        <PortfolioBar
          rows={available}
          selected={lno}
          today={today}
          loading={loading}
          riskFilter={riskFilter}
          driftFilter={driftFilter}
        />
      )}
      {!waitingForPortfolio && (hasBets || filtered) && (
        <div className="ps-line ps-bet-toolbar">
          <PlanningFilters
            label="Filter and sort"
            filtered={filtered}
            summary={loading ? undefined : num(list.length) + (list.length === 1 ? " bet" : " bets")}
          >
            {outcome && (
              <button className="btn" onClick={() => setParams({ outcomeId: null })}>
                {titles[outcome] || "Outcome"} · Clear
              </button>
            )}
            <Select
              label="Surface"
              items={{ "": "All surfaces", ...names }}
              value={surface}
              change={(surfaceId) => setParams({ surfaceId, q: null, pin: withoutPins(params, "surface") })}
            />
            <Select
              label="Status"
              items={{ "": "All statuses", ...options(Object.keys(nextStates)) }}
              value={state}
              change={(status) => setParams({ status, pin: withoutPins(params, "status") })}
            />
            <Select
              label="Group bets by"
              value={groupBy}
              items={{
                none: "No grouping",
                surface: "By surface",
                outcome: "By outcome",
                lno: "By category",
                status: "By status",
              }}
              change={(groupBy) => setParams({ groupBy })}
            />
            <span className="ps-grow" />
            {filtered && (
              <button type="button" className="ps-link" onClick={reset}>
                Clear filters
              </button>
            )}
            <Select
              label="Sort bets"
              items={{
                confidence: "Confidence",
                arr: "Expected ARR",
                duration: "90% delivery estimate",
                title: "Title",
              }}
              value={sort || "confidence"}
              change={(sort) => setParams({ sort: sort + (sort === "title" ? ":asc" : ":desc") })}
            />
            <button
              type="button"
              className="btn"
              aria-label={(asc ? "Ascending" : "Descending") + " · Reverse bet sort"}
              onClick={() => setParams({ sort: sort + (asc ? ":desc" : ":asc") })}
            >
              {asc ? <ArrowUpNarrowWide /> : <ArrowDownWideNarrow />}
              {asc ? "Ascending" : "Descending"}
            </button>
          </PlanningFilters>
        </div>
      )}
      {active === "table" && !loading && <ImpactPlot bets={list} open={open} />}
      {(ledger || active === "timeline") && !loading && !q.error && !tree.error && !surfaces.error && (
        <PortfolioFollowUp bets={list} today={today} open={open} results={ledger} />
      )}
      <Load
        query={
          tree.error
            ? tree
            : surfaces.error
              ? surfaces
              : waitingForPortfolio || tree.loading
                ? { ...q, loading: true, data: undefined }
                : q
        }
      >
        {!hasBets ? (
          <FirstBet hasSurface={!!surfaces.data?.length} create={add} />
        ) : ledger && !q.data?.some(hasOutcome) ? (
          <Guidance
            helper="regent"
            title="No bets have shipped yet"
            description="When a bet ships, link its release to see how the results compare with your targets."
            action={
              <button className="btn" onClick={() => setParams({ sub: "table" })}>
                Review planned bets
              </button>
            }
          />
        ) : !list.length ? (
          <Guidance
            icon={ScanSearch}
            title={ledger ? "No shipped bets in this view" : "No matching bets"}
            description="Clear the active filters to see the rest of the portfolio. Your sort order and grouping will stay the same."
            action={
              <button className="btn" onClick={reset}>
                {ledger ? "Show all shipped bets" : "Show all bets"}
              </button>
            }
          />
        ) : (
          <div key="bet-table" className="ps-table-wrap ps-bet-grid">
            {active === "timeline" && (
              <div className="ps-line ps-timeline-key">
                <span>
                  <i />
                  Median
                </span>
                <span>
                  <i />
                  90% estimate
                </span>
                <span>
                  <i />
                  Target
                </span>
                <span>
                  <i />
                  Target at risk
                </span>
                <span className="ps-grow" />
                <small>Estimates in calendar days</small>
              </div>
            )}
            <table
              className={"ps-table ps-bets-" + active}
              aria-label={
                active === "ledger"
                  ? "Verification ledger"
                  : active === "timeline"
                    ? "Delivery timeline"
                    : "Strategic bets"
              }
            >
              <thead>
                <tr>
                  <th>Bet</th>
                  <th>Status</th>
                  {active === "timeline" ? (
                    <>
                      <th className="ps-time-axis">
                        <span>Typical / 90%</span>
                        <div>
                          {[0, maximum / 4, maximum / 2, (3 * maximum) / 4, maximum].map((v) => (
                            <span key={v}>{num(v)}d</span>
                          ))}
                        </div>
                      </th>
                      <th>Confidence</th>
                      <th>Target</th>
                    </>
                  ) : active === "ledger" ? (
                    <>
                      <th>Shipped</th>
                      <th>Baseline</th>
                      {days.map((d) => (
                        <th key={d}>Day {d}</th>
                      ))}
                    </>
                  ) : (
                    <>
                      <th>Category</th>
                      <th>Risks</th>
                      <th>Confidence</th>
                      <th
                        className="ps-table-forecast"
                        title="Typical duration and time to finish in 90% of forecasts"
                      >
                        Typical / 90%
                      </th>
                      <th className="ps-end">Expected ARR</th>
                    </>
                  )}
                </tr>
              </thead>
              <TableRows rows={grouped} estimate={params.get("density") === "brief" ? 60 : 48}>
                {(b) => {
                  if (typeof b === "string")
                    return (
                      <tr key={"group-" + b}>
                        <th className="ps-group" scope="rowgroup" colSpan={active === "timeline" ? 5 : 7}>
                          {b}
                        </th>
                      </tr>
                    );
                  const reading = delivery(b, today);
                  const criterion = rec(array(b.success_criteria)[0]);
                  const change = changes.byTarget.get(b.id);
                  return (
                    <tr
                      key={b.id}
                      tabIndex={0}
                      onClick={() => open(b.id)}
                      data-active={b.id === id}
                      onKeyDown={(e) =>
                        rowKey(
                          e,
                          () => open(b.id),
                          () => {
                            open(b.id);
                            ask("Critique " + b.title, { lens: "cpo_skeptic" });
                          },
                        )
                      }
                    >
                      <td className="ps-description">
                        <div className="ps-bet-name">
                          <div>
                            <strong>{answerText(b.title, "Untitled bet")}</strong>
                            {names[b.surface_id] && (
                              <div className="ps-bet-byline">
                                <small>{names[b.surface_id]}</small>
                              </div>
                            )}
                          </div>
                          <IconButton
                            size="sm"
                            finish="ghost"
                            className="ps-playbook-btn"
                            aria-label={"Playbook for " + answerText(b.title, "this bet")}
                            title={"Open playbook · " + b.bet_code}
                            onClick={(e) => {
                              e.stopPropagation();
                              open(b.id, "playbook");
                            }}
                          >
                            <BookOpen size={15} />
                          </IconButton>
                        </div>
                        <div className="ps-mobile-bet">
                          {b.duration_p50_days > 0 && b.duration_p90_days > 0 && (
                            <span>
                              {num(b.duration_p50_days)}d / {num(b.duration_p90_days)}d
                            </span>
                          )}
                          <span>{money(b.expected_arr_impact_usd)} ARR</span>
                        </div>
                        {change && (
                          <div>
                            <DiffChip mutation={change} onChange={changes.changed} />
                          </div>
                        )}
                      </td>
                      <td>
                        <BetStatus state={b.status} />
                      </td>
                      {active === "ledger" ? (
                        <>
                          <td className="ps-num">
                            <span className="ps-narrow-only">Shipped </span>
                            {date(b.shipped_at)}
                          </td>
                          <td data-label="Baseline">
                            <span className="ps-num">{value(criterion.baseline)}</span>
                            <div>
                              <small>{human(str(criterion.metric_slug).replaceAll("-", " "))}</small>
                            </div>
                          </td>
                          {days.map((day) => (
                            <td key={day} data-label={"Day " + day}>
                              <LedgerCell bet={b} day={day} open={() => open(b.id, "verification", day)} />
                            </td>
                          ))}
                        </>
                      ) : active === "timeline" ? (
                        <>
                          <td>
                            <Horizon
                              bet={b}
                              reading={reading}
                              maximum={maximum}
                              timeline
                              open={() => open(b.id)}
                            />
                          </td>
                          <td>
                            <Confidence score={b.duration_confidence} label="Delivery confidence" />
                          </td>
                          <td>
                            <span className="ps-num">
                              <span className="ps-narrow-only">Target </span>
                              {date(b.target_ship_date)}
                            </span>
                            {reading.tailDrift > 0 && (
                              <div>
                                <small className="ps-critical">
                                  {b.shipped_at ? "Shipped" : reading.drift > 0 ? "Typical" : "90% estimate"}{" "}
                                  {num(reading.drift > 0 ? reading.drift : reading.tailDrift)}d late
                                </small>
                              </div>
                            )}
                          </td>
                        </>
                      ) : (
                        <>
                          <td>
                            <span className="ps-lno-label" data-kind={b.lno_category}>
                              {human(b.lno_category)}
                            </span>
                          </td>
                          <td>
                            <RiskCell bet={b} open={() => open(b.id, "risks")} />
                          </td>
                          <td>
                            <Confidence score={b.confidence_score} label="Bet confidence" />
                          </td>
                          <td>
                            <Horizon
                              bet={b}
                              reading={reading}
                              maximum={maximum}
                              timeline={false}
                              open={() => open(b.id)}
                            />
                          </td>
                          <td className="ps-end ps-num">
                            <span className="value-trace" data-negative={b.expected_arr_impact_usd < 0}>
                              {money(b.expected_arr_impact_usd)}
                              {largestImpact > 0 && (
                                <i aria-hidden="true">
                                  <i
                                    style={{
                                      width:
                                        (Math.abs(b.expected_arr_impact_usd) * 100) / largestImpact + "%",
                                    }}
                                  />
                                </i>
                              )}
                            </span>
                          </td>
                        </>
                      )}
                    </tr>
                  );
                }}
              </TableRows>
            </table>
          </div>
        )}
      </Load>
      {chosen && (
        <Inspector bet={chosen} list={list} key={chosen.id} edit={() => setEditing(chosen)} reload={reload} />
      )}
      {id && !chosen && (detail.error || detail.loading) && (
        <Dialog
          drawer
          title={detail.error ? "Bet unavailable" : "Strategic bet"}
          close={() => setParams({ drawer: null, betId: null })}
        >
          {detail.status === 404 ? (
            <Guidance
              compact
              icon={BookOpen}
              title="This bet is unavailable"
              description="The link may be out of date or belong to another workspace."
              action={
                <button
                  className="btn"
                  onClick={() => setParams({ drawer: null, betId: null, tab: null, checkpoint: null })}
                >
                  Back to bets
                </button>
              }
            />
          ) : (
            <Load query={detail}>{null}</Load>
          )}
        </Dialog>
      )}
      {!writable && params.get("create") && (
        <Dialog title="New strategic bet" close={closeEditor}>
          <Guidance
            compact
            icon={BookOpen}
            title={session.read_only ? "Read-only workspace" : "Viewing access"}
            description={
              session.read_only
                ? "You can review existing bets here. Drafting a bet requires a writable workspace."
                : "Ask an owner or product lead to draft a strategic bet. You can review existing bets and their outcomes."
            }
            action={
              <button className="btn" onClick={closeEditor}>
                Back to bets
              </button>
            }
          />
        </Dialog>
      )}
      {writable &&
        (editing || params.get("create")) &&
        (!surfaces.data?.length || surfaces.error ? (
          <Dialog title={editing ? "Edit bet" : "New strategic bet"} close={closeEditor}>
            <Load query={surfaces} rows={3}>
              <FirstBet hasSurface={false} create={add} compact />
            </Load>
          </Dialog>
        ) : (
          <Editor
            item={editing}
            surfaces={surfaces.data ?? []}
            close={closeEditor}
            after={(bid) => {
              setEditing(undefined);
              reload();
              if (!hasBets && filtered) reset();
              open(bid);
            }}
          />
        ))}
    </section>
  );
}
