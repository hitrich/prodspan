import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { withWorkspace, chQuery, type PoolClient } from "@prodspan/db";
import type { Principal } from "@prodspan/domain";
import { auth } from "./auth";
import { persist, snapshot } from "./entities";
import { indexedSelection, selection, signalPage } from "./signals";
import { invalidateOverview } from "./overview";
import {
  auditIn,
  cachedEvidence,
  body,
  query,
  limit,
  windowOf,
  idOf,
  uuid,
  requireRole,
  problem,
  found,
  cursorOf,
  decodeCursor,
  type Row,
} from "./http";

export async function issuesPage(p: Principal, input: Row) {
  const { from, to } = windowOf(input);
  const [sort = "arr_at_risk_usd", dir = "desc"] = String(input.sort ?? "arr_at_risk_usd:desc").split(":");
  if (
    ![
      "arr_at_risk_usd",
      "signal_count",
      "impact_score",
      "last_seen_at",
      "first_seen_at",
      "severity",
      "unique_accounts_count",
      "title",
    ].includes(sort) ||
    !["asc", "desc"].includes(dir)
  )
    problem(400, "Unsupported issue order");
  const values: unknown[] = [];
  const conditions = ["i.deleted_at IS NULL", "i.change_proposal->>'merged_into' IS NULL"];
  if (p.surface_allowlist) conditions.push(`i.surface_id=ANY($${values.push(p.surface_allowlist)}::uuid[])`);
  for (const key of ["status", "surface_id", "severity", "issue_kind"]) {
    if (input[key] && input[key] !== "all") conditions.push(`i.${key}=$${values.push(input[key])}`);
  }
  if (input.from || input.to)
    conditions.push(
      `i.last_seen_at>=$${values.push(new Date(from))} AND i.first_seen_at<$${values.push(new Date(to))}`,
    );
  if (input.q) {
    const { where, params } = await indexedSelection(p, input);
    const ids: string[] = [];
    for (;;) {
      const page = await chQuery<{ id: string }>(
        `SELECT DISTINCT issue_id AS id FROM product_signals
        WHERE ${where} AND issue_id IS NOT NULL ${ids.length ? "AND issue_id>{after:UUID}" : ""}
        ORDER BY issue_id LIMIT 5000`,
        { ...params, after: ids.at(-1) ?? "" },
      );
      ids.push(...page.map((row) => row.id));
      if (page.length < 5000) break;
      if (ids.length >= 100000) problem(422, "Narrow this query to fewer than 100,000 issues.");
    }
    conditions.push(`i.id=ANY($${values.push(ids)}::uuid[])`);
  }
  const cursor = decodeCursor(input.cursor);
  if (cursor)
    conditions.push(
      `(i.${sort},i.id)${dir === "desc" ? "<" : ">"}($${values.push(cursor[0])},$${values.push(cursor[1])})`,
    );
  const count = limit(input.limit);
  const rows = await withWorkspace(p.workspace_id, async (db) =>
    (
      await db.query<{ data: Row }>(
        `
    SELECT (to_jsonb(i)-'search_tsv') || jsonb_build_object(
      'surface_name',s.name,'surface_slug',s.slug,'release_version',r.version_tag,'affected_accounts_count',i.unique_accounts_count,
      'account_count',i.unique_accounts_count,'release_id',r.id) AS data
    FROM clustered_issues i LEFT JOIN product_surfaces s ON s.id=i.surface_id LEFT JOIN releases r
      ON r.id=i.culprit_release_id OR (i.culprit_release_id IS NULL AND i.culprit_release_sha=r.commit_sha)
    WHERE ${conditions.join(" AND ")} ORDER BY i.${sort} ${dir},i.id ${dir} LIMIT $${values.push(count + 1)}`,
        values,
      )
    ).rows.map((row) => row.data),
  );
  const last = rows[count - 1];
  return {
    rows: rows.slice(0, count),
    cursor: last && rows.length > count ? cursorOf([last[sort], last.id]) : null,
  };
}

async function issueSignals(p: Principal, id: string, input: Row) {
  // ClickHouse keeps immutable ingestion IDs. Follow merges and explicitly
  // moved evidence in PostgreSQL without rewriting historical telemetry.
  const links = await withWorkspace(p.workspace_id, async (db) =>
    found(
      (
        await db.query(
          `WITH RECURSIVE originals(id) AS (
       SELECT id FROM clustered_issues WHERE id=$1 AND deleted_at IS NULL AND change_proposal->>'merged_into' IS NULL
       UNION SELECT i.id FROM clustered_issues i JOIN originals o ON i.change_proposal->>'merged_into'=o.id::text
     )
     SELECT ARRAY(SELECT id FROM originals) AS originals,
       ARRAY(SELECT signal_id FROM issue_evidence_links WHERE issue_id=$1 AND signal_id IS NOT NULL
         AND (metadata ? 'original_issue_id' OR metadata->>'manual'='true' OR EXISTS
           (SELECT 1 FROM clustered_issues c WHERE c.id=$1 AND c.fingerprint LIKE 'manual:%'))) AS linked,
       ARRAY(SELECT signal_id FROM issue_evidence_links WHERE issue_id!=$1 AND signal_id IS NOT NULL
         AND metadata->>'original_issue_id' IN (SELECT id::text FROM originals)) AS moved
     WHERE EXISTS(SELECT 1 FROM originals)`,
          [id],
        )
      ).rows[0],
    ),
  );
  const filter = selection(p, { ...input, ...windowOf(input, 90) });
  return signalPage(
    {
      ...filter,
      where: `(${filter.where}) AND ((issue_id IN {originals:Array(UUID)} AND signal_id NOT IN {moved:Array(UUID)}) OR signal_id IN {linked:Array(UUID)})`,
      params: { ...filter.params, ...links },
    },
    { ...input, limit: limit(input.limit) },
  );
}
async function issueInfo(p: Principal, id: string) {
  return withWorkspace(p.workspace_id, async (db) => {
    const row = found(
      (
        await db.query(
          `SELECT to_jsonb(i) AS issue,to_jsonb(r) AS release,s.name AS surface_name,s.slug AS surface_slug,
        (SELECT to_jsonb(n) FROM opportunity_nodes n WHERE n.id=i.promoted_opportunity_id AND n.deleted_at IS NULL) AS opportunity,
        (SELECT to_jsonb(b)-'search_tsv' FROM strategic_bets b WHERE b.id=i.promoted_bet_id AND b.deleted_at IS NULL) AS bet
      FROM clustered_issues i
      LEFT JOIN product_surfaces s ON i.surface_id=s.id LEFT JOIN releases r
        ON r.id=i.culprit_release_id OR (i.culprit_release_id IS NULL AND i.culprit_release_sha=r.commit_sha)
      WHERE i.id=$1 AND i.deleted_at IS NULL`,
          [id],
        )
      ).rows[0],
    );
    const evidence = (
      await db.query(
        `SELECT to_jsonb(e) AS data FROM issue_evidence_links e WHERE issue_id=$1
      ORDER BY evidence_stage,account_arr_usd DESC,signal_timestamp DESC LIMIT 300`,
        [id],
      )
    ).rows.map((x) => x.data as Row);
    return {
      issue: {
        ...row.issue,
        surface_name: row.surface_name,
        surface_slug: row.surface_slug,
        release_version: row.release?.version_tag,
        opportunity: row.opportunity,
        bet: row.bet,
        external_links: evidence.filter((e) => e.source_type === "external_ticket"),
      },
      release: row.release,
      evidence,
    };
  });
}
async function waterfall(p: Principal, id: string, input: Row) {
  const [{ issue, release, evidence }, { signals, pagination }] = await Promise.all([
    issueInfo(p, id),
    issueSignals(p, id, input),
  ]);
  const ids = signals.map((s) => s.trace_id).filter(Boolean);
  const evals = ids.length
    ? await chQuery(
        `SELECT * FROM ai_eval_traces WHERE workspace_id={ws:UUID} AND trace_id IN {ids:Array(String)} ORDER BY timestamp DESC LIMIT 30`,
        { ws: p.workspace_id, ids },
      )
    : [];
  const timeline = [
    "release",
    "quantitative_trigger",
    "technical_trace",
    "qualitative_voice",
    "commercial_impact",
  ].map((stage) => ({
    stage,
    items:
      stage === "release" ? (release ? [release] : []) : evidence.filter((e) => e.evidence_stage === stage),
  }));
  return { issue, release, evidence, signals, pagination, evals, timeline };
}

async function promote(db: PoolClient, p: Principal, id: string, input: Row) {
  const issue = await snapshot(db, "clustered_issue", id, true);
  const title = input.title ?? issue.title,
    surface_id = issue.surface_id;
  if (issue.promoted_bet_id || issue.promoted_opportunity_id)
    problem(409, "Issue already promoted", "CONFLICT");
  const target = z.enum(["opportunity", "bet"]).parse(input.target_type);
  let result: Row;
  if (target === "bet") {
    result = await persist(db, p, "strategic_bet", null, {
      title,
      surface_id,
      summary: issue.summary,
      expected_arr_impact_usd: issue.arr_at_risk_usd,
      opportunity_node_id: input.parent_ost_node_id ?? null,
      hypothesis:
        typeof input.hypothesis === "object" ? input.hypothesis : { statement: input.hypothesis ?? title },
    });
  } else {
    result = await persist(db, p, "opportunity_node", null, {
      title,
      surface_id,
      surface_ids: surface_id ? [surface_id] : [],
      node_kind: "opportunity",
      description: issue.summary,
      evidence_summary: {
        signal_count: issue.signal_count,
        unique_accounts: issue.unique_accounts_count,
        affected_arr_usd: issue.arr_at_risk_usd,
      },
    });
    if (input.parent_ost_node_id)
      await persist(db, p, "opportunity_edge", null, {
        source_node_id: input.parent_ost_node_id,
        target_node_id: result.id,
      });
  }
  await persist(db, p, "clustered_issue", issue, {
    status: "promoted_to_opportunity",
    [target === "bet" ? "promoted_bet_id" : "promoted_opportunity_id"]: result.id,
  });
  return result;
}

async function regroup(db: PoolClient, p: Principal, id: string, input: Row, split: boolean) {
  const data = split
    ? z.object({ title: z.string().min(1), evidence_ids: z.array(uuid).min(1).max(500) }).parse(input)
    : null;
  const targetId = split ? null : uuid.parse(input.target_issue_id);
  if (targetId === id) problem(422, "Choose a different destination issue");
  await db.query("SELECT id FROM clustered_issues WHERE id=ANY($1::uuid[]) ORDER BY id FOR UPDATE", [
    [id, targetId].filter(Boolean),
  ]);
  const source = await snapshot(db, "clustered_issue", id);
  const target = data
    ? await persist(db, p, "clustered_issue", null, {
        title: data.title,
        surface_id: source.surface_id,
        severity: source.severity,
      })
    : await snapshot(db, "clustered_issue", targetId!);
  if ((source.change_proposal as Row)?.merged_into || (target.change_proposal as Row)?.merged_into)
    problem(409, "Use the active issue after a merge.");
  if (!data) {
    await db.query(
      `DELETE FROM issue_evidence_links a USING issue_evidence_links b
      WHERE a.issue_id=$1 AND b.issue_id=$2 AND (a.signal_id=b.signal_id OR (a.source_type=b.source_type AND a.external_ref_id=b.external_ref_id))`,
      [id, target.id],
    );
  }
  const moved = (
    await db.query(
      `UPDATE issue_evidence_links SET issue_id=$2, metadata=CASE WHEN $3::uuid[] IS NULL THEN metadata
      ELSE jsonb_build_object('original_issue_id',$1::uuid)||metadata END WHERE issue_id=$1 AND ($3::uuid[] IS NULL OR id=ANY($3))
    RETURNING account_id,account_arr_usd,signal_id`,
      [id, target.id, data?.evidence_ids],
    )
  ).rows;
  if (data && moved.length !== new Set(data.evidence_ids).size)
    problem(422, "Choose evidence linked to this issue");
  const original = z
    .record(z.object({ arr_usd: z.coerce.number(), signal_count: z.coerce.number() }))
    .parse(source.affected_accounts_map);
  const combined = z
    .record(z.object({ arr_usd: z.coerce.number(), signal_count: z.coerce.number() }))
    .parse(target.affected_accounts_map);
  for (const row of data
    ? moved
    : Object.entries(original).map(([account_id, v]) => ({ account_id, account_arr_usd: v.arr_usd }))) {
    if (!row.account_id) continue;
    const key = String(row.account_id);
    if (!Object.hasOwn(original, key)) continue;
    const previous = original[key]!,
      count = split ? 1 : previous.signal_count;
    const prior = Object.hasOwn(combined, key) ? combined[key] : undefined;
    combined[key] = {
      arr_usd: Math.max(previous.arr_usd, prior?.arr_usd ?? 0),
      signal_count: (prior?.signal_count ?? 0) + count,
    };
    previous.signal_count -= count;
    if (previous.signal_count <= 0) delete original[key];
  }
  const count = split ? moved.length : Number(source.signal_count);
  for (const [item, accounts, delta] of [
    [source, original, -count],
    [target, combined, count],
  ] as const) {
    const risk = Object.values(accounts).reduce((n, v) => n + v.arr_usd, 0);
    await db.query(
      `UPDATE clustered_issues SET affected_accounts_map=$2,unique_accounts_count=$3,
      arr_at_risk_usd=$4,signal_count=greatest(0,signal_count+$5) WHERE id=$1`,
      [item.id, accounts, Object.keys(accounts).length, risk, delta],
    );
  }
  if (!split)
    await db.query(
      "UPDATE clustered_issues SET status='wont_fix',change_proposal=jsonb_build_object('merged_into',$2::uuid) WHERE id=$1",
      [id, target.id],
    );
  await db.query(
    "UPDATE feedback_embeddings SET issue_id=$2 WHERE issue_id=$1 AND ($3::uuid[] IS NULL OR source_id=ANY($3))",
    [id, target.id, split ? moved.map((row) => row.signal_id).filter(Boolean) : null],
  );
  await auditIn(db, p, split ? "issue.split" : "issue.merged", "clustered_issue", id, {
    target_id: target.id,
  });
  invalidateOverview(p.workspace_id);
  return snapshot(db, "clustered_issue", String(target.id));
}

export function issueRoutes(app: FastifyInstance) {
  app.get("/v1/issues", async (r, reply) => {
    const result = await issuesPage(auth(r, "query:read"), query(r));
    if (result.cursor) reply.header("X-Next-Cursor", result.cursor);
    return result.rows;
  });
  app.get("/v1/issues/:id", async (r) => (await issueInfo(auth(r, "query:read"), idOf(r))).issue);
  app.get("/v1/issues/:id/waterfall", (r) => {
    const p = auth(r, "query:read"),
      id = idOf(r),
      filters = query(r);
    return cachedEvidence(p, id, filters, () => waterfall(p, id, filters));
  });
  app.get("/v1/issues/:id/signals", async (r, reply) => {
    const page = await issueSignals(auth(r, "query:read"), idOf(r), query(r));
    if (page.pagination.next_cursor) reply.header("X-Next-Cursor", page.pagination.next_cursor);
    return page.signals;
  });
  for (const op of ["merge", "split", "promote", "links"])
    app.post("/v1/issues/:id/" + op, async (r, reply) => {
      const p = auth(r, "admin:write", true),
        id = idOf(r),
        params = body(r);
      if (op !== "links") requireRole(p, "product_lead");
      return withWorkspace(p.workspace_id, async (db) => {
        if (op === "merge" || op === "split") return regroup(db, p, id, params, op === "split");
        reply.code(201);
        if (op === "promote") return promote(db, p, id, params);
        return persist(db, p, "issue_evidence_link", null, {
          issue_id: id,
          source_type: "external_ticket",
          source: z.enum(["github", "linear"]).parse(params.provider),
          evidence_stage: "technical_trace",
          external_url: params.external_url,
          external_ref_id: params.external_ref_id,
          excerpt_redacted: params.title,
        });
      });
    });
}
