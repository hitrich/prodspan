import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { administrative, chAdmin, type Client } from "./management.ts";

async function* migrations(engine: "postgres" | "clickhouse") {
  const base = new URL("../migrations/" + engine + "/", import.meta.url);
  for (const version of (await readdir(base)).filter((f) => /^\d+_[a-z0-9_]+\.sql$/.test(f)).sort()) {
    const sql = await readFile(new URL(version, base), "utf8");
    yield { sql, version, checksum: createHash("sha256").update(sql).digest("hex") };
  }
}

async function migratePG(db: Client) {
  await db.query(`
    CREATE SCHEMA IF NOT EXISTS prodspan_meta;
    CREATE TABLE IF NOT EXISTS prodspan_meta.schema_migrations (
      version text PRIMARY KEY, checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  for await (const { sql, version, checksum } of migrations("postgres")) {
    const { rows } = await db.query<{ checksum: string }>(
      "SELECT checksum FROM prodspan_meta.schema_migrations WHERE version=$1",
      [version],
    );
    if (rows[0]) {
      if (rows[0].checksum !== checksum) throw new Error("Changed migration: " + version);
      continue;
    }
    await db.query("BEGIN");
    try {
      await db.query(sql);
      await db.query("INSERT INTO prodspan_meta.schema_migrations(version,checksum) VALUES($1,$2)", [
        version,
        checksum,
      ]);
      await db.query("COMMIT");
      console.info("PostgreSQL applied", version);
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
  }

  const runtime = new URL(process.env.DATABASE_URL ?? "");
  if (runtime.username !== "prodspan_app" || !runtime.password)
    throw new Error("Expected DATABASE_URL for prodspan_app");
  const {
    rows: [runtimeRole],
  } = await db.query(
    "SELECT rolsuper,rolbypassrls,rolcreatedb,rolcreaterole FROM pg_roles WHERE rolname='prodspan_app'",
  );
  if (!runtimeRole || Object.values(runtimeRole).some(Boolean))
    throw new Error("prodspan_app must be a restricted, non-bypass role");
  if (process.env.PRODSPAN_MANAGED_DATABASE === "true") return;
  // Only provision on first run. Password rotation is an explicit operator action.
  const { rows } = await db.query(
    "SELECT rolpassword IS NULL AS needs_password FROM pg_authid WHERE rolname='prodspan_app'",
  );
  if (rows[0]?.needs_password) {
    const {
      rows: [stmt],
    } = await db.query("SELECT format('ALTER ROLE prodspan_app PASSWORD %L', $1::text) AS sql", [
      decodeURIComponent(runtime.password),
    ]);
    await db.query(stmt.sql);
  }
}

async function migrateCH() {
  await chAdmin("CREATE DATABASE IF NOT EXISTS prodspan");
  await chAdmin(`CREATE TABLE IF NOT EXISTS prodspan.schema_migrations
    (version String, checksum String, applied_at DateTime64(3,'UTC') DEFAULT now64(3))
    ENGINE=MergeTree ORDER BY version`);
  for await (const { sql, version, checksum } of migrations("clickhouse")) {
    const applied = await chAdmin(
      "SELECT checksum FROM prodspan.schema_migrations WHERE version={version:String} LIMIT 1",
      { version },
    );
    if (applied) {
      if (applied !== checksum) throw new Error("Changed migration: " + version);
      continue;
    }
    // Each ClickHouse DDL is independently idempotent. A terminator goes at EOL.
    for (const command of sql.split(/;[ \t]*(?:\n|$)/u)) {
      if (command.trim()) await chAdmin(command);
    }
    await chAdmin(
      "INSERT INTO prodspan.schema_migrations (version,checksum) SELECT {version:String},{checksum:String}",
      { version, checksum },
    );
    console.info("ClickHouse applied", version);
  }
}

const engine = process.argv[2];
if (engine && !["pg", "ch"].includes(engine)) throw new Error("Expected pg, ch or no argument");
await administrative(async (db) => {
  if (engine !== "ch") await migratePG(db);
  if (engine !== "pg") await migrateCH();
});
