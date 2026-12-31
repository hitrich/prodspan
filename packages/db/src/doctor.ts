import { connect } from "node:net";
import { connect as tlsConnect } from "node:tls";
import { pool, chQuery, closeDb } from "./index.ts";

class Diagnostic extends Error {}

// This probe uses only the same runtime credentials as the applications.
// Never print connection strings, raw server responses or provider settings.
async function postgres() {
  const {
    rows: [settings],
  } = await pool.query(`
    SELECT current_setting('server_version_num')::int AS version,
      current_setting('shared_buffers') AS cache, current_user AS role,
      (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname=current_user) AS unsafe,
      (SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r'
       AND relrowsecurity AND relforcerowsecurity)::int AS secured,
      (SELECT jsonb_object_agg(extname,extversion) FROM pg_extension) AS extensions`);
  if (settings.version < 170000) throw new Diagnostic("PostgreSQL 17 or newer is required");
  if (settings.unsafe || settings.role !== "prodspan_app") {
    throw new Diagnostic("Set DATABASE_URL to the restricted prodspan_app role");
  }
  for (const ext of ["pgcrypto", "citext", "pg_trgm", "vector"]) {
    if (!settings.extensions[ext])
      throw new Diagnostic(`Missing ${ext}. Install the extension and run db:migrate`);
  }
  const [major, minor] = String(settings.extensions.vector).split(".").map(Number);
  if (!major && (minor ?? 0) < 8)
    throw new Diagnostic("Update the vector extension to 0.8.0 or newer for iterative HNSW scans");
  if (settings.secured < 41) throw new Diagnostic("Run db:migrate and check tenant policies with db:verify");
  return `pgvector ${settings.extensions.vector}, ${settings.secured} protected tables, ${settings.cache} shared buffers`;
}

async function clickhouse() {
  const [row] = await chQuery(`SELECT version() AS version, currentUser() AS role,
    getSetting('readonly') AS ro, getSetting('max_memory_usage') AS cap,
    getSetting('max_execution_time') AS timeout`);
  if (row?.role !== "prodspan_query_ro" || Number(row?.ro) !== 1) {
    throw new Diagnostic("Set CLICKHOUSE_USER to the prodspan_query_ro profile");
  }
  const mb = Number(row.cap) / 1048576;
  if (!mb || mb > 512 || !Number(row.timeout) || Number(row.timeout) > 5) {
    throw new Diagnostic("Apply the reader limits under infra/docker/clickhouse/users.d");
  }
  for (const table of [
    "product_signals",
    "ai_eval_traces",
    "signal_facets_1h",
    "surface_metrics_1h",
    "surface_metrics_1m",
    "ai_eval_rollups_1h",
  ]) {
    await chQuery(`SELECT * FROM ${table} LIMIT 0`);
  }
  await chQuery("SELECT eval_total, eval_score_count FROM ai_eval_rollups_1h LIMIT 0");
  return `${row.version}, read-only, ${mb} MiB per query, ${row.timeout}s timeout`;
}

// A fixed, read-only RESP probe keeps this package independent of the job queue.
// ECHO terminates the response without waiting for the server to close the socket.
async function valkey() {
  const url = new URL(process.env.REDIS_URL ?? "");
  if (!["redis:", "rediss:"].includes(url.protocol)) throw new Diagnostic("Expected redis:// or rediss://");
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const options = { host, port: Number(url.port || 6379) };
  const socket = url.protocol === "rediss:" ? tlsConnect({ ...options, servername: host }) : connect(options);
  const command = (...items: string[]) =>
    `*${items.length}\r\n` + items.map((s) => `$${Buffer.byteLength(s)}\r\n${s}\r\n`).join("");
  const auth = url.password
    ? command("AUTH", decodeURIComponent(url.username || "default"), decodeURIComponent(url.password))
    : "";
  try {
    socket.setTimeout(5000, () => socket.destroy(new Diagnostic("Valkey timeout")));
    socket.setEncoding("utf8");
    socket.write(
      auth +
        command("PING") +
        command("INFO", "memory") +
        command("INFO", "persistence") +
        command("ECHO", "probe-end"),
    );
    let response = "";
    for await (const chunk of socket) {
      response += chunk;
      if (response.length > 131072 || response.endsWith("\r\nprobe-end\r\n")) break;
    }
    if (!response.includes("+PONG\r\n")) throw new Diagnostic("Check REDIS_URL credentials");
    if (!response.includes("maxmemory_policy:noeviction\r\n") || !response.includes("aof_enabled:1\r\n")) {
      throw new Diagnostic("Valkey requires noeviction and AOF for reliable background jobs");
    }
    const bytes = Number(response.match(/^used_memory:(\d+)/m)?.[1]);
    const cap = Number(response.match(/^maxmemory:(\d+)/m)?.[1]);
    if (!cap || !bytes) throw new Diagnostic("Set Valkey maxmemory below its container memory limit");
    if (bytes / cap >= 0.8) throw new Diagnostic("Queue memory at or above 80%. Check worker backlog");
    return `AOF, noeviction, ${Math.round((bytes * 100) / cap)}% of ${cap / 1048576} MiB`;
  } finally {
    socket.destroy();
  }
}

for (const [name, check] of Object.entries({ postgres, clickhouse, valkey })) {
  const start = performance.now();
  try {
    const details = await check();
    console.info(`${name} OK (${Math.round(performance.now() - start)} ms) · ${details}`);
  } catch (error) {
    // Only print the actionable messages authored above.
    const detail =
      error instanceof Diagnostic
        ? error.message
        : "Check service health, . infra/dev-env.sh and pnpm db:migrate";
    console.error(`${name} unavailable. ${detail}`);
    process.exitCode = 1;
  }
}
await closeDb();
