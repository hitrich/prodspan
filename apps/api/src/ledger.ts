import { randomUUID } from "node:crypto";
import { parseCharter, PolygraphVerifier, reverseSaga } from "@prodspan/ai-expert";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withWorkspace, type PoolClient } from "@prodspan/db";
import {
  AI_MUTABLE_ENTITY_TYPE_VALUES,
  AI_MUTATION_STATUS_VALUES,
  ProposalSchema,
  type Principal,
  type Proposal,
} from "@prodspan/domain";
import {
  computeCanonicalSnapshotSha256 as sha,
  evaluateMutationPolicy,
  applyPatch,
  validPatch,
} from "@prodspan/security";
import { auth } from "./auth";
import {
  problem,
  found,
  auditIn,
  requireRole,
  idOf,
  query,
  body,
  limit,
  redis,
  reserve,
  decodeCursor,
  cursorOf,
  type Row,
} from "./http";
import {
  validateGrowthPatch,
  fields,
  hasDelete,
  persist,
  snapshot,
  table,
  validateReferences,
  type Entity,
} from "./entities";
import { invalidateOverview } from "./overview";

function patchChanges(type: Entity, before: Row | null, ops: unknown) {
  if (!validPatch(ops)) problem(422, "Invalid JSON Patch or protected pointer", "INVALID_JSON_PATCH");
  const delta: Row = {};
  const after = applyPatch(before, ops);
  for (const op of ops) {
    const field = op.path.split("/")[1]!;
    if (!fields(type).includes(field)) problem(422, `${field} cannot be edited`, "INVALID_JSON_PATCH");
    if (op.op !== "test") delta[field] = after[field] ?? null;
  }
  if (!Object.keys(delta).length) problem(422, "Provide at least one change", "INVALID_JSON_PATCH");
  return delta;
}
function requiresVerification(type: Entity, delta: Row) {
  return (
    ["spec_document", "pivot_analysis", "market_opportunity"].includes(type) ||
    [delta.status, delta.roadmap_horizon, delta.recommended_path].some((v) =>
      /^(kill|killed|pivot|pivoted)$/i.test(String(v)),
    ) ||
    (type === "decision_log" && /\b(kill(?:ed)?|pivot(?:ed)?)\b/i.test(String(delta.decision_markdown)))
  );
}
function provenance(record: Row) {
  return {
    mutation_id: record.id,
    saga_id: record.saga_id,
    mcp_tool_digests_json: record.mcp_tool_digests_json,
    autonomy_tier: record.autonomy_tier,
    human_sponsor_user_id: record.human_sponsor_user_id,
    origin_agent: record.origin_agent,
    origin_agent_id: record.connection_id,
    ai_connection_id: record.connection_id,
    tainted_context_warning: record.tainted_context_warning,
    before_snapshot_sha256: record.before_snapshot_sha256,
    after_snapshot_sha256: record.after_snapshot_sha256,
    target_entity_id: record.target_entity_id,
  };
}

async function expire(db: PoolClient, p: Principal, id?: string) {
  const stale = (
    await db.query<Row>(
      `UPDATE ai_mutation_ledger SET status='expired'
    WHERE status='proposed' AND expires_at<=now() AND ($1::uuid IS NULL OR id=$1 OR linked_pending_action_id=$1)
    RETURNING id,linked_pending_action_id,human_sponsor_user_id,connection_id,origin_agent,autonomy_tier,tainted_context_warning,target_entity_id,before_snapshot_sha256`,
      [id],
    )
  ).rows;
  for (const record of stale) {
    if (record.linked_pending_action_id)
      await db.query(
        "UPDATE expert_pending_actions SET status='expired' WHERE id=$1 AND status='pending_approval'",
        [record.linked_pending_action_id],
      );
    await auditIn(db, p, "ai_mutation.expired", "ai_mutation_ledger", String(record.id), provenance(record));
  }
}

function publish(ws: string, record: Row) {
  if (!redis) return;
  const event = {
    id: record.id,
    status: record.status,
    target_entity_type: record.target_entity_type,
    target_entity_id: record.target_entity_id,
  };
  void redis.publish(`prodspan:pubsub:mutations:${ws}`, JSON.stringify(event)).catch(() => undefined);
}
function authorizeReviewer(p: Principal, type: Entity) {
  if (p.api_key_id || p.agent_id) problem(403, "A human reviewer is required", "SESSION_REQUIRED");
  requireRole(
    p,
    ["spec_document", "clustered_issue", "issue_evidence_link"].includes(type) ? "engineer" : "product_lead",
  );
}

function ownerGuard(p: Principal, type: Entity, ops: unknown) {
  if (p.role === "owner") return;
  if (type === "workspace_skill_override")
    problem(403, "Only owners can change skills.", "SKILL_OVERRIDE_OWNER_ONLY");
  if (
    type === "workspace_charter" &&
    validPatch(ops) &&
    ops.some((op) => op.path.split("/")[1] === "iron_laws_json")
  )
    problem(403, "Only owners can change iron laws.", "IRON_LAW_EDIT_OWNER_ONLY");
}
async function pins(db: PoolClient, ids: string[]) {
  if (!ids.length) return {};
  const records = (
    await db.query(
      `SELECT id,mcp_lockfile_json,mcp_lockfile_sha256,mcp_quarantined_at FROM ai_connections
   WHERE id=ANY($1::uuid[]) AND mcp_lockfile_sha256 IS NOT NULL AND deleted_at IS NULL AND revoked_at IS NULL FOR SHARE`,
      [ids],
    )
  ).rows;
  return Object.fromEntries(
    records.map((r) => [
      r.id,
      r.mcp_quarantined_at || sha(r.mcp_lockfile_json) !== r.mcp_lockfile_sha256
        ? "quarantined"
        : r.mcp_lockfile_sha256,
    ]),
  );
}
async function checkPins(db: PoolClient, row: Row) {
  const recorded = z.record(z.string()).parse(row.mcp_tool_digests_json);
  const current = await pins(db, Object.keys(recorded));
  for (const [id, hash] of Object.entries(recorded))
    if (hash === "quarantined" || current[id] !== hash)
      problem(409, "MCP schema changed after the proposal.", "MCP_SCHEMA_CHANGED_SINCE_PROPOSAL");
}
export async function proposeMutation(
  actor: Principal,
  input: Proposal,
  deterministic = false,
  saga?: { db: PoolClient; id: string; step: number },
): Promise<Row> {
  requireRole(actor, "engineer");
  const data = ProposalSchema.parse({
    ...input,
    operation: input.operation ?? (input.entity_id ? "patch" : "create"),
  });
  const type = data.entity_type,
    ws = actor.workspace_id;
  const create = async (db: PoolClient) => {
    if (type === "workspace_skill_override")
      problem(403, "Only the evaluation gate may stage skills.", "SKILL_NOT_GATED");
    if (type === "workspace_charter" && !data.entity_id)
      problem(422, "Create the charter in settings first.");
    const charter = parseCharter(
      (await db.query("SELECT * FROM workspace_charters FOR SHARE")).rows[0] ?? {},
      ws,
    );
    const originId = actor.agent_id ?? data.origin_connection_id;
    const repoId =
      data.thread_id &&
      data.citations.some((c) => (c as Row | null)?.sourceKind === "repo_code_span") &&
      process.env.PRODSPAN_REPO_WORKSPACE_ID === ws
        ? process.env.PRODSPAN_REPO_MCP_CONNECTION_ID
        : undefined;
    const digests = await pins(db, [...(originId ? [originId] : []), ...(repoId ? [repoId] : [])]);
    if (repoId && (!digests[repoId] || digests[repoId] === "quarantined"))
      problem(409, "Repository tools need review.", "MCP_SCHEMA_CHANGED_SINCE_PROPOSAL");
    if (digests[actor.agent_id ?? data.origin_connection_id ?? ""] === "quarantined")
      problem(409, "Quarantined MCP connection.", "MCP_SCHEMA_CHANGED_SINCE_PROPOSAL");
    await validateReferences(db, data);
    const connection = actor.agent_id ?? data.origin_connection_id;
    const p = { ...actor, agent_id: connection ?? undefined };
    let scopes: readonly string[] = AI_MUTABLE_ENTITY_TYPE_VALUES;
    let origin = data.origin_agent;
    if (connection) {
      const c = found(
        (
          await db.query(
            `SELECT provider_or_agent,array_to_json(allowed_entity_scopes) AS scopes,created_by
        FROM ai_connections WHERE id=$1 AND deleted_at IS NULL AND revoked_at IS NULL FOR SHARE`,
            [connection],
          )
        ).rows[0],
      );
      if (c.created_by !== p.user_id && p.role !== "owner")
        problem(403, "Connection is not available", "FORBIDDEN_ROLE");
      scopes = c.scopes;
      origin = c.provider_or_agent;
      if (!scopes?.includes(type))
        problem(403, "Mutation outside connection scope", "ENTITY_OUT_OF_BRIDGE_SCOPE");
    }
    if ((data.operation === "create") === Boolean(data.entity_id))
      problem(422, "Only a create proposal may omit the target ID.");
    const before = data.entity_id ? await snapshot(db, type, data.entity_id, true) : null;
    const delta = patchChanges(type, before, data.patch_ops);
    validateGrowthPatch(type, before, delta);
    await validateReferences(db, delta);
    const workspace = found(
      (
        await db.query("SELECT settings->'autonomy_policy' AS policy FROM workspaces WHERE id=$1 FOR SHARE", [
          ws,
        ])
      ).rows[0],
    );
    const policy = evaluateMutationPolicy({
      humanSponsorRole: p.role,
      allowedEntityScopes: scopes,
      targetEntityType: type,
      patchOps: data.patch_ops,
      currentEntityState: before,
      taintedContextWarning: data.tainted_context_warning,
      trustedDeterministic: deterministic,
      workspacePolicy: workspace.policy ?? {},
      tier1CountLast5Min: 0,
    });
    if (!policy.allowed) problem(403, "Mutation outside permitted scope", policy.escalationReason);
    let tier = policy.effectiveTier;
    if (data.requested_tier === "tier_2_strict_hitl") tier = data.requested_tier;
    if (tier === "tier_1_guarded_auto" && data.requested_tier === "tier_0_suggest")
      tier = data.requested_tier;
    if (charter.iron_laws_json.includes("no_auto_apply") || saga) tier = "tier_2_strict_hitl";
    const critical = requiresVerification(type, delta);
    if (critical) tier = "tier_2_strict_hitl";
    const evidence = deterministic || data.thread_id ? [...data.citations] : [];
    if (
      !evidence.length &&
      (!critical ||
        (!data.thread_id &&
          type === "spec_document" &&
          !before &&
          (!delta.status || delta.status === "draft")))
    )
      evidence.push({ sourceId: before?.id ?? null, unverifiedHumanDraft: true });
    const report =
      tier === "tier_2_strict_hitl" || critical
        ? await new PolygraphVerifier().verify(evidence, charter, { type, delta })
        : null;
    if (report && report.verdict !== "verified_pass") {
      tier = "tier_2_strict_hitl";
      await db.query(
        `INSERT INTO workspace_charters(workspace_id,rule_conflict_log_json) VALUES($1,jsonb_build_array($2::jsonb))
        ON CONFLICT(workspace_id) DO UPDATE SET rule_conflict_log_json=workspace_charters.rule_conflict_log_json||excluded.rule_conflict_log_json`,
        [ws, report],
      );
    }
    const summary =
      (before ? "Change " : "Create ") +
      type.replaceAll("_", " ") +
      " · " +
      Object.keys(delta).join(", ") +
      (data.patch_ops.some((op) => (op as Row).op === "remove") ? " · Removes data" : "") +
      (data.tainted_context_warning ? " · External evidence" : "");
    const circuitTripped =
      tier === "tier_1_guarded_auto" &&
      deterministic &&
      (await reserve("prodspan:rl:ai_auto:" + ws, 300000, 10).catch(() => -1)) < 0;
    if (tier === "tier_1_guarded_auto" && (!deterministic || circuitTripped)) tier = "tier_2_strict_hitl";
    const auto = tier === "tier_1_guarded_auto";
    const after = auto ? await persist(db, p, type, before, delta) : null;
    const ops = JSON.stringify(data.patch_ops);
    const ledger = found(
      (
        await db.query<Row>(
          `INSERT INTO ai_mutation_ledger (
      workspace_id,connection_id,thread_id,message_id,linked_pending_action_id,target_entity_type,target_entity_id,
      operation_kind,title,rationale,epistemic_class,patch_ops,applied_patch_ops,before_snapshot,before_snapshot_sha256,
      after_snapshot,after_snapshot_sha256,autonomy_tier,status,origin_agent,human_sponsor_user_id,citations_json,
      tainted_context_warning,applied_by,applied_at,saga_id,saga_step_order,polygraph_verdict,polygraph_report_json,delta_first_summary,mcp_tool_digests_json)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26,$27,$28,$29,$30,$31) RETURNING *`,
          [
            ws,
            connection,
            data.thread_id,
            data.message_id,
            data.linked_pending_action_id,
            type,
            after?.id ?? data.entity_id,
            data.operation,
            data.title ?? data.rationale.slice(0, 240),
            data.rationale,
            deterministic
              ? "deterministic_computation"
              : data.citations.length
                ? "ai_synthesis"
                : "unverified_hypothesis",
            ops,
            auto ? ops : null,
            before,
            sha(before),
            after,
            after ? sha(after) : null,
            tier,
            auto ? "auto_applied" : "proposed",
            origin,
            p.user_id,
            JSON.stringify(data.citations),
            data.tainted_context_warning,
            auto ? p.user_id : null,
            auto ? new Date() : null,
            saga?.id,
            saga?.step,
            report?.verdict ?? "not_required",
            report,
            summary,
            digests,
          ],
        )
      ).rows[0],
    );
    if (circuitTripped)
      await auditIn(
        db,
        p,
        "ai_mutation.circuit_breaker",
        "ai_mutation_ledger",
        String(ledger.id),
        provenance(ledger),
      );
    await auditIn(db, p, "ai_mutation." + ledger.status, "ai_mutation_ledger", String(ledger.id), {
      type,
      tier,
      ...provenance(ledger),
      reason: circuitTripped ? "TIER_1_CIRCUIT_BREAKER" : policy.escalationReason,
    });
    return ledger;
  };
  if (saga) return create(saga.db);
  const created = await withWorkspace(ws, create);
  publish(ws, created);
  return created;
}

async function rollbackMutation(db: PoolClient, p: Principal, row: Row, reason: string) {
  const type = row.target_entity_type as Entity;
  if (row.rollback_of_mutation_id || !["auto_applied", "approved"].includes(String(row.status)))
    problem(409, "This change cannot be rolled back", "INVALID_STATE_TRANSITION");
  const current = await snapshot(db, type, String(row.target_entity_id), true);
  if (sha(current) !== row.after_snapshot_sha256)
    problem(409, "The record has changed since this edit", "ROLLBACK_CONFLICT", {
      current,
      before: row.before_snapshot,
      after: row.after_snapshot,
    });
  let restored: Row | null = null;
  if (row.operation_kind === "create") {
    if (
      type === "opportunity_node" &&
      (
        await db.query("SELECT 1 FROM opportunity_edges WHERE source_node_id=$1 OR target_node_id=$1", [
          current.id,
        ])
      ).rowCount
    )
      problem(409, "The node has acquired dependencies", "ROLLBACK_CONFLICT", { current });
    if (hasDelete(type))
      await db.query(`UPDATE ${table(type)} SET deleted_at=now() WHERE id=$1`, [current.id]);
    else await db.query(`DELETE FROM ${table(type)} WHERE id=$1`, [current.id]);
  } else {
    const before = z.record(z.unknown()).parse(row.before_snapshot);
    if (sha(before) !== row.before_snapshot_sha256)
      problem(409, "Rollback snapshot mismatch", "SNAPSHOT_HASH_MISMATCH");
    const ops = row.applied_patch_ops ?? row.patch_ops;
    if (!validPatch(ops)) problem(422, "The original patch is invalid", "INVALID_JSON_PATCH");
    const changes: Row = {};
    for (const op of ops) {
      const key = op.path.split("/")[1]!;
      if (op.op !== "test") changes[key] = before[key] ?? null;
    }
    const derived: Partial<Record<Entity, string[]>> = {
      strategic_bet: ["shipped_at", "shipped_release_id"],
      clustered_issue: ["culprit_release_id", "culprit_release_sha"],
      decision_log: ["decided_by", "decided_at"],
      spec_document: ["approved_by", "approved_at"],
    };
    for (const key of derived[type] ?? [])
      if (current[key] !== before[key]) changes[key] = before[key] ?? null;
    restored = await persist(db, p, type, current, changes, true);
  }
  const rollback = found(
    (
      await db.query(
        `INSERT INTO ai_mutation_ledger(
      workspace_id,connection_id,target_entity_type,target_entity_id,operation_kind,title,rationale,epistemic_class,
      patch_ops,applied_patch_ops,before_snapshot,before_snapshot_sha256,after_snapshot,after_snapshot_sha256,autonomy_tier,
      status,origin_agent,human_sponsor_user_id,tainted_context_warning,applied_by,applied_at,reviewed_by,reviewed_at,rollback_of_mutation_id)
      VALUES ($1,$2,$3,$4,'rollback',$5,$6,'human_decision','[]','[]',$7,$8,$9,$10,'tier_2_strict_hitl',
        'approved',$11,$12,$13,$12,now(),$12,now(),$14) RETURNING id`,
        [
          p.workspace_id,
          row.connection_id,
          type,
          current.id,
          ("Undo " + row.title).slice(0, 240),
          reason,
          current,
          sha(current),
          restored,
          sha(restored),
          row.origin_agent,
          p.user_id,
          row.tainted_context_warning,
          row.id,
        ],
      )
    ).rows[0],
  );
  invalidateOverview(p.workspace_id);
  return found(
    (
      await db.query<Row>(
        `UPDATE ai_mutation_ledger SET status='rolled_back',rolled_back_by_mutation_id=$1
    WHERE id=$2 RETURNING *`,
        [rollback.id, row.id],
      )
    ).rows[0],
  );
}

export async function reviewMutation(
  actor: Principal,
  id: string,
  action: "approve" | "reject" | "rollback",
  request: Row,
) {
  // Expiration must commit even when the requested review then returns HTTP 409.
  if (action !== "rollback") await withWorkspace(actor.workspace_id, (db) => expire(db, actor, id));
  const record = await withWorkspace(actor.workspace_id, async (db) => {
    const row = found(
      (
        await db.query<Row>(
          "SELECT * FROM ai_mutation_ledger WHERE id=$1 OR linked_pending_action_id=$1 ORDER BY id=$1 DESC LIMIT 1 FOR UPDATE",
          [id],
        )
      ).rows[0],
    );
    const type = row.target_entity_type as Entity;
    authorizeReviewer(actor, type);
    if (action !== "reject") {
      ownerGuard(actor, type, row.applied_patch_ops ?? row.patch_ops);
      await checkPins(db, row);
      if (row.saga_id && action === "rollback") problem(409, "Roll back the full saga.", "SAGA_REQUIRED");
      if (row.polygraph_verdict === "vetoed_ungrounded")
        problem(409, "The independent review vetoed this change.", "POLYGRAPH_BLOCKED");
    }
    const p = { ...actor, agent_id: row.connection_id ? String(row.connection_id) : undefined };
    const note = z
      .string()
      .max(4000)
      .parse(request.approval_note ?? request.reason ?? "");
    let reviewed: Row;
    if (action === "rollback") reviewed = await rollbackMutation(db, p, row, note);
    else {
      if (row.status !== "proposed" || new Date(String(row.expires_at)) <= new Date())
        problem(409, "This proposal is no longer pending", "INVALID_STATE_TRANSITION");
      if (action === "reject") {
        reviewed = found(
          (
            await db.query<Row>(
              `UPDATE ai_mutation_ledger SET status='rejected',reviewed_by=$1,
          reviewed_at=now(),review_note=$2 WHERE id=$3 RETURNING *`,
              [p.user_id, note, row.id],
            )
          ).rows[0],
        );
      } else {
        const current = row.target_entity_id
          ? await snapshot(db, type, String(row.target_entity_id), true)
          : null;
        if (sha(current) !== row.before_snapshot_sha256 && !(current === null && !row.before_snapshot_sha256))
          problem(409, "The original record has changed", "SNAPSHOT_HASH_MISMATCH", {
            current,
            before: row.before_snapshot,
          });
        const ops = request.edited_patch_ops ?? request.edits ?? row.patch_ops;
        ownerGuard(actor, type, ops);
        if (
          type === "workspace_skill_override" &&
          (current?.staged_mutation_id !== row.id || sha(ops) !== sha(row.patch_ops))
        )
          problem(403, "The evaluated skill diff is immutable.", "SKILL_NOT_GATED");
        const delta = patchChanges(type, current, ops);
        // The write-once verdict covers only the exact proposed decision.
        if (requiresVerification(type, delta) && sha(ops) !== sha(row.patch_ops))
          problem(
            409,
            "Submit this revised decision as a new proposal for verification.",
            "REVERIFY_REQUIRED",
          );
        const saved = await persist(db, p, type, current, delta);
        reviewed = found(
          (
            await db.query<Row>(
              `UPDATE ai_mutation_ledger SET status='approved',reviewed_by=$1,
          reviewed_at=now(),review_note=$2,applied_by=$1,applied_at=now(),applied_patch_ops=$3,
          after_snapshot=$4,after_snapshot_sha256=$5,target_entity_id=$6 WHERE id=$7 RETURNING *`,
              [p.user_id, note, JSON.stringify(ops), saved, sha(saved), saved.id, row.id],
            )
          ).rows[0],
        );
      }
      if (action === "reject" && type === "workspace_skill_override") {
        ownerGuard(actor, type, row.patch_ops);
        await db.query("UPDATE skill_evolution_runs SET status='rejected' WHERE staged_mutation_id=$1", [
          row.id,
        ]);
      }
      if (row.linked_pending_action_id)
        await db.query("UPDATE expert_pending_actions SET status=$1 WHERE id=$2", [
          reviewed.status,
          row.linked_pending_action_id,
        ]);
    }
    await auditIn(db, p, "ai_mutation." + reviewed.status, "ai_mutation_ledger", String(row.id), {
      type,
      ...provenance(reviewed),
      sponsor: row.human_sponsor_user_id,
    });
    return reviewed;
  });
  publish(actor.workspace_id, record);
  return record;
}
export class MutationSagaCoordinator {
  async rollback(p: Principal, id: string, reason: string) {
    const reverted = await withWorkspace(p.workspace_id, async (db) => {
      const rows = (
        await db.query<Row>(
          "SELECT * FROM ai_mutation_ledger WHERE saga_id=$1 ORDER BY saga_step_order DESC FOR UPDATE",
          [id],
        )
      ).rows;
      if (!rows.length) problem(404, "Saga not found");
      const result: Row[] = [];
      for (const row of reverseSaga(rows)) {
        const type = row.target_entity_type as Entity;
        authorizeReviewer(p, type);
        ownerGuard(p, type, row.applied_patch_ops ?? row.patch_ops);
        await checkPins(db, row);
        if (row.status === "rejected" || row.status === "expired") continue;
        if (row.status === "proposed") {
          result.push(
            (
              await db.query(
                "UPDATE ai_mutation_ledger SET status='rejected',reviewed_by=$1,reviewed_at=now(),review_note=$2 WHERE id=$3 RETURNING *",
                [p.user_id, reason, row.id],
              )
            ).rows[0],
          );
        } else result.push(await rollbackMutation(db, p, row, reason));
        await auditIn(
          db,
          p,
          "ai_mutation.saga_rollback",
          "ai_mutation_ledger",
          String(row.id),
          provenance(row),
        );
      }
      return result;
    });
    for (const row of reverted) publish(p.workspace_id, row);
    return reverted;
  }
}
export function ledgerRoutes(app: FastifyInstance) {
  app.post("/v1/ai/sagas", async (r, reply) => {
    const p = auth(r, "mutations:propose", true);
    const steps = z.array(ProposalSchema).min(2).max(17).parse(body(r).steps);
    const id = randomUUID();
    const staged = await withWorkspace(p.workspace_id, async (db) => {
      const records = [];
      for (const [i, s] of steps.entries()) {
        records.push(
          await proposeMutation(
            p,
            {
              ...s,
              tainted_context_warning: true,
              origin_agent: "custom_mcp",
              origin_connection_id: undefined,
              thread_id: undefined,
              message_id: undefined,
              linked_pending_action_id: undefined,
            },
            false,
            { db, id, step: i + 1 },
          ),
        );
      }
      return records;
    });
    for (const row of staged) publish(p.workspace_id, row);
    reply.code(202);
    return { saga_id: id, steps: staged };
  });
  app.post("/v1/ai/sagas/:sagaId/rollback", async (r) => {
    const p = auth(r, "session", true);
    const id = z.object({ sagaId: z.string().uuid() }).parse(r.params).sagaId;
    return new MutationSagaCoordinator().rollback(
      p,
      id,
      z.string().max(4000).default("").parse(body(r).reason),
    );
  });
  app.get("/v1/ai/mutations", async (r, reply) => {
    const p = auth(r, "query:read"),
      q = query(r);
    const entries: unknown[] = [],
      where = ["TRUE"];
    const filters = {
      saga_id: z.string().uuid().optional().parse(q.sagaId),
      target_entity_type: q.target_entity_type ?? q.entity,
      target_entity_id:
        q.target_entity_id && q.target_entity_id !== "all"
          ? z.string().uuid().parse(q.target_entity_id)
          : undefined,
      autonomy_tier: q.autonomy_tier ?? q.tier,
      origin_agent: q.origin_agent ?? q.agent,
      tainted_context_warning:
        q.tainted === "tainted_only" ? "true" : q.tainted === "clean_only" ? "false" : q.tainted,
    };
    for (const [key, value] of Object.entries(filters)) {
      if (value && value !== "all") where.push(`${key}=$${entries.push(value)}`);
    }
    const search = z.string().trim().max(500).optional().parse(q.q);
    if (search) {
      const term = "$" + entries.push(search);
      // Literal substring matching keeps wildcard characters in JSON pointers literal.
      where.push(`(position(lower(${term}) in lower(concat_ws(' ', title, rationale, origin_agent::text, target_entity_type::text)))>0
        OR EXISTS(SELECT 1 FROM jsonb_array_elements(patch_ops) op WHERE position(lower(${term}) in lower(op->>'path'))>0)
        OR EXISTS(SELECT 1 FROM jsonb_array_elements(applied_patch_ops) op WHERE position(lower(${term}) in lower(op->>'path'))>0))`);
    }
    const cursor = decodeCursor(q.cursor);
    const count = limit(q.limit);
    const status = q.status && q.status !== "all" ? z.enum(AI_MUTATION_STATUS_VALUES).parse(q.status) : null;
    return withWorkspace(p.workspace_id, async (db) => {
      await expire(db, p);
      // Filter counts are independent of the page cursor and the selected status.
      // Agent names and recent automation counts cover the entire workspace.
      const summary = found(
        (
          await db.query<{ counts: Record<string, number>; agents: string[]; recent: number }>(
            `SELECT (SELECT jsonb_object_agg(status,n) FROM (
           SELECT status,count(*)::int AS n FROM ai_mutation_ledger WHERE ${where.join(" AND ")} GROUP BY status
        ) grouped) AS counts,
        ARRAY(SELECT DISTINCT origin_agent::text FROM ai_mutation_ledger ORDER BY 1) AS agents,
        (SELECT count(*)::int FROM ai_mutation_ledger WHERE autonomy_tier='tier_1_guarded_auto'
          AND applied_at>now()-interval '5 minutes' AND reviewed_by IS NULL) AS recent`,
            entries,
          )
        ).rows[0],
      );
      const counts = Object.fromEntries(
        AI_MUTATION_STATUS_VALUES.map((key) => [key, summary.counts?.[key] ?? 0]),
      );
      reply.headers({
        "X-Total-Count": status ? counts[status]! : Object.values(counts).reduce((n, v) => n + v, 0),
        "X-Status-Counts": JSON.stringify(counts),
        "X-Origin-Agents": JSON.stringify(summary.agents),
        "X-Recent-Auto-Applied": summary.recent,
      });
      if (status) where.push(`status=$${entries.push(status)}`);
      if (cursor) where.push(`(created_at,id)<($${entries.push(cursor[0])},$${entries.push(cursor[1])})`);
      const records = (
        await db.query(
          `SELECT to_jsonb(m) AS entry FROM ai_mutation_ledger m WHERE ${where.join(" AND ")} ORDER BY created_at DESC,id DESC LIMIT $${entries.push(count + 1)}`,
          entries,
        )
      ).rows.map((r) => r.entry);
      if (records.length > count)
        reply.header("X-Next-Cursor", cursorOf([records[count - 1].created_at, records[count - 1].id]));
      return records.slice(0, count);
    });
  });
  app.get("/v1/ai/mutations/:id", async (r) => {
    const p = auth(r, "query:read"),
      id = idOf(r);
    return withWorkspace(p.workspace_id, async (db) => {
      await expire(db, p, id);
      return found((await db.query("SELECT * FROM ai_mutation_ledger WHERE id=$1", [id])).rows[0]);
    });
  });
  app.post("/v1/ai/mutations", async (r, reply) => {
    const p = auth(r, "mutations:propose", true);
    const input = body(r);
    const data = ProposalSchema.parse({
      ...input,
      entity_type: input.target_entity_type ?? input.entity_type,
      entity_id: input.target_entity_id ?? input.entity_id,
      operation:
        input.operation ??
        input.operation_kind ??
        (input.target_entity_id || input.entity_id ? "patch" : "create"),
    });
    // Neither API keys nor external clients may self-attest their context or choose an agent identity.
    const record = await proposeMutation(p, {
      ...data,
      tainted_context_warning: true,
      origin_agent: "custom_mcp",
      origin_connection_id: undefined,
      linked_pending_action_id: undefined,
      thread_id: undefined,
      message_id: undefined,
    });
    reply.code(202);
    return record;
  });
  for (const action of ["approve", "reject", "rollback"] as const) {
    const paths = ["/v1/ai/mutations", ...(action === "rollback" ? [] : ["/v1/expert/actions"])];
    for (const path of paths)
      app.post(`${path}/:id/${action}`, async (r) =>
        reviewMutation(auth(r, "session", true), idOf(r), action, body(r)),
      );
  }
}
