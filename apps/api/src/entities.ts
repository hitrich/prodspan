import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { PoolClient } from "@prodspan/db";
import {
  AI_MUTABLE_ENTITY_TYPE_VALUES,
  validEdge,
  betFlow,
  issueFlow,
  type AiMutableEntityType,
  type BetStatus,
  type IssueStatus,
  type Principal,
} from "@prodspan/domain";
import { probeSchema, rankDiscoveryTestsByVoi } from "@prodspan/idea-gtm/decisions";
import { normalizePublicHttpsUrl } from "@prodspan/comp-intel";
import { parseCharter } from "@prodspan/ai-expert";
import { compilePql } from "@prodspan/query-lang";
import { AcceptanceEvalSchema, BetPlanningSchema, CanvasPositionSchema } from "@prodspan/domain";
import { problem, uuid, auditIn, found, type Row } from "./http";
import { invalidateOverview } from "./overview";

// SQL identifiers come only from this registry. jsonb_populate_record handles arrays,
// enums, JSONB, dates, and precision without converting data into SQL fragments.
export const columns: Record<AiMutableEntityType, string> = {
  workspace_charter:
    "iron_laws_json golden_rules_json preferences_json glossary_terms_json ground_truths_json",
  workspace_skill_override: "status",
  product_surface:
    "intelligence_tier value_matrix_json name slug lifecycle description surface_type owner_user_id parent_surface_id attributed_mrr_usd target_gross_margin_pct is_ai_powered repo_paths route_patterns tags slo_targets website_url",
  north_star_metric:
    "surface_id parent_metric_id slug name description tree_role is_primary unit direction pql_definition baseline_value target_value current_value target_date owner_user_id",
  opportunity_node:
    "surface_id surface_ids north_star_metric_id node_kind status title description assumption_hypothesis evidence_summary canvas_position owner_user_id",
  opportunity_edge: "source_node_id target_node_id edge_kind weight rationale",
  strategic_bet:
    "voi_top_assumption_json surface_id opportunity_node_id north_star_metric_id title summary status roadmap_horizon lno_category confidence_score expected_arr_impact_usd estimated_effort_days estimated_duration_days duration_p50_days duration_p90_days duration_confidence ai_duration_rationale hypothesis opportunity_cost cagan_four_risks doshi_audit dhm_score milestones success_criteria prediction_calibration external_links owner_user_id target_ship_date shipped_at shipped_release_id",
  clustered_issue:
    "surface_id title summary issue_kind friction_category severity status culprit_release_id culprit_release_sha promoted_opportunity_id promoted_bet_id assignee_user_id competitor_mentions segment_breakdown change_proposal competitive_context",
  issue_evidence_link:
    "issue_id evidence_stage source_type signal_id external_ref_id source signal_timestamp account_id account_arr_usd excerpt_redacted external_url match_score metadata",
  competitor_diff:
    "competitor_id source_id surface_id prev_snapshot_id curr_snapshot_id event_type triage_status title summary extracted_capability_keys affected_surface_ids evidence_quotes pricing_deltas classification linked_opportunity_ids promoted_issue_id",
  capability_matrix_cell:
    "surface_id competitor_id capability_key capability_name capability_category parity_status our_rating competitor_rating evidence_summary evidence_snapshot_ids evidence_diff_ids teardown_artifact dhm_score pending_proposal linked_opportunity_id",
  check_rule:
    "surface_id linked_bet_id linked_metric_id name description rule_type severity pql_query condition eval_interval_sec for_duration_sec hysteresis_recovery_threshold keep_firing_for_sec cooldown_sec evaluation_delay_sec on_no_data dedupe_key_template channel_ids enabled snoozed_until",
  spec_document:
    "surface_id bet_id opportunity_node_id slug title status content_markdown cagan_four_risks acceptance_evals linked_issue_ids",
  // Evidence, diagnoses, smoke-test results and generated weights have dedicated
  // validation paths. A reviewed JSON Patch must never bypass those paths.
  market_opportunity: "status",
  pivot_analysis: "title recommended_path status",
  gtm_launch_blueprint: "title launch_target_date status",
  decision_log:
    "surface_id bet_id spec_document_id doc_type title status context_markdown decision_markdown consequences_markdown alternatives_rejected evidence_citations forecast_calibration superseded_by_id decided_at",
};
export const types = AI_MUTABLE_ENTITY_TYPE_VALUES;
export type Entity = AiMutableEntityType;
export const hasDelete = (type: Entity) =>
  ![
    "competitor_diff",
    "opportunity_edge",
    "issue_evidence_link",
    "workspace_charter",
    "workspace_skill_override",
  ].includes(type);
export const active = (type: Entity) => (hasDelete(type) ? "deleted_at IS NULL" : "TRUE");
export function table(type: Entity) {
  if (!Object.hasOwn(columns, type)) problem(422, "Unknown entity");
  if (type === "workspace_skill_override") return "skill_evolution_runs";
  if (type === "market_opportunity") return "market_opportunities";
  if (type === "pivot_analysis") return "pivot_analyses";
  return type + "s";
}
export const fields = (type: Entity) => columns[type].split(" ");
export const allowedChanges = (type: Entity, obj: Row) =>
  Object.fromEntries(Object.entries(obj).filter(([k]) => fields(type).includes(k)));
export function slugify(value: unknown) {
  return (
    (String(value)
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 56) || "record") +
    "-" +
    randomUUID().slice(0, 5)
  );
}
export async function snapshot(db: PoolClient, type: Entity, id: string, lock = false): Promise<Row> {
  const result = await db.query<{ data: Row }>(
    `SELECT to_jsonb(t) AS data FROM ${table(type)} t WHERE id=$1 AND ${active(type)} ${lock ? "FOR UPDATE" : ""}`,
    [uuid.parse(id)],
  );
  return found(result.rows[0]).data;
}
async function lockWorkspace(db: PoolClient, workspaceId: string) {
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [workspaceId]);
}
async function sequence(db: PoolClient, type: "strategic_bet" | "decision_log", prefix: string) {
  const key = type === "strategic_bet" ? "bet_code" : "decision_code";
  const row = (
    await db.query(
      `SELECT coalesce(max(split_part(${key},'-',2)::int),0)+1 AS n FROM ${table(type)} WHERE ${key} LIKE $1`,
      [prefix + "-%"],
    )
  ).rows[0];
  return prefix + "-" + String(row.n).padStart(3, "0");
}

const refs: Record<string, string> = {
  linked_bet_ids: "strategic_bets",
  surface_id: "product_surfaces",
  surface_ids: "product_surfaces",
  parent_surface_id: "product_surfaces",
  affected_surface_ids: "product_surfaces",
  parent_metric_id: "north_star_metrics",
  north_star_metric_id: "north_star_metrics",
  linked_metric_id: "north_star_metrics",
  source_node_id: "opportunity_nodes",
  target_node_id: "opportunity_nodes",
  opportunity_node_id: "opportunity_nodes",
  promoted_opportunity_id: "opportunity_nodes",
  linked_opportunity_id: "opportunity_nodes",
  linked_opportunity_ids: "opportunity_nodes",
  bet_id: "strategic_bets",
  linked_bet_id: "strategic_bets",
  promoted_bet_id: "strategic_bets",
  issue_id: "clustered_issues",
  linked_issue_ids: "clustered_issues",
  promoted_issue_id: "clustered_issues",
  shipped_release_id: "releases",
  culprit_release_id: "releases",
  spec_document_id: "spec_documents",
  superseded_by_id: "decision_logs",
  competitor_id: "competitors",
  source_id: "competitor_sources",
  prev_snapshot_id: "competitor_snapshots",
  curr_snapshot_id: "competitor_snapshots",
  evidence_snapshot_ids: "competitor_snapshots",
  evidence_diff_ids: "competitor_diffs",
  channel_ids: "alert_channels",
  thread_id: "expert_threads",
  message_id: "expert_messages",
  linked_pending_action_id: "expert_pending_actions",
};
export async function validateReferences(db: PoolClient, data: Row) {
  for (const [key, value] of Object.entries(data)) {
    if (value === null || value === undefined) continue;
    const user = ["owner_user_id", "assignee_user_id"].includes(key);
    const target = user ? "workspace_members" : Object.hasOwn(refs, key) ? refs[key] : undefined;
    if (!target) continue;
    const ids = [
      ...new Set(
        z
          .array(uuid)
          .max(1000)
          .parse(key.endsWith("_ids") ? value : [value]),
      ),
    ];
    if (!ids.length) continue;
    const found = await db.query(
      `SELECT 1 FROM ${target} t WHERE ${user ? "user_id" : "id"}=ANY($1::uuid[]) AND (to_jsonb(t)->>'deleted_at') IS NULL FOR KEY SHARE`,
      [ids],
    );
    if (found.rowCount !== ids.length)
      problem(422, `Invalid workspace reference in ${key}`, "INVALID_REFERENCE");
  }
}

async function validateEdge(db: PoolClient, next: Row, id?: unknown) {
  const { source_node_id: from, target_node_id: to } = next;
  const { rows } = await db.query(
    "SELECT id,node_kind FROM opportunity_nodes WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL",
    [[from, to]],
  );
  const source = rows.find((n) => n.id === from),
    target = rows.find((n) => n.id === to);
  if (!source || !target || from === to) problem(422, "Both endpoints must be different, active nodes");
  if (next.edge_kind === "conflicts_with") {
    const siblings = await db.query(
      `SELECT 1 FROM opportunity_edges a JOIN opportunity_edges b USING(source_node_id)
      WHERE a.target_node_id=$1 AND b.target_node_id=$2 AND a.edge_kind!='conflicts_with' AND b.edge_kind!='conflicts_with' LIMIT 1`,
      [from, to],
    );
    if (!siblings.rowCount) problem(422, "Conflicts require sibling nodes");
  } else if (!validEdge(source.node_kind, target.node_kind))
    problem(422, "This opportunity relationship is invalid");
  const cycle = await db.query(
    `WITH RECURSIVE reachable(node) AS (
    SELECT $1::uuid UNION SELECT e.target_node_id FROM opportunity_edges e JOIN reachable r ON e.source_node_id=r.node
    WHERE e.id IS DISTINCT FROM $3::uuid
  ) SELECT 1 FROM reachable WHERE node=$2 LIMIT 1`,
    [to, from, id],
  );
  if (cycle.rowCount) problem(409, "That connection would create a cycle", "GRAPH_CYCLE");
}

function transition(allowed: readonly string[] | undefined, next: unknown) {
  if (!allowed?.includes(String(next))) problem(409, "Invalid status transition", "INVALID_STATE_TRANSITION");
}
async function validateBet(db: PoolClient, actor: Principal, previous: Row | null, next: Row, data: Row) {
  if (!previous && next.status && next.status !== "draft")
    problem(409, "New bets begin as drafts", "INVALID_STATE_TRANSITION");
  if (
    previous?.shipped_at &&
    (data.shipped_release_id !== undefined ||
      data.shipped_at !== undefined ||
      data.success_criteria !== undefined ||
      data.surface_id !== undefined)
  )
    problem(409, "The release and outcome targets are locked after shipment.");
  if (data.shipped_at !== undefined && next.status !== "shipped")
    problem(422, "Ship the bet with a deployed release.");
  if (!previous) return;
  const moving = previous.status !== next.status;
  if (moving) transition(betFlow[previous.status as BetStatus], next.status);
  if (
    !moving &&
    ![
      "hypothesis",
      "opportunity_cost",
      "opportunity_node_id",
      "north_star_metric_id",
      "doshi_audit",
      "cagan_four_risks",
      "lno_category",
    ].some((k) => Object.hasOwn(data, k))
  )
    return;
  if (["discovery", "risk_review", "committed", "in_delivery"].includes(String(next.status))) {
    if (
      !next.opportunity_node_id ||
      !(
        await db.query(
          "SELECT 1 FROM opportunity_nodes WHERE id=$1 AND deleted_at IS NULL AND node_kind IN ('opportunity','sub_opportunity') AND status IN ('active','validated')",
          [next.opportunity_node_id],
        )
      ).rowCount
    )
      problem(422, "Link an active opportunity or sub-opportunity first.");
    await validateReferences(db, { north_star_metric_id: next.north_star_metric_id });
    const h = z.record(z.unknown()).parse(next.hypothesis),
      cost = z.record(z.unknown()).parse(next.opportunity_cost);
    if (
      !next.north_star_metric_id ||
      !String(h.disconfirming_criteria || h.kill_criteria || "").trim() ||
      h.kill_threshold === undefined ||
      !Array.isArray(cost.explicit_non_goals) ||
      !cost.explicit_non_goals.length
    )
      problem(
        422,
        "Add a metric, a falsifiable hypothesis, a kill threshold and explicit non-goals before leaving draft.",
      );
  }
  const override = async () =>
    actor.role === "owner" &&
    !actor.api_key_id &&
    !actor.agent_id &&
    (
      await db.query(
        `SELECT 1 FROM decision_logs d JOIN workspace_members m ON d.decided_by=m.user_id AND d.workspace_id=m.workspace_id
    WHERE d.bet_id=$1 AND d.doc_type='PDR' AND d.status='accepted' AND m.role='owner' AND m.deleted_at IS NULL
    AND d.deleted_at IS NULL AND length(trim(d.decision_markdown))>0`,
        [previous.id],
      )
    ).rowCount;
  if (["committed", "in_delivery"].includes(String(next.status)) && next.lno_category === "leverage") {
    const risks = z
      .record(z.object({ rating: z.string(), mitigation: z.string().optional() }).passthrough())
      .safeParse(next.cagan_four_risks);
    const unchecked =
      !risks.success ||
      ["value", "usability", "feasibility", "viability"].some((key) => {
        const risk = risks.data[key];
        return (
          !risk ||
          (!["low", "medium"].includes(risk.rating) && !(risk.rating === "high" && risk.mitigation?.trim()))
        );
      });
    const guardrails = await db.query(
      "SELECT 1 FROM check_rules WHERE linked_bet_id=$1 AND rule_type='bet_outcome_guardrail' AND deleted_at IS NULL LIMIT 1",
      [previous.id],
    );
    if (
      (unchecked || (next.doshi_audit as Row)?.verdict === "feature_factory_alert" || !guardrails.rowCount) &&
      !(await override())
    )
      problem(
        422,
        "Validate all four risks, clear feature-factory alerts and link an outcome guardrail, or record an owner decision.",
      );
  }
  if (moving && next.status === "shipped") {
    const release = (
      await db.query(
        "SELECT deployed_at FROM releases WHERE id=$1 AND surface_id IS NOT DISTINCT FROM $2 AND deployed_at<=now()",
        [next.shipped_release_id, next.surface_id],
      )
    ).rows[0];
    if (!release) problem(422, "Choose a deployed release on this bet’s surface.");
    const blockers = await db.query(
      `SELECT 1 FROM spec_documents s CROSS JOIN LATERAL jsonb_array_elements(s.acceptance_evals) e
      WHERE s.bet_id=$1 AND s.deleted_at IS NULL AND s.status!='archived' AND e->>'blocking'='true'
      AND coalesce(e->>'result',e->>'status','pending')!='pass' LIMIT 1`,
      [previous.id],
    );
    if (blockers.rowCount && !(await override()))
      problem(422, "Pass all blocking acceptance tests or record an owner decision.");
    data.shipped_at = release.deployed_at;
    const armed = await db.query(
      "UPDATE check_rules SET enabled=true,snoozed_until=NULL WHERE linked_bet_id=$1 AND rule_type='bet_outcome_guardrail' AND deleted_at IS NULL RETURNING id",
      [previous.id],
    );
    for (const row of armed.rows)
      await auditIn(db, actor, "check_rule.armed", "check_rule", row.id, { bet_id: previous.id });
  }
  if (moving && previous.status === "verifying_outcome" && next.status !== "killed") {
    const rows = z.array(z.record(z.unknown())).parse(previous.outcome_ledger);
    const latest = rows
      .filter((r) => r.epistemic_class === "deterministic_computation")
      .sort((a, b) => Number(b.checkpoint_days) - Number(a.checkpoint_days))[0];
    if (
      !latest ||
      latest.verdict === "insufficient_data" ||
      (next.status === "verified_win" && latest.verdict !== "met")
    )
      problem(422, "Measure the outcome at an elapsed checkpoint before assigning this verdict.");
    if (
      next.status === "verified_win" &&
      (
        await db.query(
          "SELECT 1 FROM check_rules WHERE linked_bet_id=$1 AND deleted_at IS NULL AND rule_type='bet_outcome_guardrail' AND current_state!='ok' LIMIT 1",
          [previous.id],
        )
      ).rowCount
    )
      problem(422, "Resolve guardrail alerts before recording a win.");
  }
}

async function validateHierarchy(
  db: PoolClient,
  type: "north_star_metric" | "product_surface",
  id: unknown,
  parent: unknown,
) {
  const col = type === "north_star_metric" ? "parent_metric_id" : "parent_surface_id";
  const rows = await db.query(
    `WITH RECURSIVE chain(id) AS (SELECT $1::uuid UNION
    SELECT t.${col} FROM ${table(type)} t JOIN chain c ON c.id=t.id WHERE t.${col} IS NOT NULL)
    SELECT 1 FROM chain WHERE id=$2`,
    [parent, id],
  );
  if (rows.rowCount) problem(409, "That parent would create a cycle", "GRAPH_CYCLE");
}

export function validateGrowthPatch(type: Entity, before: Row | null, changes: Row) {
  if (!["market_opportunity", "pivot_analysis", "gtm_launch_blueprint"].includes(type)) return;
  if (!before) problem(422, "Use the dedicated growth workflow to create and verify this record.");
  if ("title" in changes) z.string().trim().min(1).max(240).parse(changes.title);
  if (type === "market_opportunity") {
    if (changes.status !== "archived" || before.promoted_bet_id || before.status === "rejected_generic")
      problem(
        422,
        "Use Idea Radar to review the sources and promote a candidate. Rejections stay in the audit.",
      );
    return;
  }
  if (type === "pivot_analysis") {
    if (["committed", "abandoned"].includes(String(before.status)))
      problem(409, "This traction review has ended.");
    if ("recommended_path" in changes) {
      if (before.status !== "draft") problem(409, "Finish the current test before changing the path.");
      z.enum(["icp_pivot", "wedge_workflow_pivot", "pricing_distribution_pivot"]).parse(
        changes.recommended_path,
      );
    }
    if ("status" in changes && changes.status !== "abandoned")
      problem(422, "Use Pivot Studio to start or commit a measured smoke test.");
    return;
  }
  if (before.status === "archived") problem(409, "This launch has been archived.");
  if ("launch_target_date" in changes) z.string().date().nullable().parse(changes.launch_target_date);
  if (
    "status" in changes &&
    (changes.status !== "paused" ||
      !["active_launch", "scaling", "ready_to_launch"].includes(String(before.status)))
  )
    problem(
      422,
      "Only a planned or active launch can be paused here. Review other status changes in Launch.",
    );
}

export async function persist(
  db: PoolClient,
  p: Principal,
  type: Entity,
  before: Row | null,
  changes: Row,
  rollback = false,
): Promise<Row> {
  const data: Row = allowedChanges(type, changes);
  if (!Object.keys(data).length) problem(422, "No mutable fields were provided");
  if (!rollback) validateGrowthPatch(type, before, data);
  const next = { ...before, ...data };
  await lockWorkspace(db, p.workspace_id);
  await validateReferences(db, data);
  if (data.external_url && !/^https:\/\//i.test(z.string().url().parse(data.external_url)))
    problem(422, "Use a secure HTTPS link");
  if (type === "workspace_charter") {
    if (!before) problem(422, "Create the charter through workspace settings.");
    if ("iron_laws_json" in data && p.role !== "owner")
      problem(403, "Only owners can edit iron laws.", "IRON_LAW_EDIT_OWNER_ONLY");
    parseCharter(next, p.workspace_id);
  }
  if (type === "workspace_skill_override") {
    if (p.role !== "owner") problem(403, "Only owners can change skills.", "SKILL_OVERRIDE_OWNER_ONLY");
    if (
      !before ||
      !before.staged_mutation_id ||
      (!rollback && (before.status !== "proposed_hitl" || data.status !== "applied"))
    )
      problem(409, "Skill must pass evaluation first.", "SKILL_NOT_GATED");
    if (rollback) data.status = "rejected";
  }
  if (type === "product_surface" && data.value_matrix_json !== undefined) {
    const usd = z.number().finite().min(0).max(1000000);
    z.object({ tp: usd, tn: usd, fp: usd, fn: usd }).strict().parse(data.value_matrix_json);
  }
  if (type === "product_surface" && Object.hasOwn(data, "website_url")) {
    if (data.website_url === null || data.website_url === "") {
      data.website_url = null;
    } else if (typeof data.website_url === "string") {
      data.website_url = normalizePublicHttpsUrl(data.website_url);
    } else {
      problem(422, "Website URL must be a public HTTPS URL or null");
    }
    if (before && data.website_url !== before.website_url) {
      // Never retain a stale site-index snapshot after website_url changes or is cleared.
      data.website_snapshot = null;
      data.website_crawled_at = null;
    }
  }
  if (type === "opportunity_edge") await validateEdge(db, next, before?.id);
  if (type === "opportunity_node" && data.canvas_position !== undefined)
    data.canvas_position = CanvasPositionSchema.parse(data.canvas_position);
  if (type === "opportunity_node" && before && before.node_kind !== next.node_kind)
    problem(409, "Node kinds cannot be changed");
  if (type === "product_surface" && before && data.parent_surface_id)
    await validateHierarchy(db, type, before.id, data.parent_surface_id);
  if (type === "north_star_metric") {
    if (before && data.parent_metric_id) await validateHierarchy(db, type, before.id, data.parent_metric_id);
    if (!before && !data.slug) data.slug = slugify(data.name);
    if (data.pql_definition) compilePql(z.string().parse(data.pql_definition), p.workspace_id);
  }
  if (type === "strategic_bet") {
    if (data.voi_top_assumption_json !== undefined) {
      data.voi_score_usd =
        data.voi_top_assumption_json === null
          ? null
          : rankDiscoveryTestsByVoi([probeSchema.parse(data.voi_top_assumption_json)])[0]!.voiUsd;
    }
    const plan = BetPlanningSchema.parse(data);
    Object.assign(data, plan);
    if (plan.opportunity_cost?.deferred_bet_ids)
      await validateReferences(db, { linked_bet_ids: plan.opportunity_cost.deferred_bet_ids });
    for (const goal of plan.success_criteria ?? [])
      if (goal.pql_query) compilePql(goal.pql_query, p.workspace_id);
    if (!rollback) await validateBet(db, p, before, next, data);
    if (!before) data.bet_code = await sequence(db, type, "BET");
  }
  if (type === "decision_log") {
    if (!before)
      data.decision_code = await sequence(
        db,
        type,
        z.enum(["PDR", "ADR"]).default("PDR").parse(data.doc_type),
      );
    if (!rollback && before && before.status !== "proposed") {
      if (
        !["superseded", "reversed", "deprecated"].includes(String(data.status)) ||
        Object.keys(data).some((k) => !["status", "superseded_by_id"].includes(k))
      )
        problem(409, "Accepted decisions are immutable. Record a reversal or supersession.");
      if (data.status === "superseded" && (!data.superseded_by_id || data.superseded_by_id === before.id))
        problem(422, "Link a replacement decision.");
    }
    if (!rollback && data.status === "accepted") {
      data.decided_by = p.user_id;
      data.decided_at = new Date().toISOString();
    }
  }
  if (type === "clustered_issue") {
    if (data.culprit_release_id !== undefined) {
      const sha = data.culprit_release_id
        ? (await db.query("SELECT commit_sha FROM releases WHERE id=$1", [data.culprit_release_id])).rows[0]
            ?.commit_sha
        : null;
      if (data.culprit_release_id && data.culprit_release_sha && data.culprit_release_sha !== sha)
        problem(422, "Release ID and commit must match.");
      data.culprit_release_sha ??= sha;
    } else if (data.culprit_release_sha !== undefined) {
      data.culprit_release_id =
        (await db.query("SELECT id FROM releases WHERE commit_sha=$1", [data.culprit_release_sha])).rows[0]
          ?.id ?? null;
    }
    if (!before) data.fingerprint = "manual:" + randomUUID();
    if (
      !rollback &&
      data.change_proposal !== undefined &&
      ((data.change_proposal as Row)?.merged_into || (before?.change_proposal as Row)?.merged_into)
    )
      problem(409, "Manage issue redirects through merge.");
    if (
      !rollback &&
      next.status === "promoted_to_opportunity" &&
      !next.promoted_opportunity_id &&
      !next.promoted_bet_id
    )
      problem(422, "Link a bet or opportunity before promotion.");
    if (before && !rollback && before.status !== next.status)
      transition(issueFlow[before.status as IssueStatus], next.status);
  }
  if (
    type === "competitor_diff" &&
    [next.classification, next.triage_status].includes("verified_icp_threat") &&
    !(
      Number(next.correlated_signal_count) > 0 ||
      (Array.isArray(next.linked_opportunity_ids) &&
        next.linked_opportunity_ids.length &&
        (
          await db.query(
            "SELECT 1 FROM opportunity_nodes WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL AND status IN ('active','validated') AND node_kind IN ('opportunity','sub_opportunity') LIMIT 1",
            [next.linked_opportunity_ids],
          )
        ).rowCount)
    )
  )
    problem(422, "A verified threat requires corroborating signals or linked opportunities");
  if (type === "check_rule" && data.pql_query) compilePql(z.string().parse(data.pql_query), p.workspace_id);
  if (type === "spec_document") {
    if (data.acceptance_evals !== undefined) {
      const evals = AcceptanceEvalSchema.array().max(128).parse(data.acceptance_evals);
      data.acceptance_evals = next.acceptance_evals = evals;
      for (const item of evals) if (item.automated_pql) compilePql(item.automated_pql, p.workspace_id);
    }
    if (!before) {
      data.slug ??= slugify(data.title);
      data.author_user_id = p.user_id;
    } else data.version = Number(before.version) + 1;
    if (!rollback && before?.status !== next.status) {
      if (next.status === "synced_to_git")
        problem(409, "Sync a specification with GitHub through the export action.");
      if (next.status === "implemented" && !["approved", "synced_to_git"].includes(String(before?.status)))
        problem(409, "Approve the specification before marking it implemented.");
      if (
        next.status === "evals_verified" &&
        (before?.status !== "implemented" ||
          !Array.isArray(next.acceptance_evals) ||
          !next.acceptance_evals.length ||
          next.acceptance_evals.some((e) => e?.result !== "pass"))
      )
        problem(409, "Pass all acceptance tests on an implemented specification to verify it.");
    }
    if (!rollback && next.status === "approved") {
      if (
        !Array.isArray(next.acceptance_evals) ||
        !next.acceptance_evals.length ||
        !next.acceptance_evals.every((e) => e?.binary_pass_criteria) ||
        !next.acceptance_evals.some((e) => e?.automated_pql?.trim() || e?.non_metric_infra_reason?.trim())
      )
        problem(
          422,
          "Approval requires binary acceptance tests and a live metric or an infrastructure exemption.",
        );
      if (
        before?.status !== "approved" ||
        data.acceptance_evals !== undefined ||
        data.content_markdown !== undefined
      ) {
        data.approved_by = p.user_id;
        data.approved_at = new Date().toISOString();
      }
    }
  }
  if (rollback) {
    for (const key of type === "decision_log"
      ? ["decided_by", "decided_at"]
      : type === "spec_document"
        ? ["approved_by", "approved_at"]
        : [])
      if (Object.hasOwn(changes, key)) data[key] = changes[key];
  }
  if (!before) data.workspace_id = p.workspace_id;
  const keys = Object.keys(data),
    name = table(type);
  const values = keys.map((field) => `v."${field}"`).join(",");
  const source = `jsonb_populate_record(NULL::${name}, $1::jsonb) AS v`;
  const sql = before
    ? `UPDATE ${name} AS t SET ${keys.map((field) => `"${field}"=v."${field}"`).join(",")} FROM ${source} WHERE t.id=$2 AND ${hasDelete(type) ? "t.deleted_at IS NULL" : "TRUE"} RETURNING to_jsonb(t) AS data`
    : `INSERT INTO ${name} AS t (${keys.map((k) => `"${k}"`).join(",")}) SELECT ${values} FROM ${source} RETURNING to_jsonb(t) AS data`;
  const result = await db.query<{ data: Row }>(
    sql,
    before ? [JSON.stringify(data), before.id] : [JSON.stringify(data)],
  );
  const saved = found(result.rows[0]).data;
  await auditIn(db, p, type + (before ? ".updated" : ".created"), type, String(saved.id), { fields: keys });
  invalidateOverview(p.workspace_id);
  return saved;
}
