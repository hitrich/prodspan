const { randomUUID } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { exampleProject } = require("./example.cjs");

const MAX_BYTES = 16 * 1024 * 1024;
const MAX_ROWS = 5000;
const EMPTY_BRIEF = {
  ideaId: "",
  audience: "",
  problem: "",
  solution: "",
  scope: "",
  success: "",
  risks: "",
};
const DEFAULTS = {
  feedback: { text: "", source: "", customer: "" },
  ideas: { title: "", description: "", status: "consider", feedbackIds: [] },
  tasks: { title: "", done: false },
  experiments: { title: "", hypothesis: "", metric: "", target: "", result: "", decision: "" },
};
const COLLECTIONS = Object.keys(DEFAULTS);
const META = ["id", "createdAt", "updatedAt"];
const LIMITS = { text: 12000, source: 160, customer: 160, description: 12000, title: 240 };

class InvalidData extends Error {}

function check(ok, message = "This is not a valid ProdSpan workspace.") {
  if (!ok) throw new InvalidData(message);
}

function keys(value, allowed, exact = true) {
  check(value && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype);
  const names = Object.keys(value);
  check(names.every((name) => allowed.includes(name)) && (!exact || names.length === allowed.length));
}

function text(value, max, required = false) {
  check(typeof value === "string");
  check(!required || value.trim().length > 0, "Enter some text before saving.");
  check(value.length <= max, "Please shorten this field to " + max + " characters or fewer.");
}

function metadata(row, fields, seen) {
  keys(row, [...META, ...fields]);
  check(typeof row.id === "string" && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(row.id));
  check(!seen.has(row.id));
  seen.add(row.id);
  for (const date of [row.createdAt, row.updatedAt]) {
    check(
      typeof date === "string" && Number.isFinite(Date.parse(date)) && new Date(date).toISOString() === date,
    );
  }
}

function validate(state) {
  keys(state, ["version", "revision", "activeProjectId", "projects"]);
  check(state.version === 1 && Number.isSafeInteger(state.revision) && state.revision >= 0);
  check(Array.isArray(state.projects) && state.projects.length > 0);
  check(state.projects.length <= 500, "A workspace can hold up to 500 products.");
  const projects = new Set();
  for (const project of state.projects) {
    metadata(project, ["name", "description", "brief", "example", ...COLLECTIONS], projects);
    text(project.name, 100, true);
    text(project.description, LIMITS.description);
    check(typeof project.example === "boolean");
    keys(project.brief, Object.keys(EMPTY_BRIEF));
    for (const value of Object.values(project.brief)) text(value, 20000);
    const ids = {};
    for (const collection of COLLECTIONS) {
      const rows = project[collection];
      check(Array.isArray(rows) && rows.length <= MAX_ROWS, "Each list can hold up to 5,000 entries.");
      ids[collection] = new Set();
      const fields = Object.keys(DEFAULTS[collection]);
      for (const row of rows) {
        metadata(row, fields, ids[collection]);
        for (const field of fields) {
          if (field === "done") check(typeof row.done === "boolean");
          else if (field === "status") check(["consider", "build", "shipped", "parked"].includes(row.status));
          else if (field !== "feedbackIds") {
            text(row[field], LIMITS[field] ?? 4000, field === "text" || field === "title");
          }
        }
      }
    }
    for (const { feedbackIds } of project.ideas) {
      check(Array.isArray(feedbackIds) && feedbackIds.length <= MAX_ROWS);
      check(new Set(feedbackIds).size === feedbackIds.length);
      for (const id of feedbackIds) check(ids.feedback.has(id), "Choose feedback from this project.");
    }
    check(!project.brief.ideaId || ids.ideas.has(project.brief.ideaId), "Choose an idea from this project.");
  }
  check(projects.has(state.activeProjectId));
  return state;
}

function decode(raw) {
  check(typeof raw === "string");
  if (Buffer.byteLength(raw) > MAX_BYTES) throw new Error("This workspace is larger than 16 MB.");
  let state;
  try {
    state = JSON.parse(raw);
  } catch {
    throw new InvalidData("This file is not a readable ProdSpan backup.");
  }
  // Never roll back a workspace created by a newer app to an older backup.
  if (state?.version !== undefined && state.version !== 1) {
    throw new Error("This workspace uses a different version of ProdSpan. Please check for updates.");
  }
  return validate(state);
}

function apply(state, command) {
  const { type, projectId, collection, id, patch } = command;
  const accept = (...fields) => keys(command, ["type", "revision", ...fields], false);
  const now = new Date().toISOString();
  const meta = () => ({ id: randomUUID(), createdAt: now, updatedAt: now });
  if (type === "createProject") {
    accept("name", "description", "audience");
    const { name, description = "", audience = "" } = command;
    text(name, 100, true);
    const project = {
      ...meta(),
      name: name.trim(),
      description,
      example: false,
      brief: { ...EMPTY_BRIEF, audience },
      feedback: [],
      ideas: [],
      tasks: [],
      experiments: [],
    };
    state.projects.unshift(project);
    state.activeProjectId = project.id;
    return;
  }
  const project = state.projects.find((item) => item.id === projectId);
  check(project, "Choose an existing project.");
  if (type === "selectProject") {
    accept("projectId");
    state.activeProjectId = projectId;
    return;
  }
  if (type === "deleteProject") {
    accept("projectId");
    check(state.projects.length > 1, "Create another project before deleting this one.");
    state.projects = state.projects.filter((item) => item !== project);
    if (state.activeProjectId === projectId) state.activeProjectId = state.projects[0].id;
    return;
  }
  project.updatedAt = now;
  if (type === "updateProject") {
    accept("projectId", "patch");
    keys(patch, ["name", "description", "brief"], false);
    if (Object.hasOwn(patch, "brief")) {
      keys(patch.brief, Object.keys(EMPTY_BRIEF), false);
      Object.assign(project.brief, patch.brief);
    }
    if (Object.hasOwn(patch, "name")) {
      text(patch.name, 100, true);
      project.name = patch.name.trim();
    }
    if (Object.hasOwn(patch, "description")) project.description = patch.description;
    return;
  }
  check(COLLECTIONS.includes(collection));
  const rows = project[collection];
  if (type === "add" || type === "update") {
    if (type === "add") accept("projectId", "collection", "patch");
    else accept("projectId", "collection", "id", "patch");
    keys(patch, Object.keys(DEFAULTS[collection]), false);
    if (type === "add") rows.unshift({ ...meta(), ...DEFAULTS[collection], ...patch });
    else {
      const row = rows.find((item) => item.id === id);
      check(row, "This entry no longer exists.");
      Object.assign(row, patch, { updatedAt: now });
    }
    return;
  }
  check(type === "delete");
  accept("projectId", "collection", "id");
  const index = rows.findIndex((item) => item.id === id);
  check(index >= 0, "This entry no longer exists.");
  rows.splice(index, 1);
  if (collection === "feedback") {
    for (const idea of project.ideas) {
      if (idea.feedbackIds.includes(id)) {
        idea.feedbackIds = idea.feedbackIds.filter((ref) => ref !== id);
        idea.updatedAt = now;
      }
    }
  }
  if (collection === "ideas" && project.brief.ideaId === id) project.brief.ideaId = "";
}

function replace(file, raw) {
  const temp = file + "." + randomUUID() + ".tmp";
  try {
    fs.writeFileSync(temp, raw, { flag: "wx", mode: 0o600, flush: true });
    fs.renameSync(temp, file);
  } catch (error) {
    if (error.code !== "EEXIST") fs.rmSync(temp, { force: true });
    throw new Error("Couldn’t save your changes. Check your available disk space and try again.");
  }
}

function read(file) {
  const info = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!info) return null;
  if (!info.isFile() || info.size > MAX_BYTES) throw new Error("ProdSpan cannot read this workspace file.");
  return JSON.stringify(decode(fs.readFileSync(file, "utf8")));
}

// The desktop main process is the sole writer. Keep the last committed bytes,
// so a failed change or a renderer mutating a returned object cannot leak into the next save.
function createStore(userDataPath) {
  const dir = path.join(userDataPath, "local-workspace");
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const current = path.join(dir, "state.json");
  const previous = path.join(dir, "previous.json");
  let raw;
  let recovered = false;
  try {
    raw = read(current);
  } catch (error) {
    if (!(error instanceof InvalidData)) throw error;
  }
  if (!raw) {
    const backup = read(previous);
    if (backup) {
      if (raw === undefined) fs.renameSync(current, path.join(dir, "damaged-" + randomUUID() + ".json"));
      raw = backup;
      recovered = true;
    } else {
      check(raw === null, "Could not read your projects. Your workspace file has been kept.");
      const project = exampleProject();
      raw = JSON.stringify(
        validate({ version: 1, revision: 0, activeProjectId: project.id, projects: [project] }),
      );
      replace(previous, raw);
    }
    replace(current, raw);
  }

  function snapshot() {
    if (!raw) throw new Error("The workspace is closed.");
    return raw;
  }
  function commit(state) {
    state.revision += 1;
    const next = JSON.stringify(validate(state));
    check(Buffer.byteLength(next) <= MAX_BYTES, "This change would exceed the workspace limit of 16 MB.");
    replace(previous, raw);
    replace(current, next);
    raw = next;
    return JSON.parse(raw);
  }
  return {
    recovered,
    dispatch(command) {
      check(command && typeof command.type === "string");
      const state = JSON.parse(snapshot());
      if (command.revision !== undefined && command.revision !== state.revision) {
        throw new Error("Your workspace has changed. Reopen this project and try again.");
      }
      if (command.type === "get") {
        keys(command, ["type", "revision"], false);
        return state;
      }
      apply(state, command);
      return commit(state);
    },
    exportData: snapshot,
    importData(contents) {
      const state = JSON.parse(snapshot());
      let imported;
      try {
        imported = decode(contents);
      } catch (error) {
        if (!(error instanceof InvalidData)) throw error;
        throw new Error("This file isn’t a complete ProdSpan backup. Choose another copy.");
      }
      const names = new Set(state.projects.map((project) => project.name));
      for (const project of imported.projects) {
        const active = project.id === imported.activeProjectId;
        project.id = randomUUID();
        if (active) state.activeProjectId = project.id;
        const name = project.name;
        for (let i = 1; names.has(project.name); i++) {
          const suffix = i === 1 ? " (imported)" : " (imported " + i + ")";
          project.name = name.slice(0, 100 - suffix.length) + suffix;
        }
        names.add(project.name);
      }
      state.projects.unshift(...imported.projects);
      return commit(state);
    },
    close() {
      raw = null;
    },
  };
}

module.exports = { createStore, MAX_BYTES, decode };
