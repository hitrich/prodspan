import {
  artifact,
  type CrawlOutput,
  canonicalize,
  crawlerRpc,
  type DiffInput,
  processDiff,
  readArtifact,
} from "@prodspan/comp-intel";
import { withWorkspace } from "@prodspan/db";
import type { ApiHooks } from "@prodspan/domain";
import { Queue, Worker } from "bullmq";
import { prefix, redisConfig } from "./queue.js";
import { scrubText, sha } from "./scrubber.js";

const queueName = "competitor-diff";
let sink: Queue<DiffInput> | undefined;
export const closeMonitors = () => sink?.close();
export function listenForDiffs(hooks: ApiHooks) {
  const worker = new Worker<DiffInput>(queueName, (job) => processDiff(job.data, hooks), {
    prefix,
    connection: redisConfig(),
  });
  worker.on("error", (e) => console.warn("Competitor queue unavailable", e.name));
  worker.on("failed", (job) => console.warn("Competitor processing failed", job?.id));
  return worker;
}
type RenderResult = { screenshot: string; mask?: string; ratio?: number };
type Source = {
  id: string;
  competitor_id: string;
  url: string;
  source_kind: string;
  etag: string;
  last_modified: string;
  last_content_hash: string;
  capture_screenshot: boolean;
  consecutive_failures: number;
};
export async function monitorWorkspace(ws: string) {
  if (!process.env.EGRESS_PROXY_URL) return;
  const rows = await withWorkspace(
    ws,
    async (db) =>
      (
        await db.query<Source>(`UPDATE competitor_sources SET next_check_at=now()+interval '10 minutes' WHERE id IN (
    SELECT s.id FROM competitor_sources s JOIN competitors c ON c.id=s.competitor_id WHERE c.is_active AND c.deleted_at IS NULL
      AND s.status='active' AND s.deleted_at IS NULL AND s.robots_allowed AND s.next_check_at<=now()
      ORDER BY s.next_check_at LIMIT 5 FOR UPDATE OF s SKIP LOCKED) RETURNING *`)
      ).rows,
  );
  for (const src of rows) {
    try {
      const result = await crawlerRpc<CrawlOutput>(process.env.EGRESS_PROXY_URL, {
        url: src.url,
        etag: src.etag,
        last_modified: src.last_modified,
      });
      if (![200, 304].includes(result.status)) {
        const blocked = result.status === 403;
        await withWorkspace(ws, (db) =>
          db.query(
            `UPDATE competitor_sources SET status=$2,robots_allowed=$3,health_reason=$4,next_check_at=now()+$5*interval '1s',
          consecutive_failures=consecutive_failures+1 WHERE id=$1`,
            [
              src.id,
              blocked
                ? result.reason === "robots_blocked"
                  ? "robots_blocked"
                  : "blocked_manual_only"
                : "active",
              !(blocked && result.reason === "robots_blocked"),
              result.reason ?? "HTTP " + result.status,
              result.retry_after ?? 900,
            ],
          ),
        );
        continue;
      }
      const raw = result.body ?? "";
      const doc = canonicalize(raw, src.source_kind);
      const text = scrubText(doc.text, ws);
      const hash = sha(text);
      let changed = result.status === 200 && !!text && hash !== src.last_content_hash;
      const visual =
        result.status === 200 && src.capture_screenshot && process.env.ENABLE_PLAYWRIGHT === "true";
      let input: DiffInput | undefined;
      if (changed || visual) {
        const prev = await withWorkspace(
          ws,
          async (db) =>
            (
              await db.query(
                "SELECT id,screenshot_webp_uri FROM competitor_snapshots WHERE source_id=$1 ORDER BY fetched_at DESC LIMIT 1",
                [src.id],
              )
            ).rows[0],
        );

        let screenshot: string | undefined, mask: string | undefined, visual_ratio: number | undefined;
        if (visual) {
          const previous = prev?.screenshot_webp_uri
            ? (await readArtifact(ws, prev.screenshot_webp_uri)).toString("base64")
            : undefined;
          const render = await crawlerRpc<RenderResult>(process.env.BROWSER_RENDERER_URL, {
            html: raw,
            previous,
          });
          changed ||= !prev?.screenshot_webp_uri || (render.ratio ?? 0) >= 0.05;
          if (changed) screenshot = await artifact(ws, Buffer.from(render.screenshot, "base64"));
          if (changed && render.mask) mask = await artifact(ws, Buffer.from(render.mask, "base64"));
          visual_ratio = render.ratio;
        }
        if (changed) {
          const key = await artifact(ws, Buffer.from(text));
          const snapshot = await withWorkspace(
            ws,
            async (db) =>
              (
                await db.query(
                  `INSERT INTO competitor_snapshots(workspace_id,competitor_id,source_id,capture_method,provenance_type,
          source_url,http_status,content_sha256,canonical_md_uri,screenshot_webp_uri,extracted_text_preview,pricing_snapshot,structured_ast,byte_size)
          VALUES($1,$2,$3,$4,'public_snapshot',$5,200,$6,$7,$8,$9,$10,$11,$12) RETURNING id`,
                  [
                    ws,
                    src.competitor_id,
                    src.id,
                    screenshot ? "playwright_visual" : "http_auto",
                    result.url,
                    hash,
                    key,
                    screenshot,
                    text.slice(0, 1500),
                    { prices: doc.prices },
                    { visual_ratio, mask },
                    Buffer.byteLength(text),
                  ],
                )
              ).rows[0].id,
          );
          if (prev) input = { workspace: ws, snapshot, previous: prev.id };
        }
      }
      if (input) {
        sink ??= new Queue<DiffInput>(queueName, { prefix, connection: redisConfig() });
        await sink.add("compare", input, {
          jobId: input.snapshot,
          attempts: 3,
          backoff: { type: "exponential", delay: 2000 },
          removeOnComplete: true,
          removeOnFail: 50,
        });
      }
      await withWorkspace(ws, (db) =>
        db.query(
          `UPDATE competitor_sources SET last_fetched_at=now(),robots_checked_at=now(),health_reason=NULL,
        next_check_at=now()+poll_interval_minutes*interval '1 minute',etag=coalesce($2,etag),last_modified=coalesce($3,last_modified),
        last_content_hash=coalesce($4,last_content_hash),consecutive_failures=0,consecutive_unchanged_count=case when $4 is null then consecutive_unchanged_count+1 else 0 end WHERE id=$1`,
          [src.id, result.etag, result.last_modified, changed ? hash : null],
        ),
      );
    } catch {
      const delay = Math.min(86400, 900 * 4 ** src.consecutive_failures);
      await withWorkspace(ws, (db) =>
        db.query(
          "UPDATE competitor_sources SET next_check_at=now()+$2*interval '1 second',consecutive_failures=consecutive_failures+1,health_reason='Acquisition unavailable' WHERE id=$1",
          [src.id, delay],
        ),
      );
    }
  }
}
