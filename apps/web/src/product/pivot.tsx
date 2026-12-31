"use client";
import { answerText } from "./answer-text";
import { explainTraction } from "./pivot-guidance";
import { useInsight } from "../helpers/insights";
import { Discovery } from "./decision-tools";
import { riteRounds } from "@prodspan/idea-gtm/decisions";
import { useState, useEffect, type CSSProperties } from "react";
import {
  ArrowUpRight,
  ArrowLeft,
  ArrowRight,
  CalendarCheck2,
  CalendarClock,
  ChartPie,
  Check,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Clock3,
  Workflow,
  Megaphone,
  UsersRound,
  Diff,
  Info,
  type LucideIcon,
  MousePointerClick,
  PencilLine,
  Plus,
  RefreshCw,
  ShieldAlert,
  Star,
  TrendingDown,
  UserMinus,
  UserPlus,
  Users,
  Zap,
} from "lucide-react";
import {
  experiments,
  smokeDuration,
  smokeTargets,
  smokeVerdict,
  type PivotAnalysis,
  type PivotPath,
  type PivotSnapshot,
  type TractionDiagnosis,
} from "@prodspan/idea-gtm/pivot";
import { useApp, useData } from "../shared";
import { computeBuildVsDistributionSplit } from "@prodspan/idea-gtm/launch";
import { BuildVsDistSplitBar } from "./distribution-split";
import { Guidance } from "../guidance";
import { CopyButton, date, Head, Load, Select, byName, useShortcuts } from "./ui";
import { usePlanningAccess } from "./strategy-data";
import { stepReading } from "./step-reading";
import {
  diagnoses,
  Measurements,
  NewReview,
  TestEditor,
  type ReviewAction,
  type ReviewList,
} from "./pivot-forms";
import "./pivot.css";
import { PlanningReading } from "./planning-reading";

const states = {
  draft: "Ready to test",
  testing_smoke: "Testing",
  committed: "Committed",
  abandoned: "Closed",
};
const count = new Intl.NumberFormat("en-US");
const percent = new Intl.NumberFormat("en-US", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const number = (value: number | null | undefined, isPct = false) =>
  value == null ? "—" : isPct ? percent.format(value) + "%" : count.format(value);
const day = 86_400_000;
const stamp = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

// Five semicircular rows carry exactly one hundred marks. Sort by angle so
// crossing a row never changes the reading direction. Keep fractional marks.
const shares = [14, 17, 20, 23, 26]
  .flatMap((slots, row) =>
    Array.from({ length: slots }, (_, i) => ({
      angle: ((i + 0.5) * 180) / slots,
      radius: 64 + row * 12,
    })),
  )
  .sort((a, b) => a.angle - b.angle);

function ShareGauge({ rate, Icon }: { rate: number; Icon: LucideIcon }) {
  return (
    <div className="pv-share" aria-hidden="true">
      <svg viewBox="0 0 252 136" fill="none" strokeLinecap="round">
        <path d="M5 126a121 121 0 1 1 242 0" stroke="var(--dial-rail)" strokeWidth="2" />
        <path
          className="pv-arc"
          d="M5 126a121 121 0 1 1 242 0"
          stroke="var(--accent-graphic)"
          strokeWidth="2"
          pathLength="100"
          strokeDasharray="100"
          strokeDashoffset={100 - rate}
        />
        <circle
          className="pv-pin"
          cx="5"
          cy="126"
          r="4"
          fill="var(--accent-graphic)"
          style={{ rotate: rate * 1.8 + "deg" }}
        />
        {shares.map(({ angle, radius }, index) => (
          <g key={index} transform={"rotate(" + angle + " 126 126)"}>
            <circle cx={126 - radius} cy="126" r="5.1" fill="var(--dial-rail)" />
            <circle
              cx={126 - radius}
              cy="126"
              r="5.1"
              className="pv-share-mark"
              fill="var(--accent-graphic)"
              style={
                {
                  clipPath: "inset(" + 100 * Math.min(1, Math.max(0, index + 1 - rate)) + "% 0 0) fill-box",
                  "--cell-delay": (index < rate ? index : 99 - index) * 1.6 + "ms",
                } as CSSProperties
              }
            />
          </g>
        ))}
      </svg>
      <Icon className="pv-share-icon" strokeWidth={1.75} />
    </div>
  );
}

function Diagnosis({ row, writable }: { row: PivotAnalysis; writable: boolean }) {
  const { go, ask, params } = useApp();
  const e = row.hidden_pull_evidence_json;
  const t = e.snapshot;
  const type = row.traction_diagnosis;
  const values: Record<TractionDiagnosis, [string, string, LucideIcon][]> = {
    hidden_pmf_zero_distribution: [
      ["Weekly signups", number(t.weeklySignups), UserPlus],
      ["Activations · 90d", number(t.activatedUsers90d), Users],
      ["All accounts · month 3", number(t.m3CohortRetentionPct, true), CalendarCheck2],
      ["AI gross margin", number(t.aiGrossMarginPct, true), ChartPie],
    ],
    no_pmf_value: [
      ["Activations · 90d", number(t.activatedUsers90d), Users],
      ["Activation", number(t.signupToAhaPct, true), Zap],
      ["Month 3 retained", number(t.m3CohortRetentionPct, true), CalendarCheck2],
      ["Best segment", number(t.powerSubcohortM3RetentionPct, true), Star],
    ],
    broken_usability: [
      ["Visit to signup", number(t.landingToSignupPct, true), MousePointerClick],
      ["Activation", number(t.signupToAhaPct, true), Zap],
      ["Setup drop-off", number(t.onboardingDropoffPct, true), TrendingDown],
      ["Day 30 retained", number(t.d30RetentionPct, true), CalendarCheck2],
    ],
    viability_margin_bleed: [
      ["Month 3 retained", number(t.m3CohortRetentionPct, true), CalendarCheck2],
      ["AI gross margin", number(t.aiGrossMarginPct, true), ChartPie],
      ["Top users’ margin", number(t.p90WhaleGrossMarginPct, true), Users],
      ["Payback · mo", number(t.cacPaybackMonths), CalendarClock],
    ],
    incumbent_squeezed: [
      ["Competitive churn", number(t.competitorChurnSharePct, true), UserMinus],
      ["Verified threats", number(t.verifiedIcpThreatDiffCount), ShieldAlert],
      ["Month 3 retained", number(t.m3CohortRetentionPct, true), CalendarCheck2],
      ["Weekly signups", number(t.weeklySignups), UserPlus],
    ],
  };
  const [picked, pick] = useState<number>();
  const [preview, previewMetric] = useState<number>();
  const why = explainTraction(type, t, e.cohorts);
  const signals = values[type];
  const initial = {
    broken_usability: 1,
    incumbent_squeezed: 0,
    no_pmf_value: 2,
    hidden_pmf_zero_distribution: 2,
    viability_margin_bleed: 1,
  }[type];
  const focus =
    picked ??
    (signals[initial]?.[1] !== "—"
      ? initial
      : Math.max(
          0,
          signals.findIndex(([, value]) => value !== "—"),
        ));
  const [label, reading, ReadingIcon] = signals[preview ?? focus]!;
  const [chosenLabel, chosenReading] = signals[focus]!;
  const commit = (i: number) => {
    previewMetric(undefined);
    pick(i);
  };
  useInsight(
    picked !== undefined && !params.has("drawer") && chosenReading !== "—"
      ? {
          id: "pivot-reading",
          helper:
            type === "viability_margin_bleed" ? "pico" : type === "incumbent_squeezed" ? "wisp" : "bloom",
          priority: 2,
          lens: "gtm_launch_director",
          message:
            type === "viability_margin_bleed"
              ? "I’d check what happens to margin as usage grows."
              : type === "incumbent_squeezed"
                ? "Let’s check if switching explains the churn."
                : "What would change this diagnosis? Let’s test one assumption.",
          question:
            "How does the “" +
            chosenLabel +
            "” reading support or challenge this traction diagnosis? Compare the alternatives and suggest one test that could change the decision.",
        }
      : null,
  );
  const rate = reading.endsWith("%") ? Number(reading.replaceAll(",", "").slice(0, -1)) : null;
  const source =
    e.source === "demo"
      ? "Sample pilot"
      : e.source === "supplemented"
        ? "Includes manual figures"
        : "Measured";
  return (
    <section
      className="ps-box pv-verdict"
      data-risk={type !== "hidden_pmf_zero_distribution"}
      aria-label="Traction diagnosis"
    >
      <div className="ps-split">
        <span className="pv-signal">
          <Diff size={16} />
          Traction diagnosis
        </span>
        <span className="pv-meta">
          {source} · {date(row.created_at)}
        </span>
      </div>
      <h2>{diagnoses[type]}</h2>
      {why && <p>{why}</p>}
      <div className="pv-instrument">
        <div className="pv-meter" aria-live={preview === undefined ? "polite" : "off"} aria-atomic="true">
          <span>{label}</span>
          <b>
            <PlanningReading value={reading} />
          </b>
          {rate !== null && rate >= 0 && rate <= 100 ? (
            <ShareGauge rate={rate} Icon={ReadingIcon} />
          ) : (
            <small>
              {reading === "—"
                ? "No measurement available."
                : label === "Payback · mo"
                  ? "Months to recover acquisition costs."
                  : rate !== null
                    ? "Costs exceed revenue."
                    : label === "Verified threats"
                      ? "Verified pricing changes by competitors."
                      : label === "Weekly signups"
                        ? "Signups in the last seven days."
                        : "Activated users over 90 days."}
            </small>
          )}
        </div>
        <div
          className="pv-switch"
          role="group"
          aria-label="Inspect traction metrics"
          onKeyDown={(event) => stepReading(event, "vertical", commit)}
          onPointerLeave={() => previewMetric(undefined)}
        >
          {signals.map(([name, val, Icon], i) => (
            <button
              type="button"
              key={name}
              aria-pressed={focus === i}
              data-reading={(preview ?? focus) === i}
              onPointerEnter={(event) => {
                if (event.pointerType === "mouse") previewMetric(i);
              }}
              onClick={() => commit(i)}
            >
              <span>
                <Icon size={15} aria-hidden />
                {name}
              </span>
              <b>{val}</b>
            </button>
          ))}
        </div>
      </div>
      <div className="pv-next">
        <p>
          <strong>Next step</strong> · {answerText(e.directive.primaryDirective)}
        </p>
        {type === "hidden_pmf_zero_distribution" && t.aiGrossMarginPct == null && (
          <p>Check your margin before increasing spend.</p>
        )}
      </div>
      <div className="ps-line pv-links">
        <button
          className="btn"
          onClick={() =>
            go(
              "/launch",
              row.blueprint_id
                ? { blueprintId: row.blueprint_id }
                : !writable || row.status === "abandoned"
                  ? {}
                  : { new: "pivot_analysis", targetId: row.id },
            )
          }
        >
          {row.blueprint_id
            ? "Open launch plan"
            : !writable || row.status === "abandoned"
              ? "View launches"
              : "Plan distribution"}{" "}
          <ArrowUpRight />
        </button>
        <button
          className="btn ghost"
          aria-label="Ask why this diagnosis fits"
          onClick={() =>
            ask(
              "Review the traction diagnosis for " +
                row.title +
                " and challenge the leading test. Which result would change this decision?",
              { draft: true },
            )
          }
        >
          Ask why
        </button>
      </div>
    </section>
  );
}

function Timer({
  row,
  open,
  writable,
}: {
  row: PivotAnalysis;
  open: (a: ReviewAction) => void;
  writable: boolean;
}) {
  const { go } = useApp();
  const [now, setNow] = useState(Date.now);
  const test = row.hidden_pull_evidence_json.smoke_test;
  const active = row.status === "testing_smoke" && !!test;
  useEffect(() => {
    if (!active) return;
    const tick = () => setNow(Date.now());
    const clock = setInterval(tick, 60000);
    window.addEventListener("focus", tick);
    return () => {
      clearInterval(clock);
      window.removeEventListener("focus", tick);
    };
  }, [active]);
  const path = test?.path ?? row.recommended_path;
  const pathName = experiments[path].title;
  const end = Date.parse(row.smoke_test_deadline_at ?? "");
  const start = Date.parse(row.smoke_test_started_at ?? "");
  const progress = Number.isFinite(start)
    ? Math.min(14, Math.max(0, (14 * ((active ? now : Date.parse(row.updated_at)) - start)) / smokeDuration))
    : 0;
  const left = Math.max(0, Math.ceil((end - now) / day));
  const finished = active && left === 0;
  const targets = smokeTargets(path, test?.actuals);
  const verdict = smokeVerdict(path, test?.actuals ?? {});
  const result = {
    pass: "Targets met",
    kill: finished ? "Stop criteria met" : "Below target",
    inconclusive: active && !finished ? "In progress" : "Inconclusive",
    incomplete: "Awaiting totals",
  }[verdict];
  const draft = row.status === "draft";
  const canCommit = finished && verdict === "pass";
  const currentRound = active && !finished ? riteRounds.find((round) => progress < round.last) : null;
  const [preview, setPreview] = useState<number>();
  const [percentages, showPercentages] = useState(false);
  const selected = (preview == null ? currentRound : riteRounds[preview]) ?? riteRounds[0];
  const selectRound = (index: number) => setPreview(riteRounds[index] === currentRound ? undefined : index);
  return (
    <section className="ps-box pv-test" aria-label="14-day smoke test">
      <div className="ps-split">
        <h2>
          <Clock3 size={16} />
          14-day smoke test
        </h2>
        <span className="pv-meta">
          {active
            ? finished
              ? "Time elapsed"
              : left === 1
                ? "1 day left"
                : left + " days left"
            : states[row.status]}
        </span>
      </div>
      <div className="ps-split pv-focus">
        <strong>{pathName}</strong>
        {test && <span className={verdict === "pass" ? "ps-good" : undefined}>{result}</span>}
      </div>
      {test && (
        <div>
          <div
            className="pv-days"
            role="progressbar"
            aria-label="Elapsed test days"
            aria-valuemin={0}
            aria-valuemax={14}
            aria-valuenow={Math.floor(progress)}
            aria-valuetext={Math.floor(progress) + " of 14 days elapsed"}
          >
            {Array.from({ length: 14 }, (_, i) => (
              <span
                key={i}
                data-preview={!!currentRound && !!selected && i >= selected.first - 1 && i < selected.last}
                data-now={active && !finished && Math.floor(progress) === i}
                data-past={i + 1 <= progress}
              >
                <i style={{ scale: i + 1 <= progress ? "1 1" : "0 1" }} />
                <span>{i + 1}</span>
              </span>
            ))}
          </div>
          <div className="ps-split pv-meta">
            <span>{stamp.format(start)}</span>
            <span>{stamp.format(end)} · UTC</span>
          </div>
        </div>
      )}
      {draft && (
        <p>
          {answerText(
            row.pivot_options_json.find((item) => item.path === path)?.method,
            experiments[path].method,
          )}
        </p>
      )}
      {finished && (
        <p>
          {canCommit
            ? "Turn this test into a draft bet to review with your team."
            : verdict === "kill"
              ? experiments[path].kill
              : verdict === "incomplete"
                ? "Add the missing totals to see whether to continue."
                : "The results fall between the pass and stop criteria. Review the decision before continuing."}
        </p>
      )}
      {selected && (currentRound || draft) ? (
        <div className="pv-plan">
          <div
            role="group"
            aria-label="Explore the 14-day plan"
            onKeyDown={(event) => stepReading(event, "horizontal", selectRound)}
          >
            {riteRounds.map((round, i) => (
              <button
                key={round.first}
                type="button"
                aria-current={round === currentRound ? "step" : undefined}
                aria-pressed={round === selected}
                onClick={() => selectRound(i)}
              >
                Days {round.first}–{round.last}
              </button>
            ))}
          </div>
          <p aria-live="polite">
            <strong>{selected === currentRound ? "Day " + (Math.floor(progress) + 1) : selected.name}</strong>{" "}
            · {selected.action}
          </p>
        </div>
      ) : (
        <details className="pv-plan">
          <summary>See the 14-day plan</summary>
          {riteRounds.map((round) => (
            <p key={round.first}>
              <strong>
                Days {round.first}–{round.last}
              </strong>{" "}
              · {round.action}
            </p>
          ))}
        </details>
      )}
      {test && targets.some(({ key }) => test.actuals[key] != null) && (
        <div className="ps-split pv-target-mode">
          <strong>Test targets</strong>
          <button type="button" aria-pressed={percentages} onClick={() => showPercentages(!percentages)}>
            <ChartPie size={15} aria-hidden />% of target
          </button>
        </div>
      )}
      <dl>
        {targets.map(({ key, label, target }) => {
          const n = test?.actuals[key];
          return (
            <div key={key}>
              <dt>
                {label}
                {active && !finished && n != null && n < target && (
                  <span className="pv-remainder">{count.format(target - n)} to go</span>
                )}
              </dt>
              {n != null && target > 0 && (
                <i className="pv-target" aria-hidden="true">
                  <i style={{ scale: Math.max(0, Math.min(1, n / target)) + " 1" }} />
                </i>
              )}
              <dd>
                {n != null && n >= target && <Check size={14} aria-label="Target reached" />}
                {percentages && n != null && target > 0 ? (
                  <PlanningReading value={number((100 * n) / target, true)} />
                ) : (
                  <>
                    {n == null ? (draft ? "Target" : "—") : count.format(n)}
                    <span>
                      {" "}
                      {draft ? "" : "/ "}
                      {count.format(target)}
                    </span>
                  </>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      <div className="ps-line pv-actions">
        {row.status === "committed" && row.committed_bet_id ? (
          <button className="btn" onClick={() => go("/bets", { betId: row.committed_bet_id })}>
            Open draft bet <ArrowUpRight />
          </button>
        ) : row.status === "abandoned" ? (
          <span>This test is closed.</span>
        ) : !writable ? (
          <span className="pv-meta">Only an owner or product lead can update a test.</span>
        ) : (
          <>
            <button
              className="btn primary"
              onClick={() => open({ mode: draft ? "start" : canCommit ? "commit" : "update", path })}
            >
              {draft ? <ClipboardList /> : canCommit ? <Check /> : <PencilLine />}
              {draft ? "Start 14-day test" : canCommit ? "Commit to path" : "Log results"}
            </button>
            {(active || draft) && (
              <button className="btn ghost" onClick={() => open({ mode: "review", path })}>
                Review decision <ChevronRight />
              </button>
            )}
          </>
        )}
      </div>
    </section>
  );
}

const pathIcons: Record<PivotPath, LucideIcon> = {
  icp_pivot: UsersRound,
  wedge_workflow_pivot: Workflow,
  pricing_distribution_pivot: Megaphone,
};
function Comparison({ row, open }: { row: PivotAnalysis; open: (a: ReviewAction) => void }) {
  const test = row.hidden_pull_evidence_json.smoke_test;
  const [scores, setScores] = useState(false);
  return (
    <section className="ps-box pv-compare" aria-label="Ranked pivot paths">
      <div className="ps-split pv-section-title">
        <h2>Three paths to test</h2>
        <button className="btn ghost" aria-expanded={scores} onClick={() => setScores(!scores)}>
          <Info />
          How paths rank
        </button>
      </div>
      {scores && (
        <p className="pv-rank-note">Each score combines demand (40%), reach (35%) and code reuse (25%).</p>
      )}
      <div className="pv-columns">
        {row.pivot_options_json.map((item, i) => {
          const plan = experiments[item.path];
          const PathIcon = pathIcons[item.path];
          const active = test?.path === item.path && row.status === "testing_smoke";
          return (
            <article
              key={item.path}
              data-active={active || (row.status !== "testing_smoke" && item.path === row.recommended_path)}
            >
              <div className="pv-path">
                <PathIcon size={18} aria-hidden />
                <div>
                  <span className="pv-meta">
                    Rank {i + 1}
                    {active
                      ? " · In test"
                      : item.path === row.recommended_path
                        ? row.status === "committed"
                          ? " · Chosen"
                          : " · Recommended"
                        : ""}
                  </span>
                  <h3>{plan.title}</h3>
                </div>
              </div>
              <p>{answerText(item.method)}</p>
              <div className="pv-grade">
                <strong className="pv-score">
                  {item.score.toFixed(1)} <span>/ 100</span>
                </strong>
                <div className="pv-path-bar" aria-hidden="true">
                  <i style={{ scale: item.score / 100 + " 1" }} />
                </div>
              </div>
              {scores && (
                <dl className="pv-breakdown">
                  {[
                    ["Demand", item.demand_evidence_strength],
                    ["Reach", item.distribution_feasibility],
                    ["Code reuse", item.existing_code_reuse_pct],
                  ].map(([name, n]) => (
                    <div key={name}>
                      <dt>{name}</dt>
                      <dd>
                        {n}
                        <span className="pv-path-bar" aria-hidden="true">
                          <i style={{ scale: Number(n) / 100 + " 1" }} />
                        </span>
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              <button
                className="pv-link"
                onClick={() => open({ mode: "details", path: item.path })}
                aria-label={"Pass and stop criteria for " + plan.title}
              >
                Criteria <ChevronRight size={15} />
              </button>
            </article>
          );
        })}
      </div>
      <Discovery days={14} />
    </section>
  );
}

function Evidence({ e }: { e: PivotSnapshot }) {
  const { go } = useApp();
  const [all, showAll] = useState(false);
  const [quote, setQuote] = useState(0);
  const feedback = e.workarounds;
  const active = quote % Math.max(1, feedback.length);
  return (
    <div className="pv-evidence">
      <section className="ps-box pv-table">
        <div className="ps-split">
          <h2>Month 3 retention</h2>
          <span className="pv-meta">Median {number(e.medianM3, true)}</span>
        </div>
        {e.cohorts.length ? (
          <table>
            <thead>
              <tr>
                <th>Segment</th>
                <th>Retained</th>
                <th>Rate</th>
              </tr>
            </thead>
            <tbody>
              {e.cohorts.slice(0, all ? undefined : 4).map((c, index) => {
                const strong = e.medianM3 != null && e.medianM3 > 0 && c.m3 >= 2 * e.medianM3;
                return (
                  <tr key={c.segment + index}>
                    <td>
                      {c.segment.replaceAll("_", " ")}
                      {strong && (
                        <small className="pv-signal">{(c.m3 / e.medianM3!).toFixed(1)}× median</small>
                      )}
                    </td>
                    <td>
                      {count.format(c.retained)} / {count.format(c.accounts)}
                    </td>
                    <td>
                      <div className="pv-cohort">
                        <span aria-hidden="true">
                          <i data-strong={strong} style={{ scale: c.m3 / 100 + " 1" }} />
                        </span>
                        {number(c.m3, true)}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <p>Segment comparisons need accounts with at least 60 days of history.</p>
        )}
        {e.cohorts.length > 4 && (
          <button className="pv-link" aria-expanded={all} onClick={() => showAll(!all)}>
            {all ? "Show top four" : "Show all " + e.cohorts.length + " segments"}
          </button>
        )}
      </section>
      <section className="ps-box pv-quotes">
        <div className="ps-split">
          <h2>Customer workarounds</h2>
          <span className="pv-meta">{e.source === "demo" ? "Sample feedback" : "Last 90 days"}</span>
        </div>
        {e.workarounds.length ? (
          <div className="pv-reader">
            <blockquote aria-live="polite">“{answerText(feedback[active]!.text)}”</blockquote>
            <div className="ps-split">
              {feedback.length > 1 && (
                <div className="ps-line">
                  <button
                    className="icon-btn"
                    aria-label="Previous workaround"
                    onClick={() => setQuote((active + feedback.length - 1) % feedback.length)}
                  >
                    <ArrowLeft />
                  </button>
                  <small>
                    {active + 1} of {feedback.length}
                  </small>
                  <button
                    className="icon-btn"
                    aria-label="Next workaround"
                    onClick={() => setQuote((active + 1) % feedback.length)}
                  >
                    <ArrowRight />
                  </button>
                </div>
              )}
              <CopyButton label="Copy workaround" text={answerText(feedback[active]!.text)} />
            </div>
          </div>
        ) : (
          <p>No recent feedback mentions exports, spreadsheets or manual workarounds.</p>
        )}
        <div className="pv-matches">
          {e.intersections.length ? (
            e.intersections.map((item) => (
              <button
                className="pv-link"
                key={item.id}
                onClick={() => go("/radar", { opportunityId: item.id })}
              >
                {item.title} · {number(item.similarity * 100, true)} match <ArrowUpRight size={15} />
              </button>
            ))
          ) : (
            <span className="pv-meta">No closely related ideas found in Idea Radar.</span>
          )}
        </div>
      </section>
    </div>
  );
}

export function Pivot() {
  const { params, setParams, go } = useApp();
  const { writable, reason } = usePlanningAccess();
  const [creating, setCreating] = useState(false);
  const [action, setAction] = useState<ReviewAction | null>(null);
  const selected = params.get("analysisId");
  const surface = params.get("surfaceId");
  const search = new URLSearchParams();
  if (selected) search.set("analysis_id", selected);
  if (surface) search.set("surface_id", surface);
  const query = useData<ReviewList>("/v1/pivot/analyses" + (search.size ? "?" + search : ""));
  const { items = [], surfaces = [] } = query.data ?? {};
  const row = selected ? items.find((item) => item.id === selected) : items[0];
  const names = byName(surfaces);
  const canCreate = writable && surfaces.length > 0;
  useShortcuts({ n: () => setCreating(true) }, canCreate && !creating && !action);
  function saved(item: PivotAnalysis) {
    setAction(null);
    setCreating(false);
    if (row?.id === item.id) query.reload();
    else setParams({ analysisId: item.id, surfaceId: null });
  }
  return (
    <section className="ps ps-page pv">
      <Head title="Pivot Studio">
        {items.length > 1 && (
          <Select
            label="Review history"
            value={row?.id ?? ""}
            items={Object.fromEntries(
              items.map((item) => [
                item.id,
                (names[item.surface_id ?? ""] ?? item.title) +
                  " · " +
                  date(item.created_at, true) +
                  " · " +
                  states[item.status] +
                  " · " +
                  diagnoses[item.traction_diagnosis],
              ]),
            )}
            change={(analysisId) => setParams({ analysisId })}
          />
        )}
        {row && (
          <button
            className="icon-btn"
            aria-label="Refresh analysis"
            disabled={query.refreshing}
            onClick={query.reload}
          >
            <RefreshCw size={16} />
          </button>
        )}
        {query.data && (
          <button
            className="btn primary"
            aria-label="New analysis"
            disabled={!canCreate}
            title={reason ?? (!surfaces.length ? "Add a surface first" : undefined)}
            onClick={() => setCreating(true)}
          >
            <Plus />
            <span>
              New<span className="pv-new-label"> analysis</span>
            </span>
          </button>
        )}
      </Head>
      {query.loading && !query.data ? (
        <div className="pv-skeleton" aria-label="Loading pivot analysis" aria-busy="true">
          <div className="ps-box" />
          <div className="ps-box" />
          <div className="ps-box" />
        </div>
      ) : (
        <Load query={query}>
          {!row ? (
            <Guidance
              helper="bloom"
              title={
                selected
                  ? "This review is unavailable"
                  : surfaces.length
                    ? "Find out why growth slowed"
                    : "Start with a product surface"
              }
              description={
                selected
                  ? "Return to your workspace’s recent analyses."
                  : !surfaces.length
                    ? "Add the part of the product you want to study, then collect signups, activation and retention."
                    : reason
                      ? "An owner or product lead can run the first analysis."
                      : "Choose a surface to compare reach, activation, retention and acquisition costs."
              }
              action={
                selected || surface ? (
                  <button className="btn" onClick={() => setParams({ analysisId: null, surfaceId: null })}>
                    All reviews
                  </button>
                ) : !writable ? undefined : !surfaces.length ? (
                  <button className="btn primary" onClick={() => go("/sources", { setup: "surface" })}>
                    Add a surface
                  </button>
                ) : (
                  <button className="btn primary" onClick={() => setCreating(true)}>
                    Analyze a surface
                  </button>
                )
              }
            />
          ) : (
            <>
              <div className="ps-split pv-header">
                <div className="pv-scope">
                  <strong>{row.title}</strong>
                  <span>{states[row.status]}</span>
                  {reason && <span>{reason}</span>}
                </div>
                <BuildVsDistSplitBar
                  compact
                  product={
                    row.product_weight_pct ??
                    computeBuildVsDistributionSplit({ category: "plg" }).productWeightPct
                  }
                  rationaleTooltip={
                    row.blueprint_id
                      ? "Effort split from the linked launch plan."
                      : "Starting estimate for a product-led launch. Plan distribution to adjust the category."
                  }
                />
              </div>
              <div className="pv-top">
                <Diagnosis key={row.id} row={row} writable={writable} />
                <Timer key={"test-" + row.id} row={row} open={setAction} writable={writable} />
              </div>
              <Comparison key={row.id} row={row} open={setAction} />
              <Evidence key={"e" + row.id} e={row.hidden_pull_evidence_json} />
              <details className="pv-details">
                <summary>
                  <ChevronDown size={16} />
                  How we measured this
                </summary>
                <p>
                  Month 3 counts accounts active again on day 60. A highlighted segment retained at least
                  twice the workspace median across eligible segments. Idea Radar looks for similar language
                  in the product description and specifications.
                </p>
                <p>
                  {row.hidden_pull_evidence_json.source === "demo"
                    ? "This historical pilot uses demonstration data. A new analysis reads your current workspace."
                    : "The snapshot covers the preceding 90 days. Visit and signup rates use the latest week."}
                </p>
                <p>{answerText(row.hidden_pull_evidence_json.directive.stopDoingImmediately)}</p>
                <Measurements e={row.hidden_pull_evidence_json} />
              </details>
            </>
          )}
        </Load>
      )}
      {creating && (
        <NewReview
          surfaces={surfaces}
          initial={surface ?? row?.surface_id}
          close={() => setCreating(false)}
          saved={saved}
        />
      )}
      {action && row && (
        <TestEditor
          key={action.mode}
          row={row}
          action={action}
          change={setAction}
          writable={writable}
          close={() => setAction(null)}
          saved={saved}
        />
      )}
    </section>
  );
}
