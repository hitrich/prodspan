const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const { createStore, MAX_BYTES } = require("./store.cjs");

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "prodspan-store-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, "local-workspace");
  const store = createStore(root);
  const get = () => store.dispatch({ type: "get" });
  const projectId = get().activeProjectId;
  return {
    root,
    dir,
    store,
    get,
    projectId,
    current: path.join(dir, "state.json"),
    previous: path.join(dir, "previous.json"),
    send: (type, fields) => store.dispatch({ type, projectId, ...fields }),
  };
}

test("first run works offline, and saved projects reopen without reseeding", (t) => {
  const { root, store, get, send, current, previous, projectId } = setup(t);
  const demo = get().projects[0];
  assert.equal(demo.example, true);
  assert.equal(demo.name, "Cutroom");
  assert.ok(demo.ideas[0].feedbackIds.includes(demo.feedback[0].id));
  assert.equal(fs.readFileSync(current, "utf8"), fs.readFileSync(previous, "utf8"));
  assert.throws(() => send("deleteProject"), /another project/);
  const state = store.dispatch({ type: "createProject", name: " Loom ", audience: "Editors" });
  const draft = state.projects[0];
  assert.equal(draft.name, "Loom");
  assert.equal(draft.example, false);
  assert.equal(draft.brief.audience, "Editors");
  assert.deepEqual(draft.ideas, []);
  assert.equal(state.activeProjectId, draft.id);
  assert.equal(send("selectProject").activeProjectId, projectId);
  const saved = send("deleteProject");
  assert.equal(saved.activeProjectId, draft.id);
  assert.equal(saved.projects.length, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(current, "utf8")), saved);
  store.close();
  assert.throws(get, /closed/);
  assert.deepEqual(createStore(root).dispatch({ type: "get" }), saved);
});

test("feedback links, brief, launch checklist and experiment outcomes survive edits", (t) => {
  const { store, get, send, root } = setup(t);
  const add = (collection, patch) => send("add", { collection, patch }).projects[0][collection][0];
  const first = add("feedback", { text: "My editor needs an export." });
  const second = add("feedback", { text: "My clients cannot find the export button." });
  const feedbackIds = [first.id, second.id];
  const idea = add("ideas", { title: "Export button", feedbackIds });
  assert.equal(idea.status, "consider");
  assert.deepEqual(get().projects[0].feedback.slice(0, 2), [second, first]);
  send("update", { collection: "ideas", id: idea.id, patch: { status: "build" } });
  send("updateProject", { patch: { name: "Edition", brief: { ideaId: idea.id, scope: "MP4 only" } } });
  send("updateProject", { patch: { brief: { success: "Export without help" } } });
  const task = add("tasks", { title: "Check export" });
  assert.equal(task.done, false);
  send("update", { collection: "tasks", id: task.id, patch: { done: true } });
  const pilot = add("experiments", { title: "Export usability", target: "4 of 5" });
  send("update", { collection: "experiments", id: pilot.id, patch: { result: "5 of 5", decision: "Ship" } });
  send("delete", { collection: "feedback", id: first.id });
  const saved = get().projects[0];
  assert.deepEqual(saved.ideas[0].feedbackIds, [second.id]);
  assert.equal(saved.ideas[0].status, "build");
  assert.equal(saved.brief.scope, "MP4 only");
  assert.equal(saved.brief.success, "Export without help");
  assert.equal(saved.tasks[0].done, true);
  assert.equal(saved.experiments[0].decision, "Ship");
  assert.equal(saved.name, "Edition");
  send("delete", { collection: "ideas", id: idea.id });
  store.close();
  const reopened = createStore(root).dispatch({ type: "get" }).projects[0];
  assert.equal(reopened.brief.ideaId, "");
  assert.equal(reopened.brief.scope, saved.brief.scope);
  assert.deepEqual(reopened.experiments, saved.experiments);
});

test("invalid, stale or foreign changes leave both saved copies untouched", (t) => {
  const { store, send, get, current, previous } = setup(t);
  const before = store.exportData();
  const sample = get().projects[0];
  sample.name = "Unsaved";
  const id = sample.tasks[0].id;
  const invalid = [
    () => send("deleteProject", { revision: 42 }),
    () => send("rename", { name: "Wrong" }),
    () => send("updateProject", { patch: { example: false } }),
    () => send("updateProject", { patch: { brief: { ideaId: id } } }),
    () => send("add", { collection: "__proto__", patch: {} }),
    () => send("add", { collection: "feedback", patch: { text: "   " } }),
    () => send("add", { collection: "feedback", patch: { text: "a".repeat(12001) } }),
    () => send("add", { collection: "ideas", patch: { title: "Title", feedbackIds: [id] } }),
    () => send("add", { collection: "ideas", patch: { title: "Title", feedbackIds: Array(1) } }),
    () => send("update", { collection: "tasks", id, patch: { done: "yes" } }),
    () => send("update", { collection: "tasks", id, patch: { id } }),
    () => send("updateProject", { patch: JSON.parse('{"__proto__":{"unsafe":true}}') }),
    () => send("delete", { collection: "feedback", id }),
    () => store.dispatch({ type: "createProject", name: "Name", projectId: id }),
    () => store.dispatch(null),
  ];
  for (const attempt of invalid) assert.throws(attempt);
  assert.equal(store.exportData(), before);
  assert.equal(fs.readFileSync(current, "utf8"), before);
  assert.equal(fs.readFileSync(previous, "utf8"), before);
  send("updateProject", { revision: 0, patch: { name: "New" } });
  assert.throws(() => send("deleteProject", { revision: 0 }), /changed/);
});

test("restoring backups adds independent copies, keeps links and selects the imported project", (t) => {
  const { store, get, send } = setup(t);
  store.dispatch({ type: "createProject", name: "Launch" });
  const original = send("selectProject");
  const backup = store.exportData();
  assert.deepEqual(JSON.parse(backup), original);
  const merged = store.importData(backup);
  assert.equal(merged.projects.length, 4);
  assert.deepEqual(merged.projects.slice(2), original.projects);
  const imported = merged.projects[1];
  assert.notEqual(imported.id, original.activeProjectId);
  assert.equal(merged.activeProjectId, imported.id);
  assert.equal(imported.name, "Cutroom (imported)");
  assert.ok(imported.ideas[0].feedbackIds.includes(imported.feedback[0].id));
  send("delete", { collection: "feedback", id: imported.feedback[0].id });
  assert.deepEqual(get().projects[1], imported);
  assert.equal(store.importData(backup).projects[1].name, "Cutroom (imported 2)");
});

test("rejects invalid backups, unknown versions, duplicate IDs and oversized files", (t) => {
  const { store, get } = setup(t);
  const before = store.exportData();
  const broken = get();
  broken.projects[0].ideas[0].feedbackIds = ["unlinked"];
  const duplicate = get();
  duplicate.projects.push(duplicate.projects[0]);
  const inputs = [
    "{}",
    "{",
    JSON.stringify(broken),
    JSON.stringify(duplicate),
    JSON.stringify({ ...get(), version: 2 }),
    "x".repeat(MAX_BYTES + 1),
  ];
  for (const input of inputs) assert.throws(() => store.importData(input));
  assert.equal(store.exportData(), before);
});

test("recovers the previous save and keeps a damaged original for recovery", (t) => {
  const { store, root, dir, current, previous, send } = setup(t);
  const good = send("updateProject", { patch: { name: "First save" } });
  send("updateProject", { patch: { name: "Second save" } });
  store.close();
  assert.deepEqual(JSON.parse(fs.readFileSync(previous, "utf8")), good);
  fs.writeFileSync(current, "{partial");
  const recovered = createStore(root);
  assert.equal(recovered.recovered, true);
  assert.deepEqual(recovered.dispatch({ type: "get" }), good);
  const damaged = fs.readdirSync(dir).find((name) => name.startsWith("damaged-"));
  assert.equal(fs.readFileSync(path.join(dir, damaged), "utf8"), "{partial");
  recovered.close();
  fs.unlinkSync(current);
  assert.deepEqual(createStore(root).dispatch({ type: "get" }), good);
});

test("never replaces unreadable or newer workspaces with example data", (t) => {
  const { store, root, current, previous } = setup(t);
  store.close();
  fs.writeFileSync(current, '{"version":2}');
  assert.throws(() => createStore(root), /version/);
  assert.equal(fs.readFileSync(current, "utf8"), '{"version":2}');
  fs.writeFileSync(current, "{partial");
  fs.writeFileSync(previous, "bad");
  assert.throws(() => createStore(root));
  fs.unlinkSync(previous);
  assert.throws(() => createStore(root));
  assert.equal(fs.readFileSync(current, "utf8"), "{partial");
});

test("a failed write does not change the active workspace or leave temporary files", (t) => {
  const { store, current, previous, dir, send } = setup(t);
  const before = store.exportData();
  fs.unlinkSync(previous);
  fs.mkdirSync(previous);
  assert.throws(() => send("updateProject", { patch: { name: "Failed save" } }), /Couldn’t save/);
  assert.equal(store.exportData(), before);
  assert.equal(fs.readFileSync(current, "utf8"), before);
  assert.deepEqual(fs.readdirSync(dir).sort(), ["previous.json", "state.json"]);
});
