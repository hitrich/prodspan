import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { createStore } from "../../local/store.cjs";
import { importProjects } from "./legacy.mts";
import { bootstrap, close, Pool } from "./pg.mts";

const migrations = resolve(import.meta.dirname, "../../../packages/db/migrations/postgres");

test("an upgrade copies personal projects once, keeps their links isolated, and never writes to 0.2", async () => {
  const directory = await mkdtemp(join(tmpdir(), "ProdSpan upgrade "));
  const data = join(directory, "workspace");
  const file = join(directory, "local-workspace", "state.json");
  try {
    const { userId, workspaceId } = await bootstrap(data, migrations);
    const upgrade = () => importProjects(data, userId, workspaceId);
    assert.equal(await upgrade(), 0);
    const store = createStore(directory);
    assert.equal(await upgrade(), 0, "skip the built-in sample");
    const projectId = store.dispatch({
      type: "createProject",
      name: "An editor",
      audience: "Writers",
    }).activeProjectId;
    const add = (collection: string, patch: object) =>
      store
        .dispatch({ type: "add", projectId, collection, patch })
        .projects.find((p: { id: string }) => p.id === projectId)[collection][0];
    const note = add("feedback", { customer: "Ann", source: "Email", text: "Don't lose 🌏 drafts" });
    const idea = add("ideas", { title: "Draft history", status: "build", feedbackIds: [note.id] });
    add("experiments", {
      title: "Editor test",
      metric: "Saves",
      target: "20",
      result: "10",
      decision: "Try again",
    });
    add("tasks", { title: "Test the update", done: true });
    add("tasks", { title: "Write the guide" });
    store.dispatch({
      type: "updateProject",
      projectId,
      patch: { brief: { ideaId: idea.id, problem: "Undo is hard." } },
    });
    store.importData(store.exportData());
    const original = await readFile(file, "utf8");
    await writeFile(file, "damaged");
    assert.equal(await upgrade(), 0);
    assert.equal(await readFile(file, "utf8"), "damaged");

    // Valid 0.2 text can contain a NUL, which PostgreSQL rejects. A failure in
    // a later project must leave neither an earlier project nor a marker.
    const invalid = JSON.parse(original);
    invalid.projects.find((p: { id: string }) => p.id === projectId).feedback[0].text += "\0";
    await writeFile(file, JSON.stringify(invalid));
    assert.equal(await upgrade(), 0);
    await writeFile(file, original);
    assert.equal(await upgrade(), 2);

    await close();
    await bootstrap(data, migrations);
    assert.equal(await upgrade(), 0, "a restart must not import duplicates");
    assert.equal(await readFile(file, "utf8"), original);
    const db = await new Pool().connect();
    try {
      await db.query("BEGIN");
      await db.query("SELECT set_config('app.current_workspace_id', $1::uuid::text, true)", [workspaceId]);
      assert.equal((await db.query("SELECT * FROM product_surfaces")).rowCount, 2);
      assert.equal(
        (await db.query("SELECT * FROM audit_logs WHERE action='desktop.import_0_2'")).rowCount,
        1,
      );
      assert.equal((await db.query("SELECT * FROM opportunity_nodes")).rowCount, 4);
      const copied = await db.query(`
        SELECT i.title, i.summary, n.evidence_summary, x.assumption_hypothesis, d.content_markdown,
               l.non_code_ops_checklist_json AS checks
        FROM product_surfaces s
        JOIN clustered_issues i ON i.surface_id=s.id
        JOIN opportunity_nodes n ON n.surface_id=s.id AND n.evidence_summary->>'issue_id'=i.id::text
        JOIN opportunity_nodes x ON x.surface_id=s.id AND x.node_kind='assumption_test'
        JOIN strategic_bets b ON b.surface_id=s.id AND b.opportunity_node_id=n.id
        JOIN spec_documents d ON d.bet_id=b.id AND i.id=ANY(d.linked_issue_ids)
        JOIN gtm_launch_blueprints l ON l.target_entity_id=b.id
      `);
      assert.equal(copied.rowCount, 2);
      for (const row of copied.rows) {
        assert.equal(row.title, "Don't lose 🌏 drafts");
        assert.match(row.summary, /Ann · Email/);
        assert.equal(row.evidence_summary.original_status, "build");
        assert.equal(row.assumption_hypothesis.decision, "Try again");
        assert.match(row.content_markdown, /Writers/);
        assert.match(row.content_markdown, /Undo is hard/);
        assert.equal(row.checks[0].status, "todo");
        assert.equal(row.checks[1].status, "done");
      }
      await db.query("COMMIT");
    } finally {
      db.release();
    }
  } finally {
    await close();
    await rm(directory, { recursive: true, force: true });
  }
});
