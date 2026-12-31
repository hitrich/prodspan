import { type PoolClient, withWorkspace } from "@prodspan/db";
import type { ApiHooks, Principal } from "@prodspan/domain";
import type { FastifyRequest } from "fastify";
import { z } from "zod";
import { object, verifySignature } from "./adapters.js";
import { channel, slackMessage, updateSlack } from "./dispatch.js";
import { error, redis } from "./queue.js";

type Action = "ack" | "resolve" | "snooze";
const callbacks = z.object({
  type: z.literal("block_actions"),
  team: z.object({ id: z.string() }),
  channel: z.object({ id: z.string() }),
  message: z.object({ ts: z.string() }),
  user: z.object({ id: z.string() }),
  actions: z
    .array(
      z.object({
        action_id: z.enum([
          "prod0_ack_alert",
          "ack_alert",
          "prod0_snooze_24h",
          "snooze_rule_24h",
          "resolve_alert",
        ]),
        value: z.string().max(512),
      }),
    )
    .length(1),
});
const reference = z.object({
  workspace: z.string().uuid(),
  channel: z.string().uuid(),
  alert: z.string().uuid(),
});
const parse = (input: unknown) => {
  try {
    return JSON.parse(z.string().max(65536).parse(input));
  } catch {
    throw error(400, "Invalid Slack action");
  }
};
async function update(
  db: PoolClient,
  actor: Principal,
  id: string,
  action: Action,
  delivery?: { channel: string; ts: string; channelId: string },
) {
  // Match evaluator lock order so simultaneous automatic recovery cannot race a human action.
  const rule = (
    await db.query(
      "SELECT id FROM check_rules WHERE id=(SELECT check_rule_id FROM alert_events WHERE id=$1) AND deleted_at IS NULL FOR UPDATE",
      [id],
    )
  ).rows[0];
  if (!rule) throw error(404, "Alert not found");
  const event = (await db.query("SELECT * FROM alert_events WHERE id=$1 FOR UPDATE", [id])).rows[0];
  if (delivery) {
    const ref = event.external_refs[delivery.channelId];
    if (!ref || ref.channel !== delivery.channel || ref.ts !== delivery.ts)
      throw error(403, "Unrecognized delivery");
  }
  if (
    event.status === "resolved" ||
    (event.status === "acknowledged" && action === "ack") ||
    (event.status === "snoozed" && action === "snooze")
  )
    return { row: event, changed: false };
  if (action === "snooze") {
    await db.query(
      "INSERT INTO maintenance_windows(workspace_id,name,rule_ids,starts_at,ends_at,created_by) VALUES ($1,'Snoozed from Slack',ARRAY[$2::uuid],now(),now()+interval '24 hours',$3)",
      [actor.workspace_id, rule.id, actor.user_id],
    );
    await db.query(
      "UPDATE check_rules SET current_state='snoozed',snoozed_until=now()+interval '24 hours' WHERE id=$1",
      [rule.id],
    );
  }
  if (action !== "ack") {
    await db.query(
      "UPDATE check_rule_states SET active_alert_id=NULL,state='ok',state_entered_at=now(),sub_state=NULL,breach_started_at=NULL,firing_severity=NULL WHERE rule_id=$1 AND active_alert_id=$2",
      [rule.id, id],
    );
    if (action === "resolve")
      await db.query(
        `UPDATE check_rules SET current_state=CASE
     WHEN EXISTS (SELECT 1 FROM check_rule_states WHERE rule_id=$1 AND state='firing') THEN 'firing'::alert_state
     WHEN EXISTS (SELECT 1 FROM check_rule_states WHERE rule_id=$1 AND state='pending') THEN 'pending'::alert_state
     ELSE 'ok'::alert_state END WHERE id=$1 AND current_state='firing'`,
        [rule.id],
      );
  }
  const row = (
    await db.query(
      action === "ack"
        ? "UPDATE alert_events SET status='acknowledged',acknowledged_at=now(),acknowledged_by_user_id=$2 WHERE id=$1 AND status='firing' RETURNING *"
        : action === "resolve"
          ? "UPDATE alert_events SET status='resolved',resolved_at=now() WHERE id=$1 AND status IN ('firing','acknowledged','snoozed') RETURNING *"
          : "UPDATE alert_events SET status='snoozed' WHERE id=$1 AND status IN ('firing','acknowledged') RETURNING *",
      action === "ack" ? [id, actor.user_id] : [id],
    )
  ).rows[0];
  if (!row) throw error(409, "Alert state changed");
  return { row, changed: true };
}
async function publish(hooks: ApiHooks, actor: Principal, action: Action, id: string) {
  await hooks.audit(actor, "alert." + action, "alert_event", id);
  await redis()
    .publish("prodspan:pubsub:alerts:" + actor.workspace_id, "1")
    .catch(() => undefined);
}
export async function alertAction(hooks: ApiHooks, actor: Principal, id: string, action: Action) {
  const result = await withWorkspace(actor.workspace_id, (db) => update(db, actor, id, action));
  if (result.changed) {
    await publish(hooks, actor, action, id);
    await updateSlack(actor.workspace_id, result.row);
  }
  return result.row;
}
export async function slackAction(hooks: ApiHooks, req: FastifyRequest) {
  if (!req.rawBody || !req.headers["x-slack-signature"]) throw error(401, "Missing Slack signature");
  const raw = req.rawBody;
  const payload = callbacks.parse(parse(object(req.body).payload));
  const button = payload.actions[0]!;
  const action: Action = button.action_id.endsWith("ack_alert")
    ? "ack"
    : button.action_id === "resolve_alert"
      ? "resolve"
      : "snooze";
  const ref = reference.parse(parse(button.value));
  const result = await withWorkspace(ref.workspace, async (db) => {
    const row = (
      await db.query(
        "SELECT * FROM alert_channels WHERE id=$1 AND provider='slack' AND enabled AND deleted_at IS NULL",
        [ref.channel],
      )
    ).rows[0];
    const config =
      row &&
      channel.parse({ ...row, config: JSON.parse(hooks.decrypt(row.config_encrypted, ref.workspace)) })
        .config;
    if (!config?.signing_secret || !verifySignature("slack", req.headers, raw, config.signing_secret))
      throw error(401, "Invalid Slack signature");
    const user = config.actors?.[payload.user.id];
    if (!user || payload.team.id !== config.slack_team_id || payload.channel.id !== config.channel)
      throw error(403, "Unlinked Slack account");
    const member = (
      await db.query(
        "SELECT role FROM workspace_members WHERE workspace_id=$1 AND user_id=$2 AND deleted_at IS NULL FOR SHARE",
        [ref.workspace, user],
      )
    ).rows[0];
    if (!member || member.role === "viewer" || (member.role === "engineer" && action === "snooze"))
      throw error(403, "Insufficient workspace role");
    const actor: Principal = { workspace_id: ref.workspace, user_id: user, role: member.role };
    return {
      actor,
      ...(await update(db, actor, ref.alert, action, {
        channelId: ref.channel,
        channel: payload.channel.id,
        ts: payload.message.ts,
      })),
    };
  });
  if (result.changed) {
    await publish(hooks, result.actor, action, ref.alert);
    await updateSlack(ref.workspace, result.row, ref.channel);
  }
  return { replace_original: true, ...slackMessage(ref.workspace, ref.channel, result.row, true) };
}
