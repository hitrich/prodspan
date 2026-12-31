"use client";
import { useState } from "react";
import {
  type LucideIcon,
  Activity,
  GitBranch,
  Bot,
  MessageSquare,
  FileText,
  ChevronRight,
  Milestone,
  Waypoints,
  Target,
  Ticket,
  ClipboardCheck,
  CircleAlert,
} from "lucide-react";
import { api, refreshData, useApp, useData } from "../shared";
import { Field, Submit, human, useTask } from "../product/ui";
import { answerText } from "../product/answer-text";
import type { Evidence, Surface } from "./models";

type Link = {
  id: string;
  depth: number;
  relation: string;
  source_entity_type: string;
  source_entity_id: string;
  target_entity_type: string;
  target_entity_id: string;
  recorded_at: string;
  valid_from: string;
  valid_to: string | null;
};
const names: Record<string, string> = {
  clustered_issue: "Issue",
  opportunity_node: "Opportunity",
  strategic_bet: "Strategic bet",
  ai_mutation: "AI change",
  ai_eval_trace: "AI answer",
  eval_trace_annotation: "Answer review",
  competitor_diff: "Competitor change",
  spec_document: "Specification",
  decision_log: "Decision",
  market_opportunity: "Product idea",
  external_ticket: "Linked ticket",
  signal: "Customer activity",
};

const linkIcons: Record<string, LucideIcon> = {
  clustered_issue: CircleAlert,
  opportunity_node: Waypoints,
  strategic_bet: Target,
  ai_mutation: Bot,
  ai_eval_trace: MessageSquare,
  eval_trace_annotation: ClipboardCheck,
  spec_document: FileText,
  decision_log: Milestone,
  external_ticket: Ticket,
  release: GitBranch,
  signal: Activity,
};
const relations: Record<string, string> = {
  evidenced_by: "is supported by",
  caused_regression: "is linked to",
  promoted_to: "led to",
  implemented_by: "was put into practice through",
  superseded_by: "was replaced by",
  verified_by: "was checked against",
  mutated_by: "was updated through",
};

export function Lineage({ data }: { data: Evidence }) {
  const { go, setParams } = useApp();
  const { id } = data.issue;
  const describe = (kind: string, key: string) => {
    if (kind === "clustered_issue" && key === id) return "This issue";
    if (kind === "release" && data.release?.id === key) {
      return "Release " + answerText(data.release.version_tag || data.release.title);
    }
    return names[kind] ?? human(kind);
  };
  const destination = (kind: string, key: string) => {
    if (kind === "clustered_issue" && id === key) return null;
    if (!/^[\da-f-]{36}$/i.test(key)) return null;
    if (kind === "release" && data.release?.id === key)
      return () => setParams({ tab: "culprit", step: null });
    if (kind === "clustered_issue") return () => go("/issues/" + key);
    if (kind === "ai_mutation") return () => go("/ai/inbox", { status: "all", drawer: "mutation:" + key });
    if (kind === "competitor_diff")
      return () => go("/competitors", { tab: "diffs", diff: key, drawer: "diff:" + key });
    if (kind === "strategic_bet") return () => go("/bets", { betId: key, drawer: "bet:" + key });
    if (kind === "opportunity_node") return () => go("/strategy", { ostNode: key, drawer: "node:" + key });
    return null;
  };
  const [query, setQuery] = useState("");
  const history = useData<{ edges: Link[]; more: boolean }>("/v1/causal-graph/clustered_issue/" + id + query);
  const date = (value: string) =>
    new Date(value).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short" });
  return (
    <div className="ps-stack">
      <h3>What this issue influenced</h3>
      <details className="inspection-details">
        <summary>{query ? "Edit history filters" : "Look back at an earlier date"}</summary>
        <form
          className="ps-stack tight"
          onSubmit={(e) => {
            e.preventDefault();
            const params = new URLSearchParams();
            new FormData(e.currentTarget).forEach((v, k) => {
              if (v) params.set(k, k === "max_hops" ? String(v) : new Date(String(v)).toISOString());
            });
            setQuery("?" + params);
          }}
          onReset={() => setQuery("")}
        >
          <Field label="Show links active on">
            <input type="datetime-local" name="as_of_valid" />
          </Field>
          <Field label="Include only records saved by">
            <input type="datetime-local" name="as_of_recorded" />
          </Field>
          <Field label="Steps away from this issue">
            <select name="max_hops" defaultValue={5}>
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n}>{n}</option>
              ))}
            </select>
          </Field>
          <div className="ps-btns">
            <button className="btn">Apply filters</button>
            <button type="reset" className="btn ghost">
              Today
            </button>
          </div>
        </form>
        <small>Local time · Up to eight links per record, with decisions shown first.</small>
      </details>
      {history.error ? (
        <p role="alert">
          Could not load links. <button onClick={history.reload}>Retry</button>
        </p>
      ) : !history.data ? (
        "Loading links…"
      ) : !history.data.edges.length ? (
        query ? (
          <p>
            No links were active on those dates. Choose Today in the history filters to check the current
            issue.
          </p>
        ) : (
          <div>
            <p>No related work has been linked yet.</p>
            <button className="text-link" onClick={() => setParams({ tab: "waterfall", step: null })}>
              View issue timeline
            </button>
          </div>
        )
      ) : (
        history.data.edges.map((r) => {
          const source = describe(r.source_entity_type, r.source_entity_id);
          const target = describe(r.target_entity_type, r.target_entity_id);
          const evidence = data.evidence.find(
            (entry) =>
              entry.source_type === r.target_entity_type && entry.external_ref_id === r.target_entity_id,
          );
          const excerpt = answerText(evidence?.excerpt_redacted);
          const brief = excerpt && excerpt.length <= 72 ? excerpt : "";
          const kind = target === "This issue" ? r.source_entity_type : r.target_entity_type;
          const Icon = linkIcons[kind] ?? Waypoints;
          const toTarget = destination(r.target_entity_type, r.target_entity_id);
          const toSource = destination(r.source_entity_type, r.source_entity_id);
          return (
            <details className="history-link" key={r.id}>
              <summary>
                <Icon size={17} aria-hidden />
                <span>
                  {source === "This issue" && r.relation === "evidenced_by" ? (
                    <strong>{brief || target}</strong>
                  ) : (
                    <>
                      <strong>{source}</strong> {relations[r.relation] ?? r.relation.replaceAll("_", " ")}{" "}
                      {target === "This issue" ? "this issue" : target}
                    </>
                  )}
                  <small>
                    {source === "This issue" &&
                      r.relation === "evidenced_by" &&
                      (brief ? target + " · " : "Evidence · ")}
                    {date(r.valid_from)} · {r.depth === 1 ? "Direct link" : r.depth + " steps away"}
                  </small>
                </span>
                <ChevronRight size={15} aria-hidden />
              </summary>
              <div className="ps-stack tight">
                {excerpt && <p>{excerpt}</p>}
                <small>
                  Recorded {date(r.recorded_at)}
                  {r.valid_to && " · Ended " + date(r.valid_to)}
                </small>
                {(toTarget || toSource) && (
                  <div className="actions wrap">
                    {toSource && (
                      <button className="text-link" onClick={toSource}>
                        Open {source}
                      </button>
                    )}
                    {toTarget && (
                      <button className="text-link" onClick={toTarget}>
                        Open {target}
                      </button>
                    )}
                  </div>
                )}
                <details>
                  <summary>Record IDs</summary>
                  <code>
                    {r.source_entity_id} → {r.target_entity_id}
                  </code>
                </details>
              </div>
            </details>
          );
        })
      )}
      {history.data?.more && (
        <small>Showing the first 100 links. Choose fewer steps to narrow the results.</small>
      )}
    </div>
  );
}

export function SurfaceEconomics({ surface: s }: { surface: Surface }) {
  const task = useTask(),
    { session, go } = useApp();
  const write = session.role === "owner" && !session.read_only;
  const weights = {
    tp: "Value of passing a good answer",
    tn: "Value of catching a bad answer",
    fp: "Cost of passing a bad answer",
    fn: "Cost of rejecting a good answer",
  };
  return (
    <details className="inspection-details">
      <summary>AI reliability · {human(s.intelligence_tier ?? "assisted")}</summary>
      <div className="ps-stack">
        {s.pass_pow_3 != null && s.pass_at_3 != null ? (
          <div>
            <strong>Correct answers across {s.trial_groups} tasks</strong>
            <dl className="reliability-comparison">
              {(
                [
                  ["At least once in three tries", s.pass_at_3],
                  ["All three times", s.pass_pow_3],
                ] as const
              ).map(([label, score]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>
                    {(score * 100).toFixed(1)}%
                    <span className="impact-track" aria-hidden>
                      <i style={{ width: score * 100 + "%" }} />
                    </span>
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        ) : (
          <p>Reliability requires three or more graded runs per task.</p>
        )}
        <button
          className="text-link"
          onClick={() => go("/signals", { mode: "ai_traces", q: "surface:" + s.slug })}
        >
          Review AI answers
        </button>
        <form
          className="ps-stack tight"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void task.run(async () => {
              await api(
                "/v1/surfaces/" + s.id,
                {
                  intelligence_tier: f.get("tier"),
                  value_matrix_json: Object.fromEntries(
                    Object.keys(weights).map((k) => [k, Number(f.get(k))]),
                  ),
                },
                "PATCH",
              );
              refreshData();
            }, "Value matrix saved");
          }}
        >
          <Field label="How independently the AI works">
            <select name="tier" disabled={!write} defaultValue={s.intelligence_tier}>
              {["assisted", "augmented", "autonomous"].map((k) => (
                <option key={k} value={k}>
                  {human(k)}
                </option>
              ))}
            </select>
          </Field>
          {Object.entries(weights).map(([k, label]) => (
            <Field key={k} label={label + " ($)"}>
              <input
                name={k}
                defaultValue={s.value_matrix_json?.[k]}
                type="number"
                required
                min={0}
                max={1000000}
                step=".01"
                disabled={!write}
              />
            </Field>
          ))}
          {task.error && <small role="alert">{task.error}</small>}
          {write && <Submit busy={task.busy}>Save values</Submit>}
        </form>
      </div>
    </details>
  );
}
