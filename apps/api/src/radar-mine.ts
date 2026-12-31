import { randomUUID } from "node:crypto";
import { injected, sanitize } from "@prodspan/ai-expert";
import { crawl, crawlerRpc, type CrawlOutput } from "@prodspan/comp-intel";
import { redisConfig, scrubText } from "@prodspan/connectors";
import { withWorkspace } from "@prodspan/db";
import {
  isRelevantPain,
  marketCitation,
  uniquePain,
  PAIN_SOURCES,
  type RadarFinding,
  type MarketPainCitation,
} from "@prodspan/idea-gtm/radar";
import { publicUrl, safeRequest } from "@prodspan/security/ssrf";
import { Queue, Worker } from "bullmq";
import { parse } from "csv-parse/sync";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { auth } from "./auth";
import { redditEnabled, redditHeaders, redditReports } from "./radar-community";
import { audit, body, digest, found, idOf, problem, redis, requireRole, reserve, type Row } from "./http";

const day = 86400000;
const item = z.object({
  sourceKind: z.enum(PAIN_SOURCES).default("manual_pain_drop"),
  sourceUrl: z.string().trim().url().max(2048),
  text: z.string().trim().min(12).max(16384),
  observedAt: z
    .union([z.string().datetime({ offset: true }), z.string().date(), z.literal("")])
    .optional()
    .transform((value) => (value ? new Date(value).toISOString() : undefined)),
  engagementCount: z.coerce.number().int().min(0).max(1e10).optional(),
  reactions: z.coerce.number().optional(),
  workaroundComments: z.coerce.number().optional(),
  ageDays: z.coerce.number().optional(),
  state: z.string().optional(),
  commenters: z.coerce.number().optional(),
  priceDeltaPct: z.coerce.number().optional(),
  rating: z.coerce.number().optional(),
  reviews: z.coerce.number().optional(),
  costReduction: z.coerce.number().optional(),
  deadlineMonths: z.coerce.number().optional(),
});
const request = z.object({
  community: z.enum(["hn", "reddit"]).default("hn"),
  sourceKind: z.enum(PAIN_SOURCES),
  query: z.string().trim().max(90).default(""),
});
type Job = { workspace: string; user: string | null; source: z.infer<typeof request> };
const text = (raw: string) =>
  raw
    .replace(/<(script|style|template|noscript)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<!--[\s\S]*?-->|<[^>]*>/g, " ")
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&#(?:39|x27);/gi, "'")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();

function normalize(workspace: string, raw: RadarFinding) {
  if (injected(raw.text)) return null;
  const quote = sanitize(scrubText(text(raw.text), workspace));
  if (quote.length < 12 || Date.parse(raw.observedAt) > Date.now()) return null;
  const url = publicUrl(raw.sourceUrl);
  if (url.protocol !== "https:") return null;
  // Remove tracking information, access links and credentials before storage.
  for (const k of [...url.searchParams.keys()])
    if (!["id", "itemName"].includes(k)) url.searchParams.delete(k);
  if (scrubText(decodeURIComponent(url.href), workspace) !== decodeURIComponent(url.href)) return null;
  const clean = { ...raw, text: quote, sourceUrl: url.href };
  return isRelevantPain(clean) ? marketCitation(clean) : null;
}
function filter(workspace: string, rows: RadarFinding[]) {
  const results: MarketPainCitation[] = [];
  for (const row of rows) {
    try {
      const citation = normalize(workspace, row);
      if (citation) results.push(citation);
    } catch {
      /* One malformed provider link must not discard the other findings. */
    }
  }
  return uniquePain(results);
}
const citationKey = (workspace: string, id: string) => "prodspan:radar:citation:" + workspace + ":" + id;
async function remember(workspace: string, citations: MarketPainCitation[]) {
  const transaction = redis?.pipeline();
  for (const c of citations)
    transaction?.set(citationKey(workspace, c.citationId), JSON.stringify(c), "EX", 86400);
  await transaction?.exec();
}
export async function parseCitations(workspace: string, values: unknown[]) {
  const rows: MarketPainCitation[] = [];
  const records = z.array(z.record(z.unknown())).max(100).parse(values);
  const ids = [
    ...new Set(
      records
        .map((record) => record.citationId)
        .filter((id): id is string => typeof id === "string" && /^ev_mkt_[a-z0-9]{8,24}$/.test(id)),
    ),
  ];
  const verified = new Map<string, MarketPainCitation>();
  if (redis && ids.length) {
    const stored = await redis.mget(...ids.map((id) => citationKey(workspace, id)));
    for (const value of stored) {
      if (!value) continue;
      const citation = JSON.parse(value) as MarketPainCitation;
      verified.set(citation.citationId, citation);
    }
  }
  for (const rec of records) {
    const citationFromCache = typeof rec.citationId === "string" && verified.get(rec.citationId);
    if (citationFromCache) {
      rows.push(citationFromCache);
      continue;
    }
    // Clients can submit a quote but cannot self-certify it as a provider response.
    const finding = item.parse({
      sourceUrl: rec.sourceUrl ?? rec.source_url ?? rec.url,
      text: rec.excerptRedacted ?? rec.excerpt_redacted ?? rec.text ?? rec.quote,
      observedAt: rec.observedAt ?? rec.observed_at,
    });
    let citation;
    try {
      citation = normalize(workspace, {
        ...finding,
        manual: true,
        observedAt: finding.observedAt || new Date().toISOString(),
      });
    } catch {
      problem(422, "Use a public HTTPS source without credentials or personal details.");
    }
    if (!citation)
      problem(
        422,
        "Use a public HTTPS source, an observation date through today and a quote of at least 12 characters without embedded instructions.",
      );
    rows.push(citation);
  }
  return uniquePain(rows);
}

// Cache only reviewed, redacted results. Responses containing raw usernames or
// contact details never enter the task result, logs, or shared evidence cache.
async function collect({ workspace, source: { sourceKind, query, community } }: Job) {
  const cache =
    "prodspan:radar:source:" +
    workspace +
    ":" +
    digest(sourceKind + ":" + community + ":" + query.toLowerCase());
  const old = await redis?.get(cache);
  const saved = old ? JSON.parse(old) : null;
  if (saved?.until > Date.now()) return saved.citations as MarketPainCitation[];
  let etag: string | undefined;
  const rows: RadarFinding[] = [];
  const add = (row: Omit<RadarFinding, "sourceKind">) => rows.push({ ...row, sourceKind });
  const now = Date.now();
  const get = async (url: string, primary = true) => {
    const origin = new URL(url).hostname;
    if (
      (await reserve("prodspan:radar:requests:" + origin, 60000, origin === "api.github.com" ? 10 : 20)) < 0
    )
      throw Error("Request limit reached");
    const response = await safeRequest(url, {
      timeoutMs: 12000,
      maxBytes: 4194304,
      headers: {
        "user-agent": "ProdSpan/1.0 (+https://prodspan.dev/bot)",
        accept: "application/json",
        ...(origin === "oauth.reddit.com" ? await redditHeaders(workspace) : {}),
        ...(primary && saved?.etag ? { "if-none-match": saved.etag } : {}),
      },
    });
    if (response.status === 304 && primary && saved) {
      await redis?.set(cache, JSON.stringify({ ...saved, until: now + 6 * 3600000 }), "EX", 604800);
      return null;
    }
    if (response.status !== 200) throw Error("Source unavailable");
    if (primary) etag = response.headers.etag;
    return JSON.parse(response.body.toString());
  };
  const stamp = (value: string) => new Date(value).toISOString();
  if (sourceKind === "github_pain_issue") {
    const date = stamp(new Date(now - 60 * day).toISOString()).slice(0, 10);
    const term = "is:issue is:open created:<=" + date + " " + query;
    const data = await get(
      "https://api.github.com/search/issues?per_page=100&sort=reactions&q=" + encodeURIComponent(term),
    );
    if (!data) return saved.citations as MarketPainCitation[];
    let lookups = 0;
    for (const row of data.items) {
      const reactions = Number(row.reactions?.total_count || 0);
      let workaroundComments = 0;
      if (reactions < 50 && row.comments >= 25 && lookups < 5) {
        const path = new URL(row.html_url).pathname;
        if (!/^\/[\w.-]+\/[\w.-]+\/issues\/\d+$/.test(path)) continue;
        lookups++;
        const comments = await get("https://api.github.com/repos" + path + "/comments?per_page=100", false);
        workaroundComments = comments.filter((c: { body: string }) =>
          /hack|workaround|script|bash|cron|enterprise only|breaking|still broken/i.test(c.body),
        ).length;
      }
      add({
        text: row.title + " " + (row.body || ""),
        sourceUrl: row.html_url,
        observedAt: stamp(row.updated_at),
        state: row.state,
        reactions,
        engagementCount: reactions,
        workaroundComments,
        ageDays: (now - Date.parse(row.created_at)) / day,
      });
    }
  } else if (sourceKind === "community_pain_thread" && community === "reddit") {
    const params = new URLSearchParams({
      q: query,
      type: "link",
      sort: "relevance",
      limit: "80",
      raw_json: "1",
      include_over_18: "false",
    });
    const data = await get("https://oauth.reddit.com/search?" + params);
    if (!data) return saved.citations as MarketPainCitation[];
    rows.push(...redditReports(data));
  } else if (sourceKind === "community_pain_thread") {
    const data = await get(
      "https://hn.algolia.com/api/v1/search?tags=story&hitsPerPage=80&query=" + encodeURIComponent(query),
    );
    if (!data) return saved.citations as MarketPainCitation[];
    for (const row of data.hits)
      add({
        text: row.title + " " + (row.story_text || ""),
        sourceUrl: "https://news.ycombinator.com/item?id=" + row.objectID,
        observedAt: stamp(row.created_at),
        engagementCount: row.points ?? 0,
      });
  } else if (sourceKind === "marketplace_low_star") {
    const info = await get("https://itunes.apple.com/lookup?id=" + query, false);
    const reviews = Number(info.results?.[0]?.userRatingCount ?? 0);
    if (reviews >= 500) {
      const data = await get(
        "https://itunes.apple.com/us/rss/customerreviews/id=" + query + "/sortBy=mostRecent/json",
      );
      if (!data) return saved.citations as MarketPainCitation[];
      for (const row of data.feed?.entry ?? [])
        if (row["im:rating"])
          add({
            sourceUrl: "https://apps.apple.com/us/app/id" + query + "?id=" + row.id.label,
            text: row.content.label,
            observedAt: stamp(row.updated.label),
            reviews,
            rating: Number(row["im:rating"].label),
          });
    }
  } else if (sourceKind === "human_ops_glue_job") {
    const url = "https://api.lever.co/v0/postings/" + query + "?mode=json";
    const response = process.env.EGRESS_PROXY_URL
      ? await crawlerRpc<CrawlOutput>(process.env.EGRESS_PROXY_URL, { url })
      : await crawl({ url });
    if (response.status !== 200 || !response.body) throw Error("Public ATS board unavailable");
    for (const row of JSON.parse(response.body).slice(0, 200)) {
      const salary =
        row.salaryRange?.min && row.salaryRange.currency === "USD"
          ? " $" + row.salaryRange.min + "–$" + row.salaryRange.max
          : "";
      add({
        text:
          row.text +
          salary +
          " " +
          row.descriptionPlain +
          " " +
          (row.lists ?? []).map((v: { content: string }) => v.content).join(" "),
        sourceUrl: row.hostedUrl,
        observedAt: row.createdAt ? stamp(row.createdAt) : new Date(now).toISOString(),
      });
    }
  } else if (sourceKind === "platform_inflection_catalyst") {
    const releases = await get("https://api.github.com/repos/" + query + "/releases?per_page=50");
    if (!releases) return saved.citations as MarketPainCitation[];
    for (const row of releases)
      if (row.published_at && !row.draft) {
        const body = row.name + " " + (row.body || "");
        const drop = body.match(/(\d+(?:\.\d+)?)\s*[x×]\s+(?:cheaper|lower|less)/i);
        add({
          text: body,
          sourceUrl: row.html_url,
          observedAt: stamp(row.published_at),
          costReduction: Number(drop?.[1] || 0),
        });
      }
  } else if (sourceKind === "incumbent_pricing_backlash") {
    const diffs = await withWorkspace(
      workspace,
      async (db) =>
        (
          await db.query(
            "SELECT d.title,d.summary,d.pricing_deltas,d.correlated_signal_count,d.created_at,s.source_url FROM competitor_diffs d JOIN competitor_snapshots s ON s.id=d.curr_snapshot_id AND s.workspace_id=d.workspace_id WHERE d.event_type IN ('PRICING_CHANGE','PACKAGING_SHIFT') AND d.noise_filtered=false AND s.source_url IS NOT NULL ORDER BY d.created_at DESC LIMIT 100",
          )
        ).rows,
    );
    for (const row of diffs) {
      const delta = Math.max(
        0,
        ...row.pricing_deltas.map((p: { new_price_usd: number; old_price_usd: number }) =>
          p.old_price_usd > 0 ? ((p.new_price_usd - p.old_price_usd) * 100) / p.old_price_usd : 0,
        ),
      );
      add({
        text: row.title + " " + row.summary,
        sourceUrl: row.source_url,
        priceDeltaPct: delta,
        engagementCount: row.correlated_signal_count,
        observedAt: stamp(row.created_at),
      });
    }
  }
  const citations = filter(workspace, rows);
  const hours =
    sourceKind === "community_pain_thread"
      ? 6
      : sourceKind === "human_ops_glue_job"
        ? 48
        : sourceKind === "github_pain_issue"
          ? 12
          : 24;
  if (sourceKind !== "incumbent_pricing_backlash")
    await redis?.set(cache, JSON.stringify({ until: now + hours * 3600000, citations, etag }), "EX", 604800);
  return citations;
}

function parseUpload(input: Row) {
  let records = input.records ?? input.painCitations;
  const file = z
    .object({ filename: z.string(), data: z.instanceof(Buffer) })
    .optional()
    .parse(input.file);
  if (file) {
    try {
      const raw = file.data.toString("utf8");
      records = /\.csv$/i.test(file.filename)
        ? parse(raw, { bom: true, columns: true, skip_empty_lines: true, max_record_size: 24000 })
        : JSON.parse(raw);
    } catch {
      problem(422, "Upload a CSV with sourceUrl and text columns or a JSON array.");
    }
  }
  if (file && records && typeof records === "object" && "kind" in records && records.kind === "Listing") {
    const imported = redditReports(records);
    if (!imported.length)
      problem(
        422,
        "This Reddit export has no eligible public posts. Choose a post listing with dates and scores.",
      );
    records = imported;
  }
  if (!records) records = [input];
  return z
    .array(item)
    .min(1)
    .max(100)
    .parse(records)
    .map((row) => ({ ...row, manual: true, observedAt: row.observedAt || new Date().toISOString() }));
}

export function radarMining(app: FastifyInstance) {
  let queue: Queue<Job, MarketPainCitation[]> | undefined;
  let worker: Worker<Job, MarketPainCitation[]> | undefined;
  function tasks() {
    if (!redis) problem(503, "Configure Valkey to search public sources. You can still paste reports.");
    if (!queue) {
      const options = { prefix: "prodspan:bull", connection: redisConfig() };
      queue = new Queue<Job, MarketPainCitation[]>("radar-mine", options);
      worker = new Worker<Job, MarketPainCitation[]>("radar-mine", async (job) => collect(job.data), {
        ...options,
        concurrency: 1,
      });
      worker.on("error", (error) => app.log.warn({ code: error.name }, "Radar queue unavailable"));
      queue.on("error", (error) => app.log.warn({ code: error.name }, "Radar queue unavailable"));
    }
    return queue;
  }
  app.addHook("onClose", async () => {
    await worker?.close();
    await queue?.close();
  });
  app.get("/v1/radar/sources", async (r) => {
    const actor = auth(r, "ai:invoke");
    requireRole(actor, "product_lead");
    return { reddit: redditEnabled(actor.workspace_id) };
  });
  app.post("/v1/radar/mine", async (r, reply) => {
    const actor = auth(r, "ai:invoke", true);
    requireRole(actor, "product_lead");
    const input = body(r);
    const workspace = actor.workspace_id;
    if (
      input.file ||
      input.records ||
      input.painCitations ||
      input.sourceKind === "manual_pain_drop" ||
      input.source_kind === "manual_pain_drop"
    ) {
      const records = parseUpload(input);
      const citations = filter(workspace, records);
      await remember(workspace, citations);
      await audit(actor, "radar.import", "market_opportunity", null, {
        accepted: citations.length,
        submitted: records.length,
      });
      return { citations, submitted: records.length };
    }
    const source = request.parse({ ...input, sourceKind: input.sourceKind ?? input.source_kind });
    if (
      source.community === "reddit" &&
      (source.sourceKind !== "community_pain_thread" || !redditEnabled(workspace))
    )
      problem(422, "Reddit search is unavailable here. Use an authorized file or search Hacker News.");
    if (source.sourceKind !== "incumbent_pricing_backlash" && source.query.length < 2)
      problem(422, "Enter a search topic or source identifier.");
    if (source.sourceKind === "platform_inflection_catalyst" && !/^[\w-]+\/[\w-][\w.-]*$/.test(source.query))
      problem(422, "Use a GitHub owner/repository pair.");
    if (source.sourceKind === "human_ops_glue_job" && !/^[\w-]+$/.test(source.query))
      problem(422, "Enter a public Lever board name.");
    if (source.sourceKind === "marketplace_low_star" && !/^\d{3,15}$/.test(source.query))
      problem(422, "Enter the numeric App Store ID.");
    if (scrubText(source.query, workspace) !== source.query)
      problem(422, "Remove private details from your public search.");
    const id = randomUUID();
    await tasks().add(
      "mine",
      { workspace, user: actor.user_id, source },
      { jobId: id, removeOnComplete: { count: 200, age: 1800 }, removeOnFail: { count: 100, age: 1800 } },
    );
    await audit(actor, "radar.search", "market_opportunity", null, { kind: source.sourceKind, job_id: id });
    reply.code(202);
    return { job_id: id };
  });
  app.get("/v1/radar/mine/:id", async (r) => {
    const actor = auth(r, "ai:invoke");
    requireRole(actor, "product_lead");
    const job = found(await tasks().getJob(idOf(r)));
    if (job.data.workspace !== actor.workspace_id || job.data.user !== actor.user_id)
      problem(404, "Search not found");
    const state = await job.getState();
    if (state === "failed")
      problem(502, "The source could not complete this search. Try again later or add an authorized report.");
    if (state !== "completed") return { state };
    const citations = job.returnvalue;
    await remember(actor.workspace_id, citations);
    return { state, citations };
  });
}
