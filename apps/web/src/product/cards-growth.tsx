"use client";

import { useId, useState, useRef, useEffect } from "react";
import {
  CircleCheck,
  UserRoundPlus,
  Repeat2,
  ChartNoAxesCombined,
  FileStack,
  FlaskConical,
  MessagesSquare,
  Minus,
  Pause,
  Plus,
  Rocket,
  Signpost,
  Target,
  UsersRound,
  Wallet,
  Wrench,
} from "lucide-react";
import { api, useApp } from "../shared";
import { Comparison, Open, Recommendation } from "./answer-controls";
import { answerText } from "./answer-text";
import { BuildVsDistSplitBar } from "./distribution-split";
import { activationGoal } from "./launch-guidance";
import { GrowthHandoff } from "./playbook";
import { stepReading } from "./step-reading";
import { array, CopyButton, Detail, human, type Row, rec, str, useTask } from "./ui";
import "./cards-growth.css";

const amount = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 2,
});
const qty = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
function metric(v: unknown, unit = "") {
  if (typeof v !== "number" || !Number.isFinite(v)) return "—";
  return unit === "$" ? amount.format(v) : qty.format(v) + unit;
}

const potential: Record<string, string> = {
  venture_scale_unicorn: "Room to grow into a large market",
  profitable_cash_cow: "Potential for steady profits in a smaller market",
  indie_trap_capped: "Limited room for growth at the current price and market size",
};

const buyerApproaches = [
  {
    label: "Paid help",
    icon: Wallet,
    questions: [
      "What happened the last time you paid to solve this?",
      "How much did it cost, and who approved the expense?",
      "Which alternatives did you consider, and why did you choose this one?",
    ],
    tip: "Listen for an actual purchase, who signed off and when they’ll decide again.",
  },
  {
    label: "Manual fix",
    icon: Wrench,
    questions: [
      "Can you walk me through the last time you did this by hand?",
      "Which step took the longest, and how often do you repeat it?",
      "What have you tried to make that step faster?",
    ],
    tip: "Multiply time per task by how often they repeat it to estimate the hours at stake.",
  },
  {
    label: "No fix",
    icon: Pause,
    questions: [
      "When did this last happen?",
      "What happened when you left it unresolved?",
      "What took priority instead?",
    ],
    tip: "Listen for a missed deadline, lost sale or other real cost of leaving the problem alone.",
  },
];

function BuyerQuestions({ name }: { name: string }) {
  const [approach, select] = useState<(typeof buyerApproaches)[number]>();
  const questions = approach?.questions ?? [
    "Can you show me the last time this problem came up?",
    "How did you solve it, and what did that cost?",
    "What else have you tried, and why did you stop?",
  ];
  return (
    <>
      <div className="ps-split">
        <strong>What does the buyer do today?</strong>
        <CopyButton label="Copy interview questions" text={[name, ...questions].join("\n")} />
      </div>
      <div role="group" aria-label="Current approach" className="ps-experiment-options ps-buyer-options">
        {buyerApproaches.map((option) => {
          const Icon = option.icon;
          return (
            <button
              type="button"
              key={option.label}
              aria-pressed={approach === option}
              onClick={() => select(approach === option ? undefined : option)}
            >
              <Icon size={16} aria-hidden />
              {option.label}
            </button>
          );
        })}
      </div>
      <ol className="ps-answer-list" aria-label="Questions for a buyer" aria-live="polite" aria-atomic="true">
        {questions.map((q) => (
          <li key={q}>{q}</li>
        ))}
      </ol>
      <p>{approach?.tip ?? "Choose how they handle the problem to tailor these questions."}</p>
    </>
  );
}

export function UnicornOpportunityCard({ p, sources }: { p: Row; sources: Row[] }) {
  const guideId = useId();
  const [interview, showInterview] = useState(false);
  const guide = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!interview || !guide.current) return;
    // Keep the new questions and their copy action in view on a short phone.
    guide.current.scrollIntoView({
      block: "nearest",
      behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    });
  }, [interview]);
  const reasons = array(p.reasons)
    .map((v) => answerText(v))
    .filter(Boolean);
  const reports = Number(p.pain);
  const domains = Number(p.domains);
  const name = answerText(p.subjectTitle);
  const quote = sources.find(
    (s) =>
      s.sourceKind === "market_opportunity" && s.epistemicClass === "observed_fact" && answerText(s.excerpt),
  );
  const id = str(p.opportunityId);
  const shortfall = Math.max(0, 5 - reports);
  const pass = !!p.passed && !!id;
  const priority = pass
    ? "Test whether buyers would switch"
    : !id
      ? "Find the first buyer before building"
      : shortfall
        ? "Find " + shortfall + " more independent " + (shortfall === 1 ? "report" : "reports")
        : domains < 2
          ? "Check a second source"
          : "Hold off on building this idea";
  const remaining = reasons.filter((s) => !/^Found \d+ independent sources\./i.test(s));
  return (
    <>
      <Recommendation
        marker={FlaskConical}
        subject={pass && name ? priority : name}
        title={pass && name ? name : priority}
      >
        {pass ? (
          <p>{answerText(p.wedge)}</p>
        ) : (
          <p>
            {shortfall || domains < 2
              ? "Look for five separate accounts of the same problem across at least two sites."
              : remaining[0] || "Identify the buyer, their current expense and a reason to switch."}
          </p>
        )}
      </Recommendation>
      {quote && (
        <blockquote className="ps-customer-line" dir="auto">
          {answerText(quote.excerpt)}
        </blockquote>
      )}
      <div className="ps-growth-support">
        <span>
          <FileStack size={15} aria-hidden />
          <span>
            {p.synthetic ? "Demo · " : ""}
            {metric(p.pain)} independent {reports === 1 ? "report" : "reports"} across {metric(p.domains)}{" "}
            {domains === 1 ? "site" : "sites"}
          </span>
        </span>
        {pass && answerText(p.budget) && (
          <p>
            <Wallet size={15} aria-hidden />
            <span>
              <strong>Current spend</strong> {answerText(p.budget)}
            </span>
          </p>
        )}
      </div>
      <div className="ps-line">
        <button
          type="button"
          className={pass ? "btn primary" : "btn"}
          aria-expanded={interview}
          aria-controls={guideId}
          onClick={() => showInterview(!interview)}
        >
          <MessagesSquare size={15} aria-hidden />
          {interview ? "Close interview guide" : "Test with a buyer"}
        </button>
        <Open href={str(p.href, "/radar")} secondary={pass}>
          {pass ? "Open idea" : id ? "Review gaps" : "Open Idea Radar"}
        </Open>
      </div>
      <div className="ps-interview" id={guideId} ref={guide} hidden={!interview}>
        <BuyerQuestions name={name} />
      </div>
      <div className="ps-answer-more">
        <Detail heading={pass ? "Timing and growth potential" : "What would change this decision?"}>
          {remaining.length > 0 && (
            <ul className="ps-answer-list">
              {remaining.map((r) => (
                <li key={r}>{r}</li>
              ))}
            </ul>
          )}
          {!pass && id && answerText(p.wedge) && (
            <p>
              <strong>Proposed change</strong> {answerText(p.wedge)}
            </p>
          )}
          {!pass && id && answerText(p.budget) && (
            <p>
              <strong>Budget</strong> {answerText(p.budget)}
            </p>
          )}
          {id && answerText(p.whyNow) && (
            <p>
              <strong>Why now</strong> {answerText(p.whyNow)}
            </p>
          )}
          {id && p.power != null && (
            <p>
              <strong>Advantage</strong> {human(answerText(p.power))}
            </p>
          )}
          {id && <p>{potential[str(p.ceilingDiagnosis)]}</p>}
          {id && (
            <Comparison
              max={100}
              items={[
                ["Market potential", Number(p.ceiling), metric(p.ceiling, " / 100")],
                ["Reaching buyers", Number(p.distribution), metric(p.distribution, " / 100")],
                ["Risk of a generic idea", Number(p.score), metric(p.score, " / 100")],
              ]}
            />
          )}
          {id && typeof p.productWeightPct === "number" && (
            <div>
              <small>Suggested split of effort</small>
              <BuildVsDistSplitBar product={p.productWeightPct} compact />
            </div>
          )}
          {pass && (
            <div>
              <Open secondary href={"/launch?new=market_opportunity&targetId=" + encodeURIComponent(id)}>
                Plan launch
              </Open>
            </div>
          )}
        </Detail>
      </div>
    </>
  );
}

const launchPriority: Record<string, string> = {
  landing_copy: "Help more visitors sign up",
  onboarding_activation: "Fix onboarding before increasing spend",
  paywall_pricing: "Test when you ask people to pay",
  core_retention: "Find out why customers leave in month one",
  distribution_bottleneck: "Reach more people like the customers who stay",
  balanced_scaling: "Watch conversion as traffic grows",
  pre_launch: "Run a small launch test first",
};

function ActivationTarget({ signups, activated }: { signups: number; activated: number }) {
  const [target, setTarget] = useState(20);
  const slider = useId();
  const goal = activationGoal(signups, activated, target);
  if (!goal) return null;
  const rate = (activated / signups) * 100;
  return (
    <div className="ps-activation">
      <div className="ps-activation-now">
        <strong>{metric(rate, "%")}</strong>
        <p>
          <b>
            {metric(activated)} of {metric(signups)} {goal.label}
          </b>{" "}
          reached their first success in the last 7 days.
        </p>
      </div>
      <div className="ps-goal-settings">
        <label htmlFor={slider}>
          <Target size={15} aria-hidden />
          Activation goal
        </label>
        <div className="ps-goal-stepper">
          <button
            type="button"
            className="icon-btn"
            aria-label="Decrease activation goal"
            disabled={target === 1}
            onClick={() => setTarget(target - 1)}
          >
            <Minus aria-hidden />
          </button>
          <strong>{target}%</strong>
          <button
            type="button"
            className="icon-btn"
            aria-label="Increase activation goal"
            disabled={target === 100}
            onClick={() => setTarget(target + 1)}
          >
            <Plus aria-hidden />
          </button>
        </div>
      </div>
      <div className="ps-goal-control">
        <span aria-hidden className="ps-goal-rail">
          <i style={{ width: Math.min(rate, 100) + "%" }} />
          {!!goal.gap && <b style={{ insetInlineStart: rate + "%", width: target - rate + "%" }} />}
        </span>
        <input
          id={slider}
          type="range"
          min={1}
          max={100}
          step={1}
          value={target}
          aria-valuetext={target + "%"}
          onChange={(e) => setTarget(+e.currentTarget.value)}
        />
      </div>
      <output htmlFor={slider} aria-live="polite" aria-atomic="true">
        {goal.gap ? (
          <>
            <i aria-hidden />
            <span>
              <strong>{metric(goal.gap)} more</strong> to reach {metric(goal.needed)}{" "}
              {goal.needed === 1 ? "activation" : "activations"}.
            </span>
          </>
        ) : (
          <>
            <CircleCheck size={16} aria-hidden />
            You’ve met this goal over the last 7 days.
          </>
        )}
      </output>
    </div>
  );
}

export function GtmLaunchBlueprintCard({ p }: { p: Row }) {
  const { session } = useApp();
  const [saved, setSaved] = useState("");
  const task = useTask();
  const id = str(p.blueprintId) || saved;
  const editable = !session.read_only && ["owner", "product_lead"].includes(session.role);
  const canSave = !id && editable && p.inputs != null;
  const observed = p.observedSignups != null;
  const title =
    launchPriority[str(p.stage)] ?? launchPriority[str(p.verdict)] ?? "Choose the next launch experiment";
  return (
    <>
      <Recommendation marker={Rocket} title={title} subject={p.subjectTitle}>
        <p>{answerText(p.next)}</p>
      </Recommendation>
      {p.stage === "onboarding_activation" &&
      typeof p.observedSignups === "number" &&
      p.observedSignups > 0 &&
      typeof p.observedActivated === "number" ? (
        <ActivationTarget signups={p.observedSignups} activated={p.observedActivated} />
      ) : (
        observed && (
          <div className="ps-stack tight">
            <p className="ps-growth-fact">
              <UsersRound size={15} aria-hidden />
              <span>
                <strong>
                  {metric(p.observedSignups)} {p.observedSignups === 1 ? "signup" : "signups"}
                </strong>{" "}
                in the last 7 days
              </span>
            </p>
            <Comparison
              max={100}
              items={[
                [
                  "Reached first success",
                  typeof p.activation === "number" ? p.activation : NaN,
                  metric(p.activation, "%"),
                ],
                [
                  "Returned after 30 days",
                  typeof p.retention === "number" ? p.retention : NaN,
                  metric(p.retention, "%"),
                ],
              ]}
            />
          </div>
        )
      )}
      {!observed && answerText(p.motion) && (
        <p className="ps-growth-fact">
          <Wallet size={15} aria-hidden />
          <span>
            <strong>{answerText(p.motion)}</strong> · {metric(p.budget, "$")} planned per month
          </span>
        </p>
      )}
      <div className="ps-line">
        {canSave && (
          <button
            type="button"
            disabled={task.busy}
            className="btn primary"
            onClick={() =>
              void task.run(async () => {
                const result = await api<{ id: string }>("/v1/gtm/blueprints", rec(p.inputs));
                setSaved(result.id);
              }, "Launch plan saved")
            }
          >
            {task.busy ? "Saving…" : "Save launch plan"}
          </button>
        )}
        <Open
          secondary={canSave}
          href={id ? "/launch?blueprintId=" + encodeURIComponent(id) : str(p.href, "/launch")}
        >
          {id ? "Open launch" : p.inputs ? "Edit assumptions" : "Choose a launch target"}
        </Open>
        {id && <GrowthHandoff id={id} />}
      </div>
      {task.error && (
        <p className="ps-critical" role="alert">
          {answerText(task.error)} Check your launch settings and try again.
        </p>
      )}
      <div className="ps-answer-more">
        <Detail heading="Budget and acquisition costs">
          {observed && (
            <p>
              <strong>{answerText(p.motion)}</strong> · {metric(p.budget, "$")} planned per month
            </p>
          )}
          {observed && (p.observedCac != null || p.observedPayback != null) && (
            <p>
              Observed {metric(p.observedCac, "$")} per customer · {metric(p.observedPayback, " months")} to
              earn it back
            </p>
          )}
          <p>
            {p.scenario ? "Scenario" : "Plan"} · {metric(p.price, "$")} per account · {metric(p.margin, "%")}{" "}
            margin
          </p>
          {p.clips != null && (
            <p>
              With {metric(p.clips)} clips per day, the plan estimates {metric(p.cac, "$")} per customer and{" "}
              {metric(p.payback, " months")} to earn it back.
            </p>
          )}
          {typeof p.productWeightPct === "number" && (
            <BuildVsDistSplitBar product={p.productWeightPct} compact />
          )}
        </Detail>
        {!!array(p.ops).length && (
          <Detail heading="Creator checks before launch">
            <ol className="ps-answer-list">
              {array(p.ops).map((v, i) => (
                <li key={i}>{answerText(v)}</li>
              ))}
            </ol>
          </Detail>
        )}
      </div>
    </>
  );
}

const tractionPriority: Record<string, string> = {
  broken_usability: "Fix the first session before changing audiences",
  hidden_pmf_zero_distribution: "Reach more buyers like the ones who stay",
  viability_margin_bleed: "Fix the cost of serving each customer",
  incumbent_squeezed: "Solve the task competitors still leave to users",
  no_pmf_value: "Find a group with a stronger reason to return",
};
const testNames: Record<string, string> = {
  wedge_workflow_pivot: "Workflow",
  icp_pivot: "Audience",
  pricing_distribution_pivot: "Pricing and reach",
};

export function TractionCard({ p }: { p: Row }) {
  const paths = array(p.paths).map(rec);
  const [path, select] = useState(str(p.recommendedPath));
  const test = paths.find((opt) => opt.path === path) ?? paths[0];
  return (
    <>
      <Recommendation
        marker={Signpost}
        title={tractionPriority[str(p.diagnosis)] ?? "Test one change before committing"}
        subject={p.subjectTitle}
      >
        {(p.signups != null || p.retention != null || p.margin != null) && (
          <dl className="ps-impact ps-impact-panel ps-traction-impact">
            {p.signups != null && (
              <div>
                <dt>
                  <UserRoundPlus aria-hidden size={15} />
                  Weekly signups
                </dt>
                <dd>{metric(p.signups)}</dd>
              </div>
            )}
            {p.retention != null && (
              <div>
                <dt>
                  <Repeat2 aria-hidden size={15} />
                  3-month retention
                </dt>
                <dd>{metric(p.retention, "%")}</dd>
              </div>
            )}
            {p.margin != null && (
              <div>
                <dt>
                  <ChartNoAxesCombined aria-hidden size={15} />
                  AI margin
                </dt>
                <dd>{metric(p.margin, "%")}</dd>
              </div>
            )}
          </dl>
        )}
        {!p.live && <small>Based on the saved analysis</small>}
      </Recommendation>
      {test && (
        <>
          <div
            role="group"
            className="ps-experiment-options"
            aria-label="Compare experiments"
            onKeyDown={(event) =>
              stepReading(event, "horizontal", (index) => select(str(paths[index]?.path)))
            }
          >
            {paths.map((opt) => (
              <button
                key={str(opt.path)}
                type="button"
                aria-pressed={test === opt}
                onClick={() => select(str(opt.path))}
              >
                {testNames[str(opt.path)] || human(answerText(opt.path))}
              </button>
            ))}
          </div>
          <div className="ps-experiment" aria-live="polite" aria-atomic="true">
            <strong className="ps-traction-test">
              <FlaskConical aria-hidden size={15} />
              {test.path === p.recommendedPath ? "Try this first" : "Alternative test"}
            </strong>
            <p>{answerText(test.method)}</p>
            <dl>
              <div>
                <dt>Target</dt>
                <dd>{answerText(test.pass)}</dd>
              </div>
              <div>
                <dt>Stop rule</dt>
                <dd>{answerText(test.kill)}</dd>
              </div>
            </dl>
          </div>
        </>
      )}
      <div className="ps-line">
        <Open href={str(p.href, "/pivot")}>Open pivot tests</Open>
      </div>
    </>
  );
}
