import { createHash } from "node:crypto";
import type { Client } from "../packages/db/src/management.ts";

export const day = 86_400_000;
export const epoch = Math.floor(Date.now() / 60_000) * 60_000;
export const ago = (days: number) => new Date(epoch - days * day).toISOString();
export const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export const json = JSON.stringify;

// Stable IDs keep demo permalinks valid across refreshes. Values are always
// bound separately. Table and column names come solely from this fixture.
export const forWorkspace = (workspace: string) =>
  async function insert(db: Client, table: string, values: Record<string, unknown>) {
    const row: Record<string, unknown> =
      table === "users" || table === "workspaces" ? values : { ...values, workspace_id: workspace };
    const columns = Object.keys(row);
    if (![table, ...columns].every((s) => /^[a-z_0-9]+$/.test(s)))
      throw new Error("Invalid fixture identifier");
    await db.query(
      `INSERT INTO ${table} (${columns.join(",")}) VALUES (${columns.map((_, i) => "$" + (i + 1)).join(",")})`,
      Object.values(row),
    );
  };
