"use client";

import { Skeleton } from "@loreanai/chrome-ui";
import {
  Calculator,
  ChartNoAxesColumn,
  Check,
  ChevronLeft,
  ChevronRight,
  CloudUpload,
  FlaskConical,
  Globe,
  ListChecks,
  MessageSquareQuote,
  MessagesSquare,
  PencilLine,
  RotateCcw,
  ScanSearch,
  ShieldAlert,
  Target,
  Terminal,
  UsersRound,
} from "lucide-react";
import { useRef, useState } from "react";
import { desktop } from "../desktop";
import { api, money, num, useApp } from "../shared";
import { AnswerScrubber, Comparison, Open, Recommendation } from "./answer-controls";
import { answerText } from "./answer-text";
import { GtmLaunchBlueprintCard, TractionCard, UnicornOpportunityCard } from "./cards-growth";
import { MarginFigure, OutcomeFigure, ScenarioGrid } from "./decision-charts";
import { Specification, verifiedNumber } from "./decision-release";
import { Competition, Risks } from "./decision-risk";
import { zeroEvidenceGuidance } from "./expert-context";
import { PlaybookCard } from "./playbook";
import { array, CopyButton, Detail, Field, human, type Row, rec, Segments, Submit, str, useTask } from "./ui";
import "./specialist-cards.css";

const names: Record<string, string> = {
  cagan_four_risk: "Product risks",
  dhm_scorecard: "Competitive advantage",
  pricing_margin_simulator: "Margin simulator",
  counter_strategy_diff: "Response to a competitor",
  spec_prd_diff: "Release checks",
  abstention_evidence: "Missing information",
  ost_diagnostic: "Opportunity tree review",
  lno_outcome_audit: "Outcome review",
  decision_playbook: "Decision playbook",
  unicorn_opportunity_card: "Idea review",
  gtm_launch_blueprint_card: "Launch plan",
};

const marginFields: Record<
  string,
  { label: string; min?: number; max?: number; integer?: boolean; positive?: boolean }
> = {
  active_paying_accounts: { label: "Paying accounts", min: 1, integer: true },
  arpu_monthly_usd: { label: "Revenue / account ($)", positive: true },
  requests_per_account_per_month: { label: "Requests / account", positive: true },
  avg_input_tokens: { label: "Input tokens / request", min: 1, integer: true },
  avg_output_tokens: { label: "Output tokens / request", min: 1, integer: true },
  input_cost_per_1m_tokens_usd: { label: "Input cost / 1M ($)" },
  output_cost_per_1m_tokens_usd: { label: "Output cost / 1M ($)" },
  prompt_cache_hit_rate: { label: "Cache hit rate (0–0.98)", max: 0.98 },
  retry_and_agent_step_multiplier: { label: "Baseline retry multiplier", min: 1, max: 20 },
};

const annualPlans: Record<string, string> = {
  reserved_1yr_ptu: "Reserve capacity for a year",
  hybrid_ptu_base_paygo_burst: "Reserve steady usage and pay for peaks as needed",
  paygo_with_cache_tuning: "Pay as you go and reuse repeated prompts",
  paygo_only: "Pay as you go",
};
function FinOps({ inputs, surfaceId }: { inputs: Row; surfaceId: unknown }) {
  const task = useTask();
  const [report, show] = useState<Row>();
  const [view, setView] = useState("cost");
  return (
    <Detail heading="Compare annual plans">
      <form
        className="ps-stack tight"
        onChange={(e) => {
          const mid = e.currentTarget.elements.namedItem("mid") as HTMLInputElement;
          mid.setCustomValidity("");
          show(undefined);
        }}
        onSubmit={(event) => {
          event.preventDefault();
          const f = new FormData(event.currentTarget);
          const n = (k: string) => Number(f.get(k));
          if (n("mid") < n("start")) {
            const field = event.currentTarget.elements.namedItem("mid") as HTMLInputElement;
            field.setCustomValidity("Month 6 adoption must be at least the starting percentage.");
            field.reportValidity();
            return;
          }
          const finopsHorizon = {
            carryingCapacityK: n("capacity"),
            initialAdoptionPct: n("start") / 100,
            month6AdoptionPct: n("mid") / 100,
            agentTopologyPreset: f.get("topology"),
            promptReuseRatioR: n("reuse") / 100,
            workdayPeakHours: n("hours"),
            paygoTpmLimit: n("tpm"),
            paygoRpmLimit: n("rpm"),
            ptuProfile: {
              minPtus: n("min"),
              incrementPtus: n("step"),
              monthlyUsdPerPtu: n("usd"),
              tpmPerPtu: n("unit"),
              reserved1YrDiscountPct: n("discount"),
            },
          };
          void task.run(
            async () =>
              show(
                rec(
                  (
                    await api<Row>("/v1/ai/margin", {
                      ...inputs,
                      hydrate_from_surface_id: surfaceId || undefined,
                      finopsHorizon,
                    })
                  ).finops,
                ),
              ),
            "Forecast ready",
          );
        }}
      >
        <small>
          Compare metered usage with reserved capacity (PTUs) over 22 workdays per month. Replace the example
          rates and limits with your contract terms.
        </small>
        <fieldset className="ps-annual-assumptions" disabled={task.busy}>
          <legend>Usage and contract terms</legend>
          <Field label="Agent calls per request">
            <select name="topology">
              <option value="single_turn">Single turn · 1</option>
              <option value="rag">Retrieval · 2</option>
              <option value="multi_agent_star">Multi-agent · 4</option>
              <option value="mcp_orchestrated">MCP · 6</option>
            </select>
          </Field>
          <div
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit,minmax(min(136px,100%),1fr))",
              gap: 8,
            }}
          >
            {(
              [
                ["capacity", "Potential accounts", 10000],
                ["start", "Initial adoption (%)", 5],
                ["mid", "Month 6 (%)", 40],
                ["reuse", "Reusable prompt (%)", 50],
                ["hours", "Hours per day", 8],
                ["tpm", "Token limit / min", 500000],
                ["rpm", "Request limit / min", 1000],
                ["min", "Minimum PTUs", 15],
                ["step", "PTU step", 5],
                ["unit", "Tokens / min / PTU", 10000],
                ["usd", "Monthly $ / PTU", 200],
                ["discount", "Year discount (%)", 0],
              ] as const
            ).map(([key, label, value]) => (
              <Field key={key} label={label}>
                <input
                  name={key}
                  type="number"
                  required
                  min={
                    key === "reuse" || key === "discount"
                      ? 0
                      : key === "capacity" || key === "min" || key === "step"
                        ? 1
                        : 0.0001
                  }
                  max={
                    key === "start" || key === "mid"
                      ? 99.9999
                      : key === "hours"
                        ? 24
                        : key === "reuse" || key === "discount"
                          ? 100
                          : 1e10
                  }
                  step={key === "capacity" || key === "min" || key === "step" ? 1 : "any"}
                  defaultValue={value}
                />
              </Field>
            ))}
          </div>
        </fieldset>
        <Submit busy={task.busy}>Forecast 12 months</Submit>
        {task.error && <small role="alert">{answerText(task.error)} Check the limits and try again.</small>}
      </form>
      {report && (
        <div className="ps-stack tight">
          <strong role="status">
            {annualPlans[str(report.recommendedBillingStrategy)] || "Compare the annual costs"}
          </strong>
          <Comparison
            max={0}
            items={[
              ["Annual PayGo", Number(report.paygoYearUsd), money(Number(report.paygoYearUsd))],
              ["Annual reserved", Number(report.reservedYearUsd), money(Number(report.reservedYearUsd))],
            ]}
          />
          {report.paygo429WallMonth != null && (
            <p>
              Plan for more capacity by month {str(report.paygo429WallMonth)} to avoid slowing down requests.
            </p>
          )}
          {report.ptuCrossoverMonth != null && (
            <p>Reserved units first cost less than metered usage in month {str(report.ptuCrossoverMonth)}.</p>
          )}
          <Segments
            label="Monthly forecast"
            items={{ cost: "Costs", volume: "Capacity" }}
            active={view}
            change={setView}
          />
          <div className="ps-capacity">
            <table aria-label="12 month capacity forecast">
              <thead>
                <tr>
                  {(view === "cost"
                    ? ["Month", "PayGo", "PTU cost", "Margin"]
                    : ["Month", "Accounts", "TPM", "RPM", "PTUs"]
                  ).map((s) => (
                    <th key={s}>{s}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {array(report.monthlySeries)
                  .map(rec)
                  .map((m) => (
                    <tr key={str(m.month)} className={m.paygo429Risk ? "ps-critical" : ""}>
                      <td>
                        {str(m.month)}
                        {m.paygo429Risk ? " ⚠" : ""}
                      </td>
                      {view === "cost" ? (
                        <>
                          <td>{money(Number(m.paygoMonthlyUsd))}</td>
                          <td>{money(Number(m.ptuMonthlyUsd))}</td>
                          <td>{num(Number(m.grossMarginPct))}%</td>
                        </>
                      ) : (
                        ["activeUsers", "peakTpm", "peakRpm", "ptuRequiredCount"].map((k) => (
                          <td key={k}>{num(Number(m[k]))}</td>
                        ))
                      )}
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </Detail>
  );
}
function Margin({ p }: { p: Row }) {
  const task = useTask();
  const [calculation, show] = useState<{ result: Row; inputs: Row }>();
  const [view, setView] = useState("margin");
  const result = calculation?.result;
  const [dirty, mark] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const inputs = rec(p.inputs),
    proposal = rec(inputs.proposed_overrides);
  const initialCache =
    proposal.prompt_cache_enabled === false
      ? "0"
      : String(Number((Number(proposal.prompt_cache_hit_rate ?? 0.85) * 100).toFixed(6)));
  const initialRetry = str(proposal.retry_and_agent_step_multiplier, "1");
  const [cache, setCache] = useState(initialCache);
  const [retry, setRetry] = useState(initialRetry);
  const post = rec(result?.proposed);
  const grid = array(result?.sensitivity_matrix_3x3 ?? p.sensitivityMatrix3x3).map((v) => {
    const r = rec(v);
    return {
      cache: Math.round(100 * Number(r.cache_hit_rate ?? r.cacheHitRate)),
      retry: Number(r.retry_multiplier ?? r.retryMultiplier),
      margin: Number(r.gross_margin_pct ?? r.grossMarginPct),
      cost: Number(r.monthly_ai_cogs_usd ?? r.monthlyAiCogsUsd),
    };
  });
  const fmt = (v: unknown) => (v == null || !Number.isFinite(Number(v)) ? "—" : num(Number(v)) + "%");
  const baseline = Number(rec(result?.baseline).gross_margin_pct ?? p.baselineGrossMarginPct);
  const projected = Number(post.gross_margin_pct ?? p.projectedGrossMarginPct);
  const power = Number(post.p90_power_user_gross_margin_pct ?? p.p90PowerUserMarginPct);
  const savings = Number(post.monthly_savings_usd ?? p.monthlySavingsUsd);
  const before = Number(rec(result?.baseline).monthly_ai_cogs_usd ?? p.monthlyAiCogsBeforeUsd);
  const after = Number(post.monthly_ai_cogs_usd ?? p.monthlyAiCogsAfterUsd);
  const hasCosts = Number.isFinite(before) && Number.isFinite(after);
  const cost = hasCosts && view === "cost";
  const calculated = calculation?.inputs ?? inputs;
  const defaults = rec(calculated.proposed_overrides);
  const hitRate =
    (defaults.prompt_cache_enabled ?? calculated.prompt_cache_enabled) === false
      ? 0
      : Number(defaults.prompt_cache_hit_rate ?? calculated.prompt_cache_hit_rate) * 100;
  const attempts = Number(
    defaults.retry_and_agent_step_multiplier ?? calculated.retry_and_agent_step_multiplier,
  );
  return (
    <>
      {answerText(p.subjectTitle) && <strong>{answerText(p.subjectTitle)}</strong>}
      {hasCosts && (
        <Segments
          label="Compare projections"
          items={{ margin: "Gross margin", cost: "Monthly AI cost" }}
          active={view}
          change={setView}
        />
      )}
      <MarginFigure
        key={view}
        current={cost ? before : baseline}
        projected={cost ? after : projected}
        power={power}
        cost={cost}
      />
      <small>
        {[
          !cost &&
            Number.isFinite(savings) &&
            (Math.abs(savings) < 0.005
              ? "No change in monthly cost"
              : money(Math.abs(savings)) + (savings > 0 ? " less" : " more") + " per month"),
          Number.isFinite(hitRate) && fmt(hitRate) + " cache hits",
          Number.isFinite(attempts) && num(attempts) + (attempts === 1 ? " attempt" : " attempts on average"),
        ]
          .filter(Boolean)
          .join(" · ")}
      </small>
      {power < 0 && (
        <p className="ps-critical">
          Heavy users would still cost more than they pay. Test usage limits or a higher price before rolling
          this out.
        </p>
      )}
      {array(result?.margin_alerts ?? p.marginAlerts).map((a, i) => (
        <span className="ps-critical ps-cost-warning" key={i}>
          <ShieldAlert size={16} aria-hidden />
          {answerText(a)
            .replace(
              /^P90 customers lose money at (-?[\d.]+%) margin\.$/,
              "Current margin for heavy users is $1.",
            )
            .replace("ARPU", "revenue per account")}
        </span>
      ))}
      <div className="ps-answer-more">
        <Detail heading="Test a scenario">
          <ScenarioGrid
            cells={grid}
            cache={cache}
            retry={retry}
            disabled={task.busy}
            choose={(cell) => {
              setCache(String(cell.cache));
              setRetry(String(cell.retry));
              mark(true);
            }}
          />
          <form
            className="ps-stack"
            aria-busy={task.busy}
            onChange={() => mark(true)}
            onInvalidCapture={(event) => {
              const panel = (event.target as HTMLElement).closest("details");
              if (panel) panel.open = true;
            }}
            onReset={(e) => {
              for (const field of e.currentTarget.querySelectorAll("input")) field.setCustomValidity("");
              setRetry(initialRetry);
              setCache(initialCache);
              show(undefined);
              mark(false);
              setSubmitted(false);
            }}
            onSubmit={(e) => {
              e.preventDefault();
              for (const field of e.currentTarget.querySelectorAll("input")) {
                if (marginFields[field.name]?.positive && field.valueAsNumber <= 0) {
                  field.setCustomValidity("Enter a value greater than zero.");
                  field.reportValidity();
                  return;
                }
              }
              const f = new FormData(e.currentTarget);
              const input = Object.fromEntries(Array.from(f.entries()).map(([key, n]) => [key, Number(n)]));
              setSubmitted(true);
              void task.run(async () => {
                const request = {
                  ...inputs,
                  ...input,
                  hydrate_from_surface_id: p.surfaceId || undefined,
                  proposed_overrides: {
                    ...proposal,
                    retry_and_agent_step_multiplier: Number(retry),
                    prompt_cache_enabled: Number(cache) > 0,
                    prompt_cache_hit_rate: Number(cache) / 100,
                  },
                };
                show({ result: await api<Row>("/v1/ai/margin", request), inputs: request });
                mark(false);
              }, "Margins calculated");
            }}
          >
            <div className="ps-field-grid">
              <Field label="Proposed cache hits (%)">
                <input
                  type="number"
                  min={0}
                  max={98}
                  step="any"
                  required
                  disabled={task.busy}
                  value={cache}
                  onChange={(e) => setCache(e.target.value)}
                />
              </Field>
              <Field label="Retry multiplier">
                <input
                  type="number"
                  min={1}
                  max={20}
                  step="any"
                  required
                  disabled={task.busy}
                  value={retry}
                  onChange={(e) => setRetry(e.target.value)}
                />
              </Field>
            </div>
            <Detail heading="Baseline assumptions" initial={!Object.keys(inputs).length}>
              <div className="ps-field-grid">
                {Object.entries(marginFields).map(([key, field]) => (
                  <Field label={field.label} key={key}>
                    <input
                      type="number"
                      step={field.integer ? 1 : "any"}
                      name={key}
                      required
                      disabled={task.busy}
                      min={field.min ?? 0}
                      max={field.max}
                      onInput={(e) => e.currentTarget.setCustomValidity("")}
                      defaultValue={str(inputs[key])}
                    />
                  </Field>
                ))}
              </div>
            </Detail>
            {task.error && submitted && (
              <p role="alert" className="ps-critical">
                {answerText(task.error)} Check usage and pricing, then try again.
              </p>
            )}
            <div className="ps-btns">
              <button type="reset" className="btn ghost" disabled={task.busy || (!result && !dirty)}>
                Reset
              </button>
              <Submit busy={task.busy}>
                <Calculator />
                Calculate margins
              </Submit>
            </div>
            <small role="status" className="ps-scenario-summary">
              {dirty
                ? "Calculate to update the projection."
                : result
                  ? "Projected margin " +
                    fmt(post.gross_margin_pct) +
                    " · Monthly savings " +
                    money(Number(post.monthly_savings_usd))
                  : "The original projection is shown above."}
            </small>
          </form>
        </Detail>
        <FinOps key={JSON.stringify(calculated)} inputs={calculated} surfaceId={p.surfaceId} />
      </div>
    </>
  );
}

function Browse({
  label,
  position,
  count,
  select,
}: {
  label: string;
  position: number;
  count: number;
  select: (position: number) => void;
}) {
  if (count < 2) return null;
  return (
    <div className="ps-answer-browser" role="group" aria-label={label}>
      <button
        className="icon-btn"
        type="button"
        aria-label={"Previous " + label}
        onClick={() => select((position + count - 1) % count)}
      >
        <ChevronLeft size={16} aria-hidden />
      </button>
      <small>
        <span className="ps-answer-page" key={position}>
          {position + 1}
        </span>{" "}
        / {count}
      </small>
      <button
        className="icon-btn"
        type="button"
        aria-label={"Next " + label}
        onClick={() => select((position + 1) % count)}
      >
        <ChevronRight size={16} aria-hidden />
      </button>
    </div>
  );
}

function InterviewPrompt() {
  const prompts = {
    blocked: "Walk me through the last time you got stuck. What did you try next?",
    finished: "Walk me through the last time you finished. What made that possible?",
  };
  const [path, select] = useState<keyof typeof prompts>("blocked");
  const [draft, change] = useState(prompts);
  const [editing, edit] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const [initial, remember] = useState("");
  const question = draft[path];
  const write = (value: string) => change((current) => ({ ...current, [path]: value }));
  const close = () => {
    if (!question.trim()) write(prompts[path]);
    edit(false);
    toggle.current?.focus();
  };
  return (
    <div className="ps-interview ps-notebook">
      <Segments
        label="Interview participant"
        items={{ blocked: "Got stuck", finished: "Finished" }}
        active={path}
        change={(key) => {
          if (editing) close();
          select(key === "finished" ? "finished" : "blocked");
        }}
      />
      <div className="ps-question-script">
        {editing ? (
          <textarea
            ref={input}
            aria-label="Interview question"
            rows={4}
            value={question}
            maxLength={500}
            onChange={(e) => write(e.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                close();
                write(initial);
              }
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                close();
              }
            }}
          />
        ) : (
          <p key={path} aria-live="polite" dir="auto">
            {question}
          </p>
        )}
      </div>
      <div className="ps-script-actions">
        <button
          type="button"
          ref={toggle}
          onClick={() => {
            if (editing) close();
            else {
              remember(question);
              edit(true);
              requestAnimationFrame(() => input.current?.focus());
            }
          }}
        >
          {editing ? <Check size={15} aria-hidden /> : <PencilLine size={15} aria-hidden />}
          {editing ? "Done" : "Edit question"}
        </button>
        {question !== prompts[path] && (
          <button
            type="button"
            title="Restore original question"
            aria-label="Restore original question"
            onClick={() => {
              write(prompts[path]);
              toggle.current?.focus();
            }}
          >
            <RotateCcw size={15} aria-hidden />
          </button>
        )}
        <CopyButton text={question} label="Copy interview question" />
      </div>
    </div>
  );
}

function Report({ quotes }: { quotes: string[] }) {
  const [selected, select] = useState(0);
  const position = quotes[selected] ? selected : 0;
  if (!quotes.length) return null;
  return (
    <div className="ps-report-reader">
      <div className="ps-report-text">
        <blockquote className="ps-customer-line" dir="auto" aria-live="polite">
          <span key={position} className="ps-answer-page">
            {quotes[position]}
          </span>
        </blockquote>
      </div>
      <AnswerScrubber label="customer report" position={position} count={quotes.length} select={select} />
      <div className="ps-report-actions">
        <span>{quotes.length > 1 ? "Customer reports" : "Customer report"}</span>
        <Browse label="customer report" position={position} count={quotes.length} select={select} />
        <CopyButton label="Copy customer report" text={quotes[position]!} />
      </div>
    </div>
  );
}

function Discovery({ p, issue, quotes, helper }: { p: Row; issue?: Row; quotes: string[]; helper: string }) {
  const options = array(p.threeCandidateSolutions)
    .map((item) => answerText(item))
    .filter(Boolean);
  const [selected, select] = useState(0);
  const position = options[selected] ? selected : 0;
  const accounts = verifiedNumber(issue, "accounts", "count");
  const risk = verifiedNumber(issue, "arr_at_risk_usd", "usd");
  const bloom = helper === "bloom";
  const val = helper === "val";
  const scout = helper === "scout";
  const showReport = (val || scout) && quotes.length > 0;
  const reportDetails = !showReport && quotes.length > 0;
  const testDetails = (bloom || val || (scout && showReport)) && options.length > 0;
  const title = answerText(p.obstacle, "Find the step where customers get stuck");
  const recommendation = answerText(p.recommendation);
  return (
    <>
      <Recommendation
        marker={val ? MessageSquareQuote : bloom ? MessagesSquare : ScanSearch}
        title={title}
        subject={
          bloom ? "Interview guide" : val ? "Customer feedback" : scout ? "Issue evidence" : p.subjectTitle
        }
      >
        {val && !showReport && <p>No verified customer quote is linked to this issue.</p>}
        {!val && !bloom && !scout && recommendation && <p>{recommendation}</p>}
      </Recommendation>
      {bloom && <InterviewPrompt />}
      {scout && accounts != null && risk != null && (
        <dl className="ps-impact ps-impact-panel ps-specialist-impact">
          <div>
            <dt>
              <UsersRound size={15} aria-hidden /> {accounts === 1 ? "Account affected" : "Accounts affected"}
            </dt>
            <dd>{num(accounts)}</dd>
          </div>
          <div>
            <dt>
              <ShieldAlert size={15} aria-hidden /> Annual revenue at risk
            </dt>
            <dd>{money(risk)}</dd>
          </div>
        </dl>
      )}
      {showReport && <Report quotes={quotes} />}
      {!bloom && !val && !testDetails && options.length > 0 && (
        <div className="ps-specialist-focus ps-experiment-switch">
          <div className="ps-specialist-toolbar">
            <strong>
              <FlaskConical size={15} aria-hidden /> Ways to test a fix
            </strong>
            <Browse label="experiment" position={position} count={options.length} select={select} />
          </div>
          <AnswerScrubber label="experiment" position={position} count={options.length} select={select} />
          <p aria-live="polite" dir="auto">
            <span className="ps-answer-page" key={position}>
              {options[position]}
            </span>
          </p>
        </div>
      )}
      <div className="ps-line">
        {issue && <Open href={str(issue.sourceUri)}>Open issue</Open>}
        <Open href="/strategy" secondary={!!issue}>
          Map possible solutions
        </Open>
      </div>
      {(reportDetails || testDetails) && (
        <div className="ps-answer-more">
          {reportDetails && (
            <Detail heading="Customer report">
              <Report quotes={quotes} />
            </Detail>
          )}
          {testDetails && (
            <Detail heading="Ways to test a fix">
              {recommendation && <p>{recommendation}</p>}
              <ol className="ps-answer-list">
                {options.map((option, i) => (
                  <li key={i}>{option}</li>
                ))}
              </ol>
            </Detail>
          )}
        </div>
      )}
    </>
  );
}

function OutcomeReading({ source, name }: { source: Row; name: string }) {
  const values = array(source.authoritativeNumbers)
    .map(rec)
    .filter((n) => ["d30_baseline", "d30_target", "d30_actual"].includes(str(n.label)));
  const metric = str(values[0]?.dimension);
  const unit = str(values[0]?.unit);
  if (
    !metric ||
    !["pct", "usd", "ms", "count"].includes(unit) ||
    values.length !== 3 ||
    new Set(values.map((n) => n.label)).size !== 3 ||
    values.some(
      (n) =>
        answerText(n.entity) !== name ||
        n.dimension !== metric ||
        n.unit !== unit ||
        !Number.isFinite(n.value),
    )
  )
    return null;
  const reading = (key: string) => Number(values.find((n) => n.label === key)?.value);
  return (
    <OutcomeFigure
      key={name}
      metric={human(answerText(metric))}
      unit={unit}
      baseline={reading("d30_baseline")}
      actual={reading("d30_actual")}
      target={reading("d30_target")}
    />
  );
}

function Outcomes({ p, sources }: { p: Row; sources: Row[] }) {
  const missed = array(p.missedOutcomes)
    .map((v) => answerText(v))
    .filter(Boolean);
  const review = array(p.reviewForOpportunityCost)
    .map((v) => answerText(v))
    .filter(Boolean);
  const entries = missed.length ? missed : review;
  const [selected, select] = useState(0);
  const position = entries[selected] ? selected : 0;
  const name = entries[position];
  const matches = sources.filter(
    (s) =>
      s.sourceKind === "decision_log" &&
      s.verificationStatus === "verified" &&
      name &&
      answerText(s.excerpt).startsWith(name + " · "),
  );
  const bet = matches.length === 1 ? matches[0] : undefined;
  const rolledBack = answerText(bet?.excerpt).startsWith(name + " · regressed_rolled_back · ");
  return (
    <>
      <Recommendation
        marker={Target}
        subject={missed.length === 1 ? "Missed target" : "Shipped work"}
        title={
          missed.length
            ? missed.length === 1
              ? missed[0]!
              : "These bets missed their targets"
            : "Check outcomes before assigning more time"
        }
      >
        {!missed.length && !!p.nextStep && <p>{answerText(p.nextStep).replace(/\bD30\b/g, "30-day")}</p>}
      </Recommendation>
      {name && (
        <div className="ps-specialist-focus">
          {entries.length > 1 && (
            <div className="ps-specialist-toolbar">
              <strong>
                <ListChecks size={15} aria-hidden />
                {missed.length ? "Missed targets" : "Work to reconsider"}
              </strong>
              <Browse label="bet" position={position} count={entries.length} select={select} />
            </div>
          )}
          <AnswerScrubber label="bet" position={position} count={entries.length} select={select} />
          <div aria-live="polite" aria-atomic="true">
            {missed.length !== 1 && (
              <strong className="ps-answer-page" key={position} dir="auto">
                {name}
              </strong>
            )}
            {rolledBack && <small> · Rolled back</small>}
            {bet && <OutcomeReading source={bet} name={name} />}
          </div>
        </div>
      )}
      <div className="ps-line">
        {bet && <Open href={str(bet.sourceUri)}>Review this bet</Open>}
        <Open href="/bets?sub=ledger" secondary={!!bet}>
          Review outcomes
        </Open>
      </div>
      {missed.length > 0 && review.length > 0 && (
        <div className="ps-answer-more">
          <Detail heading={"Work to reconsider · " + review.length}>
            <ul className="ps-answer-list">
              {review.map((name, i) => (
                <li key={i}>{name}</li>
              ))}
            </ul>
          </Detail>
        </div>
      )}
    </>
  );
}

// These known fallback replies can point to the missing input directly. Preserve
// unexpected reasons, especially notices about an unsafe or outdated source.
const missingSuggestions = new Map([
  [
    "No matching evidence is available.",
    [
      "No reports match this question",
      "Try a longer date range or remove a filter, then compare reports from different customers.",
    ],
  ],
  [
    "A few accounts account for too much of the evidence to infer broad demand.",
    [
      "Too few customers to judge demand",
      "Ask other customers when this last happened. Several reports from the same account can make a problem look more widespread.",
    ],
  ],
  [
    "The selected share of signals is statistically indistinguishable from the previous window.",
    [
      "The pattern may be normal variation",
      "There isn’t a clear change from the previous period. Compare a longer stretch of activity before acting.",
    ],
  ],
  [
    "The selected sample cannot support a causal conclusion.",
    [
      "It’s too early to tell what caused this",
      "Compare customers who reported the problem with those who completed the same task. Look for the first step where their paths differ.",
    ],
  ],
  [
    "Refresh the competitor snapshot before choosing a response.",
    [
      "The comparison is out of date",
      "Check the competitor’s latest changes before deciding how to respond.",
    ],
  ],
  [
    "The available cohorts do not support a pivot diagnosis.",
    [
      "It’s too early to recommend a pivot",
      "Compare groups of customers who started at the same time. Look at who returned after three months.",
    ],
  ],
]);

function NeedMore({ p }: { p: Row }) {
  const { go } = useApp();
  const path = str(p.href);
  const reason = answerText(p.reason, "There isn’t enough information to recommend a change yet.");
  const staleCompetitor = reason === "Refresh the competitor snapshot before choosing a response.";
  const zeroView = zeroEvidenceGuidance(p, reason, desktop);
  const [heading, detail] = missingSuggestions.get(reason) ?? [];
  const target = staleCompetitor
    ? "/competitors"
    : ["/launch", "/pivot", "/radar"].includes(path)
      ? path
      : "/signals";
  const label = staleCompetitor
    ? "Review competitors"
    : target === "/launch"
      ? "Choose a launch target"
      : target === "/pivot"
        ? "Review customer groups"
        : target === "/radar"
          ? "Open Idea Radar"
          : "Review signals";

  if (zeroView) {
    const actionIcons = {
      website: Globe,
      posthog: ChartNoAxesColumn,
      ai_cli: Terminal,
      import: CloudUpload,
    };
    return (
      <>
        <Recommendation title={zeroView.title}>
          <p>{zeroView.description}</p>
        </Recommendation>
        <div className="ps-zero-evidence-actions" role="group" aria-label="Recommended setup actions">
          {zeroView.actions.map((act) => {
            const Icon = actionIcons[act.id];
            return (
              <button
                key={act.id}
                type="button"
                className={act.primary ? "btn primary" : "btn"}
                onClick={() => go(act.path, act.patch)}
              >
                <Icon size={14} aria-hidden="true" /> {act.label}
              </button>
            );
          })}
        </div>
      </>
    );
  }

  return (
    <>
      <Recommendation title={heading ?? "Check the missing information first"}>
        <p>{detail ?? reason}</p>
      </Recommendation>
      {target === "/signals" && p.sampleSize != null && (
        <small>
          {num(Number(p.sampleSize))} {Number(p.sampleSize) === 1 ? "signal" : "signals"}
          {p.accounts != null && (
            <>
              {" "}
              from {num(Number(p.accounts))} {Number(p.accounts) === 1 ? "account" : "accounts"}
            </>
          )}
        </small>
      )}
      <div className="ps-line">
        <Open href={target}>{label}</Open>
      </div>
      {p.currentInterval != null && (
        <div className="ps-answer-more">
          <Detail heading="How close are the estimates?">
            <p>Current period · {answerText(p.currentInterval)}</p>
            <p>Previous period · {answerText(p.previousInterval)}</p>
            {p.requiredObservations != null && (
              <p>Collect at least {num(Number(p.requiredObservations))} observations per group.</p>
            )}
          </Detail>
        </div>
      )}
    </>
  );
}

function Body({ kind, p, refs, helper }: { kind: string; p: Row; refs: Row; helper: string }) {
  const sources = array(p.citationIds).map((id) => rec(refs[str(id)]));
  const issue = sources.find(
    (s) => s.sourceKind === "clustered_issue" && s.verificationStatus === "verified" && s.sourceUri,
  );
  switch (kind) {
    case "unicorn_opportunity_card":
      return <UnicornOpportunityCard p={p} sources={sources} />;
    case "gtm_launch_blueprint_card":
      return <GtmLaunchBlueprintCard p={p} />;
    case "cagan_four_risk":
      return <Risks p={p} issue={issue} />;
    case "dhm_scorecard":
    case "counter_strategy_diff":
      return <Competition p={p} diff={sources.find((s) => s.sourceKind === "competitor_diff")} />;
    case "spec_prd_diff": {
      const guardrail = Object.values(refs)
        .map(rec)
        .find(
          (s) =>
            s.sourceKind === "clickhouse_query" &&
            s.verificationStatus === "verified" &&
            !!s.sourceUri &&
            !!p.pqlGuardrail &&
            rec(s.queryRef).pqlQuery === p.pqlGuardrail &&
            verifiedNumber(s, "guardrail_signals", "count") != null,
        );
      return <Specification p={p} issue={issue} guardrail={guardrail} volt={helper === "volt"} />;
    }
    case "pricing_margin_simulator":
      return <Margin p={p} />;
    case "abstention_evidence":
      return <NeedMore p={p} />;
    case "ost_diagnostic": {
      if (p.mode === "traction") return <TractionCard p={p} />;
      const quotes = issue
        ? Object.values(refs)
            .map(rec)
            .filter(
              (s) =>
                s.sourceKind === "product_signal" &&
                s.verificationStatus === "verified" &&
                s.sourceUri === issue.sourceUri,
            )
            .map((s) => answerText(s.excerpt))
            .filter(Boolean)
        : [];
      return <Discovery p={p} issue={issue} quotes={[...new Set(quotes)]} helper={helper} />;
    }
    case "lno_outcome_audit":
      return <Outcomes p={p} sources={sources} />;
    case "decision_playbook":
      return <PlaybookCard book={p} inAnswer />;
    default:
      return null;
  }
}

export function Reservation({
  card,
  refs = {},
  interrupted = false,
}: {
  card: Row;
  refs?: Row;
  interrupted?: boolean;
}) {
  const p = rec(card.payload ?? card);
  const kind = str(card.cardType ?? p.cardType);
  const label = p.mode === "traction" ? "Test a change" : names[kind];
  if (!label) return null;
  const withheld =
    p.title === "Review required" || (card.verified === false && kind !== "abstention_evidence");
  return (
    <article
      className="ps-box ps-pad ps-stack ps-card ps-answer-card"
      data-kind={kind}
      aria-label={label}
      aria-busy={!!card.waiting && !interrupted}
    >
      {interrupted ? (
        <p>Analysis stopped. Send the question again to finish.</p>
      ) : card.waiting ? (
        <>
          <Skeleton height={24} />
          <Skeleton height={16} />
          <Skeleton height={16} width="78%" />
        </>
      ) : withheld ? (
        <p>Check the original reports before making a change. The recommendation could not be confirmed.</p>
      ) : (
        <Body kind={kind} p={p} refs={refs} helper={str(card.helperId)} />
      )}
    </article>
  );
}
