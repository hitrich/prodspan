import { embedding, normalizeTemplate } from "@prodspan/comp-intel";
import { aliasMatcher, type Competitor } from "./aliases.js";

export { embedding, normalizeTemplate };

import { chInsert, chQuery, type PoolClient, withWorkspace } from "@prodspan/db";
import type { OpenProductSignalV1 as Signal } from "@prodspan/sdk";
import { recordWrite, releaseReservation } from "./pressure.js";
import { type Batch, ingestQueue, redis } from "./queue.js";
import { sha } from "./scrubber.js";
import { refreshCampaigns } from "./distribution.js";

const nil = "00000000-0000-0000-0000-000000000000";
type Surface = { id: string; slug: string; route_patterns: string[] };
export function classify(s: Signal) {
  const text = [s.title, s.body, s.context.error_signature, s.context.selector, s.surface_slug].join(" ");
  if (s.classification.friction_category) return s.classification.friction_category;
  if (/saml|sso|okta|oidc|login loop|401/i.test(text)) return "auth_sso";
  if (s.signal_type === "token_cogs_bleed") return "ai_latency_cost";
  if (s.signal_type === "ai_eval_regression") return "ai_hallucination_quality";
  if (/latency|slow|timed out/i.test(text) || (s.metrics.latency_ms ?? 0) > 3000)
    return "performance_latency";
  if (/billing|checkout|payment/i.test(text)) return "billing_checkout";
  if (/pricing|expensive/i.test(text)) return "pricing_packaging";
  return "other";
}
function normalize(
  s: Signal,
  workspace: string,
  surfaces: Surface[],
  match: ReturnType<typeof aliasMatcher>,
  cached: string | null,
) {
  const surface =
    surfaces.find((v) => v.id === s.surface_id) ??
    surfaces.find((v) => v.slug === s.surface_slug) ??
    surfaces.find((v) =>
      v.route_patterns.some((p) => s.context.route_template?.startsWith(p.replace(/\*$/, ""))),
    ) ??
    surfaces.find((v) => v.slug === s.attributes["service.name"]) ??
    surfaces.find((v) => v.slug === "unassigned");
  const surface_id = surface?.id ?? nil;
  const surface_slug = surface?.slug ?? s.surface_slug ?? "unmapped";
  const text = (s.title + " " + (s.body ?? "")).toLowerCase();
  const mentions = new Set([...s.classification.competitor_mentions, ...match(text)]);
  const category = s.facet_type === "distribution" ? "" : classify(s);
  const funnelStep =
    s.context.funnel_step ?? (s.facet_type === "distribution" ? (s.attributes.funnel_step ?? "") : "");
  const issue = !["adoption", "release_event", "distribution"].includes(s.facet_type);
  const template =
    category === "auth_sso"
      ? "sso"
      : normalizeTemplate(
          s.context.error_signature ?? s.context.selector ?? s.context.funnel_step ?? s.title,
        );
  const fingerprint = issue
    ? "fp_v1_" + sha([workspace, surface_id, category, template].join("|")).slice(0, 24)
    : "";
  const arr =
    s.actor.account_arr ?? (s.actor.account_mrr != null ? s.actor.account_mrr * 12 : Number(cached ?? 0));
  const score =
    s.classification.sentiment?.score ??
    (/broken|switching|blocking|unusable|failed/.test(text)
      ? -0.75
      : /love |helpful|delighted/.test(text)
        ? 0.6
        : 0);
  const ai = s.ai_telemetry;
  const names: Record<string, string> = {
    sdk_ts: "sdk",
    sdk_py: "sdk",
    otlp_http: "otlp",
    file_drop_csv: "csv_drop",
    file_drop_md: "manual",
    webhook_custom: "webhook",
  };
  return {
    workspace_id: workspace,
    surface_id,
    surface_slug,
    facet_type: s.facet_type,
    signal_type: s.signal_type,
    timestamp: s.timestamp,
    signal_id: s.signal_id,
    idempotency_key: s.idempotency_key ?? s.signal_id,
    modality: s.signal_category === "qualitative" ? "qualitative" : "quantitative",
    source: names[s.source] ?? s.source,
    severity: s.severity,
    friction_category: category,
    issue_id: null as string | null,
    cluster_fingerprint: fingerprint,
    trace_id: s.context.trace_id ?? (ai ? s.signal_id.replaceAll("-", "") : ""),
    session_id: s.context.session_id ?? "",
    release_sha: s.release_sha ?? s.release_version ?? "",
    user_id:
      s.actor.user_id_hash ??
      (s.signal_type === "viral_referral_event" ? (s.attributes.referrer_actor_hash ?? "") : ""),
    account_id: s.actor.account_id ?? s.actor.account_domain ?? s.attributes["stripe.customer_id"] ?? "",
    user_segment:
      s.actor.user_segment ??
      (arr >= 15000
        ? "enterprise"
        : arr >= 3000
          ? "mid_market"
          : arr >= 500
            ? "smb"
            : arr
              ? "self_serve"
              : "unknown"),
    account_arr_usd: arr,
    title: s.title,
    body: s.body ?? "",
    sentiment_score: score,
    sentiment_label: score < -0.25 ? "negative" : score > 0.25 ? "positive" : "neutral",
    is_friction: Number(s.facet_type === "friction"),
    is_churn_signal: Number(s.facet_type === "churn"),
    funnel_name: s.context.funnel_name ?? (s.signal_type === "acquisition_funnel_drop" ? "acquisition" : ""),
    funnel_step: funnelStep,
    funnel_completed: Number(
      s.signal_type === "acquisition_funnel_drop"
        ? funnelStep === "paid_converted" && s.metrics.dropoff_flag !== 1
        : s.metrics.funnel_completed === 1,
    ),
    latency_ms: ai?.latency_ms ?? s.metrics.latency_ms ?? 0,
    cls_score: s.metrics.cls_score ?? 0,
    input_tokens: ai?.input_tokens ?? 0,
    cached_input_tokens: ai?.cached_tokens ?? 0,
    output_tokens: ai?.output_tokens ?? 0,
    cost_usd: ai?.cost_usd ?? 0,
    eval_passed: ai?.eval_passed == null ? null : Number(ai.eval_passed),
    competitor_mentions: [...mentions],
    attributes: {
      ...s.attributes,
      environment: s.environment,
      ...Object.fromEntries(
        Object.entries({
          "release.version": s.release_version,
          route_template: s.context.route_template,
          error_signature: s.context.error_signature,
          selector: s.context.selector,
          "provenance.external_id": s.provenance.external_id,
          "provenance.connector_id": s.provenance.connector_id,
          "provenance.external_url": s.provenance.external_url,
        }).filter(([, v]) => Boolean(v)),
      ),
      ...(ai ? { "gen_ai.request.model": ai.model } : {}),
    },
    numeric_attributes: s.metrics,
  };
}
type Row = ReturnType<typeof normalize>;
async function associate(db: PoolClient, workspace: string, rows: Row[]) {
  const groups = new Map<string, Row[]>();
  for (const row of rows) {
    if (!row.cluster_fingerprint) continue;
    const group = groups.get(row.cluster_fingerprint) ?? [];
    group.push(row);
    groups.set(row.cluster_fingerprint, group);
  }
  if (!groups.size) return;
  // Resolve explicit human merges before similarity matching. A merged issue may have
  // been soft deleted, so retain its fingerprint as an alias for future evidence.
  const aliases = (
    await db.query<{ original: string; fingerprint: string }>(
      `
    WITH RECURSIVE lineage AS (
      SELECT fingerprint original,fingerprint,id,change_proposal->>'merged_into' target,deleted_at,ARRAY[id] path
      FROM clustered_issues WHERE workspace_id=$1 AND fingerprint=ANY($2::text[]) AND change_proposal ? 'merged_into'
      UNION ALL
      SELECT l.original,c.fingerprint,c.id,c.change_proposal->>'merged_into',c.deleted_at,l.path||c.id
      FROM lineage l JOIN clustered_issues c ON c.workspace_id=$1 AND c.id::text=l.target
      WHERE NOT c.id=ANY(l.path) AND cardinality(l.path)<32
    ) SELECT original,fingerprint FROM lineage WHERE target IS NULL AND deleted_at IS NULL`,
      [workspace, [...groups.keys()]],
    )
  ).rows;
  const merged = new Map(aliases.map((a) => [a.original, a.fingerprint]));
  const severity = ["info", "low", "medium", "high", "critical"];
  for (const [fp, group] of groups) {
    const first = group.reduce((a, b) =>
      severity.indexOf(a.severity) >= severity.indexOf(b.severity) ? a : b,
    );
    const surface = first.surface_id === nil ? null : first.surface_id;
    const text = (first.title + "\n" + first.body).slice(0, 1500);
    const vector = JSON.stringify(embedding(text));
    let fingerprint = merged.get(fp) ?? fp;
    if (first.modality === "qualitative" && !merged.has(fp)) {
      const match = (
        await db.query<{ fingerprint: string }>(
          `SELECT c.fingerprint FROM (
        SELECT issue_id,embedding,account_id,signal_timestamp FROM feedback_embeddings
        WHERE workspace_id=$1 AND model_name='offline-hash-v1' AND surface_id IS NOT DISTINCT FROM $2 AND issue_id IS NOT NULL
        ORDER BY embedding <=> $3::vector LIMIT 10
      ) v JOIN clustered_issues c ON c.id=v.issue_id
      WHERE c.deleted_at IS NULL AND NOT (c.change_proposal ? 'merged_into') AND c.status NOT IN ('resolved','wont_fix')
        AND .55*(1-(v.embedding <=> $3::vector))+.20*similarity(c.title,$4)
          +.15*(c.friction_category=$5)::int+.10*(abs(extract(epoch from c.last_seen_at-$6::timestamptz))<1209600)::int
          +.18*coalesce((v.account_id=$7 AND $7<>'' AND abs(extract(epoch from v.signal_timestamp-$6::timestamptz))<=1800)::int,0)>=.82
      ORDER BY v.embedding <=> $3::vector LIMIT 1`,
          [
            workspace,
            surface,
            vector,
            first.title,
            first.friction_category,
            first.timestamp,
            first.account_id,
          ],
        )
      ).rows[0];
      if (match) fingerprint = match.fingerprint;
    }
    const kind =
      first.facet_type === "eval_fail"
        ? "ai_quality_regression"
        : first.facet_type === "margin_spike"
          ? "margin_bleed"
          : first.facet_type === "feedback"
            ? "unmet_need"
            : "friction_bug";
    const id = (
      await db.query<{ id: string }>(
        `INSERT INTO clustered_issues(workspace_id,surface_id,fingerprint,title,summary,issue_kind,friction_category,severity,first_seen_at,last_seen_at,competitor_mentions,culprit_release_sha)
      VALUES($1,$2,$3,left($4,280),left($5,1000),$6,$7,$8,$9,$9,$10,nullif($11,''))
      ON CONFLICT(workspace_id,fingerprint) WHERE deleted_at IS NULL DO UPDATE SET
        severity=greatest(clustered_issues.severity,excluded.severity),
        competitor_mentions=array(select distinct unnest(clustered_issues.competitor_mentions||excluded.competitor_mentions))
      RETURNING id`,
        [
          workspace,
          surface,
          fingerprint,
          first.title,
          first.body,
          kind,
          first.friction_category,
          first.severity,
          first.timestamp,
          [...new Set(group.flatMap((v) => v.competitor_mentions))],
          first.release_sha,
        ],
      )
    ).rows[0]!.id;
    for (const row of group) {
      row.issue_id = id;
      row.cluster_fingerprint = fingerprint;
    }
    const docs = group
      .filter((row) => row === first || row.modality === "qualitative")
      .map((row) => {
        const content = (row.title + "\n" + row.body).slice(0, 1500);
        return {
          signal_id: row.signal_id,
          account_id: row.account_id,
          arr: row.account_arr_usd,
          segment: row.user_segment,
          content,
          hash: sha(content),
          vector: row === first ? vector : JSON.stringify(embedding(content)),
          timestamp: row.timestamp,
          sentiment: row.sentiment_score,
          mentions: row.competitor_mentions,
        };
      });
    await db.query(
      `INSERT INTO feedback_embeddings (workspace_id,source_kind,source_id,surface_id,issue_id,account_id,account_arr_usd,user_segment,content_redacted,content_hash,model_name,embedding,signal_timestamp,sentiment_score,competitor_mentions)
       SELECT $1,'product_signal',signal_id,$2,$3,account_id,arr,segment,content,hash,'offline-hash-v1',vector::vector,timestamp,sentiment,mentions
       FROM jsonb_to_recordset($4) AS t(signal_id uuid,account_id text,arr numeric,segment text,content text,hash text,vector text,timestamp timestamptz,sentiment numeric,mentions text[]) ON CONFLICT DO NOTHING`,
      [workspace, surface, id, JSON.stringify(docs)],
    );
  }
  await db.query(
    `INSERT INTO issue_evidence_links (workspace_id,issue_id,signal_id,external_ref_id,source,signal_timestamp,account_id,account_arr_usd,excerpt_redacted,evidence_stage,metadata)
    SELECT $1,issue_id,signal_id,signal_id::text,source,timestamp,account_id,account_arr_usd,left(coalesce(nullif(body,''),title),500),
      (case when modality='qualitative' then 'qualitative_voice' when trace_id<>'' then 'technical_trace' else 'quantitative_trigger' end)::evidence_stage,
      jsonb_build_object('user_id',user_id,'sentiment',sentiment_score,'release_sha',release_sha,'segment',user_segment)
    FROM jsonb_to_recordset($2) as t(issue_id uuid,signal_id uuid,source text,timestamp timestamptz,account_id text,account_arr_usd numeric,body text,title text,modality text,trace_id text,user_id text,sentiment_score numeric,release_sha text,user_segment text)
    WHERE issue_id IS NOT NULL ON CONFLICT DO NOTHING`,
    [workspace, JSON.stringify(rows)],
  );
  await db.query(
    `WITH counts AS (
    SELECT issue_id,count(*) n,count(distinct nullif(metadata->>'user_id','')) users, min(signal_timestamp) lo,max(signal_timestamp) hi,
    count(*) filter(where signal_timestamp>now()-interval '1 day') vel1,count(*) filter(where signal_timestamp>now()-interval '7 day')/7.0 vel7,
    avg((metadata->>'sentiment')::numeric) sentiment
    FROM issue_evidence_links WHERE issue_id=any($1::uuid[]) GROUP BY issue_id
  ), accounts AS (
    SELECT issue_id,count(*) n,sum(arr) arr,jsonb_object_agg(account_id,jsonb_build_object('arr_usd',arr,'signal_count',n)) filter(where rank<=500) items
    FROM (SELECT issue_id,account_id,max(account_arr_usd) arr,count(*) n,row_number() over(partition by issue_id order by max(account_arr_usd) desc) rank
    FROM issue_evidence_links WHERE issue_id=any($1::uuid[]) AND account_id<>'' GROUP BY issue_id,account_id) a GROUP BY issue_id
  ) UPDATE clustered_issues c SET signal_count=t.n,unique_users_count=t.users,unique_accounts_count=coalesce(a.n,0),arr_at_risk_usd=coalesce(a.arr,0),affected_accounts_map=coalesce(a.items,'{}'),
    first_seen_at=t.lo,last_seen_at=t.hi,sentiment_avg=t.sentiment,
    impact_score=least(100,35*ln(1+coalesce(a.arr,0))/ln(250001)+25*ln(1+coalesce(a.n,0))/ln(51)
      +15*least(1,t.vel1/(3*greatest(1,t.vel7)))+15*(case c.severity when 'critical' then 1 when 'high' then .75 when 'medium' then .45 when 'low' then .20 else .05 end)
      +10*(cardinality(c.competitor_mentions)>0)::int)
    FROM counts t LEFT JOIN accounts a USING(issue_id) WHERE c.id=t.issue_id`,
    [[...new Set(rows.map((v) => v.issue_id).filter(Boolean))]],
  );
}
export async function flush(batch: Batch) {
  const { workspace } = batch;
  const seen = await chQuery<{ id: string; key: string }>(
    "SELECT toString(signal_id) AS id,idempotency_key AS key FROM product_signals WHERE workspace_id={ws:UUID} AND (signal_id IN {ids:Array(UUID)} OR idempotency_key IN {keys:Array(String)})",
    {
      ws: workspace,
      ids: batch.signals.map((s) => s.signal_id),
      keys: batch.signals.map((s) => s.idempotency_key || s.signal_id),
    },
  );
  const knownIds = new Set(seen.map((s) => s.id));
  const knownKeys = new Set(seen.map((s) => s.key));
  const signals = batch.signals.filter((s) => {
    if (knownIds.has(s.signal_id) || knownKeys.has(s.idempotency_key ?? s.signal_id)) return false;
    knownIds.add(s.signal_id);
    knownKeys.add(s.idempotency_key ?? s.signal_id);
    return true;
  });
  const waitKey = ingestQueue().toKey("wait");
  const finish = async () => {
    if (batch.signals.some((row) => row.facet_type === "distribution"))
      await refreshCampaigns(workspace, batch.signals);
    if (batch.replayId)
      await withWorkspace(workspace, (db) =>
        db.query("UPDATE ingest_dlq SET status='replayed',replayed_at=now() WHERE id=$1", [batch.replayId]),
      );
    await releaseReservation(redis(), waitKey, batch.reservation);
  };
  if (!signals.length) return finish();
  const cache = redis();
  const accountKey = (s: Signal) =>
    "prodspan:acct:" +
    workspace +
    ":" +
    sha(s.actor.account_id ?? s.actor.account_domain ?? s.attributes["stripe.customer_id"] ?? "");
  const accounts = await cache.mget(...signals.map(accountKey));
  const rows = await withWorkspace(workspace, async (db) => {
    const restricted = batch.allowedSurfaces?.length;
    const surfaces = (
      await db.query<Surface>(
        "SELECT id,slug,route_patterns FROM product_surfaces WHERE deleted_at IS NULL" +
          (restricted ? " AND id=ANY($1::uuid[]) FOR SHARE" : ""),
        restricted ? [batch.allowedSurfaces] : [],
      )
    ).rows;
    if (
      restricted &&
      signals.some(
        (signal) =>
          !surfaces.some(
            (surface) => surface.id === signal.surface_id && surface.slug === signal.surface_slug,
          ),
      )
    )
      throw new Error("Restricted surface no longer available");
    const competitors = (
      await db.query<Competitor>(
        "SELECT slug,name,aliases FROM competitors WHERE deleted_at IS NULL AND is_active",
      )
    ).rows;
    const match = aliasMatcher(competitors);
    const rows = signals.map((s, i) => normalize(s, workspace, surfaces, match, accounts[i] ?? null));
    const releases = rows.filter(
      (row) => row.facet_type === "release_event" && /^[a-f0-9]{7,40}$/i.test(row.release_sha),
    );
    if (releases.length)
      await db.query(
        `INSERT INTO releases (workspace_id,surface_id,version_tag,commit_sha,repo_full_name,pr_number,title,deployed_at)
      SELECT $1,nullif(surface_id,$3::uuid),coalesce(attributes->>'release.version',release_sha),release_sha,coalesce(attributes->>'github.repo',''),
        CASE WHEN attributes->>'github.pr_number' ~ '^[0-9]{1,9}$' THEN (attributes->>'github.pr_number')::int END,title,timestamp
      FROM jsonb_to_recordset($2) AS t(surface_id uuid,release_sha text,title text,timestamp timestamptz,attributes jsonb)
      ON CONFLICT (workspace_id,commit_sha) DO NOTHING`,
        [workspace, JSON.stringify(releases), nil],
      );
    await associate(db, workspace, rows);
    return rows;
  });
  const pipeline = cache.pipeline();
  const traces = [];
  for (const [i, s] of signals.entries()) {
    const row = rows[i]!;
    if (s.source === "stripe" && s.facet_type === "churn" && row.account_id) pipeline.del(accountKey(s));
    else if (row.account_id && (s.actor.account_arr != null || s.actor.account_mrr != null))
      pipeline.set(accountKey(s), String(row.account_arr_usd), "EX", 7776000);
    const ai = s.ai_telemetry;
    if (ai)
      traces.push({
        workspace_id: workspace,
        surface_id: row.surface_id,
        surface_slug: row.surface_slug,
        feature_key: row.surface_slug,
        timestamp: s.timestamp,
        trace_id: row.trace_id || s.signal_id,
        span_id: s.context.span_id ?? "",
        release_sha: row.release_sha,
        prompt_version: ai.prompt_version ?? "v1",
        model_provider: ai.provider ?? "unknown",
        model_id: ai.model,
        eval_passed: row.eval_passed,
        eval_score: ai.eval_score ?? null,
        eval_case_id: s.signal_id,
        eval_suite_id: ai.eval_name?.trim() || "default",
        task_run_group_id: ai.task_run_group_id ?? "",
        thinking_tokens: ai.thinking_tokens ?? 0,
        agentic_cost_multiplier: ai.agentic_cost_multiplier ?? 1,
        cache_churn_events: ai.cache_churn_events ?? 0,
        memoization_hit: Number(ai.memoization_hit ?? false),
        fallback_degraded: Number(ai.fallback_degraded ?? false),
        stpa_uca_code: ai.stpa_uca_code ?? "none",
        repair_attribution_class: ai.repair_attribution_class ?? "none",
        error_cost_usd: ai.error_cost_usd ?? 0,
        attributes: {
          ...row.attributes,
          "prodspan.origin": ai.synthetic === false ? "real" : ai.synthetic ? "synthetic" : "unknown",
        },
        total_latency_ms: row.latency_ms,
        input_tokens: row.input_tokens,
        cached_input_tokens: row.cached_input_tokens,
        output_tokens: row.output_tokens,
        retry_count: ai.retry_count,
        cost_usd: row.cost_usd,
        attributed_revenue_usd: s.metrics.attributed_revenue_usd ?? 0,
        user_undid: Number(ai.user_undo),
        user_id: row.user_id,
        session_id: row.session_id,
        cache_hit_ratio: row.input_tokens ? Math.min(1, row.cached_input_tokens / row.input_tokens) : 0,
        account_id: row.account_id,
        user_segment: row.user_segment,
        account_arr_usd: row.account_arr_usd,
        issue_id: row.issue_id,
      });
  }
  await pipeline.exec();
  if (traces.length) {
    const known = await chQuery<{ id: string }>(
      "SELECT eval_case_id AS id FROM ai_eval_traces WHERE workspace_id={ws:UUID} AND eval_case_id IN {ids:Array(String)}",
      { ws: workspace, ids: traces.map((t) => t.eval_case_id) },
    );
    const ids = new Set(known.map((v) => v.id));
    await chInsert(
      "ai_eval_traces",
      traces.filter((t) => !ids.has(t.eval_case_id)),
    );
  }
  const insertStart = performance.now();
  try {
    await chInsert("product_signals", rows);
  } finally {
    await recordWrite(cache, waitKey, performance.now() - insertStart).catch(() => undefined);
  }
  await finish();
  await cache.publish("prodspan:pubsub:live:" + workspace, "1").catch(() => undefined);
}
