import { artifact, type CrawlOutput, crawlerRpc, readArtifact } from "@prodspan/comp-intel";
import { chQuery, type PoolClient, withWorkspace } from "@prodspan/db";
import {
  type ApiHooks,
  CAPABILITY_PARITY_STATUS_VALUES,
  COMPETITOR_SOURCE_KIND_VALUES,
  COMPETITOR_TIER_VALUES,
} from "@prodspan/domain";
import { publicUrl } from "@prodspan/security/ssrf";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { object } from "./adapters.js";
import { error } from "./queue.js";
import { scrubText, sha } from "./scrubber.js";

const uuid = z.string().uuid();
const id = (req: FastifyRequest) => uuid.parse(object(req.params).id);
const found = <T>(v: T | undefined) => {
  if (!v) throw error(404, "Record not found");
  return v;
};
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+/, "")
    .slice(0, 63);
const profile = z.object({
  name: z.string().trim().min(1).max(120),
  slug: z
    .string()
    .regex(/^[a-z0-9][a-z0-9_-]{1,62}$/)
    .optional(),
  website_url: z.string().url().max(2048),
  tier: z.enum(COMPETITOR_TIER_VALUES).default("direct"),
  icp_overlap_score: z.number().int().min(0).max(100).default(50),
  aliases: z.array(z.string().min(1).max(100)).max(30).default([]),
  positioning_note: z.string().max(5000).optional(),
  dhm_moat_score: z.record(z.unknown()).optional(),
  greenwald_moat_profile: z.record(z.unknown()).optional(),
  is_active: z.boolean().optional(),
  tracked_surface_ids: z.array(uuid).max(100).optional(),
});
async function validateSurfaces(db: PoolClient, ids?: string[]) {
  if (
    ids?.length &&
    (
      await db.query(
        "SELECT id FROM product_surfaces WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL FOR SHARE",
        [ids],
      )
    ).rowCount !== ids.length
  )
    throw error(422, "Unknown or repeated surface");
}
export function registerCompetitors(app: FastifyInstance, hooks: ApiHooks) {
  const read = (r: FastifyRequest) => hooks.auth(r, "signals:read").workspace_id;
  const write = (r: FastifyRequest) => hooks.auth(r, "competitors:write", true);
  app.get("/v1/competitors", async (req) =>
    withWorkspace(
      read(req),
      async (db) =>
        (
          await db.query(`SELECT c.*,s.last_diff_at,s.correlated_arr_exposed_usd,s.churn_mentions FROM competitors c
    LEFT JOIN LATERAL (SELECT max(d.detected_at) last_diff_at,max(d.correlated_arr_exposed_usd) correlated_arr_exposed_usd,
      max(d.correlated_churn_count) churn_mentions FROM competitor_diffs d WHERE d.competitor_id=c.id) s ON true
    WHERE c.deleted_at IS NULL ORDER BY c.icp_overlap_score DESC`)
        ).rows,
    ),
  );
  app.get("/v1/competitors/:id", async (req) => {
    const ws = read(req);
    return withWorkspace(ws, async (db) => {
      const competitor = found(
        (await db.query("SELECT * FROM competitors WHERE id=$1 AND deleted_at IS NULL", [id(req)])).rows[0],
      );
      const sources = (
        await db.query("SELECT * FROM competitor_sources WHERE competitor_id=$1 AND deleted_at IS NULL", [
          id(req),
        ])
      ).rows;
      const diffs = (
        await db.query(
          "SELECT * FROM competitor_diffs WHERE competitor_id=$1 ORDER BY detected_at DESC LIMIT 25",
          [id(req)],
        )
      ).rows;
      const teardowns = (
        await db.query(
          "SELECT * FROM competitor_teardowns WHERE competitor_id=$1 AND deleted_at IS NULL ORDER BY created_at DESC",
          [id(req)],
        )
      ).rows;
      const quotes = await chQuery(
        "SELECT signal_id,body,account_arr_usd,timestamp FROM product_signals WHERE workspace_id={ws:UUID} AND is_deleted=0 AND has(competitor_mentions,{slug:String}) AND is_churn_signal=1 ORDER BY timestamp DESC LIMIT 10",
        { ws, slug: competitor.slug },
      );
      return { ...competitor, sources, diffs, teardowns, quotes };
    });
  });
  app.post("/v1/competitors", async (req, res) => {
    const actor = write(req),
      ws = actor.workspace_id;
    const data = profile.parse(req.body);
    const domain = publicUrl(data.website_url).hostname;
    const row = await withWorkspace(ws, async (db) => {
      await validateSurfaces(db, data.tracked_surface_ids);
      return (
        await db.query(
          `INSERT INTO competitors(workspace_id,name,slug,website_url,domain,tier,icp_overlap_score,aliases,created_by,positioning_note,tracked_surface_ids,dhm_moat_score,greenwald_moat_profile,is_active)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING *`,
          [
            ws,
            data.name,
            data.slug ?? slug(data.name),
            data.website_url,
            domain,
            data.tier,
            data.icp_overlap_score,
            data.aliases,
            actor.user_id,
            data.positioning_note ?? "",
            data.tracked_surface_ids ?? [],
            data.dhm_moat_score ?? {},
            data.greenwald_moat_profile ?? {},
            data.is_active ?? true,
          ],
        )
      ).rows[0];
    });
    await hooks.audit(actor, "competitor.created", "competitor", row.id);
    return res.code(201).send(row);
  });
  app.patch("/v1/competitors/:id", async (req) => {
    const actor = write(req);
    const data = profile.partial().parse(req.body);
    if (data.website_url) Object.assign(data, { domain: publicUrl(data.website_url).hostname });
    const keys = Object.keys(data);
    if (!keys.length) throw error(400, "No fields to update");
    const row = await withWorkspace(actor.workspace_id, async (db) => {
      await validateSurfaces(db, data.tracked_surface_ids);
      return found(
        (
          await db.query(
            "UPDATE competitors SET " +
              keys.map((k, i) => k + "=$" + (i + 2)).join(",") +
              " WHERE id=$1 AND deleted_at IS NULL RETURNING *",
            [id(req), ...Object.values(data)],
          )
        ).rows[0],
      );
    });
    await hooks.audit(actor, "competitor.updated", "competitor", id(req));
    return row;
  });
  app.delete("/v1/competitors/:id", async (req, res) => {
    const actor = write(req);
    await withWorkspace(actor.workspace_id, async (db) => {
      await db.query("UPDATE competitors SET deleted_at=now(),is_active=false WHERE id=$1", [id(req)]);
      await db.query("UPDATE competitor_sources SET status='paused' WHERE competitor_id=$1", [id(req)]);
    });
    await hooks.audit(actor, "competitor.removed", "competitor", id(req));
    return res.code(204).send();
  });
  app.post("/v1/competitors/:id/sources", async (req, res) => {
    const actor = write(req),
      ws = actor.workspace_id;
    const b = object(req.body);
    const data = z
      .object({
        url: z.string().url().max(2048),
        source_kind: z.enum(COMPETITOR_SOURCE_KIND_VALUES),
        poll_interval_minutes: z.number().int().min(30).max(10080).default(360),
        capture_screenshot: z.boolean().default(false),
      })
      .parse({ ...b, source_kind: b.source_kind ?? b.source_type });
    if (data.source_kind === "manual_clip") throw error(422, "Use the manual clipper for this source");
    const url = publicUrl(data.url);
    try {
      const check = await crawlerRpc<CrawlOutput>(process.env.EGRESS_PROXY_URL, {
        url: url.href,
        validateOnly: true,
      });
      if (check.status !== 200) throw error(422, "Monitoring blocked by site policy");
    } catch (e) {
      if ((e as { statusCode?: number }).statusCode === 422) throw e;
      throw error(503, "Crawler unavailable. Use a manual clip or enable the crawler profile.");
    }
    const row = await withWorkspace(ws, async (db) =>
      found(
        (
          await db.query(
            `INSERT INTO competitor_sources(workspace_id,competitor_id,source_kind,url,poll_interval_minutes,capture_screenshot,created_by,robots_checked_at)
      SELECT $1,id,$3,$4,$5,$6,$7,now() FROM competitors WHERE id=$2 AND deleted_at IS NULL RETURNING *`,
            [
              ws,
              id(req),
              data.source_kind,
              url.href,
              data.poll_interval_minutes,
              data.capture_screenshot,
              actor.user_id,
            ],
          )
        ).rows[0],
      ),
    );
    return res.code(201).send(row);
  });
  app.delete("/v1/competitors/:id/sources/:source", async (req, res) => {
    await withWorkspace(write(req).workspace_id, (db) =>
      db.query(
        "UPDATE competitor_sources SET deleted_at=now(),status='paused' WHERE competitor_id=$1 AND id=$2",
        [id(req), uuid.parse(object(req.params).source)],
      ),
    );
    return res.code(204).send();
  });
  app.post("/v1/competitors/:id/crawl", async (req, res) => {
    const result = await withWorkspace(write(req).workspace_id, (db) =>
      db.query(
        "UPDATE competitor_sources SET next_check_at=now() WHERE competitor_id=$1 AND ($2::uuid IS NULL OR id=$2) AND status='active' AND deleted_at IS NULL",
        [id(req), uuid.optional().parse(object(req.body).source_id)],
      ),
    );
    if (!result.rowCount) throw error(409, "No active monitors");
    return res.code(202).send({ queued: result.rowCount });
  });
  app.get("/v1/competitors/diffs", async (req) => {
    const q = object(req.query);
    return withWorkspace(
      read(req),
      async (db) =>
        (
          await db.query(
            `SELECT d.*,c.name AS competitor_name FROM competitor_diffs d JOIN competitors c ON d.competitor_id=c.id WHERE
      c.deleted_at IS NULL AND ($1::uuid IS NULL OR d.competitor_id=$1) AND ($2::text IS NULL OR d.event_type::text=$2) AND d.threat_score>=$3 AND
      ($4::text IS NULL OR d.classification::text=$4) AND ($5 OR NOT d.noise_filtered) AND ($6::timestamptz IS NULL OR d.detected_at<$6) AND ($8::timestamptz IS NULL OR d.detected_at>=$8) AND ($9::timestamptz IS NULL OR d.detected_at<$9)
      AND ($10::uuid IS NULL OR d.surface_id=$10 OR $10=ANY(d.affected_surface_ids)) ORDER BY d.detected_at DESC,d.id DESC LIMIT $7`,
            [
              q.competitor_id,
              q.event_type ?? q.change_type,
              q.min_threat_score ?? 0,
              q.classification,
              q.include_noise === "true",
              q.cursor,
              z.coerce
                .number()
                .int()
                .min(1)
                .max(250)
                .parse(q.limit ?? 50),
              z.string().datetime({ offset: true }).optional().parse(q.from),
              z.string().datetime({ offset: true }).optional().parse(q.to),
              uuid.optional().parse(q.surface_id),
            ],
          )
        ).rows,
    );
  });
  app.get("/v1/competitors/diffs/:id", async (req) => {
    const ws = read(req);
    const diff = await withWorkspace(ws, async (db) =>
      found(
        (
          await db.query(
            `SELECT d.*,s.source_url,s.extracted_text_preview AS after,p.extracted_text_preview AS before,
      s.screenshot_webp_uri IS NOT NULL AS has_screenshot FROM competitor_diffs d JOIN competitor_snapshots s ON d.curr_snapshot_id=s.id
      LEFT JOIN competitor_snapshots p ON d.prev_snapshot_id=p.id WHERE d.id=$1`,
            [id(req)],
          )
        ).rows[0],
      ),
    );
    const signals = diff.cited_signal_ids.length
      ? await chQuery(
          "SELECT signal_id,title,body,account_arr_usd FROM product_signals WHERE workspace_id={ws:UUID} AND is_deleted=0 AND signal_id IN {ids:Array(UUID)} LIMIT 50",
          { ws, ids: diff.cited_signal_ids.slice(0, 50) },
        )
      : [];
    return { ...diff, signals };
  });
  app.get("/v1/competitors/snapshots/:id/artifact", async (req, res) => {
    const ws = read(req);
    const row = await withWorkspace(ws, async (db) =>
      found((await db.query("SELECT * FROM competitor_snapshots WHERE id=$1", [id(req)])).rows[0]),
    );
    const mask = object(req.query).kind === "mask";
    const screenshot = mask || object(req.query).kind === "screenshot";
    const key = found(
      mask ? row.structured_ast?.mask : screenshot ? row.screenshot_webp_uri : row.canonical_md_uri,
    );
    res
      .header("Content-Security-Policy", "sandbox")
      .type(screenshot ? (row.structured_ast?.screenshot_type ?? "image/webp") : "text/plain; charset=utf-8");
    return !screenshot && key.startsWith("demo://") ? row.extracted_text_preview : readArtifact(ws, key);
  });
  app.get("/v1/competitors/matrix", async (req) => {
    const q = object(req.query);
    return withWorkspace(
      read(req),
      async (db) =>
        (
          await db.query(
            `SELECT m.*,c.name AS competitor_name,s.name AS surface_name FROM capability_matrix_cells m JOIN competitors c ON m.competitor_id=c.id
      JOIN product_surfaces s ON m.surface_id=s.id WHERE m.deleted_at IS NULL AND c.deleted_at IS NULL AND ($1::uuid IS NULL OR m.surface_id=$1) AND
      ($2::text IS NULL OR m.parity_status::text=$2) ORDER BY m.capability_name,c.name`,
            [q.surface_id, q.parity_status],
          )
        ).rows,
    );
  });
  app.put("/v1/competitors/matrix/cells/:id", async (req) => {
    const actor = write(req),
      ws = actor.workspace_id;
    const b = z
      .object({
        capability_name: z.string().min(1).max(100).optional(),
        surface_id: uuid.optional(),
        competitor_id: uuid.optional(),
        parity_status: z.enum(CAPABILITY_PARITY_STATUS_VALUES).optional(),
        our_rating: z.number().int().min(0).max(5).optional(),
        competitor_rating: z.number().int().min(0).max(5).optional(),
        notes: z.string().max(3000).optional(),
        evidence_summary: z.string().max(3000).optional(),
        evidence_diff_ids: z.array(uuid).max(100).optional(),
        evidence_snapshot_ids: z.array(uuid).max(100).optional(),
        proposal_action: z.enum(["accept", "dismiss", "edit"]).optional(),
      })
      .parse(req.body);
    const row = await withWorkspace(ws, async (db) => {
      let current = (
        await db.query(
          "SELECT * FROM capability_matrix_cells WHERE id=$1 AND deleted_at IS NULL FOR UPDATE",
          [id(req)],
        )
      ).rows[0];
      if (!current) {
        if (!b.surface_id || !b.competitor_id || !b.capability_name)
          throw error(400, "Supply a surface, competitor and capability");
        current = found(
          (
            await db.query(
              `INSERT INTO capability_matrix_cells(id,workspace_id,surface_id,competitor_id,capability_key,capability_name)
          SELECT $1,$2,s.id,c.id,$5,$6 FROM product_surfaces s,competitors c WHERE s.id=$3 AND c.id=$4 AND c.deleted_at IS NULL AND s.deleted_at IS NULL RETURNING *`,
              [id(req), ws, b.surface_id, b.competitor_id, slug(b.capability_name), b.capability_name],
            )
          ).rows[0],
        );
      }
      for (const [table, ids] of [
        ["competitor_diffs", b.evidence_diff_ids],
        ["competitor_snapshots", b.evidence_snapshot_ids],
      ] as const) {
        if (
          ids?.length &&
          (
            await db.query("SELECT id FROM " + table + " WHERE competitor_id=$1 AND id=ANY($2::uuid[])", [
              current.competitor_id,
              ids,
            ])
          ).rowCount !== ids.length
        )
          throw error(422, "Unknown or repeated evidence");
      }
      if (b.proposal_action === "accept" && !current.pending_proposal?.proposed_status)
        throw error(409, "No pending proposal");
      const parity =
        b.proposal_action === "accept" ? current.pending_proposal?.proposed_status : b.parity_status;
      return (
        await db.query(
          `UPDATE capability_matrix_cells SET parity_status=coalesce($2,parity_status),our_rating=coalesce($3,our_rating),competitor_rating=coalesce($4,competitor_rating),
        evidence_summary=coalesce($5,evidence_summary),verified_by_user_id=$6,last_verified_at=now(),epistemic_class='human_decision',freshness_status='fresh',
        evidence_diff_ids=coalesce($7,evidence_diff_ids),evidence_snapshot_ids=coalesce($8,evidence_snapshot_ids),
        status_history=status_history||jsonb_build_object('previous',parity_status,'at',now()),pending_proposal=NULL WHERE id=$1 RETURNING *`,
          [
            id(req),
            parity,
            b.our_rating,
            b.competitor_rating,
            b.notes ?? b.evidence_summary,
            actor.user_id,
            b.evidence_diff_ids,
            b.evidence_snapshot_ids,
          ],
        )
      ).rows[0];
    });
    await hooks.audit(actor, "matrix.updated", "capability_matrix_cell", id(req));
    return row;
  });
  app.post("/v1/competitors/:id/teardowns", async (req, res) => {
    const actor = write(req),
      ws = actor.workspace_id;
    const b = object(req.body);
    const file = object(b.screenshot ?? b.file);
    const image = Buffer.isBuffer(file.data) ? file.data : undefined;
    let imageType: string | undefined;
    if (image) {
      if (image.length > 5 * 1024 * 1024) throw error(413, "Screenshot exceeds 5 MiB");
      if (image.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"))) imageType = "image/png";
      else if (image.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"))) imageType = "image/jpeg";
      else if (image.toString("ascii", 0, 4) === "RIFF" && image.toString("ascii", 8, 12) === "WEBP")
        imageType = "image/webp";
      else throw error(415, "Use a PNG, JPEG or WebP screenshot");
    }
    const notes = scrubText(
      z
        .string()
        .trim()
        .min(1)
        .max(100000)
        .parse(b.notes ?? b.transcript ?? b.text ?? b.title),
      ws,
    );
    const title = scrubText(
      z
        .string()
        .max(160)
        .parse(b.title ?? notes.split("\n")[0]?.slice(0, 120)),
      ws,
    );
    const url = b.url ? publicUrl(String(b.url)).href : null;
    const dhm = z.record(z.number().min(0).max(5)).optional().parse(b.dhm_moat_score);
    const params = {
      notes,
      disposition: b.disposition ? String(b.disposition).slice(0, 120) : undefined,
      dhm,
    };
    const row = await withWorkspace(ws, async (db) => {
      found(
        (await db.query("SELECT id FROM competitors WHERE id=$1 AND deleted_at IS NULL", [id(req)])).rows[0],
      );
      const key = await artifact(ws, Buffer.from(notes));
      const screenshot = image ? await artifact(ws, image) : undefined;
      const snapshot = (
        await db.query(
          `INSERT INTO competitor_snapshots(workspace_id,competitor_id,capture_method,provenance_type,source_url,content_sha256,canonical_md_uri,extracted_text_preview,ux_teardown,captured_by,byte_size,screenshot_webp_uri,structured_ast)
        VALUES($1,$2,'manual_clip','manual_unverified',$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
          [
            ws,
            id(req),
            url,
            sha(notes),
            key,
            notes.slice(0, 1500),
            params,
            actor.user_id,
            Buffer.byteLength(notes) + (image?.length ?? 0),
            screenshot,
            { screenshot_type: imageType },
          ],
        )
      ).rows[0];
      const teardown = (
        await db.query(
          "INSERT INTO competitor_teardowns(workspace_id,competitor_id,title,dhm_payload,artifact_uris,author_user_id) VALUES ($1,$2,$3,$4,$5,$6) RETURNING *",
          [ws, id(req), title, params, screenshot ? [key, screenshot] : [key], actor.user_id],
        )
      ).rows[0];
      if (dhm) await db.query("UPDATE competitors SET dhm_moat_score=$2 WHERE id=$1", [id(req), dhm]);
      return { ...teardown, snapshot_id: snapshot.id };
    });
    await hooks.audit(actor, "competitor.clipped", "competitor", id(req));
    return res.code(201).send(row);
  });
  app.post("/v1/competitors/diffs/:id/counter-opportunity", async (req, res) => {
    const actor = write(req),
      ws = actor.workspace_id,
      b = object(req.body);
    const row = await withWorkspace(ws, async (db) => {
      const diff = found(
        (await db.query("SELECT * FROM competitor_diffs WHERE id=$1 FOR UPDATE", [id(req)])).rows[0],
      );
      const prior = (
        await db.query(
          "SELECT * FROM opportunity_nodes WHERE id=ANY($1::uuid[]) AND evidence_summary->>'competitor_diff_id'=$2 AND deleted_at IS NULL LIMIT 1",
          [diff.linked_opportunity_ids, diff.id],
        )
      ).rows[0];
      const title = z
        .string()
        .trim()
        .min(1)
        .max(240)
        .parse(b.title ?? ("Counter " + diff.title).slice(0, 240));
      const node =
        prior ??
        (
          await db.query(
            `INSERT INTO opportunity_nodes(workspace_id,surface_id,node_kind,title,description,evidence_summary,owner_user_id)
        VALUES($1,$2,'opportunity',$3,$4,$5,$6) RETURNING *`,
            [
              ws,
              diff.surface_id,
              title,
              diff.summary,
              { competitor_diff_id: diff.id, affected_arr_usd: diff.correlated_arr_exposed_usd },
              actor.user_id,
            ],
          )
        ).rows[0];
      if (!prior && b.parent_ost_node_id)
        found(
          (
            await db.query(
              "INSERT INTO opportunity_edges(workspace_id,source_node_id,target_node_id) SELECT $1,id,$2 FROM opportunity_nodes WHERE id=$3 AND deleted_at IS NULL RETURNING id",
              [ws, node.id, uuid.parse(b.parent_ost_node_id)],
            )
          ).rows[0],
        );
      let issue = diff.promoted_issue_id;
      if (b.create_gap_issue === true && !issue) {
        issue = (
          await db.query(
            `INSERT INTO clustered_issues(workspace_id,surface_id,fingerprint,title,summary,issue_kind,friction_category,competitive_context,promoted_opportunity_id,status,arr_at_risk_usd)
          VALUES($1,$2,$3,$4,$5,'competitive_gap','missing_capability',$6,$7,'promoted_to_opportunity',$8) RETURNING id`,
            [
              ws,
              diff.surface_id,
              "gap_" + diff.id,
              title,
              diff.summary,
              {
                competitor_ids: [diff.competitor_id],
                diff_ids: [diff.id],
                capability_key: diff.extracted_capability_keys[0],
              },
              node.id,
              diff.correlated_arr_exposed_usd,
            ],
          )
        ).rows[0].id;
      }
      await db.query(
        "UPDATE competitor_diffs SET linked_opportunity_ids=CASE WHEN $2=ANY(linked_opportunity_ids) THEN linked_opportunity_ids ELSE array_append(linked_opportunity_ids,$2) END,triage_status='countered',promoted_issue_id=$3 WHERE id=$1",
        [diff.id, node.id, issue],
      );
      return { ...node, promoted_issue_id: issue };
    });
    await hooks.audit(actor, "competitor.promoted", "opportunity_node", row.id);
    return res.code(201).send(row);
  });
}
