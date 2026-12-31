"use client";

import { BellRing, ChevronDown, CircleCheck, CircleDashed, ClipboardCheck } from "lucide-react";
import { useId, useState } from "react";
import { num } from "../shared";
import { Open, Recommendation } from "./answer-controls";
import { answerText } from "./answer-text";
import { array, CopyButton, Detail, human, rec, type Row, str } from "./ui";
import "./decision-release.css";

export function verifiedNumber(source: Row | undefined, label: string, unit: string) {
  if (source?.verificationStatus !== "verified") return;
  const fact = array(source.authoritativeNumbers)
    .map(rec)
    .find((value) => value.label === label && value.unit === unit);
  if (typeof fact?.value === "number" && Number.isFinite(fact.value)) return fact.value;
}

const testMethods: Record<string, string> = {
  unit_test: "Unit test",
  playwright_e2e: "Browser test",
  clickhouse_metric: "Release metric",
  llm_eval_gate: "Model evaluation",
};
export function Specification({
  p,
  issue,
  guardrail,
  volt,
}: {
  p: Row;
  issue?: Row;
  guardrail?: Row;
  volt: boolean;
}) {
  const tests = array(p.acceptanceEvals).map(rec);
  if (volt) {
    const metric = tests.findIndex((test) => test.verificationMethod === "clickhouse_metric");
    if (metric > 0) tests.unshift(...tests.splice(metric, 1));
  }
  const signals = verifiedNumber(guardrail, "guardrail_signals", "count");
  const id = useId();
  const [expanded, expand] = useState(0);
  const [checks, setChecks] = useState<number[]>([]);
  const brief = answerText(p.markdownPreview).replace(/^- EVAL-\d+ · /gm, "- ");
  const matched = p.pqlValidated === true;
  const slug = str(p.pqlGuardrail).match(/\bsurface:([\w-]+)/)?.[1];
  const surface = slug
    ? human(slug.replaceAll("-", " ")).replace(/\b(sso|ai|api|scim)\b/gi, (word) => word.toUpperCase())
    : "This surface";
  const MatchIcon = matched ? CircleCheck : CircleDashed;

  function review(index: number, checked: boolean) {
    const next = checked ? [...checks, index] : checks.filter((n) => n !== index);
    setChecks(next);
    if (checked && expanded === index) {
      const later = tests.findIndex((_, i) => i > index && !next.includes(i));
      expand(later < 0 ? tests.findIndex((_, i) => !next.includes(i)) : later);
    }
  }

  return (
    <>
      {volt && (
        <div className="ps-guardrail-reading">
          <div className="ps-guardrail-window">
            <strong>{surface} · Last 30 days</strong>
            <span>
              <MatchIcon size={15} aria-hidden />
              {matched ? "Signals found" : "Unconfirmed"}
            </span>
          </div>
          {matched && signals != null ? (
            <div className="ps-guardrail-total">
              <strong>{num(signals)}</strong>
              <span>{signals === 1 ? "friction signal" : "friction signals"} across the surface</span>
            </div>
          ) : (
            <p>
              {matched
                ? "Friction reports matched this check. A verified count is unavailable."
                : "Confirm that the rule detects a known failure before enabling alerts."}
            </p>
          )}
        </div>
      )}
      <Recommendation
        marker={volt ? BellRing : ClipboardCheck}
        title={volt ? "Test the alert before rollout" : "Reproduce the failure before shipping"}
        subject={p.specTitle}
      >
        {!volt && <p>Run the same journey on both builds. Roll back if conversion drops.</p>}
      </Recommendation>
      {!!tests.length && (
        <fieldset className="ps-spec-checks ps-release-run">
          <legend className="ps-visually-hidden">Review the release checks</legend>
          <div className="ps-release-status" role="status">
            <strong>Personal checklist</strong>
            <span>
              {checks.length} of {tests.length} reviewed
            </span>
          </div>
          <div className="ps-release-progress" aria-hidden>
            {tests.map((_, i) => (
              <i key={i} data-reviewed={checks.includes(i)} />
            ))}
          </div>
          {tests.map((test, i) => {
            const assertion = answerText(test.assertion);
            const open = expanded === i;
            const reviewed = checks.includes(i);
            return (
              <div key={str(test.evalId, String(i))} className="ps-release-check" data-open={open}>
                <label>
                  <input
                    type="checkbox"
                    aria-label={assertion}
                    aria-describedby={id + i}
                    checked={reviewed}
                    onChange={(e) => review(i, e.target.checked)}
                  />
                  <span>
                    <strong>{testMethods[str(test.verificationMethod)] ?? "Pass criterion"}</strong>
                    {assertion}
                  </span>
                </label>
                <button
                  className="icon-btn"
                  type="button"
                  aria-label={"Pass criterion for " + assertion}
                  aria-expanded={open}
                  aria-controls={id + i}
                  title={open ? "Hide pass criterion" : "Show pass criterion"}
                  onClick={() => expand(open ? -1 : i)}
                >
                  <ChevronDown size={16} aria-hidden />
                </button>
                <div hidden={!open} id={id + i}>
                  <small>{answerText(test.passCriterion)}</small>
                </div>
              </div>
            );
          })}
        </fieldset>
      )}
      <div className="ps-line">
        {volt && guardrail && <Open href={str(guardrail.sourceUri)}>Inspect signals</Open>}
        {issue && (
          <Open href={str(issue.sourceUri)} secondary={volt && !!guardrail}>
            Open issue
          </Open>
        )}
        {brief && (
          <div className="ps-inline">
            Copy brief <CopyButton label="Copy brief" text={brief} />
          </div>
        )}
      </div>
      {!!array(p.nonGoals).length && (
        <div className="ps-answer-more">
          <Detail heading="What to leave out">
            <ul className="ps-answer-list">
              {array(p.nonGoals).map((goal, i) => (
                <li key={i}>{answerText(goal)}</li>
              ))}
            </ul>
          </Detail>
        </div>
      )}
    </>
  );
}
