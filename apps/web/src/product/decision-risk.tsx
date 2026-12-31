"use client";

import {
  ChartNoAxesCombined,
  ChevronDown,
  CircleDashed,
  Coins,
  Fingerprint,
  FlaskConical,
  Gauge,
  Goal,
  Heart,
  type LucideIcon,
  MousePointerClick,
  ShieldAlert,
  SignalHigh,
  SignalLow,
  SignalMedium,
  TriangleAlert,
  UserMinus,
  Wrench,
} from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { money, num } from "../shared";
import { Open, Recommendation } from "./answer-controls";
import { answerText } from "./answer-text";
import { stepReading } from "./step-reading";
import { array, Detail, human, rec, type Row, str } from "./ui";
import "./decision-risk.css";

type Reading = {
  key: string;
  label: string;
  icon: LucideIcon;
  value: ReactNode;
  detail: ReactNode;
};

function Readings({ label, rows }: { label: string; rows: Reading[] }) {
  const id = useId();
  const [selected, choose] = useState<string | null>(null);
  const current = selected ?? rows[0]?.key;
  if (!rows.length) return null;
  return (
    <div
      className="ps-decision-readings"
      role="group"
      aria-label={label}
      onKeyDown={(event) =>
        stepReading(
          event,
          event.key === "ArrowRight" || event.key === "ArrowLeft" ? "horizontal" : "vertical",
          (index) => choose(rows[index]!.key),
        )
      }
    >
      {rows.map(({ key, label, icon: Icon, value, detail }) => {
        const open = current === key;
        const panel = id + "-" + key;
        return (
          <div key={key} data-open={open}>
            <button
              type="button"
              aria-expanded={open}
              aria-pressed={open}
              aria-controls={panel}
              onClick={() => choose(open ? "" : key)}
            >
              <Icon size={17} aria-hidden />
              <span>{label}</span>
              <span className="ps-decision-value">{value}</span>
              <ChevronDown size={15} aria-hidden />
            </button>
            <div id={panel} className="ps-decision-detail" hidden={!open}>
              {detail}
            </div>
          </div>
        );
      })}
    </div>
  );
}

const riskTitles: Record<string, string> = {
  KILL: "Stop this work and revisit the need",
  PAUSE_FOR_DISCOVERY: "Test demand before committing",
  RE_SCOPE: "Narrow the work to one customer problem",
  PROCEED_WITH_GUARDRAILS: "Start with a limited rollout",
};
const riskGuide: Record<string, [LucideIcon, string, string]> = {
  value: [Goal, "Do people need it?", "Ask a buyer to show their workaround and what it costs."],
  usability: [
    MousePointerClick,
    "Can people finish the task?",
    "Watch a new user try it unaided. Note the first pause.",
  ],
  feasibility: [
    Wrench,
    "Can we deliver it reliably?",
    "Reproduce the hardest case, then repeat it with a known good input.",
  ],
  viability: [
    Coins,
    "Will it pay for itself?",
    "Check whether revenue covers delivery and support at peak usage.",
  ],
};
const riskOrder = ["high", "unvalidated", "medium", "low"];
const severity: Record<string, LucideIcon> = { high: SignalHigh, medium: SignalMedium, low: SignalLow };

export function Risks({ p, issue }: { p: Row; issue?: Row }) {
  const risks = Object.entries(rec(p.risks))
    .map(([name, value]) => ({
      name,
      level: str(rec(value).level, "unvalidated"),
      rationale: answerText(rec(value).rationale),
    }))
    .sort((a, b) => riskOrder.indexOf(a.level) - riskOrder.indexOf(b.level));
  const common = risks.length > 1 && risks.every((r) => r.rationale === risks[0]?.rationale);
  const tradeoff = rec(p.opportunityCost);
  const id = str(p.betId);
  const test = answerText(p.cheapestFalsificationTest);
  return (
    <>
      <Recommendation
        marker={TriangleAlert}
        title={riskTitles[str(p.verdict)] || "Review the biggest risk first"}
        subject={p.subjectTitle}
      >
        {common && risks[0]?.rationale && <p>{risks[0].rationale}</p>}
      </Recommendation>
      <Readings
        label="Explore product risks"
        rows={risks.map(({ name, level, rationale }, index) => {
          const [icon, question, suggestion]: [LucideIcon, string, string] = riskGuide[name] ?? [
            ShieldAlert,
            "",
            test,
          ];
          const Level = severity[level] ?? CircleDashed;
          const check = !common && index === 0 && test ? test : suggestion;
          return {
            key: name,
            label: human(answerText(name)),
            icon,
            value: (
              <span data-level={level}>
                <Level size={17} aria-hidden />
                {level === "unvalidated" ? "Untested" : human(answerText(level)) + " risk"}
              </span>
            ),
            detail: (
              <>
                {question && <strong>{question}</strong>}
                {!common && rationale && rationale !== check && <p>{rationale}</p>}
                {check && (
                  <p>
                    <b>
                      <FlaskConical size={14} aria-hidden /> First test
                    </b>{" "}
                    {check}
                  </p>
                )}
              </>
            ),
          };
        })}
      />
      <div className="ps-line">
        {id && (
          <Open href={"/bets?drawer=bet:" + encodeURIComponent(id) + "&tab=risks"}>Review bet risks</Open>
        )}
        {issue && (
          <Open href={str(issue.sourceUri)} secondary={!!id}>
            Open issue
          </Open>
        )}
        {!id && !issue && <Open href="/signals">Find customer reports</Open>}
      </div>
      {(!!p.premortem6m || !!p.opportunityCost) && (
        <div className="ps-answer-more">
          <Detail heading="What could go wrong?">
            {answerText(p.premortem6m) && <p>{answerText(p.premortem6m)}</p>}
            {answerText(tradeoff.displacedWork) && (
              <p>
                Work this could delay · <strong>{answerText(tradeoff.displacedWork)}</strong>
                {tradeoff.arrAtRiskUsd != null && (
                  <> · {money(Number(tradeoff.arrAtRiskUsd))} in annual revenue at risk</>
                )}
              </p>
            )}
          </Detail>
        </div>
      )}
    </>
  );
}

const responses: Record<string, string> = {
  ignore_feature_envy: "Hold off on matching this feature",
  fast_follow_parity: "Check which feature buyers expect",
  asymmetric_counter: "Find a different way to win these customers",
  leapfrog_differentiate: "Test a solution that goes further",
};
const barriers: Record<string, string> = {
  none: "Competitors could copy this easily.",
  economies_of_scale: "A larger customer base can bring down the cost per account.",
  regulatory_or_platform_lock: "Rules or platform restrictions could slow down a copy.",
  supply_side_cost_advantage: "A cost advantage could make a competing offer hard to sustain.",
  demand_side_captivity: "Existing customers may find it costly to switch.",
};

export function Competition({ p, diff }: { p: Row; diff?: Row }) {
  const event = str(p.diffEventId);
  const href = event
    ? "/competitors?tab=diffs&diff=" + encodeURIComponent(event)
    : str(diff?.sourceUri, "/competitors");
  const linked =
    diff?.verificationStatus === "verified" && (!event || diff.sourceUri === href)
      ? array(diff.authoritativeNumbers)
          .map(rec)
          .find((n) => n.label === "linked_churn" && n.unit === "count")
      : undefined;
  const churn = p.churnMentions90d ?? linked?.value;
  const exposure = typeof p.exposedArrUsd === "number" ? money(p.exposedArrUsd) : null;
  const ratings: [string, string, LucideIcon, string][] = [
    [
      "delightScore",
      "Customer appeal",
      Heart,
      "Ask a buyer which part of this change would make them switch.",
    ],
    [
      "hardToCopyScore",
      "Hard to copy",
      Fingerprint,
      barriers[str(p.greenwaldBarrier)] ?? "What would another team need to reproduce this?",
    ],
    [
      "marginEnhancingScore",
      "Margin benefit",
      Coins,
      "Compare the price customers would pay with the cost of serving them.",
    ],
  ];
  const rows: Reading[] = [];
  for (const [key, label, icon, detail] of ratings) {
    const score = p[key];
    if (typeof score !== "number" || !(score >= 0 && score <= 5)) continue;
    rows.push({
      key,
      label,
      icon,
      detail,
      value: (
        <>
          <span className="ps-decision-rating" aria-hidden>
            {[0, 1, 2, 3, 4].map((i) => (
              <i key={i} data-filled={i < score} />
            ))}
          </span>
          {num(score)} / 5
        </>
      ),
    });
  }
  const scored = rows.length > 0;
  if (!scored) {
    if (exposure)
      rows.push({
        key: "exposure",
        label: "Annual revenue exposed",
        icon: ShieldAlert,
        value: exposure,
        detail:
          p.exposedArrUsd === 0
            ? "No annual revenue is linked to this change. Check whether any open deals depend on the feature."
            : "Check which accounts actually left before counting this exposure as lost revenue.",
      });
    if (typeof churn === "number")
      rows.push({
        key: "churn",
        label: "Linked churn events",
        icon: UserMinus,
        value: num(churn),
        detail:
          churn === 0
            ? "No cancellations are linked to the change. Check renewal conversations for early concerns."
            : "Look for the change in cancellation notes. Timing alone cannot explain why customers left.",
      });
    if (typeof p.threatScore === "number")
      rows.push({
        key: "threat",
        label: "Threat score",
        icon: Gauge,
        value: num(p.threatScore) + " / 100",
        detail:
          "Use this score to prioritize reviews. Check lost deals for a buyer who named the competing feature.",
      });
  }
  return (
    <>
      <Recommendation
        marker={ChartNoAxesCombined}
        title={responses[str(p.disposition)] ?? "Review the competitive threat"}
        subject={p.subjectTitle ?? p.competitorMoveSummary}
      >
        {p.disposition !== "ignore_feature_envy" && answerText(p.recommendedCounterAction) && (
          <p>{answerText(p.recommendedCounterAction)}</p>
        )}
      </Recommendation>
      <Readings label={scored ? "Competitive advantage" : "Competitive exposure"} rows={rows} />
      {scored && (
        <div className="ps-decision-impact">
          {exposure && (
            <span>
              <ShieldAlert size={15} aria-hidden /> <strong>{exposure}</strong> exposed annually
            </span>
          )}
          {typeof churn === "number" && (
            <span>
              <UserMinus size={15} aria-hidden /> <strong>{num(churn)}</strong> churn mentions in 90 days
            </span>
          )}
        </div>
      )}
      <div className="ps-line">
        <Open href={href}>{event || diff ? "Review the change" : "Compare competitors"}</Open>
      </div>
    </>
  );
}
