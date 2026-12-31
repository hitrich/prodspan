"use client";
import { useState } from "react";
import { ArrowRight, Check, ChevronRight, RefreshCw, CircleCheck, OctagonX } from "lucide-react";
import { answerText } from "./answer-text";
import {
  classifyTractionFailure,
  experiments,
  smokeTargets,
  smokeVerdict,
  validateSmokeActuals,
  smokeDuration,
  type PivotAnalysis,
  type PivotPath,
  type PivotSnapshot,
  type SmokeActuals,
  type Telemetry,
  type TractionDiagnosis,
} from "@prodspan/idea-gtm/pivot";
import { api, useData } from "../shared";
import { byName, date, Dialog, Field, Load, Select, Submit, useTask } from "./ui";
import { explainTraction } from "./pivot-guidance";

export const diagnoses: Record<TractionDiagnosis, string> = {
  hidden_pmf_zero_distribution: "Strong retention, limited reach",
  no_pmf_value: "Activated users leave",
  broken_usability: "Setup blocks activation",
  viability_margin_bleed: "Growth is eroding margin",
  incumbent_squeezed: "A competitor is taking accounts",
};
export type ReviewList = { items: PivotAnalysis[]; surfaces: { id: string; name: string }[] };
type Mode = "details" | "start" | "update" | "review" | "commit" | "abandon";
export type ReviewAction = { mode: Mode; path: PivotPath };
type Actions = { close: () => void; saved: (item: PivotAnalysis) => void };
type Measurement = { key: keyof Telemetry; label: string; unit: "count" | "percent" | "margin" | "months" };
const measures: Measurement[] = [
  { key: "weeklySignups", label: "Signups · 7 days", unit: "count" },
  { key: "activatedUsers90d", label: "Activated users · 90 days", unit: "count" },
  { key: "m3CohortSize", label: "Eligible accounts · month 3", unit: "count" },
  { key: "m3CohortRetentionPct", label: "Month 3 retention", unit: "percent" },
  { key: "aiGrossMarginPct", label: "AI gross margin", unit: "margin" },
  { key: "signupToAhaPct", label: "Signup to activation", unit: "percent" },
  { key: "landingToSignupPct", label: "Visit to signup", unit: "percent" },
  { key: "onboardingDropoffPct", label: "Onboarding drop-off", unit: "percent" },
  { key: "d30RetentionPct", label: "Day 30 retention", unit: "percent" },
  { key: "cacPaybackMonths", label: "Acquisition payback", unit: "months" },
  { key: "competitorChurnSharePct", label: "Competitor share of churn", unit: "percent" },
];
const display = (m: Measurement) =>
  m.label + (m.unit === "count" ? "" : m.unit === "months" ? " (months)" : " (%)");
const base = "/v1/pivot/analyses";
const readouts: Measurement[] = [
  { key: "weeklyUniqueVisitors", label: "Visitors · 7 days", unit: "count" },
  ...measures,
  { key: "rageClickRatePct", label: "Rage clicks", unit: "percent" },
  { key: "p95LatencyMs", label: "95th percentile latency (ms)", unit: "count" },
  { key: "powerSubcohortSize", label: "Best segment · accounts", unit: "count" },
  { key: "powerSubcohortM3RetentionPct", label: "Best segment · month 3", unit: "percent" },
  { key: "p90WhaleGrossMarginPct", label: "Highest-usage accounts’ margin", unit: "margin" },
  { key: "verifiedIcpThreatDiffCount", label: "Verified pricing threats", unit: "count" },
];
export function Measurements({ e }: { e: PivotSnapshot }) {
  return (
    <dl className="pv-breakdown pv-readouts">
      {readouts
        .filter((m) => e.snapshot[m.key] != null)
        .map((m) => (
          <div key={m.key}>
            <dt>{display(m)}</dt>
            <dd>
              <span>
                {e.source === "demo" ? "Demo" : e.supplied?.includes(m.key) ? "Entered" : "Measured"}
              </span>{" "}
              {e.snapshot[m.key]?.toLocaleString("en-US", { maximumFractionDigits: 2 })}
            </dd>
          </div>
        ))}
    </dl>
  );
}
function ActionError({ message }: { message: string }) {
  return message ? (
    <p role="alert" className="ps-critical">
      {message}
    </p>
  ) : null;
}
export function NewReview({
  initial,
  surfaces,
  close,
  saved,
}: Actions & { initial?: string | null; surfaces: ReviewList["surfaces"] }) {
  const [surface, updateSurface] = useState(
    initial && surfaces.some((s) => s.id === initial) ? initial : (surfaces[0]?.id ?? ""),
  );
  const [measurements, record] = useState<Telemetry>({});
  const query = useData<PivotSnapshot>(
    surface ? "/v1/pivot/telemetry?surface_id=" + encodeURIComponent(surface) : null,
  );
  const task = useTask();
  const metrics = query.data?.snapshot ?? {};
  const entered = Object.fromEntries(
    Object.entries(measurements).filter(([key, v]) => v != null && metrics[key as keyof Telemetry] == null),
  ) as Telemetry;
  const observation = { ...metrics, ...entered };
  const verdict = classifyTractionFailure(observation);
  const missing = measures.filter((m) => metrics[m.key] == null);
  const measured = readouts.filter((m) => metrics[m.key] != null);
  const needsSize = entered.m3CohortRetentionPct != null && !entered.m3CohortSize && !metrics.m3CohortSize;
  return (
    <Dialog title="New traction analysis" close={() => !task.busy && close()} width={832}>
      <form
        className="ps-stack pv-form pv-analysis"
        onSubmit={(e) => {
          e.preventDefault();
          if (!query.data || !verdict.diagnosis || needsSize) return;
          void task.run(
            async () => saved(await api<PivotAnalysis>(base, { surface_id: surface, measurements: entered })),
            "Analysis saved",
          );
        }}
      >
        <div className="pv-workbench">
          <div className="ps-stack">
            <Field label="Product surface">
              <Select
                label="Product surface"
                value={surface}
                change={(id) => {
                  updateSurface(id);
                  record({});
                }}
                items={byName(surfaces)}
                disabled={task.busy}
              />
            </Field>

            <Load query={query}>
              <div className="pv-live" role="status">
                <div className="pv-coverage" aria-hidden="true">
                  {readouts.map(({ key }) => (
                    <i
                      key={key}
                      data-source={
                        metrics[key] != null ? "measured" : entered[key] != null ? "manual" : "missing"
                      }
                    />
                  ))}
                </div>
                <small>
                  {measured.length} measured · {Object.keys(entered).length} manual
                </small>
                <strong>{verdict.diagnosis ? diagnoses[verdict.diagnosis] : "No clear pattern yet"}</strong>
                <p>
                  {verdict.diagnosis
                    ? (explainTraction(verdict.diagnosis, observation, query.data?.cohorts) ??
                      verdict.primaryDirective)
                    : "Start with last week’s signups, activation, month 3 retention and gross margin. You can save once the figures point to a specific problem."}
                </p>
              </div>
              {measured.length > 0 && (
                <details className="pv-details">
                  <summary>
                    <ChevronRight size={16} />
                    Measured by ProdSpan · {measured.length}
                  </summary>
                  <dl className="pv-breakdown">
                    {measured.map((m) => (
                      <div key={m.key}>
                        <dt>{display(m)}</dt>
                        <dd>{metrics[m.key]?.toLocaleString("en-US", { maximumFractionDigits: 2 })}</dd>
                      </div>
                    ))}
                  </dl>
                </details>
              )}
            </Load>
          </div>
          <div className="ps-stack">
            {query.data &&
              !query.error &&
              (missing.length > 0 ? (
                <>
                  <div>
                    <h3>Add missing measurements</h3>
                    <p>Leave unknowns blank. We’ll label any numbers you add as manual.</p>
                  </div>
                  <div key={surface} className="pv-inputs">
                    {missing.map((m) => (
                      <Field key={m.key} label={m.label}>
                        <span className="pv-unit">
                          <input
                            aria-label={display(m)}
                            placeholder="Unknown"
                            className="field"
                            type="number"
                            name={m.key}
                            min={m.unit === "margin" ? -10000 : m.key === "m3CohortSize" ? 1 : 0}
                            max={m.unit === "months" ? 1200 : m.unit === "count" ? 1_000_000_000 : 100}
                            step={m.unit === "count" ? 1 : "any"}
                            inputMode={m.unit === "count" ? "numeric" : "decimal"}
                            disabled={task.busy}
                            onChange={(e) =>
                              record({
                                ...measurements,
                                [m.key]: e.target.value === "" ? null : e.target.valueAsNumber,
                              })
                            }
                          />
                          <span aria-hidden="true">
                            {m.unit === "months" ? "mo" : m.unit === "count" ? "" : "%"}
                          </span>
                        </span>
                      </Field>
                    ))}
                  </div>
                </>
              ) : (
                <div>
                  <h3>All measurements available</h3>
                  <p>Review the measured values before saving this analysis.</p>
                </div>
              ))}
            {needsSize && <p role="alert">Add the eligible month 3 account count to use retention.</p>}
          </div>
        </div>
        <ActionError message={task.error} />
        <div className="ps-split">
          <button
            className="btn ghost"
            type="button"
            disabled={query.refreshing || task.busy}
            onClick={query.reload}
          >
            <RefreshCw />
            Refresh measurements
          </button>
          <Submit
            busy={task.busy}
            disabled={!query.data || !verdict.diagnosis || needsSize || query.refreshing || !!query.error}
          >
            Save analysis
          </Submit>
        </div>
      </form>
    </Dialog>
  );
}
const titles: Record<Mode, string> = {
  details: "Pass and stop criteria",
  start: "Start a 14-day test",
  update: "Log results",
  review: "Review decision",
  commit: "Commit to this path",
  abandon: "Close this review?",
};
export function TestEditor({
  row,
  action,
  change,
  writable,
  close,
  saved,
}: Actions & {
  row: PivotAnalysis;
  action: ReviewAction;
  change: (value: ReviewAction) => void;
  writable: boolean;
}) {
  const { path, mode } = action;
  const task = useTask();
  const plan = experiments[path];
  const option = row.pivot_options_json.find((item) => item.path === path);
  const test = row.hidden_pull_evidence_json.smoke_test;
  const [actuals, record] = useState<SmokeActuals>(test?.actuals ?? {});
  const error = validateSmokeActuals(path, actuals);
  const closed = row.status === "abandoned" || row.status === "committed";
  const ready =
    test?.path === path &&
    row.status === "testing_smoke" &&
    !!row.smoke_test_deadline_at &&
    Date.parse(row.smoke_test_deadline_at) <= Date.now() &&
    smokeVerdict(path, test.actuals) === "pass";
  const changeTo = (mode: Mode) => change({ path, mode });
  const [reason, explain] = useState("");
  const submit = () => {
    const payload =
      mode === "start"
        ? { status: "testing_smoke", path }
        : mode === "update"
          ? { path, actuals }
          : mode === "commit"
            ? { status: "committed", path, human_decision: ready ? undefined : reason.trim() }
            : mode === "abandon"
              ? { status: "abandoned" }
              : null;
    if (!payload || !writable || closed) return;
    void task.run(
      async () =>
        saved(
          await api<PivotAnalysis>(base + "/" + row.id, { ...payload, updated_at: row.updated_at }, "PATCH"),
        ),
      mode === "start"
        ? "14-day test started"
        : mode === "commit"
          ? "Decision recorded and draft bet created"
          : mode === "update"
            ? "Test results saved"
            : "Review closed",
    );
  };
  return (
    <Dialog title={titles[mode]} close={() => !task.busy && close()} width={530}>
      <form
        className="ps-stack pv-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <div className="ps-stack tight">
          <h3>{plan.title}</h3>
          {mode !== "update" && <p>{answerText(option?.method, plan.method)}</p>}
        </div>
        {(mode === "details" || mode === "start" || mode === "review") && (
          <>
            <div className="pv-criteria">
              <strong>
                <CircleCheck size={16} aria-hidden />
                Pass
              </strong>
              <p>{plan.pass}</p>
              <strong>
                <OctagonX size={16} aria-hidden />
                Stop
              </strong>
              <p>{plan.kill}</p>
            </div>
            {mode === "start" && (
              <p>
                The test starts now and ends on{" "}
                {date(new Date(Date.now() + smokeDuration).toISOString(), true)} UTC. The path and deadline
                stay fixed. No outreach runs automatically.
              </p>
            )}
            {mode === "review" && !ready && (
              <p>
                A draft bet requires a passing 14-day test. To make an exception, record a reason in the
                decision log.
              </p>
            )}
          </>
        )}
        {mode === "details" && writable && !closed && (
          <>
            {row.status === "draft" ? (
              <div className="ps-btns">
                <button type="button" className="btn ghost" onClick={() => changeTo("review")}>
                  Review decision
                </button>
                <button type="button" className="btn primary" onClick={() => changeTo("start")}>
                  Test this path <ArrowRight />
                </button>
              </div>
            ) : (
              <p>
                {path === test?.path
                  ? "You’re testing this path."
                  : "This review already has a test in progress. Its path is locked."}
              </p>
            )}
          </>
        )}
        {mode === "update" && (
          <>
            <p>Enter the totals so far, including any zeros. Saving replaces previous results.</p>
            {smokeTargets(path, actuals).map((f) => (
              <div key={f.key}>
                <Field label={f.label} hint={"Pass target · " + f.target.toLocaleString("en-US")}>
                  <input
                    className="field"
                    type="number"
                    min={0}
                    max={1_000_000_000}
                    step={1}
                    name={f.key}
                    inputMode="numeric"
                    required
                    disabled={task.busy}
                    defaultValue={test?.actuals[f.key]}
                    onChange={(e) => {
                      const copy = { ...actuals };
                      if (e.target.value === "") delete copy[f.key];
                      else copy[f.key] = e.target.valueAsNumber;
                      record(copy);
                    }}
                  />
                </Field>
                <span className="pv-target" aria-hidden data-met={(actuals[f.key] ?? 0) >= f.target}>
                  <i style={{ scale: Math.min(1, Math.max(0, (actuals[f.key] || 0) / f.target)) + " 1" }} />
                </span>
              </div>
            ))}
            <p aria-live="polite">
              {error ??
                {
                  incomplete: "Enter all totals.",
                  pass: "All targets met.",
                  kill: "Below the minimum. Evaluate at the deadline.",
                  inconclusive: "Some targets remain. Review the results at the deadline before deciding.",
                }[smokeVerdict(path, actuals)]}
            </p>
          </>
        )}
        {mode === "review" && (
          <div className="ps-split">
            <button type="button" className="btn ghost" onClick={() => changeTo("abandon")}>
              Close review
            </button>
            <button type="button" className="btn" onClick={() => changeTo("commit")}>
              {ready ? "Commit to path" : "Record an exception"}
              <ChevronRight />
            </button>
          </div>
        )}
        {mode === "commit" && (
          <>
            <p>
              This creates a draft bet and an accepted decision record for {row.title}. The bet still needs
              review before delivery.
            </p>
            {!ready && (
              <Field
                label="Reason for bypassing the test"
                hint="At least 20 characters. Explain the evidence for this exception."
              >
                <textarea
                  className="field"
                  required
                  minLength={20}
                  maxLength={2000}
                  value={reason}
                  onChange={(e) => explain(e.target.value)}
                />
              </Field>
            )}
          </>
        )}
        {mode === "abandon" && (
          <p>
            “{row.title}” will remain in history. You won’t be able to edit its results or create a bet from
            this review.
          </p>
        )}
        <ActionError message={task.error} />
        {(mode === "start" || mode === "update" || mode === "commit" || mode === "abandon") && (
          <div className="ps-btns">
            <button className="btn" type="button" onClick={close} disabled={task.busy}>
              Cancel
            </button>
            <Submit
              busy={task.busy}
              disabled={
                !writable ||
                closed ||
                (mode === "update" && !!error) ||
                (mode === "commit" && !ready && reason.trim().length < 20)
              }
            >
              {mode === "start" ? (
                "Start test"
              ) : mode === "update" ? (
                "Save results"
              ) : mode === "abandon" ? (
                "Close review"
              ) : (
                <>
                  <Check />
                  Create draft bet
                </>
              )}
            </Submit>
          </div>
        )}
      </form>
    </Dialog>
  );
}
