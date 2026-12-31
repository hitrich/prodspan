"use client";
import { useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { api, useApp } from "../shared";
import { answerText } from "./answer-text";
import { GrowthHandoff } from "./playbook";
import { PlanningReading } from "./planning-reading";
import { human, Segments, useTask } from "./ui";

export type LaunchReview = {
  id: string;
  title: string;
  observed: boolean;
  status: string;
  verdict: string;
  warning: string;
  action: string;
  cac: number | null;
  share: number | null;
  k: number | null;
  previousK: number | null;
  campaigns: { id: string; name: string; hook: string | null; cac: number; paid: number }[];
};
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });

export function BriefingLaunch({ reading: r }: { reading: LaunchReview }) {
  const { session, go } = useApp();
  const reduce = useReducedMotion();
  const task = useTask();
  const [proposal, save] = useState("");
  const [order, setOrder] = useState<"paid" | "cac">("cac");
  const campaigns = [...r.campaigns].sort((a, b) => (order === "cac" ? a.cac - b.cac : b.paid - a.paid));
  const peak = Math.max(0, ...campaigns.map((c) => c[order]));
  const blocked = r.observed && r.verdict === "product_bottleneck";
  const propose =
    blocked &&
    ["active_launch", "scaling", "ready_to_launch"].includes(r.status) &&
    !session.read_only &&
    ["owner", "product_lead", "engineer"].includes(session.role);
  function inbox(id: string) {
    go("/ai/inbox", { drawer: "mutation:" + id, status: "all" });
  }
  return (
    <article className="ps-brief-launch ps-stack">
      <div className="ps-split">
        <h3>{answerText(r.title, "Launch review")}</h3>
        <span className={blocked ? "ps-critical" : "ps-muted"}>
          {r.observed ? human(r.verdict) : "Waiting for results"}
        </span>
      </div>
      <div>
        <strong>{answerText(r.warning)}</strong>
        <p>{answerText(r.action)}</p>
      </div>
      {r.observed && (
        <dl className="ps-launch-readings">
          <div>
            <dt>Cost per paid customer</dt>
            <dd>{r.cac == null ? "—" : dollars.format(r.cac)}</dd>
          </div>
          <div>
            <dt>Self-reported discovery</dt>
            <dd>{r.share == null ? "—" : number.format(r.share) + "%"}</dd>
          </div>
          <div>
            <dt title="Average number of new users each user brings in">New users per user</dt>
            <dd>
              {r.k == null ? "—" : number.format(r.k)}{" "}
              {r.previousK != null ? (
                <small>vs {number.format(r.previousK)} last week</small>
              ) : (
                <small>No prior week</small>
              )}
            </dd>
          </div>
        </dl>
      )}
      {r.campaigns.length > 0 && (
        <div>
          <div className="ps-split">
            <small>
              {r.campaigns.length === 6
                ? "Campaigns with the lowest and highest acquisition costs"
                : "Campaigns"}
            </small>
            {r.campaigns.length > 1 && (
              <Segments
                label="Rank campaigns by"
                active={order}
                items={{ cac: "Lowest cost", paid: "Most customers" }}
                change={(v) => setOrder(v === "paid" ? "paid" : "cac")}
              />
            )}
          </div>
          <ol className="ps-launch-ranking" data-order={order}>
            {campaigns.map((c) => (
              <motion.li
                key={c.id}
                layout={reduce ? false : "position"}
                layoutDependency={order}
                transition={{ duration: 0.24, ease: [0.2, 0, 0, 1] }}
              >
                <span>
                  {c.name}
                  {c.hook && <small> · {c.hook}</small>}
                </span>
                <span className="ps-launch-bar" aria-hidden="true">
                  <i style={{ width: (peak > 0 ? (c[order] * 100) / peak : 0) + "%" }} />
                </span>
                <span>{order === "paid" ? dollars.format(c.cac) : c.paid + " paid"}</span>
                <strong>
                  <PlanningReading value={order === "paid" ? c.paid + " paid" : dollars.format(c.cac)} />
                </strong>
              </motion.li>
            ))}
          </ol>
        </div>
      )}
      <div className="ps-line">
        <button type="button" className="btn" onClick={() => go("/launch", { blueprintId: r.id })}>
          Open launch
        </button>
        {propose && (
          <button
            type="button"
            className="btn"
            disabled={task.busy}
            onClick={() =>
              proposal
                ? inbox(proposal)
                : void task.run(async () => {
                    const result = await api<{ id: string }>("/v1/ai/mutations", {
                      entity_type: "gtm_launch_blueprint",
                      entity_id: r.id,
                      title: ("Pause launch · " + r.title).slice(0, 120),
                      rationale: r.warning + " " + r.action,
                      patch_ops: [{ op: "replace", path: "/status", value: "paused" }],
                    });
                    save(result.id);
                    inbox(result.id);
                  })
            }
          >
            {proposal ? "Review proposal" : task.busy ? "Preparing proposal…" : "Propose a pause"}
          </button>
        )}
        <GrowthHandoff id={r.id} />
      </div>
      {task.error && (
        <p role="alert" className="ps-critical">
          {task.error}
        </p>
      )}
    </article>
  );
}
