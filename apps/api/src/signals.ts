import { Readable } from "node:stream";
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { z } from "zod";
import { chQuery, withWorkspace } from "@prodspan/db";
import type { Principal } from "@prodspan/domain";
import { compilePql, parsePql, astToPills } from "@prodspan/query-lang";
import { auth } from "./auth";
import {
  body,
  query,
  idOf,
  found,
  limit,
  cursorOf,
  decodeCursor,
  windowOf,
  problem,
  requireRole,
  redis,
  type Row,
} from "./http";

const groups = [
  "facet_type",
  "signal_type",
  "severity",
  "source",
  "user_segment",
  "surface_slug",
  "surface_id",
  "release_sha",
  "status",
  "friction_category",
  "modality",
  "competitor_mentions",
] as const;
const defaultFields = groups.slice(0, 9).filter((f) => f !== "surface_id");
const ordering: Record<string, string> = {
  timestamp: "DateTime64(3)",
  account_arr_usd: "Decimal64(2)",
  latency_ms: "Float32",
  cost_usd: "Decimal64(6)",
  severity: "String",
  source: "String",
  signal_type: "String",
  surface_slug: "String",
  facet_type: "String",
};
export function scopedPql(
  workspaceId: string,
  q: unknown,
  allowed?: string[],
  surfaces?: ReadonlyMap<string, string>,
) {
  const { where, params } = compilePql(z.string().default("").parse(q), workspaceId, surfaces);
  if (!allowed) return { where, params };
  return { where: `(${where}) AND surface_id IN {allowed:Array(UUID)}`, params: { ...params, allowed } };
}
export function selection(actor: string | Principal, input: Row, surfaces?: ReadonlyMap<string, string>) {
  const { from, to } = windowOf(input);
  const restricted = typeof actor !== "string" ? actor.surface_allowlist : undefined;
  const { where, params } = scopedPql(
    typeof actor === "string" ? actor : actor.workspace_id,
    input.q,
    restricted,
    surfaces,
  );
  return {
    where: `${where} AND timestamp >= fromUnixTimestamp64Milli({lo:Int64}) AND timestamp < fromUnixTimestamp64Milli({hi:Int64})`,
    params: { ...params, lo: from, hi: to },
    from,
    to,
    unfiltered: !restricted && !String(input.q ?? "").trim(),
  };
}
type Filter = ReturnType<typeof selection>;

// Slugs are convenient URLs but the sort key starts with workspace_id,
// surface_id. Resolve exact predicates against this tenant before scanning.
// Complex OR / NOT clauses must not restrict unrelated release overlays.
async function lookupSurfaces(actor: Principal, q: unknown) {
  if (typeof q !== "string" || !q.includes("surface")) return;
  const pills = astToPills(parsePql(q)).filter((p) => p.field === "surface" && p.op === "=" && !p.negated);
  const slugs = [...new Set(pills.flatMap((p) => p.values).filter((v) => !v.includes("*")))];
  if (!slugs.length) return;
  return withWorkspace(
    actor.workspace_id,
    async (db) =>
      new Map(
        (
          await db.query<{ slug: string; id: string }>(
            "SELECT slug,id FROM product_surfaces WHERE deleted_at IS NULL AND slug=ANY($1::text[]) AND ($2::uuid[] IS NULL OR id=ANY($2))",
            [slugs, actor.surface_allowlist ?? null],
          )
        ).rows.map((s) => [s.slug, s.id]),
      ),
  );
}
export async function indexedSelection(actor: Principal, input: Row) {
  const surfaces = await lookupSurfaces(actor, input.q);
  const include = surfaces && surfaces.size > 0 ? [...surfaces.values()] : actor.surface_allowlist;
  return { ...selection(actor, input, surfaces), releases: include };
}

function orderOf(input: Row) {
  const [field = "timestamp", direction = "desc"] = String(input.sort ?? "timestamp:desc").split(":");
  if (!Object.hasOwn(ordering, field) || !["asc", "desc"].includes(direction))
    problem(400, "Unsupported signal order");
  return { field, direction };
}

export async function signalPage(filter: Filter, input: Row, signal?: AbortSignal) {
  const { field, direction } = orderOf(input);
  const count = limit(input.limit, 100);
  const cursor = decodeCursor(input.cursor);
  const keyset = cursor
    ? `AND (${field},signal_id) ${direction === "desc" ? "<" : ">"} ({last:${ordering[field]}},{last_id:UUID})`
    : "";
  const page = (lo: number) =>
    chQuery(
      `SELECT * FROM product_signals PREWHERE ${filter.where} ${keyset}
    ORDER BY ${field} ${direction},signal_id ${direction} LIMIT {page:UInt16}`,
      { ...filter.params, lo, page: count + 1, ...(cursor ? { last: cursor[0], last_id: cursor[1] } : {}) },
      signal,
    );
  // Read only the newest granules when the first page is dense. The sentinel
  // row must be present, otherwise the original interval is queried in full.
  const prune =
    !cursor && field === "timestamp" && direction === "desc" && filter.to - filter.from > 36 * 3600000;
  let records = await page(prune ? filter.to - 24 * 3600000 : filter.from);
  if (prune && records.length <= count) records = await page(filter.from);
  const hasMore = records.length > count;
  const signals = records.slice(0, count);
  const last = signals.at(-1);
  const next_cursor = hasMore && last ? cursorOf([last[field], last.signal_id]) : null;
  return { signals, pagination: { limit: count, has_more: hasMore, next_cursor } };
}

function distribution(filter: Filter, input: Row) {
  const buckets = z.coerce.number().int().min(1).max(240).default(60).parse(input.buckets);
  const group = z
    .enum(["facet_type", "signal_type", "severity", "surface_slug", "user_segment"])
    .default("facet_type")
    .parse(input.group_by);
  const width = Math.ceil((filter.to - filter.from) / buckets);
  return { width, group, buckets };
}

async function histogram(filter: Filter, input: Row, signal: AbortSignal) {
  const { width, group, buckets } = distribution(filter, input);
  const result = await chQuery<{ bin: number; category: string; n: number }>(
    `SELECT
    intDiv(toUnixTimestamp64Milli(timestamp)-{lo:Int64},{width:Int64}) AS bin,${group} AS category,count() AS n
    FROM product_signals WHERE ${filter.where} GROUP BY bin,category ORDER BY bin`,
    { ...filter.params, width },
    signal,
  );
  return binsOf(filter, buckets, width, result);
}
function binsOf(
  filter: Filter,
  buckets: number,
  width: number,
  result: { bin: number; category: string; n: number }[],
) {
  const bins = Array.from({ length: buckets }, (_, i) => ({
    timestamp: new Date(filter.from + i * width).toISOString(),
    count: 0,
    groups: Object.create(null) as Record<string, number>,
  }));
  for (const row of result) {
    const bin = bins[row.bin];
    if (!bin) continue;
    bin.count += Number(row.n);
    bin.groups[row.category] = Number(row.n);
  }
  return bins;
}

// Filtered explorations need the exact same raw PQL slice for both aggregates.
// One scan and one snapshot keeps the histogram and facet counts consistent
// during ingestion. Separate facet requests can still use complete-hour rollups.
async function distributions(filter: Filter, input: Row, signal: AbortSignal) {
  if (filter.unfiltered || input.fields)
    return Promise.all([histogram(filter, input, signal), facets(filter, input, signal)]);
  const { group, width, buckets } = distribution(filter, input);
  const choose = (expr: (field: string) => string) =>
    defaultFields
      .slice(0, -1)
      .map((field) => `grouping(${field})=0,${expr(field)}`)
      .concat(expr(defaultFields.at(-1)!))
      .join(",");
  const rows = await chQuery<{ slot: number; field: string; value: string; n: number }>(
    `
    SELECT * FROM (
      SELECT if(grouping(bin)=0,bin,toInt64(-1)) AS slot,
        multiIf(grouping(bin)=0,'histogram',${choose((f) => `'${f}'`)}) AS field,
        multiIf(grouping(bin)=0,toString(${group}),${choose((f) => `toString(${f})`)}) AS value,
        count() AS n
      FROM (SELECT intDiv(toUnixTimestamp64Milli(timestamp)-{lo:Int64},{width:Int64}) AS bin,
        ${defaultFields.join(",")} FROM product_signals WHERE ${filter.where})
      GROUP BY GROUPING SETS ((bin,${group}),${defaultFields.map((f) => `(${f})`).join(",")})
    ) WHERE slot>=0 OR value!='' ORDER BY field,n DESC,value
    LIMIT 25 BY field,slot,if(slot>=0,value,'')`,
    { ...filter.params, width },
    signal,
  );
  const counts: Record<string, { value: string; count: number }[]> = Object.fromEntries(
    defaultFields.map((f) => [f, []]),
  );
  const points: { bin: number; category: string; n: number }[] = [];
  for (const row of rows) {
    if (Number(row.slot) >= 0) points.push({ bin: Number(row.slot), category: row.value, n: Number(row.n) });
    else counts[row.field]?.push({ value: row.value, count: Number(row.n) });
  }
  return [binsOf(filter, buckets, width, points), counts] as const;
}

async function facets(filter: Filter, input: Row, signal: AbortSignal) {
  const fields = input.fields
    ? z.array(z.enum(groups)).min(1).max(groups.length).parse(String(input.fields).split(","))
    : defaultFields;
  const dimensions = [...new Set(fields.filter((field) => field !== "competitor_mentions"))];
  // GROUPING SETS scans the filtered slice once and aggregates LowCardinality
  // columns directly. Expanding rows before filtering breaks CH 24.8 PREWHERE.
  const clauses: string[] = [];
  const hour = 3600000;
  const startHour = Math.ceil(filter.from / hour) * hour,
    endHour = Math.floor(filter.to / hour) * hour;
  const useRollup =
    filter.unfiltered &&
    filter.from >= Date.now() - 90 * 24 * hour &&
    endHour - startHour > 12 * hour &&
    dimensions.every((field) => (defaultFields as readonly string[]).includes(field));
  if (dimensions.length) {
    const select = (expr: (f: string) => string) =>
      dimensions.length === 1
        ? expr(dimensions[0]!)
        : `multiIf(${dimensions
            .slice(0, -1)
            .map((f) => `grouping(${f})=0,${expr(f)}`)
            .join(",")},${expr(dimensions.at(-1)!)})`;
    // Include the two partial boundary hours from raw signals to preserve the
    // exact brush selection when querying pre-aggregated complete hours.
    const cols = dimensions.join(",");
    const source = useRollup
      ? `(
      SELECT ${cols},signal_count AS weight FROM signal_facets_1h
        WHERE workspace_id={pws:UUID} AND bucket_1h>=fromUnixTimestamp64Milli({startHour:Int64})
          AND bucket_1h<fromUnixTimestamp64Milli({endHour:Int64})
      UNION ALL SELECT ${cols},toUInt64(1) AS weight FROM product_signals WHERE ${filter.where}
        AND (timestamp<fromUnixTimestamp64Milli({startHour:Int64}) OR timestamp>=fromUnixTimestamp64Milli({endHour:Int64}))
    )`
      : `product_signals WHERE ${filter.where}`;
    clauses.push(`SELECT ${select((f) => `'${f}'`)} AS field, ${select((f) => `toString(${f})`)} AS value,${useRollup ? "sum(weight)" : "count()"} AS n
      FROM ${source} GROUP BY GROUPING SETS (${dimensions.map((f) => `(${f})`).join(",")})`);
  }
  if (fields.includes("competitor_mentions"))
    clauses.push(`SELECT 'competitor_mentions' AS field,
      toString(arrayJoin(competitor_mentions)) AS value,count() AS n FROM product_signals WHERE ${filter.where} GROUP BY value`);
  const rows = await chQuery<{ field: string; value: string; n: number }>(
    `SELECT * FROM (${clauses.join(" UNION ALL ")})
    WHERE value!='' ORDER BY field,n DESC,value LIMIT 25 BY field`,
    { ...filter.params, startHour, endHour },
    signal,
  );
  const out: Record<string, { value: string; count: number }[]> = Object.fromEntries(
    fields.map((f) => [f, []]),
  );
  for (const row of rows) out[row.field]?.push({ value: row.value, count: Number(row.n) });
  return out;
}

function cancellation(r: FastifyRequest, reply: FastifyReply) {
  const controller = new AbortController();
  r.raw.once("aborted", () => controller.abort());
  reply.raw.once("close", () => controller.abort());
  return controller.signal;
}

async function explore(r: FastifyRequest, reply: FastifyReply) {
  const p = auth(r, "signals:read");
  const input = r.method === "GET" ? query(r) : body(r),
    filter = await indexedSelection(p, input);
  const signal = cancellation(r, reply);
  const start = performance.now();
  const timing: string[] = [];
  const measure = async <T>(name: string, request: Promise<T>) => {
    const result = await request;
    timing.push(name + ";dur=" + (performance.now() - start).toFixed(2));
    return result;
  };
  const [page, [series, counts], releases] = await Promise.all([
    measure("page", signalPage(filter, input, signal)),
    measure("distributions", distributions(filter, input, signal)),
    measure(
      "releases",
      withWorkspace(p.workspace_id, async (db) =>
        (
          await db.query(
            `SELECT id,title,deployed_at,version_tag,commit_sha,surface_id
      FROM releases WHERE deployed_at >= $1 AND deployed_at < $2 AND ($3::uuid[] IS NULL OR surface_id=ANY($3))
      ORDER BY deployed_at DESC,id DESC LIMIT 50`,
            [new Date(filter.from), new Date(filter.to), filter.releases],
          )
        ).rows.reverse(),
      ),
    ),
  ]);
  reply.header("Server-Timing", timing.join(", "));
  return {
    ...page,
    histogram: series,
    facets: counts,
    releases,
    pagination: { ...page.pagination, total: series.reduce((n, row) => n + row.count, 0) },
    compiled_filters: astToPills(parsePql(String(input.q ?? ""))),
  };
}

const csvValue = (v: unknown) => {
  const s = v === null ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
  const safe = typeof v === "string" && /^[\s]*[=+\-@\r\t\n]/.test(s) ? "'" + s : s;
  return '"' + safe.replaceAll('"', '""') + '"';
};
async function* exportSignals(filter: Filter, input: Row, signal: AbortSignal) {
  const maxRows = z.coerce.number().int().min(1).max(50000).default(50000).parse(input.max_rows);
  let remaining = maxRows,
    cursor: string | null = null,
    header: string[] = [];
  do {
    const page = await signalPage(filter, { ...input, limit: Math.min(500, remaining), cursor }, signal);
    for (const row of page.signals) {
      if (input.format === "csv") {
        if (!header.length) {
          header = Object.keys(row);
          yield header.join(",") + "\r\n";
        }
        yield header.map((key) => csvValue(row[key])).join(",") + "\r\n";
      } else yield JSON.stringify(row) + "\n";
    }
    remaining -= page.signals.length;
    cursor = page.pagination.next_cursor;
  } while (cursor && remaining > 0 && !signal.aborted);
}

export function signalRoutes(app: FastifyInstance) {
  const streams = new Set<() => void>();
  app.addHook("preClose", async () => {
    for (const close of streams) close();
  });
  app.get("/v1/signals/explore", explore);
  app.post("/v1/signals/explore", explore);
  app.get("/v1/signals", async (r, reply) => {
    const input = query(r);
    const page = await signalPage(
      await indexedSelection(auth(r, "signals:read"), input),
      input,
      cancellation(r, reply),
    );
    if (page.pagination.next_cursor) reply.header("X-Next-Cursor", page.pagination.next_cursor);
    return page.signals;
  });
  app.get("/v1/signals/histogram", async (r, reply) =>
    histogram(await indexedSelection(auth(r, "signals:read"), query(r)), query(r), cancellation(r, reply)),
  );
  app.get("/v1/signals/facets", async (r, reply) =>
    facets(await indexedSelection(auth(r, "signals:read"), query(r)), query(r), cancellation(r, reply)),
  );
  app.get("/v1/signals/:id", async (r) => {
    const p = auth(r, "signals:read");
    const { where, params } = scopedPql(p.workspace_id, "", p.surface_allowlist);
    const record = found(
      (
        await chQuery(`SELECT * FROM product_signals WHERE ${where} AND signal_id={id:UUID} LIMIT 1`, {
          ...params,
          id: idOf(r),
        })
      )[0],
    );
    const traces = record.trace_id
      ? await chQuery(
          "SELECT * FROM ai_eval_traces WHERE workspace_id={ws:UUID} AND surface_id={surface:UUID} AND trace_id={trace:String} ORDER BY timestamp DESC LIMIT 50",
          { ws: p.workspace_id, surface: record.surface_id, trace: record.trace_id },
        )
      : [];
    return { ...record, ai_eval_trace: traces[0] ?? null, ai_eval_traces: traces };
  });
  app.post("/v1/signals/export", async (r, reply) => {
    const p = auth(r, "signals:read");
    requireRole(p, "engineer");
    const input = body(r),
      filter = await indexedSelection(p, input);
    orderOf(input);
    const format = z.enum(["csv", "ndjson"]).default("ndjson").parse(input.format);
    z.coerce.number().int().min(1).max(50000).optional().parse(input.max_rows);
    reply
      .header("Content-Disposition", `attachment; filename="signals.${format}"`)
      .type(format === "csv" ? "text/csv" : "application/x-ndjson");
    return reply.send(Readable.from(exportSignals(filter, input, cancellation(r, reply))));
  });
  app.get("/v1/signals/stream", async (r, reply) => {
    const actor = auth(r, "signals:read");
    if (streams.size >= 100)
      problem(429, "Live stream capacity reached. Retry shortly.", "RATE_LIMIT_EXCEEDED");
    const q = query(r).q;
    const { where, params } = scopedPql(
      actor.workspace_id,
      q,
      actor.surface_allowlist,
      await lookupSurfaces(actor, q),
    );
    const cursor = decodeCursor(r.headers["last-event-id"]);
    const now = Date.now(),
      resume =
        cursor &&
        typeof cursor[0] === "number" &&
        Number.isSafeInteger(cursor[0]) &&
        cursor[0] > now - 300000 &&
        cursor[0] <= now;
    let last = resume ? Number(cursor[0]) : now,
      key = resume ? cursor[1] : "00000000-0000-0000-0000-000000000000",
      busy = false;
    const signal = cancellation(r, reply);
    const close = () => reply.raw.end("retry: 2500\n\n");
    streams.add(close);
    reply.hijack();
    reply.raw.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache",
      "X-Accel-Buffering": "no",
    });
    reply.raw.write(`: connected\nid: ${cursorOf([last, key])}\n\n`);
    const heartbeat = setInterval(() => reply.raw.write(": ping\n\n"), 15000);
    const poll = async () => {
      if (busy || signal.aborted || reply.raw.writableNeedDrain) return;
      busy = true;
      try {
        const rows = await chQuery(
          `SELECT *,toUnixTimestamp64Milli(ingested_at) AS batch_ms FROM product_signals
          WHERE ${where} AND (ingested_at,signal_id) > (fromUnixTimestamp64Milli({since:Int64}),{key:UUID})
          ORDER BY ingested_at,signal_id LIMIT 250`,
          { ...params, since: last, key },
          signal,
        );
        for (const row of rows) {
          last = Number(row.batch_ms);
          key = String(row.signal_id);
          if (!reply.raw.write(`id: ${cursorOf([last, key])}\ndata: ${JSON.stringify(row)}\n\n`)) break;
        }
        if (rows.length === 250) setImmediate(() => void poll());
      } catch {
        reply.raw.end();
      } finally {
        busy = false;
      }
    };
    // A wake-up carries no record data. Re-read matching rows with the same
    // workspace, surface and PQL predicates as normal queries.
    const sub = redis?.duplicate({ lazyConnect: true });
    sub?.on("error", () => undefined);
    const config = "prodspan:pubsub:config:" + actor.workspace_id;
    sub?.on("message", (channel, text) => {
      if (channel !== config) return void poll();
      try {
        const event = JSON.parse(text);
        if ((actor.api_key_id && event.api_key_id === actor.api_key_id) || event.user_id === actor.user_id)
          close();
      } catch {
        /* Ignore malformed notifications. */
      }
    });
    void sub?.subscribe("prodspan:pubsub:live:" + actor.workspace_id, config).catch(() => undefined);
    const timer = setInterval(() => void poll(), 5000);
    if (resume) void poll();
    // Force periodic reauthentication on reconnect, including key revocation.
    const expiry = setTimeout(() => reply.raw.end(), 60000);
    reply.raw.once("close", () => {
      streams.delete(close);
      sub?.disconnect();
      clearInterval(timer);
      clearInterval(heartbeat);
      clearTimeout(expiry);
    });
  });
}
