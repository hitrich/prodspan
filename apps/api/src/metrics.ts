import type { FastifyInstance } from "fastify";
import { auth } from "./auth";
import { redis, requireRole } from "./http";

const bounds = [0.005, 0.01, 0.025, 0.05, 0.1, 0.15, 0.25, 0.35, 0.5, 1, 2.5, 5, 10, 30, Infinity];
const metric = "prodspan_http_request_duration_seconds";
type Histogram = { counts: number[]; sum: number };

// Keys only use registered routes, never request URLs, tenant IDs or credentials.
export function registerMetrics(app: FastifyInstance) {
  const histograms = new Map<string, Histogram>();
  app.addHook("onSend", async (_r, reply, payload) => {
    const parts = reply.getHeader("Server-Timing");
    reply.header("Server-Timing", "app;dur=" + reply.elapsedTime.toFixed(2) + (parts ? ", " + parts : ""));
    return payload;
  });
  app.addHook("onResponse", async (r, reply) => {
    const route = r.routeOptions.url;
    if (!route || route === "/metrics") return;
    const labels = `route=${JSON.stringify(route)},status="${reply.statusCode}"`;
    let hist = histograms.get(labels);
    if (!hist) {
      hist = { counts: bounds.map(() => 0), sum: 0 };
      histograms.set(labels, hist);
    }
    const seconds = reply.elapsedTime / 1000;
    hist.sum += seconds;
    for (const [i, bound] of bounds.entries()) if (seconds <= bound) hist.counts[i] = hist.counts[i]! + 1;
  });
  app.get("/metrics", async (r, reply) => {
    const p = auth(r, "admin:all");
    requireRole(p, "owner");
    const lines = [`# HELP ${metric} API request duration in seconds.`, `# TYPE ${metric} histogram`];
    for (const [labels, hist] of histograms) {
      for (const [i, bound] of bounds.entries())
        lines.push(`${metric}_bucket{${labels},le="${isFinite(bound) ? bound : "+Inf"}"} ${hist.counts[i]}`);
      lines.push(`${metric}_count{${labels}} ${hist.counts.at(-1)}`, `${metric}_sum{${labels}} ${hist.sum}`);
    }
    if (redis) {
      const [info, lag] = await Promise.all([
        redis.info("memory").catch(() => ""),
        redis.llen("prodspan:ingest-signals:wait").catch(() => null),
      ]);
      const used = Number(/^used_memory:(\d+)/m.exec(info)?.[1]);
      const max = Number(/^maxmemory:(\d+)/m.exec(info)?.[1]);
      if (Number.isFinite(used) && max > 0)
        lines.push("# TYPE prodspan_redis_memory_ratio gauge", "prodspan_redis_memory_ratio " + used / max);
      if (lag !== null)
        lines.push(
          "# TYPE prodspan_ingest_stream_lag_entries gauge",
          "prodspan_ingest_stream_lag_entries " + lag,
        );
    }
    reply.type("text/plain; version=0.0.4; charset=utf-8");
    return lines.join("\n") + "\n";
  });
}
