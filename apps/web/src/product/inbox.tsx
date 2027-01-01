"use client";

import { Checkbox, KeyHint, Meter } from "@loreanai/chrome-ui";
import {
  Check,
  CircleAlert,
  ArrowRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  CheckCircle2,
  ChevronsUpDown,
  Files,
  ListChecks,
  BookOpen,
  FileText,
  Flag,
  Tags,
  Gauge,
  Target,
  Lightbulb,
  UsersRound,
  MessagesSquare,
  Search,
  Inbox as InboxIcon,
  LockKeyhole,
  Pencil,
  RefreshCw,
  RotateCcw,
  SearchX,
  ShieldCheck,
  SlidersHorizontal,
  MessageSquare,
  X,
} from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { allowLetters } from "../core/url";
import { usePages, useSearchTerm } from "./pages";
import { triage } from "./ui";
import { api, refreshData, type Session, timeAgo, useApp, useData } from "../shared";
import { desktop } from "../desktop";
import { Guidance } from "../guidance";
import { useHelpers } from "../helpers/companions";
import type { Connection } from "./connections";
import {
  array,
  date,
  Detail,
  Dialog,
  Field,
  Head,
  human,
  Load,
  rec,
  type Row,
  rowKey,
  Select,
  str,
  Tabs,
  TableRows,
  useTask,
  safePath,
} from "./ui";
import { answerText } from "./answer-text";
import {
  changeText,
  describeChange,
  draftReview,
  reviewSources,
  displayValue,
  editValues,
  fieldName,
  inputType,
  previousValue,
  recordName,
} from "./change-review";
import "./inbox.css";

export const entities = [
  "product_surface",
  "north_star_metric",
  "clustered_issue",
  "issue_evidence_link",
  "opportunity_node",
  "opportunity_edge",
  "strategic_bet",
  "competitor_diff",
  "capability_matrix_cell",
  "check_rule",
  "spec_document",
  "decision_log",
  "market_opportunity",
  "pivot_analysis",
  "gtm_launch_blueprint",
  "workspace_charter",
  "workspace_skill_override",
];
export const tiers = {
  tier_0_suggest: "Suggest",
  tier_1_guarded_auto: "Guarded auto",
  tier_2_strict_hitl: "Human review",
};
export type Patch = { op: string; path: string; value?: unknown; from?: string };
export type Mutation = {
  operation_kind?: "create" | "patch" | "rollback" | "link";
  saga_id?: string;
  saga_step_order?: number;
  delta_first_summary?: string;
  polygraph_verdict?: string;
  mcp_tool_digests_json?: Record<string, string>;
  id: string;
  target_entity_type: string;
  target_entity_id?: string | null;
  autonomy_tier: string;
  status: string;
  origin_agent?: string | null;
  title?: string;
  rationale?: string;
  patch_ops: Patch[];
  applied_patch_ops?: Patch[] | null;
  before_snapshot?: Row | null;
  after_snapshot?: Row | null;
  before_snapshot_sha256?: string | null;
  after_snapshot_sha256?: string | null;
  tainted_context_warning?: boolean;
  citations_json?: unknown[];
  created_at?: string;
  applied_at?: string;
  expires_at?: string;
  reviewed_at?: string;
  review_note?: string;
  human_sponsor_user_id?: string;
  rollback_of_mutation_id?: string;
};
type Action = "approve" | "reject" | "rollback";
const finished: Record<Action, string> = {
  approve: "Change approved",
  reject: "Proposal rejected",
  rollback: "Change rolled back",
};
const endpoint = "/v1/ai/mutations";

function target(item: Mutation) {
  const related = (field: string) =>
    encodeURIComponent(
      str(
        item.after_snapshot?.[field] ??
          item.before_snapshot?.[field] ??
          item.patch_ops?.find((op) => op.path === "/" + field && (op.op === "add" || op.op === "replace"))
            ?.value,
      ),
    );
  if (item.target_entity_type === "issue_evidence_link") {
    const issue = related("issue_id");
    return issue ? "/issues/" + issue : null;
  }
  if (item.target_entity_type === "opportunity_edge") {
    const node = related("target_node_id") || related("source_node_id");
    return node ? "/strategy?drawer=node:" + node : null;
  }
  if (item.target_entity_type === "spec_document" || item.target_entity_type === "decision_log") {
    const bet = related("bet_id");
    return bet ? "/bets?tab=spec&drawer=bet:" + bet : null;
  }
  if (!item.target_entity_id) return null;
  const id = encodeURIComponent(item.target_entity_id);
  switch (item.target_entity_type) {
    case "workspace_charter":
      return "/settings/ai?tab=charter";
    case "workspace_skill_override":
      return "/settings/ai?tab=skills";
    case "market_opportunity":
      return "/radar?opportunityId=" + id;
    case "pivot_analysis":
      return "/pivot?analysisId=" + id;
    case "gtm_launch_blueprint":
      return "/launch?blueprintId=" + id;
    case "north_star_metric":
      return "/strategy?metric=" + id;
    case "clustered_issue":
      return "/issues/" + id;
    case "product_surface":
      return "/surfaces?drawer=surface:" + id;
    case "opportunity_node":
      return "/strategy?drawer=node:" + id;
    case "strategic_bet":
      return "/bets?drawer=bet:" + id;
    case "competitor_diff":
      return "/competitors?tab=diffs&diff=" + id;
    case "capability_matrix_cell":
      return "/competitors?drawer=cell:" + id;
    case "check_rule":
      return "/rules?drawer=rule:" + id;
    default:
      return null;
  }
}
function reviewShortcuts() {
  return (
    allowLetters() &&
    !document.querySelector('dialog:modal, [role="dialog"][aria-modal="true"], .chrome-command__input')
  );
}
function agentName(id?: string | null) {
  return id ? human(id).replace(/\bcli\b/i, "CLI") : "Workspace";
}
function ownerRequired(m: Mutation) {
  return (
    m.target_entity_type === "workspace_skill_override" ||
    (m.target_entity_type === "workspace_charter" &&
      (m.applied_patch_ops ?? m.patch_ops).some((op) => op.path.split("/")[1] === "iron_laws_json"))
  );
}
function canReview(m: Mutation, session: Session) {
  return (
    !session.read_only &&
    (!ownerRequired(m) || session.role === "owner") &&
    (["owner", "product_lead"].includes(session.role) ||
      (session.role === "engineer" &&
        ["spec_document", "clustered_issue", "issue_evidence_link"].includes(m.target_entity_type)))
  );
}
function label(m: Mutation) {
  return describeChange(m).title;
}
function ProposalKind({ type, name }: { type: string; name: string }) {
  const Icon =
    type === "clustered_issue"
      ? Tags
      : type === "north_star_metric"
        ? Gauge
        : type === "spec_document"
          ? FileText
          : type === "decision_log"
            ? Flag
            : type === "strategic_bet"
              ? Target
              : type === "opportunity_node" || type === "market_opportunity"
                ? Lightbulb
                : Pencil;
  return (
    <span className="proposal-kind" data-record={type}>
      <Icon aria-hidden size={14} />
      {name}
    </span>
  );
}
function vetoed(m: Mutation) {
  return m.polygraph_verdict === "vetoed_ungrounded";
}
function canBatch(m: Mutation) {
  return (
    m.status === "proposed" &&
    m.tainted_context_warning === false &&
    m.autonomy_tier === "tier_0_suggest" &&
    !m.saga_id &&
    !vetoed(m) &&
    m.polygraph_verdict !== "flagged_conflict"
  );
}
function reversible(m: Mutation) {
  return ["approved", "auto_applied"].includes(m.status) && !m.rollback_of_mutation_id;
}

// Repeated requests for the same spec can produce different drafts. Keep each
// decision independent. Only the rows in view participate in bulk review.
function draftGroups(entries: Mutation[]) {
  const byTopic = new Map<string, Mutation[]>();
  for (const m of entries) {
    if (
      m.status !== "proposed" ||
      m.target_entity_type !== "spec_document" ||
      m.operation_kind !== "create" ||
      m.saga_id ||
      vetoed(m) ||
      m.polygraph_verdict === "flagged_conflict"
    )
      continue;
    const { title, subject } = describeChange(m);
    const issue = m.patch_ops.find((op) => op.path === "/issue_id")?.value;
    const key = JSON.stringify([
      title,
      subject,
      issue,
      m.origin_agent,
      m.autonomy_tier,
      m.tainted_context_warning,
      m.polygraph_verdict,
    ]);
    const group = byTopic.get(key);
    if (group) group.push(m);
    else byTopic.set(key, [m]);
  }
  const groups = new Map<string, Mutation[]>();
  for (const group of byTopic.values()) {
    if (group.length > 1) for (const m of group) groups.set(m.id, group);
  }
  return groups;
}

// Only compare quantities with known units and a meaningful zero. In particular,
// IDs, ordinal codes and arbitrary numerals are not progress measurements.
function ChangeRange({
  from,
  to,
  days,
  percent,
}: {
  from: unknown;
  to: unknown;
  days: boolean;
  percent: boolean;
}) {
  if (!days && !percent) return null;
  const numeric = (v: unknown) =>
    typeof v === "number" || (typeof v === "string" && /^\d+(?:\.\d+)?$/.test(v)) ? Number(v) : NaN;
  const a = numeric(from),
    b = numeric(to);
  if (!Number.isFinite(a) || !Number.isFinite(b) || a < 0 || b < 0 || a === b) return null;
  const diff = Number((b - a).toFixed(2));
  if (diff === 0) return null;
  const cap = Math.max(a, b, percent ? 100 : 0);
  const caption =
    (diff > 0 ? "+" : "−") +
    Math.abs(diff).toLocaleString("en-US", { maximumFractionDigits: 2 }) +
    (percent ? " pp" : Math.abs(diff) === 1 ? " day" : " days");
  return (
    <span className="proposal-range">
      <span aria-hidden="true" className="proposal-scale">
        <i style={{ width: (100 * Math.min(a, b)) / cap + "%" }} />
        <i style={{ width: (100 * Math.abs(a - b)) / cap + "%" }} />
        <i style={{ left: (100 * b) / cap + "%" }} />
      </span>
      <span aria-label={percent ? caption.replace(" pp", " percentage points") : undefined}>{caption}</span>
    </span>
  );
}

function QueueSummary({ change: m, record, title }: { change: Mutation; record: string; title: string }) {
  const pending = m.status === "proposed";
  const caution = pending && (vetoed(m) || m.polygraph_verdict === "flagged_conflict");
  const ops = m.applied_patch_ops ?? m.patch_ops;
  const first = ops.find((o) => o.op !== "test");
  let summary = first ? changeText(first, m) : "";
  if (caution) summary = vetoed(m) ? "Approval blocked" : "Check conflicting sources";
  else if (m.rollback_of_mutation_id)
    summary = m.after_snapshot ? "Previous version restored" : "New record removed";
  else if (m.saga_id)
    summary = m.saga_step_order ? "Linked change · Step " + m.saga_step_order : "Linked change";
  else if (m.operation_kind === "create") {
    const sources = reviewSources(m).length;
    const checks = array(ops.find((op) => op.path === "/acceptance_evals")?.value).length;
    return (
      <div className="ps-mobile-diff proposal-facts">
        <span>
          <Files size={14} aria-hidden />
          {reversible(m) ? "Created " : "New "}
          {record.toLowerCase()}
        </span>
        {checks > 0 && (
          <span>
            <ListChecks size={15} aria-hidden />
            {checks} release {checks === 1 ? "check" : "checks"}
          </span>
        )}
        {sources > 0 && (
          <span>
            <BookOpen size={14} aria-hidden />
            {sources} {sources === 1 ? "source" : "sources"}
          </span>
        )}
      </div>
    );
  } else if (ops.length > 1) summary = ops.length + (pending ? " updates to review" : " changes");
  else if (first?.op === "replace" && previousValue(first, m.before_snapshot) != null) {
    const value = previousValue(first, m.before_snapshot);
    const before = displayValue(first, value, m);
    const after = displayValue(first, first.value, m);
    if (before.length + after.length <= 80 && before !== after)
      return (
        <div className="ps-mobile-diff proposal-facts proposal-change">
          <span>{fieldName(first)}</span>
          <span className="proposal-edit">
            <span>{before}</span> <ArrowRight size={15} aria-label="changes to" /> <b>{after}</b>
          </span>
          <ChangeRange
            from={value}
            to={first.value}
            days={first.path.endsWith("_days")}
            percent={before.endsWith("%") && after.endsWith("%")}
          />
        </div>
      );
  }
  if (!summary || summary === title) return null;
  return (
    <div className="ps-mobile-diff" data-caution={caution}>
      {caution && <CircleAlert size={14} aria-hidden />} {summary}
    </div>
  );
}
export function useDiffs(onChange?: () => void) {
  const { params } = useApp();
  const q = useData<Mutation[]>(params.get("aiDiffs") === "0" ? null : endpoint);
  const byTarget = new Map<string, Mutation>();
  for (const m of q.data ?? []) {
    if (
      m.target_entity_id &&
      ["proposed", "auto_applied"].includes(m.status) &&
      !byTarget.has(m.target_entity_id)
    )
      byTarget.set(m.target_entity_id, m);
  }
  return {
    byTarget,
    loading: q.loading,
    changed: () => {
      q.reload();
      onChange?.();
    },
    pending: q.data?.filter((m) => m.status === "proposed") ?? [],
  };
}

function ReviewConflict({ entry, body, close }: { entry: Mutation; body: Row; close: () => void }) {
  const { go } = useApp();
  const url = target(entry);
  const current = rec(body.current ?? body.current_state ?? body.current_snapshot);
  const patch = entry.applied_patch_ops ?? entry.patch_ops;
  return (
    <Dialog title="Review the latest changes" close={close} width={640}>
      <div className="ps-notice ps-warning">
        <CircleAlert aria-hidden />
        Someone updated this record. We kept their changes. Check the current version before trying again.
      </div>
      {Object.keys(current).length > 0 &&
        patch.map((op, i) => (
          <div key={i} className="ps-stack tight">
            <strong>{fieldName(op)}</strong>
            <span>When proposed · {displayValue(op, previousValue(op, entry.before_snapshot), entry)}</span>
            <span>
              {entry.after_snapshot ? "When applied" : "Proposed"} ·{" "}
              {op.op === "remove" ? "Removed" : displayValue(op, op.value, entry)}
            </span>
            <strong>Now · {displayValue(op, previousValue(op, current), entry)}</strong>
          </div>
        ))}
      <Detail heading="Full snapshots">
        {Object.entries({
          "Before AI": entry.before_snapshot,
          "After AI": entry.after_snapshot,
          "Current record": body.current ?? body.current_state ?? body.current_snapshot ?? body.detail,
        }).map(([k, v]) => (
          <div key={k}>
            <h3>{k}</h3>
            <pre>{v ? JSON.stringify(v, null, 2) : "Open the record to compare the latest values."}</pre>
          </div>
        ))}
      </Detail>
      <div className="ps-btns">
        <button className="btn" onClick={close}>
          Cancel
        </button>
        {url && (
          <button
            className="btn primary"
            onClick={() => {
              close();
              go(url);
            }}
          >
            Open current version
          </button>
        )}
      </div>
    </Dialog>
  );
}

export function DiffChip({
  mutation: m,
  onChange,
  expanded = false,
  queue = false,
  edited,
  invalid = false,
  note,
}: {
  mutation: Mutation;
  onChange?: () => void;
  expanded?: boolean;
  queue?: boolean;
  edited?: Patch[];
  invalid?: boolean;
  note?: string;
}) {
  const { go, session, setParams } = useApp();
  const allowed = canReview(m, session);
  const letters = allowLetters();
  const task = useTask();
  const [confirming, confirm] = useState<"reject" | "rollback">();
  const [conflict, setConflict] = useState<Row | null>(null);
  const ops = m.applied_patch_ops ?? m.patch_ops ?? [];
  const op = ops.find((item) => item.op !== "test");
  const summary = op && ops.length === 1 ? changeText(op, m) : label(m);
  const pending = m.status === "proposed";
  const canUndo = reversible(m);
  const confirmUndo = !!m.saga_id || m.operation_kind === "create";
  const undoGroup = "Undo linked changes";
  const inspect = () =>
    queue
      ? setParams({ drawer: "mutation:" + m.id, copilot: null })
      : go("/ai/inbox", { status: "all", drawer: "mutation:" + m.id, copilot: null });
  const act = (action: Action, confirmed = false) => {
    if (!allowed || task.busy || (invalid && action === "approve")) return;
    if (!expanded && action !== "reject") {
      inspect();
      return;
    }
    if (action === "approve" && vetoed(m)) return;
    if (action === "rollback" ? !canUndo : !pending) return;
    if ((action === "reject" || (action === "rollback" && confirmUndo)) && !confirmed) {
      confirm(action);
      return;
    }
    void task.run(async () => {
      try {
        await api(
          action === "rollback" && m.saga_id
            ? "/v1/ai/sagas/" + m.saga_id + "/rollback"
            : endpoint + "/" + m.id + "/" + action,
          action === "approve" ? { edited_patch_ops: edited, approval_note: note } : { reason: note },
        );
        confirm(undefined);
        void refreshData();
        onChange?.();
      } catch (e) {
        const b = rec(rec(e).body);
        if (/CONFLICT|MISMATCH/.test(str(b.code))) {
          confirm(undefined);
          setConflict({ ...b, ...rec(b.details) });
        }
        if (b.code === "REVERIFY_REQUIRED")
          throw new Error("Ask for a new proposal so the revised decision can be checked before approval.");
        if (b.code === "MCP_SCHEMA_CHANGED_SINCE_PROPOSAL")
          throw new Error(
            "A connected tool has changed. Ask the owner to review the connection and request a fresh proposal.",
          );
        throw e;
      }
    }, finished[action]);
  };
  return (
    <span
      className="ps ps-diff ps-line"
      data-queue={queue}
      data-expanded={expanded}
      aria-busy={task.busy}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (
          e.defaultPrevented ||
          e.nativeEvent.isComposing ||
          e.altKey ||
          e.ctrlKey ||
          e.metaKey ||
          e.repeat ||
          !e.currentTarget.contains(e.target as Node) ||
          !reviewShortcuts()
        )
          return;
        const a = ({ a: "approve", u: "rollback", d: "reject" } as Record<string, Action>)[e.key];
        if (a) {
          e.preventDefault();
          e.stopPropagation();
          act(a);
        }
      }}
    >
      {!expanded && (
        <button
          type="button"
          onClick={inspect}
          title={summary}
          aria-description={summary}
          data-command={pending ? "a" : canUndo ? "u" : undefined}
        >
          {queue ? (
            <>
              {pending ? "Review" : "View change"} <ChevronRight aria-hidden size={14} />
            </>
          ) : (
            <>
              <span className="ps-cut">{summary}</span>
              <span className="ps-short-review">{pending ? "Review" : "View"}</span>
              <ChevronRight aria-hidden size={14} />
            </>
          )}
        </button>
      )}
      {allowed && pending && (
        <>
          {expanded && (
            <button
              type="button"
              data-command="a"
              disabled={task.busy || invalid || vetoed(m)}
              onClick={() => act("approve")}
              title={
                vetoed(m)
                  ? "This suggestion needs a stronger source"
                  : invalid
                    ? "Correct your edits before approval"
                    : letters
                      ? "Approve (a)"
                      : "Approve"
              }
            >
              <Check aria-hidden size={16} /> {task.busy && !confirming ? "Applying…" : "Approve"}
            </button>
          )}
          {(expanded || queue) && (
            <button
              type="button"
              data-command="d"
              disabled={task.busy}
              onClick={() => act("reject")}
              aria-haspopup="dialog"
              title={letters ? "Reject (d)" : "Reject"}
              aria-label="Reject proposal"
            >
              <X aria-hidden size={15} />
              {expanded && "Reject"}
            </button>
          )}
        </>
      )}
      {expanded && allowed && canUndo && (
        <button
          type="button"
          data-command="u"
          disabled={task.busy}
          onClick={() => act("rollback")}
          title={letters ? "Undo (u)" : "Undo"}
          aria-haspopup={confirmUndo ? "dialog" : undefined}
        >
          <RotateCcw aria-hidden size={15} />
          {m.saga_id ? undoGroup : "Undo"}
        </button>
      )}
      {expanded && task.error && !conflict && !confirming && (
        <span className="ps-critical" role="alert">
          {task.error}
        </span>
      )}
      {confirming && (
        <Dialog
          title={
            confirming === "reject"
              ? "Reject this proposal?"
              : m.saga_id
                ? undoGroup + "?"
                : "Remove this new record?"
          }
          width={460}
          close={() => !task.busy && confirm(undefined)}
        >
          <strong>{label(m)}</strong>
          <p>
            {confirming === "reject"
              ? "The current version stays as it is. This proposal will leave the review queue. Rejection cannot be undone."
              : m.saga_id
                ? "This reverses every applied step and rejects any pending steps in this group. If a record has changed, the whole group stays as it is."
                : "This removes the record created by this proposal. Check the record before continuing."}
          </p>
          {note && <p className="ps-muted">Review note · {note}</p>}
          {task.error && (
            <p role="alert" className="ps-critical">
              {task.error}
            </p>
          )}
          <div className="ps-btns">
            <button type="button" className="btn" disabled={task.busy} onClick={() => confirm(undefined)}>
              Cancel
            </button>
            <button
              type="button"
              className="btn ps-reject"
              disabled={task.busy}
              aria-busy={task.busy}
              onClick={() => act(confirming, true)}
            >
              {task.busy
                ? "Saving…"
                : confirming === "reject"
                  ? "Reject proposal"
                  : m.saga_id
                    ? undoGroup
                    : "Remove record"}
            </button>
          </div>
        </Dialog>
      )}
      {conflict && <ReviewConflict entry={m} body={conflict} close={() => setConflict(null)} />}
    </span>
  );
}

// Give feedback while editing. Field permissions and snapshot consistency are checked by the ledger.
function parseOperations(draft: string): { patch?: Patch[]; issue?: string } {
  let candidate: unknown;
  try {
    candidate = JSON.parse(draft);
  } catch {
    return { issue: "Enter a valid JSON Patch array." };
  }
  if (!Array.isArray(candidate) || !candidate.length || candidate.length > 100)
    return { issue: "Include between 1 and 100 operations in a JSON array." };
  for (const [i, item] of candidate.entries()) {
    const { op, path } = rec(item);
    const prefix = "Operation " + (i + 1) + " · ";
    if (typeof op !== "string" || !["add", "replace", "remove", "test"].includes(op))
      return { issue: prefix + "Use add, replace, remove or test." };
    if (
      typeof path !== "string" ||
      path.length > 512 ||
      !/^\/[a-z][a-z0-9_]*(?:\/[^/]+)*$/.test(path) ||
      /~(?![01])/.test(path)
    )
      return { issue: prefix + "Enter a valid path such as /title." };
    if (path.split("/").some((field) => ["__proto__", "constructor", "prototype"].includes(field)))
      return { issue: prefix + "This path is protected." };
    if (op !== "remove" && !Object.hasOwn(item, "value"))
      return { issue: prefix + "Include a value for " + op + "." };
  }
  if (candidate.every((item) => item.op === "test")) return { issue: "Include at least one change." };
  return { patch: candidate };
}

function ContextNotes({ item, skip }: { item: Mutation; skip: string[] }) {
  const notes = new Map<string, Row>();
  for (const source of reviewSources(item)) {
    const excerpt = answerText(source.excerpt ?? source.quote ?? source.summary);
    if (excerpt && !skip.includes(excerpt)) notes.set(excerpt, source);
  }
  if (!notes.size) return null;
  return (
    <Detail heading="View sources">
      <div className="ps-stack">
        {[...notes].map(([excerpt, source]) => {
          const href = str(source.sourceUri);
          const name = answerText(source.title ?? rec(array(source.authoritativeNumbers)[0]).entity);
          return (
            <div className="ps-stack tight" key={excerpt}>
              {name && <strong>{name}</strong>}
              <p>{excerpt}</p>
              {safePath(href) && (
                <a href={href} className="ps-link">
                  Open source <ArrowUpRight aria-hidden size={14} />
                </a>
              )}
            </div>
          );
        })}
      </div>
    </Detail>
  );
}

function ReportReader({ quotes, check, item }: { quotes: string[]; check: boolean; item: Mutation }) {
  const [index, setIndex] = useState(0);
  const at = Math.min(index, quotes.length - 1);
  const source = reviewSources(item).find(
    (entry) =>
      safePath(str(entry.sourceUri)) &&
      answerText(entry.excerpt ?? entry.quote ?? entry.summary) === quotes[at],
  );
  return (
    <section className="proposal-quote" data-check={check} aria-label="Customer reports">
      <header>
        <strong>
          <MessageSquare aria-hidden size={15} />
          {check ? "Check this customer report before approving" : "Customer report"}
        </strong>
        {quotes.length > 1 && (
          <div className="proposal-reader-controls">
            <button
              type="button"
              aria-label="Previous report"
              onClick={() => setIndex((at + quotes.length - 1) % quotes.length)}
            >
              <ChevronLeft size={16} aria-hidden />
            </button>
            <span>
              {at + 1} / {quotes.length}
            </span>
            <button type="button" aria-label="Next report" onClick={() => setIndex((at + 1) % quotes.length)}>
              <ChevronRight size={16} aria-hidden />
            </button>
          </div>
        )}
      </header>
      <div aria-live="polite" aria-atomic="true">
        <blockquote key={at} dir="auto">
          “{quotes[at]}”
        </blockquote>
      </div>
      {source && (
        <a className="ps-link" href={str(source.sourceUri)}>
          Open source <ArrowUpRight aria-hidden size={14} />
        </a>
      )}
    </section>
  );
}

function customerReports(m: Mutation, why: string) {
  return [
    ...new Set(
      array(rec(m.before_snapshot?.top_attributes).representative_quotes)
        .map((quote) => answerText(quote))
        .filter((quote) => quote && quote !== why),
    ),
  ];
}

function RowReports({ item, why }: { item: Mutation; why: string }) {
  const [open, setOpen] = useState(false);
  const quotes = customerReports(item, why);
  if (!quotes.length) return null;
  return (
    <details
      className="proposal-evidence"
      onClick={(e) => e.stopPropagation()}
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>
        <MessagesSquare size={14} aria-hidden />
        {quotes.length} customer {quotes.length === 1 ? "report" : "reports"}
        <ChevronDown size={14} aria-hidden />
      </summary>
      {open && <ReportReader item={item} quotes={quotes} check={false} />}
    </details>
  );
}

function Impact({ item: m }: { item: Mutation }) {
  if (m.target_entity_type !== "clustered_issue") return null;
  const accounts = Number(m.before_snapshot?.unique_accounts_count);
  const reports = Number(m.before_snapshot?.signal_count);
  if (!(accounts > 0 || reports > 0)) return null;
  return (
    <div className="proposal-impact">
      {accounts > 0 && (
        <span>
          <UsersRound aria-hidden size={15} />
          <b>{accounts.toLocaleString()}</b> {accounts === 1 ? "account affected" : "accounts affected"}
        </span>
      )}
      {reports > 0 && (
        <span>
          <MessagesSquare aria-hidden size={15} />
          <b>{reports.toLocaleString()}</b> {reports === 1 ? "signal" : "signals"}
        </span>
      )}
    </div>
  );
}

// An illustrated index mark for each type of record. Quantities live in
// ChangeRange so an unknown value never turns into a fabricated chart.
function RecordPrint({ type }: { type: string }) {
  const { still } = useHelpers();
  const issue = type === "clustered_issue";
  const goal = type === "north_star_metric";
  const bet = type === "strategic_bet";
  const hatch = useId();
  return (
    <svg viewBox="0 0 128 104" aria-hidden="true" className="proposal-print" data-still={still}>
      <defs>
        <pattern id={hatch} width="4" height="4" patternUnits="userSpaceOnUse" patternTransform="rotate(32)">
          <path d="M0 0V4" stroke="currentColor" strokeWidth="2.5" />
        </pattern>
      </defs>
      <g fill="none" stroke="currentColor" strokeLinejoin="round" strokeLinecap="round">
        <g className="print-shadow" strokeWidth="1.3">
          <path d="M4 56h12m96 0h12M66 4v9m0 81v6" />
          <circle cx="66" cy="53" r="41" strokeDasharray="1 4" />
        </g>
        {issue ? (
          <>
            <path d="M22 57 58 21h35v35L57 92Z" fill={`url(#${hatch})`} opacity=".65" />
            <g className="print-ink">
              <path d="M32 46 68 11h34v34L66 80Z" fill="currentColor" />
              <circle cx="89" cy="24" r="5.5" fill="var(--bg-surface)" />
              <path d="M49 48 64 63m-9-21 15 15m-9-21 9 9" stroke="var(--bg-surface)" strokeWidth="2.2" />
              <path d="M89 24c16-22 41 1 22 7-7 2-14-1-19-5" strokeWidth="1.75" />
            </g>
          </>
        ) : goal || bet ? (
          <>
            <circle cx="66" cy="53" r="33" fill={`url(#${hatch})`} />
            <circle cx="66" cy="53" r="23" strokeWidth="2" fill="var(--bg-surface)" />
            {goal ? (
              <>
                <circle cx="66" cy="53" r="12" fill="currentColor" />
                <path
                  className="print-ink"
                  d="M66 53 99 20m-8 8 1-11 12-11-1 10h10l-11 11Z"
                  strokeWidth="3"
                  fill="currentColor"
                />
              </>
            ) : (
              <g className="print-ink">
                <path d="M66 36v17l12 7" strokeWidth="3.5" />
                <circle cx="66" cy="53" r="3" fill="currentColor" />
              </g>
            )}
          </>
        ) : (
          <>
            <rect
              x="33"
              y="23"
              width="52"
              height="68"
              rx="4"
              fill={`url(#${hatch})`}
              transform="rotate(-10 59 57)"
            />
            <g className="print-ink">
              <path d="M48 12h36l16 16v52H48Z" fill="var(--bg-surface)" strokeWidth="2" />
              <path d="M84 12v16h16" fill="currentColor" />
              <path d="M59 39h29M59 47h29M59 55h21" strokeWidth="3" />
            </g>
          </>
        )}
      </g>
    </svg>
  );
}

function ProposalPreview({ item: m }: { item: Mutation }) {
  const { setParams } = useApp();
  const { record, title, subject, why, effect } = describeChange(m);
  const quotes = customerReports(m, why);
  const draft = draftReview(m, m.applied_patch_ops ?? m.patch_ops);
  const pending = m.status === "proposed";
  const caution = pending && (vetoed(m) || m.polygraph_verdict === "flagged_conflict");
  const note = pending && !caution ? draft?.effect || effect : answerText(m.review_note);
  return (
    <aside
      aria-label="Change preview"
      className="proposal-preview"
      tabIndex={-1}
      data-record={m.target_entity_type}
    >
      <div className="preview-header">
        <div>
          <span>{record}</span>
          <h3>{subject || title}</h3>
        </div>
        <RecordPrint type={m.target_entity_type} />
      </div>
      <Impact item={m} />
      {why && <p>{why}</p>}
      {caution && (
        <strong className="ps-critical">
          {vetoed(m) ? "Approval blocked" : "Check conflicting sources"}
        </strong>
      )}
      {quotes.length > 0 ? (
        <ReportReader item={m} quotes={quotes} check={false} />
      ) : note ? (
        <div className="preview-note">
          <strong>{pending ? "If approved" : "Review note"}</strong>
          <p>{note}</p>
        </div>
      ) : null}
      <button
        className="ps-link"
        type="button"
        onClick={() => setParams({ drawer: "mutation:" + m.id, copilot: null })}
      >
        Open full change <ArrowUpRight size={15} aria-hidden />
      </button>
    </aside>
  );
}

function MutationDetail({ item: m, onChange }: { item: Mutation; onChange: () => void }) {
  const [editing, edit] = useState<"fields" | "technical">();
  const [edits, setEdits] = useState<Record<number, string>>({});
  const [draft, setDraft] = useState(JSON.stringify(m.patch_ops, null, 2));
  const [note, setNote] = useState("");
  const editor = useRef<HTMLTextAreaElement>(null);
  const form = useRef<HTMLDivElement>(null);
  const feedback = useId();
  const { session, setParams } = useApp();
  const link = target(m);
  const pending = m.status === "proposed";
  const applied = reversible(m);
  const allowed = canReview(m, session);
  const rejected = m.status === "rejected";
  const undone = m.status === "rolled_back" || !!m.rollback_of_mutation_id;
  const blocked = vetoed(m);
  const warning = m.polygraph_verdict === "flagged_conflict";
  const fixed =
    ["spec_document", "pivot_analysis", "market_opportunity", "workspace_skill_override"].includes(
      m.target_entity_type,
    ) ||
    m.patch_ops.some(
      (op) =>
        /^\/(status|roadmap_horizon|recommended_path|decision_markdown)$/.test(op.path) &&
        /\b(kill(?:ed)?|pivot(?:ed)?)\b/i.test(str(op.value)),
    );
  const canEdit = pending && allowed && !blocked && !fixed;
  const { patch, issue }: { patch?: Patch[]; issue?: string } = !editing
    ? {}
    : editing === "technical"
      ? parseOperations(draft)
      : editValues(m.patch_ops, edits, m.before_snapshot);
  const ops = patch ?? m.applied_patch_ops ?? m.patch_ops;
  const { record, title, subject, why, effect, next } = describeChange(m, ops);
  const preview = !editing && draftReview(m, ops);
  const quotes = customerReports(m, why);
  const confirmQuote = quotes.length > 0 && pending && !blocked && !warning && m.tainted_context_warning;
  const reset = () => {
    setEdits({});
    setDraft(JSON.stringify(m.patch_ops, null, 2));
    edit(undefined);
  };
  useEffect(() => {
    if (editing === "technical") editor.current?.focus();
    if (editing === "fields") form.current?.querySelector<HTMLElement>("input,textarea")?.focus();
  }, [editing]);
  return (
    <>
      <section className="proposal-intro" data-record={m.target_entity_type}>
        <div className="ps-split">
          <span className="proposal-identity">
            <ProposalKind type={m.target_entity_type} name={record} />
            {subject && <> · {subject}</>}
          </span>
          {link && (
            <a href={link} className="ps-link">
              Open {record.toLowerCase()} <ArrowUpRight aria-hidden size={14} />
            </a>
          )}
        </div>
        <div className="preview-header">
          <h3>{title}</h3>
          <RecordPrint type={m.target_entity_type} />
        </div>
        <div role="status" className="proposal-outcome" data-applied={applied}>
          {applied ? (
            <>
              <CheckCircle2 aria-hidden size={17} />{" "}
              {m.status === "auto_applied" ? "Applied automatically" : "Change applied"}
            </>
          ) : undone ? (
            m.operation_kind === "create" || (m.operation_kind === "rollback" && !m.after_snapshot) ? (
              "The new record was removed."
            ) : (
              "The previous version was restored."
            )
          ) : rejected ? (
            "Rejected. The original record was left unchanged."
          ) : !pending ? (
            "Expired. Request a new suggestion to try again."
          ) : null}
        </div>
        {m.rollback_of_mutation_id && (
          <div>
            <button
              className="ps-link"
              type="button"
              onClick={() => setParams({ drawer: "mutation:" + m.rollback_of_mutation_id })}
            >
              View the original change <ArrowUpRight aria-hidden size={14} />
            </button>
          </div>
        )}
        {applied && next && <p>{next}</p>}
        {why && <p>{why}</p>}
        <Impact item={m} />
      </section>
      {m.saga_id && (
        <div className="ps-line">
          <span>Step {m.saga_step_order} of a group. Undo affects all linked changes.</span>
          <button
            className="ps-link"
            onClick={() =>
              setParams({
                sagaId: m.saga_id!,
                status: "all",
                drawer: null,
                ...Object.fromEntries(
                  ["target", "entity", "tier", "tainted", "q", "agent"].map((k) => [k, null]),
                ),
              })
            }
          >
            See linked changes
          </button>
        </div>
      )}
      {preview ? (
        <div className="proposal-values">
          {preview.sections.map(
            (section) =>
              section.items.length > 0 && (
                <section key={section.heading} className="proposal-value">
                  <h4>{section.heading}</h4>
                  {section.items.length === 1 ? (
                    <p>{section.items[0]}</p>
                  ) : (
                    <ul>
                      {section.items.map((item, i) => (
                        <li key={i}>{item}</li>
                      ))}
                    </ul>
                  )}
                </section>
              ),
          )}
          {preview.draft && (
            <Detail heading="Read the full spec">
              <p className="proposal-document">{preview.draft}</p>
            </Detail>
          )}
          {pending && <p className="proposal-effect">{preview.effect}</p>}
        </div>
      ) : (
        !!ops.length && (
          <div className="proposal-values" ref={form} data-record={m.target_entity_type}>
            {ops.map((op, i) => {
              if (m.operation_kind === "create" && editing === "fields" && !inputType(op)) return null;
              const original = previousValue(op, m.before_snapshot);
              const kind = editing === "fields" ? inputType(op) : null;
              const input = {
                value:
                  edits[i] ??
                  (op.path === "/friction_category"
                    ? displayValue(op, op.value, m)
                    : str(m.patch_ops[i]?.value)),
                "aria-describedby": issue ? feedback : undefined,
                "aria-invalid": !!issue && edits[i] != null,
                onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
                  setEdits({ ...edits, [i]: e.target.value }),
              };
              const current =
                applied && m.after_snapshot && !op.path.endsWith("/-")
                  ? previousValue(op, m.after_snapshot)
                  : op.value;
              const before = displayValue(op, original, m);
              const after = displayValue(op, current, m);
              return (
                <section className="proposal-value" key={i}>
                  <h4>{fieldName(op)}</h4>
                  {op.op === "test" ? (
                    <p>Requires {displayValue(op, op.value, m)}</p>
                  ) : (
                    <div className="proposal-pair" data-editing={!!kind}>
                      {m.operation_kind !== "create" && (
                        <>
                          <div>
                            <small>{pending ? "Current" : "Before"}</small>
                            <p>{before}</p>
                          </div>
                          <ArrowRight aria-hidden size={17} />
                        </>
                      )}
                      <div className="proposal-target">
                        {kind ? (
                          <Field label={"New " + fieldName(op).toLowerCase()}>
                            {kind === "textarea" ? (
                              <textarea rows={3} {...input} />
                            ) : kind === "checkbox" ? (
                              <input
                                type="checkbox"
                                checked={edits[i] == null ? !!op.value : edits[i] === "true"}
                                onChange={(e) => setEdits({ ...edits, [i]: String(e.target.checked) })}
                              />
                            ) : (
                              <input type={kind} step={kind === "number" ? "any" : undefined} {...input} />
                            )}
                          </Field>
                        ) : (
                          <>
                            <small>
                              {applied ? "Applied" : undone ? "Undone" : rejected ? "Rejected" : "Suggested"}
                            </small>
                            <p>{op.op === "remove" ? "Removed" : after}</p>
                          </>
                        )}
                      </div>
                    </div>
                  )}
                  {op.op === "replace" && !issue && before !== after && (
                    <ChangeRange
                      from={original}
                      to={current}
                      days={op.path.endsWith("_days")}
                      percent={before.endsWith("%") && after.endsWith("%")}
                    />
                  )}
                </section>
              );
            })}
            {pending && effect && <p className="proposal-effect">{effect}</p>}
          </div>
        )
      )}
      {pending &&
        (blocked || warning || (m.tainted_context_warning && !confirmQuote) ? (
          <div className={"ps-notice " + (blocked ? "ps-danger" : "ps-warning")}>
            <CircleAlert aria-hidden />
            {blocked
              ? "Approval is blocked. The available information doesn’t support this change. Reject it and ask for a new suggestion with a reliable source."
              : warning
                ? "The sources disagree. Check the current record before deciding."
                : "This suggestion uses outside information. Check the source before approving."}
          </div>
        ) : (
          fixed && (
            <p className="ps-muted">
              Changes to this recommendation need a fresh review. Request a new suggestion to revise it.
            </p>
          )
        ))}
      {quotes.length > 0 && <ReportReader quotes={quotes} check={!!confirmQuote} item={m} />}
      <ContextNotes item={m} skip={[why, ...quotes]} />
      {m.review_note && (
        <p>
          <strong>Review note</strong> · {answerText(m.review_note)}
        </p>
      )}
      {!allowed && (pending || applied) && (
        <div className="ps-notice">
          <LockKeyhole aria-hidden />
          {session.read_only
            ? "This workspace is read-only. You can review the suggestion here."
            : ownerRequired(m)
              ? "Ask a workspace owner to review this suggestion."
              : "Ask a workspace owner or product lead to review this suggestion."}
        </div>
      )}
      {allowed && (pending || applied) && (
        <Detail heading={note ? "Edit decision note" : "Add a note"}>
          <Field label="Review note" hint="Optional. Saved with your decision.">
            <textarea rows={2} value={note} maxLength={4000} onChange={(e) => setNote(e.target.value)} />
          </Field>
        </Detail>
      )}
      <Detail heading="Technical details">
        <div className="ps-stack">
          <small>
            Proposed by {agentName(m.origin_agent)} · {date(m.created_at, true)}
          </small>
          {!!Object.keys(m.mcp_tool_digests_json ?? {}).length && (
            <p>Connected tool definitions are checked again before approval.</p>
          )}
          {m.polygraph_verdict && m.polygraph_verdict !== "not_required" && (
            <p>Independent check · {human(m.polygraph_verdict)}</p>
          )}
          {canEdit && !editing && (
            <button className="btn" onClick={() => edit("technical")}>
              <Pencil aria-hidden />
              Edit patch
            </button>
          )}
          {editing === "technical" ? (
            <Field
              label="Edited operations"
              hint="Approval keeps the original suggestion in the change history."
            >
              <textarea
                rows={9}
                ref={editor}
                spellCheck={false}
                value={draft}
                aria-invalid={!!issue}
                aria-describedby={feedback}
                className="ps-num ps-patch-editor"
                onChange={(e) => setDraft(e.target.value)}
              />
            </Field>
          ) : (
            <pre>{JSON.stringify(ops, null, 2)}</pre>
          )}
          {m.applied_patch_ops && (
            <Detail heading="Original proposal">
              <pre>{JSON.stringify(m.patch_ops, null, 2)}</pre>
            </Detail>
          )}
          <Detail heading="Change history">
            <dl className="proposal-log">
              {Object.entries({
                "Change ID": m.id,
                "Human sponsor": m.human_sponsor_user_id,
                Created: date(m.created_at, true),
                Applied: date(m.applied_at, true),
                Reviewed: date(m.reviewed_at, true),
                "Before SHA-256": m.before_snapshot_sha256,
                "After SHA-256": m.after_snapshot_sha256,
              }).map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{v || "—"}</dd>
                </div>
              ))}
            </dl>
            {m.before_snapshot && (
              <Detail heading="Before snapshot">
                <pre>{JSON.stringify(m.before_snapshot, null, 2)}</pre>
              </Detail>
            )}
            {m.after_snapshot && (
              <Detail heading="After snapshot">
                <pre>{JSON.stringify(m.after_snapshot, null, 2)}</pre>
              </Detail>
            )}
            {!!m.citations_json?.length && (
              <Detail heading="Source records">
                <pre>{JSON.stringify(m.citations_json, null, 2)}</pre>
              </Detail>
            )}
          </Detail>
        </div>
      </Detail>
      {allowed && (pending || applied) && (
        <div className="proposal-controls">
          {editing && (
            <div
              id={feedback}
              className={"ps-row ps-patch-status " + (issue ? "ps-critical" : "ps-muted")}
              role="status"
            >
              {issue ? <CircleAlert aria-hidden /> : <Pencil aria-hidden />}
              {issue || "Approval will apply your edits. The original suggestion stays in history."}
            </div>
          )}
          <div className="ps-split">
            {canEdit && (editing || m.patch_ops.some(inputType)) && (
              <button type="button" className="btn" onClick={() => (editing ? reset() : edit("fields"))}>
                {editing ? <RotateCcw aria-hidden /> : <Pencil aria-hidden />}
                {editing ? "Discard edits" : "Edit suggestion"}
              </button>
            )}
            <DiffChip
              mutation={m}
              expanded
              invalid={!!issue || blocked}
              edited={editing ? patch : undefined}
              note={note}
              onChange={() => {
                reset();
                setNote("");
                onChange();
              }}
            />
          </div>
        </div>
      )}
    </>
  );
}

type Batch = { action: "approve" | "reject"; entries: Mutation[]; skipped: number };

function BatchReview({
  batch,
  close,
  complete,
}: {
  batch: Batch;
  close: () => void;
  complete: (accepted: Set<string>) => void;
}) {
  const { action, entries, skipped } = batch;
  const approve = action === "approve";
  const task = useTask();
  const [note, write] = useState("");
  const [progress, advance] = useState(0);
  const caption =
    (approve ? "Approve " : "Reject ") + entries.length + (entries.length === 1 ? " proposal" : " proposals");
  const submit = () =>
    task.run(async () => {
      const accepted = new Set<string>();
      // Keep the snapshot fixed while requests settle, with a bounded number of writes in flight.
      const body = approve ? { approval_note: note.trim() } : { reason: note.trim() };
      for (let start = 0; start < entries.length; start += 4) {
        const group = entries.slice(start, start + 4);
        const results = await Promise.allSettled(
          group.map((m) => api(endpoint + "/" + m.id + "/" + action, body)),
        );
        for (const [i, result] of results.entries()) {
          if (result.status === "fulfilled") accepted.add(group[i]!.id);
        }
        advance(start + group.length);
      }
      complete(accepted);
    });
  return (
    <Dialog
      title={caption + "?"}
      close={() => {
        if (!task.busy) close();
      }}
      width={530}
    >
      <p>
        {approve
          ? "Only simple internal suggestions can be approved together. Check each one before approving."
          : "These proposals will leave the review queue. Rejection cannot be undone."}
        {!!skipped && " " + skipped + " will remain selected for individual review."}
      </p>
      <ol className="ps-batch-list" aria-label="Proposals to review" tabIndex={0}>
        {entries.map((m) => (
          <li key={m.id}>
            <strong>{label(m)}</strong>
            <small>
              {recordName(m.target_entity_type)} · {agentName(m.origin_agent)}
            </small>
            {m.operation_kind === "create" ? (
              <span>{draftReview(m, m.patch_ops)?.effect || describeChange(m).effect}</span>
            ) : (
              m.patch_ops.map((op, i) => <span key={i}>{changeText(op, m)}</span>)
            )}
          </li>
        ))}
      </ol>
      <Field label="Review note" hint="Optional. This note will appear on every reviewed proposal.">
        <textarea
          rows={2}
          maxLength={4000}
          value={note}
          disabled={task.busy}
          onChange={(e) => write(e.target.value)}
        />
      </Field>
      {task.error && (
        <p role="alert" className="ps-critical">
          {task.error}
        </p>
      )}
      <div className="ps-btns">
        <button type="button" className="btn" disabled={task.busy} onClick={close}>
          Cancel
        </button>
        <button type="button" className="btn primary" disabled={task.busy} onClick={submit}>
          {approve ? <Check /> : <X />}
          <span role="status">{task.busy ? progress + " of " + entries.length + " reviewed" : caption}</span>
        </button>
      </div>
    </Dialog>
  );
}

const statusLabels = {
  proposed: "Needs review",
  auto_applied: "Auto-applied",
  approved: "Approved",
  rolled_back: "Rolled back",
  rejected: "Rejected",
  expired: "Expired",
  all: "All",
};

function FirstChanges() {
  const { session, go, ask } = useApp();
  const canAdd = !session.read_only && session.role !== "viewer";
  const connections = useData<Connection[]>(canAdd ? "/v1/ai/connections" : null);
  const online = connections.data?.some((c) => c.status === "connected");
  if (connections.loading)
    return (
      <Load query={connections} rows={3}>
        {null}
      </Load>
    );
  return (
    <Guidance
      helper="val"
      title="No AI changes yet"
      description={
        !canAdd
          ? "When someone suggests a change, you’ll see what it affects, why it matters and who approved it."
          : online
            ? "Ask an expert for a suggestion. Compare it with the current version here and decide whether to apply it."
            : desktop
              ? "Connect your local CLI or a model to suggest product changes. Review the impact here before anything is applied."
              : "Connect an agent or model to suggest product changes. Review the impact here before anything is applied."
      }
      action={
        !canAdd ? (
          <button className="btn" onClick={() => go("/signals")}>
            Explore signals
          </button>
        ) : online ? (
          <button className="btn primary" onClick={() => ask("", { draft: true })}>
            Open expert
          </button>
        ) : (
          <button
            className="btn primary"
            onClick={() =>
              go(
                desktop && !connections.data?.length && !connections.error
                  ? "/settings/ai?setup=agent&returnTo=connections"
                  : "/settings/ai",
                { copilot: null },
              )
            }
          >
            {connections.data?.length || connections.error
              ? "Check AI connections"
              : desktop
                ? "Connect local CLI"
                : "Connect an agent"}
          </button>
        )
      }
    />
  );
}

export function Inbox() {
  const { params, setParams, toast, session } = useApp();
  const search = useSearchTerm(params.get("q") || "");
  const status =
    (Object.keys(statusLabels) as Array<keyof typeof statusLabels>).find(
      (key) => key === params.get("status"),
    ) ?? "proposed";
  const query = new URLSearchParams({ limit: "200", status });
  if (params.get("sagaId")) query.set("sagaId", params.get("sagaId")!);
  if (search) query.set("q", search);
  const filters = {
    entity: "target_entity_type",
    target: "target_entity_id",
    tier: "autonomy_tier",
    agent: "origin_agent",
    tainted: "tainted",
  };
  for (const [key, field] of Object.entries(filters)) {
    const selected = params.get(key);
    if (!selected || selected === "all") continue;
    query.set(field, key === "tainted" ? String(selected === "tainted_only") : selected);
  }
  const q = usePages<Mutation>(endpoint + "?" + query);
  const totals = rec(JSON.parse(q.headers?.get("X-Status-Counts") || "{}"));
  const matches = Object.values(totals).reduce<number>((sum, n) => sum + Number(n), 0);
  const agents = array(JSON.parse(q.headers?.get("X-Origin-Agents") || "[]")).map((agent) => str(agent));
  const total = q.headers?.get("X-Total-Count");
  const activeFilters = [...Object.keys(filters), "q", "sagaId"];
  const cleared = Object.fromEntries(activeFilters.map((k) => [k, null]));
  const isFiltered = activeFilters.some(
    (key) => params.get(key) && (key === "q" || params.get(key) !== "all"),
  );
  const id = params.get("drawer")?.match(/^mutation:([a-z0-9_-]+)$/i)?.[1];
  const detail = useData<Mutation>(id ? endpoint + "/" + id : null);
  const [selected, setSelected] = useState<string[]>([]);
  const [peek, setPeek] = useState("");
  const hoverDelay = useRef<number | undefined>(undefined);
  const cancelPeek = () => window.clearTimeout(hoverDelay.current);
  const [moreFilters, showFilters] = useState(false);
  const filtersId = useId();
  const filterCount = Object.keys(filters).filter(
    (key) => key !== "target" && params.get(key) && params.get(key) !== "all",
  ).length;
  const [batch, review] = useState<Batch>();
  const [expandedDrafts, expandDrafts] = useState<string[]>([]);
  const groups = draftGroups(q.data ?? []);
  const expanded = (group: Mutation[]) =>
    expandedDrafts.includes(group[0]!.id) || group.some((m) => m.id === id && m !== group[0]);
  const visible = (q.data ?? []).flatMap((m) => {
    const group = groups.get(m.id);
    if (!group) return [m];
    if (m !== group[0]) return [];
    return expanded(group) ? group : [m];
  });
  const agentList = [
    ...new Set([...agents, params.get("agent"), ...visible.map((m) => m.origin_agent)]),
  ].filter((agent): agent is string => !!agent && agent !== "all");
  const emptyInbox = !isFiltered && q.headers?.has("X-Status-Counts") && matches === 0 && !visible.length;
  const eligible = q.error ? [] : visible.filter((m) => m.status === "proposed" && canReview(m, session));
  const selectedIds = new Set(selected);
  const chosen = eligible.filter((m) => selectedIds.has(m.id));
  const chosenIds = new Set(chosen.map((m) => m.id));
  const approved = chosen.filter(canBatch);
  const update = (reviewed: string) => {
    setSelected((ids) => ids.filter((id) => id !== reviewed));
    q.reload();
    if (reviewed === id) detail.reload();
  };
  const changeStatus = (next: string) => {
    setParams({ status: next });
    setSelected([]);
  };
  const count = (key: string) =>
    q.headers?.has("X-Status-Counts") ? (key === "all" ? matches : Number(totals[key] ?? 0)) : null;
  const counts = Object.fromEntries(
    Object.entries(statusLabels).map(([k, v]) => [
      k,
      <>
        {v}
        <span className="ps-caption" data-empty={count(k) === 0 && status !== k}>
          {count(k) ?? "–"}
        </span>
      </>,
    ]),
  );
  const item = (detail.data?.id === id ? detail.data : null) ?? visible.find((m) => m.id === id);
  const preview = !id && (visible.find((m) => m.id === peek) ?? visible[0]);
  function previewOnRest(
    candidate: string,
    { pointerType, movementX }: { pointerType: string; movementX: number },
  ) {
    if (!preview || pointerType !== "mouse") return;
    cancelPeek();
    // Reading down the queue should be quick. Give a slower diagonal move
    // towards the preview on the right time to cross intervening rows.
    if (candidate !== preview.id)
      hoverDelay.current = window.setTimeout(() => setPeek(candidate), movementX > 0 ? 300 : 140);
  }
  const recent = q.headers?.get("X-Recent-Auto-Applied");
  const burst = Number(recent) >= 10;
  const selectionQuery = query.toString();
  useEffect(() => {
    setSelected([]);
    expandDrafts([]);
    setPeek("");
  }, [selectionQuery]);
  useEffect(() => cancelPeek, [id, selectionQuery]);
  useEffect(() => {
    if (id || chosen.length || q.loadingMore) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) q.reload();
    }, 30000);
    return () => window.clearInterval(timer);
  }, [q.reload, q.loadingMore, id, chosen.length]);
  return (
    <section className="ps ps-page ps-inbox">
      <Head title="AI inbox">
        {!emptyInbox && Number(recent) > 0 && (
          <div className="ps-row ps-auto-cap" title="Automatic changes in the last five minutes">
            <ShieldCheck />
            <span>Auto-applied</span>
            {recent != null ? (
              <Meter
                aria-label="Automatic changes in the last five minutes"
                value={Number(recent)}
                max={10}
                segments={10}
                showValue={false}
              />
            ) : (
              <span aria-hidden="true" />
            )}
            <span className="ps-num">{recent ?? "–"}/10 · 5m</span>
          </div>
        )}
        <button
          className="btn"
          aria-busy={q.loadingMore}
          disabled={q.loadingMore}
          onClick={() => {
            q.reload();
            if (id) detail.reload();
          }}
        >
          <RefreshCw /> Refresh
        </button>
      </Head>
      {burst && (
        <div role="status" className="ps-notice ps-warning">
          <CircleAlert />
          Ten changes were applied automatically in five minutes. New proposals require review until the
          window resets.
        </div>
      )}
      {!emptyInbox && (
        <>
          <Tabs items={counts} change={changeStatus} label="Change status" active={status} />
          <div className="inbox-status-picker">
            <Select
              label="Change status"
              value={status}
              change={changeStatus}
              items={Object.fromEntries(
                Object.entries(statusLabels).map(([key, value]) => {
                  const total = count(key);
                  return [
                    key,
                    (key === "all" ? "All changes" : value) + (total == null ? "" : " · " + total),
                  ];
                }),
              )}
            />
            {status !== "proposed" && (
              <button className="btn ghost" onClick={() => changeStatus("proposed")}>
                Needs review
              </button>
            )}
          </div>
          <div className="ps-line ps-inbox-filters">
            <label className="ps-inbox-search">
              <Search size={15} aria-hidden />
              <input
                className="field"
                type="search"
                aria-label="Search changes"
                placeholder="Search changes"
                maxLength={500}
                value={params.get("q") || ""}
                onChange={(e) => setParams({ q: e.target.value })}
              />
            </label>
            <button
              type="button"
              className="btn ps-filter-toggle"
              aria-controls={filtersId}
              aria-expanded={moreFilters}
              onClick={() => showFilters(!moreFilters)}
            >
              <SlidersHorizontal size={15} /> Filters{filterCount ? " · " + filterCount : ""}
            </button>
            {params.get("target") && (
              <button className="btn" onClick={() => setParams({ target: null })}>
                This record only · Clear
              </button>
            )}
            {params.get("sagaId") && (
              <button className="btn" onClick={() => setParams({ sagaId: null })}>
                Linked changes · Clear
              </button>
            )}
            <div id={filtersId} className="ps-filter-options" data-open={moreFilters}>
              <Select
                items={{
                  all: "All types",
                  ...Object.fromEntries(entities.map((key) => [key, recordName(key)])),
                }}
                value={params.get("entity") || "all"}
                change={(entity) => setParams({ entity })}
                label="Change type"
              />
              <Select
                items={{
                  all: "All review policies",
                  tier_0_suggest: "Suggested",
                  tier_1_guarded_auto: "Automatic",
                  tier_2_strict_hitl: "Individual review",
                }}
                value={params.get("tier") || "all"}
                change={(tier) => setParams({ tier })}
                label="Review policy"
              />
              <Select
                items={{
                  all: "All agents",
                  ...Object.fromEntries(agentList.map((agent) => [agent, agentName(agent)])),
                }}
                value={params.get("agent") || "all"}
                change={(agent) => setParams({ agent })}
                label="Agent"
              />
              <Select
                items={{
                  all: "All sources",
                  tainted_only: "Includes outside sources",
                  clean_only: "Internal only",
                }}
                value={params.get("tainted") || "all"}
                change={(tainted) => setParams({ tainted })}
                label="Source"
              />
            </div>
            {(!!params.get("q") || filterCount > 0) && (
              <button className="btn ghost ps-filters-clear" onClick={() => setParams(cleared)}>
                Clear filters
              </button>
            )}
          </div>
        </>
      )}
      {chosen.length > 0 && (
        <div className="ps-line ps-inbox-batch">
          <span className="ps-grow" role="status">
            {chosen.length} selected
            {approved.length < chosen.length
              ? " · " + (chosen.length - approved.length) + " need individual approval"
              : ""}
          </span>
          <button type="button" className="btn ghost" onClick={() => setSelected([])}>
            Clear selection
          </button>
          <button className="btn" onClick={() => review({ action: "reject", entries: chosen, skipped: 0 })}>
            Reject selected
          </button>
          <button
            className="btn primary"
            disabled={!approved.length}
            onClick={() =>
              review({ action: "approve", entries: approved, skipped: chosen.length - approved.length })
            }
          >
            Approve {approved.length} eligible
          </button>
        </div>
      )}
      <Load query={q}>
        {!visible.length ? (
          matches > 0 && status !== "all" ? (
            <Guidance
              icon={InboxIcon}
              title={
                status === "proposed"
                  ? "No changes waiting for review"
                  : "No " + statusLabels[status].toLowerCase() + " changes"
              }
              description={
                (matches === 1 ? "1 change is" : matches + " changes are") +
                (isFiltered
                  ? " available under other statuses with these filters."
                  : " available in the review history.")
              }
              action={
                <button className="btn" onClick={() => setParams({ status: "all" })}>
                  {isFiltered ? "Search all statuses" : "View all changes"}
                </button>
              }
            />
          ) : isFiltered ? (
            <Guidance
              icon={SearchX}
              title="No changes match these filters"
              description="Try another search, or see the full history across all records and statuses."
              action={
                <button className="btn" onClick={() => setParams({ ...cleared, status: "all" })}>
                  View all changes
                </button>
              }
            />
          ) : (
            <FirstChanges />
          )
        ) : (
          <div
            className="proposal-desk"
            onKeyDown={(event) => {
              if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
                return;
              const target = event.target as HTMLElement;
              const selector =
                event.key === "ArrowRight" && target.matches("tr[tabindex]")
                  ? ".proposal-preview"
                  : event.key === "ArrowLeft" && target.closest(".proposal-preview")
                    ? "tr[data-preview=true]"
                    : null;
              if (!selector) return;
              const next = event.currentTarget.querySelector<HTMLElement>(selector);
              if (!next?.getClientRects().length) return;
              event.preventDefault();
              event.stopPropagation();
              next.focus();
            }}
          >
            <div className="ps-table-wrap ps-inbox-table">
              <table className="proposal-list" aria-label="Suggestions and decisions">
                <colgroup>
                  <col />
                  <col />
                  <col className="proposal-actions-col" />
                </colgroup>
                <thead>
                  <tr>
                    <th>
                      {eligible.length > 0 && (
                        <Checkbox
                          aria-label="Select visible proposals"
                          checked={
                            chosen.length > 0 && (chosen.length === eligible.length || "indeterminate")
                          }
                          onCheckedChange={(checked) =>
                            setSelected(checked === true ? eligible.map((m) => m.id) : [])
                          }
                        />
                      )}
                    </th>
                    <th colSpan={2}>
                      {total || visible.length} {Number(total || visible.length) === 1 ? "change" : "changes"}
                      {status === "proposed" ? " waiting for review" : ""}
                      {q.data && q.data.length > visible.length && (
                        <span className="proposal-group-count"> · {visible.length} shown</span>
                      )}
                    </th>
                  </tr>
                </thead>
                <TableRows
                  rows={visible}
                  estimate={132}
                  followIndex={id ? visible.findIndex((m) => m.id === id) : -1}
                >
                  {(m) => {
                    const { title, record, why, subject } = describeChange(m);
                    const group = groups.get(m.id);
                    const more = group && group[0] === m ? group.length - 1 : 0;
                    const open = () => setParams({ drawer: "mutation:" + m.id, copilot: null });
                    return (
                      <tr
                        key={m.id}
                        tabIndex={0}
                        data-active={m.id === id}
                        data-preview={!!preview && preview.id === m.id}
                        data-record={m.target_entity_type}
                        data-selected={chosenIds.has(m.id)}
                        onPointerEnter={(event) => previewOnRest(m.id, event)}
                        onPointerMove={(event) => previewOnRest(m.id, event)}
                        onPointerLeave={cancelPeek}
                        onFocus={() => {
                          cancelPeek();
                          if (!id) setPeek(m.id);
                        }}
                        onClick={open}
                        onKeyDown={(e) => {
                          if ((e.target as HTMLElement).closest(".proposal-evidence")) return;
                          if (
                            e.target === e.currentTarget &&
                            !e.defaultPrevented &&
                            (e.key === "Escape" || reviewShortcuts()) &&
                            !e.nativeEvent.isComposing &&
                            ["a", "u", "d", "x", "Escape"].includes(e.key) &&
                            !e.metaKey &&
                            !e.ctrlKey &&
                            !e.altKey &&
                            !e.repeat
                          ) {
                            e.preventDefault();
                            e.stopPropagation();
                            if (e.key === "x")
                              return e.currentTarget
                                .querySelector<HTMLButtonElement>('button[role="checkbox"]')
                                ?.click();
                            if (e.key === "Escape") return setSelected([]);
                            const button = e.currentTarget.querySelector<HTMLButtonElement>(
                              'button[data-command="' + e.key + '"]',
                            );
                            if (button) button.click();
                          } else rowKey(e, open);
                        }}
                      >
                        <td onClick={(e) => e.stopPropagation()}>
                          {m.status === "proposed" && canReview(m, session) && (
                            <Checkbox
                              aria-label={"Select " + label(m)}
                              checked={selectedIds.has(m.id)}
                              onCheckedChange={(checked) =>
                                setSelected((current) =>
                                  checked === true ? [...current, m.id] : current.filter((s) => s !== m.id),
                                )
                              }
                            />
                          )}
                        </td>
                        <td className="ps-description">
                          <div className="proposal-line">
                            <div className="proposal-about">
                              <div className="proposal-meta">
                                <span>
                                  <ProposalKind type={m.target_entity_type} name={record} />
                                  {subject && <span className="proposal-subject">{subject}</span>}
                                </span>
                                {m.created_at && (
                                  <time dateTime={m.created_at} title={date(m.created_at, true)}>
                                    {timeAgo(m.created_at)}
                                  </time>
                                )}
                                {status === "all" && (
                                  <span>
                                    {statusLabels[m.status as keyof typeof statusLabels] ?? human(m.status)}
                                  </span>
                                )}
                              </div>
                              <strong>{title}</strong>
                              {why &&
                                !(
                                  m.operation_kind === "create" && m.target_entity_type === "spec_document"
                                ) && <p className="proposal-reason">{why}</p>}
                            </div>
                            <QueueSummary change={m} record={record} title={title} />
                            {!id && m.target_entity_type === "clustered_issue" && (
                              <RowReports item={m} why={why} />
                            )}
                          </div>
                          {!!more && group && (
                            <button
                              className="ps-link proposal-fold"
                              type="button"
                              aria-expanded={expanded(group)}
                              onClick={(event) => {
                                event.stopPropagation();
                                if (expanded(group)) {
                                  const related = new Set(group.slice(1).map((entry) => entry.id));
                                  setSelected((ids) => ids.filter((entry) => !related.has(entry)));
                                  if (id && related.has(id)) setParams({ drawer: null });
                                  expandDrafts((ids) => ids.filter((entry) => entry !== m.id));
                                } else expandDrafts((ids) => [...ids, m.id]);
                              }}
                            >
                              <ChevronsUpDown size={15} aria-hidden />
                              {expanded(group) ? "Hide" : "Show"} {more} related{" "}
                              {more === 1 ? "draft" : "drafts"}
                            </button>
                          )}
                        </td>
                        <td className="proposal-actions">
                          <DiffChip mutation={m} onChange={() => update(m.id)} queue />
                        </td>
                      </tr>
                    );
                  }}
                </TableRows>
              </table>
            </div>
            {preview && <ProposalPreview key={preview.id} item={preview} />}
          </div>
        )}
      </Load>
      {!!visible.length && !q.error && (
        <div className="ps-line ps-inbox-keys">
          {preview && (
            <span className="proposal-preview-key">
              <KeyHint keys={["→"]} /> Preview
            </span>
          )}
          <span>
            <KeyHint keys={["Enter"]} /> Review
          </span>
          {allowLetters() && eligible.length > 0 && (
            <>
              <span>
                <KeyHint keys={["x"]} /> Select
              </span>
              <span>
                <KeyHint keys={["a"]} /> Open suggestion
              </span>
              <span>
                <KeyHint keys={["d"]} /> Reject
              </span>
            </>
          )}
          {allowLetters() && visible.some((m) => reversible(m) && canReview(m, session)) && (
            <span>
              <KeyHint keys={["u"]} /> Review undo
            </span>
          )}
        </div>
      )}
      {q.more && !q.error && (
        <div className="ps-split">
          <small>
            Showing {visible.length} of {total || "more"} matching changes.
          </small>
          <button className="btn" disabled={q.loadingMore} onClick={q.loadMore}>
            {q.loadingMore ? "Loading…" : "Load older changes"}
          </button>
        </div>
      )}
      {batch && (
        <BatchReview
          batch={batch}
          close={() => review(undefined)}
          complete={(accepted) => {
            review(undefined);
            setSelected((current) => current.filter((id) => !accepted.has(id)));
            q.reload();
            if (accepted.size) void refreshData();
            toast(
              accepted.size +
                " of " +
                batch.entries.length +
                " " +
                (batch.action === "approve" ? "approved" : "rejected") +
                (accepted.size < batch.entries.length
                  ? ". Review the remaining proposals individually."
                  : ""),
            );
          }}
        />
      )}
      {id && (
        <Dialog
          drawer
          dock
          title="Review change"
          navigation={triage(visible, id, (m) => setParams({ drawer: "mutation:" + m.id }))}
          close={() => setParams({ drawer: null })}
        >
          {detail.status === 403 || detail.status === 404 ? (
            <Guidance
              compact
              error
              title="This change is unavailable"
              description={
                detail.status === 403
                  ? "Ask your workspace owner for access to this record."
                  : "Check the workspace and open another change from the inbox."
              }
              action={
                <button className="btn" onClick={() => setParams({ drawer: null })}>
                  Back to inbox
                </button>
              }
            />
          ) : item ? (
            <MutationDetail key={item.id} item={item} onChange={() => update(item.id)} />
          ) : (
            <Load query={detail}>{null}</Load>
          )}
        </Dialog>
      )}
    </section>
  );
}
