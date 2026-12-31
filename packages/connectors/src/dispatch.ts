import { createHmac } from "node:crypto";
import { withWorkspace } from "@prodspan/db";
import { decrypt } from "@prodspan/security";
import { publicUrl, safeRequest } from "@prodspan/security/ssrf";
import { Queue, UnrecoverableError, Worker } from "bullmq";
import { z } from "zod";
import { object } from "./adapters.js";
import { error, prefix, redisConfig } from "./queue.js";
export const channel = z.object({
  name: z.string().trim().min(1).max(120),
  provider: z.enum(["slack", "linear", "github", "webhook"]),
  config: z.object({
    url: z.string().url().optional(),
    token: z.string().max(4096).optional(),
    secret: z.string().min(16).optional(),
    repo: z
      .string()
      .regex(/^[\w.-]+\/[\w.-]+$/)
      .optional(),
    team_id: z.string().uuid().optional(),
    channel: z.string().max(80).optional(),
    signing_secret: z.string().min(16).max(512).optional(),
    slack_team_id: z
      .string()
      .regex(/^T[A-Z0-9]+$/)
      .optional(),
    actors: z.record(z.string().regex(/^[UW][A-Z0-9]+$/), z.string().uuid()).optional(),
  }),
  routing_filter: z
    .object({
      surface_ids: z.array(z.string().uuid()).optional(),
      severities: z.array(z.string()).optional(),
    })
    .default({}),
});
export function verifyChannel({ provider, config: c }: z.infer<typeof channel>) {
  if (
    provider === "slack" &&
    (c.signing_secret || c.slack_team_id || c.actors) &&
    (!c.signing_secret ||
      !c.slack_team_id ||
      !c.actors ||
      !Object.keys(c.actors).length ||
      !c.channel ||
      c.url)
  )
    throw error(422, "Interactive Slack requires a bot, channel, signing secret, team and actor mappings");
  if (provider === "webhook" || (provider === "slack" && c.url)) {
    if (
      !c.url ||
      publicUrl(c.url).protocol !== "https:" ||
      (provider === "slack" && new URL(c.url).hostname !== "hooks.slack.com") ||
      (provider === "webhook" && !c.secret)
    )
      throw error(422, "A secure destination and signing credentials are required");
  } else if (
    !c.token ||
    (provider === "linear" && !c.team_id) ||
    (provider === "github" && !c.repo) ||
    (provider === "slack" && !c.channel)
  )
    throw error(422, "Incomplete channel credentials");
}
export type Notification = {
  id: string;
  title: string;
  severity: string;
  status: string;
  surface_id?: string;
  explorer_deep_link_pql?: string;
  enrichment?: Record<string, unknown>;
  external_refs?: Record<string, unknown>;
};
export function slackMessage(ws: string, channelId: string, event: Notification, interactive: boolean) {
  const url = new URL("/rules", process.env.PRODSPAN_ORIGIN?.split(",")[0] || "http://localhost:3000");
  url.searchParams.set("drawer", "alert:" + event.id);
  const title = "[" + event.status.toUpperCase() + "] " + event.title;
  const description = [
    title.slice(0, 500),
    "Release " + String(event.enrichment?.release_sha || "unattributed").slice(0, 100),
    String(event.enrichment?.quote ?? "").slice(0, 500),
    url.href,
  ].join("\n");
  const blocks: object[] = [{ type: "section", text: { type: "plain_text", text: description } }];
  if (event.status === "briefing") {
    blocks.length = 0;
    blocks.push({ type: "header", text: { type: "plain_text", text: event.title.slice(0, 150) } });
    const cards = event.enrichment?.sections;
    if (Array.isArray(cards))
      for (const card of cards.slice(0, 8)) {
        const { title, items } = object(card);
        if (!Array.isArray(items) || !items.length) continue;
        const text =
          String(title) +
          "\n" +
          items
            .slice(0, 5)
            .map((item) => "• " + String(object(item).text ?? "").slice(0, 400))
            .join("\n");
        blocks.push({ type: "section", text: { type: "plain_text", text: text.slice(0, 2900) } });
      }
    blocks.push({
      type: "context",
      elements: [{ type: "mrkdwn", text: "<" + event.enrichment?.url + "|Open briefing>" }],
    });
  }
  if (interactive && ["firing", "acknowledged"].includes(event.status)) {
    const value = JSON.stringify({ workspace: ws, channel: channelId, alert: event.id });
    const button = (action_id: string, text: string) => ({
      type: "button",
      text: { type: "plain_text", text },
      action_id,
      value,
    });
    blocks.push({
      type: "actions",
      elements: [
        ...(event.status === "firing" ? [button("ack_alert", "Acknowledge")] : []),
        button("snooze_rule_24h", "Snooze 24h"),
        button("resolve_alert", "Resolve"),
      ],
    });
  }
  return {
    text: title.replaceAll("@", "＠").replace(/[<>]/g, ""),
    mrkdwn: false,
    unfurl_links: false,
    unfurl_media: false,
    blocks,
  };
}

const slackRef = z.object({
  provider: z.literal("slack"),
  channel: z.string().min(1),
  ts: z.string().regex(/^\d+\.\d+$/),
});
export function slackDelivery(
  ws: string,
  id: string,
  event: Notification,
  config: z.infer<typeof channel>["config"],
  editing = false,
) {
  const message = { channel: config.channel, ...slackMessage(ws, id, event, Boolean(config.signing_secret)) };
  if (!editing) return { target: config.url ?? "https://slack.com/api/chat.postMessage", payload: message };
  const ref = slackRef.safeParse(event.external_refs?.[id]);
  if (!ref.success || config.url || !config.token || config.channel !== ref.data.channel) return;
  return { target: "https://slack.com/api/chat.update", payload: { ...message, ts: ref.data.ts } };
}
export async function dispatch(ws: string, id: string, event: Notification, editing = false) {
  const row = await withWorkspace(
    ws,
    async (db) =>
      (await db.query("SELECT * FROM alert_channels WHERE id=$1 AND deleted_at IS NULL AND enabled", [id]))
        .rows[0],
  );
  if (!row) throw error(404, "Unknown channel");
  const settings = channel.parse({ ...row, config: JSON.parse(decrypt(row.config_encrypted, ws)) });
  const { provider, config: c, routing_filter: f } = settings;
  if (editing && provider !== "slack") return { skipped: true };
  if (
    event.status === "briefing" &&
    (!["slack", "webhook"].includes(provider) || f.severities?.length || f.surface_ids?.length)
  )
    return { skipped: true };
  if (
    event.status !== "test" &&
    ((f.severities?.length && !f.severities.includes(event.severity)) ||
      (f.surface_ids?.length && !f.surface_ids.includes(event.surface_id ?? "")))
  )
    return { skipped: true };
  verifyChannel(settings);
  const url = new URL("/rules", process.env.PRODSPAN_ORIGIN?.split(",")[0] || "http://localhost:3000");
  url.searchParams.set("drawer", "alert:" + event.id);
  const quote = String(event.enrichment?.quote ?? "").slice(0, 500);
  const title = "[" + event.status.toUpperCase() + "] " + event.title;
  const description = [
    title,
    "Release " + String(event.enrichment?.release_sha || "unattributed"),
    quote,
    url.href,
  ].join("\n");
  let target = c.url ?? "";
  let payload: unknown = event;
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "user-agent": "ProdSpan/1.0",
  };
  switch (provider) {
    case "slack": {
      const delivery = slackDelivery(ws, id, event, c, editing);
      if (!delivery) return { skipped: true };
      target = delivery.target;
      payload = delivery.payload;
      if (!c.url) headers.authorization = "Bearer " + c.token;
      break;
    }
    case "github":
      target = "https://api.github.com/repos/" + c.repo + "/issues";
      headers.authorization = "Bearer " + c.token;
      payload = { title, body: description.replaceAll("@", "＠").replace(/[!<>\[\]]/g, "") };
      break;
    case "linear":
      target = "https://api.linear.app/graphql";
      headers.authorization = c.token!.startsWith("lin_api_") ? c.token! : "Bearer " + c.token;
      payload = {
        query:
          "mutation Alert($input: IssueCreateInput!) { issueCreate(input: $input) { success issue { id url } } }",
        variables: { input: { title, description, teamId: c.team_id } },
      };
      break;
    case "webhook": {
      headers["x-prodspan-event-id"] = event.id;
      const time = String(Math.floor(Date.now() / 1000));
      headers["x-prodspan-timestamp"] = time;
      headers["x-prodspan-signature"] =
        "sha256=" +
        createHmac("sha256", c.secret!)
          .update(time + "." + JSON.stringify(payload))
          .digest("hex");
      break;
    }
  }
  const start = Date.now();
  const res = await safeRequest(target, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
    timeoutMs: 10000,
    maxBytes: 524288,
  });
  let body: Record<string, unknown> = {};
  try {
    body = object(JSON.parse(res.body.toString()));
  } catch {
    /* Slack incoming webhooks reply with plain text. */
  }
  const linear = object(object(body.data).issueCreate);
  if (
    res.status >= 300 ||
    body.ok === false ||
    body.errors ||
    (provider === "linear" && !linear.success) ||
    (provider === "slack" && !c.url && body.ok !== true)
  )
    throw error(
      res.status === 429 ? 429 : res.status >= 500 ? 502 : 422,
      "Channel rejected delivery (" + res.status + ")",
    );
  const refs =
    provider === "slack"
      ? { channel: body.channel, ts: body.ts }
      : provider === "github"
        ? { issue_number: body.number, url: body.html_url }
        : provider === "linear"
          ? { issue_id: object(linear.issue).id, url: object(linear.issue).url }
          : {};
  return { provider, status: res.status, latency_ms: Date.now() - start, ...refs };
}

type Delivery = {
  workspace: string;
  channelId: string;
  alertId: string;
  storm: boolean;
  briefing?: boolean;
  editStatus?: string;
};
const notificationQueue = "alert-deliveries";
let outbox: Queue<Delivery> | undefined;
export async function notifyBriefing(workspace: string, channelId: string, threadId: string): Promise<void> {
  return notifyChannel(workspace, channelId, threadId, false, true);
}
// An edit job is distinct from the initial delivery. It must have a verified
// original bot delivery and must never fall back to creating a new message.
export async function updateSlack(workspace: string, event: Notification, except?: string) {
  for (const [channelId, ref] of Object.entries(event.external_refs ?? {})) {
    if (channelId === except || !slackRef.safeParse(ref).success) continue;
    await notifyChannel(workspace, channelId, event.id, false, false, event.status);
  }
}
export async function notifyChannel(
  workspace: string,
  channelId: string,
  alertId: string,
  storm = false,
  briefing = false,
  editStatus?: string,
) {
  outbox ??= new Queue<Delivery>(notificationQueue, { prefix, connection: redisConfig() });
  await outbox.add(
    "notify",
    { workspace, channelId, alertId, storm, briefing, editStatus },
    {
      jobId: channelId + "-" + alertId + (editStatus ? "-" + editStatus : ""),
      attempts: 4,
      backoff: { type: "exponential", delay: 5000 },
      removeOnComplete: { age: 86400, count: 1000 },
      removeOnFail: { age: 604800, count: 250 },
    },
  );
}
export async function closeNotifications() {
  await outbox?.close();
  outbox = undefined;
}
export function notificationWorker() {
  const worker = new Worker<Delivery>(
    notificationQueue,
    async (job) => {
      const { workspace: ws, channelId, alertId, storm } = job.data;
      if (job.data.briefing) {
        const thread = await withWorkspace(
          ws,
          async (db) =>
            (
              await db.query(
                `SELECT t.title,t.briefing_cadence,m.structured_cards FROM expert_threads t
          JOIN expert_messages m ON m.thread_id=t.id AND m.sequence_num=1
          JOIN workspaces w ON t.workspace_id=w.id AND w.deleted_at IS NULL
          WHERE t.id=$1 AND t.is_briefing AND t.deleted_at IS NULL
          AND t.context_snapshot->>'channel_id'=$2 AND w.settings->'briefing_schedule'->>'channel_id'=$2`,
                [alertId, channelId],
              )
            ).rows[0],
        );
        if (!thread) return;
        const url = new URL(
          "/briefing",
          process.env.PRODSPAN_ORIGIN?.split(",")[0] || "http://localhost:3000",
        );
        url.searchParams.set("cadence", thread.briefing_cadence);
        url.searchParams.set("thread_id", alertId);
        await dispatch(ws, channelId, {
          id: alertId,
          title: thread.title,
          status: "briefing",
          severity: "info",
          enrichment: { url: url.href, sections: thread.structured_cards },
        });
        return;
      }
      const editStatus = job.data.editStatus;
      const alert = await withWorkspace(
        ws,
        async (db) =>
          (
            await db.query<Notification>(
              editStatus
                ? "SELECT * FROM alert_events WHERE id=$1 AND external_refs ? $2 AND status=$3"
                : "SELECT * FROM alert_events WHERE id=$1 AND status='firing' AND NOT (external_refs ? $2)",
              editStatus ? [alertId, channelId, editStatus] : [alertId, channelId],
            )
          ).rows[0],
      );
      if (!alert) return;
      try {
        const result = await dispatch(
          ws,
          channelId,
          storm ? { ...alert, title: "Alert storm. Review other active incidents in ProdSpan." } : alert,
          !!editStatus,
        );
        if (editStatus) {
          // A later transition may have overtaken an in-flight edit. Reconcile
          // against the committed state on the same channel and timestamp.
          const latest = await withWorkspace(
            ws,
            async (db) =>
              (
                await db.query<Notification>("SELECT * FROM alert_events WHERE id=$1 AND status<>$2", [
                  alertId,
                  editStatus,
                ])
              ).rows[0],
          );
          if (latest) await dispatch(ws, channelId, latest, true);
          return;
        }
        const saved = await withWorkspace(
          ws,
          async (db) =>
            (
              await db.query<Notification>(
                "UPDATE alert_events SET external_refs=external_refs||jsonb_build_object($2::text,$3::jsonb) WHERE id=$1 RETURNING *",
                [alertId, channelId, result],
              )
            ).rows[0],
        );
        if (saved && saved.status !== alert.status) await updateSlack(ws, saved);
      } catch (e) {
        if ([400, 403, 404, 422].includes(Number((e as { statusCode?: number }).statusCode)))
          throw new UnrecoverableError("Channel configuration rejected");
        throw new Error("Delivery unavailable");
      }
    },
    { prefix, connection: redisConfig(), concurrency: 2 },
  );
  worker.on("error", (e) => console.warn("Notification queue unavailable", e.name));
  return worker;
}
