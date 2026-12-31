// Desktop-only alias for the small pg.Pool interface used in packages/db.
// PGlite runs in the API process. It never accepts database connections.
import { createHash, randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";
import { mkdir, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { PGlite, types } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { citext } from "@electric-sql/pglite/contrib/citext";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { pgcrypto } from "@electric-sql/pglite/contrib/pgcrypto";
import { vector } from "@electric-sql/pglite-pgvector";

const workspaceId = "01950000-0000-7000-8000-000000000001";
const userId = "01950000-0000-7000-8000-000000000002";

let database: PGlite | undefined;
let idle = Promise.resolve();

async function migrate(db: PGlite, folder: string) {
  const files = (await readdir(folder)).filter((file) => /^\d+_[a-z0-9_]+\.sql$/.test(file)).sort();
  if (!files.length) throw Error("The desktop database migrations are missing.");
  await db.exec(`
    CREATE SCHEMA IF NOT EXISTS prodspan_meta;
    CREATE TABLE IF NOT EXISTS prodspan_meta.schema_migrations (
      version text PRIMARY KEY, checksum text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    );
  `);
  const applied = await db.query<{ version: string; checksum: string }>(
    "SELECT version, checksum FROM prodspan_meta.schema_migrations ORDER BY version",
  );
  if (applied.rows.some((entry, index) => files[index] !== entry.version)) {
    throw Error("This workspace needs a newer version of ProdSpan.");
  }
  for (const [index, file] of files.entries()) {
    const sql = await readFile(join(folder, file), "utf8");
    const digest = createHash("sha256").update(sql).digest("hex");
    if (index < applied.rows.length) {
      if (applied.rows[index].checksum !== digest) throw Error("Changed migration: " + file);
      continue;
    }
    await db.transaction(async (tx) => {
      await tx.exec(sql);
      await tx.query("INSERT INTO prodspan_meta.schema_migrations(version,checksum) VALUES($1,$2)", [
        file,
        digest,
      ]);
    });
  }
}

async function seed(db: PGlite) {
  // The owner belongs to this OS profile. No password, external sign-in or
  // anonymous demo principal is needed. Never reset existing settings on launch.
  const found = await db.query("SELECT 1 FROM workspaces WHERE id=$1", [workspaceId]);
  if (found.rows.length) return false;
  await db.transaction(async (tx) => {
    await tx.exec("ALTER TABLE workspaces ALTER COLUMN activation_tier SET DEFAULT 'full_lifecycle'");
    await tx.query("INSERT INTO workspaces(id,name,slug) VALUES ($1,'My workspace','my-workspace')", [
      workspaceId,
    ]);
    await tx.query(
      `INSERT INTO users(id,email,full_name,oidc_provider,oidc_subject)
       VALUES ($1,'owner@desktop.invalid','Local owner','urn:prodspan:desktop',$2)`,
      [userId, randomUUID()],
    );
    await tx.query("INSERT INTO workspace_members(workspace_id,user_id,role) VALUES ($1,$2,'owner')", [
      workspaceId,
      userId,
    ]);
  });
  return true;
}

export async function bootstrap(dataDirectory: string, migrations: string) {
  if (database) throw Error("This process already has an open workspace.");
  const dataDir = join(dataDirectory, "postgres");
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const db = await PGlite.create({
    dataDir,
    extensions: { btree_gist, citext, pg_trgm, pgcrypto, vector },
    // Match node-postgres: maintain precision for bigint and return bytea
    // as Buffer for encrypted model configuration and connector secrets.
    parsers: {
      [types.INT8]: String,
      [types.BYTEA]: (value: string) => Buffer.from(value.slice(2), "hex"),
    },
  });
  try {
    await migrate(db, migrations);
    // Connection permissions use enum arrays created by the migrations.
    // Register their codecs on first launch, before any workspace writes.
    await db.refreshArrayTypes();
    // Desktop owners can set their own estimates for BYOK provider costs.
    await db.exec("ALTER TABLE ai_connections ADD COLUMN IF NOT EXISTS estimated_prices JSONB");
    const created = await seed(db);
    await db.exec(`
      SET SESSION AUTHORIZATION prodspan_app;
      SET hnsw.ef_search = 64;
      SET hnsw.iterative_scan = relaxed_order;
      SET hnsw.max_scan_tuples = 20000;
    `);
    const role = await db.query(`
      SELECT 1 FROM pg_roles WHERE rolname=current_user AND rolname='prodspan_app'
        AND NOT (rolsuper OR rolbypassrls OR rolcreatedb OR rolcreaterole)
    `);
    if (!role.rows.length) throw Error("The workspace database role is misconfigured.");
    database = db;
    return { workspaceId, userId, created };
  } catch (error) {
    await db.close();
    throw error;
  }
}

export async function close() {
  const db = database;
  if (!db) return;
  database = undefined;
  await idle;
  await db.close();
}

export class Pool extends EventEmitter {
  // Each checked-out client has exclusive use of the single PostgreSQL
  // session through COMMIT/ROLLBACK, including asynchronous workspace code.
  // Serializing individual statements alone would mix tenant settings.
  async connect() {
    const db = database;
    if (!db) throw Error("The workspace database is closed.");
    const previous = idle;
    let unlock!: () => void;
    idle = new Promise<void>((resolve) => {
      unlock = resolve;
    });
    await previous;
    let released = false;
    let inTransaction = false;
    return {
      async query(sql: string, values: unknown[] = []) {
        if (released) throw Error("The database client was released.");
        const result = await db.query(sql, values.map((value) => value ?? null));
        if (result.command === "BEGIN") inTransaction = true;
        if (result.command === "COMMIT" || result.command === "ROLLBACK") inTransaction = false;
        return result;
      },
      release() {
        if (released) return;
        released = true;
        if (inTransaction) {
          void db.exec("ROLLBACK").then(unlock, () => {
            // A subsequent request must never inherit an abandoned transaction.
            void db.close().finally(unlock);
          });
        } else unlock();
      },
    };
  }

  async query(sql: string, values?: unknown[]) {
    const client = await this.connect();
    try {
      return await client.query(sql, values);
    } finally {
      client.release();
    }
  }

  end() {
    return close();
  }
}

export default { Pool };
