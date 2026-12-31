import { digest } from "./calculators/duration-model.js";
import { withWorkspace } from "@prodspan/db";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { briefingBets } from "./briefing-bets.js";
import { cite } from "./grounding/citation-verifier.js";
import { sanitize } from "./grounding/injection-guard.js";
import { launches, weeklyReport } from "./launch-read.js";
import type { Router } from "./runtime/providers.js";
import { actor, fail, id, one, type Row, rows } from "./runtime/store.js";

const currency = (n: unknown) =>
  Number(n).toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const cadence = z.enum(["daily", "weekly"]);
const preferences = z
  .object({
    channel_id: id.nullable().default(null),
    daily: z.boolean(),
    weekly: z.boolean(),
    hour: z.number().int().min(0).max(23),
    weekday: z.number().int().min(1).max(7),
  })
  .strict();
const scheduleOf = (settings: unknown) =>
  preferences.safeParse(settings).data ?? {
    channel_id: null,
    daily: true,
    weekly: true,
    hour: 8,
    weekday: 1,
  };
type Cadence = z.infer<typeof cadence>;
const select = `SELECT t.id,t.title,t.created_at,t.context_snapshot,t.briefing_cadence AS cadence,m.content_markdown,m.structured_cards AS sections,m.citations
  FROM expert_threads t JOIN expert_messages m ON m.thread_id=t.id AND m.sequence_num=1
  WHERE t.is_briefing AND t.deleted_at IS NULL AND ($1::text IS NULL OR t.briefing_cadence=$1)`;
export function briefingSections(metrics: Row[], issues: Row[], moves: Row[], bets: Row[]) {
  const refs: Record<string, unknown> = {};
  const item = (r: Row, kind: "surf" | "sig" | "comp" | "bet", message: string, url: string) => {
    const text = sanitize(message);
    const evidence = cite(
      kind,
      kind === "surf"
        ? "metric_node"
        : kind === "sig"
          ? "clustered_issue"
          : kind === "comp"
            ? "competitor_diff"
            : "decision_log",
      String(r.id),
      url,
      text,
    );
    refs[evidence.citationId] = evidence;
    return { text, href: url, evidence_id: evidence.citationId };
  };
  return {
    refs,
    sections: [
      {
        title: "Trajectory",
        items: metrics.map((r) =>
          item(
            r,
            "surf",
            `${r.name} · ${Number(r.current_value).toLocaleString("en-US")}${r.unit === "percent" ? "%" : ""}` +
              (r.target_value !== null
                ? " against a target of " + Number(r.target_value).toLocaleString("en-US")
                : ""),
            "/strategy?metric=" + r.id,
          ),
        ),
      },
      {
        title: "Top changes",
        items: issues.map((r) =>
          item(
            r,
            "sig",
            `${r.title} · ${currency(r.arr_at_risk_usd)} at risk across ${r.unique_accounts_count} accounts` +
              (r.culprit_release_sha ? " after " + r.culprit_release_sha : "") +
              (r.quote ? " · “" + r.quote + "”" : ""),
            "/issues/" + r.id,
          ),
        ),
      },
      {
        title: "Competitor moves",
        items: moves.map((r) =>
          item(
            r,
            "comp",
            `${r.title} · ${r.correlated_churn_count} churn mentions and ${currency(r.correlated_arr_exposed_usd)} exposed`,
            "/competitors?tab=diffs&diff=" + r.id,
          ),
        ),
      },
      {
        title: "Bets to reconsider",
        items: bets.map((r) =>
          item(
            r,
            "bet",
            `${r.title} · ${String(r.status).replaceAll("_", " ")}. ${r.reason ?? "Check the D30 outcome before funding more work."}`,
            "/bets?drawer=bet:" + r.id + "&sub=ledger",
          ),
        ),
      },
    ],
  };
}
export async function generateBriefing(
  ws: string,
  period: Cadence = "daily",
  surfaces?: string[],
  schedule?: { zone: string; day: string; channel_id?: string | null },
  preview = false,
) {
  const filters = surfaces?.length ? surfaces : null;
  const windowDays = period === "weekly" ? 7 : 1;
  const [metrics, issues, moves, review, alerts, [noise], [calibration]] = await Promise.all([
    rows(
      ws,
      `SELECT * FROM north_star_metrics WHERE deleted_at IS NULL AND current_value IS NOT NULL
      AND ($1::uuid[] IS NULL OR surface_id=ANY($1)) ORDER BY is_primary DESC,updated_at DESC,id DESC LIMIT 4`,
      [filters],
    ),
    rows(
      ws,
      `SELECT i.*,(SELECT string_agg(q.excerpt,'” · “') FROM (SELECT left(excerpt_redacted,140) excerpt FROM issue_evidence_links WHERE issue_id=i.id AND evidence_stage='qualitative_voice'
        AND excerpt_redacted<>'' ORDER BY account_arr_usd DESC,signal_timestamp DESC,id DESC LIMIT 2) q) AS quote
      FROM clustered_issues i WHERE deleted_at IS NULL AND status NOT IN ('resolved','wont_fix')
      AND ($1::uuid[] IS NULL OR surface_id=ANY($1))
      ORDER BY impact_score DESC,arr_at_risk_usd DESC,i.id LIMIT 3`,
      [filters],
    ),
    rows(
      ws,
      `SELECT * FROM competitor_diffs d WHERE NOT noise_filtered AND classification<>'feature_envy_noise'
      AND triage_status IN ('verified_icp_threat','watch_list') AND detected_at>=now()-$2::int*interval '1 day'
      AND (correlated_churn_count>0 OR EXISTS(SELECT 1 FROM opportunity_nodes n WHERE n.id=ANY(d.linked_opportunity_ids) AND n.status='active' AND n.deleted_at IS NULL))
      AND ($1::uuid[] IS NULL OR surface_id=ANY($1)) ORDER BY threat_score DESC,detected_at DESC,d.id DESC LIMIT 4`,
      [filters, windowDays],
    ),
    briefingBets(ws, filters),
    rows(
      ws,
      `SELECT id,title,severity FROM alert_events WHERE status IN ('firing','acknowledged')
      AND ($1::uuid[] IS NULL OR surface_id=ANY($1)) ORDER BY prodspan_severity_rank(severity) DESC, fired_at DESC,id DESC LIMIT 20`,
      [filters],
    ),
    rows(
      ws,
      `SELECT count(*)::int AS ignored_competitor_changes,coalesce(jsonb_agg(DISTINCT c.name),'[]'::jsonb) AS ignored_competitor_names
      FROM competitor_diffs d JOIN competitors c ON d.competitor_id=c.id WHERE c.deleted_at IS NULL
      AND (noise_filtered OR classification='feature_envy_noise' OR triage_status IN ('feature_envy_dismissed','noise_filtered'))
      AND detected_at>=now()-$2::int*interval '1 day' AND ($1::uuid[] IS NULL OR surface_id=ANY($1))`,
      [filters, windowDays],
    ),
    rows(
      ws,
      `WITH shipped AS (
        SELECT estimated_duration_days,duration_p90_days,extract(epoch FROM shipped_at-created_at)/86400 AS days
        FROM strategic_bets WHERE deleted_at IS NULL AND shipped_at>created_at AND ($1::uuid[] IS NULL OR surface_id=ANY($1)))
      SELECT count(*) FILTER(WHERE estimated_duration_days>0)::int sample_size,
        percentile_cont(.5) WITHIN GROUP(ORDER BY days/nullif(estimated_duration_days,0)) AS median_actual_to_estimate,
        round(100*avg((days<=duration_p90_days)::int),1)::float AS within_p90_pct FROM shipped`,
      [filters],
    ),
  ]);
  const { bets, d30_sample_size, d30_met_pct } = review;
  const { sections: raw, refs } = briefingSections(metrics, issues, moves, bets);
  const metadata = [
    { active_alerts: alerts.map((a) => ({ ...a, title: sanitize(String(a.title)) })) },
    {},
    noise,
    { forecast_calibration: { ...calibration, d30_sample_size, d30_met_pct } },
  ];
  const sections: {
    title: string;
    items: { text: string; href: string; evidence_id: string }[];
    metadata?: Row;
  }[] = raw.map((section, i) => ({ ...section, metadata: metadata[i] }));
  if (period === "weekly") {
    const reports = (await launches(ws, { surfaces: filters, weekly: true })).map(weeklyReport);
    for (const { evidence } of reports) refs[evidence.citationId] = evidence;
    sections.push({
      title: "Launch & distribution",
      items: reports.map((r) => r.item),
      metadata: { launches: reports.map((r) => r.entry) },
    });
  }
  const title = (period === "weekly" ? "Weekly" : "Daily") + " product briefing";
  const content_markdown = sections
    .map(
      (s) =>
        "## " +
        s.title +
        "\n" +
        (s.items.map((i) => "- " + i.text + " [[" + i.evidence_id + "]]").join("\n") ||
          "No qualifying evidence."),
    )
    .join("\n\n");
  if (preview || process.env.PRODSPAN_READ_ONLY === "true")
    return {
      id: null,
      title,
      cadence: period,
      created_at: new Date().toISOString(),
      sections,
      content_markdown,
      citations: refs,
    };
  return withWorkspace(ws, async (db) => {
    if (schedule) {
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
        "briefing:" + ws + ":" + period,
      ]);
      const exists = await db.query(
        "SELECT 1 FROM expert_threads WHERE is_briefing AND deleted_at IS NULL AND briefing_cadence=$1 AND context_snapshot @> '{\"scheduled\":true}' AND (created_at AT TIME ZONE $2)::date=$3::date LIMIT 1",
        [period, schedule.zone, schedule.day],
      );
      if (exists.rowCount) return;
    }
    const fingerprint = digest({ sections, alerts: alerts.map((a) => a.id).sort() });
    const prior = schedule
      ? (
          await db.query(
            `SELECT context_snapshot->>'fingerprint' AS fingerprint FROM expert_threads
      WHERE is_briefing AND deleted_at IS NULL AND briefing_cadence=$1 AND context_snapshot @> '{"scheduled":true}'
      ORDER BY created_at DESC LIMIT 1`,
            [period],
          )
        ).rows[0]
      : null;
    const actionable =
      prior?.fingerprint !== fingerprint &&
      (period === "weekly" ||
        alerts.length > 0 ||
        moves.some((move) => move.triage_status === "verified_icp_threat"));
    const snapshot = schedule
      ? {
          scheduled: true,
          fingerprint,
          delivery: actionable && schedule.channel_id ? "pending" : "skipped",
          channel_id: schedule.channel_id,
        }
      : filters
        ? { surface_ids: filters }
        : {};
    const thread = await db.query<{ id: string; created_at: string }>(
      "INSERT INTO expert_threads (workspace_id,title,is_briefing,briefing_cadence,context_snapshot) VALUES ($1,$2,true,$3,$4) RETURNING id,created_at",
      [ws, title, period, snapshot],
    );
    const saved = thread.rows[0];
    if (!saved) throw new Error("Briefing insert failed");
    await db.query(
      `INSERT INTO expert_messages (workspace_id,thread_id,sequence_num,role,content_markdown,structured_cards,citations,model_id)
      VALUES ($1,$2,1,'assistant',$3,$4,$5,'deterministic')`,
      [ws, saved.id, content_markdown, JSON.stringify(sections), refs],
    );
    return { ...saved, title, cadence: period, sections, content_markdown, citations: refs };
  });
}
export function registerBriefings(app: FastifyInstance, router: Router) {
  app.get("/v1/briefings/schedule", async (r) => {
    const a = actor(router.hooks, r);
    const record = await one(
      a.workspace_id,
      "SELECT settings->'briefing_schedule' AS schedule FROM workspaces WHERE id=$1 AND deleted_at IS NULL",
      [a.workspace_id],
    );
    return scheduleOf(record.schedule);
  });
  app.put("/v1/briefings/schedule", async (r) => {
    const a = actor(router.hooks, r, "product_lead", "admin:write");
    const value = preferences.parse(r.body);
    if (value.channel_id) {
      const [channel] = await rows(
        a.workspace_id,
        `SELECT id FROM alert_channels WHERE id=$1 AND deleted_at IS NULL AND enabled
      AND provider IN ('slack','webhook') AND coalesce(jsonb_array_length(routing_filter->'surface_ids'),0)=0
      AND coalesce(jsonb_array_length(routing_filter->'severities'),0)=0`,
        [value.channel_id],
      );
      if (!channel) fail("INVALID_BRIEFING_CHANNEL", 422);
    }
    await one(
      a.workspace_id,
      "UPDATE workspaces SET settings=jsonb_set(settings,'{briefing_schedule}',$2::jsonb,true) WHERE id=$1 AND deleted_at IS NULL RETURNING id",
      [a.workspace_id, value],
    );
    await router.hooks.audit(a, "briefing.schedule.updated", "workspace", a.workspace_id, value);
    return value;
  });
  app.get("/v1/briefings", async (r, reply) => {
    const a = actor(router.hooks, r);
    const q = z
      .object({
        cadence: cadence.optional(),
        cursor: id.optional(),
        thread_id: id.optional(),
        q: z.string().trim().max(240).optional(),
        period: z
          .string()
          .regex(/^\d{4}-(?:W(?:0[1-9]|[1-4]\d|5[0-3])|(?:0[1-9]|1[0-2])-(?:0[1-9]|[1-2]\d|3[01]))$/)
          .optional(),
        surface_ids: z
          .string()
          .transform((value) => value.split(","))
          .pipe(z.array(id).min(1).max(100))
          .optional(),
        limit: z.coerce.number().positive().int().max(60).default(20),
      })
      .parse(r.query);
    const result = await rows(
      a.workspace_id,
      select +
        ` AND ($2::uuid IS NULL OR (t.created_at,t.id)<(SELECT created_at,id FROM expert_threads WHERE id=$2 AND is_briefing))
        AND ($4::text IS NULL OR to_char(t.created_at AT TIME ZONE 'UTC',
          CASE WHEN position('W' in $4)>0 THEN 'IYYY-"W"IW' ELSE 'YYYY-MM-DD' END)=$4)
        AND ($5::jsonb IS NULL OR (t.context_snapshot->'surface_ids' @> $5 AND t.context_snapshot->'surface_ids' <@ $5))
        AND ($6::uuid IS NULL OR t.id=$6)
        AND ($7::text IS NULL OR strpos(lower(t.title),lower($7))>0 OR strpos(lower(m.content_markdown),lower($7))>0)
        ORDER BY t.created_at DESC,t.id DESC LIMIT $3`,
      [
        q.cadence,
        q.cursor,
        q.limit + 1,
        q.period,
        q.surface_ids ? JSON.stringify(q.surface_ids) : null,
        q.thread_id,
        q.q || null,
      ],
    );
    if (result.length > q.limit) reply.header("X-Next-Cursor", String(result[q.limit - 1]?.id));
    return result.slice(0, q.limit);
  });
  app.get("/v1/briefings/latest", async (r) => {
    const a = actor(router.hooks, r);
    const q = z.object({ cadence: cadence.optional() }).parse(r.query);
    const [last] = await rows(
      a.workspace_id,
      select + " AND NOT (t.context_snapshot ? 'surface_ids') ORDER BY t.created_at DESC,t.id DESC LIMIT 1",
      [q.cadence],
    );
    // Reading an empty archive cannot create a thread, including for viewers.
    return last ?? generateBriefing(a.workspace_id, q.cadence, undefined, undefined, true);
  });
  app.post("/v1/briefings/generate", async (r, reply) => {
    const a = actor(router.hooks, r, "product_lead");
    const b = z
      .object({ cadence: cadence.default("daily"), surface_ids: z.array(id).max(100).optional() })
      .parse(r.body ?? {});
    return reply.code(202).send(await generateBriefing(a.workspace_id, b.cadence, b.surface_ids));
  });
}

// The worker discovers tenants via its normal enrollment registry. A transaction
// lock makes the scheduled write idempotent across overlapping worker replicas.
export async function runDueBriefings(
  ws: string,
  notify?: (workspace: string, channelId: string, threadId: string) => Promise<void>,
) {
  const [r] = await rows(
    ws,
    `WITH zone AS (
    SELECT settings->'briefing_schedule' AS schedule,coalesce((SELECT name FROM pg_timezone_names WHERE name=settings->>'timezone'),'UTC') AS tz
    FROM workspaces WHERE id=$1 AND deleted_at IS NULL
  )
  SELECT schedule,tz,to_char(now() AT TIME ZONE tz,'YYYY-MM-DD') AS day,
    extract(hour FROM now() AT TIME ZONE tz) AS hour, extract(isodow FROM now() AT TIME ZONE tz) AS dow
    FROM zone`,
    [ws],
  );
  if (!r || process.env.PRODSPAN_READ_ONLY === "true") return;
  const prefs = scheduleOf(r.schedule);
  if (Number(r.hour) !== prefs.hour) return;
  const schedule = { zone: String(r.tz), day: String(r.day), channel_id: prefs.channel_id };
  for (const period of ["daily", "weekly"] as const) {
    if (!prefs[period] || (period === "weekly" && Number(r.dow) !== prefs.weekday)) continue;
    const [exists] = await rows(
      ws,
      "SELECT 1 AS present FROM expert_threads WHERE is_briefing AND deleted_at IS NULL AND briefing_cadence=$1 AND context_snapshot @> '{\"scheduled\":true}' AND (created_at AT TIME ZONE $2)::date=$3::date LIMIT 1",
      [period, schedule.zone, schedule.day],
    );
    if (!exists) await generateBriefing(ws, period, undefined, schedule);
    if (!notify || !prefs.channel_id) continue;
    // Queue jobs are idempotent by channel + thread. Retry a failed enqueue
    // during the scheduled hour even if the briefing was already committed.
    const [pending] = await rows<{ id: string }>(
      ws,
      `SELECT id FROM expert_threads WHERE is_briefing AND deleted_at IS NULL AND briefing_cadence=$1
      AND (created_at AT TIME ZONE $2)::date=$3::date AND context_snapshot->>'delivery'='pending' AND context_snapshot->>'channel_id'=$4 LIMIT 1`,
      [period, schedule.zone, schedule.day, prefs.channel_id],
    );
    if (pending) {
      await notify(ws, prefs.channel_id, pending.id);
      await rows(
        ws,
        `UPDATE expert_threads SET context_snapshot=context_snapshot||'{"delivery":"queued"}'::jsonb WHERE id=$1 AND context_snapshot->>'delivery'='pending'`,
        [pending.id],
      );
    }
  }
}
