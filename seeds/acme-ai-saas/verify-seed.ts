import assert from "node:assert/strict";
import {
  chQuery,
  withWorkspace,
  closeDb,
  readArtifact,
  getAttributionRollups,
} from "../../packages/db/src/index.ts";
import { embedding } from "../../packages/comp-intel/src/embedding.ts";
import { id, workspace } from "./catalog.ts";
const params = { ws: workspace, issue: id(101) };
const scope = "workspace_id={ws:UUID}";
const query = (sql: string) => chQuery(sql, params);

async function verify() {
  const counts = {
    product_surfaces: 4,
    clustered_issues: 18,
    feedback_embeddings: 450,
    competitors: 3,
    competitor_diffs: 24,
    capability_matrix_cells: 24,
    opportunity_nodes: 22,
    opportunity_edges: 21,
    strategic_bets: 6,
    check_rules: 4,
    alert_events: 9,
  };
  await withWorkspace(workspace, async (db) => {
    for (const [table, n] of Object.entries(counts)) {
      const {
        rows: [result],
      } = await db.query(`SELECT count(*)::int AS n FROM ${table}`);
      assert.equal(result.n, n, table);
    }
    const {
      rows: [sso],
    } = await db.query(
      `SELECT c.title, c.unique_accounts_count, c.arr_at_risk_usd::int AS arr,
      count(*)::int AS quotes, r.pr_number FROM clustered_issues c
      JOIN issue_evidence_links e ON c.id=e.issue_id JOIN releases r ON r.id=c.culprit_release_id
      WHERE c.id=$1 AND e.source_type='customer_quote' GROUP BY c.id,r.id`,
      [id(101)],
    );
    assert.deepEqual(sso, {
      title: "Enterprise SSO redirect loop on Checkout",
      unique_accounts_count: 4,
      arr: 142000,
      quotes: 19,
      pr_number: 418,
    });
    const {
      rows: [tree],
    } = await db.query(`WITH RECURSIVE tree AS (
        SELECT id FROM opportunity_nodes WHERE node_kind='desired_outcome'
        UNION SELECT e.target_node_id FROM tree JOIN opportunity_edges e ON e.source_node_id=tree.id
      ) SELECT count(*)::int AS n FROM tree`);
    assert.equal(tree.n, 22);
    const vectors = await db.query(`SELECT count(*)::int AS n FROM feedback_embeddings
      WHERE model_name='offline-hash-v1' AND abs(vector_norm(embedding)-1)<0.0001`);
    assert.equal(vectors.rows[0].n, 450);
    const nearest = await db.query(
      `SELECT issue_id FROM feedback_embeddings WHERE workspace_id=$1 AND model_name='offline-hash-v1'
       ORDER BY embedding <=> $2::vector LIMIT 10`,
      [workspace, JSON.stringify(embedding("Enterprise SSO redirect loop on Checkout"))],
    );
    assert.equal(nearest.rowCount, 10);
    assert.equal(nearest.rows[0].issue_id, id(101));
    const snapshots = await db.query(`SELECT canonical_md_uri, content_sha256, extracted_text_preview
      FROM competitor_snapshots s JOIN competitor_diffs d ON d.curr_snapshot_id=s.id
      WHERE abs(vector_norm(d.embedding)-1)<0.0001`);
    assert.equal(snapshots.rowCount, 24);
    for (const snapshot of snapshots.rows) {
      assert.equal(snapshot.canonical_md_uri, snapshot.content_sha256);
      assert.equal(
        (await readArtifact(workspace, snapshot.canonical_md_uri)).toString(),
        snapshot.extracted_text_preview,
      );
    }
    const exposure = await db.query(`SELECT current_value=(SELECT sum(arr_at_risk_usd) FROM clustered_issues
      WHERE severity IN ('critical','high') AND status IN ('new','triaging','confirmed')) AS correct
      FROM north_star_metrics WHERE slug='exposed-arr'`);
    assert.equal(exposure.rows[0].correct, true);
  });
  const [signals] =
    await query(`SELECT count() AS n, uniqExact(signal_id) AS ids, countIf(modality='qualitative') AS feedback,
    countIf(funnel_name='checkout_sso' AND funnel_completed=0 AND release_sha='8f3c91a') AS post,
    countIf(funnel_name='checkout_sso' AND funnel_completed=0 AND release_sha!='8f3c91a') AS prior
    FROM product_signals WHERE ${scope} AND facet_type!='distribution'`);
  assert.deepEqual(signals, { n: "120000", ids: "120000", feedback: "450", post: "1730", prior: "1250" });
  const [sso] = await query(`SELECT
    countIf(signal_type='rage_click' AND source='sdk' AND release_sha='8f3c91a') AS clicks,
    countIf(signal_type='support_ticket' AND source='zendesk') AS tickets
    FROM product_signals WHERE ${scope} AND issue_id={issue:UUID}`);
  assert.deepEqual(sso, { clicks: "47", tickets: "19" });
  const evals = await query(`SELECT prompt_version, count() AS n,round(avg(eval_passed)*100,1) AS pass,
    round((1-sum(cost_usd)/sum(attributed_revenue_usd))*100,0) AS margin, round(avg(retry_count)+1,1) AS multiplier
    FROM ai_eval_traces WHERE ${scope} GROUP BY prompt_version ORDER BY prompt_version`);
  assert.deepEqual(evals, [
    { prompt_version: "v2.13.0", n: "6000", pass: 94.2, margin: 71, multiplier: 1 },
    { prompt_version: "v2.14.0", n: "2000", pass: 81.5, margin: 48, multiplier: 2.8 },
  ]);
  const [pricing] = await query(`SELECT
    sumIf(cost_usd,prompt_version='v2.13.0') AS prior,
    sumIf(cost_usd,prompt_version='v2.14.0') AS current,
    uniqExactIf(cost_usd,prompt_version='v2.14.0') AS distinct_costs
    FROM ai_eval_traces WHERE ${scope}`);
  assert.equal(Number(pricing?.prior), 174);
  assert.equal(Number(pricing?.current), 104);
  assert.ok(Number(pricing?.distinct_costs) > 10);
  const [aggregate] = await query(`SELECT sum(signal_count) AS n FROM surface_metrics_1h WHERE ${scope}`);
  const [attribution] = await query(`SELECT count() AS n, uniqExact(signal_id) AS ids
    FROM product_signals WHERE ${scope} AND facet_type='distribution'`);
  assert.equal(attribution?.n, attribution?.ids);
  assert.equal(Number(aggregate?.n), 120000 + Number(attribution?.n));
  const campaigns = await getAttributionRollups(workspace, { surfaceId: id(11) });
  assert.equal(campaigns.length, 3);
  assert.deepEqual(
    campaigns.map((c) => [
      c.utm_campaign,
      c.impressions,
      c.clicks,
      c.signups,
      c.paid_conversions,
      c.active_assets,
      c.total_spend_usd,
    ]),
    [
      ["sso-walkthrough", 80000, 1120, 100, 4, 18, 640],
      ["migration-guide", 12500, 480, 65, 3, 4, 240],
      ["teams-invite", 7200, 265, 41, 2, 1, 120],
    ],
  );
  assert.equal(campaigns[0]!.hdyhau_signups, 50);
  assert.equal(campaigns[0]!.activated_users, 9);
  assert.equal(campaigns[0]!.effective_cac_usd, 160);
  assert.equal(campaigns[2]!.viral_k_factor, 0.6667);
  const [risk] = await query(`SELECT sum(arr) AS arr FROM (
    SELECT account_id,max(account_arr_usd) AS arr FROM product_signals WHERE ${scope}
      AND has(competitor_mentions,'rivalflow') AND is_churn_signal=1 AND is_deleted=0 GROUP BY account_id)`);
  assert.equal(Number(risk?.arr), 96000);
  console.info(
    "Acme: 120,000 original signals plus " +
      attribution?.n +
      " distribution events, 8,000 evals, complete strategy tree, 450 vectors and three campaign funnels verified.",
  );
}

const misses: string[] = [];
async function benchmark(name: string, limit: number, run: () => Promise<unknown>) {
  await run();
  const times: number[] = [];
  for (let i = 0; i < 30; i++) {
    const before = performance.now();
    await run();
    times.push(performance.now() - before);
  }
  times.sort((a, b) => a - b);
  const p95 = times[Math.ceil(times.length * 0.95) - 1] ?? Infinity;
  console.info(`${name} p95 ${p95.toFixed(2)}ms (${times.length} warm queries, gate <${limit}ms)`);
  if (!(p95 < limit)) misses.push(`${name} exceeded ${limit}ms`);
}

try {
  await verify();
  const source = `FROM product_signals WHERE ${scope} AND is_deleted=0
    AND timestamp >= now() - INTERVAL 90 DAY AND timestamp < now()`;
  await benchmark("Explorer", 150, () =>
    Promise.all([
      query(`SELECT intDiv(dateDiff('second',timestamp,now()),129600) AS bin, facet_type, count() AS n
      ${source} GROUP BY bin,facet_type ORDER BY bin`),
      query(`SELECT surface_slug, severity, user_segment, count() AS n ${source}
      GROUP BY surface_slug,severity,user_segment ORDER BY n DESC LIMIT 100`),
      query(`SELECT timestamp,signal_id,surface_slug,signal_type,severity,title,account_arr_usd ${source}
      ORDER BY timestamp DESC,signal_id DESC LIMIT 100`),
    ]),
  );
  await benchmark("Command Center MV", 20, () =>
    query(`SELECT surface_id,toStartOfDay(bucket_1h) AS day,
    sum(signal_count) AS n,sum(friction_count) AS friction,sum(eval_passed_count) AS passed
    FROM surface_metrics_1h WHERE ${scope} AND bucket_1h >=now()-INTERVAL 30 DAY GROUP BY surface_id,day`),
  );
  await benchmark("Evidence", 110, () =>
    query(`SELECT signal_id,trace_id,account_id,body ${source} AND issue_id={issue:UUID}
     AND modality='qualitative' ORDER BY account_arr_usd DESC LIMIT 25`),
  );
  await benchmark("Competitor correlation", 150, () =>
    query(`SELECT account_id,max(account_arr_usd) AS arr ${source}
    AND has(competitor_mentions,'rivalflow') AND is_churn_signal=1 GROUP BY account_id`),
  );
  await benchmark("Margin MV", 20, () =>
    query(`SELECT surface_id,model_id,sumMerge(cost_usd_state),sumMerge(attributed_rev_state)
    FROM ai_eval_rollups_1h WHERE ${scope} GROUP BY surface_id,model_id`),
  );
  const vector = JSON.stringify(embedding("Enterprise SSO redirect loop on Checkout"));
  await benchmark("Feedback nearest neighbors", 50, () =>
    withWorkspace(workspace, (db) =>
      db.query(
        `SELECT issue_id FROM feedback_embeddings WHERE workspace_id=$1 AND model_name='offline-hash-v1'
        ORDER BY embedding <=> $2::vector LIMIT 10`,
        [workspace, vector],
      ),
    ),
  );
  assert.equal(misses.length, 0, misses.join(", "));
} finally {
  await closeDb();
}
