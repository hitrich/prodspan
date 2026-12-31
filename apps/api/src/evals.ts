import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { chQuery, withWorkspace } from "@prodspan/db";
import { calibrate, valueMatrix, type RatedTrace } from "@prodspan/ai-expert";
import { compilePql, trialSql } from "@prodspan/query-lang";
import { auth } from "./auth";
import { found, query, windowOf, problem, auditIn } from "./http";

function reviewer(r: Parameters<typeof auth>[0]) {
  const p = auth(r, "query:read");
  if (p.surface_allowlist?.length) problem(403, "Workspace access is required for cross-surface evidence.");
  return p;
}

const suite = z.string().trim().min(1).max(128);
const trace = z.string().min(1).max(512);
const scope = z.object({ eval_suite_id: suite, model_id: suite });
const annotation = z
  .object({
    trace_id: trace,
    eval_suite_id: suite,
    verdict: z.enum(["pass", "fail", "defer"]),
    note: z.string().trim().max(2000).default(""),
    failure_tags: z.array(z.string().trim().min(1).max(64)).max(12).default([]),
    split_role: z.enum(["train", "dev", "test_held_out"]),
  })
  .strict();
const fields = `trace_id,feature_key,surface_id,surface_slug,timestamp,model_id,prompt_version,eval_suite_id,
 eval_passed,eval_score,failure_mode,total_latency_ms,cost_usd,account_arr_usd,user_outcome,task_run_group_id,
 error_cost_usd,agentic_cost_multiplier,fallback_degraded,repair_attribution_class,stpa_uca_code,
 attributes['prodspan.origin'] AS origin,issue_id`;

export function evalRoutes(app: FastifyInstance) {
  app.get("/v1/causal-graph/:entityType/:entityId", async (r) => {
    const p = reviewer(r),
      q = query(r);
    const { entityType, entityId } = z
      .object({ entityType: z.string().regex(/^[a-z_]{1,48}$/), entityId: trace })
      .parse(r.params);
    const time = z.string().datetime({ offset: true }).optional();
    const hops = z.coerce.number().int().min(1).max(5).default(5).parse(q.max_hops);
    return withWorkspace(p.workspace_id, async (db) => {
      // Both periods are half-open. Follow either direction, but never revisit a node within a path.
      const rows = (
        await db.query(
          `WITH RECURSIVE walk(kind,key,depth,path,edge) AS (
        SELECT $1::text,$2::text,0,ARRAY[$1||':'||$2],NULL::uuid
        UNION ALL
        SELECT n.kind,n.key,w.depth+1,w.path||(n.kind||':'||n.key),n.id FROM walk w
        CROSS JOIN LATERAL (
          SELECT id,recorded_at,CASE WHEN source_entity_type=w.kind AND source_entity_id=w.key THEN target_entity_type ELSE source_entity_type END AS kind,
            CASE WHEN source_entity_type=w.kind AND source_entity_id=w.key THEN target_entity_id ELSE source_entity_id END AS key
          FROM temporal_causal_edges WHERE workspace_id=$3 AND
            ((source_entity_type=w.kind AND source_entity_id=w.key) OR (target_entity_type=w.kind AND target_entity_id=w.key))
            AND tstzrange(valid_from,valid_to) @> coalesce($4::timestamptz,now())
            AND tstzrange(recorded_at,superseded_at) @> coalesce($5::timestamptz,now())
          ORDER BY (relation='evidenced_by'),recorded_at DESC,id LIMIT 8
        ) n WHERE w.depth<$6 AND NOT (n.kind||':'||n.key)=ANY(w.path)
     ) SELECT e.id,e.source_entity_type,e.source_entity_id,e.target_entity_type,e.target_entity_id,e.relation,
         e.valid_from,e.valid_to,e.recorded_at,e.superseded_at,m.depth
       FROM (SELECT edge,min(depth) depth FROM walk GROUP BY edge) m JOIN temporal_causal_edges e ON e.id=m.edge
       ORDER BY m.depth,e.recorded_at DESC,e.id LIMIT 101`,
          [
            entityType,
            entityId,
            p.workspace_id,
            time.parse(q.as_of_valid),
            time.parse(q.as_of_recorded),
            hops,
          ],
        )
      ).rows;
      return { edges: rows.slice(0, 100), more: rows.length > 100, max_hops: hops, per_node: 8 };
    });
  });
  app.get("/v1/evals/traces", async (r) => {
    const p = reviewer(r),
      q = query(r),
      ws = p.workspace_id;
    const { from, to } = windowOf(q);
    const { where, params } = compilePql(q.q ?? "", ws, undefined, "ai_eval_traces");
    const order = {
      uncertainty: "abs(coalesce(eval_score,0.5)-0.5)",
      arr_weighted: "account_arr_usd DESC",
      pass_pow_k_gap: "gap DESC",
      latest: "timestamp DESC",
    }[
      z
        .enum(["uncertainty", "arr_weighted", "pass_pow_k_gap", "latest"])
        .default("latest")
        .parse(q.sampleMode)
    ];
    const offset = z.coerce.number().int().min(0).max(1000000).default(0).parse(q.offset);
    const { passAtK, passPowK } = trialSql(3);
    const rows = await chQuery<{ trace_id: string; eval_suite_id: string }>(
      `
      SELECT *, if(task_run_group_id!='' AND n>=3,${passAtK}-(${passPowK}),NULL) AS gap FROM (
        SELECT ${fields},count(eval_passed) OVER g AS n, countIf(eval_passed=1) OVER g AS c
        FROM ai_eval_traces FINAL WHERE ${where}
        AND timestamp>=fromUnixTimestamp64Milli({lo:Int64}) AND timestamp<fromUnixTimestamp64Milli({hi:Int64})
        AND ({suite:String}='' OR eval_suite_id={suite:String})
        WINDOW g AS (PARTITION BY surface_id,feature_key,eval_suite_id,model_id,prompt_version,if(empty(task_run_group_id),trace_id,task_run_group_id)))
      ORDER BY ${order}, timestamp DESC,trace_id LIMIT 101 OFFSET {offset:UInt32}`,
      { ...params, lo: from, hi: to, offset, suite: q.evalSuiteId ?? "" },
    );
    const reviewed = await withWorkspace(
      ws,
      async (db) =>
        (
          await db.query(
            "SELECT trace_id,eval_suite_id,verdict FROM eval_trace_annotations WHERE annotator_id=$1 AND trace_id=ANY($2)",
            [p.user_id, rows.map((t) => t.trace_id)],
          )
        ).rows,
    );
    return {
      more: rows.length > 100,
      rows: rows.slice(0, 100).map((t) => ({
        ...t,
        verdict: reviewed.find((a) => a.trace_id === t.trace_id && a.eval_suite_id === t.eval_suite_id)
          ?.verdict,
      })),
    };
  });
  app.get("/v1/evals/annotations", async (r) => {
    const p = reviewer(r),
      q = query(r),
      ws = p.workspace_id;
    const args = { ws, id: trace.parse(q.trace_id), suite: suite.parse(q.eval_suite_id) };
    const row = found(
      (
        await chQuery(
          `SELECT ${fields},span_id,eval_case_id FROM ai_eval_traces FINAL WHERE workspace_id={ws:UUID} AND trace_id={id:String} AND eval_suite_id={suite:String} ORDER BY timestamp DESC LIMIT 1`,
          args,
        )
      )[0],
    );
    let [signal] = await chQuery(
      "SELECT title,body FROM product_signals WHERE workspace_id={ws:UUID} AND surface_id={surface:UUID} AND trace_id={id:String} AND is_deleted=0 ORDER BY timestamp DESC LIMIT 1",
      { ...args, surface: row.surface_id },
    );
    if (!signal && args.suite === "online_citation_verifier" && row.span_id && !p.agent_id && !p.api_key_id) {
      // A trace id never grants access to someone else's private thread.
      signal = await withWorkspace(
        ws,
        async (db) =>
          (
            await db.query(
              `SELECT 'Copilot answer' AS title,m.content_markdown AS body
         FROM expert_messages m JOIN expert_threads t ON t.id=m.thread_id
         WHERE t.user_id=$1 AND t.deleted_at IS NULL AND m.role='assistant'
           AND m.id::text=$2 AND t.id::text=$3`,
              [p.user_id, row.span_id, row.eval_case_id],
            )
          ).rows[0],
      );
    }
    const annotations = await withWorkspace(
      ws,
      async (db) =>
        (
          await db.query("SELECT * FROM eval_trace_annotations WHERE trace_id=$1 AND eval_suite_id=$2", [
            args.id,
            args.suite,
          ])
        ).rows,
    );
    return {
      trace: row,
      signal,
      split: annotations[0]?.split_role,
      annotation: annotations.find((a) => a.annotator_id === p.user_id),
    };
  });
  app.post("/v1/evals/annotations", async (r) => {
    const p = auth(r, "session", true),
      ws = p.workspace_id,
      a = annotation.parse(r.body);
    if (p.agent_id || p.api_key_id) problem(403, "Use a human session for annotations");
    const row = found(
      (
        await chQuery(
          `SELECT ${fields} FROM ai_eval_traces FINAL WHERE workspace_id={ws:UUID} AND trace_id={id:String} AND eval_suite_id={suite:String} ORDER BY timestamp DESC LIMIT 1`,
          { ws, id: a.trace_id, suite: a.eval_suite_id },
        )
      )[0],
    );
    return withWorkspace(ws, async (db) => {
      const saved = (
        await db.query(
          `INSERT INTO eval_trace_annotations AS a
        (workspace_id,trace_id,eval_suite_id,annotator_id,verdict,note,failure_tags,split_role,judge_passed,is_real,model_id,surface_id,clustered_issue_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,(SELECT id FROM clustered_issues WHERE id=$13))
        ON CONFLICT(workspace_id,eval_suite_id,trace_id,annotator_id) DO UPDATE SET
        verdict=excluded.verdict,note=excluded.note,failure_tags=excluded.failure_tags
        WHERE a.split_role=excluded.split_role AND a.model_id=excluded.model_id RETURNING id`,
          [
            ws,
            a.trace_id,
            a.eval_suite_id,
            p.user_id,
            a.verdict,
            a.note,
            Array.from(new Set(a.failure_tags)),
            a.split_role,
            row.eval_passed == null ? null : !!row.eval_passed,
            row.origin === "real" && !p.demo,
            row.model_id,
            row.surface_id,
            row.issue_id,
          ],
        )
      ).rows[0];
      if (!saved) problem(409, "This trace already belongs to another split or model.");
      await auditIn(db, p, "eval.annotated", "eval_trace_annotation", saved.id);
      return saved;
    });
  });
  app.get("/v1/evals/export-benchmark", async (r, reply) => {
    const p = reviewer(r),
      q = query(r);
    const split = z.enum(["dev", "test_held_out"]).parse(q.split);
    const rows = await withWorkspace(
      p.workspace_id,
      async (db) =>
        (
          await db.query(
            `
      SELECT DISTINCT ON(trace_id) trace_id,eval_suite_id,split_role,model_id,verdict,failure_tags,note,is_real
      FROM eval_trace_annotations WHERE eval_suite_id=$1 AND split_role=$2 AND verdict!='defer'
      AND ($3::text IS NULL OR model_id=$3) ORDER BY trace_id,created_at,id LIMIT 10001`,
            [suite.parse(q.eval_suite_id), split, q.model_id],
          )
        ).rows,
    );
    if (rows.length > 10000) problem(422, "Narrow the benchmark to 10,000 traces.");
    return reply
      .header("Content-Disposition", "attachment; filename=prodspan-" + split + ".jsonl")
      .type("application/x-ndjson")
      .send(rows.map((row) => JSON.stringify(row) + "\n").join(""));
  });
  for (const method of ["GET", "POST"] as const)
    app.route({
      method,
      url: "/v1/evals/calibrations",
      handler: async (r) => {
        const save = method === "POST",
          p = save ? auth(r, "session", true) : reviewer(r),
          ws = p.workspace_id;
        const { eval_suite_id, model_id } = scope.parse(save ? r.body : r.query);
        const [population] = await chQuery<{ observed: number | null }>(
          `SELECT avgOrNull(eval_passed) AS observed FROM ai_eval_traces FINAL
      WHERE workspace_id={ws:UUID} AND eval_suite_id={suite:String} AND model_id={model:String} AND timestamp>=now()-INTERVAL 30 DAY`,
          { ws, suite: eval_suite_id, model: model_id },
        );
        return withWorkspace(ws, async (db) => {
          const labels = (
            await db.query<RatedTrace & { surface_id: string }>(
              `
        SELECT (array_agg(verdict='pass' ORDER BY created_at,id))[1] AS human,
          (array_agg(verdict='pass' ORDER BY created_at,id))[2] AS peer,bool_and(is_real) AS real,
          bool_and(judge_passed) AS judge,surface_id
        FROM eval_trace_annotations WHERE eval_suite_id=$1 AND model_id=$2 AND split_role='test_held_out'
         AND verdict!='defer' AND judge_passed IS NOT NULL
        GROUP BY trace_id,surface_id ORDER BY trace_id LIMIT 5001`,
              [eval_suite_id, model_id],
            )
          ).rows;
          if (labels.length > 5000) problem(422, "Limit this evaluation suite to 5,000 held-out labels.");
          const result = calibrate(labels, population?.observed ?? null);
          if (save)
            await db.query(
              `INSERT INTO eval_judge_calibrations(workspace_id,eval_suite_id,judge_id,counts,cohen_kappa,tpr,tnr,theta_hat,ci95,real_trace_ratio,status)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
              [
                ws,
                eval_suite_id,
                model_id,
                result.counts,
                result.cohen_kappa,
                result.tpr,
                result.tnr,
                result.theta_hat,
                JSON.stringify(result.ci95),
                result.real_trace_ratio,
                result.status,
              ],
            );
          const surfaces = (
            await db.query(
              "SELECT id,name,value_matrix_json,intelligence_tier FROM product_surfaces WHERE id=ANY($1::uuid[])",
              [Array.from(new Set(labels.map((row) => row.surface_id)))],
            )
          ).rows;
          return {
            ...result,
            values: surfaces.map((s) => {
              const counts = { tp: 0, tn: 0, fp: 0, fn: 0 };
              for (const row of labels)
                if (row.surface_id === s.id)
                  counts[row.human ? (row.judge ? "tp" : "fn") : row.judge ? "fp" : "tn"]++;
              return { name: s.name, tier: s.intelligence_tier, ...valueMatrix(counts, s.value_matrix_json) };
            }),
          };
        });
      },
    });
}
