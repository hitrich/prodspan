import { withWorkspace } from "@prodspan/db";
import { decrypt } from "@prodspan/security";
import { safeRequest } from "@prodspan/security/ssrf";
import { Queue, Worker } from "bullmq";
import { normalizeWebhook, type ObjectRow, object } from "./adapters.js";
import { inspectPressure } from "./pressure.js";
import { enqueue, error, ingestQueue, prefix, redis, redisConfig } from "./queue.js";
import { sha } from "./scrubber.js";

type Task = { workspace: string; id: string; backfill: boolean };
type Config = {
  repos?: string[];
  project_id?: string;
  subdomain?: string;
  channels?: string[];
  region?: "eu" | "us";
  surface_slug?: string;
  poll_interval_sec?: number;
};
type Connector = {
  id: string;
  provider: string;
  config: Config;
  encrypted_credentials: Buffer;
  sync_cursor: { since?: string };
};
const queueName = "connector-sync";
let queue: Queue<Task> | undefined;
function sink() {
  return (queue ??= new Queue<Task>(queueName, {
    prefix,
    connection: redisConfig(),
    defaultJobOptions: {
      attempts: 4,
      backoff: { type: "exponential", delay: 10000 },
      removeOnComplete: true,
      removeOnFail: 100,
    },
  }));
}
export const closeSync = async () => {
  await queue?.close();
  queue = undefined;
};
export async function scheduleSync(workspace: string, id: string, backfill = false) {
  const result = await withWorkspace(workspace, (db) =>
    db.query(
      `SELECT id FROM connectors WHERE id=$1 AND deleted_at IS NULL AND encrypted_credentials IS NOT NULL
    AND provider IN ('linear','stripe','github','posthog','slack','intercom','zendesk') AND status IN ('active','degraded')`,
      [id],
    ),
  );
  if (!result.rowCount) throw error(422, "Activate a poll-capable connector and add API credentials");
  const job = await sink().add(
    "sync",
    { workspace, id, backfill },
    { deduplication: { id: workspace + "-" + id } },
  );
  return { job_id: job.id, status: "queued" };
}
export async function enqueueDueSync(ws: string) {
  const { level: pressure } = await inspectPressure(redis(), ingestQueue().toKey("wait"));
  if (pressure === "red" || pressure === "full") return;
  const due = await withWorkspace(
    ws,
    async (db) =>
      (
        await db.query<{
          id: string;
        }>(
          `SELECT id FROM connectors WHERE deleted_at IS NULL AND encrypted_credentials IS NOT NULL
    AND provider IN ('linear','stripe','github','posthog','slack','intercom','zendesk') AND status IN ('active','degraded')
    AND config ? 'poll_interval_sec' AND (last_synced_at IS NULL OR last_synced_at+greatest((config->>'poll_interval_sec')::int,300)*$1::int*interval '1 second'<now())
    AND NOT EXISTS (SELECT 1 FROM connector_sync_runs r WHERE r.connector_id=connectors.id AND r.started_at>now()-interval '5 minutes') LIMIT 20`,
          [pressure === "yellow" ? 2 : 1],
        )
      ).rows,
  );
  for (const c of due) await scheduleSync(ws, c.id);
}
export function syncWorker() {
  const worker = new Worker<Task>(queueName, (job) => sync(job.data), {
    prefix,
    connection: redisConfig(),
    concurrency: 2,
  });
  worker.on("error", (e) => console.warn("Connector queue unavailable", e.name));
  worker.on("failed", (job) => console.warn("Connector sync failed", job?.id));
  return worker;
}
const list = (items: unknown) => (Array.isArray(items) ? items.map(object) : []);
export async function* pages(
  provider: string,
  c: Config,
  token: string,
  since: string,
  request = safeRequest,
) {
  // Fixed vendor origins keep OAuth tokens separate from user-entered monitor URLs.
  const headers: Record<string, string> = {
    authorization: "Bearer " + token,
    "user-agent": "ProdSpan/1.0",
    accept: "application/json",
  };
  async function query(url: string, body?: object) {
    const res = await request(url, {
      method: body ? "POST" : "GET",
      headers: body ? { ...headers, "content-type": "application/json" } : headers,
      body: body ? JSON.stringify(body) : undefined,
      timeoutMs: 15000,
      maxBytes: 5242880,
    });
    if (res.status !== 200) throw new Error("Provider returned " + res.status);
    const data = JSON.parse(res.body.toString());
    if (data.errors || data.ok === false) throw new Error("Provider denied operation");
    return data;
  }
  const start = Date.parse(since);
  const required = (v: unknown) => {
    if (!v) throw new Error("Missing connector configuration");
  };
  switch (provider) {
    case "zendesk": {
      // Only a single validated tenant label may be supplied. Never send credentials
      // to arbitrary next_page or after_url destinations in an external response.
      if (!c.subdomain || !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(c.subdomain))
        throw new Error("Invalid Zendesk subdomain");
      const origin = "https://" + c.subdomain + ".zendesk.com";
      let cursor = "";
      for (let n = 0; n < 50; n++) {
        const params = new URLSearchParams(
          cursor ? { cursor } : { start_time: String(Math.floor(start / 1000)) },
        );
        const result = await query(origin + "/api/v2/incremental/tickets/cursor.json?" + params);
        yield list(result.tickets).map((ticket) => ({
          ...ticket,
          timestamp: ticket.updated_at,
          url: origin + "/agent/tickets/" + encodeURIComponent(String(ticket.id)),
        }));
        if (result.end_of_stream === true) return;
        if (!result.after_cursor || result.after_cursor === cursor) throw new Error("Invalid Zendesk cursor");
        cursor = String(result.after_cursor);
      }
      break;
    }
    case "github":
      required(c.repos?.length);
      for (const repo of c.repos ?? []) {
        for (let page = 1; page <= 50; page++) {
          const result = list(
            await query(
              "https://api.github.com/repos/" +
                repo +
                "/issues?state=all&sort=updated&direction=asc&since=" +
                encodeURIComponent(since) +
                "&per_page=100&page=" +
                page,
            ),
          );
          yield result.map((issue) => ({
            issue,
            repository: { full_name: repo },
            timestamp: issue.updated_at,
          }));
          if (result.length < 100) break;
          if (page === 50) throw new Error("Backfill exceeded page budget");
        }
      }
      return;
    case "linear": {
      headers.authorization = token.startsWith("lin_api_") ? token : "Bearer " + token;
      let after = null;
      for (let n = 0; n < 50; n++) {
        const response = await query("https://api.linear.app/graphql", {
          query: `query Updates($after:String,$since:DateTimeOrDuration!){
          issues(first:100,after:$after,filter:{updatedAt:{gte:$since}}){nodes{id title description priority url updatedAt} pageInfo{hasNextPage endCursor}}}`,
          variables: { after, since },
        });
        const issues = response.data.issues;
        yield list(issues.nodes).map((data) => ({ data, timestamp: data.updatedAt }));
        if (!issues.pageInfo.hasNextPage) return;
        after = issues.pageInfo.endCursor;
      }
      break;
    }
    case "stripe": {
      let after = "";
      for (let n = 0; n < 50; n++) {
        const result = await query(
          "https://api.stripe.com/v1/events?limit=100&created[gte]=" +
            Math.floor(start / 1000) +
            (after ? "&starting_after=" + encodeURIComponent(after) : ""),
        );
        const all = list(result.data);
        yield all
          .filter((v) => String(v.type).startsWith("customer.subscription."))
          .map((v) => ({ ...v, timestamp: new Date(Number(v.created) * 1000).toISOString() }));
        if (!result.has_more) return;
        after = String(all.at(-1)?.id);
      }
      break;
    }
    case "posthog": {
      required(c.project_id);
      for (let n = 0; n < 50; n++) {
        const sql =
          "SELECT uuid, event, timestamp, distinct_id, properties FROM events WHERE timestamp >= toDateTime(" +
          Math.floor(start / 1000) +
          ") AND event IN ('$rageclick','$deadclick','$web_vitals','funnel_dropoff') ORDER BY timestamp, uuid LIMIT 250 OFFSET " +
          n * 250;
        const result = await query(
          "https://" +
            (c.region === "eu" ? "eu" : "us") +
            ".posthog.com/api/projects/" +
            c.project_id +
            "/query/",
          { query: { kind: "HogQLQuery", query: sql } },
        );
        if (!Array.isArray(result.results)) throw new Error("Provider response missing results");
        yield (result.results as unknown[][]).map(([id, event, timestamp, distinct_id, properties]) => ({
          id,
          event,
          timestamp,
          distinct_id,
          properties: typeof properties === "string" ? JSON.parse(properties) : properties,
        }));
        if (result.results.length < 250) return;
      }
      break;
    }
    case "intercom": {
      let cursor = "";
      for (let n = 0; n < 50; n++) {
        const result = await query(
          "https://api.intercom.io/conversations?per_page=60" +
            (cursor ? "&starting_after=" + encodeURIComponent(cursor) : ""),
        );
        const rows = list(result.conversations);
        yield rows
          .filter((r) => Number(r.updated_at) * 1000 >= start)
          .map((item) => ({
            data: { item },
            timestamp: new Date(Number(item.updated_at) * 1000).toISOString(),
          }));
        cursor = result.pages?.next?.starting_after;
        if (!cursor || Number(rows.at(-1)?.updated_at) * 1000 < start) return;
      }
      break;
    }
    case "slack":
      required(c.channels?.length);
      for (const channel of c.channels ?? []) {
        let cursor = "";
        for (let n = 0; n < 50; n++) {
          const result = await query(
            "https://slack.com/api/conversations.history?channel=" +
              encodeURIComponent(channel) +
              "&oldest=" +
              start / 1000 +
              "&limit=100" +
              (cursor ? "&cursor=" + encodeURIComponent(cursor) : ""),
          );
          yield list(result.messages)
            .filter((m) => m.text && !m.bot_id)
            .map((event) => ({
              event: { ...event, channel },
              timestamp: new Date(Number(event.ts) * 1000).toISOString(),
            }));
          cursor = result.response_metadata?.next_cursor;
          if (!cursor) break;
          if (n === 49) throw new Error("Backfill exceeded page budget");
        }
      }
      return;
  }
  throw new Error("Unsupported provider or backfill exceeded page budget");
}
async function sync({ workspace: ws, id, backfill }: Task) {
  const source = await withWorkspace(ws, async (db) => {
    const row = (
      await db.query<Connector>(
        `SELECT id,provider,config,encrypted_credentials,sync_cursor FROM connectors WHERE id=$1 AND deleted_at IS NULL
      AND status IN ('active','degraded') AND encrypted_credentials IS NOT NULL FOR UPDATE`,
        [id],
      )
    ).rows[0];
    if (!row) return;
    const run = (
      await db.query<{ id: string }>(
        `INSERT INTO connector_sync_runs(workspace_id,connector_id,status,cursor_before) VALUES ($1,$2,'running',$3) RETURNING id`,
        [ws, id, row.sync_cursor],
      )
    ).rows[0]!;
    return { row, run };
  });
  if (!source) return;
  const { row, run } = source;
  const cursor = { since: new Date(Date.now() - 60000).toISOString() };
  const since =
    (backfill ? undefined : row.sync_cursor.since) ??
    new Date(Date.now() - (backfill ? 30 : 1) * 86400000).toISOString();
  let accepted = 0,
    dedup = 0,
    rejected = 0;
  let failed = false;
  try {
    for await (const page of pages(row.provider, row.config, decrypt(row.encrypted_credentials, ws), since)) {
      if (!page.length) continue;
      const records = page
        .flatMap((payload: ObjectRow) => normalizeWebhook(row.provider, payload))
        .map((s) => ({
          ...s,
          surface_slug: row.config.surface_slug ?? s.surface_slug,
          idempotency_key: sha(id + "|" + s.idempotency_key),
          provenance: { ...s.provenance, connector_id: id },
        }));
      if (!records.length) continue;
      const result = await enqueue(ws, records);
      accepted += result.accepted;
      dedup += result.deduplicated;
      rejected += result.rejected;
    }
  } catch {
    failed = true;
  }
  await withWorkspace(ws, async (db) => {
    await db.query(
      `UPDATE connector_sync_runs SET status=$2,finished_at=now(),signals_ingested=$3,signals_deduped=$4,
      signals_dlq=$5,cursor_after=$6,error_summary=$7 WHERE id=$1`,
      [
        run.id,
        failed ? "failed" : rejected ? "partial" : "succeeded",
        accepted,
        dedup,
        rejected,
        failed ? null : cursor,
        failed ? "Provider sync failed" : null,
      ],
    );
    await db.query(
      `UPDATE connectors SET consecutive_failures=case when $2 then consecutive_failures+1 else 0 end,
      last_error=case when $2 then 'Sync failed. Verify permissions and provider limits.' else null end,
      status=case when $2 then 'degraded'::connector_status else 'active'::connector_status end,
      last_synced_at=case when $2 then last_synced_at else now() end,sync_cursor=case when $2 then sync_cursor else $3 end
      WHERE id=$1 AND deleted_at IS NULL AND status IN ('active','degraded')
        AND encrypted_credentials=$4 AND config - 'poll_interval_sec' = $5::jsonb - 'poll_interval_sec'`,
      [id, failed, cursor, row.encrypted_credentials, row.config],
    );
  });
  if (failed) throw new Error("Sync failed");
}
