import pg, { type Client } from "pg";
import { execute, type QueryParams } from "./clickhouse.ts";

export async function administrative<T>(run: (client: Client) => Promise<T>) {
  if (!process.env.DATABASE_ADMIN_URL)
    throw new Error("Set DATABASE_ADMIN_URL for administrative operations");
  const client = new pg.Client({ connectionString: process.env.DATABASE_ADMIN_URL });
  await client.connect();
  try {
    // Serializes migrations and fixture replacement across containers and CLI clients.
    await client.query("select pg_advisory_lock(hashtext('prodspan:bootstrap'))");
    return await run(client);
  } finally {
    await client.end();
  }
}
export type { Client } from "pg";
export async function chAdmin(sql: string, params: QueryParams = {}) {
  return execute("admin", sql, params, undefined, "default");
}
