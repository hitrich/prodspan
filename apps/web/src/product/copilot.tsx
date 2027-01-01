"use client";

import { Button, KeyHint } from "@loreanai/chrome-ui";
import {
  ArrowLeft,
  ArrowUp,
  ArrowUpRight,
  BookOpen,
  Calculator,
  ChartNoAxesCombined,
  Check,
  ChevronDown,
  ChevronsLeftRight,
  ClipboardCheck,
  Compass,
  CornerDownLeft,
  Cpu,
  FilePenLine,
  Flag,
  FlaskConical,
  GitBranch,
  Globe,
  History,
  type LucideIcon,
  MessageSquareText,
  PanelRightClose,
  PanelsTopLeft,
  Pause,
  Pin,
  PinOff,
  Play,
  Plus,
  Radar,
  Rocket,
  ScanSearch,
  Search,
  Signpost,
  Square,
  Terminal,
  Trash2,
  TriangleAlert,
  X,
} from "lucide-react";
import { type CSSProperties, Fragment, useEffect, useRef, useState } from "react";
import type { Surface } from "../core/models";
import { surfaceWebsiteBadge } from "../core/surface-website";
import { ranges } from "../core/time";
import { defaultFrom } from "../core/url";
import { Guidance } from "../guidance";
import { ExpertCompanion, Mascot, useExpertHelper, useHelpers } from "../helpers/companions";
import { crew, type Id } from "../helpers/crew";
import { api, num, requestHeaders, useApp, useData, useMedia } from "../shared";
import { answerText } from "./answer-text";
import { type Connection, copilotConnectionState } from "./connection-forms";
import { betForQuestion, capture } from "./context";
import { LiveLookups, type Lookup, recordLookup, toolPhaseLabel } from "./copilot-activity";
import { LensPicker, lenses } from "./copilot-lens";
import { ExpertAnswer } from "./expert-answer";
import { extractSavedCards, resolveAnswerContext } from "./expert-context";
import { QuestionDeck, SpecialistRail } from "./expert-prompts";
import { newId } from "./id";
import { usePages, useSearchTerm } from "./pages";
import { analysisStream, type Frame } from "./stream";
import { array, Detail, Dialog, date, human, Load, type Row, rec, str, useTask, value } from "./ui";
import "./copilot.css";
import "./conversation.css";

const aliases: Record<string, string> = {
  cpo: "cpo_skeptic",
  ost: "discovery_coach",
  dhm: "competitive_strategist",
  lno: "outcome_auditor",
  cfo: "unit_economics_cfo",
  spec: "spec_eval_architect",
  gtm: "gtm_launch_director",
};
const commands: Record<string, [alias: string, title: string, prompt: string]> = {
  "/critique": [
    "cpo",
    "Assess product risks",
    "What are the value, usability, feasibility and viability risks of this decision?",
  ],
  "/dhm": [
    "dhm",
    "Compare the cost and benefit",
    "Score this change on delight, defensibility and margin impact.",
  ],
  "/margin": [
    "cfo",
    "Simulate gross margin",
    "Simulate the gross margin impact of reducing retries and improving prompt caching.",
  ],
  "/counter": [
    "dhm",
    "Review competitor moves",
    "Which competitor changes matter to our customers, and how should we respond?",
  ],
  "/spec": [
    "spec",
    "Draft a release specification",
    "Draft a spec with a clear pass or fail test. What should we watch after release?",
  ],
  "/lno": [
    "lno",
    "Find bets that missed targets",
    "Which shipped bets missed their targets? Identify what to stop.",
  ],
  "/playbook": [
    "cpo",
    "Build a decision playbook",
    "Generate a decision playbook with steps for product, engineering and design.",
  ],
  "/mutate": [
    "ost",
    "Refine the opportunity tree",
    "Propose one small change to this opportunity tree and explain why.",
  ],
  "/radar": [
    "gtm",
    "Find an idea worth testing",
    "Which idea solves a problem buyers would pay to fix? Show why they would switch and what might stop them.",
  ],
  "/pivot": [
    "gtm",
    "Find out why growth slowed",
    "Should we pivot or focus on distribution? Check retained cohorts and compare the smallest tests.",
  ],
  "/launch": [
    "gtm",
    "Review launch spend",
    "Where is this launch losing customers? Check activation and acquisition cost before increasing spend.",
  ],
  "/sql": [
    "ost",
    "Check the reports behind this",
    "What are customers reporting? Which patterns are worth investigating and what might we be missing?",
  ],
  "/website": [
    "cpo",
    "Critique our product website",
    "Inspect our product website and onboarding flow. What are the highest-leverage positioning, UX, or activation improvements we should prioritize next?",
  ],
};
function CommandPreview({ command }: { command: string }) {
  const entry = commands[command];
  const lens = (entry && aliases[entry[0]]) || "cpo_skeptic";
  const member = useExpertHelper(lens);
  if (!entry) return null;
  return (
    <div className="ps-command-preview" key={command} aria-hidden="true" style={voiceColor(member)}>
      <Mascot id={member} />
      <div>
        <strong>
          {crew[member].name} · {lenses[lens]}
        </strong>
        <span>{entry[2]}</span>
      </div>
    </div>
  );
}
const suggested: Record<string, string[]> = {
  auto: ["/website", "/playbook", "/radar"],
  cpo_skeptic: ["/website", "/critique", "/playbook"],
  discovery_coach: ["/sql", "/mutate", "/website"],
  competitive_strategist: ["/dhm", "/counter"],
  outcome_auditor: ["/lno", "/playbook"],
  unit_economics_cfo: ["/margin", "/sql"],
  spec_eval_architect: ["/spec", "/playbook"],
  gtm_launch_director: ["/launch", "/radar", "/pivot"],
};
const suggestionIcons: Record<string, LucideIcon> = {
  "/website": Globe,
  "/playbook": BookOpen,
  "/radar": FlaskConical,
  "/margin": Calculator,
  "/critique": TriangleAlert,
  "/sql": MessageSquareText,
  "/mutate": GitBranch,
  "/dhm": Compass,
  "/counter": Radar,
  "/lno": Flag,
  "/spec": ClipboardCheck,
  "/launch": Rocket,
  "/pivot": Signpost,
};
function commandIcon(command: string) {
  const Icon = suggestionIcons[command] ?? Compass;
  return <Icon size={16} aria-hidden />;
}
const threads = "/v1/expert/threads";
const phases: Record<string, string> = {
  meta: "Checking this view…",
  context_bound: "Checking customer reports…",
  step_redirected: "Following your plan…",
  ui_card_reserve: "Preparing analysis…",
  text_delta: "Writing answer…",
  ui_card: "Checking sources…",
  citation_audit: "Saving reply…",
};
type Thread = {
  id: string;
  title: string;
  lens: string;
  helper_id?: string;
  updated_at?: string;
  messages?: Row[];
};
function HistoryTitle({ title, term }: { title: string; term: string }) {
  const start = term ? title.toLowerCase().indexOf(term.toLowerCase()) : -1;
  if (start < 0) return <span>{title}</span>;
  const end = start + term.length;
  return (
    <span>
      {title.slice(0, start)}
      <mark>{title.slice(start, end)}</mark>
      {title.slice(end)}
    </span>
  );
}

type Draft = { text: string; helperId: Id; lens: string };
function speakerId(id: unknown): Id | undefined {
  return typeof id === "string" && Object.hasOwn(crew, id) ? (id as Id) : undefined;
}
type Turn = {
  question: string;
  helperId: Id;
  lens: string;
  blocks: Record<string, { text: string; kind: string }>;
  cards: Record<string, Row>;
  lookups: Lookup[];
  meta: Row;
  audit: Row;
  done: Row;
  actions: Row[];
  error: string;
  complete: boolean;
};
function empty(question: string, helperId: Id, lens: string): Turn {
  return {
    question,
    helperId,
    lens,
    blocks: {},
    cards: {},
    lookups: [],
    meta: {},
    audit: {},
    done: {},
    actions: [],
    error: "",
    complete: false,
  };
}
function reduceFrame(t: Turn, frame: Frame): Turn {
  const { event, data: d } = frame;
  switch (event) {
    case "meta":
      return { ...t, helperId: speakerId(d.helperId) ?? t.helperId, meta: d };
    case "polygraph_audit":
      return { ...t, meta: { ...t.meta, verdict: d.verdict } };
    case "checkpoint_reached":
      return { ...t, meta: { ...t.meta, waiting: d.reason !== "budget_70_pct_warn" } };
    case "step_redirected":
      return { ...t, meta: { ...t.meta, waiting: false, plan: d.plan } };
    case "plan_proposed":
    case "context_bound":
      return { ...t, meta: { ...t.meta, ...d } };
    case "tool_start":
    case "tool_result":
      return { ...t, lookups: recordLookup(t.lookups, frame) };
    case "text_delta": {
      const id = str(d.blockId, "text"),
        prev = t.blocks[id];
      return {
        ...t,
        blocks: {
          ...t.blocks,
          [id]: {
            text: (prev?.text || "") + str(d.delta),
            kind: str(d.epistemicClass, prev?.kind || "ai_synthesis"),
          },
        },
      };
    }
    case "ui_card_reserve":
    case "ui_card_patch":
    case "ui_card": {
      const id = str(d.cardId, str(d.cardType)),
        prev = t.cards[id] ?? {};
      return {
        ...t,
        cards: {
          ...t.cards,
          [id]: {
            ...prev,
            ...d,
            payload: { ...rec(prev.payload), ...rec(d.patch), ...rec(d.payload) },
            waiting: event !== "ui_card",
          },
        },
      };
    }
    case "proposed_action":
      return { ...t, actions: [...t.actions, d] };
    case "citation_audit":
      return { ...t, audit: d };
    case "done":
      return { ...t, done: d, complete: true };
    case "error":
      return { ...t, error: str(d.message, "Analysis could not finish."), complete: true };
    default:
      return t;
  }
}

function FindingAnswer() {
  return (
    <div className="ps-finding" aria-hidden="true">
      <span />
      <span />
      <span />
    </div>
  );
}

function SteerablePlanTree({ meta, step, lookups }: { meta: Row; step: number; lookups: Lookup[] }) {
  const { session } = useApp(),
    task = useTask();
  const [paused, pause] = useState(!!meta.waiting);
  const plan = rec(meta.plan);
  const choices = useRef({
    synthesize: plan.synthesize !== false,
    propose: plan.propose !== false,
    guidance: str(plan.guidance),
  });
  useEffect(() => pause(!!meta.waiting), [meta.waiting]);
  if (session.role === "viewer" || session.read_only)
    return lookups.length ? <LiveLookups lookups={lookups} /> : <FindingAnswer />;
  const base = "/v1/ai/threads/" + meta.threadId + "/checkpoints/" + meta.checkpointId + "/";
  return (
    <section className="ps-stack tight ps-plan" aria-label="Analysis plan" data-paused={paused}>
      <div className="ps-plan-line">
        <ol className="ps-plan-path" aria-label="Analysis steps">
          {["Check", "Compare", "Answer"].map((label, index) => {
            const Icon =
              step > index
                ? Check
                : index === 0
                  ? ScanSearch
                  : index === 1
                    ? ChartNoAxesCombined
                    : MessageSquareText;
            return (
              <li key={label} aria-current={step === index ? "step" : undefined} data-finished={step > index}>
                <span>
                  <Icon key={step > index ? "done" : "step"} size={15} aria-hidden />
                </span>
                {label}
              </li>
            );
          })}
        </ol>
        <button
          className="btn"
          disabled={task.busy}
          onClick={() =>
            void task.run(async () => {
              await api(base + (paused ? "resume" : "pause"), paused ? choices.current : {});
              pause(!paused);
            })
          }
        >
          {paused ? <Play aria-hidden size={14} fill="currentColor" /> : <Pause aria-hidden size={14} />}
          {paused ? "Resume" : "Pause"}
        </button>
      </div>
      {paused && (
        <div className="ps-plan-choices">
          <label className="ps-plan-guidance">
            <span>What should the answer focus on?</span>
            <textarea
              className="field"
              rows={2}
              aria-label="Steer analysis"
              placeholder="Focus on the customers who reported this first"
              defaultValue={choices.current.guidance}
              maxLength={600}
              onChange={(e) => {
                choices.current.guidance = e.target.value;
              }}
            />
          </label>
          <label>
            <input
              type="checkbox"
              defaultChecked={choices.current.synthesize}
              onChange={(e) => {
                choices.current.synthesize = e.target.checked;
              }}
            />
            <Cpu size={16} aria-hidden />
            <span>Use connected AI when available</span>
          </label>
          <label>
            <input
              type="checkbox"
              defaultChecked={choices.current.propose}
              onChange={(e) => {
                choices.current.propose = e.target.checked;
              }}
            />
            <FilePenLine size={16} aria-hidden />
            <span>Allow requested drafts for my review</span>
          </label>
        </div>
      )}
      {task.error && <small role="alert">{task.error}</small>}
      <LiveLookups lookups={lookups} />
    </section>
  );
}
function Speaker({ id, compact }: { id: Id; compact?: boolean }) {
  return (
    <div className={compact ? "ps-speaker ps-visually-hidden" : "ps-speaker"}>
      {!compact && <Mascot id={id} still />}
      <strong title={crew[id].opening}>{crew[id].name}</strong>
    </div>
  );
}

function voiceColor(id?: Id) {
  return id ? ({ "--ps-voice": crew[id].accent } as CSSProperties) : undefined;
}

function Reply({
  turn: t,
  edit,
  compact,
  needsLocalCliSetup,
}: {
  turn: Turn;
  edit?: () => void;
  compact: boolean;
  needsLocalCliSetup?: boolean;
}) {
  const rawCards = Object.values(t.cards);
  const refs = rec(t.audit.citations);
  const { groundingBasis, contextSources, renderableCards } = resolveAnswerContext({
    meta: t.meta,
    audit: t.audit,
    done: t.done,
    cards: rawCards,
    refs,
  });
  const text = Object.values(t.blocks)
    .map((block) => block.text)
    .join("\n\n");
  const model = str(t.done.modelId ?? t.meta.modelId);
  return (
    <div className="ps-stack ps-turn" data-helper-id={t.helperId} style={voiceColor(t.helperId)}>
      <strong className="ps-question">{t.question}</strong>
      <Speaker id={t.helperId} compact={compact} />
      {t.error ? (
        <div role="alert" className="ps-notice ps-danger">
          {answerText(t.error, "The answer couldn’t be completed. Try asking again.")}
          {edit && (
            <button type="button" className="ps-link" onClick={edit}>
              Edit with {crew[t.helperId].name}
            </button>
          )}
        </div>
      ) : t.complete ? (
        <ExpertAnswer
          text={text}
          cards={renderableCards}
          refs={refs}
          actions={t.actions}
          model={model}
          local={model === "deterministic"}
          needsLocalCliSetup={needsLocalCliSetup}
          groundingBasis={groundingBasis}
          contextSources={contextSources}
          lookups={t.lookups}
          blocked={!!t.meta.verdict && t.meta.verdict !== "verified_pass"}
          unverified={Number(t.audit.unverifiedCount) > 0}
        />
      ) : model !== "assistant-profile" && t.meta.checkpointId ? (
        <SteerablePlanTree
          meta={t.meta}
          lookups={t.lookups}
          step={t.meta.verdict || text ? 2 : renderableCards.length ? 1 : 0}
        />
      ) : t.lookups.length ? (
        <LiveLookups lookups={t.lookups} />
      ) : (
        !t.meta.waiting && <FindingAnswer />
      )}
    </div>
  );
}
function SavedTurn({
  row,
  compact,
  needsLocalCliSetup,
}: {
  row: Row;
  compact?: boolean;
  needsLocalCliSetup?: boolean;
}) {
  if (row.role === "user")
    return <strong className="ps-question">{str(row.content_markdown ?? row.content)}</strong>;
  const helper = speakerId(row.helper_id);
  const refs = rec(row.citations);
  const { groundingBasis, contextSources, renderableCards } = resolveAnswerContext({
    row,
    cards: extractSavedCards(row),
    refs,
  });
  return (
    <div className="ps-stack ps-turn" data-helper-id={helper} style={voiceColor(helper)}>
      {str(row.question) && <strong className="ps-question">{str(row.question)}</strong>}
      {helper && <Speaker id={helper} compact={compact} />}
      <ExpertAnswer
        text={str(row.content_markdown ?? row.content)}
        cards={renderableCards}
        refs={refs}
        actions={array(row.pending_actions).map(rec)}
        model={str(row.model_id)}
        local={row.model_id === "deterministic"}
        needsLocalCliSetup={needsLocalCliSetup}
        groundingBasis={groundingBasis}
        contextSources={contextSources}
        unverified={Number(row.unverified_claim_count) > 0}
      />
    </div>
  );
}

function viewName(route: string) {
  if (route.startsWith("/issues/")) return "Issue details";
  if (route === "/rules" || route.startsWith("/rules/")) return "Check rules";
  if (route === "/ai/inbox") return "AI inbox";
  if (route === "/settings/ai") return "AI connections";
  if (route === "/radar") return "Idea Radar";
  if (route === "/launch") return "Launch";
  if (route === "/pivot") return "Pivot Studio";
  if (route === "/sources") return "Data sources";
  return human(route.slice(1).replaceAll("/", " ")) || "Workspace";
}

function ContextDetails({
  scope,
  surface,
  close,
}: {
  scope: ReturnType<typeof capture>;
  surface?: Surface;
  close: () => void;
}) {
  const { route, time_range, pql_query, pinned_filters, pathname, ...entities } = scope;
  const fields = Object.entries(entities).filter(([, item]) => !!item?.length);
  const site = surface ? surfaceWebsiteBadge(surface) : null;
  return (
    <Dialog title="Expert context" close={close} width={460}>
      <p>
        The answer uses your current page, date range, product website and filters. Pin this view to keep it
        when you change pages.
      </p>
      <dl className="ps-scope-details">
        <dt>Page</dt>
        <dd>{viewName(route)}</dd>
        {site && (
          <>
            <dt>Product website</dt>
            <dd>
              {site.host}
              {" · "}
              {site.scanned
                ? `${num(site.pages)} ${site.pages === 1 ? "page" : "pages"} indexed`
                : "Not scanned yet"}
            </dd>
          </>
        )}
        <dt>From</dt>
        <dd>{date(time_range.from, true)} UTC</dd>
        <dt>To</dt>
        <dd>{date(time_range.to, true)} UTC</dd>
        {pql_query && (
          <>
            <dt>Filters</dt>
            <dd>
              <code>{pql_query}</code>
            </dd>
          </>
        )}
        {fields.map(([field, item]) => (
          <Fragment key={field}>
            <dt>{human(field.replace(/_ids?$/, ""))}</dt>
            <dd>{Array.isArray(item) ? item.length + " selected" : "Current selection"}</dd>
          </Fragment>
        ))}
      </dl>
      <Detail heading="View details">
        <code>{pathname}</code>
        {pinned_filters.map((pin, i) => (
          <code key={i}>{pin}</code>
        ))}
        {fields.map(([field, item]) => (
          <code key={field}>{value(item)}</code>
        ))}
      </Detail>
    </Dialog>
  );
}

// Contextual prompts are explicit UI events, never URL input. Remounting the rail
// (or replaying an effect in development) must not submit the same request twice.
let consumedRequest: number | undefined;
const widths = ["compact", "default", "wide"];
const promptLimit = 8000;
export function Copilot() {
  const { path, params, setParams, go, prompt, promptRequest, session, toast, betOrder } = useApp();
  const sandbox = !!session.read_only;
  const width = params.get("cw") || "default";
  const nextWidth = widths[(widths.indexOf(width) + 1) % widths.length] || "default";
  const modal = useMedia("(max-width: 1023px)");
  const [input, setInput] = useState("");
  const [reviewPlan, review] = useState(false);
  const [history, showHistory] = useState(false);
  const [forget, confirm] = useState<Thread>();
  const task = useTask();
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [turns, setTurns] = useState<Turn[]>([]);
  const latest = turns.at(-1);
  const selectedFromURL = params.get("lens");
  const growthView = ["/launch", "/radar", "/pivot"].includes(path);
  const selected = selectedFromURL || "auto";
  const lens = Object.hasOwn(lenses, selected)
    ? selected
    : (Object.hasOwn(aliases, selected) && aliases[selected]) || "auto";
  const { chosen, setChosen, still } = useHelpers();
  const helperId = useExpertHelper(lens);
  const helper = crew[helperId];
  const mood =
    !latest || latest.helperId !== helperId
      ? undefined
      : busy
        ? "thinking"
        : latest.error
          ? "trouble"
          : "answered";
  const speaker = latest ? crew[latest.helperId] : helper;
  const id = sandbox ? null : params.get("threadId");
  const demo = useData<Row>(sandbox ? "/v1/expert/demo?lens=" + lens + "&helper_id=" + helperId : null);
  const surfaces = useData<Surface[]>(sandbox ? null : "/v1/surfaces");
  const from = params.get("from") || defaultFrom(path);
  const to = params.get("to") || "now";
  // Compare the relative range, since the absolute timestamps change on every render.
  const live = { context: capture(path, params, surfaces.data), from, to, betIds: [] as readonly string[] };
  const launchQuestion = lens === "gtm_launch_director" || (lens === "auto" && !chosen && growthView);
  const activeSurface =
    surfaces.data?.find((s) => s.id === live.context.surface_id) ??
    (surfaces.data?.length === 1 ? surfaces.data[0] : surfaces.data?.find((s) => !!s.website_url));
  const brandNewSurfaceSite =
    !!activeSurface?.website_url &&
    (surfaces.data?.every((s) => !s.signal_count) ?? false) &&
    !launchQuestion;
  const questionForView = launchQuestion
    ? commands[path === "/radar" || path === "/pivot" ? path : "/launch"]![2]
    : brandNewSurfaceSite && activeSurface
      ? `Review ${activeSurface.name} and our website. What product, onboarding, or activation opportunities should we prioritize first?`
      : helper.question;
  const snapshot = () => ({ ...live, betIds: betOrder.current });
  const [pinned, pin] = useState(() => (params.get("ctx") === "pinned" ? live : null));
  const [lastContext, setLast] = useState<typeof live>();
  const { context } = pinned ?? live;
  const previous = pinned ?? lastContext;
  const viewKey = (view: typeof live) =>
    JSON.stringify({
      ...view.context,
      time_range: [view.from, view.to, view.context.time_range.timezone],
    });
  const contextChanged = previous && viewKey(live) !== viewKey(previous);
  const rangeLabel =
    (!pinned && to === "now" && ranges.find(([key]) => key === from)?.[1]) ||
    date(context.time_range.from, true) + " – " + date(context.time_range.to, true) + " UTC";
  const [scope, inspectScope] = useState<typeof context>();
  const source = viewName(context.route);
  const contextLabel = [source, rangeLabel, context.pql_query && "Filtered"].filter(Boolean).join(" · ");
  const [historyInput, searchHistory] = useState("");
  const [historyLens, filterHistory] = useState("");
  const term = useSearchTerm(historyInput);
  const historyQuery = new URLSearchParams({ limit: "30" });
  if (term) historyQuery.set("q", term);
  if (historyLens) historyQuery.set("lens", historyLens);
  const q = usePages<Thread>(history && !sandbox ? threads + "?" + historyQuery : null);
  const [savedId, setSavedId] = useState(id);
  const saved = useData<Thread>(savedId ? threads + "/" + encodeURIComponent(savedId) : null);
  const savedMessages = new Set(saved.data?.messages?.map((m) => str(m.id)).filter(Boolean));
  const connections = useData<Connection[]>(sandbox ? null : "/v1/ai/connections");
  const ai = copilotConnectionState(connections.data, {
    role: session.role,
    readOnly: session.read_only,
  });
  const singleSpeaker =
    turns.every((t) => t.helperId === helperId) &&
    !saved.data?.messages?.some((m) => m.role === "assistant" && m.helper_id !== helperId);
  const editor = useRef<HTMLTextAreaElement>(null);
  const composer = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  // Keep drafts in this panel only. Closing Expert clears them, including sensitive context.
  const drafts = useRef(new Map<string | null, Draft>());
  const opening = useRef<Thread | undefined>(undefined);
  const restore = useRef<string | null>(id);
  const panelRef = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  const log = useRef<HTMLDivElement>(null);
  // Keep a follow-up question with the beginning of its answer. Scrolling
  // up to read a previous answer during a run cancels the follow behavior.
  function followQuestion(done = false) {
    requestAnimationFrame(() => {
      const box = log.current;
      const turn = box?.querySelector<HTMLElement>(".ps-turn:last-child");
      if (!box || !turn) return;
      const offset = turn.getBoundingClientRect().top - box.getBoundingClientRect().top;
      if (!done || offset < box.clientHeight) box.scrollTop += offset - 16;
    });
  }
  const requests = useRef<AbortController | null>(null);
  const lastId = useRef(id);
  const [position, focusCmd] = useState(0);
  // Moving the pointer over a partially visible row must not scroll the list under it.
  const pointerRow = useRef(false);
  const [menu, setMenu] = useState<"typed" | "open" | "closed">("closed");
  const prefix = input.startsWith("/") ? input.toLowerCase() : "";
  const matches =
    menu === "open" || (menu === "typed" && prefix)
      ? Object.keys(commands).filter((c) => menu === "open" || c.startsWith(prefix))
      : [];
  const activeCommand = matches[position];
  const unknownCommand = menu === "typed" && /^\/[a-z]+$/i.test(input) && !matches.length;
  const showingCommands = !!matches.length || unknownCommand;
  const choosing = !sandbox && !history && !turns.length && !savedId && !showingCommands;
  function pickSpecialist(member: Id) {
    setChosen(member);
    setParams({ lens: crew[member].lens });
  }
  useEffect(() => {
    if (!showingCommands) return;
    const dismiss = (e: Event) => {
      if (!composer.current?.contains(e.target as Node)) setMenu("closed");
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
    };
  }, [showingCommands]);
  useEffect(() => {
    if (!pointerRow.current && matches.length) {
      composer.current
        ?.querySelector('[role="option"][aria-selected="true"]')
        ?.scrollIntoView({ block: "nearest" });
    }
    pointerRow.current = false;
  }, [matches.length, position]);

  // Keep the original speaker and lens with unsent text, even if the next
  // thread uses a different assistant with the same lens.
  useEffect(() => {
    if (id !== lastId.current) return;
    if (input) drafts.current.set(id, { text: input, lens, helperId });
    else drafts.current.delete(id);
  }, [id, input, lens, helperId]);
  useEffect(() => {
    if (id !== lastId.current) {
      requests.current?.abort();
      requests.current = null;
      setBusy(false);
      setLast(undefined);
      const draft = drafts.current.get(id);
      const member = opening.current?.id === id ? speakerId(opening.current?.helper_id) : undefined;
      opening.current = undefined;
      restore.current = draft || member ? null : id;
      if (draft || id) setChosen(draft?.helperId ?? member);
      if (draft) setParams({ lens: draft.lens });
      setInput(draft?.text ?? "");
      setMenu("closed");
      setStatus("");
      setTurns([]);
      setSavedId(id);
      lastId.current = id;
    }
  }, [id, setChosen, setParams]);
  useEffect(() => {
    // A deep link has no list row. Restore once, never on revalidation or over
    // a more recent selection made while the conversation was loading.
    if (!id || restore.current !== id || saved.data?.id !== id) return;
    restore.current = null;
    if (chosen || input || requests.current || (promptRequest && promptRequest.id !== consumedRequest))
      return;
    const previous = saved.data.messages?.findLast((message) => message.role === "assistant");
    const member = speakerId(saved.data.helper_id) ?? speakerId(previous?.helper_id);
    if (member) setChosen(member);
    if (!selectedFromURL && Object.hasOwn(lenses, saved.data.lens)) setParams({ lens: saved.data.lens });
  }, [id, saved.data, chosen, input, promptRequest, setChosen, setParams, selectedFromURL]);
  useEffect(() => {
    const from = document.activeElement;
    if (from instanceof HTMLElement && from !== document.body && !from.closest(".expert-panel"))
      trigger.current = from;
    return () => {
      requests.current?.abort();
      if (trigger.current?.isConnected) trigger.current.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    if (!sandbox) (history ? search : editor).current?.focus({ preventScroll: true });
  }, [history, sandbox]);
  const dispatch = useRef(send);
  useEffect(() => {
    dispatch.current = send;
  });
  useEffect(() => {
    if (sandbox) {
      panelRef.current?.querySelector<HTMLButtonElement>(".ps-lens-trigger")?.focus({ preventScroll: true });
      return;
    }
    if (!promptRequest || consumedRequest === promptRequest.id) return;
    const timer = window.setTimeout(() => {
      if (consumedRequest === promptRequest.id) return;
      consumedRequest = promptRequest.id;
      if (promptRequest.draft || requests.current) {
        const draft = editor.current?.value || "";
        const next = draft && prompt ? draft + "\n\n" + prompt : draft || prompt;
        if (next.length > promptLimit)
          toast("Shorten the draft to add this prompt. The limit is 8,000 characters.");
        else setInput(next);
        setMenu("closed");
        showHistory(false);
      } else void dispatch.current(prompt);
      editor.current?.focus();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [prompt, promptRequest, sandbox, toast]);
  useEffect(() => {
    const panel = panelRef.current?.closest(".expert-panel");
    if (!modal || !panel) return;
    const trap = (e: KeyboardEvent) => {
      if (
        e.key !== "Tab" ||
        e.defaultPrevented ||
        document.querySelector("dialog:modal, .chrome-command__input, .ps-lens-menu")
      )
        return;
      const list = [
        ...panel.querySelectorAll<HTMLElement>(
          'button:enabled,textarea:enabled,input:enabled,select:enabled,a[href],summary,[tabindex="0"]',
        ),
      ].filter((el) => el.tabIndex >= 0 && el.getClientRects().length && !el.closest("[inert]"));
      const first = list[0],
        last = list[list.length - 1];
      if (!first || !last) return;
      if (!panel.contains(document.activeElement) || document.activeElement === (e.shiftKey ? first : last)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    };
    document.addEventListener("keydown", trap);
    return () => document.removeEventListener("keydown", trap);
  }, [modal]);
  useEffect(() => {
    const handle = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        e.isComposing ||
        document.querySelector("dialog:modal, .chrome-command__input, .ps-lens-menu")
      )
        return;
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "l") {
        e.preventDefault();
        const keys = Object.keys(lenses);
        const next = keys[(keys.indexOf(lens) + 1) % keys.length];
        if (next) setParams({ lens: next });
      }
      if (e.altKey && ["[", "]"].includes(e.key)) {
        const refs = [...(log.current?.querySelectorAll<HTMLButtonElement>(".plan-sources button") ?? [])];
        if (!refs.length) return;
        const i = refs.findIndex((r) => r === document.activeElement);
        e.preventDefault();
        const next = e.key === "]" ? i + 1 : i <= 0 ? refs.length - 1 : i - 1;
        const source = refs[next % refs.length]!;
        const details = source.closest("details");
        if (details) details.open = true;
        source.focus();
      }
    };
    window.addEventListener("keydown", handle);
    return () => window.removeEventListener("keydown", handle);
  }, [lens, setParams]);
  const insert = (prompt: string, nextLens: string) => {
    const replace = /^\/[a-z]*$/i.test(prefix);
    const next = !input.trim() || replace ? prompt : input.trimEnd() + "\n\n" + prompt;
    setMenu("closed");
    editor.current?.focus();
    if (next.length > promptLimit) {
      toast("Shorten the draft to insert this question. The limit is 8,000 characters.");
      return;
    }
    showHistory(false);
    setInput(next);
    if (nextLens !== lens) setParams({ lens: nextLens });
    return next;
  };
  const apply = (cmd: string) => {
    const entry = commands[cmd];
    if (entry) insert(entry[2], aliases[entry[0]] || "cpo_skeptic");
  };
  const edit = (turn: Turn) => {
    setChosen(turn.helperId);
    setParams({ lens: turn.lens });
    setInput(turn.question);
    setMenu("closed");
    editor.current?.focus();
  };
  async function send(message?: string) {
    const question = (message ?? input).trim();
    if (sandbox || !question || requests.current) return;
    const abort = new AbortController();
    requests.current = abort;
    setBusy(true);
    setStatus("Checking this view…");
    showHistory(false);
    const view = pinned ?? snapshot();
    const betId =
      !context.bet_id && (context.route === "/bets" || context.route === "/strategy")
        ? betForQuestion(question, view.betIds)
        : undefined;
    const scope = betId ? { ...context, bet_id: betId } : context;
    setLast(view);
    setMenu("closed");
    if (message === undefined) setInput("");
    let turn = empty(question, helperId, lens);
    let pendingPaint = 0;
    let phase = "";
    // Only an explicit Stop should cancel a replayable run on the server.
    abort.signal.addEventListener(
      "abort",
      () => {
        const { threadId, checkpointId } = turn.meta;
        if (abort.signal.reason === "stop" && threadId && checkpointId && !turn.complete)
          void api("/v1/ai/threads/" + threadId + "/checkpoints/" + checkpointId + "/cancel", {}).catch(() =>
            toast("Stopped displaying the reply. Server cancellation could not be confirmed."),
          );
      },
      { once: true },
    );
    const prev = turns;
    const commit = () => {
      if (requests.current === abort) setTurns([...prev, turn]);
    };
    commit();
    followQuestion();
    try {
      let thread = id;
      if (!thread) {
        const row = await api<Thread>(threads, {
          title: question.slice(0, 90),
          lens,
          screen_context: scope,
        });
        if (abort.signal.aborted) return;
        thread = row.id;
        lastId.current = thread;
        // A user can switch the next question's lens while the thread is created.
        setParams({ threadId: thread, lens: new URLSearchParams(location.search).get("lens") || lens });
      }
      const url = threads + "/" + encodeURIComponent(thread) + "/messages";
      const key = newId(),
        body = JSON.stringify({
          content: question,
          helper_id: helperId,
          lens,
          screen_context: scope,
          review_plan: reviewPlan,
        });
      const open = (last?: number) =>
        fetch(url, {
          signal: abort.signal,
          method: "POST",
          credentials: "same-origin",
          body,
          headers: {
            ...requestHeaders(),
            Accept: "text/event-stream",
            "Content-Type": "application/json",
            "Idempotency-Key": key,
            ...(last === undefined ? {} : { "Last-Event-ID": String(last) }),
          },
        });
      for await (const frame of analysisStream(open, abort.signal, () => setStatus("Reconnecting…"))) {
        if (abort.signal.aborted) break;
        const next = toolPhaseLabel(frame) ?? phases[frame.event];
        if (
          (frame.event === "checkpoint_reached" && frame.data.reason !== "budget_70_pct_warn") ||
          (frame.event === "plan_proposed" && frame.data.waiting)
        )
          phase = "Waiting for review";
        else if (next) phase = next;
        turn = reduceFrame(turn, frame);
        if (turn.complete) break;
        if (!pendingPaint)
          pendingPaint = window.setTimeout(
            () => {
              pendingPaint = 0;
              if (requests.current !== abort) return;
              if (phase) setStatus(phase);
              commit();
            },
            frame.event === "plan_proposed" || frame.event === "checkpoint_reached" ? 0 : 50,
          );
      }
      if (!turn.complete) throw new Error("Connection interrupted. Run the question again.");
      if (turn.error && requests.current === abort) setInput((current) => current || question);
    } catch (e) {
      turn = {
        ...turn,
        complete: true,
        error: abort.signal.aborted
          ? "Analysis stopped."
          : e instanceof Error
            ? e.message
            : "Could not complete analysis.",
      };
      if (requests.current === abort) setInput((current) => current || question);
    } finally {
      clearTimeout(pendingPaint);
      if (requests.current === abort) {
        if (abort.signal.aborted) turn = { ...turn, error: "Analysis stopped.", complete: true };
        commit();
        followQuestion(true);
        setStatus(turn.error || "Analysis complete");
        requests.current = null;
        setBusy(false);
      }
    }
  }
  const drawer = params.get("drawer");
  return (
    <div
      ref={panelRef}
      className="ps ps-copilot"
      data-still={still}
      style={voiceColor(helperId)}
      onKeyDown={(e) => {
        if (e.defaultPrevented || e.nativeEvent.isComposing || !e.currentTarget.contains(e.target as Node))
          return;
        if (e.key === "Escape") {
          if (CSS.supports("selector(select:open)") && (e.target as Element).closest("select:open")) return;
          e.preventDefault();
          e.stopPropagation();
          const sourcePanel = (e.target as Element).closest("details[open]");
          if (sourcePanel?.querySelector(":scope > summary .ps-source-summary")) {
            sourcePanel.removeAttribute("open");
            sourcePanel.querySelector("summary")?.focus();
            return;
          }
          if (showingCommands) {
            setMenu("closed");
            editor.current?.focus();
          } else if (history) showHistory(false);
          else if (busy) requests.current?.abort("stop");
          else setParams({ copilot: null });
        }
      }}
    >
      <div className="ps-split ps-block ps-expert-head">
        {history ? (
          <h2>Thread history</h2>
        ) : (
          <>
            <h2 className="ps-visually-hidden">Product expert</h2>{" "}
            <div className="ps-lens ps-row ps-grow">
              <ExpertCompanion lens={lens} compact mood={mood} />
              <LensPicker lens={lens} change={(lens) => setParams({ lens })} />
            </div>
          </>
        )}
        <div className="ps-row">
          {!modal && (
            <button
              className="icon-btn"
              aria-label={"Expert width · " + width + " · switch to " + nextWidth}
              title={"Switch to " + nextWidth}
              onClick={() => setParams({ cw: nextWidth })}
            >
              <ChevronsLeftRight />
            </button>
          )}
          {!sandbox && (
            <>
              <button
                className="icon-btn"
                aria-label="Thread history"
                title="Thread history"
                aria-pressed={history}
                disabled={busy}
                onClick={() => showHistory(!history)}
              >
                <History />
              </button>
              <button
                className="icon-btn"
                aria-label="New thread"
                title="New thread"
                disabled={busy || (!id && !history && !turns.length)}
                onClick={() => {
                  setParams({ threadId: null });
                  setTurns([]);
                  showHistory(false);
                  editor.current?.focus();
                }}
              >
                <Plus />
              </button>
            </>
          )}
          <button className="icon-btn" aria-label="Close expert" onClick={() => setParams({ copilot: null })}>
            <X />
          </button>
        </div>
      </div>
      {!history && (
        <div className="ps-block ps-stack tight ps-context">
          <div className="ps-row ps-scope">
            <button
              type="button"
              className="ps-row ps-grow ps-scope-view"
              title={contextLabel}
              aria-label={"Inspect expert context · " + contextLabel}
              aria-haspopup="dialog"
              onClick={() => inspectScope(context)}
            >
              <PanelsTopLeft size={15} aria-hidden />
              <span className="ps-cut">
                <strong>{source}</strong>
                <span className="ps-scope-separator">·</span>
                {rangeLabel}
                {context.pql_query && " · Filtered"}
              </span>
              <ChevronDown size={13} aria-hidden />
            </button>
            <button
              type="button"
              className="ps-row ps-pin"
              title={pinned ? "Follow the current view" : "Keep this view and time range while navigating"}
              aria-pressed={!!pinned}
              onClick={() => {
                pin(pinned ? null : snapshot());
                setParams({ ctx: pinned ? null : "pinned" });
              }}
            >
              <span className="state-icons" data-alternate={!!pinned} aria-hidden="true">
                <Pin />
                <PinOff />
              </span>
              <span className="ps-visually-hidden">{pinned ? "Unpin" : "Pin"}</span>
            </button>
            {sandbox ? (
              <small className="ps-sample-label">Read-only sample</small>
            ) : (
              <button
                className="ps-agent"
                data-prompt={ai.needsLocalCliSetup || undefined}
                style={{ visibility: connections.loading ? "hidden" : undefined }}
                type="button"
                title={ai.title}
                aria-label={ai.label}
                onClick={() => go(ai.href, { copilot: null })}
              >
                {ai.isLocalCli && <Terminal size={12} aria-hidden="true" />}
                <span className="ps-cut">
                  {ai.needsLocalCliSetup ? (
                    <>
                      Connect<span className="ps-agent-noun"> local CLI</span>
                    </>
                  ) : ai.setupModel ? (
                    <>
                      Connect<span className="ps-agent-noun"> model</span>
                    </>
                  ) : (
                    ai.label
                  )}
                </span>
                <ArrowUpRight size={13} />
              </button>
            )}
          </div>
          {!sandbox && ai.needsLocalCliSetup && (
            <div className="ps-notice ps-cli-prompt" role="status">
              <Terminal size={15} aria-hidden="true" />
              <div className="ps-grow">
                <strong>Connect your local CLI</strong>
                <p>
                  Use Antigravity, Claude Code, Codex CLI, Gemini CLI, or Cursor to power Ask expert — or add
                  an API key.
                </p>
              </div>
              <button type="button" className="btn" onClick={() => go(ai.href, { copilot: null })}>
                Connect CLI
              </button>
            </div>
          )}
          {scope && (
            <ContextDetails scope={scope} surface={activeSurface} close={() => inspectScope(undefined)} />
          )}
          {contextChanged && previous && (
            <div className="ps-notice ps-split" role="status">
              {pinned ? "Pinned to a different view" : "Context changed"}
              <button
                className="ps-link"
                onClick={() => {
                  pin(pinned ? null : previous);
                  setParams({ ctx: pinned ? null : "pinned" });
                }}
              >
                {pinned ? "Use current view" : "Pin previous"}
              </button>
            </div>
          )}
          {drawer && !/^(surface|signal|issue):/.test(drawer) && (
            <button className="ps-link" onClick={() => setParams({ copilot: null })}>
              <PanelRightClose />
              Return to inspector
            </button>
          )}
        </div>
      )}
      <div className="ps-scroll ps-stack ps-pad ps-grow ps-transcript" ref={log}>
        {sandbox ? (
          <Load query={demo}>
            {demo.data && <SavedTurn row={demo.data} compact={demo.data.helper_id === helperId} />}
          </Load>
        ) : history ? (
          <>
            <div className="ps-history-tools">
              <div className="ps-history-search">
                <Search size={15} aria-hidden />
                <input
                  ref={search}
                  type="search"
                  aria-label="Search conversations"
                  placeholder="Search history"
                  className="field"
                  maxLength={240}
                  value={historyInput}
                  onChange={(event) => searchHistory(event.target.value)}
                />
              </div>
              <LensPicker archive lens={historyLens} change={filterHistory} />
            </div>
            <Load query={q}>
              {q.data?.map((x) => {
                const member = speakerId(x.helper_id);
                return (
                  <div className="ps-row ps-history-row" key={x.id}>
                    <button
                      className="ps-choice ps-grow"
                      aria-current={id === x.id ? "true" : undefined}
                      onClick={() => {
                        showHistory(false);
                        if (id !== x.id) {
                          opening.current = x;
                          setParams({ threadId: x.id, lens: drafts.current.get(x.id)?.lens ?? x.lens });
                        }
                        editor.current?.focus();
                      }}
                    >
                      {member && <Mascot id={member} still />}
                      <span className="ps-history-label">
                        <HistoryTitle title={answerText(x.title, "Untitled conversation")} term={term} />
                        <small>
                          {drafts.current.get(x.id)?.text.trim() && <b>Draft</b>}
                          <span>
                            {member && crew[member].name + " · "}
                            {lenses[x.lens] || human(x.lens)}
                          </span>
                          {x.updated_at && (
                            <time dateTime={x.updated_at} title={date(x.updated_at, true) + " UTC"}>
                              {date(x.updated_at)}
                            </time>
                          )}
                        </small>
                      </span>
                    </button>
                    <button
                      className="icon-btn"
                      aria-label={"Remove conversation " + answerText(x.title, "Untitled conversation")}
                      title="Remove conversation"
                      onClick={() => confirm(x)}
                    >
                      <Trash2 />
                    </button>
                  </div>
                );
              })}
              {!q.data?.length && (
                <Guidance
                  compact
                  icon={History}
                  title={term || historyLens ? "No matching conversations" : "No saved conversations"}
                  description={
                    term || historyLens
                      ? "Clear the search and lens to see all conversations."
                      : "Ask a question to start a conversation. You can come back to it here."
                  }
                  action={
                    (term || historyLens) && (
                      <button
                        className="btn"
                        onClick={() => {
                          searchHistory("");
                          filterHistory("");
                          search.current?.focus();
                        }}
                      >
                        Clear search and lens
                      </button>
                    )
                  }
                />
              )}
              {q.more && (
                <button className="btn" disabled={q.loadingMore} onClick={q.loadMore}>
                  {q.loadingMore ? "Loading…" : "Load older conversations"}
                </button>
              )}
            </Load>
          </>
        ) : (
          <>
            {savedId && (
              <Load query={saved}>
                <>
                  {saved.data?.messages?.map((m, i) => (
                    <SavedTurn
                      key={i}
                      row={m}
                      compact={singleSpeaker}
                      needsLocalCliSetup={ai.needsLocalCliSetup}
                    />
                  ))}
                </>
              </Load>
            )}
            {choosing && (
              <div className="ps-prompts" data-still={still}>
                <SpecialistRail current={helperId} still={still} pick={pickSpecialist} />
                <p className="ps-helper-opening" key={helperId}>
                  {helper.opening}
                </p>
                <QuestionDeck
                  id={helperId}
                  key={helperId + questionForView}
                  first={questionForView}
                  still={still}
                  launch={launchQuestion}
                  input={input}
                  insert={(text) => insert(text, lens)}
                  restore={(text) => {
                    setInput(text);
                    editor.current?.focus();
                  }}
                />
                <div className="ps-shortcuts">
                  {suggested[lens]?.map((c) => {
                    return (
                      <button
                        type="button"
                        key={c}
                        aria-description={commands[c]?.[2]}
                        onClick={() => apply(c)}
                      >
                        {commandIcon(c)}
                        <span>{commands[c]?.[1]}</span>
                        <CornerDownLeft size={15} aria-hidden />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            {turns.map((t, i) =>
              savedMessages.has(str(t.done.messageId)) ? null : (
                <Reply
                  key={i}
                  turn={t}
                  compact={singleSpeaker}
                  needsLocalCliSetup={ai.needsLocalCliSetup}
                  edit={t === latest && !busy && (!input || input === t.question) ? () => edit(t) : undefined}
                />
              ),
            )}
          </>
        )}
      </div>
      {history && (
        <div className="ps-history-return" role="group" aria-label="Current conversation">
          <button type="button" className="btn" onClick={() => showHistory(false)}>
            <ArrowLeft />
            {input.trim() ? "Resume draft" : "Back to expert"}
          </button>
          <LensPicker lens={lens} change={(lens) => setParams({ lens })} />
        </div>
      )}
      {forget && (
        <Dialog title="Remove this conversation?" close={() => confirm(undefined)} width={440}>
          <p>
            “{answerText(forget.title, "Untitled conversation")}” will be removed from history. Changes you
            already approved will stay in place.
          </p>
          {task.error && (
            <p role="alert" className="ps-critical">
              {task.error}
            </p>
          )}
          <div className="ps-btns">
            <button className="btn" onClick={() => confirm(undefined)}>
              Cancel
            </button>
            <button
              className="btn primary"
              disabled={task.busy}
              onClick={() =>
                task.run(async () => {
                  await api(threads + "/" + encodeURIComponent(forget.id), undefined, "DELETE");
                  if (forget.id === id) setParams({ threadId: null });
                  q.reload();
                  confirm(undefined);
                }, "Conversation removed")
              }
            >
              Remove conversation
            </button>
          </div>
        </Dialog>
      )}
      {!sandbox && (
        <div className="ps-composer" ref={composer} data-busy={busy} hidden={history}>
          {unknownCommand && (
            <div className="ps-command-list ps-command-empty" role="status">
              <strong>No matching command</strong>
              <span>Open Commands to choose one, or keep typing to ask a question.</span>
            </div>
          )}
          {matches.length > 0 && (
            <div className="ps-command-list">
              {activeCommand && <CommandPreview command={activeCommand} />}
              <div id="expert-commands" className="ps-command-options" role="listbox" aria-label="Commands">
                {matches.map((c, i) => (
                  <button
                    key={c}
                    id={"command-" + i}
                    role="option"
                    aria-selected={position === i}
                    tabIndex={-1}
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    aria-description={commands[c]?.[2]}
                    onPointerMove={(e) => {
                      if (e.pointerType !== "mouse" || position === i) return;
                      pointerRow.current = true;
                      focusCmd(i);
                    }}
                    onClick={() => apply(c)}
                  >
                    <span className="ps-command-symbol" aria-hidden>
                      {commandIcon(c)}
                    </span>
                    <code>{c}</code>
                    <span>{commands[c]?.[1]}</span>
                    <CornerDownLeft aria-hidden size={14} />
                  </button>
                ))}
              </div>
            </div>
          )}
          <span className="ps-visually-hidden" role="status">
            {busy ? speaker.name : helper.name} · {lenses[lens]} · {status}
          </span>
          <span className="ps-visually-hidden" id="expert-composer-help">
            {matches.length
              ? "Use the arrow keys and Enter to insert a command. Escape dismisses the list."
              : "Enter sends. Shift and Enter add a line."}
          </span>
          <textarea
            ref={editor}
            rows={2}
            aria-label="Ask product expert"
            placeholder={"Ask " + helper.name + " about " + source + "…"}
            value={input}
            maxLength={promptLimit}
            aria-autocomplete="list"
            aria-describedby="expert-composer-help"
            aria-haspopup="listbox"
            aria-controls={matches.length ? "expert-commands" : undefined}
            aria-activedescendant={matches.length ? "command-" + position : undefined}
            onChange={(e) => {
              pointerRow.current = false;
              focusCmd(0);
              setMenu("typed");
              setInput(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.shiftKey) return;
              if (matches.length && ["ArrowDown", "ArrowUp", "Enter", "Home", "End"].includes(e.key)) {
                e.preventDefault();
                pointerRow.current = false;
                if (e.key === "Enter") apply(activeCommand || "");
                else if (e.key === "Home") focusCmd(0);
                else if (e.key === "End") focusCmd(matches.length - 1);
                else
                  focusCmd((position + (e.key === "ArrowDown" ? 1 : -1) + matches.length) % matches.length);
                return;
              }
              if (e.key === "Enter") {
                e.preventDefault();
                if (!unknownCommand) void send();
              }
            }}
          />
          <div className="ps-split">
            {busy ? (
              <span className="ps-row ps-grow ps-stage" title={speaker.name + " · " + status}>
                {latest?.meta.waiting ? (
                  <Pause size={15} aria-hidden />
                ) : (
                  <span className="ps-working" aria-hidden>
                    {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
                      <i key={i} style={{ "--cell": i } as CSSProperties} />
                    ))}
                  </span>
                )}
                <span key={status} className="ps-cut">
                  {speaker.name} · {status}
                </span>
              </span>
            ) : (
              <button
                className="ps-row ps-command-toggle"
                type="button"
                aria-haspopup="listbox"
                aria-expanded={!!matches.length}
                aria-controls={matches.length ? "expert-commands" : undefined}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  focusCmd(0);
                  setMenu(matches.length ? "closed" : "open");
                  editor.current?.focus();
                }}
              >
                <KeyHint keys={["/"]} aria-hidden /> Commands
                <ChevronDown size={14} aria-hidden />
              </button>
            )}
            {!busy && session.role !== "viewer" && (
              <label
                className="ps-line ps-pause-first"
                title="Pause before answering so you can change the plan"
              >
                <input
                  type="checkbox"
                  checked={reviewPlan}
                  aria-description="Pause before answering so you can change the plan"
                  onChange={(e) => review(e.target.checked)}
                />
                Review plan
              </label>
            )}
            {input.length >= promptLimit - 500 && !busy && (
              <small className="ps-num ps-remaining" role="status">
                {promptLimit - input.length} left
              </small>
            )}
            {busy ? (
              <Button
                size="sm"
                className="ps-submit"
                finish="graphite"
                leadingIcon={<Square size={13} />}
                onClick={() => requests.current?.abort("stop")}
              >
                Stop
              </Button>
            ) : (
              <Button
                size="sm"
                className="ps-submit"
                finish="graphite"
                leadingIcon={
                  <span className="state-icons" data-alternate={!!activeCommand} aria-hidden>
                    <ArrowUp />
                    <CornerDownLeft />
                  </span>
                }
                disabled={unknownCommand || (!activeCommand && !input.trim())}
                onClick={() => (activeCommand ? apply(activeCommand) : void send())}
              >
                {activeCommand ? "Insert" : "Send"}
              </Button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
