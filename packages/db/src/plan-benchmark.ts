// Specs 10 §5.6 and 18. Exercise both stores on the Acme fixture.
// A short correctness and latency gate, separate from scale and HTTP tests.
import assert from "node:assert/strict";
import { chQuery, closeDb, DEMO_WORKSPACE_ID as ws, withWorkspace, getAttributionRollups } from "./index.ts";

if (process.env.PRODSPAN_DEMO !== "true") throw new Error("Requires an isolated demo");
const pg = (sql: string, ...values: string[]) =>
  withWorkspace(ws, async (db) => (await db.query(sql, [ws, ...values])).rows);
const ch = (sql: string, values = {}) => chQuery(sql, { ws, ...values });
const misses: string[] = [];

async function gate(name: string, target: number, query: () => Promise<unknown>) {
  await query();
  const ms: number[] = [];
  for (let i = 0; i < 30; i++) {
    const start = performance.now();
    await query();
    ms.push(performance.now() - start);
  }
  const p95 = ms.sort((a, b) => a - b)[Math.ceil(ms.length * 0.95) - 1] ?? Infinity;
  console.info(`${name} p95 ${p95.toFixed(2)}ms (30 warm queries, gate <${target}ms)`);
  if (!(p95 < target)) misses.push(name);
}

try {
  const [sso] = await pg("SELECT id FROM product_surfaces WHERE workspace_id=$1 AND name='Enterprise SSO'");
  assert.ok(sso);
  const filters = `FROM product_signals
    WHERE workspace_id={ws:UUID} AND is_deleted=0 AND surface_id={surface:UUID}
    AND facet_type='friction' AND timestamp>=now()-INTERVAL 7 DAY AND timestamp<now()
    AND account_arr_usd>=5000 AND status!='resolved' AND positionCaseInsensitive(title, 'SSO')>0`;
  const scope = { surface: sso.id };
  await gate("Q1 Seven-day SSO friction", 85, async () => {
    const [series, facets, rows] = await Promise.all([
      ch(
        `SELECT toStartOfHour(timestamp) AS h, signal_type, count() AS n ${filters}
        GROUP BY h,signal_type ORDER BY h`,
        scope,
      ),
      ch(
        `SELECT signal_type, user_segment, severity, source, release_sha, count() AS n ${filters}
        GROUP BY GROUPING SETS ((signal_type),(user_segment),(severity),(source),(release_sha))`,
        scope,
      ),
      ch(
        `SELECT timestamp,signal_id,title,body,severity,account_arr_usd ${filters}
        ORDER BY timestamp DESC,signal_id DESC LIMIT 100`,
        scope,
      ),
    ]);
    const n = series.reduce((sum, x) => sum + Number(x.n), 0);
    assert.ok(n >= 47);
    assert.equal(
      facets.reduce((sum, x) => sum + Number(x.n), 0),
      n * 5,
    );
    assert.equal(rows.length, Math.min(n, 100));
  });
  await gate("Q2 Surface health", 45, async () => {
    const [summary, timeline] = await Promise.all([
      pg(`SELECT p.id,p.health_score,
        (SELECT sum(arr_at_risk_usd) FROM clustered_issues i WHERE i.workspace_id=$1 AND i.surface_id=p.id
          AND i.severity IN ('critical','high') AND i.deleted_at IS NULL) AS risk,
        (SELECT count(*) FROM capability_matrix_cells c WHERE c.workspace_id=$1 AND c.surface_id=p.id) AS capabilities,
        (SELECT count(*) FROM strategic_bets b WHERE b.workspace_id=$1 AND b.surface_id=p.id) AS bets
        FROM product_surfaces p WHERE p.workspace_id=$1 AND p.deleted_at IS NULL`),
      ch(`SELECT surface_id,toDate(bucket_1h) AS day,sum(signal_count),sum(friction_count),sum(eval_total)
        FROM surface_metrics_1h WHERE workspace_id={ws:UUID} AND bucket_1h>=now()-INTERVAL 30 DAY
        GROUP BY surface_id,day`),
    ]);
    assert.equal(summary.length, 4);
    assert.equal(new Set(timeline.map((x) => x.surface_id)).size, 4);
  });
  await gate("Q3 Evidence with traces", 65, async () => {
    const linked = await pg(`SELECT i.id,i.surface_id,e.signal_id,e.signal_timestamp,r.pr_number
      FROM clustered_issues i JOIN issue_evidence_links e ON i.id=e.issue_id
      JOIN releases r ON r.id=i.culprit_release_id WHERE i.workspace_id=$1 AND e.signal_id IS NOT NULL
      AND i.issue_kind='margin_bleed' ORDER BY e.signal_timestamp LIMIT 100`);
    assert.ok(linked.length);
    const traces = await ch(
      `SELECT s.signal_id,s.trace_id,s.body,t.model_id,t.total_latency_ms,t.cost_usd FROM
      (SELECT signal_id,trace_id,body FROM product_signals WHERE workspace_id={ws:UUID} AND is_deleted=0
       AND surface_id={surface:UUID} AND issue_id={issue:UUID} AND signal_id IN {ids:Array(UUID)}
       AND timestamp BETWEEN {lo:DateTime64(3)} AND {hi:DateTime64(3)}) s
      LEFT JOIN (SELECT trace_id,model_id,total_latency_ms,cost_usd FROM ai_eval_traces
       WHERE workspace_id={ws:UUID} AND surface_id={surface:UUID}
       AND timestamp BETWEEN {lo:DateTime64(3)} AND {hi:DateTime64(3)}) t USING trace_id`,
      {
        surface: linked[0].surface_id,
        issue: linked[0].id,
        ids: linked.map((x) => x.signal_id),
        lo: linked[0].signal_timestamp,
        hi: linked.at(-1).signal_timestamp,
      },
    );
    assert.equal(traces.length, linked.length);
    assert.ok(traces.some((x) => x.model_id));
  });
  await gate("Q4 Competitor churn", 95, async () => {
    const [competitors, churn] = await Promise.all([
      pg(`SELECT c.slug, count(DISTINCT d.id), count(DISTINCT m.id)
        FROM competitors c LEFT JOIN competitor_diffs d ON d.competitor_id=c.id
        LEFT JOIN capability_matrix_cells m ON m.competitor_id=c.id WHERE c.workspace_id=$1 GROUP BY c.slug`),
      ch(`SELECT slug,sum(arr) AS risk FROM (SELECT slug,account_id,max(account_arr_usd) AS arr
        FROM product_signals ARRAY JOIN competitor_mentions AS slug
        WHERE workspace_id={ws:UUID} AND is_deleted=0 AND is_churn_signal=1
        AND timestamp>=now()-INTERVAL 90 DAY GROUP BY slug,account_id) GROUP BY slug`),
    ]);
    assert.equal(competitors.length, 3);
    assert.equal(Number(churn.find((x) => x.slug === "rivalflow")?.risk), 96000);
  });
  await gate("Q5 Margin by surface", 30, async () => {
    const [surfaces, margin] = await Promise.all([
      pg("SELECT id,target_gross_margin_pct FROM product_surfaces WHERE workspace_id=$1 AND is_ai_powered"),
      ch(`SELECT surface_id,model_id,sumMerge(cost_usd_state) AS cost,sumMerge(attributed_rev_state) AS revenue,
        sum(eval_passed_count)/nullIf(sum(eval_total),0) AS pass FROM ai_eval_rollups_1h
        WHERE workspace_id={ws:UUID} AND bucket_1h>=now()-INTERVAL 30 DAY GROUP BY surface_id,model_id`),
    ]);
    assert.ok(margin.some((x) => Number(x.cost) > 0 && surfaces.some((s) => s.id === x.surface_id)));
  });
  const [launch] = await pg("SELECT id FROM product_surfaces WHERE workspace_id=$1 AND slug='onboarding'");
  assert.ok(launch);
  await gate("GTM-1 Distribution funnel", 60, async () => {
    const reports = await getAttributionRollups(ws, { surfaceId: launch.id });
    const clip = reports.find((report) => report.utm_campaign === "sso-walkthrough");
    assert.ok(clip && clip.impressions >= 80000 && clip.signups >= 100 && clip.paid_conversions >= 4);
  });
  assert.equal(misses.length, 0, "Missed latency budgets for " + misses.join(", "));
} finally {
  await closeDb();
}
