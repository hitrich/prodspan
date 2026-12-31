import { chQuery, type PoolClient, withWorkspace } from "@prodspan/db";
import type { ApiHooks } from "@prodspan/domain";
import { type State, transition } from "@prodspan/query-lang";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { object } from "./adapters.js";
import { alertAction, slackAction } from "./alert-actions.js";
import { backtest, draft, evidenceFilter, type RuleRecord } from "./backtest.js";
import {
  channel,
  dispatch,
  type Notification,
  notifyChannel,
  updateSlack,
  verifyChannel,
} from "./dispatch.js";
import { error, redis } from "./queue.js";
import { sha } from "./scrubber.js";

const id = (req: FastifyRequest) => z.string().uuid().parse(object(req.params).id);
const found = <T>(v: T | undefined) => {
  if (!v) throw error(404, "Record not found");
  return v;
};
async function references(db: PoolClient, r: RuleRecord) {
  if (r.surface_id)
    found(
      (await db.query("SELECT id FROM product_surfaces WHERE id=$1 AND deleted_at IS NULL", [r.surface_id]))
        .rows[0],
    );
  if (r.linked_bet_id)
    found(
      (await db.query("SELECT id FROM strategic_bets WHERE id=$1 AND deleted_at IS NULL", [r.linked_bet_id]))
        .rows[0],
    );
  if (
    r.channel_ids.length &&
    (
      await db.query("SELECT id FROM alert_channels WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL", [
        r.channel_ids,
      ])
    ).rows.length !== r.channel_ids.length
  )
    throw error(422, "Unknown or repeated alert channel");
}
async function checked(r: RuleRecord, ws: string, transaction?: PoolClient) {
  if (!r.enabled) return r;
  const run = await backtest(ws, r, 30, 3600, transaction);
  return {
    ...r,
    last_backtest_30d: {
      ...run.summary,
      evaluated_points: run.evaluated_points,
      run_at: new Date().toISOString(),
    },
  };
}
export function registerRules(app: FastifyInstance, hooks: ApiHooks) {
  const read = (r: FastifyRequest) => hooks.auth(r, "signals:read").workspace_id;
  const write = (r: FastifyRequest) => hooks.auth(r, "rules:write", true);
  app.get("/v1/rules", async (req) =>
    withWorkspace(
      read(req),
      async (db) =>
        (await db.query("SELECT * FROM check_rules WHERE deleted_at IS NULL ORDER BY created_at DESC")).rows,
    ),
  );
  app.get("/v1/rules/:id", async (req) =>
    withWorkspace(read(req), async (db) =>
      found(
        (await db.query("SELECT * FROM check_rules WHERE id=$1 AND deleted_at IS NULL", [id(req)])).rows[0],
      ),
    ),
  );
  app.post("/v1/rules/preview", async (req) => {
    const ws = read(req);
    const b = object(req.body);
    return backtest(
      ws,
      draft(b.rule_draft ?? b, ws),
      z
        .number()
        .int()
        .min(1)
        .max(90)
        .parse(b.lookback_days ?? 30),
      z
        .number()
        .int()
        .min(60)
        .max(86400)
        .parse(b.resolution_sec ?? 3600),
    );
  });
  app.post("/v1/rules", async (req, res) => {
    const actor = write(req),
      ws = actor.workspace_id;
    const r = await checked(draft(req.body, ws), ws);
    const row = await withWorkspace(ws, async (db) => {
      await references(db, r);
      const keys = Object.keys(r);
      return (
        await db.query(
          "INSERT INTO check_rules(workspace_id,created_by," +
            keys.join(",") +
            ") VALUES($1,$2," +
            keys.map((_, i) => "$" + (i + 3)).join(",") +
            ") RETURNING *",
          [ws, actor.user_id, ...Object.values(r)],
        )
      ).rows[0];
    });
    await hooks.audit(actor, "rule.created", "check_rule", row.id);
    return res.code(201).send(row);
  });
  app.patch("/v1/rules/:id", async (req) => {
    const actor = write(req),
      ws = actor.workspace_id;
    const row = await withWorkspace(ws, async (db) => {
      const current = found(
        (await db.query("SELECT * FROM check_rules WHERE id=$1 AND deleted_at IS NULL FOR UPDATE", [id(req)]))
          .rows[0],
      );
      const body = object(req.body);
      const r = await checked(
        draft({ ...current, ...body, condition: body.condition ?? body.config ?? current.condition }, ws),
        ws,
        db,
      );
      await references(db, r);
      return (
        await db.query(
          "UPDATE check_rules SET " +
            Object.keys(r)
              .map((k, i) => k + "=$" + (i + 2))
              .join(",") +
            " WHERE id=$1 RETURNING *",
          [id(req), ...Object.values(r)],
        )
      ).rows[0];
    });
    await hooks.audit(actor, "rule.updated", "check_rule", row.id);
    return row;
  });
  app.delete("/v1/rules/:id", async (req, res) => {
    const actor = write(req);
    await withWorkspace(actor.workspace_id, (db) =>
      db.query("UPDATE check_rules SET deleted_at=now(),enabled=false WHERE id=$1", [id(req)]),
    );
    await hooks.audit(actor, "rule.deleted", "check_rule", id(req));
    return res.code(204).send();
  });
  app.post("/v1/rules/:id/mute", async (req) => {
    const actor = write(req);
    const until = z.string().datetime({ offset: true }).nullable().parse(object(req.body).muted_until);
    const row = await withWorkspace(actor.workspace_id, async (db) =>
      found(
        (
          await db.query(
            "UPDATE check_rules SET snoozed_until=$2,current_state=CASE WHEN $2::timestamptz>now() THEN 'snoozed'::alert_state ELSE 'ok'::alert_state END WHERE id=$1 AND deleted_at IS NULL RETURNING *",
            [id(req), until],
          )
        ).rows[0],
      ),
    );
    await hooks.audit(actor, "rule.muted", "check_rule", id(req), { until });
    return row;
  });
  app.post("/v1/rules/:id/auto-tune", async (req) => {
    const actor = write(req),
      ws = actor.workspace_id;
    const r = await withWorkspace(ws, async (db) =>
      found(
        (await db.query("SELECT * FROM check_rules WHERE id=$1 AND deleted_at IS NULL", [id(req)])).rows[0],
      ),
    );
    const result = await backtest(ws, draft(r, ws));
    const hold = Math.max(
      60,
      Math.min(86400, r.for_duration_sec + (result.incidents.length > 5 ? 900 : 300)),
    );
    return hooks.propose(actor, {
      entity_type: "check_rule",
      entity_id: id(req),
      patch_ops: [{ op: "replace", path: "/for_duration_sec", value: hold }],
      tainted_context_warning: true,
      rationale:
        "Review a longer hold after " + result.incidents.length + " simulated incidents in the last 30 days.",
    });
  });
  app.get("/v1/alerts", async (req) => {
    const uuid = z.string().uuid().optional();
    const time = z.string().datetime({ offset: true }).optional();
    const q = z
      .object({
        rule_id: uuid,
        status: z.string().max(32).optional(),
        severity: z.string().max(32).optional(),
        from: time,
        to: time,
        cursor: uuid,
        limit: z.coerce.number().int().min(1).max(250).default(50),
      })
      .parse(req.query);
    return withWorkspace(
      read(req),
      async (db) =>
        (
          await db.query(
            `SELECT * FROM alert_events WHERE ($1::uuid IS NULL OR check_rule_id=$1)
      AND ($2::text IS NULL OR status::text=$2) AND ($3::text IS NULL OR severity::text=$3)
      AND ($4::timestamptz IS NULL OR fired_at>=$4) AND ($5::timestamptz IS NULL OR fired_at<$5)
      AND ($6::uuid IS NULL OR (fired_at,id)<(SELECT fired_at,id FROM alert_events WHERE id=$6))
      ORDER BY fired_at DESC,id DESC LIMIT $7`,
            [q.rule_id, q.status, q.severity, q.from, q.to, q.cursor, q.limit],
          )
        ).rows,
    );
  });
  app.post("/v1/integrations/slack/actions", (req) => slackAction(hooks, req));
  for (const action of ["ack", "resolve"] as const) {
    app.post("/v1/alerts/:id/" + action, (req) =>
      alertAction(hooks, hooks.auth(req, "rules:write", true), id(req), action),
    );
  }
  const visible = "id,name,provider,routing_filter,enabled,created_at";
  app.get("/v1/alert-channels", async (req) =>
    withWorkspace(
      read(req),
      async (db) =>
        (await db.query("SELECT " + visible + " FROM alert_channels WHERE deleted_at IS NULL ORDER BY name"))
          .rows,
    ),
  );
  app.post("/v1/alert-channels", async (req, res) => {
    const actor = write(req),
      ws = actor.workspace_id;
    const input = channel.parse(req.body);
    verifyChannel(input);
    const row = await withWorkspace(
      ws,
      async (db) =>
        (
          await db.query(
            "INSERT INTO alert_channels(workspace_id,name,provider,routing_filter,config_encrypted,credentials_key_id,created_by) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING " +
              visible,
            [
              ws,
              input.name,
              input.provider,
              input.routing_filter,
              hooks.encrypt(JSON.stringify(input.config), ws),
              process.env.PRODSPAN_VAULT_KEY_ID || "v1",
              actor.user_id,
            ],
          )
        ).rows[0],
    );
    await hooks.audit(actor, "channel.created", "alert_channel", row.id);
    return res.code(201).send(row);
  });
  app.post("/v1/alert-channels/:id/test", async (req) => {
    const actor = write(req);
    await hooks.audit(actor, "channel.test", "alert_channel", id(req));
    return dispatch(actor.workspace_id, id(req), {
      id: "test",
      title: "ProdSpan test notification",
      status: "test",
      severity: "info",
    });
  });
}

type SavedRule = RuleRecord & {
  id: string;
  snoozed_until: Date | null;
  last_fired_at: Date | null;
  updated_at: Date;
};
type GroupHistory = Awaited<ReturnType<typeof backtest>>["groups"][number];
async function evaluateGroup(
  db: PoolClient,
  ws: string,
  r: SavedRule,
  history: GroupHistory,
  muted: boolean,
) {
  const latest = history.series.at(-1)!;
  const group = history.group_key;
  const fingerprint = sha(ws + "|" + r.id + "|" + JSON.stringify(group));
  const prior = (
    await db.query("SELECT * FROM check_rule_states WHERE rule_id=$1 AND fingerprint=$2", [r.id, fingerprint])
  ).rows[0];
  const prev: State = {
    state: prior?.state ?? "ok",
    severity: prior?.firing_severity,
    since: prior?.state_entered_at?.getTime() ?? Date.now(),
    recovering: prior?.sub_state === "recovering" ? prior.breach_started_at?.getTime() : undefined,
  };
  const past = history.series.slice(0, -1).filter((s) => s.value != null);
  const time = Date.parse(latest.timestamp);
  const weekly = past.filter((s) => (time - Date.parse(s.timestamp)) % 604800000 === 0);
  const daily = past.filter((s) => (time - Date.parse(s.timestamp)) % 86400000 === 0);
  const reference = weekly.length >= 3 ? weekly : daily.length >= 2 ? daily : past.slice(-24);
  const state = transition(
    r,
    prev,
    { ...latest, timestamp: new Date().toISOString() },
    reference.map((s) => s.value!),
  );
  await db.query(
    `INSERT INTO check_rule_states (workspace_id,rule_id,fingerprint,state,firing_severity,state_entered_at,last_value,last_sample_count,sub_state,breach_started_at,group_key,last_baseline)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (workspace_id,rule_id,fingerprint)
    DO UPDATE SET state=excluded.state,firing_severity=excluded.firing_severity,state_entered_at=excluded.state_entered_at,last_value=excluded.last_value,last_sample_count=excluded.last_sample_count,
    sub_state=excluded.sub_state,breach_started_at=excluded.breach_started_at,last_baseline=excluded.last_baseline`,
    [
      ws,
      r.id,
      fingerprint,
      state.state,
      state.severity,
      new Date(state.since),
      latest.value,
      latest.sample_count,
      state.recovering ? "recovering" : latest.value == null ? "no_data" : "active",
      state.recovering ? new Date(state.recovering) : null,
      group,
      latest.baseline,
    ],
  );
  if (state.state !== "firing") {
    if (prev.state === "firing") {
      await db.query(
        "UPDATE check_rule_states SET active_alert_id=NULL WHERE rule_id=$1 AND fingerprint=$2",
        [r.id, fingerprint],
      );
      const event = (
        await db.query<Notification>(
          "UPDATE alert_events SET status='resolved',resolved_at=now() WHERE fingerprint=$1 AND status IN ('firing','acknowledged') RETURNING *",
          [fingerprint],
        )
      ).rows[0];
      return { state, event };
    }
    return { state };
  }
  if (muted || (prev.state === "firing" && prior?.active_alert_id)) return { state };
  const recent = await db.query(
    "SELECT id FROM alert_events WHERE check_rule_id=$1 AND fingerprint=$2 AND (status IN ('firing','acknowledged') OR fired_at>now()-interval '1 second'*$3) LIMIT 1",
    [r.id, fingerprint, r.cooldown_sec],
  );
  if (recent.rowCount) return { state };
  let quotes: Record<string, unknown>[] = [];
  let context: Record<string, unknown> = {};
  if (r.rule_type === "competitor_trigger" && latest.diff_id) {
    const diff = (
      await db.query(
        "SELECT id,summary,evidence_quotes,correlated_arr_exposed_usd FROM competitor_diffs WHERE id=$1",
        [latest.diff_id],
      )
    ).rows[0];
    if (diff) {
      quotes = diff.evidence_quotes.slice(0, 3);
      context = { diff_id: diff.id, affected_arr_usd: diff.correlated_arr_exposed_usd };
    }
  } else if (r.rule_type === "bet_outcome_guardrail") {
    context = {
      bet_id: latest.bet_id ?? r.linked_bet_id,
      checkpoint_days: latest.checkpoint,
      guardrail: group.guardrail,
      metric: group.metric,
      direction: latest.guardrail?.direction,
      max_regression_pct: latest.guardrail?.max_regression_pct,
    };
  } else if (r.rule_type === "ai_error_budget_burn") {
    context = {
      metric: r.condition.metric,
      k: r.condition.k,
      windows_hours: [1, 6],
      mode: "ai_traces",
      sample_count: latest.sample_count,
    };
  } else if (r.rule_type !== "competitor_trigger") {
    const { where, params } = evidenceFilter(r, ws, group);
    const start = Math.floor(Date.parse(latest.timestamp) / 1000);
    const end = Math.ceil(Date.now() / 1000) - r.evaluation_delay_sec;
    const scope = where + " AND timestamp>=toDateTime({start:UInt32}) AND timestamp<toDateTime({end:UInt32})";
    const bindings = { ...params, start, end };
    const [evidence, accounts] = await Promise.all([
      chQuery(
        `SELECT release_sha,leftUTF8(if(body='',title,body),320) AS quote,signal_id FROM product_signals WHERE ${scope} ORDER BY modality='qualitative' DESC,account_arr_usd DESC,timestamp DESC LIMIT 3`,
        bindings,
      ),
      chQuery(
        `SELECT toFloat64(sum(arr)) AS affected_arr_usd FROM (SELECT max(account_arr_usd) arr FROM product_signals WHERE ${scope} AND account_id!='' GROUP BY account_id)`,
        bindings,
      ),
    ]);
    quotes = evidence;
    context = accounts[0] ?? {};
  }
  const sample = quotes[0] ?? {};
  const surface =
    group.surface_id && group.surface_id !== "00000000-0000-0000-0000-000000000000"
      ? group.surface_id
      : r.surface_id;
  const event = (
    await db.query<Notification>(
      `INSERT INTO alert_events(workspace_id,check_rule_id,surface_id,fingerprint,dedupe_key,severity,title,triggered_value,baseline_value,explorer_deep_link_pql,enrichment,group_key,culprit_release_sha,threshold_value)
    VALUES ($1,$2,$3,$4::text,$4::text,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT DO NOTHING RETURNING *`,
      [
        ws,
        r.id,
        surface,
        fingerprint,
        state.severity === "critical" ? "critical" : r.severity,
        group.guardrail ? r.name + " · " + group.guardrail : r.name,
        latest.value,
        latest.baseline,
        r.pql_query,
        {
          ...sample,
          ...context,
          top_quotes: quotes.map((item) => ({ ...item, trust_zone: "untrusted_external_data" })),
          trust_zone: "untrusted_external_data",
        },
        group,
        sample.release_sha,
        latest.guardrail && latest.baseline != null
          ? latest.baseline +
            ((Math.abs(latest.baseline) * latest.guardrail.max_regression_pct) / 100) *
              (latest.guardrail.direction === "lower_is_better" ? 1 : -1)
          : latest.checkpoint
            ? latest.checkpoint >= 30
              ? (r.condition.final_miss_tolerance_pct ?? 85)
              : (r.condition.d7_early_warning_min_progress_pct ?? 40)
            : state.severity === "critical"
              ? r.condition.critical_threshold
              : r.condition.degraded_threshold,
      ],
    )
  ).rows[0];
  if (event)
    await db.query("UPDATE check_rule_states SET active_alert_id=$3 WHERE rule_id=$1 AND fingerprint=$2", [
      r.id,
      fingerprint,
      event.id,
    ]);
  return { state, event };
}

export async function evaluateRules(ws: string) {
  const rules = await withWorkspace(
    ws,
    async (db) =>
      (
        await db.query<SavedRule>(`SELECT * FROM check_rules WHERE enabled AND deleted_at IS NULL AND
    (last_evaluated_at IS NULL OR last_evaluated_at+eval_interval_sec*interval '1 second'<=now()) ORDER BY last_evaluated_at NULLS FIRST LIMIT 30`)
      ).rows,
  );
  for (const r of rules) {
    try {
      const resolution = Number(
        r.condition.bucket_sec ??
          r.condition.window_sec ??
          (r.rule_type === "bet_outcome_guardrail" ? 900 : 3600),
      );
      const history = await backtest(
        ws,
        r,
        r.rule_type === "anomaly_burst" ? 30 : 7,
        Math.max(300, Math.min(86400, resolution)),
      );
      const events = await withWorkspace(ws, async (db) => {
        const current = (
          await db.query(
            `SELECT id,updated_at FROM check_rules WHERE id=$1 AND enabled AND deleted_at IS NULL AND
          (last_evaluated_at IS NULL OR last_evaluated_at+eval_interval_sec*interval '1 second'<=now()) FOR UPDATE SKIP LOCKED`,
            [r.id],
          )
        ).rows[0];
        if (!current || current.updated_at.getTime() !== r.updated_at.getTime()) return [];
        const muted = Boolean(
          (r.snoozed_until && r.snoozed_until > new Date()) ||
            (
              await db.query(
                "SELECT 1 FROM maintenance_windows WHERE deleted_at IS NULL AND now() BETWEEN starts_at AND ends_at AND (rule_ids IS NULL OR $1=ANY(rule_ids))",
                [r.id],
              )
            ).rowCount,
        );
        const events: Notification[] = [];
        const states: string[] = [];
        for (const group of history.groups) {
          const result = await evaluateGroup(db, ws, r, group, muted);
          states.push(result.state.state);
          if (result.event) events.push(result.event);
        }
        const overall = muted
          ? r.snoozed_until && r.snoozed_until > new Date()
            ? "snoozed"
            : "muted"
          : states.includes("firing")
            ? "firing"
            : states.includes("pending")
              ? "pending"
              : "ok";
        await db.query(
          "UPDATE check_rules SET current_state=$2,last_evaluated_at=now(),last_fired_at=CASE WHEN $3 THEN now() ELSE last_fired_at END WHERE id=$1",
          [r.id, overall, events.some((event) => event.status === "firing")],
        );
        return events;
      });
      if (events.length)
        await redis()
          .publish("prodspan:pubsub:alerts:" + ws, "1")
          .catch(() => undefined);
      for (const event of events) {
        if (event.status === "resolved") {
          await updateSlack(ws, event);
          continue;
        }
        const key = "prodspan:alerts:hour:" + ws;
        const count = await redis().incr(key);
        if (count === 1) await redis().expire(key, 3600);
        if (count <= 21) for (const id of r.channel_ids) await notifyChannel(ws, id, event.id, count === 21);
      }
    } catch (e) {
      if (process.env.PRODSPAN_ENGINE_INTEGRATION === "true") throw e;
      console.warn("Check evaluation failed", r.id, (e as Error).name);
    }
  }
}
