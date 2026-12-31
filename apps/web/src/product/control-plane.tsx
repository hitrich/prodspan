"use client";
import { useState } from "react";
import { api, timeAgo, useApp, useData } from "../shared";
import {
  ArrowRight,
  Check,
  ChevronRight,
  CircleAlert,
  CircleDashed,
  ClipboardCheck,
  FileDiff,
  Users,
} from "lucide-react";
import { type Connection, connectionLabel } from "./connection-forms";
import { SettingBreakdown } from "./connection-preview";
import { CopyButton, Detail, Field, human, Load, rec, Status, Submit, useTask } from "./ui";
type Changed = (n: 0 | 1 | "saving") => void;
type Rules = {
  iron_laws_json: string[];
  golden_rules_json: string[];
  preferences_json: string[];
  ground_truths_json: string[];
  glossary_terms_json: Record<string, string>;
  glossary_md: string;
  updated_at?: string;
  rule_conflict_log_json?: unknown[];
};
const laws = {
  require_citations: "Require sources for claims",
  require_two_accounts: "Require reports from at least two accounts",
  no_auto_apply: "Require manual approval",
  no_external_handoff: "Keep tasks inside this workspace",
};
const groups = {
  golden_rules_json: ["Guidance for recommendations", "Suggest the smallest test before proposing a build."],
  preferences_json: ["Preferences", "Use weekly totals and show amounts in USD."],
  ground_truths_json: ["Facts about your product", "A new account is active after its first export."],
} as const;
function ReviewSummary({ reviews }: { reviews: unknown[] }) {
  const unverified = reviews.filter((r) => rec(r).verdict === "vetoed_ungrounded").length;
  const conflicting = reviews.filter((r) => rec(r).verdict === "flagged_conflict").length;
  return (
    <Detail heading={"Past review flags · " + reviews.length}>
      {unverified > 0 && (
        <p>
          <b>{unverified} without enough support.</b> Check that every claim links to a customer report or
          measurement.
        </p>
      )}
      {conflicting > 0 && (
        <p>
          <b>{conflicting} needing a closer look.</b> Compare the recommendation with its sources before
          acting.
        </p>
      )}
      <CopyButton label="Copy recent review details" text={JSON.stringify(reviews.slice(-10), null, 2)} />
    </Detail>
  );
}
function Safeguards({ initial, disabled }: { initial: string[]; disabled: boolean }) {
  const rules = Object.entries(laws);
  const [enabled, setEnabled] = useState(() => new Set(initial));
  const total = rules.filter(([name]) => enabled.has(name)).length;
  return (
    <fieldset className="ps-stack charter-laws" disabled={disabled}>
      <legend>Required safeguards · Owners only</legend>
      <div className="ps-split ps-law-preview">
        <span aria-live="polite">
          {total} of {rules.length} selected
        </span>
        <svg aria-hidden="true" viewBox="0 0 120 40" fill="none">
          {rules.map(([name], index) => (
            <g key={name} transform={"translate(" + index * 30 + " 0)"} data-on={enabled.has(name)}>
              <path
                d="M3 9L15 4L27 9V18Q27 29 15 36Q3 29 3 18Z"
                fill="currentColor"
                fillOpacity=".12"
                stroke="currentColor"
                strokeWidth="1.5"
              />
              <path
                d="M10 19L14 23L21 15"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                pathLength={1}
              />
            </g>
          ))}
        </svg>
      </div>
      {rules.map(([key, label]) => (
        <label key={key} className="ps-line">
          <input
            type="checkbox"
            name="iron_laws_json"
            value={key}
            checked={enabled.has(key)}
            onChange={(e) => {
              const next = new Set(enabled);
              if (e.target.checked) next.add(key);
              else next.delete(key);
              setEnabled(next);
            }}
          />
          {label}
        </label>
      ))}
    </fieldset>
  );
}

export function Charter({ changed }: { changed: Changed }) {
  const { session } = useApp();
  const url = "/v1/workspaces/" + session.workspace_id + "/charter";
  const q = useData<Rules>(url),
    task = useTask(),
    current = q.data;
  const owner = session.role === "owner";
  const write = !session.read_only && (owner || session.role === "product_lead");
  return (
    <Load query={q}>
      {current && (
        <form
          className="ps-charter ps-stack"
          key={current.updated_at}
          onChange={() => changed(1)}
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const lines = (k: string) =>
              String(form.get(k) ?? "")
                .split("\n")
                .map((line) => line.trim())
                .filter(Boolean);
            void task.run(async () => {
              const terms = lines("glossary").map((line) => {
                const i = line.indexOf("=");
                if (i <= 0 || !line.slice(i + 1).trim())
                  throw new Error("Define one term per line, such as Enterprise = segment:enterprise.");
                return [line.slice(0, i).trim(), line.slice(i + 1).trim()];
              });
              if (new Set(terms.map((t) => t[0])).size !== terms.length)
                throw new Error("Glossary terms must be unique.");
              changed("saving");
              try {
                await api(
                  url,
                  {
                    iron_laws_json: owner ? form.getAll("iron_laws_json") : undefined,
                    glossary_terms_json: Object.fromEntries(terms),
                    ...Object.fromEntries(Object.keys(groups).map((k) => [k, lines(k)])),
                  },
                  "PATCH",
                );
                changed(0);
                q.reload();
              } catch (error) {
                changed(1);
                throw error;
              }
            }, "Workspace charter saved");
          }}
        >
          <div className="ps-stack tight">
            <h2>Workspace charter</h2>
            <p className="ps-muted">
              {write
                ? "Choose what the expert must check and how it should advise your team."
                : "These rules guide answers and proposed changes across your workspace."}
            </p>
          </div>
          <div className="ps-charter-layout">
            <div className="ps-stack">
              <Safeguards initial={current.iron_laws_json} disabled={!owner || !write || task.busy} />
              {!!current.rule_conflict_log_json?.length && (
                <ReviewSummary reviews={current.rule_conflict_log_json} />
              )}
            </div>
            <div className="ps-stack">
              {write && (
                <p className="ps-muted">Write one instruction per line. Leave a field empty to skip it.</p>
              )}
              {Object.entries(groups).map(([k, [label, example]]) => (
                <Field key={k} label={label}>
                  <textarea
                    name={k}
                    placeholder={write ? example : "None set"}
                    disabled={!write || task.busy}
                    defaultValue={current[k as keyof typeof groups].join("\n")}
                  />
                </Field>
              ))}
              <Field label="Glossary" hint="Pair a team term with a search filter. Use one pair per line.">
                <textarea
                  rows={2}
                  name="glossary"
                  placeholder={write ? "Enterprise = segment:enterprise" : "None set"}
                  disabled={!write || task.busy}
                  defaultValue={Object.entries(current.glossary_terms_json)
                    .map(([k, v]) => k + " = " + v)
                    .join("\n")}
                />
              </Field>
              {task.error && (
                <p className="ps-critical" role="alert">
                  {task.error}
                </p>
              )}
              <div className="ps-btns">
                <span className="ps-row ps-muted">
                  Saved glossary <CopyButton label="Copy saved glossary" text={current.glossary_md} />
                </span>
                {write && <Submit busy={task.busy}>Save charter</Submit>}
              </div>
            </div>
          </div>
        </form>
      )}
    </Load>
  );
}
type Revision = {
  id: string;
  skill_slug: string;
  candidate_diff_md: string;
  overrides: number;
  status: string;
  candidate_sha256: string;
  staged_mutation_id?: string;
  judge_panel_lift_pct?: number;
};
const monitors = {
  stale_bets: ["Overdue outcomes", "Record the 30-day results for shipped bets.", "Review bets", "/bets"],
  changed_sources: [
    "Competitor updates",
    "Check what changed in the last 24 hours before adjusting a plan.",
    "Compare changes",
    "/competitors?tab=diffs",
  ],
  dead_bridges: [
    "Unresponsive agents",
    "Test agents that haven’t responded for five minutes.",
    "Test connections",
    "/settings/ai?tab=connections",
  ],
  circuit_oscillation: [
    "Repeated safety stops",
    "Review suggestions if automatic changes stop twice in 30 minutes.",
    "Review changes",
    "/ai/inbox",
  ],
  drifting_judges: [
    "AI reviewers to check",
    "Compare AI ratings with your team’s reviews before relying on them.",
    "Inspect ratings",
    "/signals?mode=ai_traces",
  ],
  cache_drop: [
    "Low reuse of saved context",
    "Check usage if long requests reused less than 65% of their text over the past day.",
    "Check usage",
    "/signals?mode=ai_traces",
  ],
} as const;
function Monitors() {
  const { go } = useApp();
  const w = useData<{ metadata_json?: Record<string, number | boolean>; created_at?: string }>(
    "/v1/ai/watchdogs",
  );
  const data = w.data?.metadata_json;
  const entries = Object.entries(monitors);
  const flagged = entries.filter(([id]) => data?.[id]);
  const clear = entries.filter(([id]) => !data?.[id]);
  return (
    <section className="ps-stack ps-monitors">
      <div className="ps-split">
        <h2>Workspace monitors</h2>
        {w.data?.created_at && (
          <small title={new Date(w.data.created_at).toLocaleString()}>
            Last change {timeAgo(w.data.created_at)}
          </small>
        )}
      </div>
      <Load query={w} rows={2}>
        <SettingBreakdown
          label="Monitor status"
          groups={{ pending: "Pending", clear: "Clear", alert: "Flagged" }}
          names={[...flagged, ...clear].map(([, [title]]) => title)}
          values={[...flagged, ...clear].map(([id]) =>
            data?.[id] == null ? "pending" : data[id] ? "alert" : "clear",
          )}
        />
        {!data && (
          <p className="ps-muted">Waiting for the first workspace check. Checks run every five minutes.</p>
        )}
        {data && !flagged.length && !clear.some(([id]) => data[id] == null) && (
          <p className="ps-row">
            <Check size={16} className="ps-good" />
            All six checks are clear.
          </p>
        )}
        {data &&
          flagged.map(([id, [title, hint, action, path]]) => (
            <div key={id} className="ps-monitor">
              <CircleAlert size={17} aria-hidden="true" />
              <div>
                <b>
                  {title}
                  {typeof data[id] === "number" ? " · " + data[id] : ""}
                </b>
                <p className="ps-muted">{hint}</p>
              </div>
              <button type="button" className="ps-link" onClick={() => go(path)}>
                {action}
                <ArrowRight size={15} />
              </button>
            </div>
          ))}
        <div className="ps-monitor-list">
          {clear.map(([id, [title, hint, action, path]]) => {
            const pending = data?.[id] == null;
            const StateIcon = pending ? CircleDashed : Check;
            return (
              <details key={id}>
                <summary>
                  <StateIcon aria-hidden="true" className={pending ? "ps-muted" : "ps-good"} size={16} />
                  {title}
                  <small>{pending ? "Pending" : "Clear"}</small>
                  <ChevronRight aria-hidden="true" size={15} />
                </summary>
                <p className="ps-muted">{hint}</p>
                <button type="button" className="ps-link" onClick={() => go(path)}>
                  {action} <ArrowRight size={15} aria-hidden="true" />
                </button>
              </details>
            );
          })}
        </div>
      </Load>
    </section>
  );
}
export function SkillRuns() {
  const { session, go } = useApp(),
    task = useTask();
  const path = "/v1/ai/skills/evolution";
  const review = ["owner", "product_lead"].includes(session.role);
  const q = useData<Revision[]>(review ? path : null);
  const [message, explain] = useState("");
  return (
    <div className="ps-skills">
      <Monitors />
      {review && (
        <section className="ps-stack ps-revisions">
          <h2>Skill revisions</h2>
          <p className="ps-muted">Find patterns in edits, rejections and reversals from the past 14 days.</p>
          <div className="ps-approval-steps">
            <h3>Before an owner can approve</h3>
            <ul>
              <li>
                <FileDiff aria-hidden="true" size={16} />
                <b>5–15</b> corrections
              </li>
              <li>
                <ClipboardCheck aria-hidden="true" size={16} />
                <b>54</b> passing checks
              </li>
              <li>
                <Users aria-hidden="true" size={16} />
                <b>3</b> reviewer ratings
              </li>
            </ul>
          </div>
          {session.role === "owner" && !session.read_only && (
            <button
              className="btn"
              aria-busy={task.busy}
              disabled={task.busy}
              onClick={() =>
                void task.run(async () => {
                  const out = await api<{ created: number }>(path, {});
                  explain(
                    out.created
                      ? out.created +
                          (out.created === 1 ? " revision is" : " revisions are") +
                          " ready for evaluation."
                      : "No new corrections to evaluate.",
                  );
                  q.reload();
                })
              }
            >
              {task.busy ? "Checking corrections…" : "Find revisions"}
            </button>
          )}
          {task.error ? (
            <p role="alert">{task.error}</p>
          ) : (
            !task.busy && message && <small role="status">{message}</small>
          )}
          <Load query={q}>
            {q.data?.map((row) => (
              <article className="ps-stack tight" key={row.id}>
                <div className="ps-split">
                  <b>{human(row.skill_slug.replaceAll("-", " "))}</b>
                  <Status state={row.status}>
                    {row.status === "proposed_hitl" ? "Ready for review" : human(row.status)}
                  </Status>
                </div>
                <ul>
                  {row.candidate_diff_md
                    .split("\n")
                    .filter((line) => line && !line.startsWith("## "))
                    .map((line) => (
                      <li key={line}>{line.replace(/^- /, "")}</li>
                    ))}
                </ul>
                <small>
                  {row.overrides} corrections{" "}
                  {row.judge_panel_lift_pct != null
                    ? " · " + Number(row.judge_panel_lift_pct).toFixed(1) + " point lift"
                    : ""}
                </small>
                {row.status === "evaluating" && (
                  <CopyButton
                    label="Copy evaluation details"
                    text={JSON.stringify({
                      workspace: session.workspace_id,
                      run: row.id,
                      candidate_sha256: row.candidate_sha256,
                    })}
                  />
                )}
                {row.staged_mutation_id && (
                  <button
                    className="btn"
                    onClick={() => go("/ai/inbox", { drawer: "mutation:" + row.staged_mutation_id })}
                  >
                    Review in Inbox
                  </button>
                )}
              </article>
            ))}
          </Load>
        </section>
      )}
    </div>
  );
}
export function LockPanel({ connections }: { connections: Connection[] }) {
  const [selection, setSelection] = useState("");
  const id = connections.find((c) => c.id === selection)?.id ?? connections[0]?.id;
  const path = "/v1/ai/connections/" + id + "/mcp-lock";
  const { session } = useApp();
  const q = useData<{ lock: unknown; sha256: string; quarantined_at?: string }>(
    id && session.role === "owner" ? path : null,
  );
  const task = useTask();
  if (!id || session.role !== "owner") return null;
  return (
    <Detail heading="Advanced · Review allowed tools">
      <form
        className="ps-stack"
        key={id}
        onSubmit={(event) => {
          event.preventDefault();
          const f = new FormData(event.currentTarget);
          void task.run(async () => {
            let payload: unknown;
            try {
              payload = JSON.parse(String(f.get("manifest")));
            } catch {
              throw new Error("Check the pasted JSON for missing quotes, commas or brackets.");
            }
            if (!Array.isArray(rec(payload).tools))
              throw new Error("The reviewed result needs a tools array.");
            await api(path, payload, "PUT");
            q.reload();
          }, "Tool schemas pinned");
        }}
      >
        <Field label="Connection">
          <select value={id} onChange={(e) => setSelection(e.target.value)}>
            {connections.map((c) => (
              <option key={c.id} value={c.id}>
                {connectionLabel(c)}
              </option>
            ))}
          </select>
        </Field>
        {q.data?.quarantined_at && (
          <p role="alert">Quarantined after a schema change. Verify the server before pinning again.</p>
        )}
        {q.data?.sha256 && (
          <>
            <code style={{ overflowWrap: "anywhere" }}>{q.data.sha256}</code>
            <CopyButton label="Copy mcp.lock.json" text={JSON.stringify(q.data.lock, null, 2)} />
          </>
        )}
        <Field
          label="Reviewed tools/list result"
          hint="Paste JSON with a tools array and optional aliases. Changing this lock invalidates pending proposals from this connection."
        >
          <textarea name="manifest" rows={5} required />
        </Field>
        {task.error && <p role="alert">{task.error}</p>}
        <Submit disabled={session.read_only} busy={task.busy}>
          Pin reviewed schemas
        </Submit>
      </form>
    </Detail>
  );
}
