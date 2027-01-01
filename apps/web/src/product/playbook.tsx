"use client";
import { Button, Checkbox, Meter, SegmentedControl } from "@loreanai/chrome-ui";
import {
  Activity,
  ArrowUpRight,
  BookOpenCheck,
  BrainCircuit,
  BriefcaseBusiness,
  CalendarDays,
  ChartNoAxesCombined,
  CheckCheck,
  CircleCheck,
  CircleDot,
  CodeXml,
  FileText,
  GitCompareArrows,
  GitPullRequest,
  Globe,
  LayoutGrid,
  type LucideIcon,
  MessageSquareQuote,
  Radar,
  RefreshCw,
  Rocket,
  Scale,
  Search,
  Send,
  ShieldCheck,
  Terminal,
  TrendingUp,
  TriangleAlert,
  Undo2,
} from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useEffect, useId, useState } from "react";
import "./playbook.css";
import { PlanningReading } from "./planning-reading";
import "./evidence-reader.css";
import { api, useApp, useData } from "../shared";
import { answerText } from "./answer-text";
import type { Connection } from "./connections";
import { groupSources, SourceFilters, SourceSummary } from "./expert-sources";
import { nextPlanStep, planSteps, readableSources, roles } from "./playbook-model";
import {
  array,
  byName,
  CopyButton,
  Detail,
  Dialog,
  Field,
  human,
  Load,
  type Row,
  rec,
  Select,
  Status,
  Submit,
  safePath,
  str,
  useTask,
} from "./ui";

type Receipt = { handoff_id: string; status: string; summary?: string };
function branchIssue(branch: string) {
  if (!branch) return "";
  if (!/^[a-zA-Z0-9_./-]+$/.test(branch))
    return "Use letters, numbers, dots, slashes, underscores or hyphens.";
  if (
    branch.startsWith("-") ||
    branch.endsWith(".") ||
    branch.includes("..") ||
    branch.split("/").some((part) => !part || part.startsWith(".") || part.endsWith(".lock"))
  )
    return "Enter a valid branch name, for example feature/checkout.";
  return "";
}
function blockReason(book: Row) {
  switch (book.polygraph_verdict ?? book.polygraphVerdict) {
    case "vetoed_ungrounded":
      return "A key claim has no support. Check the sources and generate a new plan before sending it.";
    case "flagged_conflict":
      return "The sources disagree with part of this plan. Resolve the conflict before sending it.";
    default:
      return "";
  }
}

function Handoff({
  book,
  id,
  close,
  update,
}: {
  book: Row;
  id: string;
  close: () => void;
  update: (value: Receipt) => void;
}) {
  const { go, session } = useApp();
  const q = useData<Connection[]>("/v1/ai/connections");
  const live =
    q.data?.filter(
      (c) =>
        c.status === "connected" &&
        c.enabled !== false &&
        (session.role === "owner" || !c.created_by || c.created_by === session.user.id) &&
        ["cli_agent_bridge", "mcp_external_client"].includes(c.connection_kind),
    ) ?? [];
  const [chosen, choose] = useState<string>();
  const [branch, setBranch] = useState("");
  const issue = branchIssue(branch);
  const blocked = blockReason(book);
  const single = live.length === 1 ? live[0]?.id : undefined;
  useEffect(() => {
    if (chosen === undefined && single) choose(single);
  }, [chosen, single]);
  const agent = live.find((c) => c.id === chosen);
  const body = rec(book.agent_handoff_payload ?? book.agentHandoffPayload);
  const task = useTask();
  const review = (
    <Detail heading="Review handoff" initial>
      <strong>{str(book.title, "Decision playbook")}</strong>
      <pre>
        {str(
          body.ordered_engineering_prompt ?? body.orderedEngineeringPrompt,
          str(book.summary ?? book.executiveRationale),
        )}
      </pre>
      {array(
        rec(book.role_instructions_json ?? book.role_instructions ?? book.roleInstructions).product_engineer,
      ).map((item, i) => (
        <div key={i} className="ps-stack tight">
          <b>{str(rec(item).title)}</b>
          <p>{str(rec(item).concrete_action ?? rec(item).concreteAction)}</p>
        </div>
      ))}
      <Evidence
        citations={
          book.citations_json ?? book.evidence_citations ?? book.evidenceCitations ?? book.citationIds
        }
      />
    </Detail>
  );
  return (
    <Dialog
      title="Send plan to a connected agent"
      close={() => {
        if (!task.busy) close();
      }}
      width={520}
    >
      <div className="ps-notice">
        <ShieldCheck />
        The agent will receive this plan and the reports it uses. Review its proposed work on your device
        before allowing any changes.
      </div>
      {blocked && (
        <div className="ps-notice ps-danger" role="alert">
          {blocked}
        </div>
      )}
      <Load query={q}>
        {!live.length ? (
          <div className="ps-stack">
            <p>No connected agents are available for this account.</p>
            {review}
            <button type="button" className="ps-link" disabled={q.refreshing} onClick={q.reload}>
              <RefreshCw /> {q.refreshing ? "Checking connections…" : "Check again"}
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => {
                close();
                go("/settings/ai");
              }}
            >
              <Terminal />
              Connect an agent
            </button>
          </div>
        ) : (
          <form
            className="ps-stack playbook-dispatch"
            aria-busy={task.busy}
            onSubmit={(e) => {
              e.preventDefault();
              if (!agent || issue || blocked || task.busy || q.refreshing) return;
              void task.run(async () => {
                const receipt = await api<Receipt>("/v1/ai/handoff", {
                  playbook_id: id,
                  connection_id: agent.id,
                  target_agent: agent.provider_or_agent,
                  require_live: true,
                  repo_branch: branch || undefined,
                });
                update(receipt);
                close();
              }, "Plan sent for local review");
            }}
          >
            <Field label="Connected agent">
              <Select
                label="Connected agent"
                items={{ "": "Choose an agent", ...byName(live) }}
                value={agent?.id || ""}
                disabled={task.busy}
                change={choose}
              />
            </Field>
            {chosen && !agent && (
              <p role="alert" className="ps-critical">
                This agent disconnected. Choose another to continue.
              </p>
            )}
            <div className="ps-row playbook-destination" role="status">
              <Terminal size={15} />
              <span className="ps-grow">
                {q.refreshing
                  ? "Checking connections…"
                  : agent
                    ? human(agent.provider_or_agent) +
                      " · " +
                      (agent.connection_kind === "cli_agent_bridge" ? "Agent bridge" : "MCP client")
                    : "Select a connected agent to continue."}
              </span>
              <button
                className="icon-btn"
                aria-label="Refresh connected agents"
                title="Refresh connected agents"
                type="button"
                disabled={q.refreshing || task.busy}
                onClick={q.reload}
              >
                <RefreshCw />
              </button>
            </div>
            <Field label="Repository branch" hint="Leave blank to use the current branch.">
              <input
                name="branch"
                value={branch}
                placeholder="feature/checkout"
                autoCapitalize="none"
                spellCheck={false}
                maxLength={120}
                autoComplete="off"
                aria-invalid={!!issue}
                aria-describedby={issue ? "handoff-branch-issue" : undefined}
                disabled={task.busy}
                onChange={(e) => setBranch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  e.currentTarget.form
                    ?.querySelector<HTMLButtonElement>('button[type="submit"]:enabled')
                    ?.focus();
                }}
              />
            </Field>
            {issue && (
              <p id="handoff-branch-issue" role="alert" className="ps-critical">
                {issue}
              </p>
            )}
            {review}
            {task.error && (
              <p role="alert" className="ps-critical">
                {task.error}
              </p>
            )}
            <div className="ps-btns">
              <button type="button" className="btn" disabled={task.busy} onClick={close}>
                Cancel
              </button>
              <Submit busy={task.busy} disabled={!agent || !!issue || !!blocked || q.refreshing}>
                <Send />
                {agent ? "Send to " + agent.name : "Send to agent"}
              </Submit>
            </div>
          </form>
        )}
      </Load>
    </Dialog>
  );
}

const sourceIcons = new Map<string, LucideIcon>([
  ["Product activity", Activity],
  ["Customer feedback", MessageSquareQuote],
  ["Reported issue", CircleDot],
  ["Product metric", ChartNoAxesCombined],
  ["Product brief", FileText],
  ["Product decision", Scale],
  ["Competitor update", BriefcaseBusiness],
  ["Competitor change", GitPullRequest],
  ["Feature comparison", GitCompareArrows],
  ["Idea and buyer reports", Radar],
  ["Market research", Radar],
  ["Product traction", TrendingUp],
  ["Launch plan", Rocket],
  ["AI performance", BrainCircuit],
  ["Project files", CodeXml],
  ["Product website", Globe],
  ["Product surface", LayoutGrid],
]);

export function Evidence({
  citations,
  heading = "View sources",
  attribution,
  inline = false,
  reader = false,
}: {
  citations: unknown;
  heading?: string;
  attribution?: string;
  inline?: boolean;
  reader?: boolean;
}) {
  const { go } = useApp();
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<string>();
  const sources = readableSources(citations, safePath);
  if (!sources.length) return null;
  const reading = reader && !inline && heading === "View sources";
  const groups = reading ? groupSources(sources, sourceIcons) : [];
  const grouped = groups.length > 1 && sources.length > 3;
  const active = grouped ? groups.find(({ kind }) => kind === filter)?.kind : undefined;
  const searchable = reading && sources.length > 4;
  const term = searchable ? query.trim().toLowerCase() : "";
  const filtered = !!term || active !== undefined;
  const matches = sources.filter(
    ({ heading, text }) =>
      (active === undefined || heading === active) &&
      (!term || (heading + " " + text).toLowerCase().includes(term)),
  );
  const list = (
    <ul className="plan-sources">
      {matches.map(({ heading: kind, href, text, stale }, i) => {
        const Icon = sourceIcons.get(kind) ?? FileText;
        const follows = !!text && matches[i - 1]?.heading === kind;
        // Keep customer wording intact. Tool summaries delimit the subject with a middle dot.
        const split = kind === "Customer feedback" ? -1 : text.indexOf(" · ");
        const subject = split > 0 ? text.slice(0, split) : "";
        const excerpt = subject ? text.slice(split + 3) : text;
        const content = reading ? (
          <>
            <Icon size={17} aria-hidden />
            <span className="ps-source-copy">
              <strong className={follows ? "ps-visually-hidden" : undefined}>
                {kind || "Workspace record"}
              </strong>
              {subject && <bdi className="ps-source-subject">{subject}</bdi>}
              {excerpt && <bdi>{excerpt}</bdi>}
              {stale && (
                <small>
                  <TriangleAlert size={14} aria-hidden /> May be out of date
                </small>
              )}
            </span>
          </>
        ) : (
          <>
            {(kind || stale) && (
              <small>
                {kind}
                {stale && (kind ? " · " : "") + "May be out of date"}
              </small>
            )}
            {text && <span>{text}</span>}
          </>
        );
        return (
          <li key={i}>
            {href ? (
              <button type="button" onClick={() => go(href, { copilot: null })}>
                {content}
                <ArrowUpRight size={15} aria-hidden />
              </button>
            ) : (
              <div>{content}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
  if (inline) return list;
  const model = attribution && (
    <small className="ps-model-source">
      Answered by <bdi>{attribution}</bdi>
    </small>
  );
  return (
    <Detail heading={reading ? <SourceSummary sources={sources} groups={groups} /> : heading}>
      {reading ? (
        <div
          className="ps-source-reader"
          role="group"
          aria-label="Answer sources"
          onKeyDown={(event) => {
            if (event.defaultPrevented || event.key !== "Escape" || event.nativeEvent.isComposing) return;
            if (query) setQuery("");
            else if (active !== undefined) setFilter(undefined);
            else return;
            event.preventDefault();
          }}
        >
          {model}
          {(grouped || searchable) && (
            <div className="ps-source-credit">
              <span role="status" aria-atomic="true">
                {filtered
                  ? matches.length + " of " + sources.length + " sources"
                  : grouped
                    ? "Filter by type"
                    : groups[0]?.name}
              </span>
              {filtered && (
                <button
                  type="button"
                  onClick={(event) => {
                    const reader = event.currentTarget.closest(".ps-source-reader");
                    const target = reader?.querySelector<HTMLElement>('[aria-pressed="true"], input');
                    setFilter(undefined);
                    setQuery("");
                    target?.focus();
                  }}
                >
                  Show all
                </button>
              )}
            </div>
          )}
          {grouped && <SourceFilters groups={groups} active={active} select={setFilter} />}
          {searchable && (
            <label className="ps-source-search">
              <Search size={15} aria-hidden />
              <input
                type="search"
                aria-label="Search these sources"
                placeholder="Search these sources"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
          )}
          {matches.length ? list : <p>No matching sources. Try another word.</p>}
        </div>
      ) : (
        <>
          {model}
          {list}
        </>
      )}
    </Detail>
  );
}
const activeHandoff = (state: string) => ["queued", "dispatched", "in_progress"].includes(state);

const recommendations = new Map([
  ["build", "Build a small first version"],
  ["iterate", "Improve the current experience"],
  ["validate_first", "Test the idea first"],
  ["counter_competitor", "Test a response to the competitor"],
  ["defer", "Revisit this later"],
  ["kill", "Stop this work"],
  ["pivot", "Test a different approach"],
]);

function Horizon({ book }: { book: Row }) {
  const days = Number(book.horizon_days ?? book.horizonDays);
  const bet =
    (book.target_entity_type ?? book.targetEntityType) === "strategic_bet"
      ? str(book.target_entity_id ?? book.targetEntityId)
      : "";
  const forecast = useData<Row>(bet ? "/v1/bets/" + encodeURIComponent(bet) : null);
  const median = Number(book.duration_p50_days ?? forecast.data?.duration_p50_days);
  const high = Number(book.duration_p90_days ?? forecast.data?.duration_p90_days);
  const hasRange = median > 0 && high >= median;
  if (!(days > 0)) return null;
  const max = hasRange ? Math.max(high, days) : days;
  return (
    <div className="playbook-horizon">
      {!blockReason(book) && (
        <strong>
          {book.verdict === "build" &&
          (book.target_entity_type ?? book.targetEntityType) === "clustered_issue"
            ? "Test a small fix"
            : recommendations.get(str(book.verdict))}
        </strong>
      )}
      <span>
        <CalendarDays size={14} />
        Review after {days} {days === 1 ? "day" : "days"}
      </span>
      {hasRange && (
        <>
          <span className="playbook-rail" aria-hidden="true">
            <i style={{ width: (high / max) * 100 + "%" }} />
            <i style={{ width: (median / max) * 100 + "%" }} />
            <b style={{ left: (days / max) * 100 + "%" }} />
          </span>
          <span>
            Typical delivery {median}d · Allow up to {high}d for a 90% estimate
          </span>
        </>
      )}
    </div>
  );
}

function markdown(book: Row, done: string[]) {
  const days = str(book.horizon_days ?? book.horizonDays);
  const output = [
    "# " + answerText(book.title, "Decision playbook"),
    human(str(book.verdict, "draft")) + (days ? " · " + days + " days" : ""),
    answerText(book.summary ?? book.executiveRationale ?? book.executive_rationale),
  ];
  for (const [role, name] of Object.entries(roles)) {
    const steps = planSteps(book, [role]);
    if (!steps.length) continue;
    output.push("## " + name);
    for (const step of steps) {
      output.push(
        [(done.includes(step.code) ? "- [x] " : "- [ ] ") + step.title, step.action, step.doneWhen]
          .filter(Boolean)
          .join("\n  "),
      );
    }
  }
  const risks = array(book.anti_thesis_risks ?? book.antiThesisRisks);
  const stop = array(book.kill_criteria_json ?? book.kill_criteria ?? book.killCriteria);
  if (risks.length)
    output.push(
      "## Risks",
      ...risks.map((v) => "- " + str(rec(v).risk, str(v)) + " " + str(rec(v).mitigation)),
    );
  if (stop.length)
    output.push(
      "## When to stop",
      ...stop.map(
        (v) =>
          "- " +
          str(rec(v).condition, str(v)) +
          " " +
          str(rec(v).action_on_trigger ?? rec(v).actionOnTrigger),
      ),
    );
  const cited = readableSources(
    book.citations_json ?? book.evidence_citations ?? book.evidenceCitations ?? book.citationIds,
    safePath,
  );
  if (cited.length)
    output.push(
      "## Sources",
      ...cited.map((v) => "- " + (v.text || v.heading) + (v.stale ? " (may be out of date)" : "")),
    );
  return output.join("\n\n");
}

// Keep the receipt alive when switching away from the Playbook tab.
function useHandoff(book?: Row) {
  const [modal, show] = useState(false);
  const [unavailable, setUnavailable] = useState("");
  const [latest, setLatest] = useState<{ id: string; receipt: Receipt }>();
  const id = str(book?.id ?? book?.playbook_id ?? book?.playbookId);
  const ref = rec(book?.handoff_external_ref);
  const current = latest?.id === id ? latest.receipt : undefined;
  const handoffId = current?.handoff_id ?? str(ref.handoff_id);
  const status = current?.status ?? str(book?.handoff_status ?? book?.handoffStatus);
  const summary = current?.summary ?? (current ? "" : str(ref.summary));
  useEffect(() => {
    if (!handoffId || !activeHandoff(status) || handoffId === unavailable) return;
    let failures = 0;
    let active = true;
    let handle: number;
    const poll = async () => {
      try {
        const receipt = await api<Receipt>("/v1/ai/handoff/" + encodeURIComponent(handoffId));
        if (!active) return;
        failures = 0;
        setLatest({ id, receipt });
        if (!activeHandoff(receipt.status) || receipt.status !== status) return;
      } catch {
        // A short connection outage should not enable a duplicate dispatch.
        if (!active) return;
        if (++failures === 3) {
          setUnavailable(handoffId);
          return;
        }
      }
      handle = window.setTimeout(poll, 2000);
    };
    handle = window.setTimeout(poll, 2000);
    return () => {
      active = false;
      clearTimeout(handle);
    };
  }, [id, handoffId, status, unavailable]);
  const retry = unavailable && unavailable === handoffId ? () => setUnavailable("") : undefined;
  return { modal, show, status, summary, retry, update: (receipt: Receipt) => setLatest({ id, receipt }) };
}

type DispatchState = ReturnType<typeof useHandoff>;

function useChecklist(id: string) {
  const { session, toast } = useApp();
  const [done, mark] = useState<string[]>([]);
  const key = "prodspan.checklist." + session.workspace_id + "." + session.user.id + "." + id;
  useEffect(() => {
    try {
      mark(id ? array(JSON.parse(localStorage.getItem(key) || "[]")).map(String) : []);
    } catch {
      mark([]);
    }
  }, [id, key]);
  function setDone(code: string, checked: boolean) {
    const next = checked ? [...done, code] : done.filter((s) => s !== code);
    mark(next);
    if (id) {
      try {
        localStorage.setItem(key, JSON.stringify(next));
      } catch {
        toast("This browser couldn’t save checklist progress. It will reset when you leave.");
      }
    }
  }
  return { done, setDone };
}

function StepRoute({
  steps,
  done,
  selected,
  inspect,
}: {
  steps: ReturnType<typeof planSteps>;
  done: string[];
  selected: string;
  inspect: (code: string) => void;
}) {
  const marker = useId();
  const reduce = useReducedMotion();
  return (
    <div className="step-route" role="group" aria-label="Preview playbook steps">
      {steps.map((step, i) => {
        const checked = done.includes(step.code);
        const current = selected === step.code;
        const label =
          "Step " + (i + 1) + " of " + steps.length + ", " + step.title + (checked ? ", completed" : "");
        return (
          <button
            type="button"
            key={step.code}
            aria-pressed={current}
            aria-description={"Step " + (i + 1) + " of " + steps.length + (checked ? ", completed" : "")}
            title={label}
            data-complete={checked}
            tabIndex={current ? 0 : -1}
            onClick={() => inspect(step.code)}
            onKeyDown={(e) => {
              if (e.ctrlKey || e.altKey || e.metaKey) return;
              const next =
                e.key === "ArrowRight"
                  ? i + 1
                  : e.key === "ArrowLeft"
                    ? i - 1
                    : e.key === "Home"
                      ? 0
                      : e.key === "End"
                        ? steps.length - 1
                        : null;
              if (next === null) return;
              e.preventDefault();
              e.stopPropagation();
              const target = steps[next];
              if (!target) return;
              inspect(target.code);
              e.currentTarget.parentElement?.querySelectorAll("button")[next]?.focus();
            }}
          >
            {current && (
              <motion.span
                className="step-marker"
                aria-hidden
                layoutId={reduce ? undefined : marker}
                transition={{ type: "spring", stiffness: 465, damping: 36 }}
              />
            )}
            <b>{checked ? <CircleCheck aria-hidden size={16} /> : i + 1}</b> <span>{step.title}</span>
          </button>
        );
      })}
    </div>
  );
}

export function PlaybookCard({
  book,
  dispatch,
  checklist,
  inAnswer,
  regenerate,
}: {
  book: Row;
  dispatch?: DispatchState;
  checklist?: ReturnType<typeof useChecklist>;
  inAnswer?: boolean;
  regenerate?: { make: () => void; busy: boolean };
}) {
  const { session } = useApp();
  const id = str(book.id ?? book.playbook_id ?? book.playbookId);
  const [chosenRole, setRole] = useState<string>();
  const [preview, inspect] = useState<{ id: string; code: string }>();
  const [lastStep, setLastStep] = useState<{ id: string; code: string }>();
  const local = useHandoff(dispatch ? undefined : book);
  const { modal, show, status, summary, retry, update } = dispatch ?? local;
  const canSend = !session.read_only && ["owner", "product_lead", "engineer"].includes(session.role);
  const blocked = blockReason(book);
  const localChecklist = useChecklist(checklist ? "" : id);
  const { done, setDone } = checklist ?? localChecklist;
  const role =
    chosenRole ??
    nextPlanStep(book, done)?.group ??
    ((book.target_entity_type ?? book.targetEntityType) === "gtm_launch_blueprint" ? "gtm_growth" : "pm_cpo");
  const solo = !session.activation_tier || session.activation_tier === "core_pulse";
  const selectedRole = solo && role !== "gtm_growth" ? "pm_cpo" : role;
  const groups =
    solo && selectedRole === "pm_cpo" ? ["pm_cpo", "product_engineer", "design_research"] : [selectedRole];
  const steps = planSteps(book, groups);
  const pendingSteps = steps.filter((step) => !done.includes(step.code));
  const next = pendingSteps[0];
  const displayed = (preview?.id === id && steps.find((step) => step.code === preview.code)) || next;
  const estimatedHours = pendingSteps.every(
    ({ hours }) => Number.isFinite(Number(hours)) && Number(hours) > 0,
  )
    ? pendingSteps.reduce((sum, step) => sum + Number(step.hours), 0)
    : 0;
  const risks = array(book.anti_thesis_risks ?? book.antiThesisRisks);
  const stop = array(book.kill_criteria_json ?? book.kill_criteria ?? book.killCriteria);
  const complete = steps.length - pendingSteps.length;
  const undo =
    !blocked &&
    lastStep?.id === id &&
    done.includes(lastStep.code) &&
    steps.find((s) => s.code === lastStep.code);
  function check(code: string, checked: boolean) {
    inspect(undefined);
    setRole(selectedRole);
    setDone(code, checked);
    setLastStep(checked ? { id, code } : undefined);
  }
  const undoAction = undo && (
    <button
      type="button"
      className="btn ghost"
      title={undo.title}
      aria-label={"Undo completion of " + undo.title}
      onClick={() => check(undo.code, false)}
    >
      <Undo2 aria-hidden /> Undo
    </button>
  );
  return (
    <div className="ps ps-stack ps-playbook">
      <div className="ps-split playbook-heading">
        <h3>{answerText(book.title, "Decision playbook")}</h3>
        <CopyButton text={markdown(book, done)} label="Copy playbook as Markdown" />
      </div>
      <p>{answerText(book.summary ?? book.executiveRationale ?? book.executive_rationale)}</p>
      {blocked && (
        <div className="ps-notice ps-danger" role="alert">
          {blocked}
        </div>
      )}
      <Horizon book={book} />
      <SegmentedControl
        size="sm"
        className="playbook-roles"
        aria-label="Playbook role"
        items={Object.entries(solo ? { pm_cpo: "Build", gtm_growth: "Grow" } : roles).map(
          ([value, label]) => ({ value, label }),
        )}
        onValueChange={(role) => {
          inspect(undefined);
          setRole(role);
        }}
        value={selectedRole}
      />
      {steps.length > 0 && (
        <div className="playbook-progress" data-complete={complete === steps.length}>
          <Meter
            aria-label="Completed steps"
            value={complete}
            max={steps.length}
            segments={steps.length}
            showValue={false}
          />
          <span role="status">
            {complete === steps.length && <CircleCheck aria-hidden size={14} />}
            <span>
              {complete} of {steps.length} done
            </span>
            {estimatedHours > 0 && (
              <span>
                ·{" "}
                <PlanningReading
                  value={estimatedHours.toLocaleString("en-US", { maximumFractionDigits: 2 })}
                />
                h left
              </span>
            )}
          </span>
        </div>
      )}
      {!steps.length && (
        <p className="ps-muted" role="status">
          No steps assigned to this role.
        </p>
      )}
      {next && steps.length > 1 && !blocked && (
        <StepRoute
          steps={steps}
          done={done}
          selected={displayed!.code}
          inspect={(code) => inspect({ id, code })}
        />
      )}
      {next && displayed && !blocked && (
        <div className="playbook-focus">
          <div aria-live="polite" aria-atomic="true">
            <div key={displayed.code} className="ps-stack tight">
              <small>
                {displayed === next ? "Next step" : done.includes(displayed.code) ? "Completed" : "Preview"}
                {displayed.hours && " · " + displayed.hours + "h"}
              </small>
              <strong>{displayed.title}</strong>
              {displayed.action && <p>{displayed.action}</p>}
              {displayed.doneWhen && (
                <small className="ps-row">
                  <CheckCheck aria-hidden size={15} />
                  {displayed.doneWhen}
                </small>
              )}
            </div>
          </div>
          <div className="ps-line">
            {displayed === next ? (
              <button type="button" className="btn primary" onClick={() => check(next.code, true)}>
                <CircleCheck aria-hidden /> Mark step complete
              </button>
            ) : (
              <button type="button" className="btn" onClick={() => inspect(undefined)}>
                <Undo2 aria-hidden /> Back to next step
              </button>
            )}
            {displayed === next && undoAction}
          </div>
        </div>
      )}
      {!next && !!steps.length && (
        <div className="ps-line playbook-complete">
          <p>These steps are done. Check the results against your goal.</p>
          {undoAction}
        </div>
      )}
      {steps.length > 0 && (
        <Detail heading="Review checklist">
          <ol className="ps-steps" key={role}>
            {steps.map((step) => (
              <li key={step.code} data-done={done.includes(step.code)}>
                <div className="ps-row">
                  <Checkbox
                    checked={done.includes(step.code)}
                    disabled={!!blocked}
                    onCheckedChange={(checked) => check(step.code, checked === true)}
                  >
                    <strong>{step.title}</strong>
                  </Checkbox>
                  {step.hours && <small>{step.hours}h</small>}
                </div>
                {step.action && <p>{step.action}</p>}
                {step.doneWhen && (
                  <small>
                    <CheckCheck aria-hidden />
                    {step.doneWhen}
                  </small>
                )}
              </li>
            ))}
          </ol>
          <small>
            {id ? "Checkmarks are saved in this browser." : "Checkmarks last while this answer is open."}
          </small>
        </Detail>
      )}
      {risks.length > 0 && (
        <Detail heading="What could go wrong">
          {risks.map((v, i) => (
            <div key={i} className="ps-block">
              <div className="ps-line">
                <strong>{answerText(rec(v).risk ?? v)}</strong>
                {str(rec(v).severity) && <Status state={str(rec(v).severity)} />}
              </div>
              <p>{answerText(rec(v).mitigation)}</p>
            </div>
          ))}
        </Detail>
      )}
      {stop.length > 0 && (
        <Detail heading="When to stop">
          {stop.map((v, i) => {
            const s = rec(v);
            const d = str(s.checkpoint_days ?? s.checkpointDays);
            return (
              <div className="ps-notice playbook-stop" key={i}>
                <TriangleAlert />
                <span>
                  {d && <strong>Day {d} · </strong>}
                  {answerText(s.condition ?? v)}{" "}
                  <span className="stop-action">{answerText(s.action_on_trigger ?? s.actionOnTrigger)}</span>
                </span>
              </div>
            );
          })}
        </Detail>
      )}
      {!inAnswer && (
        <Evidence
          citations={
            book.citations_json ?? book.evidence_citations ?? book.evidenceCitations ?? book.citationIds
          }
        />
      )}
      {id && (
        <div className="ps-line playbook-handoff">
          {canSend && (
            <Button
              size="sm"
              finish="smoked"
              leadingIcon={<Send size={15} />}
              onClick={() => show(true)}
              disabled={activeHandoff(status) || !!blocked}
            >
              Send to agent
            </Button>
          )}
          {retry ? (
            <button type="button" className="btn" onClick={retry}>
              <RefreshCw />
              Retry status check
            </button>
          ) : (
            status &&
            status !== "not_dispatched" && (
              <span role="status">
                <Status state={status} />
              </span>
            )
          )}
          {regenerate && (
            <button
              type="button"
              className="btn"
              disabled={regenerate.busy || activeHandoff(status)}
              onClick={regenerate.make}
            >
              <RefreshCw />
              {regenerate.busy ? "Updating…" : "Generate again"}
            </button>
          )}
        </div>
      )}
      {summary && (
        <Detail heading="Agent reply" initial>
          <p className="ps-prose">{answerText(summary)}</p>
        </Detail>
      )}
      {modal && <Handoff book={book} id={id} update={update} close={() => show(false)} />}
    </div>
  );
}

export function usePlanProgress(entityType: string, entityId: string) {
  const { params } = useApp();
  const args = new URLSearchParams({ target_entity_type: entityType, target_entity_id: entityId });
  const query = useData<Row[]>(entityId ? "/v1/ai/playbooks?" + args : null);
  const [generated, setGenerated] = useState<Row>();
  const version = params.get("playbook");
  const matching =
    query.data?.find((b) => b.id === version && b.target_entity_id === entityId) ??
    query.data?.find((b) => b.target_entity_id === entityId);
  const book = generated?.target_entity_id === entityId ? generated : matching;
  const checklist = useChecklist(str(book?.id ?? book?.playbook_id ?? book?.playbookId));
  const blocked = !!(book && blockReason(book));
  const nextStep = book && !blocked ? nextPlanStep(book, checklist.done) : undefined;
  return { query, book, setGenerated, checklist, blocked, nextStep };
}

export function usePlaybook(entityType: string, entityId: string) {
  const { session } = useApp();
  const canWrite = !session.read_only && ["owner", "product_lead", "engineer"].includes(session.role);
  const task = useTask();
  const { query, book, setGenerated, checklist, blocked, nextStep } = usePlanProgress(entityType, entityId);
  const handoff = useHandoff(book);
  const pending = activeHandoff(handoff.status);
  const make = (openDispatch = false) =>
    task.run(async () => {
      const next = await api<Row>("/v1/ai/playbooks", {
        target_entity_type: entityType,
        target_entity_id: entityId,
      });
      setGenerated({ ...next, target_entity_id: entityId });
      handoff.show(openDispatch);
      query.reload();
    });
  return {
    book,
    checklist,
    nextStep,
    blocked,
    query,
    make,
    busy: task.busy,
    error: task.error,
    canWrite,
    pending,
    dispatch: () => (book ? handoff.show(true) : make(true)),
    handoff,
  };
}

export function Playbook({ entityType, entityId }: { entityType: string; entityId: string }) {
  return <PlaybookContent model={usePlaybook(entityType, entityId)} />;
}

export function PlaybookContent({ model }: { model: ReturnType<typeof usePlaybook> }) {
  const { query: q, book, make, busy, error, handoff, canWrite } = model;
  return (
    <section className="ps ps-stack playbook-content">
      <Load query={q} rows={3}>
        {book ? (
          <PlaybookCard
            key={str(book.id)}
            book={book}
            dispatch={handoff}
            checklist={model.checklist}
            regenerate={canWrite ? { make: () => void make(), busy } : undefined}
          />
        ) : (
          <div className="ps-stack playbook-empty">
            <div className="ps-line">
              <BookOpenCheck />
              <strong>Decision playbook</strong>
            </div>
            <p className="ps-muted">
              {canWrite
                ? "Create a checklist for this decision. See what to try first, how to check the result and when to stop. Nothing is sent or changed."
                : "No playbook has been generated yet."}
            </p>
            {canWrite && (
              <div>
                <Button
                  size="sm"
                  finish="smoked"
                  leadingIcon={<CircleCheck size={15} />}
                  loading={busy}
                  onClick={() => void make()}
                >
                  Generate playbook
                </Button>
              </div>
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="ps-critical">
            {error}
          </p>
        )}
      </Load>
    </section>
  );
}
/** Prepare an up-to-date plan on demand. Only the agent review form can dispatch it. */
export function GrowthHandoff({ id }: { id: string }) {
  const { session } = useApp();
  const [book, save] = useState<Row>();
  const current = book?.target_entity_id === id ? book : undefined;
  const { modal, show, status, update, retry, summary } = useHandoff(current);
  const task = useTask();
  if (session.read_only || session.role === "viewer" || !id) return null;
  const pending = activeHandoff(status);
  return (
    <>
      <button
        className="btn"
        type="button"
        disabled={pending || task.busy}
        onClick={() =>
          void task.run(async () => {
            const result = await api<Row>("/v1/ai/playbooks", {
              target_entity_type: "gtm_launch_blueprint",
              target_entity_id: id,
            });
            save({ ...result, target_entity_id: id });
            show(true);
          })
        }
      >
        <Send aria-hidden /> {task.busy ? "Preparing plan…" : pending ? "Plan sent" : "Review agent plan"}
      </button>
      {task.error && (
        <span className="ps-critical" role="alert">
          {task.error}
        </span>
      )}
      {retry && (
        <button className="ps-link" type="button" onClick={retry}>
          Retry status check
        </button>
      )}
      {status && status !== "not_dispatched" && (
        <span role="status">
          <Status state={status} />
        </span>
      )}
      {summary && (
        <Detail heading="Agent reply">
          <p className="ps-prose">{answerText(summary)}</p>
        </Detail>
      )}
      {modal && current && (
        <Handoff book={current} id={str(current.id)} update={update} close={() => show(false)} />
      )}
    </>
  );
}
