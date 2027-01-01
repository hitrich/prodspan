"use client";

import {
  type AnswerPart,
  answerLayouts,
  answerSourceIds,
  chooseLayout,
  specialist,
} from "@prodspan/domain/answer-layout";
import {
  ArrowRight,
  ArrowUpRight,
  BellRing,
  BookOpen,
  CalendarRange,
  ChartNoAxesColumn,
  ChartNoAxesCombined,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  CircleHelp,
  FileText,
  FlaskConical,
  FolderGit2,
  Globe,
  Layers,
  Lightbulb,
  MessageSquareQuote,
  MessagesSquare,
  ScanSearch,
  ShieldAlert,
  Terminal,
  UserRound,
  UsersRound,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { money, num, useApp } from "../shared";
import { AnswerScrubber, Comparison } from "./answer-controls";
import { answerText } from "./answer-text";
import { Reservation } from "./cards";
import { modelDisplayName } from "./connection-forms";
import { CompletedLookups, type Lookup } from "./copilot-activity";
import {
  buildContextChips,
  type ContextChip,
  type ContextSource,
  type GroundingBasis,
  hasStructuredMarkdown,
  isRenderableCard,
} from "./expert-context";
import { ExpertMarkdown } from "./expert-markdown";
import { OpenAnswer } from "./open-answer";
import { Evidence, usePlanProgress } from "./playbook";
import { planSteps, readableSources } from "./playbook-model";
import { stepReading } from "./step-reading";
import { array, CopyButton, Detail, type Row, rec, safePath, str } from "./ui";

const contextChipIcons = {
  customer_reports: MessageSquareQuote,
  posthog_analytics: ChartNoAxesColumn,
  product_website: Globe,
  local_codebase: FolderGit2,
  workspace_plan: Layers,
  advisory: FlaskConical,
} as const;

function ContextChips({
  chips,
  modelName,
  showModel,
}: {
  chips: ContextChip[];
  modelName?: string;
  showModel: boolean;
}) {
  if (!chips.length && !showModel) return null;
  return (
    <div className="ps-context-chips" role="list" aria-label="Answer grounding context">
      {chips.map((chip) => {
        const Icon = contextChipIcons[chip.key];
        return (
          <span key={chip.key} role="listitem" className="ps-context-chip" data-tone={chip.tone}>
            <Icon size={12} aria-hidden="true" />
            <span>{chip.label}</span>
          </span>
        );
      })}
      {showModel && modelName && (
        <span role="listitem" className="ps-context-chip ps-context-model">
          <span>{modelName}</span>
        </span>
      )}
    </div>
  );
}

// Keep the model's observation next to the selected visual. For standalone
// structured Markdown answers (no specialist card), preserve full formatting
// without clipping behind a short summary toggle.
function Insight({
  text,
  refs,
  compact,
  hasCard,
  interview,
}: {
  text: string;
  refs?: Row;
  compact: boolean;
  hasCard: boolean;
  interview: boolean;
}) {
  const { go } = useApp();
  const [expanded, expand] = useState(false);
  const navigate = (href: string) => go(href, { copilot: null });
  const richStructured = !hasCard || hasStructuredMarkdown(text);

  if (richStructured) {
    return (
      <div className="ps-response ps-response-rich">
        <ExpertMarkdown text={text} refs={refs} onNavigate={navigate} />
      </div>
    );
  }

  const note = /(?:^|\s)(Recommendation|Question|Hypothesis)\s*[:—-]\s+([\s\S]+)$/i.exec(text);
  const observation = note ? text.slice(0, note.index).trim() : text;
  const advice = note?.[2]?.trim();
  const kind = note?.[1]?.toLowerCase();
  const question = kind === "question" || (interview && kind === "recommendation");
  const Marker = question ? CircleHelp : kind === "hypothesis" ? FlaskConical : Lightbulb;
  const rule =
    kind === "recommendation" && advice?.match(/^alert when (.+?)[.;,]\s*(?:and )?clear when (.+)$/i);
  const label = rule
    ? "Proposed alert"
    : question
      ? "Ask next"
      : kind === "hypothesis"
        ? "Hypothesis"
        : "Next step";
  const limit = 248;
  const preview = observation.slice(0, limit);
  const boundary = preview.match(/^[\s\S]+[.!?](?=\s)|^[\s\S]+\n/)?.[0];
  const first = boundary?.trim() || preview.replace(/\s+\S*$/, "").trim() + "…";
  const tuck = compact && !!advice && !!observation && advice.length <= limit;
  const long = !tuck && text.length > 300;
  return (
    <div className="ps-response">
      {!!observation && !tuck && (
        <ExpertMarkdown
          text={long && !expanded && observation.length > limit ? first : observation}
          refs={refs}
          onNavigate={navigate}
        />
      )}
      {advice && (!long || expanded || !observation) && (
        <div className="ps-insight-action">
          <span>
            <Marker size={15} aria-hidden />
            {label}
            {tuck && (
              <button
                type="button"
                className="ps-insight-toggle"
                aria-expanded={expanded}
                onClick={() => expand(!expanded)}
              >
                {expanded ? "Hide context" : "Why"} <ChevronDown aria-hidden size={14} />
              </button>
            )}
          </span>
          {rule ? (
            <dl className="ps-rule-flow">
              <div>
                <dt>
                  <BellRing size={16} aria-hidden />
                  Alert when
                </dt>
                <dd>{rule[1]}</dd>
              </div>
              <div>
                <dt>
                  <CircleCheck size={16} aria-hidden />
                  Clear when
                </dt>
                <dd>{rule[2]}</dd>
              </div>
            </dl>
          ) : (
            <ExpertMarkdown
              text={long && !expanded ? advice.slice(0, limit).trimEnd() + "…" : advice}
              refs={refs}
              onNavigate={navigate}
            />
          )}
          <CopyButton text={answerText(advice)} label={"Copy " + label.toLowerCase()} />
          {tuck && expanded && (
            <div className="ps-insight-detail">
              <ExpertMarkdown text={observation} refs={refs} onNavigate={navigate} />
            </div>
          )}
        </div>
      )}
      {long && (
        <button type="button" className="ps-link" aria-expanded={expanded} onClick={() => expand(!expanded)}>
          {expanded ? "Show less" : "Read full answer"}
        </button>
      )}
    </div>
  );
}

// A change to the grouping, status or title is separate from a product fix.
function Proposal({ action }: { action: Row }) {
  const { go } = useApp();
  const id = str(action.mutationId ?? action.actionId);
  if (!id) return null;
  const draft = answerText(action.title, "Proposed change");
  return (
    <div className="ps-answer-proposal">
      <FileText size={17} aria-hidden />
      <div>
        <small>Draft for your review</small>
        <strong>{draft}</strong>
        <button
          className="ps-link"
          type="button"
          onClick={() => go("/ai/inbox", { drawer: "mutation:" + id, status: "all", copilot: null })}
        >
          Review proposal <ArrowUpRight />
        </button>
      </div>
    </div>
  );
}

function Impact({
  payload,
  quote,
  startOnVoice = false,
}: {
  payload: Row;
  quote: string;
  startOnVoice?: boolean;
}) {
  const issue = rec(payload.issueReview);
  const accounts = Number(issue.accounts);
  const annual = Number(rec(payload.opportunityCost).arrAtRiskUsd);
  const [voice, showVoice] = useState(startOnVoice);
  return (
    <div className="ps-impact-panel">
      {quote && (
        <div
          className="ps-evidence-switch"
          role="group"
          aria-label="Issue evidence"
          onKeyDown={(event) => stepReading(event, "horizontal", (index) => showVoice(index === 1))}
        >
          <button type="button" aria-pressed={!voice} onClick={() => showVoice(false)}>
            <ChartNoAxesCombined size={15} aria-hidden />
            Impact
          </button>
          <button type="button" aria-pressed={voice} onClick={() => showVoice(true)}>
            <MessageSquareQuote size={15} aria-hidden />
            Customer report
          </button>
        </div>
      )}
      {voice && quote ? (
        <blockquote className="ps-customer-line" dir="auto">
          {quote}
        </blockquote>
      ) : (
        <dl className="ps-impact">
          <div>
            <dt>
              <UsersRound aria-hidden size={15} />
              {accounts === 1 ? "Account affected" : "Accounts affected"}
            </dt>
            <dd>
              {num(accounts)}
              {Number.isInteger(accounts) && accounts > 0 && accounts <= 8 && (
                <span className="ps-customer-count" aria-hidden>
                  {Array.from({ length: accounts }, (_, idx) => (
                    <UserRound key={idx} strokeWidth={1.8} size={15} />
                  ))}
                </span>
              )}
            </dd>
          </div>
          {annual > 0 ? (
            <div>
              <dt>
                <ShieldAlert aria-hidden size={15} /> Annual revenue at risk
              </dt>
              <dd>{money(annual)}</dd>
            </div>
          ) : (
            <div>
              <dt>
                <MessagesSquare aria-hidden size={15} /> Signals
              </dt>
              <dd>{num(Number(issue.signals))}</dd>
            </div>
          )}
        </dl>
      )}
    </div>
  );
}

function IssueAnswer({
  payload,
  layout,
  quote,
  insight,
  change,
}: {
  payload: Row;
  layout: AnswerPart[];
  quote: string;
  insight: ReactNode;
  change: ReactNode;
}) {
  const { go } = useApp();
  const issue = rec(payload.issueReview);
  const { nextStep, book, checklist, blocked } = usePlanProgress("clustered_issue", str(issue.id));
  const actions = book && !blocked ? planSteps(book) : [];
  const [preview, setPreview] = useState("");
  const step = actions.find((action) => action.code === preview) ?? nextStep;
  const position = actions.findIndex((action) => action.code === step?.code);
  const title = answerText(payload.subjectTitle, "Review the reported problem");
  const release = answerText(issue.release);
  const summary = answerText(issue.summary);
  const link = "/issues/" + encodeURIComponent(str(issue.id));
  const research = issue.kind === "feature_request" || issue.kind === "competitive_gap";
  const steps = research
    ? [
        "Ask a customer to show where they had to leave the product.",
        "Compare their workaround with how a second customer completes the same task.",
        "Test the smallest change that lets both customers finish without help.",
      ]
    : [
        release
          ? "Repeat the same task on " +
            release +
            " and the previous version. Check whether only the new version fails."
          : "Repeat the reported steps with the same account settings and input.",
        "Find the first step where the failed attempt differs from a successful one.",
        "Test the fix on both paths. Confirm the customer can finish without a workaround.",
      ];
  const check = step?.action
    ? "How to check the result"
    : research
      ? "Plan a customer interview"
      : "How to test the fix";
  const finding = (
    <div className="ps-recommendation">
      <small>
        <ScanSearch aria-hidden size={15} /> {answerText(issue.surface, "Customer reports")}
        {release && <> · {release}</>}
      </small>
      <h3>{title}</h3>
      {!insight && (
        <p>
          {summary ||
            "The cause is still unclear. Compare a failed attempt with a successful one before choosing a fix."}
        </p>
      )}
    </div>
  );
  const plan = (
    <div className="ps-next-check">
      {!!actions.length && (
        <div className="ps-next-progress">
          <span>
            {position >= 0
              ? (step?.code === nextStep?.code ? "Playbook" : "Preview") +
                " · Step " +
                (position + 1) +
                " of " +
                actions.length
              : "Playbook complete"}
          </span>
          <AnswerScrubber
            label="playbook step"
            count={actions.length}
            position={position}
            done={(index) => checklist.done.includes(actions[index]!.code)}
            select={(index) => setPreview(actions[index]!.code)}
          />
          {actions.length > 1 && (
            <div className="ps-step-controls">
              <button
                type="button"
                disabled={position <= 0}
                aria-label="Previous playbook step"
                onClick={() => setPreview(actions[position - 1]?.code ?? "")}
              >
                <ChevronLeft size={17} aria-hidden />
              </button>
              <button
                type="button"
                disabled={position === actions.length - 1}
                aria-label="Next playbook step"
                onClick={() => setPreview(actions[position + 1]?.code ?? "")}
              >
                <ChevronRight size={17} aria-hidden />
              </button>
            </div>
          )}
        </div>
      )}
      <strong aria-live="polite">
        <span key={position} className="ps-answer-page">
          {step?.title || (research ? "Check the need" : "Check what changed")}
        </span>
      </strong>
      <p key={position} className="ps-answer-page">
        {step?.action || steps[0]}
      </p>
    </div>
  );
  return (
    <article className="ps-card ps-answer-card ps-incident" aria-label="Issue recommendation">
      <OpenAnswer
        layout={layout}
        slots={{
          Finding: finding,
          Impact: <Impact payload={payload} quote={quote} />,
          Voice: <Impact payload={payload} quote={quote} startOnVoice />,
          Steps: plan,
          Insight: insight,
          Change: change,
        }}
      />
      <div className="ps-actions-row">
        <button type="button" className="btn primary" onClick={() => go(link, { copilot: null })}>
          Open issue <ArrowRight size={15} />
        </button>
        <button className="btn" type="button" onClick={() => go(link, { tab: "playbook", copilot: null })}>
          <BookOpen size={15} aria-hidden /> View playbook
        </button>
      </div>
      <div className="ps-answer-more">
        <Detail heading={check}>
          {insight && summary && <p>{summary}</p>}
          {step?.doneWhen && <p>{step.doneWhen}</p>}
          <ol start={step?.action ? 1 : 2}>
            {steps.slice(step?.action ? 0 : 1).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ol>
          <div className="ps-row">
            <CopyButton
              text={[title, summary, step?.action, step?.doneWhen, ...steps].filter(Boolean).join("\n\n")}
              label="Copy the plan"
            />
            Copy the plan
          </div>
        </Detail>
      </div>
    </article>
  );
}

type Estimate = { title: string; href: string; typical: number; conservative: number; uncalibrated: boolean };

function ForecastAnswer({ estimate, startTypical }: { estimate: Estimate; startTypical: boolean }) {
  const { go } = useApp();
  const [typicalView, setTypical] = useState(startTypical);
  const { title, href, typical, conservative } = estimate;
  const buffer = Number((conservative - typical).toFixed(2));
  const duration = (days: number) => num(days) + (days === 1 ? " day" : " days");
  return (
    <article className="ps-card ps-answer-card ps-incident" aria-label="Delivery estimate">
      <div className="ps-recommendation">
        <small>
          <CalendarRange aria-hidden size={15} />
          {title} · New simulation
        </small>
        <h3 aria-live="polite">
          {typicalView
            ? "Plan around " + duration(typical)
            : "Allow " + duration(conservative) + " for a safer commitment"}
        </h3>
        <p>
          {typicalView
            ? "Half the simulated timelines finish within this window."
            : "About nine in ten simulated timelines finish within this window."}
        </p>
      </div>
      <div className="ps-delivery">
        <div
          className="ps-delivery-options"
          role="group"
          aria-label="Delivery estimate"
          onKeyDown={(event) => stepReading(event, "horizontal", (index) => setTypical(index === 0))}
        >
          <button type="button" aria-pressed={typicalView} onClick={() => setTypical(true)}>
            <span>Typical</span>
            <strong>{duration(typical)}</strong>
          </button>
          <button type="button" aria-pressed={!typicalView} onClick={() => setTypical(false)}>
            <span>Conservative</span>
            <strong>{duration(conservative)}</strong>
          </button>
        </div>
        {Number.isInteger(conservative) && Number.isInteger(typical) && conservative <= 30 ? (
          <div className="ps-working-days" aria-hidden>
            {Array.from({ length: conservative }, (_, i) => (
              <i
                key={i}
                data-buffer={i >= typical}
                data-active={!typicalView || i < typical}
                style={{
                  transitionDelay: Math.max(0, typicalView ? conservative - 1 - i : i - typical) * 8 + "ms",
                }}
              />
            ))}
          </div>
        ) : (
          <div className="ps-forecast-line" data-buffer={!typicalView} aria-hidden>
            <i style={{ width: (100 * typical) / conservative + "%" }} />
          </div>
        )}
        <span>
          {buffer > 0
            ? duration(buffer) + " of extra time in the conservative estimate"
            : "Both estimates agree"}
        </span>
      </div>
      {safePath(href) && (
        <div>
          <p className="ps-simulation-note">
            Working days only. Your saved plan is unchanged.
            {estimate.uncalibrated && " No shipped bets to calibrate this estimate."}
          </p>
          <button type="button" className="btn primary" onClick={() => go(href, { copilot: null })}>
            Review the bet <ArrowRight size={15} aria-hidden />
          </button>
        </div>
      )}
    </article>
  );
}

function numberFor(source: Row, field: string, unit: string) {
  const match = array(source.authoritativeNumbers)
    .map(rec)
    .find((n) => n.label === field && n.unit === unit && Number.isFinite(n.value));
  return match ? { entity: answerText(match.entity), value: Number(match.value) } : undefined;
}

function delivery(sources: Row[]): Estimate | undefined {
  for (const source of sources) {
    if (source.sourceKind !== "decision_log") continue;
    const median = numberFor(source, "p50", "days");
    const high = numberFor(source, "p90", "days");
    if (median && high && median.entity === high.entity && median.value > 0 && high.value >= median.value)
      return {
        title: median.entity || "Estimated delivery",
        href: str(source.sourceUri),
        typical: median.value,
        conservative: high.value,
        uncalibrated: /Based on 0 shipped bets/i.test(str(source.excerpt)),
      };
  }
}

function changeInShare(sources: Row[]) {
  for (const source of sources) {
    if (source.sourceKind !== "clickhouse_query") continue;
    const before = numberFor(source, "previous_share", "pct")?.value;
    const current = numberFor(source, "current_share", "pct")?.value;
    const change = numberFor(source, "share_change", "pct")?.value;
    if (
      before == null ||
      current == null ||
      change == null ||
      before < 0 ||
      before > 100 ||
      current < 0 ||
      current > 100 ||
      Math.abs(current - before - change) > 0.01
    )
      continue;
    const pct = (n: number) => Number(n.toFixed(2)) + "%";
    return (
      <div className="ps-share-change">
        <strong>
          <ChartNoAxesCombined size={15} aria-hidden /> Share of signals
        </strong>
        <Comparison
          max={0}
          items={[
            ["Previous", before, pct(before)],
            ["Current", current, pct(current)],
          ]}
        />
        <p>
          {change > 0 ? "+" : ""}
          {Number(change.toPrecision(4))} percentage points. The comparison alone can’t explain why.
        </p>
      </div>
    );
  }
  return null;
}

function AnswerCard({
  card,
  sources,
  insight,
  uncertain,
  text,
}: {
  card: Row;
  sources: Row;
  insight: ReactNode;
  uncertain: boolean;
  text: string;
}) {
  const payload = rec(card.payload);
  const fallback = (
    <Reservation
      card={uncertain ? { ...card, verified: false } : card}
      interrupted={!!card.waiting}
      refs={sources}
    />
  );
  if (card.verified !== true || card.waiting || uncertain)
    return (
      <>
        {insight}
        {fallback}
      </>
    );
  const verified = Object.entries(sources).filter(
    ([, value]) => rec(value).verificationStatus === "verified",
  );
  const issuePath = "/issues/" + str(rec(payload.issueReview).id);
  const quote = answerText(
    verified
      .map(([, value]) => rec(value))
      .find((s) => s.sourceKind === "product_signal" && s.sourceUri === issuePath)?.excerpt,
  );
  // A lookup can return numbers for several entities. Charts only bind to a
  // calculation explicitly cited in this answer, never an incidental tool hit.
  const ids = new Set(text.match(/\bev_[\w-]+/g) ?? []);
  const calculations = verified.filter(([id]) => ids.has(id)).map(([, value]) => rec(value));
  const estimate = delivery(calculations);
  const change = !estimate && changeInShare(calculations);
  const layout = chooseLayout(
    answerLayouts(payload, {
      generated: !!insight,
      voice: !!quote,
      forecast: !!estimate,
      change: !!change,
    }),
    card.ui,
  );
  if (!layout)
    return (
      <>
        {insight}
        {fallback}
      </>
    );
  if (!estimate && payload.issueReview)
    return <IssueAnswer payload={payload} layout={layout} quote={quote} insight={insight} change={change} />;
  const main = specialist(payload);
  return (
    <OpenAnswer
      layout={layout}
      slots={{
        Insight: insight,
        Change: change,
        ...(estimate
          ? {
              Schedule: <ForecastAnswer estimate={estimate} startTypical />,
              Commitment: <ForecastAnswer estimate={estimate} startTypical={false} />,
            }
          : main
            ? { [main]: fallback }
            : {}),
      }}
    />
  );
}

// Pick only sources used for this answer. Tool results may include unrelated
// bets or other accounts that happened to be returned by the same lookup.
export function selectedSources(text: string, cards: Row[], refs: Row) {
  const ids = new Set(text.match(/\bev_[\w-]+/g) ?? []);
  const citedCalculations = Object.entries(refs).filter(
    ([id, value]) => ids.has(id) && rec(value).verificationStatus === "verified",
  );
  if (delivery(citedCalculations.map(([, value]) => rec(value)))) {
    return Object.fromEntries(Object.entries(refs).filter(([id]) => ids.has(id)));
  }
  for (const card of cards) {
    const payload = rec(card.payload);
    for (const id of answerSourceIds(payload)) ids.add(id);
    if (payload.cardType === "spec_prd_diff" && payload.pqlGuardrail) {
      for (const [id, value] of Object.entries(refs)) {
        const source = rec(value);
        if (
          source.sourceKind === "clickhouse_query" &&
          source.verificationStatus === "verified" &&
          rec(source.queryRef).pqlQuery === payload.pqlGuardrail &&
          numberFor(source, "guardrail_signals", "count")
        )
          ids.add(id);
      }
    }
  }
  const all = Object.entries(refs);
  const direct = all.filter(([id]) => ids.has(id));
  const issues = new Set(
    direct.filter(([, s]) => rec(s).sourceKind === "clustered_issue").map(([, s]) => rec(s).sourceUri),
  );
  const quotes = all.filter(
    ([, s]) => rec(s).sourceKind === "product_signal" && issues.has(rec(s).sourceUri),
  );
  // The cited customer speaks first even if another matching report had
  // higher account value in the original lookup.
  const cited = new Set(text.match(/\bev_[\w-]+/g) ?? []);
  const first = quotes.filter(([id]) => cited.has(id));
  return Object.fromEntries(direct.length ? [...first, ...direct, ...quotes] : all);
}

export function ExpertAnswer({
  text,
  cards,
  refs,
  actions,
  local,
  model,
  blocked,
  unverified,
  needsLocalCliSetup,
  groundingBasis,
  contextSources = [],
  lookups,
}: {
  text: string;
  cards: Row[];
  refs: Row;
  actions: Row[];
  local: boolean;
  model?: string;
  blocked?: boolean;
  unverified?: boolean;
  needsLocalCliSetup?: boolean;
  groundingBasis?: GroundingBasis;
  contextSources?: ContextSource[];
  lookups?: Lookup[];
}) {
  const { go } = useApp();
  const renderableCards = cards.filter(isRenderableCard);
  const body = answerText(text);
  const sources = selectedSources(text, renderableCards, refs);
  const rejected = blocked || renderableCards.some((c) => rec(c.payload).title === "Review required");
  const uncertain = unverified || /\[[^\]]*Unverified[^\]]*\]/i.test(body);
  const stripHypothesisTag = (value: string) =>
    value.replace(/\s*\[(?:Projected Target — Unverified Hypothesis|Hypothesis — Unverified)\]/g, "").trim();
  const prose = stripHypothesisTag(body);
  const markdownText = stripHypothesisTag(text);
  const showProse = !!prose && (!local || !renderableCards.length || uncertain);
  const card = renderableCards[0];
  // If the helper repeats a report verbatim, keep the original quote in
  // the reader and let Why reveal the full model observation on demand.
  const repeatsQuote =
    card?.helperId === "val" &&
    Object.values(sources).some((value) => {
      const source = rec(value);
      const quote = answerText(source.excerpt);
      return (
        source.sourceKind === "product_signal" &&
        source.verificationStatus === "verified" &&
        !!quote &&
        prose.startsWith(quote)
      );
    });
  const compact =
    card?.verified === true && !uncertain && (repeatsQuote || str(card.ui).endsWith("Insight()])"));
  const insight = showProse ? (
    <Insight
      text={markdownText}
      refs={sources}
      compact={compact}
      hasCard={renderableCards.length > 0}
      interview={
        card?.helperId === "bloom" &&
        rec(card.payload).cardType === "ost_diagnostic" &&
        rec(card.payload).mode !== "traction"
      }
    />
  ) : null;
  const reason = body.match(/IRON-\d+|instructions\b/i)
    ? "I couldn’t confirm this recommendation against the workspace rules. Check the original reports before making a change."
    : "The sources disagree or leave a key question open. Check the underlying reports before making a decision.";
  const modelName = !local ? modelDisplayName(model) : undefined;
  const hasReadableEvidence = readableSources(sources, safePath).length > 0;
  const contextChips = buildContextChips(groundingBasis, contextSources);
  const evidence = <Evidence reader citations={sources} attribution={modelName} />;
  return (
    <section aria-label="Completed analysis" className="ps-answer">
      {rejected ? (
        <div className="ps-stack ps-answer-hold">
          <strong>
            <ShieldAlert size={16} /> Hold off on this decision
          </strong>
          <p>{reason}</p>
          <div>
            <button className="btn" onClick={() => go("/signals", { copilot: null })}>
              Check reports <ArrowUpRight />
            </button>
          </div>
        </div>
      ) : (
        <>
          <ContextChips
            chips={contextChips}
            modelName={modelName}
            showModel={!hasReadableEvidence && !!modelName}
          />
          {!prose && !renderableCards.length && !actions.length && (
            <p className="ps-prose">
              I couldn’t find a matching report. Try naming a product area or a specific problem.
            </p>
          )}
          {uncertain && (
            <p className="ps-answer-caution">
              <ShieldAlert size={16} /> I couldn’t confirm every detail. Check the sources before acting.
            </p>
          )}
          {!!lookups?.length && <CompletedLookups lookups={lookups} />}
          {evidence}
          {!renderableCards.length && insight}
          {renderableCards.map((card, i) => (
            <AnswerCard
              key={str(card.cardId, String(i))}
              card={card}
              sources={sources}
              text={text}
              insight={i === 0 ? insight : null}
              uncertain={!!uncertain}
            />
          ))}
          {actions.map((action, i) => (
            <Proposal key={i} action={action} />
          ))}
        </>
      )}
      {local && renderableCards.some((card) => card.modelFallback) && (
        <small className="ps-local-answer">
          <ShieldAlert size={15} aria-hidden /> The connected AI couldn’t provide a verified reply. This
          analysis uses workspace data.
        </small>
      )}
      {local && !renderableCards.some((card) => card.modelFallback) && needsLocalCliSetup && (
        <small className="ps-local-answer">
          <Terminal size={15} aria-hidden />
          <span>
            Answered from workspace evidence.{" "}
            <button
              type="button"
              className="ps-link"
              onClick={() => go("/settings/ai?setup=assistant&returnTo=connections", { copilot: null })}
            >
              Connect your local CLI
            </button>{" "}
            for AI answers.
          </span>
        </small>
      )}
      {rejected && evidence}
    </section>
  );
}
