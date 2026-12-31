import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  chQuery,
  getLaunchRetention,
  getAttributionRollups,
  type PoolClient,
  withWorkspace,
} from "@prodspan/db";
import type { Principal } from "@prodspan/domain";
import {
  blueprintStates,
  campaignStates,
  generateGtmLaunchBlueprint,
  hookNames,
  itemStates,
  opsProgress,
  primaryMotions,
  saturationLevels,
  summarizeLaunch,
  targetTypes,
  type LaunchCampaign,
  type LaunchSummary,
  type ClipDay,
  type TrackedBlueprint,
  type CampaignRollup,
  type LaunchInput,
} from "@prodspan/idea-gtm/launch";
import { auth } from "./auth";
import { auditIn, found, idOf, problem, query, requireRole, uuid } from "./http";

const money = z.number().finite().nonnegative().max(99999999999.99).multipleOf(0.01);
const percent = z.number().finite().min(0).max(100);
const limitDate = z
  .string()
  .date()
  .refine((d) => d >= "1900-01-01" && d <= "9998-12-31", "Use a supported date");
const params = z.object({
  title: z.string().trim().min(1).max(240).optional(),
  category: z.string().trim().min(1).max(120).optional(),
  preferred_motions: z.array(z.enum(primaryMotions)).max(7).optional(),
  shareable_output: z.boolean().optional(),
  category_saturation_level: z.enum(saturationLevels).optional(),
  monthly_gtm_budget_usd: money.optional(),
  arpu_monthly_usd: money.optional(),
  gross_margin_pct: percent.optional(),
  monthly_churn_pct: percent.optional(),
  dark_social_multiplier: z.number().min(1).max(10).optional(),
  viral_k_factor: z.number().min(0).max(1).optional(),
  bounty_usd_per_1k_views: z.number().min(1).max(3).optional(),
  creator_retainer_usd: money.optional(),
  avg_views_per_clip: z.number().int().min(1).max(1e9).optional(),
  direct_link_ctr_pct: percent.optional(),
  landing_to_signup_pct: percent.optional(),
  signup_to_paid_pct: percent.optional(),
  launch_target_date: limitDate.nullable().optional(),
});
const newPlan = params.extend({ target_entity_id: uuid, target_entity_type: z.enum(targetTypes) }).strict();
const version = z.string().datetime({ offset: true }).optional();
const editPlan = params
  .extend({
    expected_updated_at: version,
    status: z.enum(blueprintStates).optional(),
    refresh_bottleneck: z.boolean().optional(),
    checklist: z
      .object({ index: z.number().int().min(0).max(100), status: z.enum(itemStates) })
      .strict()
      .optional(),
    milestone: z
      .object({ offsetDays: z.number().int().min(-30).max(30), completed: z.boolean() })
      .strict()
      .optional(),
    non_code_ops_checklist_json: z
      .array(z.object({ title: z.string().max(240), status: z.enum(itemStates) }))
      .max(100)
      .optional(),
  })
  .strict();
const campaignMeta = z
  .object({
    clipper_bounty_cpm_usd: z.number().min(1).max(3).optional(),
    active_clippers_count: z.number().int().min(0).max(50000).optional(),
    top_hook_archetype: z
      .enum(Object.keys(hookNames) as [keyof typeof hookNames, ...(keyof typeof hookNames)[]])
      .optional(),
    account_warmup_days: z.number().int().min(0).max(10000).optional(),
    clip_cap_usd: z.number().min(500).max(1500).optional(),
    pending_bounties_usd: money.nullish(),
    platform_breakdown: z.record(z.string().max(60), z.number().nonnegative().max(1e11)).optional(),
  })
  .strict();
const fields = z.object({
  campaign_name: z.string().trim().min(1).max(160),
  budget_usd: money,
  spend_usd: money,
  clips_or_assets_shipped: z.number().int().min(0).max(2147483647),
  metadata_json: campaignMeta,
  status: z.enum(campaignStates),
});
const newCampaign = fields
  .partial()
  .extend({
    campaign_name: fields.shape.campaign_name,
    blueprint_id: uuid,
    channel_type: z.enum(primaryMotions),
    utm_campaign: z
      .string()
      .trim()
      .regex(/^[a-zA-Z0-9._-]{1,120}$/),
  })
  .strict();
const editCampaign = fields.partial().extend({ expected_updated_at: version }).strict();

const sources = `
 SELECT id,title,'strategic_bet' AS kind,surface_id,target_ship_date::text AS ship_date,NULL::text AS category FROM strategic_bets WHERE deleted_at IS NULL
 UNION ALL SELECT id,title,'market_opportunity',NULL::uuid,NULL,category FROM market_opportunities WHERE deleted_at IS NULL AND status IN ('shortlisted','promoted_to_bet')
 UNION ALL SELECT id,title,'pivot_analysis',surface_id,NULL,NULL FROM pivot_analyses WHERE deleted_at IS NULL AND status!='abandoned'`;
function checkVersion(updated: string | Date, expected?: string) {
  if (expected && new Date(updated).valueOf() !== Date.parse(expected))
    problem(409, "This record changed. Refresh and review the latest version.", "VERSION_CONFLICT");
}
function economics(input: LaunchInput) {
  if ((input.creator_retainer_usd ?? 0) > (input.monthly_gtm_budget_usd ?? 0))
    problem(422, "The creator retainer exceeds the monthly budget.");
  return generateGtmLaunchBlueprint(input);
}
export async function createBlueprint(db: PoolClient, actor: Principal, input: Record<string, unknown>) {
  requireRole(actor, "product_lead");
  const request = newPlan.parse(input);
  const target = found(
    (
      await db.query("SELECT * FROM (" + sources + ") targets WHERE id=$1 AND kind=$2", [
        request.target_entity_id,
        request.target_entity_type,
      ])
    ).rows[0],
  );
  const plan = economics({
    ...request,
    title: request.title ?? target.title,
    category: request.category ?? target.category ?? "plg",
    launch_target_date:
      request.launch_target_date === undefined ? target.ship_date : request.launch_target_date,
  });
  const row = found(
    (
      await db.query<LaunchSummary>(
        `INSERT INTO gtm_launch_blueprints
 (workspace_id,target_entity_type,target_entity_id,title,product_weight_pct,distribution_weight_pct,primary_gtm_motion,
 channel_plans_json,launch_timeline_json,non_code_ops_checklist_json,launch_target_date,created_by)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
        [
          actor.workspace_id,
          request.target_entity_type,
          request.target_entity_id,
          plan.title,
          plan.product_weight_pct,
          plan.distribution_weight_pct,
          plan.primary_gtm_motion,
          JSON.stringify(plan.channel_plans_json),
          JSON.stringify(plan.launch_timeline_json),
          JSON.stringify(plan.non_code_ops_checklist_json),
          plan.launch_target_date,
          actor.user_id,
        ],
      )
    ).rows[0],
  );
  await auditIn(db, actor, "create", "gtm_launch_blueprint", row.id, { target: request.target_entity_id });
  return row;
}

const plansSql = `SELECT b.*, to_char(b.launch_target_date,'YYYY-MM-DD') AS launch_target_date,
 coalesce(s.surface_id,p.surface_id) AS surface_id
 FROM gtm_launch_blueprints b
 LEFT JOIN strategic_bets s ON b.target_entity_type='strategic_bet' AND b.target_entity_id=s.id AND s.deleted_at IS NULL
 LEFT JOIN pivot_analyses p ON b.target_entity_type='pivot_analysis' AND b.target_entity_id=p.id AND p.deleted_at IS NULL
 WHERE b.deleted_at IS NULL`;
const campaignColumns = `*,budget_usd::float8,spend_usd::float8,impressions::float8,clicks::float8,attributed_arr_usd::float8,effective_cac_usd::float8,viral_k_factor::float8`;
async function campaigns(
  db: PoolClient,
  ids: string[],
  filters: { channel_type?: string; status?: string } = {},
) {
  if (!ids.length) return [];
  return (
    await db.query<LaunchCampaign>(
      `SELECT ${campaignColumns} FROM gtm_channel_campaigns
 WHERE deleted_at IS NULL AND blueprint_id=ANY($1::uuid[]) AND ($2::text IS NULL OR channel_type::text=$2)
 AND ($3::text IS NULL OR status::text=$3) ORDER BY gtm_channel_campaigns.attributed_arr_usd DESC,id`,
      [ids, filters.channel_type, filters.status],
    )
  ).rows;
}

async function tracked(
  workspaceId: string,
  plans: LaunchSummary[],
  rows: LaunchCampaign[],
): Promise<TrackedBlueprint[]> {
  const [events, cohorts] = await Promise.all([
    rows.length
      ? getAttributionRollups(workspaceId, { days: 7, campaignIds: rows.map((row) => row.id) }).catch(
          () => null,
        )
      : [],
    getLaunchRetention(workspaceId, [
      ...new Set(plans.map((p) => p.surface_id).filter((s): s is string => !!s)),
    ]).catch(() => []),
  ]);
  const rollups = new Map((events ?? []).map((e) => [e.campaign_id, e]));
  const byPlan = new Map<string, LaunchCampaign[]>();
  for (const row of rows) {
    const list = byPlan.get(row.blueprint_id) ?? [];
    list.push(row);
    byPlan.set(row.blueprint_id, list);
  }
  return plans.map((plan) => {
    const owned = byPlan.get(plan.id) ?? [];
    const campaigns = owned.map((c) => ({ ...c, weekly: rollups.get(c.id) ?? null }));
    const observations = campaigns.map((c) => c.weekly).filter((x): x is CampaignRollup => !!x);
    const summary = summarizeLaunch(
      observations,
      plan.channel_plans_json[0]?.inputs,
      cohorts.find((c) => c.surface_id === plan.surface_id),
    );
    return {
      ...plan,
      campaigns,
      summary,
      bottleneck_verdict: events === null ? plan.bottleneck_verdict : summary.diagnosis.verdict,
      telemetry: events === null ? "unavailable" : observations.length ? "live" : "empty",
    };
  });
}

async function clipHistory(workspaceId: string, ids: string[], days: number) {
  if (!ids.length) return [];
  return chQuery<ClipDay>(
    `SELECT toString(toDate(timestamp,'UTC')) AS day,
 attributes['campaign_id'] AS campaign_id,attributes['hook_archetype'] AS hook,
 if(countIf(mapContains(numeric_attributes,'impressions'))>0,sum(numeric_attributes['impressions']),NULL) AS views,
 if(countIf(mapContains(numeric_attributes,'qualified_views'))>0,sum(numeric_attributes['qualified_views']),NULL) AS qualified,
 if(countIf(mapContains(numeric_attributes,'active_assets') OR attributes['clip_id']!='')>0,
    greatest(sum(numeric_attributes['active_assets']),toFloat64(uniqExactIf(attributes['clip_id'],attributes['clip_id']!=''))),NULL) AS assets,
 round(sum(numeric_attributes['hold_3s_pct']*numeric_attributes['impressions'])/
 nullIf(sumIf(numeric_attributes['impressions'],mapContains(numeric_attributes,'hold_3s_pct')),0),2) AS hold,
 if(countIf(mapContains(numeric_attributes,'installs'))>0,sum(numeric_attributes['installs']),NULL) AS installs,
 if(countIf(mapContains(numeric_attributes,'spend_usd') OR mapContains(numeric_attributes,'bounty_payout_usd'))>0,
    round(sum(numeric_attributes['spend_usd']+numeric_attributes['bounty_payout_usd']),2),NULL) AS spend,
 if(countIf(mapContains(numeric_attributes,'clicks'))>0,sum(numeric_attributes['clicks']),NULL) AS clicks
 FROM product_signals FINAL
 WHERE workspace_id={ws:UUID} AND is_deleted=0 AND facet_type='distribution' AND signal_type='gtm_campaign_metric'
 AND attributes['campaign_id'] IN {ids:Array(String)}
 AND timestamp>=toStartOfDay(now('UTC'))-toIntervalDay({days:UInt16}) AND timestamp<now()
 GROUP BY campaign_id,hook,day ORDER BY day`,
    { ws: workspaceId, ids, days: days - 1 },
  );
}

async function updateBlueprint(
  db: PoolClient,
  actor: Principal,
  id: string,
  patch: z.infer<typeof editPlan>,
) {
  const existing = found(
    (await db.query<LaunchSummary>(plansSql + " AND b.id=$1 FOR UPDATE OF b", [id])).rows[0],
  );
  checkVersion(existing.updated_at, patch.expected_updated_at);
  const {
    milestone,
    checklist,
    non_code_ops_checklist_json: complete,
    status,
    expected_updated_at,
    refresh_bottleneck: refresh,
    ...settings
  } = patch;
  if (!Object.keys(settings).length && !milestone && !checklist && !complete && !status && !refresh)
    problem(422, "Choose a launch detail to update.");
  const current = existing.channel_plans_json;
  const base = current[0]?.inputs ?? {
    preferred_motions: [existing.primary_gtm_motion],
    title: existing.title,
  };
  const model = Object.keys(settings).length ? economics({ ...base, ...settings }) : null;
  if (
    model &&
    model.primary_gtm_motion === existing.primary_gtm_motion &&
    model.monthly_gtm_budget_usd === current[0]?.inputs?.monthly_gtm_budget_usd
  ) {
    for (const next of model.channel_plans_json) {
      next.monthlyBudgetUsd =
        current.find((c) => c.motion === next.motion)?.monthlyBudgetUsd ?? next.monthlyBudgetUsd;
    }
  }
  const todo = existing.non_code_ops_checklist_json;
  if (complete) {
    if (complete.length !== todo.length || complete.some((item, i) => item.title !== todo[i]?.title))
      problem(422, "Use the current readiness checklist.");
    for (const [i, item] of complete.entries()) todo[i]!.status = item.status;
  }
  if (checklist) {
    const item = todo[checklist.index];
    if (!item) problem(422, "That readiness check is no longer available.");
    item.status = checklist.status;
  }
  if (model)
    for (const [i, item] of todo.entries())
      item.blockingLaunch = model.non_code_ops_checklist_json[i]?.blockingLaunch ?? item.blockingLaunch;
  const stages = existing.launch_timeline_json;
  if (milestone) {
    const item = stages.find((m) => m.offsetDays === milestone.offsetDays);
    if (!item) problem(422, "That milestone is no longer available.");
    item.completed = milestone.completed;
  }
  const blockers = opsProgress(todo).blockers;
  if (
    status !== existing.status &&
    status &&
    ["ready_to_launch", "active_launch", "scaling"].includes(status) &&
    blockers > 0
  )
    problem(422, `Resolve ${blockers} launch checks before changing status.`);
  let evidence: null | string = null,
    verdict = existing.bottleneck_verdict;
  if (refresh) {
    const [live] = await tracked(actor.workspace_id, [existing], await campaigns(db, [id]));
    if (!live || live.telemetry === "unavailable")
      problem(503, "Could not refresh launch telemetry. Retry shortly.");
    evidence = JSON.stringify({ ...live.summary, computed_at: new Date().toISOString() });
    verdict = live.bottleneck_verdict;
  }
  const saved = found(
    (
      await db.query<LaunchSummary>(
        `UPDATE gtm_launch_blueprints SET
  title=$2,channel_plans_json=$3,launch_timeline_json=$4,non_code_ops_checklist_json=$5,status=$6::gtm_blueprint_status,
  launched_at=CASE WHEN $6::gtm_blueprint_status IN ('active_launch','scaling') THEN coalesce(launched_at,now()) ELSE launched_at END,
  launch_target_date=$7,product_weight_pct=$8,distribution_weight_pct=$9,primary_gtm_motion=$10,
  bottleneck_verdict=$11,bottleneck_evidence_json=coalesce($12::jsonb,bottleneck_evidence_json)
  WHERE id=$1 AND deleted_at IS NULL RETURNING *`,
        [
          id,
          patch.title ?? existing.title,
          JSON.stringify(model?.channel_plans_json ?? current),
          JSON.stringify(stages),
          JSON.stringify(todo),
          status ?? existing.status,
          patch.launch_target_date === undefined ? existing.launch_target_date : patch.launch_target_date,
          model?.product_weight_pct ?? existing.product_weight_pct,
          model?.distribution_weight_pct ?? existing.distribution_weight_pct,
          model?.primary_gtm_motion ?? existing.primary_gtm_motion,
          verdict,
          evidence,
        ],
      )
    ).rows[0],
  );
  await auditIn(db, actor, "update", "gtm_launch_blueprint", id, { fields: Object.keys(patch) });
  return saved;
}

export function launchRoutes(app: FastifyInstance) {
  app.get("/v1/gtm/blueprints", async (request) => {
    const p = auth(request, "strategy:read");
    const q = z
      .object({
        blueprint_id: uuid.optional(),
        status: z.enum(blueprintStates).optional(),
        picker: z.enum(["1"]).optional(),
      })
      .parse(query(request));
    if (q.picker)
      return withWorkspace(
        p.workspace_id,
        async (db) => (await db.query("SELECT * FROM (" + sources + ") targets ORDER BY title,id")).rows,
      );
    const { plans, rows } = await withWorkspace(p.workspace_id, async (db) => {
      const plans = (
        await db.query<LaunchSummary>(
          plansSql +
            " AND ($1::uuid IS NULL OR b.id=$1) AND ($2::text IS NULL OR b.status::text=$2) ORDER BY (b.status='archived'), b.created_at DESC,b.id DESC",
          [q.blueprint_id, q.status],
        )
      ).rows;
      return {
        plans,
        rows: await campaigns(
          db,
          plans.map((item) => item.id),
        ),
      };
    });
    return tracked(p.workspace_id, plans, rows);
  });
  app.post("/v1/gtm/blueprints", async (request, reply) => {
    const p = auth(request, "ai:invoke", true);
    const row = await withWorkspace(p.workspace_id, (db) =>
      createBlueprint(db, p, request.body as Record<string, unknown>),
    );
    reply.code(201);
    return row;
  });
  app.patch("/v1/gtm/blueprints/:id", async (request) => {
    const p = auth(request, "admin:write", true);
    requireRole(p, "product_lead");
    const input = editPlan.parse(request.body);
    return withWorkspace(p.workspace_id, (db) => updateBlueprint(db, p, idOf(request), input));
  });
  app.get("/v1/gtm/campaigns", async (request) => {
    const p = auth(request, "strategy:read");
    const q = z
      .object({
        blueprint_id: uuid.optional(),
        channel_type: z.enum(primaryMotions).optional(),
        status: z.enum(campaignStates).optional(),
        history_days: z.coerce.number().int().min(1).max(90).optional(),
      })
      .parse(query(request));
    const list = await withWorkspace(p.workspace_id, async (db) => {
      const ids = (
        await db.query<{ id: string }>(
          "SELECT id FROM gtm_launch_blueprints WHERE deleted_at IS NULL AND ($1::uuid IS NULL OR id=$1)",
          [q.blueprint_id],
        )
      ).rows;
      return campaigns(
        db,
        ids.map((row) => row.id),
        q,
      );
    });
    const [rollups, history] = await Promise.all([
      list.length
        ? getAttributionRollups(p.workspace_id, { days: 7, campaignIds: list.map((row) => row.id) })
        : [],
      q.history_days
        ? clipHistory(
            p.workspace_id,
            list.filter((c) => c.channel_type === "clip_farming_ugc").map((c) => c.id),
            q.history_days,
          )
        : [],
    ]);
    const week = new Map(rollups.map((event) => [event.campaign_id, event]));
    return list.map((row) => ({
      ...row,
      weekly: week.get(row.id) ?? null,
      ...(q.history_days ? { history: history.filter((day) => day.campaign_id === row.id) } : {}),
    }));
  });
  app.post("/v1/gtm/campaigns", async (request, reply) => {
    const p = auth(request, "admin:write", true);
    requireRole(p, "product_lead");
    const item = newCampaign.parse(request.body);
    const saved = await withWorkspace(p.workspace_id, async (db) => {
      found(
        (
          await db.query(
            "SELECT id FROM gtm_launch_blueprints WHERE id=$1 AND deleted_at IS NULL FOR SHARE",
            [item.blueprint_id],
          )
        ).rows[0],
      );
      const row = (
        await db.query<LaunchCampaign>(
          `INSERT INTO gtm_channel_campaigns
    (workspace_id,blueprint_id,channel_type,campaign_name,utm_campaign,budget_usd,spend_usd,clips_or_assets_shipped,metadata_json,status)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT DO NOTHING RETURNING ${campaignColumns}`,
          [
            p.workspace_id,
            item.blueprint_id,
            item.channel_type,
            item.campaign_name,
            item.utm_campaign,
            item.budget_usd ?? 0,
            item.spend_usd ?? 0,
            item.clips_or_assets_shipped ?? 0,
            JSON.stringify(item.metadata_json ?? {}),
            item.status ?? "planned",
          ],
        )
      ).rows[0];
      if (!row)
        problem(
          409,
          "This campaign code is in use. Choose a unique code for this launch.",
          "DUPLICATE_CAMPAIGN",
        );
      await auditIn(db, p, "create", "gtm_channel_campaign", row.id, { blueprint_id: item.blueprint_id });
      return row;
    });
    reply.code(201);
    return saved;
  });
  app.patch("/v1/gtm/campaigns/:id", async (request) => {
    const p = auth(request, "admin:write", true);
    requireRole(p, "product_lead");
    const data = editCampaign.parse(request.body);
    if (!Object.keys(data).some((k) => k !== "expected_updated_at"))
      problem(422, "Choose a campaign detail to update.");
    return withWorkspace(p.workspace_id, async (db) => {
      const existing = found(
        (
          await db.query<LaunchCampaign>(
            "SELECT * FROM gtm_channel_campaigns WHERE id=$1 AND deleted_at IS NULL FOR UPDATE",
            [idOf(request)],
          )
        ).rows[0],
      );
      checkVersion(existing.updated_at, data.expected_updated_at);
      const merged = { ...existing, ...data };
      const row = found(
        (
          await db.query<LaunchCampaign>(
            `UPDATE gtm_channel_campaigns SET campaign_name=$1,budget_usd=$2,spend_usd=$3,
    clips_or_assets_shipped=$4,status=$5,metadata_json=$6,effective_cac_usd=round($3::numeric/nullif(paid_conversions,0),2)
    WHERE id=$7 RETURNING ${campaignColumns}`,
            [
              merged.campaign_name,
              merged.budget_usd,
              merged.spend_usd,
              merged.clips_or_assets_shipped,
              merged.status,
              JSON.stringify({ ...existing.metadata_json, ...data.metadata_json }),
              existing.id,
            ],
          )
        ).rows[0],
      );
      await auditIn(db, p, "update", "gtm_channel_campaign", row.id, { fields: Object.keys(data) });
      return row;
    });
  });
}
