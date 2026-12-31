"use client";
import { useEffect, useRef, useState, useImperativeHandle, type Ref, type CSSProperties } from "react";
import { api, money, num, requestHeaders, State, useApp, useData } from "../shared";
import {
  ArrowRight,
  CircleCheck,
  CircleDashed,
  type LucideIcon,
  ShieldCheck,
  MessagesSquare,
  Telescope,
  ChartNoAxesCombined,
  Coins,
  FileCheck2,
  Rocket,
  Film,
  Captions,
  Bot,
  Clock3,
} from "lucide-react";
import { Field, Select, Segments, human, useTask } from "../product/ui";
import { answerText } from "../product/answer-text";
import { reviewAdvice, sourceLabel } from "./review-guidance";
import { allowLetters, effectiveQuery, interval } from "./url";
import { PageHeading } from "./time";
import { QueryFilterBar } from "./filters";
import "./traces.css";

type Trace = {
  trace_id: string;
  eval_suite_id: string;
  surface_slug: string;
  model_id: string;
  prompt_version: string;
  feature_key: string;
  timestamp: string;
  eval_passed: number | null;
  eval_score: number | null;
  failure_mode: string;
  origin: string;
  verdict?: string;
  account_arr_usd: number;
  gap: number | null;
  cost_usd: number;
  total_latency_ms: number;
  task_run_group_id: string;
  user_outcome: string;
  fallback_degraded: number;
  agentic_cost_multiplier: number;
};
type Label = { verdict: string; failure_tags: string[]; note: string; split_role: string };
type Detail = { trace: Trace; signal?: { title: string; body: string }; annotation?: Label; split?: string };
const percent = (v: number | null) => (v == null ? "—" : num(100 * v) + "%");
const modes = { clustered_issues: "Issues", raw_signals: "Raw signals", ai_traces: "AI answers" };
const samples = {
  latest: "Most recent",
  uncertainty: "Least certain",
  arr_weighted: "Highest account revenue",
  pass_pow_k_gap: "Most inconsistent",
};
const tags = [
  "Grounding",
  "Missing evidence",
  "Wrong tool",
  "Schema",
  "Reasoning",
  "Refusal",
  "Latency",
  "Safety",
  "Other",
];
const outcomes: Record<string, string> = {
  accepted: "Accepted the answer",
  edited: "Edited the answer",
  undone: "Undid the result",
  regenerated: "Asked for another answer",
  abandoned: "Left without finishing",
  thumbs_up: "Found it helpful",
  thumbs_down: "Marked it unhelpful",
};
const responseNames = {
  accepted: "Accepted",
  edited: "Edited",
  undone: "Undone",
  regenerated: "Retried",
  abandoned: "Abandoned",
  thumbs_up: "Helpful",
  thumbs_down: "Unhelpful",
  unrecorded: "Unknown",
};
type ResponseKey = keyof typeof responseNames;
const responseKey = (row: Trace): ResponseKey =>
  Object.hasOwn(responseNames, row.user_outcome) ? (row.user_outcome as ResponseKey) : "unrecorded";
const features: Record<string, string> = {
  "cagan-four-risks-critic": "Product risk review",
  "torres-ost-discovery-coach": "Customer discovery",
  "biddle-dhm-competitor-strategist": "Competitive strategy",
  "doshi-lno-outcome-auditor": "Product outcomes",
  "ai-unit-economics-cfo": "AI costs and margins",
  "spec-and-eval-architect": "Product specifications",
  "gtm-launch-director": "Launch planning",
  "clips.rank": "Highlight selection",
  "captions.align": "Caption timing",
  "copilot.answer": "Copilot answer",
};
const feature = (key: string) =>
  features[key] ?? (answerText(key) ? human(key.replace(/[.\-]/g, " ")) : "AI response");
const featureIcons: Record<string, LucideIcon> = {
  "cagan-four-risks-critic": ShieldCheck,
  "torres-ost-discovery-coach": MessagesSquare,
  "biddle-dhm-competitor-strategist": Telescope,
  "doshi-lno-outcome-auditor": ChartNoAxesCombined,
  "ai-unit-economics-cfo": Coins,
  "spec-and-eval-architect": FileCheck2,
  "gtm-launch-director": Rocket,
  "clips.rank": Film,
  "captions.align": Captions,
};
function TaskIcon({ task }: { task: string }) {
  const Icon = featureIcons[task] ?? Bot;
  return <Icon size={16} aria-hidden />;
}
const outcome = (key: string) => outcomes[key] ?? "No customer response recorded";
const duration = (ms: number) =>
  ms >= 1000 ? num(Math.round(ms / 100) / 10) + " s" : num(Math.round(ms)) + " ms";
const traceStamp = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
  hourCycle: "h23",
});
function stamp(value: string) {
  const instant = Date.parse(value.slice(0, 19).replace(" ", "T") + "Z");
  return Number.isFinite(instant) ? traceStamp.format(instant) + " UTC" : "Time not recorded";
}

function useQueue() {
  const { params } = useApp();
  const q = interval(params);
  q.set("q", effectiveQuery(params));
  for (const key of ["sampleMode", "evalSuiteId", "offset"])
    if (params.get(key)) q.set(key, params.get(key)!);
  const queue = useData<{ rows: Trace[]; more: boolean }>("/v1/evals/traces?" + q);
  const page = queue.data?.rows ?? [];
  const task = params.get("traceTask");
  const selected = task && page.some((row) => row.feature_key === task) ? task : null;
  const candidates = selected ? page.filter((row) => row.feature_key === selected) : page;
  const filter = params.get("traceOutcome");
  const active = candidates.map(responseKey).find((key) => key === filter);
  const rows = active ? candidates.filter((row) => responseKey(row) === active) : candidates;
  return { ...queue, rows, page, selected, candidates, active };
}
type AnswerPreview = (trace?: string) => void;
function ResponseProbe({
  rows,
  preview,
  follow,
}: {
  rows: Trace[];
  preview?: ResponseKey;
  follow: Ref<AnswerPreview>;
}) {
  const { setParams } = useApp();
  const [picked, setPicked] = useState<string>();
  const [hovered, setHovered] = useState<string>();
  useImperativeHandle(follow, () => setHovered, []);
  const pressed = useRef(false);
  const times = rows.map((row) => Number(row.total_latency_ms) || 0);
  const peak = Math.max(0, ...times);
  if (!peak) return null;
  const slowest = times.indexOf(peak);
  const measured = times.filter((ms) => ms > 0).sort((a, b) => a - b);
  const median =
    (measured[Math.floor((measured.length - 1) / 2)]! + measured[Math.floor(measured.length / 2)]!) / 2;
  const tail = measured[Math.ceil(measured.length * 0.95) - 1]!;
  // Keep the probe on the same answer across refreshes and changes in review order.
  const index = rows.findIndex((row) => row.trace_id === (hovered ?? picked));
  const at = index < 0 ? slowest : index;
  const answer = rows[at]!;
  const task = feature(answer.feature_key);
  const time = answer.total_latency_ms > 0 ? duration(answer.total_latency_ms) : "No timing";
  const description = [
    at + 1 + " of " + rows.length,
    task,
    time,
    outcome(answer.user_outcome),
    stamp(answer.timestamp),
  ].join(", ");
  const open = () => setParams(review(answer));
  const inspect = (i: number) => setPicked(rows[Math.max(0, Math.min(i, rows.length - 1))]!.trace_id);
  return (
    <div className="trace-probe">
      <div className="trace-reading" data-outcome={responseKey(answer)}>
        <Clock3 size={13} aria-hidden />
        <span>{at === slowest ? "Slowest" : "#" + (at + 1)}</span>
        <b>{time}</b>
        <span title={description}>
          {responseNames[responseKey(answer)]} · {task}
        </span>
        <button
          type="button"
          aria-label={"Review answer " + (at + 1) + ", " + task}
          title={description}
          onClick={open}
        >
          Review <ArrowRight size={13} aria-hidden />
        </button>
      </div>
      <div className="trace-marks" style={{ "--trace-step": 100 / rows.length + "%" } as CSSProperties}>
        {rows.map((row, i) => (
          <i
            aria-hidden
            key={row.trace_id}
            data-outcome={responseKey(row)}
            data-muted={!!preview && preview !== responseKey(row)}
            data-distance={Math.min(3, Math.abs(at - i))}
            style={{ height: (100 * times[i]!) / peak + "%", animationDelay: (155 * i) / rows.length + "ms" }}
          />
        ))}
        {measured.length > 1 && (
          <span aria-hidden className="trace-median" style={{ bottom: (100 * median) / peak + "%" }} />
        )}
        {rows.length > 1 && (
          <input
            type="range"
            min={0}
            max={rows.length - 1}
            value={at}
            aria-label="Inspect answer response times"
            aria-valuetext={description}
            aria-description="Use arrows to inspect answers. Enter opens the answer. Escape returns to the slowest."
            onPointerDown={() => {
              // Keep a click pinned while the pointer travels to Review. Native dragging still works.
              pressed.current = true;
            }}
            onPointerLeave={() => {
              pressed.current = false;
            }}
            onPointerMove={(e) => {
              if (e.pointerType !== "mouse" || e.buttons || pressed.current) return;
              const rect = e.currentTarget.getBoundingClientRect();
              inspect(Math.floor(((e.clientX - rect.left) * rows.length) / rect.width));
            }}
            onChange={(e) => inspect(e.target.valueAsNumber)}
            onKeyDown={(e) => {
              if (e.key === "Enter") open();
              else if (e.key === "Escape") setPicked(undefined);
              else return;
              e.preventDefault();
              e.stopPropagation();
            }}
          />
        )}
      </div>
      {measured.length > 1 && (
        <div className="trace-landmarks" role="group" aria-label="Inspect answer by response time">
          {[
            {
              label: "Median",
              ms: median,
              hint: "Answer nearest the median response time",
              position: times.indexOf(measured[Math.floor((measured.length - 1) / 2)]!),
            },
            { label: "P95", ms: tail, hint: "Answer at the 95th percentile", position: times.indexOf(tail) },
            { label: "Slowest", ms: peak, hint: "Slowest response", position: slowest },
          ].map(({ label, ms, hint, position }) => (
            <button
              type="button"
              key={label}
              title={hint}
              aria-description={"Inspect " + hint.toLowerCase()}
              data-reading={position === at}
              onClick={() => {
                // The route back to Review crosses the scrubber. Keep this
                // answer pinned until that first pointer crossing has ended.
                pressed.current = true;
                inspect(position);
              }}
            >
              {label} <b>{duration(ms)}</b>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
function ResponseProfile({
  rows,
  active,
  visible,
  follow,
}: {
  rows: Trace[];
  active?: ResponseKey;
  visible: Trace[];
  follow: Ref<AnswerPreview>;
}) {
  const { setParams } = useApp();
  const [preview, setPreview] = useState<ResponseKey>();
  const counts = new Map<ResponseKey, number>();
  for (const row of rows) {
    const key = responseKey(row);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  if (counts.size < 2 && !active) {
    if (!visible.some((row) => row.total_latency_ms > 0)) return null;
    return (
      <div className="trace-profile">
        <ResponseProbe rows={visible} follow={follow} />
      </div>
    );
  }
  return (
    <div className="trace-profile" role="group" aria-label="Filter this page by customer response">
      <ResponseProbe rows={visible} preview={active ? undefined : preview} follow={follow} />
      <div className="trace-responses">
        {[...counts]
          .sort((a, b) => b[1] - a[1])
          .map(([key, count]) => (
            <button
              key={key}
              type="button"
              data-outcome={key}
              aria-pressed={active === key}
              onPointerEnter={(e) => {
                if (e.pointerType === "mouse") setPreview(key);
              }}
              onPointerLeave={() => setPreview(undefined)}
              onFocus={(e) => {
                if (e.currentTarget.matches(":focus-visible")) setPreview(key);
              }}
              onBlur={() => setPreview(undefined)}
              onClick={() => {
                setPreview(undefined);
                setParams({ traceOutcome: active === key ? null : key });
              }}
            >
              <i aria-hidden />
              {responseNames[key]} <b>{num(count)}</b>
            </button>
          ))}
      </div>
    </div>
  );
}
function review(t: Trace) {
  return {
    drawer: "trace:" + t.trace_id,
    tab: "eval_review",
    traceSuite: t.eval_suite_id,
    judge: t.model_id,
  };
}
export function TraceExplorer() {
  const { params, setParams } = useApp();
  const follow = useRef<AnswerPreview>(null);
  const q = useQueue(),
    { rows, page, selected, candidates, active } = q,
    offset = Number(params.get("offset") || 0);
  const first = rows[0];
  const order = params.get("sampleMode");
  const remaining = rows.filter((r) => !r.verdict).length;
  const counts = new Map<string, number>();
  for (const row of page) counts.set(row.feature_key, (counts.get(row.feature_key) ?? 0) + 1);
  const tasks = [...counts].sort((a, b) => b[1] - a[1]);
  const peak = Math.max(0, ...rows.map((row) => Number(row.total_latency_ms) || 0));
  const demo = rows.every((row) => row.origin === "synthetic");
  return (
    <div className="signals-page trace-explorer">
      <PageHeading title="Signals" refresh={q.reload} />
      <QueryFilterBar facets={{}} />
      <section className="ps ps-stack trace-queue">
        <div className="ps-split trace-tools">
          <Segments
            label="Results"
            items={modes}
            active="ai_traces"
            change={(mode) =>
              setParams({ mode, drawer: null, offset: null, sort: null, traceTask: null, traceOutcome: null })
            }
          />
          <div className="ps-line">
            <Select
              label="Review order"
              items={samples}
              value={params.get("sampleMode") || "latest"}
              change={(sampleMode) =>
                setParams({ sampleMode, offset: null, traceTask: null, traceOutcome: null })
              }
            />
            <button
              className="btn primary"
              disabled={!first}
              title="Open the next answer waiting for your review"
              onClick={() => first && setParams(review(rows.find((t) => !t.verdict) ?? first))}
            >
              Sample for review
            </button>
            <button
              className="btn"
              disabled={!first}
              onClick={() =>
                first && setParams({ drawer: "calibration:" + first.eval_suite_id, judge: first.model_id })
              }
            >
              Calibrate judge
            </button>
          </div>
        </div>
        {q.error || !q.data ? (
          <State error={q.error} retry={q.reload} />
        ) : !first ? (
          <State>No AI answers match this view. Choose a longer period or remove a filter.</State>
        ) : (
          <section className="trace-list" aria-label="AI answers">
            <header>
              <div>
                <h2>{demo ? "Demo answers" : "Answer review"}</h2>
                {(selected || order === "pass_pow_k_gap") && (
                  <p className="ps-muted">
                    {[
                      selected && feature(selected),
                      order === "pass_pow_k_gap" && "Largest gaps across three attempts first",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                )}
              </div>
              <ResponseProfile rows={candidates} active={active} visible={rows} follow={follow} />
              <div className="trace-progress">
                <span>
                  <strong>
                    {num(rows.length - remaining)} of {num(rows.length)}
                  </strong>{" "}
                  reviewed {selected || active ? "in selection" : "on this page"}
                </span>
                <progress
                  aria-label={
                    selected || active ? "Answers reviewed in selection" : "Answers reviewed on this page"
                  }
                  value={rows.length - remaining}
                  max={rows.length}
                />
              </div>
            </header>
            {tasks.length > 1 && (
              <div role="group" aria-label="Filter this page by task" className="trace-tasks">
                <button
                  aria-pressed={!selected}
                  onClick={() => setParams({ traceTask: null, traceOutcome: null })}
                >
                  All <b>{page.length}</b>
                </button>
                {tasks.map(([key, count]) => (
                  <button
                    key={key}
                    aria-pressed={selected === key}
                    onClick={() =>
                      setParams({ traceTask: selected === key ? null : key, traceOutcome: null })
                    }
                  >
                    <TaskIcon task={key} />
                    {feature(key)} <b>{count}</b>
                  </button>
                ))}
              </div>
            )}
            {rows.map((t, i) => (
              <button
                key={t.trace_id + i}
                data-outcome={responseKey(t)}
                onPointerEnter={(e) => {
                  if (e.pointerType === "mouse") follow.current?.(t.trace_id);
                }}
                onPointerLeave={() => follow.current?.()}
                onFocus={(e) => {
                  if (e.currentTarget.matches(":focus-visible")) follow.current?.(t.trace_id);
                }}
                onBlur={() => follow.current?.()}
                aria-current={params.get("drawer") === "trace:" + t.trace_id ? "true" : undefined}
                onClick={() => setParams(review(t))}
              >
                <span>
                  <strong className="trace-task-name">
                    <TaskIcon task={t.feature_key} />
                    {feature(t.feature_key)}
                  </strong>
                  <small title={t.timestamp}>
                    {[
                      sourceLabel(t.surface_slug),
                      stamp(t.timestamp),
                      !demo && t.origin === "synthetic" && "Demo",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                </span>
                <span>
                  {t.total_latency_ms > 0 && (
                    <span
                      className="trace-latency"
                      title="Response time compared with the slowest answer shown"
                    >
                      <Clock3 size={13} aria-label="Response time" />
                      {duration(t.total_latency_ms)}
                      <span aria-hidden>
                        <i style={{ width: (100 * t.total_latency_ms) / peak + "%" }} />
                      </span>
                    </span>
                  )}
                  {outcomes[t.user_outcome] ? (
                    <small>{outcome(t.user_outcome)}</small>
                  ) : (
                    !(t.total_latency_ms > 0) && <small>Response time unavailable</small>
                  )}
                  {order === "pass_pow_k_gap" && t.gap != null && (
                    <small>Consistency gap · {percent(t.gap)}</small>
                  )}
                  {order === "arr_weighted" && <small>Annual revenue · {money(+t.account_arr_usd)}</small>}
                </span>
                <span className="trace-link">
                  {t.verdict ? (
                    <>
                      <CircleCheck size={15} aria-hidden />
                      {"Your review · " + human(t.verdict)}
                    </>
                  ) : (
                    <>
                      Review <ArrowRight size={15} />
                    </>
                  )}
                </span>
              </button>
            ))}
          </section>
        )}
        <div className="ps-split">
          <button
            className="btn"
            disabled={!offset}
            onClick={() =>
              setParams({ offset: Math.max(0, offset - 100), traceTask: null, traceOutcome: null })
            }
          >
            Previous
          </button>
          <span className="ps-muted">
            {page.length ? num(offset + 1) + "–" + num(offset + page.length) : "No answers"}
          </span>
          <button
            className="btn"
            disabled={!q.data?.more}
            onClick={() => setParams({ offset: offset + 100, traceTask: null, traceOutcome: null })}
          >
            Next
          </button>
        </div>
      </section>
    </div>
  );
}
export function TracePanel({ id }: { id: string }) {
  const { params } = useApp();
  const suite = params.get("traceSuite") ?? params.get("evalSuiteId") ?? "default";
  const q = useData<Detail>(
    "/v1/evals/annotations?" + new URLSearchParams({ trace_id: id, eval_suite_id: suite }),
  );
  return q.data ? (
    <TraceCodingBar key={id + suite} data={q.data} reload={q.reload} />
  ) : (
    <State error={q.error} retry={q.reload} />
  );
}

// Keep the selected answer in the same order as the response-time strip.
// A deep link can refer to a trace outside the current page of results.
function AnswerTiming({ trace, rows }: { trace: Trace; rows: Trace[] }) {
  if (!(trace.total_latency_ms > 0)) return null;
  const current = rows.findIndex(
    (r) => r.trace_id === trace.trace_id && r.eval_suite_id === trace.eval_suite_id,
  );
  if (current === -1 || rows.length < 2)
    return <small className="ps-muted">Response time · {duration(trace.total_latency_ms)}</small>;
  const peak = Math.max(...rows.map((row) => Number(row.total_latency_ms) || 0));
  if (!peak) return null;
  return (
    <figure className="answer-timing">
      <figcaption>
        <span>
          Answer {num(current + 1)} of {num(rows.length)}
        </span>
        <strong>
          <Clock3 size={14} aria-label="Response time" />
          {duration(trace.total_latency_ms)}
        </strong>
      </figcaption>
      <div aria-hidden>
        {rows.map((row, i) => (
          <i
            key={row.trace_id}
            data-reading={current === i}
            style={{
              height: (100 * (Number(row.total_latency_ms) || 0)) / peak + "%",
              animationDelay: (100 * i) / rows.length + "ms",
            }}
          />
        ))}
      </div>
    </figure>
  );
}

function TraceCodingBar({ data, reload }: { data: Detail; reload: () => void }) {
  const { trace: t, annotation: a, signal } = data;
  const { session, setParams } = useApp(),
    queue = useQueue(),
    task = useTask();
  const [verdict, mark] = useState(a?.verdict || ""),
    [codes, set] = useState(a?.failure_tags ?? []),
    [note, write] = useState(a?.note ?? "");
  const [split, choose] = useState(data.split ?? "dev");
  const bar = useRef<HTMLDivElement>(null),
    notes = useRef<HTMLTextAreaElement>(null);
  const readOnly = session.read_only || session.role === "viewer";
  const title = answerText(signal?.title);
  const body = answerText(signal?.body);
  const taskName = feature(t.feature_key);
  useEffect(() => {
    if (!readOnly) bar.current?.focus({ preventScroll: true });
  }, [readOnly]);
  function toggle(tag: string) {
    set((prev) => (prev.includes(tag) ? prev.filter((x) => x !== tag) : [...prev, tag]));
  }
  function save() {
    if (!verdict || readOnly || task.busy) return;
    void task.run(async () => {
      await api("/v1/evals/annotations", {
        trace_id: t.trace_id,
        eval_suite_id: t.eval_suite_id,
        verdict,
        failure_tags: codes,
        note,
        split_role: split,
      });
      const rows = queue.rows,
        i = rows.findIndex((r) => r.trace_id === t.trace_id && r.eval_suite_id === t.eval_suite_id);
      const next = i < 0 ? null : [...rows.slice(i + 1), ...rows.slice(0, i)].find((row) => !row.verdict);
      reload();
      queue.reload();
      setParams(next ? review(next) : { drawer: null, tab: null });
    }, "Review saved");
  }
  return (
    <section className="ps ps-stack trace-review" data-trace-id={t.trace_id}>
      <div>
        <small className="ps-muted">
          {stamp(t.timestamp)}
          {t.origin === "synthetic" && " · Demo example"}
        </small>
        <h2 className="trace-task-name">
          <TaskIcon task={t.feature_key} />
          {taskName}
        </h2>
        {(t.origin !== "synthetic" || outcomes[t.user_outcome]) && <p>{outcome(t.user_outcome)}</p>}
      </div>
      <AnswerTiming trace={t} rows={queue.rows} />
      {title || body ? (
        <div className="trace-answer">
          {title && title !== taskName && <h3>{title}</h3>}
          {body && <p className="ps-prose">{body}</p>}
          {!body && (
            <p className="ps-muted">
              Only the event title was recorded. Defer if you need the original response.
            </p>
          )}
        </div>
      ) : (
        <p>No answer text was saved. Choose Defer if you can’t evaluate this result.</p>
      )}
      {readOnly ? (
        <p>Read only · {a?.verdict ?? "Unreviewed"}</p>
      ) : (
        <div
          ref={bar}
          className="ps-stack trace-coding"
          role="group"
          aria-label="Code trace"
          tabIndex={0}
          onKeyDown={(e) => {
            if (
              e.metaKey ||
              e.ctrlKey ||
              e.altKey ||
              e.nativeEvent.isComposing ||
              e.repeat ||
              (e.target as HTMLElement).closest("textarea,input,select")
            )
              return;
            const key = e.key.toLowerCase();
            if (key.length === 1 && !allowLetters()) return;
            if (key === "p") mark("pass");
            else if (key === "f") mark("fail");
            else if (key === "s") mark("defer");
            else if (/^[1-9]$/.test(key)) toggle(tags[Number(key) - 1]!);
            else if (key === "n") notes.current?.focus();
            else if (key === "enter" && e.target === e.currentTarget) save();
            else return;
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          <h3>Did it solve the customer’s problem?</h3>
          <Segments
            label="Human verdict"
            items={{ pass: "P · Pass", fail: "F · Fail", defer: "S · Defer" }}
            active={verdict}
            change={mark}
          />
          {(verdict === "fail" || codes.length > 0) && (
            <div className="trace-tags" role="group" aria-label="What went wrong?">
              {tags.map((tag, i) => (
                <button
                  className="btn"
                  aria-pressed={codes.includes(tag)}
                  key={tag}
                  onClick={() => toggle(tag)}
                >
                  {i + 1} · {tag}
                </button>
              ))}
            </div>
          )}
          <Field label="Observation (N)">
            <textarea
              ref={notes}
              maxLength={2000}
              rows={3}
              value={note}
              onChange={(e) => write(e.target.value)}
              placeholder="What happened? Omit customer identifiers."
            />
          </Field>
          <div className="ps-split">
            <Select
              label="Benchmark split"
              items={{ dev: "Development", test_held_out: "Held-out test", train: "Training" }}
              value={split}
              change={choose}
              disabled={!!data.split}
            />
            <button className="btn primary" disabled={!verdict || task.busy} onClick={save}>
              Save and advance ↵
            </button>
          </div>
          {task.error && <p role="alert">{task.error}</p>}
          <small className="ps-muted">
            {data.split
              ? "The first reviewer set this benchmark split."
              : "Saving sets the benchmark split for all reviewers."}
          </small>
        </div>
      )}
      <details className="inspection-details">
        <summary>Show automated grade</summary>
        <p>
          {t.eval_passed == null ? "Ungraded" : t.eval_passed ? "Pass" : "Fail"}
          {t.eval_score != null && " · " + percent(t.eval_score)}
          {t.failure_mode && " · " + human(t.failure_mode)}
        </p>
      </details>
      <details className="inspection-details">
        <summary>Technical details</summary>
        <dl className="properties">
          {[
            ["Trace", t.trace_id],
            ["Task", t.task_run_group_id],
            ["Feature", t.feature_key],
            ["Surface", t.surface_slug],
            ["Suite", t.eval_suite_id],
            ["Model", t.model_id],
            ["Prompt", t.prompt_version],
            ["Source", t.origin],
            ["Response time", num(+t.total_latency_ms) + " ms"],
            ["Cost", money(+t.cost_usd)],
            ["Cost multiplier", num(t.agentic_cost_multiplier) + "×"],
            ["Annual revenue", money(+t.account_arr_usd)],
            ["Fallback", t.fallback_degraded ? "Degraded" : "No degradation"],
          ].map(
            ([label, value]) =>
              value && (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>{value}</dd>
                </div>
              ),
          )}
        </dl>
      </details>
      <button
        className="btn"
        onClick={() => setParams({ drawer: "calibration:" + t.eval_suite_id, judge: t.model_id })}
      >
        Calibrate judge
      </button>
    </section>
  );
}
type Result = {
  status: string;
  counts: Record<string, number>;
  cohen_kappa: number | null;
  j: number | null;
  theta_hat: number | null;
  real_trace_ratio: number;
  ci95: number[] | null;
  values: {
    name: string;
    tier: string;
    net_value_usd: number;
    error_cost_usd: number;
    risk: string | null;
  }[];
};
export function Calibration({ suite }: { suite: string }) {
  const { params, session } = useApp(),
    task = useTask();
  const [split, choose] = useState("test_held_out");
  const scope = { eval_suite_id: suite, model_id: params.get("judge") || "unknown" };
  const path = "/v1/evals/calibrations";
  const q = useData<Result>(path + "?" + new URLSearchParams(scope)),
    d = q.data;
  if (!d) return <State error={q.error} retry={q.reload} />;
  return (
    <section className="ps ps-stack trace-review">
      <div>
        <h2>
          {d.status === "trusted" ? "The grader meets your quality checks" : "Keep reviewing answers by hand"}
        </h2>
        <p>{reviewAdvice(d.status, d.real_trace_ratio, d.cohen_kappa, d.j)}</p>
      </div>
      <div className="trace-answer">
        {[
          {
            label: "Real traces",
            value: percent(d.real_trace_ratio),
            met: d.real_trace_ratio >= 0.8,
            score: d.real_trace_ratio,
            goal: 0.8,
            min: 0,
            detail: "Goal · 80% from actual use",
          },
          {
            label: "Reviewer agreement",
            value: d.cohen_kappa == null ? "Needs reviews" : num(d.cohen_kappa),
            score: d.cohen_kappa,
            goal: 0.6,
            min: -1,
            met: d.cohen_kappa != null && d.cohen_kappa >= 0.6,
            detail:
              d.cohen_kappa == null ? "Ask two people to grade the same answers." : "Goal · 0.60 or higher",
          },
          {
            label: "Ability to spot errors",
            value: d.j == null ? "Needs examples" : num(d.j),
            score: d.j,
            goal: 0.2,
            min: -1,
            met: d.j != null && d.j >= 0.2,
            detail: d.j == null ? "Include both good and bad answers." : "Goal · 0.20 or higher",
          },
        ].map(({ label, value, met, detail, score, goal, min }) => (
          <div key={label} className="trace-check">
            {met ? (
              <CircleCheck aria-label="Meets goal" className="win" size={17} />
            ) : (
              <CircleDashed aria-label="Needs attention" size={17} />
            )}
            <div>
              <p>
                {label} <strong>{value}</strong>
              </p>
              {score != null && (
                <span aria-hidden className="trace-score" data-met={met}>
                  <i style={{ width: ((Math.min(1, Math.max(min, score)) - min) / (1 - min)) * 100 + "%" }} />
                  <span style={{ left: ((goal - min) / (1 - min)) * 100 + "%" }} />
                </span>
              )}
              <small>{detail}</small>
            </div>
          </div>
        ))}
      </div>
      {d.theta_hat != null && (
        <p>
          Corrected pass rate over 30 days · {percent(d.theta_hat)}{" "}
          {d.ci95 && " · 95% confidence interval " + d.ci95.map(percent).join(" – ")}
        </p>
      )}
      <details className="inspection-details">
        <summary>How people and the grader scored each answer</summary>
        <p className="ps-muted">
          {suite} · {scope.model_id} · Held-out examples
        </p>
        <table className="ps-table">
          <thead>
            <tr>
              <th>Human</th>
              <th>Judge pass</th>
              <th>Judge fail</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <th>Pass</th>
              <td>TP · {d.counts.tp}</td>
              <td>FN · {d.counts.fn}</td>
            </tr>
            <tr>
              <th>Fail</th>
              <td>FP · {d.counts.fp}</td>
              <td>TN · {d.counts.tn}</td>
            </tr>
          </tbody>
        </table>
        <p>Cohen’s κ · {d.cohen_kappa == null ? "Needs paired reviews" : num(d.cohen_kappa)}</p>
        <p>Youden’s J · {d.j == null ? "Needs both classes" : num(d.j)}</p>
      </details>
      {d.values.map((v, i) => (
        <div key={i}>
          <strong>
            {v.name} · {human(v.tier)}
          </strong>
          <p>
            {money(v.net_value_usd)} net · {money(v.error_cost_usd)} error cost{" "}
            {v.risk && "· The grader repeatedly passed incorrect answers"}
          </p>
        </div>
      ))}
      {!session.read_only && session.role !== "viewer" && (
        <button
          className="btn"
          disabled={task.busy}
          onClick={() => void task.run(() => api(path, scope), "Calibration recorded")}
        >
          Record calibration
        </button>
      )}
      <div className="ps-split">
        <Select
          label="Export split"
          items={{ dev: "Development", test_held_out: "Held-out test" }}
          value={split}
          change={choose}
        />
        <button
          className="btn"
          disabled={task.busy}
          onClick={() =>
            void task.run(async () => {
              const response = await fetch(
                "/v1/evals/export-benchmark?" + new URLSearchParams({ ...scope, split }),
                { headers: requestHeaders() },
              );
              if (!response.ok) throw Error("Export failed.");
              const blob = await response.blob();
              if (!blob.size) throw Error("No graded reviews in this split.");
              const link = document.createElement("a");
              link.download = "prodspan-" + split + ".jsonl";
              link.href = URL.createObjectURL(blob);
              link.click();
              setTimeout(() => URL.revokeObjectURL(link.href), 2000);
            })
          }
        >
          Export CI benchmark JSONL
        </button>
      </div>
      {task.error && <p role="alert">{task.error}</p>}
    </section>
  );
}
