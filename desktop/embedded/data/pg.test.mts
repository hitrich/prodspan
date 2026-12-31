import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { test } from "node:test";
import { bootstrap, close, Pool } from "./pg.mts";

const migrations = resolve(import.meta.dirname, "../../../packages/db/migrations/postgres");
const pool = new Pool();

async function selectWorkspace(id: string) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.current_workspace_id', $1::uuid::text, true)", [id]);
    return client;
  } catch (error) {
    client.release();
    throw error;
  }
}

test("the desktop owner keeps the real product schema and isolated workspace settings across launches", async () => {
  const directory = await mkdtemp(resolve(tmpdir(), "ProdSpan desktop data "));
  try {
    const { workspaceId, userId, created } = await bootstrap(directory, migrations);
    assert.equal(created, true);
    const owner = await pool.query("SELECT * FROM prodspan_user_memberships($1)", [userId]);
    assert.equal(owner.rows[0].role, "owner");
    assert.equal(owner.rows[0].workspace_id, workspaceId);
    assert.equal((await pool.query("SELECT * FROM workspaces")).rowCount, 0);
    const bytes = Buffer.from([0, 1, 0x7f, 0xff]);
    const stored = await pool.query("SELECT $1::bytea AS data, $2::bigint AS number", [bytes, "9007199254740993"]);
    assert.deepEqual(stored.rows[0].data, bytes);
    assert.equal(stored.rows[0].number, "9007199254740993");

    const first = await selectWorkspace(workspaceId);
    const secondId = randomUUID();
    // Simulate overlapping requests from two windows. The second transaction
    // must wait for the first rather than changing its workspace setting.
    const secondRequest = selectWorkspace(secondId);
    try {
      const project = await first.query("SELECT activation_tier FROM workspaces");
      assert.equal(project.rows[0].activation_tier, "full_lifecycle");
      const added = await first.query(
        `INSERT INTO ai_connections(workspace_id,name,connection_kind,provider_or_agent,estimated_prices,allowed_entity_scopes)
         VALUES ($1,'My provider','byok_api','openai',$2,$3) RETURNING allowed_entity_scopes`,
        [workspaceId, JSON.stringify([2, 0.2, 6]), []],
      );
      assert.deepEqual(added.rows[0].allowed_entity_scopes, []);
      const updated = await first.query(
        "UPDATE ai_connections SET allowed_entity_scopes=$1 RETURNING allowed_entity_scopes",
        [["product_surface", "clustered_issue"]],
      );
      assert.deepEqual(updated.rows[0].allowed_entity_scopes, ["product_surface", "clustered_issue"]);
      await first.query("UPDATE workspaces SET activation_tier='core_pulse', name='First product'");
      await first.query("COMMIT");
    } finally {
      first.release();
    }
    const second = await secondRequest;
    try {
      assert.equal((await second.query("SELECT * FROM workspaces")).rowCount, 0);
      const result = await second.query(
        "INSERT INTO workspaces(id,name,slug) VALUES ($1,'New product','new-product') RETURNING activation_tier",
        [secondId],
      );
      assert.equal(result.rows[0].activation_tier, "full_lifecycle");
      await second.query("COMMIT");
    } finally {
      second.release();
    }
    const interrupted = await selectWorkspace(workspaceId);
    try {
      await interrupted.query("UPDATE workspaces SET name='Uncommitted change'");
    } finally {
      interrupted.release();
    }
    assert.equal((await pool.query("SELECT * FROM workspaces")).rowCount, 0);
    await close();
    const reopened = await bootstrap(directory, migrations);
    assert.deepEqual(reopened, { workspaceId, userId, created: false });
    const last = await selectWorkspace(workspaceId);
    try {
      assert.deepEqual((await last.query("SELECT name,activation_tier FROM workspaces")).rows, [
        { name: "First product", activation_tier: "core_pulse" },
      ]);
      assert.deepEqual((await last.query("SELECT estimated_prices FROM ai_connections")).rows, [
        { estimated_prices: [2, 0.2, 6] },
      ]);
      await last.query("COMMIT");
    } finally {
      last.release();
    }
  } finally {
    await close();
    await rm(directory, { recursive: true, force: true });
  }
});
