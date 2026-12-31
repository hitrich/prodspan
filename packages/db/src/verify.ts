import { trialSql } from "../../query-lang/src/reliability.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execute } from "./clickhouse.ts";
import { pool, withWorkspace, closeDb, chQuery, chInsert, eraseSignals } from "./index.ts";
import { chAdmin } from "./management.ts";
import { escapeIdentifier as pgIdentifier } from "pg";

async function postgres() {
  const tenant = randomUUID(),
    other = randomUUID(),
    surface = randomUUID(),
    ledger = randomUUID();
  const tx = await pool.connect();
  try {
    const {
      rows: [role],
    } = await tx.query("SELECT rolname,rolsuper,rolbypassrls FROM pg_roles WHERE rolname=current_user");
    assert.deepEqual(role, { rolname: "prodspan_app", rolsuper: false, rolbypassrls: false });
    const {
      rows: [schema],
    } = await tx.query(`
      SELECT count(*)::int AS tables, count(*) FILTER(WHERE relrowsecurity AND relforcerowsecurity)::int AS forced
        FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r'`);
    assert.deepEqual(schema, { tables: 48, forced: 47 });
    const {
      rows: [policies],
    } = await tx.query("SELECT count(*)::int AS n FROM pg_policies WHERE schemaname='public'");
    assert.equal(policies.n, 47);
    const { rows: tables } = await tx.query<{ name: string }>(`
      SELECT c.relname AS name FROM pg_class c JOIN pg_policy p ON p.polrelid=c.oid
      WHERE c.relnamespace='public'::regnamespace AND c.relkind='r' AND c.relrowsecurity
      AND c.relforcerowsecurity AND p.polcmd='*'
      AND pg_get_expr(p.polqual,c.oid) LIKE '%prodspan_current_workspace_id()%'
      AND pg_get_expr(p.polwithcheck,c.oid) LIKE '%prodspan_current_workspace_id()%' `);
    assert.equal(tables.length, 47, "Every protected relation needs a USING and a WITH CHECK policy");
    for (const { name } of tables) {
      const table = pgIdentifier(name);
      assert.equal((await tx.query(`SELECT 1 FROM ${table} LIMIT 1`)).rowCount, 0, name + " without tenant");
    }
    assert.equal((await tx.query("SELECT id FROM workspaces")).rowCount, 0);
    await tx.query("BEGIN");
    const scope = (id: string) => tx.query("SELECT set_config('app.current_workspace_id',$1,true)", [id]);
    const blocked = async (sql: string, values: unknown[], code = "23514") => {
      await tx.query("SAVEPOINT deny");
      await assert.rejects(
        async () => {
          await tx.query(sql, values);
          await tx.query("SET CONSTRAINTS ALL IMMEDIATE");
        },
        { code },
      );
      await tx.query("ROLLBACK TO SAVEPOINT deny");
    };
    for (const ws of [tenant, other]) {
      await scope(ws);
      await tx.query("INSERT INTO workspaces(id,slug,name) VALUES($1,$2,'Verification')", [ws, "test-" + ws]);
    }
    await tx.query("INSERT INTO product_surfaces(id,workspace_id,slug,name) VALUES($1,$2,'test','B only')", [
      surface,
      other,
    ]);
    await scope(tenant);
    assert.deepEqual((await tx.query("SELECT id FROM workspaces")).rows, [{ id: tenant }]);
    assert.equal((await tx.query("SELECT id FROM product_surfaces")).rowCount, 0);
    await blocked(
      "INSERT INTO product_surfaces(workspace_id,slug,name) VALUES($1,'foreign','wrong')",
      [other],
      "42501",
    );
    await blocked(
      "INSERT INTO product_surfaces(workspace_id,slug,name,parent_surface_id) VALUES($1,'mislinked','wrong',$2)",
      [tenant, surface],
      "23503",
    );
    await blocked("DELETE FROM audit_logs WHERE workspace_id=$1", [tenant], "42501");
    const citations = Array.from({ length: 5 }, (_, i) => ({
      citationId: "ev_mkt_test000" + i,
      sourceDomain: i % 2 ? "issues.test" : "forum.test",
      canonicalOriginKey: "source-" + i,
      excerptRedacted: "Test evidence " + i,
    }));
    const shortlist = `INSERT INTO market_opportunities(
      workspace_id, slug, title, category, why_now_catalyst, asymmetric_wedge,
      helmer_power_type, buyer_budget_line, pain_evidence_count, evidence_citations_json,
      genericity_rejection_score, product_weight_pct, distribution_weight_pct, status)
      VALUES ($1, 'test-gate','Gate test','Discovery','New market condition','New product advantage',
      'process_power','Operations',5,$2,$3,35,$4,'shortlisted') RETURNING id`;
    for (const invalid of [
      citations.slice(0, 4),
      citations.map((c) => ({ ...c, sourceDomain: "same.test" })),
      citations.map((c) => ({ ...c, citationId: "ev_mkt_same0000" })),
      citations.map((c) => ({ ...c, canonicalOriginKey: "same" })),
      citations.map((c) => ({ ...c, excerptRedacted: "" })),
    ])
      await blocked(shortlist, [tenant, JSON.stringify(invalid), 39, 65]);
    const json = JSON.stringify(citations);
    await blocked(shortlist, [tenant, json, 40, 65]);
    await blocked(shortlist, [tenant, json, 39, 64]);
    const candidate = (await tx.query(shortlist, [tenant, json, 39, 65])).rows[0].id;
    await blocked(
      "UPDATE market_opportunities SET status='promoted_to_bet', buyer_budget_line='' WHERE id=$1",
      [candidate],
    );
    await scope(other);
    assert.equal((await tx.query("SELECT id FROM market_opportunities")).rowCount, 0);
    await blocked(
      `INSERT INTO gtm_launch_blueprints(workspace_id,target_entity_type,target_entity_id,title,
      product_weight_pct,distribution_weight_pct,primary_gtm_motion)
      VALUES ($1,'market_opportunity',$2,'Cross-tenant plan',35,65,'devrel_oss_clg')`,
      [other, candidate],
      "23503",
    );
    await scope(tenant);
    const create = `INSERT INTO ai_mutation_ledger(id,workspace_id,title,target_entity_type,origin_agent,autonomy_tier,tainted_context_warning,
      applied_patch_ops,after_snapshot,after_snapshot_sha256,status) VALUES($1,$2,'Verification','clustered_issue','custom_mcp',$3,$4,
      '[]','{}',repeat('a',64),$5)`;
    await blocked(create, [ledger, tenant, "tier_1_guarded_auto", true, "auto_applied"]);
    await blocked(create, [ledger, tenant, "tier_2_strict_hitl", true, "auto_applied"]);
    await tx.query(create, [ledger, tenant, "tier_2_strict_hitl", true, "approved"]);
    await tx.query(
      "UPDATE ai_mutation_ledger SET polygraph_verdict='verified_pass',polygraph_report_json='{}' WHERE id=$1",
      [ledger],
    );
    const cal = `INSERT INTO eval_judge_calibrations(workspace_id,eval_suite_id,judge_id,counts,cohen_kappa,tpr,tnr,real_trace_ratio,status)
       VALUES ($1,'test','local','{}',$2,$3,$4,$5,'trusted')`;
    for (const invalid of [
      [0.59, 0.85, 0.85, 0.9],
      [0.8, 0.55, 0.55, 0.9],
      [0.8, 0.85, 0.85, 0.79],
      [null, 0.85, 0.85, 0.9],
    ])
      await blocked(cal, [tenant, ...invalid]);
    await tx.query(cal, [tenant, 0.6, 0.85, 0.85, 0.8]);
    for (const patch of [
      "polygraph_verdict='not_required'",
      "polygraph_report_json='[]'",
      "mcp_tool_digests_json='[]'",
      "saga_id=gen_random_uuid(),saga_step_order=1",
      "patch_ops='[{}]'",
      "tainted_context_warning=false",
      "after_snapshot='[]'",
      "after_snapshot_sha256=repeat('0',64)",
      "applied_patch_ops='[{}]'",
      "status='proposed'",
    ]) {
      await blocked("UPDATE ai_mutation_ledger SET " + patch + " WHERE id=$1", [ledger]);
    }
    await blocked("DELETE FROM ai_mutation_ledger WHERE id=$1", [ledger], "42501");
    await tx.query("ROLLBACK");
  } finally {
    await tx.query("ROLLBACK");
    tx.release();
  }
  await assert.rejects(
    withWorkspace(tenant, async () => {
      throw new Error("rollback");
    }),
    /rollback/,
  );
  assert.equal((await pool.query("SELECT prodspan_current_workspace_id() AS ws")).rows[0].ws, null);
  console.info(
    "PostgreSQL: 48 tables, 47 forced policies, tenant FKs, evidence gates, pooled context, append-only audit and ledger guards passed.",
  );
}

async function analytics() {
  const tenant = randomUUID();
  const actor = "user-" + randomUUID();
  const { passAtK, passPowK } = trialSql(3);
  const trials = await chQuery<{ c: number; any_ok: number; all_ok: number }>(
    `SELECT c,${passAtK} AS any_ok,${passPowK} AS all_ok FROM (SELECT number AS c,toUInt64(5) AS n FROM numbers(6)) ORDER BY c`,
  );
  assert.deepEqual(
    trials.map((t) => [+Number(t.any_ok).toFixed(6), +Number(t.all_ok).toFixed(6)]),
    [
      [0, 0],
      [0.6, 0],
      [0.9, 0],
      [1, 0.1],
      [1, 0.4],
      [1, 1],
    ],
  );
  const [profile] = await chQuery("SELECT currentUser() AS user, getSetting('readonly') AS mode");
  assert.equal(profile?.user, "prodspan_query_ro");
  assert.equal(Number(profile?.mode), 1);
  await assert.rejects(
    execute("reader", "INSERT INTO prodspan.product_signals SELECT * FROM prodspan.product_signals LIMIT 0"),
    /error (164|497)/,
  );
  await assert.rejects(execute("reader", "SELECT 1 SETTINGS readonly=0"), /error (164|452)/);
  const special = "multi\nline\tquote' /é\\";
  const [bound] = await chQuery("SELECT {s:String} AS s, {values:Array(String)} AS arr", {
    s: special,
    values: ["a", "b's"],
  });
  assert.deepEqual(bound, { s: special, arr: ["a", "b's"] });
  // Smoke-test write and erasure with an isolated temporary workspace ID.
  const testTables = [
    "product_signals",
    "ai_eval_traces",
    "surface_metrics_1m",
    "surface_metrics_1h",
    "signal_facets_1h",
    "ai_eval_rollups_1h",
  ];
  const count = async (table: string) =>
    Number(
      (await chQuery(`SELECT count() AS n FROM ${table} WHERE workspace_id={tenant:UUID}`, { tenant }))[0]?.n,
    );
  try {
    const base = { workspace_id: tenant, user_id: actor, timestamp: new Date().toISOString() };
    const data = { ...base, signal_id: randomUUID(), signal_type: "rage_click" };
    await chInsert("product_signals", [data]);
    await chInsert("product_signals", [data]);
    await chInsert("ai_eval_traces", [
      { ...base, trace_id: randomUUID(), feature_key: "smoke", model_id: "smoke" },
    ]);
    for (const table of testTables) assert.equal(await count(table), 1, table);
    const [ungraded] = await chQuery(
      "SELECT eval_pass, eval_passed, eval_score FROM ai_eval_traces WHERE workspace_id={tenant:UUID}",
      { tenant },
    );
    assert.deepEqual(ungraded, { eval_pass: null, eval_passed: null, eval_score: null });
    await chInsert("ai_eval_traces", [
      {
        ...base,
        trace_id: randomUUID(),
        feature_key: "smoke",
        model_id: "smoke",
        eval_passed: 1,
        eval_score: 0.75,
      },
      {
        ...base,
        trace_id: randomUUID(),
        feature_key: "smoke",
        model_id: "smoke",
        eval_passed: 0,
        eval_score: null,
      },
    ]);
    const [graded] = await chQuery(
      `
      SELECT sum(trace_count) AS traces, sum(eval_total) AS grades, sum(eval_passed_count) AS passes,
        sum(eval_score_count) AS scores, sum(eval_score_sum) AS points
      FROM ai_eval_rollups_1h WHERE workspace_id={tenant:UUID}`,
      { tenant },
    );
    assert.deepEqual(graded, { traces: "3", grades: "2", passes: "1", scores: "1", points: 0.75 });
    const [totals] = await chQuery(
      "SELECT sum(signal_count) AS n FROM surface_metrics_1h WHERE workspace_id={tenant:UUID}",
      { tenant },
    );
    assert.equal(Number(totals?.n), 1, "A repeated insert must not increment the rollup twice");
    await eraseSignals(tenant, actor);
    for (const table of testTables.slice(0, 2)) assert.equal(await count(table), 0, table);
  } finally {
    for (const table of testTables) {
      if (await count(table))
        await chAdmin(
          `ALTER TABLE prodspan.${table} DELETE WHERE workspace_id={tenant:UUID} SETTINGS mutations_sync=2`,
          { tenant },
        );
    }
  }
  console.info(
    "ClickHouse: immutable reader, bound parameters, both writers, retry deduplication, four materialized views and scoped erasure passed.",
  );
}

try {
  await postgres();
  await analytics();
} finally {
  await closeDb();
}
