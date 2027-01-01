import { randomBytes } from "node:crypto";
import { withWorkspace } from "@prodspan/db";
import type { ApiHooks, Principal } from "@prodspan/domain";
import { SignalTypeSchema } from "@prodspan/sdk/signal";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { connectors, importFile, object, otlp } from "./adapters.js";
import {
  deleteOAuthGrant,
  inspectEncryptedCredentials,
  isValidGitHubRepo,
  readOAuthGrant,
  registerOAuthRoutes,
  serializeOAuthCredentials,
} from "./oauth.js";
import { binaryParsers, decodeExport, exportResponse } from "./otlp.js";
import { closeQueues, enqueue, error, ingestQueue } from "./queue.js";
import { sha } from "./scrubber.js";
import {
  closeSync,
  isValidPostHogEventName,
  POSTHOG_MAX_CUSTOM_EVENTS,
  scheduleSync,
} from "./sync.js";

const uuid = z.string().uuid();
const supported = z.enum([
  "github",
  "linear",
  "stripe",
  "intercom",
  "zendesk",
  "slack",
  "posthog",
  "custom_webhook",
]);
const fields = `id,provider,name,status,config,last_synced_at,consecutive_failures,last_error,created_at,
  last_webhook_at,last_webhook_accepted,encrypted_credentials,encrypted_credentials IS NOT NULL AS has_credentials`;
export function presentConnector(
  row: Record<string, unknown>,
  workspaceId: string,
  decryptFn: ApiHooks["decrypt"],
) {
  const { encrypted_credentials, ...safe } = row;
  const meta = inspectEncryptedCredentials(
    Buffer.isBuffer(encrypted_credentials) ? encrypted_credentials : null,
    workspaceId,
    decryptFn,
  );
  return { ...safe, ...meta };
}
export async function scopeSignals(actor: Principal, signals: unknown[]) {
  if (!actor.surface_allowlist?.length) return signals;
  const surfaces = await withWorkspace(
    actor.workspace_id,
    async (db) =>
      (
        await db.query<{ id: string; slug: string }>(
          "SELECT id,slug FROM product_surfaces WHERE deleted_at IS NULL AND id=ANY($1::uuid[])",
          [actor.surface_allowlist],
        )
      ).rows,
  );
  const byId = new Map(surfaces.map((s) => [s.id, s]));
  const bySlug = new Map(surfaces.map((s) => [s.slug, s]));
  return signals.map((input) => {
    const row = object(input);
    const id = row.surface_id;
    const slug = row.surface_slug;
    const chosen = id != null ? byId.get(String(id)) : bySlug.get(String(slug));
    if (
      !chosen ||
      (id == null && slug == null) ||
      (id != null && id !== chosen.id) ||
      (slug != null && slug !== chosen.slug)
    )
      throw error(403, "Each signal must specify an allowed surface");
    return { ...row, surface_id: chosen.id, surface_slug: chosen.slug };
  });
}
export function registerIngest(app: FastifyInstance, hooks: ApiHooks) {
  app.addHook("onClose", async () => {
    await closeSync();
    await closeQueues();
  });
  binaryParsers(app);
  app.addHook("onError", async (_req, reply, e) => {
    if (e.code === "INGEST_BACKPRESSURE")
      reply.header("Retry-After", String(5 + Math.floor(Math.random() * 26)));
  });
  async function accept(
    req: FastifyRequest,
    res: FastifyReply,
    items: unknown[],
    workspace?: string,
    allowedSurfaces?: string[],
    priorityWebhook = false,
    connector?: { id: string; signingKey: Buffer; config: object },
  ) {
    const ws = workspace ?? hooks.auth(req, "ingest:write", true).workspace_id;
    const digest = req.headers["idempotency-key"] ? sha(req.rawBody ?? JSON.stringify(req.body)) : undefined;
    const requestKey = String(req.headers["idempotency-key"] ?? "");
    const receipt = await enqueue(
      ws,
      items,
      connector && requestKey ? "webhook:" + connector.id + ":" + requestKey : requestKey,
      digest,
      undefined,
      allowedSurfaces,
      priorityWebhook,
    );
    if (connector && receipt.accepted > 0 && !("replayed" in receipt)) {
      // Never count handshakes, ignored events or duplicate deliveries. A key
      // replaced during enqueue must still be verified by a new signed event.
      await withWorkspace(ws, (db) =>
        db.query(
          `UPDATE connectors SET last_webhook_at=now(),last_webhook_accepted=$2,last_webhook_batch_id=$3
           WHERE id=$1 AND deleted_at IS NULL AND encrypted_webhook_secret=$4
             AND config - 'poll_interval_sec' - 'detected_origin' = $5::jsonb - 'poll_interval_sec' - 'detected_origin'
             AND last_webhook_batch_id IS DISTINCT FROM $3`,
          [connector.id, receipt.accepted, receipt.batch_id, connector.signingKey, connector.config],
        ),
      );
    }
    return res
      .code(receipt.status === "rejected" ? 400 : receipt.rejected ? 207 : 202)
      .send({ ...receipt, import_job_id: receipt.batch_id, rows_queued: receipt.accepted });
  }
  app.post("/v1/ingest/signals", { bodyLimit: 5242880 }, async (req, res) => {
    const body = object(req.body);
    const items =
      typeof req.body === "string"
        ? req.body
            .split("\n")
            .filter(Boolean)
            .map((line) => {
              try {
                return JSON.parse(line);
              } catch {
                return null;
              }
            })
        : Array.isArray(body.signals)
          ? body.signals
          : Array.isArray(req.body)
            ? req.body
            : [req.body];
    const actor = hooks.auth(req, "ingest:write", true);
    return accept(req, res, await scopeSignals(actor, items), actor.workspace_id, actor.surface_allowlist);
  });
  for (const kind of ["logs", "traces", "metrics", ""]) {
    app.post("/v1/ingest/otlp" + (kind ? "/v1/" + kind : ""), { bodyLimit: 5242880 }, async (req, res) => {
      const ws = hooks.auth(req, "ingest:write", true).workspace_id;
      const binary = Buffer.isBuffer(req.body);
      const data = Buffer.isBuffer(req.body) ? decodeExport(kind, req.body) : req.body;
      const signals = otlp(data);
      const receipt = signals.length
        ? await enqueue(
            ws,
            signals,
            String(req.headers["idempotency-key"] ?? ""),
            sha(req.rawBody?.toString("base64") ?? JSON.stringify(data)),
          )
        : { rejected: 0 };
      const requested =
        kind || (object(data).resourceLogs ? "logs" : object(data).resourceSpans ? "traces" : "metrics");
      const reply = exportResponse(requested, binary, receipt.rejected);
      if (binary && reply instanceof Uint8Array)
        return res.type("application/x-protobuf").send(Buffer.from(reply));
      return reply;
    });
  }
  app.post("/v1/ingest/import", { bodyLimit: 25 * 1024 * 1024 }, async (req, res) => {
    const ws = hooks.auth(req, "ingest:write", true).workspace_id;
    const body = object(req.body);
    const file = object(body.file);
    const bytes = Buffer.isBuffer(file.data) ? file.data : undefined;
    const csv =
      String(file.filename ?? "")
        .toLowerCase()
        .endsWith(".csv") || file.mimetype === "text/csv";
    const content = z
      .string()
      .min(1)
      .max(25 * 1024 * 1024)
      .parse(typeof req.body === "string" ? req.body : (bytes?.toString("utf8") ?? body.content));
    const format =
      body.format ?? (csv || req.headers["content-type"]?.startsWith("text/csv") ? "csv" : "markdown");
    let mapping = body.mapping;
    if (typeof mapping === "string") {
      try {
        mapping = JSON.parse(mapping);
      } catch {
        throw error(400, "Invalid column mapping");
      }
    }
    const columns = z
      .record(
        z.enum([
          "title",
          "body",
          "account_id",
          "account_arr",
          "timestamp",
          "score",
          "surface_slug",
          "signal_type",
          "facet_type",
          "severity",
        ]),
        z.string().max(256),
      )
      .default({})
      .parse(mapping);
    let rows;
    try {
      rows = importFile(
        content,
        z.enum(["csv", "markdown", "transcript"]).parse(format),
        z.string().optional().parse(body.surface_slug),
        columns,
      );
    } catch {
      throw error(400, "Unable to parse file");
    }
    if (rows.length > 25000) throw error(413, "Upload at most 25,000 records at a time");
    if (
      body.surface_id ||
      body.account_arr != null ||
      body.account_id ||
      body.account_name ||
      body.signal_type
    ) {
      const signal_type = SignalTypeSchema.optional().parse(body.signal_type);
      const account_name = z.string().max(160).optional().parse(body.account_name);
      const surface = uuid.optional().parse(body.surface_id);
      const account_id = z.string().max(128).optional().parse(body.account_id);
      const amount = z.coerce.number().nonnegative().optional().parse(body.account_arr);
      for (const row of rows) {
        row.surface_id = surface;
        if (signal_type) row.signal_type = signal_type;
        row.actor = {
          ...row.actor,
          account_name,
          account_id: account_id ?? row.actor?.account_id,
          account_arr: amount ?? row.actor?.account_arr,
        };
      }
    }
    if (rows.length <= 1000) return accept(req, res, rows, ws);
    const key = String(req.headers["idempotency-key"] ?? "");
    const digest = sha(req.rawBody ?? JSON.stringify(req.body));
    const combined = await enqueue(ws, rows.slice(0, 1000), key, digest);
    for (let offset = 1000; offset < rows.length; offset += 1000) {
      const part = await enqueue(
        ws,
        rows.slice(offset, offset + 1000),
        key && sha(key + "|" + offset),
        digest,
      );
      combined.accepted += part.accepted;
      combined.rejected += part.rejected;
      combined.deduplicated += part.deduplicated;
      combined.errors.push(...part.errors.map((e) => ({ ...e, index: e.index + offset })));
    }
    combined.status = combined.accepted || combined.deduplicated ? "accepted" : "rejected";
    return res
      .code(combined.status === "rejected" ? 400 : combined.rejected ? 207 : 202)
      .send({ ...combined, import_job_id: combined.batch_id, rows_queued: combined.accepted });
  });
  for (const path of [
    "/v1/ingest/webhooks/:provider/:id",
    "/v1/webhooks/:provider/:id",
    "/webhooks/:provider/:id",
  ]) {
    app.post(path, { bodyLimit: 2097152 }, async (req, res) => {
      const workspace = uuid.parse(req.headers["x-workspace-id"] ?? object(req.query).workspace_id);
      const { id, provider } = z.object({ id: uuid, provider: supported }).parse(req.params);
      const row = await withWorkspace(
        workspace,
        async (db) =>
          (
            await db.query(
              "SELECT config,encrypted_webhook_secret FROM connectors WHERE id=$1 AND provider=$2 AND status IN ('active','degraded') AND deleted_at IS NULL",
              [id, provider],
            )
          ).rows[0],
      );
      const plugin = connectors.find((c) => c.provider === provider);
      if (
        !plugin ||
        !row?.encrypted_webhook_secret ||
        !req.rawBody ||
        !plugin.verify(req.headers, req.rawBody, hooks.decrypt(row.encrypted_webhook_secret, workspace))
      )
        throw error(401, "Invalid signature");
      if (
        provider === "linear" &&
        (!Number.isFinite(Number(object(req.body).webhookTimestamp)) ||
          Math.abs(Date.now() - Number(object(req.body).webhookTimestamp)) > 60000)
      )
        throw error(401, "Stale webhook");
      if (provider === "slack" && object(req.body).type === "url_verification")
        return { challenge: object(req.body).challenge };
      if (provider === "slack" && !row.config.channels?.includes(object(object(req.body).event).channel))
        return res.code(202).send({ accepted: 0, reason: "channel_not_mapped" });
      const rows = plugin.normalize(req.body).map((s) => ({
        ...s,
        idempotency_key: s.idempotency_key ? sha(id + "|" + s.idempotency_key) : undefined,
        surface_slug: s?.surface_slug ?? row.config.surface_slug,
        provenance: { ...s?.provenance, connector_id: id },
      }));
      if (!rows.length) return res.code(202).send({ accepted: 0, reason: "filtered_event" });
      return accept(
        req,
        res,
        rows,
        workspace,
        undefined,
        ["stripe", "intercom", "zendesk"].includes(provider) ||
          (provider === "github" && rows.some((r) => r.facet_type === "release_event")),
        { id, signingKey: row.encrypted_webhook_secret, config: row.config },
      );
    });
  }
  registerOAuthRoutes(app, hooks);
  app.get("/v1/connectors", async (req) => {
    const { workspace_id } = hooks.auth(req, "signals:read");
    return withWorkspace(workspace_id, async (db) =>
      (
        await db.query(
          "SELECT " + fields + " FROM connectors WHERE deleted_at IS NULL ORDER BY created_at DESC",
        )
      ).rows.map((row) => presentConnector(row, workspace_id, hooks.decrypt)),
    );
  });
  const owner = (req: FastifyRequest) => {
    const actor = hooks.auth(req, "admin:write", true);
    if (!["owner", "product_lead"].includes(actor.role)) throw error(403, "Requires product lead access");
    return actor;
  };
  app.get("/v1/connectors/:id", async (req) => {
    const { workspace_id: ws } = hooks.auth(req, "signals:read");
    const id = uuid.parse(object(req.params).id);
    return withWorkspace(ws, async (db) => {
      const row = (
        await db.query("SELECT " + fields + " FROM connectors WHERE id=$1 AND deleted_at IS NULL", [id])
      ).rows[0];
      if (!row) throw error(404, "Unknown connector");
      const runs = (
        await db.query(
          "SELECT * FROM connector_sync_runs WHERE connector_id=$1 ORDER BY started_at DESC LIMIT 20",
          [id],
        )
      ).rows;
      return { ...presentConnector(row, ws, hooks.decrypt), runs };
    });
  });
  const connector = z.object({
    name: z.string().trim().min(1).max(120),
    provider: supported,
    config: z
      .object({
        repos: z.array(z.string().refine(isValidGitHubRepo, "Invalid GitHub repository")).max(10).optional(),
        project_id: z.string().regex(/^\d+$/).optional(),
        subdomain: z
          .string()
          .regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/)
          .optional(),
        channels: z
          .array(z.string().regex(/^[A-Z0-9]{1,40}$/))
          .max(25)
          .optional(),
        region: z.enum(["us", "eu"]).optional(),
        poll_interval_sec: z.number().int().min(300).max(86400).optional(),
        surface_slug: z.string().optional(),
        events: z
          .array(z.string().refine(isValidPostHogEventName, "Invalid PostHog event name"))
          .max(POSTHOG_MAX_CUSTOM_EVENTS)
          .optional(),
        include_pageviews: z.boolean().optional(),
      })
      .default({}),
    webhook_secret: z.string().min(16).max(2048).optional(),
    credentials: z
      .union([
        z.string().min(1).max(4096),
        z.object({ token: z.string().min(1).max(4096) }).transform((v) => v.token),
      ])
      .optional(),
    oauth_grant_id: z
      .string()
      .min(16)
      .max(256)
      .regex(/^[A-Za-z0-9_-]+$/)
      .optional(),
  });
  app.post("/v1/connectors", async (req, res) => {
    const actor = owner(req),
      ws = actor.workspace_id;
    const data = connector.parse(req.body);
    if (data.credentials && data.oauth_grant_id) {
      throw error(400, "Provide either credentials or oauth_grant_id, not both");
    }
    let encryptedCredentials: Buffer | null = data.credentials ? hooks.encrypt(data.credentials, ws) : null;
    let grantKey: string | undefined;
    if (data.oauth_grant_id) {
      if (actor.api_key_id || actor.agent_id) {
        throw error(403, "Use an interactive browser session for OAuth");
      }
      const grant = await readOAuthGrant(
        data.oauth_grant_id,
        actor,
        {
          provider: data.provider,
          region: data.config.region,
          subdomain: data.config.subdomain,
        },
        hooks.decrypt,
      );
      if (data.provider === "posthog" && grant.credentials.region && !data.config.region) {
        data.config.region = grant.credentials.region;
      }
      if (data.provider === "zendesk" && grant.credentials.subdomain && !data.config.subdomain) {
        data.config.subdomain = grant.credentials.subdomain;
      }
      encryptedCredentials = hooks.encrypt(serializeOAuthCredentials(grant.credentials), ws);
      grantKey = grant.key;
    }
    const secret = data.webhook_secret ?? randomBytes(32).toString("hex");
    const row = await withWorkspace(
      ws,
      async (db) =>
        (
          await db.query(
            "INSERT INTO connectors (workspace_id,name,provider,config,encrypted_credentials,encrypted_webhook_secret,credentials_key_id,created_by) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING " +
              fields,
            [
              ws,
              data.name,
              data.provider,
              data.config,
              encryptedCredentials,
              hooks.encrypt(secret, ws),
              process.env.PRODSPAN_VAULT_KEY_ID || "v1",
              actor.user_id,
            ],
          )
        ).rows[0],
    );
    if (grantKey) await deleteOAuthGrant(grantKey);
    await hooks.audit(actor, "connector.created", "connector", row.id);
    return res.code(201).send({
      ...presentConnector(row, ws, hooks.decrypt),
      webhook_url: "/v1/ingest/webhooks/" + row.provider + "/" + row.id + "?workspace_id=" + ws,
      ...(data.webhook_secret ? {} : { webhook_secret: secret }),
    });
  });
  app.post("/v1/connectors/:id/sync", async (req, res) => {
    const actor = owner(req),
      id = uuid.parse(object(req.params).id);
    const result = await scheduleSync(actor.workspace_id, id, object(req.body).full_backfill === true);
    await hooks.audit(actor, "connector.sync", "connector", id);
    return res.code(202).send(result);
  });
  app.patch("/v1/connectors/:id", async (req) => {
    const actor = owner(req),
      ws = actor.workspace_id;
    const id = uuid.parse(object(req.params).id);
    const data = connector
      .partial()
      .extend({ status: z.enum(["active", "paused"]).optional() })
      .parse(req.body);
    if (data.credentials && data.oauth_grant_id) {
      throw error(400, "Provide either credentials or oauth_grant_id, not both");
    }
    let encryptedCredentials: Buffer | null = data.credentials ? hooks.encrypt(data.credentials, ws) : null;
    let grantKey: string | undefined;
    if (data.oauth_grant_id) {
      if (actor.api_key_id || actor.agent_id) {
        throw error(403, "Use an interactive browser session for OAuth");
      }
      const existing = await withWorkspace(
        ws,
        async (db) =>
          (
            await db.query<{ provider: string; config: Record<string, unknown> }>(
              "SELECT provider, config FROM connectors WHERE id=$1 AND deleted_at IS NULL",
              [id],
            )
          ).rows[0],
      );
      if (!existing) throw error(404, "Unknown connector");
      const effectiveConfig = data.config ?? existing.config;
      const grant = await readOAuthGrant(
        data.oauth_grant_id,
        actor,
        {
          provider: existing.provider as z.infer<typeof supported>,
          region: (effectiveConfig.region as "us" | "eu" | undefined) ?? undefined,
          subdomain: (effectiveConfig.subdomain as string | undefined) ?? undefined,
        },
        hooks.decrypt,
      );
      encryptedCredentials = hooks.encrypt(serializeOAuthCredentials(grant.credentials), ws);
      grantKey = grant.key;
    }
    // Rescheduling is independent from the data source. Changing a repository,
    // tenant, project, channel or surface invalidates proof for both transports.
    // Server-managed detected_origin is preserved when target config is unchanged.
    const sameTarget =
      "(config - 'poll_interval_sec' - 'detected_origin') = (coalesce($4::jsonb,config) - 'poll_interval_sec' - 'detected_origin')";
    const samePolling = `($5::bytea IS NULL AND ${sameTarget})`;
    const sameSigning = `($6::bytea IS NULL AND ${sameTarget})`;
    const row = await withWorkspace(
      ws,
      async (db) =>
        (
          await db.query(
            `UPDATE connectors SET name=coalesce($2,name),status=coalesce($3,status),
             config=CASE
               WHEN $4::jsonb IS NULL THEN config
               WHEN ${sameTarget} AND config ? 'detected_origin'
                 THEN $4::jsonb || jsonb_build_object('detected_origin', config->'detected_origin')
               ELSE $4::jsonb
             END,
             encrypted_credentials=coalesce($5,encrypted_credentials),
             encrypted_webhook_secret=coalesce($6,encrypted_webhook_secret),
             last_synced_at=CASE WHEN ${samePolling} THEN last_synced_at END,
             sync_cursor=CASE WHEN ${sameTarget} THEN sync_cursor ELSE '{}'::jsonb END,
             consecutive_failures=CASE WHEN ${samePolling} THEN consecutive_failures ELSE 0 END,
             last_error=CASE WHEN ${samePolling} THEN last_error END,
             last_webhook_at=CASE WHEN ${sameSigning} THEN last_webhook_at END,
             last_webhook_accepted=CASE WHEN ${sameSigning} THEN last_webhook_accepted END,
             last_webhook_batch_id=CASE WHEN ${sameSigning} THEN last_webhook_batch_id END
             WHERE id=$1 AND deleted_at IS NULL RETURNING ` + fields,
            [
              id,
              data.name,
              data.status,
              data.config,
              encryptedCredentials,
              data.webhook_secret ? hooks.encrypt(data.webhook_secret, ws) : null,
            ],
          )
        ).rows[0],
    );
    if (!row) throw error(404, "Unknown connector");
    if (grantKey) await deleteOAuthGrant(grantKey);
    await hooks.audit(actor, "connector.updated", "connector", row.id);
    return presentConnector(row, ws, hooks.decrypt);
  });
  app.delete("/v1/connectors/:id", async (req, res) => {
    const actor = owner(req),
      id = uuid.parse(object(req.params).id);
    await withWorkspace(actor.workspace_id, (db) =>
      db.query(
        "UPDATE connectors SET deleted_at=now(),encrypted_credentials=NULL,encrypted_webhook_secret=NULL,status='disconnected' WHERE id=$1",
        [id],
      ),
    );
    await hooks.audit(actor, "connector.removed", "connector", id);
    return res.code(204).send();
  });
  app.get("/v1/ingest/dlq", async (req) => {
    const actor = hooks.auth(req, "ingest:write");
    if (actor.role === "viewer" || actor.surface_allowlist?.length)
      throw error(403, "Workspace engineer access required");
    const q = z
      .object({
        provider: z.string().max(60).optional(),
        from: z.string().datetime({ offset: true }).optional(),
        cursor: uuid.optional(),
        limit: z.coerce.number().int().min(1).max(500).default(50),
      })
      .parse(req.query);
    // Durable entries already cover exhausted batches. Listing the failed BullMQ
    // jobs alongside them duplicates the same incident and re-exposes old failures.
    return withWorkspace(
      actor.workspace_id,
      async (db) =>
        (
          await db.query(
            `SELECT id,source,source AS name,error_class,error_code,error_message,error_message AS reason,attempt_count,status,created_at,created_at AS failed_at,replayed_at
        FROM ingest_dlq WHERE status IN ('pending','replaying') AND ($1::text IS NULL OR source=$1)
        AND ($2::timestamptz IS NULL OR created_at>=$2)
        AND ($3::uuid IS NULL OR (created_at,id)<(SELECT created_at,id FROM ingest_dlq WHERE id=$3)) ORDER BY created_at DESC,id DESC LIMIT $4`,
            [q.provider, q.from, q.cursor, q.limit],
          )
        ).rows,
    );
  });
  for (const operation of ["retry", "replay"])
    app.post("/v1/ingest/dlq/:id/" + operation, async (req, res) => {
      const actor = hooks.auth(req, "ingest:write", true);
      if (actor.surface_allowlist?.length) throw error(403, "Workspace engineer access required");
      const key = uuid.safeParse(object(req.params).id);
      if (key.success) {
        const ws = actor.workspace_id;
        const row = await withWorkspace(
          ws,
          async (db) =>
            (
              await db.query(
                "UPDATE ingest_dlq SET status='replaying',replayed_at=now() WHERE id=$1 AND status='pending' RETURNING *",
                [key.data],
              )
            ).rows[0],
        );
        if (!row) throw error(404, "Unknown or already replayed entry");
        try {
          const input = object(req.body).patched_payload ?? row.raw_payload;
          const receipt = await enqueue(ws, [input], undefined, undefined, key.data);
          if (!receipt.accepted) throw error(422, "Supply a valid replacement signal in patched_payload");
          await hooks.audit(actor, "ingest.replay", "ingest_dlq", key.data);
          return res.code(202).send(receipt);
        } catch (e) {
          await withWorkspace(ws, (db) =>
            db.query("UPDATE ingest_dlq SET status='pending' WHERE id=$1 AND status='replaying'", [key.data]),
          );
          throw e;
        }
      }
      const job = await ingestQueue().getJob(
        z
          .string()
          .regex(/^[a-f0-9]{64}$/)
          .parse(object(req.params).id),
      );
      if (!job || job.data.workspace !== actor.workspace_id) throw error(404, "Unknown batch");
      await job.retry();
      return { status: "queued" };
    });
}
