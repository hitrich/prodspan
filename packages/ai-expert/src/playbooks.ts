import { randomUUID } from "node:crypto";
import { agents } from "@prodspan/agent-bridge";
import type { Principal } from "@prodspan/domain";
import type { AssistantId } from "@prodspan/domain/helpers";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { forecastBetDuration } from "./calculators/duration-model.js";
import { type Citation, cite, verifyCitations } from "./grounding/citation-verifier.js";
import { compilePrompt, firewall, injected, sanitize } from "./grounding/injection-guard.js";
import { growthEngineering, growthPrompt, growthWork } from "./growth-plan.js";
import { launches, weeklyReport } from "./launch-read.js";
import { charterFor, verifyDraft } from "./runtime/harness.js";
import { Budget } from "./runtime/budget.js";
import type { Router } from "./runtime/providers.js";
import {
  actor,
  connection,
  fail,
  id,
  isBridge,
  isDesktopLocalCli,
  one,
  type Row,
  routeId,
  rows,
} from "./runtime/store.js";
import { GenerateDecisionPlaybookInputSchema, MutableEntityTypeSchema } from "./schemas.js";

type Entity = z.infer<typeof MutableEntityTypeSchema>;
const targets: Partial<Record<Entity, [string, string]>> = {
  product_surface: ["product_surfaces", "/surfaces"],
  north_star_metric: ["north_star_metrics", "/overview"],
  clustered_issue: ["clustered_issues", "/issues/"],
  issue_evidence_link: ["issue_evidence_links", "/signals"],
  opportunity_node: ["opportunity_nodes", "/strategy"],
  opportunity_edge: ["opportunity_edges", "/strategy"],
  strategic_bet: ["strategic_bets", "/bets"],
  competitor_diff: ["competitor_diffs", "/competitors"],
  capability_matrix_cell: ["capability_matrix_cells", "/competitors"],
  check_rule: ["check_rules", "/rules"],
  spec_document: ["spec_documents", "/bets"],
  decision_log: ["decision_logs", "/bets"],
  market_opportunity: ["market_opportunities", "/radar?opportunityId="],
  pivot_analysis: ["pivot_analyses", "/pivot?analysisId="],
  gtm_launch_blueprint: ["gtm_launch_blueprints", "/launch?blueprintId="],
};
export function recommendation(r: Row) {
  if (r.traction_diagnosis === "hidden_pmf_zero_distribution") return "validate_first";
  if (r.traction_diagnosis === "broken_usability" || r.bottleneck_verdict === "product_bottleneck")
    return "iterate";
  if (
    r.traction_diagnosis &&
    ["no_pmf_value", "viability_margin_bleed", "incumbent_squeezed"].includes(String(r.traction_diagnosis))
  )
    return "pivot";
  if (r.status === "rejected_generic") return "kill";
  if (
    r.status === "killed" ||
    (r.lno_category === "overhead" && Number(r.expected_arr_impact_usd ?? 0) === 0)
  )
    return "kill";
  if (r.status === "flat_missed" || r.status === "regressed_rolled_back") return "iterate";
  if (r.threat_score !== undefined)
    return Number(r.threat_score) >= 60 && Number(r.correlated_churn_count) >= 2
      ? "counter_competitor"
      : "defer";
  if (r.signal_count !== undefined && Number(r.signal_count) >= 30 && Number(r.unique_accounts_count) >= 3)
    return "build";
  return "validate_first";
}
export async function getHistory(ws: string, surface?: string) {
  const ratios = await rows(
    ws,
    `SELECT (extract(epoch FROM shipped_at-created_at)/86400)/estimated_duration_days AS ratio
    FROM strategic_bets WHERE deleted_at IS NULL AND shipped_at>created_at AND estimated_duration_days>0
    AND ($1::uuid IS NULL OR surface_id=$1) ORDER BY shipped_at DESC LIMIT 100`,
    [surface],
  );
  return ratios.map((r) => Number(r.ratio));
}
export function binaryEvals(subject: string) {
  return [
    {
      eval_id: "EVAL-01",
      assertion: `Reproduce ${subject} on the baseline`,
      verification_method: "unit_test",
      pass_criterion: "The regression test fails before the change and passes afterward.",
    },
    {
      eval_id: "EVAL-02",
      assertion: "Complete the affected customer journey",
      verification_method: "playwright_e2e",
      pass_criterion: "The intended end state is visible and no uncaught errors occur.",
    },
    {
      eval_id: "EVAL-03",
      assertion: "Compare the affected cohort to a matched holdout",
      verification_method: "clickhouse_metric",
      pass_criterion: "The error rate falls while conversion stays at or above baseline.",
    },
  ];
}
export function generateDecisionPlaybook(
  type: Entity,
  target: string,
  r: Row,
  proof: Citation,
  history: number[] = [],
  agentRationale?: string,
) {
  const name = sanitize(
    String(r.title || r.name || r.capability_name || r.external_ref_id || type.replaceAll("_", " ")),
  ).slice(0, 115);
  const verdict = recommendation(r);
  const paused = verdict === "kill" || verdict === "defer";
  const delivering = verdict === "build" || verdict === "iterate";
  const base = Number(r.estimated_effort_days ?? r.estimated_duration_days);
  const estimate =
    base > 0 && base <= 365
      ? forecastBetDuration(
          {
            base_scope_story_points_or_eng_days: base,
            feasibility_risk_level: (r.cagan_four_risks as { feasibility?: { rating?: string } })?.feasibility
              ?.rating,
          },
          history,
        )
      : null;
  const horizon =
    verdict === "pivot"
      ? 14
      : r.traction_diagnosis === "hidden_pmf_zero_distribution"
        ? 30
        : Math.min(365, estimate?.duration_p90_days ?? (paused ? 30 : 7));
  const growth =
    type === "gtm_launch_blueprint" || type === "pivot_analysis" || type === "market_opportunity";
  const summary =
    r.traction_diagnosis === "hidden_pmf_zero_distribution"
      ? "Keep the product core intact. Freeze new features for a month and test distribution with buyers who match the retained cohort."
      : verdict === "pivot"
        ? "Test the recommended change with prospective buyers for two weeks. Verify paid intent before committing to implementation."
        : r.bottleneck_verdict === "product_bottleneck" || r.traction_diagnosis === "broken_usability"
          ? "Pause acquisition spend. Trace the drop from signup to activation and verify a reversible fix with a holdout."
          : growth && !paused
            ? "Check the audience, offer and acquisition path against a first cohort. Increase distribution only after attribution and activation are measurable."
            : (agentRationale ??
              (paused
                ? "Pause implementation. No matching customer impact justifies displacing the current roadmap. Record the opportunity cost and the evidence needed to revisit it."
                : delivering
                  ? "Contain the regression with a reversible change. Verify the affected cohort before expanding rollout."
                  : verdict === "counter_competitor"
                    ? "Validate the overlap with lost accounts and test a narrow response before matching the full feature."
                    : "Evidence is too thin to commit. Validate the problem with affected customers before funding a solution."));
  const step = (step_order: number, title: string, concrete_action: string, done_criteria: string) => ({
    step_order,
    title,
    concrete_action,
    done_criteria,
    estimated_hours: null,
    citation_ids: [proof.citationId],
  });
  const pm_cpo = paused
    ? [
        step(
          1,
          "Record the trade-off",
          "Document which roadmap item would be displaced and what would justify reconsideration.",
          "The decision log links the evidence and owner.",
        ),
        step(
          2,
          "Set a review date",
          "Schedule a check for independent customer requests.",
          "The review has an owner and a date.",
        ),
      ]
    : [
        step(
          1,
          "Find the customers most affected",
          `Read the reports for “${name}”. Compare customers who ran into the problem with those who completed the same task.`,
          "You know who is affected and what they have in common.",
        ),
        step(
          2,
          "Decide how to tell if the fix works",
          "Choose a measure of success, record its current value and agree who will check it after release.",
          "The person checking the fix can repeat the measurement.",
        ),
      ];
  const product_engineer = delivering
    ? [
        step(
          1,
          "Reproduce the failure",
          `Write a regression test for “${name}”${r.culprit_release_sha ? " on the release linked to this issue" : ""}. Confirm it fails before you apply the fix.`,
          "The failure is repeatable in an isolated environment.",
        ),
        step(
          2,
          "Protect the rollout",
          "Ship the smallest correction behind a flag. Retain a holdout and test the rollback path.",
          "The regression test passes with the flag enabled.",
        ),
      ]
    : [
        step(
          1,
          "Measure the current behavior",
          `Trace the existing path for ${name} without changing it.`,
          "The observed behavior and gaps in coverage are recorded.",
        ),
        step(
          2,
          "Estimate the opportunity cost",
          "List the modules, owners and blocking dependencies affected by a trial.",
          "The team can compare a trial to the current commitment.",
        ),
      ];
  const design_research = [
    step(
      1,
      "Review customer feedback",
      `Check the original reports for ${name}. Group recurring obstacles by customer goal.`,
      "Each finding links to its source.",
    ),
    step(
      2,
      "Test the strongest alternative",
      "Ask customers to complete the same task using a low-cost alternative.",
      "Record task completion, hesitation and reasons for abandoning.",
    ),
  ];
  const guard = firewall({ title: name, excerpts: [proof.excerpt] });
  const result = GenerateDecisionPlaybookInputSchema.parse({
    target_entity_type: type,
    target_entity_id: target,
    title:
      (verdict === "pivot"
        ? "Test the pivot for "
        : paused
          ? "Reassess "
          : delivering
            ? "Resolve "
            : "Investigate ") + name,
    verdict,
    horizon_days: horizon,
    executive_rationale: summary,
    duration_calc_evidence_id: estimate?.evidence_id ?? null,
    evidence_citations: [proof.citationId],
    anti_thesis_risks: [
      {
        risk: delivering
          ? "A concurrent release could explain the apparent regression."
          : "A small but vocal cohort may distort demand.",
        severity: "high",
        mitigation: delivering
          ? "Compare releases within the same segment and exclude unrelated changes."
          : "Check independent reports and a matched control cohort.",
        citation_ids: [proof.citationId],
      },
    ],
    role_instructions: {
      pm_cpo,
      product_engineer: growth && !paused ? growthEngineering(r, step) : product_engineer,
      design_research,
      gtm_growth: growthWork(r, step, paused),
    },
    kill_criteria: [
      {
        checkpoint_days: horizon,
        condition:
          verdict === "pivot"
            ? "The two-week trial misses the paid commitments defined for this path."
            : delivering
              ? "Conversion falls below the pre-release baseline."
              : "Independent accounts cannot reproduce the problem.",
        action_on_trigger:
          verdict === "pivot"
            ? "Reject this path and record the failed assumption before testing another."
            : delivering
              ? "Disable the rollout flag and inspect the failed cohort."
              : "Keep the work off the active roadmap.",
      },
    ],
    agent_handoff_payload: {
      recommended_agents: ["claude_code", "codex_cli", "antigravity", "cursor", "gemini_cli"],
      acceptance_evals: binaryEvals(name),
      ordered_engineering_prompt:
        guard.ordered_engineering_prompt + (growth && !paused ? " " + growthPrompt : ""),
      guardrail_constraints: ["Read-only investigation until explicit local confirmation."],
      execution_mode: guard.execution_mode,
    },
  });
  return {
    ...result,
    agent_handoff_payload: { ...result.agent_handoff_payload, handoff_firewall_passed: true },
  };
}
const selectBook =
  "SELECT *,role_instructions_json AS role_instructions,kill_criteria_json AS kill_criteria,citations_json AS evidence_citations FROM decision_playbooks WHERE deleted_at IS NULL";
export async function savePlaybook(
  a: Principal,
  router: Router,
  type: Entity,
  target: string,
  question?: string,
  override?: string,
  budget?: Budget,
  helperId?: AssistantId,
  synthesize = true,
) {
  const [table, base] = targets[type] ?? fail("INVALID_PLAYBOOK_TARGET", 422);
  const charter = await charterFor(a.workspace_id);
  const [live] =
    type === "gtm_launch_blueprint" ? await launches(a.workspace_id, { blueprintId: target }) : [];
  const record: Row = live
    ? {
        ...live.blueprint,
        bottleneck_verdict: live.observed
          ? live.summary.diagnosis.verdict
          : live.blueprint.bottleneck_verdict,
      }
    : await one(
        a.workspace_id,
        `SELECT * FROM ${table} WHERE id=$1` +
          (["competitor_diff", "issue_evidence_link", "opportunity_edge"].includes(type)
            ? ""
            : " AND deleted_at IS NULL"),
        [target],
      );
  const uri =
    type === "clustered_issue" || base.endsWith("=")
      ? base + target
      : base + "?drawer=" + type + ":" + target;
  const label = sanitize(String(record.title ?? record.name ?? record.capability_name ?? type));
  const statement = live
    ? weeklyReport(live).item.text
    : label +
      (record.signal_count !== undefined
        ? ` · ${record.signal_count} signals · $${record.arr_at_risk_usd} at risk`
        : "");
  const proof = cite(
    live
      ? "calc"
      : type === "market_opportunity"
        ? "mkt"
        : type === "competitor_diff"
          ? "comp"
          : type === "strategic_bet"
            ? "bet"
            : "sig",
    type === "market_opportunity" || type === "gtm_launch_blueprint" || type === "pivot_analysis"
      ? type
      : type === "competitor_diff"
        ? "competitor_diff"
        : type === "clustered_issue"
          ? "clustered_issue"
          : "metric_node",
    target,
    uri,
    statement,
    record.signal_count !== undefined
      ? [
          { entity: label, label: "signals", value: Number(record.signal_count), unit: "count" },
          { entity: label, label: "arr", value: Number(record.arr_at_risk_usd), unit: "usd" },
        ]
      : [],
  );
  const isGrowth = base.endsWith("=");
  const prompt = compilePrompt(
    isGrowth ? "gtm_launch_director" : "cpo_skeptic",
    "",
    type,
    [proof.excerpt + " [[" + proof.citationId + "]]"],
    question ?? "Explain the strongest risk and a falsification test.",
    "",
    JSON.stringify(charter),
    "",
    helperId,
  );
  const answer =
    !synthesize || prompt.injectionDetected || isGrowth
      ? undefined
      : await router.run(
          a.workspace_id,
          "decision_playbook",
          prompt.system + ' Return {"rationale":string} with evidence citations.',
          prompt.user,
          override,
          budget,
          (data) => z.string().trim().min(15).max(1000).parse(data.rationale),
          { interactive: !a.api_key_id && !a.agent_id },
        );
  const rationale =
    answer && typeof answer.result.rationale === "string"
      ? verifyCitations(answer.result.rationale, [proof], label, true)
      : null;
  const verified =
    !!rationale &&
    rationale.groundingVerdict === "grounded" &&
    rationale.annotatedMarkdown.length >= 15 &&
    rationale.annotatedMarkdown.length <= 1000;
  const b = generateDecisionPlaybook(
    type,
    target,
    record,
    proof,
    await getHistory(a.workspace_id),
    verified ? rationale.annotatedMarkdown : undefined,
  );
  const report =
    ["kill", "pivot"].includes(b.verdict) || type === "spec_document" || type === "market_opportunity"
      ? await verifyDraft(a.workspace_id, router, [proof], charter, b, budget ?? new Budget())
      : null;
  const row = await one(
    a.workspace_id,
    `INSERT INTO decision_playbooks (workspace_id,created_by,target_entity_type,target_entity_id,title,verdict,horizon_days,
    summary,anti_thesis_risks,role_instructions_json,kill_criteria_json,citations_json,agent_handoff_payload,generated_by_agent,polygraph_verdict,polygraph_report_json)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING *`,
    [
      a.workspace_id,
      a.user_id,
      type,
      target,
      b.title,
      b.verdict,
      b.horizon_days,
      b.executive_rationale,
      JSON.stringify(b.anti_thesis_risks),
      b.role_instructions,
      JSON.stringify(b.kill_criteria),
      JSON.stringify([proof]),
      b.agent_handoff_payload,
      verified ? answer?.connection.provider_or_agent : null,
      report?.verdict ?? "not_required",
      report,
    ],
  );
  await router.hooks.audit(a, "ai.playbook.created", "decision_playbook", String(row.id));
  return { ...b, ...row, id: String(row.id), playbook_id: String(row.id), citations_json: [proof] };
}
export function registerPlaybooks(app: FastifyInstance, router: Router) {
  const h = router.hooks;
  app.get("/v1/ai/playbooks", async (r) => {
    const a = actor(h, r);
    const q = z
      .object({
        target_entity_id: id.optional(),
        target_entity_type: MutableEntityTypeSchema.optional(),
        verdict: z.string().optional(),
        cursor: id.optional(),
        limit: z.coerce.number().int().positive().max(100).default(30),
      })
      .parse(r.query);
    return rows(
      a.workspace_id,
      selectBook +
        ` AND ($1::uuid IS NULL OR target_entity_id=$1) AND ($2::text IS NULL OR target_entity_type::text=$2)
      AND ($3::text IS NULL OR verdict::text=$3) AND ($4::uuid IS NULL OR id<$4) ORDER BY id DESC LIMIT $5`,
      [q.target_entity_id, q.target_entity_type, q.verdict, q.cursor, q.limit],
    );
  });
  app.post("/v1/ai/playbooks", async (r, reply) => {
    const a = actor(h, r, "engineer");
    const b = z
      .object({
        target_entity_type: MutableEntityTypeSchema,
        target_entity_id: id,
        focus_question: z.string().max(2000).optional(),
        connection_id: id.optional(),
      })
      .parse(r.body);
    return reply
      .code(201)
      .send(
        await savePlaybook(
          a,
          router,
          b.target_entity_type,
          b.target_entity_id,
          b.focus_question,
          b.connection_id,
        ),
      );
  });
  app.get("/v1/ai/handoff/:id", async (r) =>
    one(
      actor(h, r).workspace_id,
      `SELECT handoff_external_ref->>'handoff_id' handoff_id,
    handoff_status AS status,handoff_agent_id AS connection_id,handoff_external_ref->>'summary' AS summary,
    handoff_external_ref->>'error' AS error,handoff_external_ref->>'cwd' AS local_cwd
    FROM decision_playbooks WHERE handoff_external_ref->>'handoff_id'=$1 AND deleted_at IS NULL`,
      [routeId(r)],
    ),
  );
  app.post("/v1/ai/handoff/:id/cancel", async (r) => {
    const a = actor(h, r, "engineer");
    if (a.api_key_id || a.agent_id) fail("SESSION_REQUIRED", 403);
    const handoffId = routeId(r);
    const book = await one(
      a.workspace_id,
      `SELECT id,handoff_status,handoff_agent_id FROM decision_playbooks
       WHERE handoff_external_ref->>'handoff_id'=$1 AND deleted_at IS NULL`,
      [handoffId],
    );
    if (book.handoff_agent_id) {
      const c = await connection(a.workspace_id, String(book.handoff_agent_id));
      if (c.created_by !== a.user_id && a.role !== "owner") fail("AGENT_OWNER_REQUIRED", 403);
    }
    if (!["queued", "dispatched", "in_progress"].includes(String(book.handoff_status))) {
      fail("HANDOFF_NOT_ACTIVE", 409);
    }
    router.bridge.cancelRun(handoffId, book.handoff_agent_id ? String(book.handoff_agent_id) : undefined);
    await rows(
      a.workspace_id,
      `UPDATE decision_playbooks SET handoff_status='cancelled'::handoff_status,handoff_completed_at=now()
       WHERE id=$1 AND handoff_external_ref->>'handoff_id'=$2 AND handoff_status IN ('queued','dispatched','in_progress')`,
      [book.id, handoffId],
    );
    await h.audit(
      { ...a, ...(book.handoff_agent_id ? { agent_id: String(book.handoff_agent_id) } : {}) },
      "ai.handoff.cancelled",
      "decision_playbook",
      String(book.id),
      { handoff_id: handoffId },
    );
    await router.bridge.handoffChanged(a.workspace_id);
    return { handoff_id: handoffId, status: "cancelled" as const };
  });
  app.post("/v1/ai/handoff", async (r, reply) => {
    const a = actor(h, r, "engineer");
    const b = z
      .object({
        playbook_id: id.optional(),
        issue_id: id.optional(),
        spec_id: id.optional(),
        connection_id: id,
        target_agent: agents.optional(),
        instructions_override: z.string().max(1500).optional(),
        repo_branch: z
          .string()
          .max(120)
          .regex(/^[a-zA-Z0-9_./-]+$/)
          .optional(),
      })
      .parse(r.body);
    const c = await connection(a.workspace_id, b.connection_id);
    const localCli = isDesktopLocalCli(c);
    if (localCli) {
      if (a.api_key_id || a.agent_id) fail("SESSION_REQUIRED", 403);
      if (c.revoked_at) fail("BRIDGE_DISCONNECTED", 503);
    } else if (!isBridge(c) || !router.bridge.connected(c.id) || c.revoked_at) {
      fail("BRIDGE_DISCONNECTED", 503);
    }
    if (b.target_agent && b.target_agent !== c.provider_or_agent) fail("AGENT_MISMATCH", 422);
    if (c.created_by !== a.user_id && a.role !== "owner") fail("AGENT_OWNER_REQUIRED", 403);
    if ([b.playbook_id, b.spec_id, b.issue_id].filter(Boolean).length !== 1)
      fail("HANDOFF_SUBJECT_REQUIRED", 422);
    const localInfo = localCli
      ? (() => {
          router.bridge.assertLocalCapacity(c.id);
          return router.bridge.probeLocal(c);
        })()
      : null;
    if (b.spec_id)
      await one(
        a.workspace_id,
        "SELECT id FROM spec_documents WHERE id=$1 AND status IN ('approved','synced_to_git','implemented','evals_verified') AND deleted_at IS NULL",
        [b.spec_id],
      );
    const book = await one(a.workspace_id, selectBook + " AND id=$1", [
      b.playbook_id ??
        (
          await savePlaybook(
            a,
            router,
            b.spec_id ? "spec_document" : "clustered_issue",
            b.spec_id ?? b.issue_id ?? fail("HANDOFF_SUBJECT_REQUIRED"),
          )
        ).id,
    ]);
    if (book.polygraph_verdict === "vetoed_ungrounded" || book.polygraph_verdict === "flagged_conflict")
      fail("POLYGRAPH_BLOCKED", 409);
    if ((await charterFor(a.workspace_id)).iron_laws_json.includes("no_external_handoff"))
      fail("CHARTER_FORBIDS_HANDOFF", 403);
    if (c.mcp_quarantined_at) fail("MCP_SCHEMA_CHANGED_SINCE_PROPOSAL", 409);
    const spec =
      book.target_entity_type === "spec_document"
        ? await one(
            a.workspace_id,
            "SELECT content_markdown,acceptance_evals FROM spec_documents WHERE id=$1 AND status IN ('approved','synced_to_git','implemented','evals_verified') AND deleted_at IS NULL",
            [book.target_entity_id],
          )
        : null;
    const guard = firewall({
      title: String(book.title),
      branch: b.repo_branch,
      excerpts: [
        JSON.stringify({ title: book.title, branch: b.repo_branch }),
        String(book.summary),
        JSON.stringify({
          acceptance_evals:
            spec?.acceptance_evals ?? (book.agent_handoff_payload as Row)?.acceptance_evals ?? [],
        }),
        JSON.stringify(book.role_instructions_json),
        JSON.stringify(book.kill_criteria_json),
        JSON.stringify(book.citations_json),
        String(spec?.content_markdown ?? ""),
        b.instructions_override ?? "",
      ].filter(Boolean),
    });
    const handoff_id = randomUUID();
    const initial = localCli ? "dispatched" : router.bridge.polling(c.id) ? "queued" : "dispatched";
    const externalRef = {
      handoff_id,
      branch_name: guard.branch,
      ...(localInfo ? { transport: "desktop_local_cli", cwd: localInfo.cwd } : {}),
    };
    const updated = await rows(
      a.workspace_id,
      `UPDATE decision_playbooks SET handoff_status=$4::handoff_status,handoff_dispatched_at=now(),handoff_completed_at=NULL,
      handoff_agent_id=$2,handoff_external_ref=$3 WHERE id=$1 AND deleted_at IS NULL AND (handoff_status NOT IN ('queued','dispatched','in_progress') OR handoff_dispatched_at<now()-interval '3 minutes') RETURNING id`,
      [book.id, c.id, externalRef, initial],
    );
    if (!updated.length) fail("HANDOFF_IN_PROGRESS", 409);
    const sponsor = { ...a, agent_id: c.id };
    const save = async (status: string, text: string, errorReason?: string) => {
      const patch: Record<string, unknown> = {
        summary: injected(text) ? "Reply withheld after instruction check." : sanitize(text).slice(0, 5000),
      };
      if (errorReason) patch.error = sanitize(errorReason).slice(0, 300);
      const changed = await rows(
        a.workspace_id,
        `UPDATE decision_playbooks SET handoff_status=$2::handoff_status,handoff_completed_at=CASE WHEN $2::text IN ('dispatched','in_progress') THEN NULL ELSE now() END,
        handoff_external_ref=handoff_external_ref || $3::jsonb WHERE id=$1 AND handoff_external_ref->>'handoff_id'=$4 AND handoff_status IN ('queued','dispatched','in_progress') RETURNING id`,
        [book.id, status, patch, handoff_id],
      );
      if (changed.length) {
        await h.audit(sponsor, "ai.handoff." + status, "decision_playbook", String(book.id), { handoff_id });
        await router.bridge.handoffChanged(a.workspace_id);
      }
    };
    const taskPayload = {
      kind: "handoff" as const,
      runId: handoff_id,
      capability: "code_aware_spec" as const,
      executionMode: guard.execution_mode,
      handoffFirewallPassed: true as const,
      timeoutMs: 120000,
      prompt: [
        guard.ordered_engineering_prompt,
        ...(["market_opportunity", "gtm_launch_blueprint", "pivot_analysis"].includes(
          String(book.target_entity_type),
        ) && book.verdict !== "kill"
          ? [growthPrompt]
          : []),
        ...guard.evidence,
      ].join("\n"),
    };
    let receipt = Promise.resolve();
    try {
      await h.audit(sponsor, "ai.handoff." + initial, "decision_playbook", String(book.id), { handoff_id });
      await router.bridge.handoffChanged(a.workspace_id);
      if (localCli) {
        router.bridge.dispatchLocal(c, taskPayload, (result, errorReason) => {
          receipt = receipt
            .then(() => save(result.status, result.text, errorReason))
            .catch(() => app.log.error("Unable to persist handoff receipt"));
        });
      } else {
        router.bridge.dispatch(
          c.id,
          taskPayload,
          (result) => {
            receipt = receipt
              .then(() => save(result.status, result.text))
              .catch(() => app.log.error("Unable to persist handoff receipt"));
          },
          async () => {
            receipt = receipt.then(() => save("dispatched", ""));
            await receipt;
          },
        );
      }
    } catch (error) {
      await save("failed", "", error instanceof Error ? error.message : undefined);
      throw error;
    }
    return reply.code(202).send({
      handoff_id,
      connection_id: c.id,
      status: initial,
      stream_url: "/v1/ai/handoff/" + handoff_id,
      ...(localInfo ? { execution_mode: localInfo.execution_mode, local_cwd: localInfo.cwd } : {}),
    });
  });
}
