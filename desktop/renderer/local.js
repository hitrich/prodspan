"use strict";

const host = window.prodspanLocal;
const byId = (id) => document.getElementById(id);
const popup = byId("popup");
const main = byId("main");
let state, project, operation, noticeTimer;
let page = "overview";
let busy = false;

// Store and assistant strings are plain text. Only fixed markup and our own
// icons can reach the renderer without escaping.
const escapeText = (value) => String(value ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const iconPaths = {
  home: "M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z",
  feedback: "M2 13h5l3-9 4 16 3-10 2 3h3",
  ideas: "M9 17h6c0-4 4-4 4-9a7 7 0 0 0-14 0c0 5 4 5 4 9Zm1 4h4",
  brief: "M6 2h9l5 5v14H5V2Zm8 0v6h6M9 12h7m-7 4h5",
  launch: "M8 14C10 7 16 3 21 3c0 5-3 12-11 13Zm1-4H5l-3 4h5m7 1v4l-4 3v-5M5 17l-2 4 4-2m9-11h.1",
  plus: "M12 5v14M5 12h14",
  team: "M2 20v-2a5 5 0 0 1 5-5h3a5 5 0 0 1 5 5v2m-3-14a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0ZM16 3a3.5 3.5 0 0 1 0 7m2 4q4 1 4 6",
  backup: "M4 7 6 3h12l2 4M3 7h18v14H3Zm6 5h6",
  help: "M22 12A10 10 0 1 1 2 12a10 10 0 1 1 20 0ZM9 9a3 3 0 1 1 4 3q-1 0-1 2m0 3h.01",
  laptop: "M4 17V5h16v12M2 17h20l-1 3H3Z",
  ask: "M8 20 3 22l1-6a9.5 9.5 0 1 1 4 4Z",
  search: "M18 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0Zm-2 6 5 5",
  switch: "m8 9 4-4 4 4m0 6-4 4-4-4",
  close: "m5 5 14 14M5 19 19 5",
  edit: "m4 15 12-12 5 5L9 20l-6 1Zm9-9 5 5",
  right: "m10 6 6 6-6 6",
  arrow: "M3 12h17m-6-6 6 6-6 6",
  done: "m4 12 5 5 11-11",
  copy: "M9 9h12v12H9Zm6-4V3H3v12h2",
  download: "M12 2v13m-5-5 5 5 5-5M3 17v4h18v-4",
  upload: "M12 15V2M7 7l5-5 5 5M3 17v4h18v-4",
  delete: "M3 6h18M9 6V3h6v3m-10 0 2 15h10l2-15m-9 5v5m4-5v5",
  test: "M9 3h6m-5 0v6L4 19q-1 2 2 2h12q3 0 2-2L14 9V3m-6 11h8",
  link: "m7 17 10-10M7 10 5 12a5 5 0 0 0 7 7l2-2M10 7l2-2a5 5 0 0 1 7 7l-2 2",
};
function icon(name) {
  return `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="${iconPaths[name]}"/></svg>`;
}
for (const node of document.querySelectorAll("[data-icon]")) node.outerHTML = icon(node.dataset.icon);
byId("shortcut").textContent = navigator.platform.startsWith("Mac") ? "⌘ K" : "Ctrl K";

const experts = { themes: "scout", brief: "forge", launch: "pico", ask: "orbit", ideas: "bloom" };
function mascot(name, size) {
  return `<span class="helper-figure" aria-hidden="true" data-figure="${name}" data-animate="true"
    style="--helper-size:${size}px;--strip:url('../assets/${name}.webp')">
    <span class="helper-move"><span class="helper-body"><span class="helper-gaze"><i></i><i></i></span></span></span>
  </span>`;
}
const statuses = { build: "Building", consider: "Considering", shipped: "Shipped", parked: "On hold" };
const titles = { feedback: "feedback", ideas: "idea", tasks: "task", experiments: "test" };
const briefFields = {
  audience: ["Who it’s for", "Who faces this problem most often?"],
  problem: ["Problem", "What’s difficult for them today?"],
  solution: ["Proposed solution", "Describe what someone can do after this change."],
  scope: ["First version", "What will you include, and what can wait?"],
  success: ["How to measure success", "What would tell you this worked?"],
  risks: ["Risks and open questions", "What could go wrong? What needs testing?"],
};
const date = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const noteCount = (count) => `${count} ${count === 1 ? "note" : "notes"}`;
const noteLabel = (item) => [item.customer, item.source].filter(Boolean).join(" · ") || "Feedback";
function button(action, text, symbol, className = "", data = "") {
  return `<button type="button" class="${className}" data-action="${action}" ${data}>${symbol ? icon(symbol) : ""}${escapeText(text)}</button>`;
}
function iconButton(action, text, symbol, data = "") {
  return button(action, "", symbol, "icon-only", `aria-label="${escapeText(text)}" title="${escapeText(text)}" ${data}`);
}
function editAttrs(collection, item) {
  return `data-action="edit" data-kind="${collection}" data-id="${escapeText(item.id)}"`;
}
function rankedIdeas() {
  const order = Object.keys(statuses);
  return [...project.ideas].sort((a, b) =>
    order.indexOf(a.status) - order.indexOf(b.status) || b.feedbackIds.length - a.feedbackIds.length);
}

function heading(title, description, actions) {
  return `<div class="heading"><div><h1 tabindex="-1">${escapeText(title)}</h1>
    ${description ? `<p class="wrap">${escapeText(description)}</p>` : ""}</div>
    <div class="actions">${actions}</div></div>`;
}
function sectionHead(title, action) {
  return `<div class="section-head"><h2>${title}</h2>${action}</div>`;
}
function jump(text, to) {
  return `<button class="more" data-action="go" data-to="${to}">${text}${icon("right")}</button>`;
}
function empty(message) {
  return `<p class="empty">${message}</p>`;
}
function noteRow(note) {
  const excerpt = note.text.length > 600 ? note.text.slice(0, 600).replace(/[\uD800-\uDBFF]$/, "") + "…" : note.text;
  return `<button type="button" class="note row" ${editAttrs("feedback", note)}>
    <span class="note-meta"><strong class="truncate">${escapeText(note.customer || note.source || "Feedback")}</strong>
      ${note.customer && note.source ? `<span class="truncate">${escapeText(note.source)}</span>` : ""}
      <time>${date.format(new Date(note.createdAt))}</time></span>
    <span class="wrap excerpt">${escapeText(excerpt)}</span>
  </button>`;
}
function taskList(limit) {
  const tasks = project.tasks.slice(0, limit);
  if (!tasks.length) return empty("Add your first task to start planning the launch.");
  return tasks.map((task) => `<div class="task row">
    <input type="checkbox" data-action="toggle" data-id="${escapeText(task.id)}"
      aria-label="Completed · ${escapeText(task.title)}" ${task.done ? "checked" : ""}>
    <button ${editAttrs("tasks", task)}><span class="wrap">${escapeText(task.title)}</span>${icon("edit")}</button>
  </div>`).join("");
}
function progress() {
  const done = project.tasks.filter((task) => task.done).length;
  const total = project.tasks.length;
  return total ? `<div class="progress"><progress value="${done}" max="${total}" aria-label="Launch tasks completed"></progress>
    <span>${done} of ${total} done</span></div>` : "";
}

function focusPanel() {
  const idea = rankedIdeas().find((item) => ["build", "consider"].includes(item.status));
  let name = "scout", label = "Start with feedback", title = "What are people asking for?";
  let body = "Add a customer comment or a note from a conversation. You can turn it into an idea when you’re ready.";
  let actions = button("new-feedback", "Add feedback", "plus", "primary") + button("new-idea", "Add an idea");
  if (idea) {
    name = "forge";
    label = `${statuses[idea.status]} · ${noteCount(idea.feedbackIds.length)} linked`;
    title = idea.title;
    body = idea.description;
    actions = `<button class="primary" ${editAttrs("ideas", idea)}>Review idea${icon("arrow")}</button>` +
      button("suggest", "Draft a brief", "brief", "", `data-intent="brief" data-id="${escapeText(idea.id)}"`);
  } else if (project.feedback.length) {
    name = "bloom";
    label = noteCount(project.feedback.length);
    title = "Which requests keep coming up?";
    body = "Compare customer feedback and pick a pattern to explore as an idea.";
    actions = button("suggest", "Find patterns", "feedback", "primary", 'data-intent="themes"') +
      button("new-idea", "Add an idea", "plus");
  }
  return `<section class="focus">
    <div><div class="eyebrow">${icon("ideas")}${label}</div>
      <h2 class="wrap">${escapeText(title)}</h2><p class="wrap excerpt">${escapeText(body)}</p>
      <div class="actions">${actions}</div></div>
    <div class="art" aria-hidden="true">
      <svg viewBox="0 0 260 180" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round">
        <path d="M6 149C77 112 50 60 25 83S37 191 155 125 193 37 215 32" stroke-dasharray="3 5" stroke-width="1.5"/>
        <path d="m210 33 38-21-15 37-8-13-15-3Zm15 3 23-24" fill="var(--paper)" stroke-width="1.5"/>
        <path d="M55 38h14m-7-7v14m134 93h10m-5-5v10M20 121h6m-3-3v6"/>
        <circle cx="212" cy="103" r="4"/><circle cx="83" cy="154" r="2"/>
      </svg>${mascot(name, 138)}
    </div>
  </section>`;
}
function overview() {
  const example = project.example ? `<div class="example">Example product</div>` : "";
  return `${example}${heading(project.name, project.description, button("edit-product", "Edit product", "edit", "subtle"))}
    ${focusPanel()}
    <div class="columns">
      <section>${sectionHead("Latest feedback", jump("All feedback", "feedback"))}
        <div class="sheet">${project.feedback.slice(0, 3).map(noteRow).join("") || empty("Your latest customer notes will appear here.")}
          ${button("new-feedback", "Add feedback", "plus", "sheet-action")}</div>
      </section>
      <section>${sectionHead("Launch checklist", jump("Launch", "launch"))}
        <div class="sheet">${progress()}${taskList(4)}
          ${button("new-task", "Add task", "plus", "sheet-action")}</div>
      </section>
    </div>`;
}

function helperStrip(intent, text, action) {
  return `<button class="helper-strip" data-action="suggest" data-intent="${intent}">
    ${mascot(experts[intent], 48)}<span>${text}</span><strong>${action}${icon("arrow")}</strong>
  </button>`;
}
function feedback() {
  return `${heading("Feedback", "Keep the original words from interviews, emails and support requests.",
    button("new-feedback", "Add feedback", "plus", "primary"))}
    ${helperStrip("themes", "See what people keep asking for.", "Find patterns")}
    ${sectionHead(noteCount(project.feedback.length), "")}
    <div class="sheet">${project.feedback.map(noteRow).join("") ||
      empty("Start with one customer comment. You can link it to an idea later.")}</div>`;
}
function ideas() {
  return `${heading("Ideas", "Grouped by status, with the most feedback first.",
    button("new-idea", "Add idea", "plus", "primary"))}
    ${helperStrip("ideas", "Use your notes to choose a priority.", "What should we build next?")}
    ${sectionHead("Product ideas", "")}
    <div class="sheet">${rankedIdeas().map((item) => `<button class="idea row" ${editAttrs("ideas", item)}>
      <span class="idea-meta"><span class="status ${item.status}">${statuses[item.status]}</span>
        <span>${icon("link")}${noteCount(item.feedbackIds.length)}</span></span>
      <strong class="wrap">${escapeText(item.title)}</strong>
      ${item.description ? `<span class="wrap excerpt">${escapeText(item.description)}</span>` : ""}
    </button>`).join("") || empty("Add an idea and select the customer comments that support it.")}</div>`;
}
function brief() {
  const idea = project.ideas.find((item) => item.id === project.brief.ideaId);
  const filled = Object.keys(briefFields).some((key) => project.brief[key]);
  const actions = (filled ? button("copy-brief", "Copy", "copy", "subtle") +
    button("copy-design", "Copy design prompt", "ideas", "subtle", 'title="Includes your brief only. Check it before you share."') : "") +
    button("edit-brief", "Edit brief", "edit", "primary");
  return `${heading("Product brief", "Agree on the problem, the first version and how to tell if it worked.", actions)}
    ${helperStrip("brief", "Start with a draft based on your feedback.", "Draft a brief")}
    ${sectionHead(idea ? `<span class="wrap">${escapeText(idea.title)}</span>` : "Your plan", "")}
    <div class="sheet">${Object.entries(briefFields).map(([key, [label, hint]]) => `
      <button class="brief-row row" data-action="brief-field" data-key="${key}">
        <strong>${label}</strong><span class="wrap ${project.brief[key] ? "" : "hint"}">${escapeText(project.brief[key] || hint)}</span>
      </button>`).join("")}</div>`;
}
function launch() {
  return `${heading("Launch", "Check off the work, test the release and record what changed.",
    button("new-task", "Add task", "plus", "primary"))}
    ${helperStrip("launch", "Turn your plan into a checklist.", "Suggest tasks")}
    <div class="columns">
      <section>${sectionHead("Checklist", "")}<div class="sheet">${progress()}${taskList()}</div></section>
      <section>${sectionHead("Tests and results", button("new-experiment", "Add test", "plus", "subtle"))}
        <div class="sheet">${project.experiments.map((item) => `
          <button class="idea row" ${editAttrs("experiments", item)}>
            <span class="eyebrow">${icon("test")}${item.result ? "Result recorded" : "Awaiting results"}</span>
            <strong class="wrap">${escapeText(item.title)}</strong>
            ${item.metric ? `<span class="wrap">${escapeText(item.metric)}</span>` : ""}
            ${item.target ? `<span class="wrap">Target · ${escapeText(item.target)}</span>` : ""}
            ${item.result ? `<span class="wrap">Result · ${escapeText(item.result)}</span>` : ""}
            ${item.decision ? `<span class="wrap">Decision · ${escapeText(item.decision)}</span>` : ""}
          </button>`).join("") || empty("Set a target now. Come back after launch to record the result and decide what to do next.")}
        </div>
      </section>
    </div>`;
}

const pages = { overview, feedback, ideas, brief, launch };
function render(next = page, { reset = false } = {}) {
  const changed = next !== page || reset;
  page = next;
  project = state.projects.find((item) => item.id === state.activeProjectId);
  byId("initial").textContent = Array.from(project.name)[0]?.toUpperCase();
  byId("product-name").textContent = project.name;
  byId("product-name").title = project.name;
  byId("notes-count").textContent = project.feedback.length || "";
  byId("ideas-count").textContent = project.ideas.length || "";
  for (const node of document.querySelectorAll("nav button")) {
    if (node.dataset.page === page) node.setAttribute("aria-current", "page");
    else node.removeAttribute("aria-current");
  }
  main.innerHTML = pages[page]();
  document.title = `${project.name} · ProdSpan`;
  if (changed) {
    main.parentElement.scrollTop = 0;
    main.querySelector("h1").focus({ preventScroll: true });
  }
}
function message(text) {
  clearTimeout(noticeTimer);
  byId("notice").textContent = text;
  noticeTimer = setTimeout(() => { byId("notice").textContent = ""; }, 3500);
}
function report(error) {
  const detail = error instanceof Error ? error.message : String(error);
  if (popup.open) byId("failure").textContent = detail;
  else message(detail);
}
async function run(action) {
  if (busy) return;
  busy = true;
  document.body.setAttribute("aria-busy", "true");
  try {
    await action();
  } catch (error) {
    report(error);
  } finally {
    busy = false;
    document.body.removeAttribute("aria-busy");
  }
}
async function save(command, notice, next = page) {
  const keyboardTarget = document.activeElement.closest("[data-action='toggle']")?.dataset.id;
  const previousId = project.id;
  const target = command.type === "createProject" ? {} : { projectId: project.id };
  state = await host.dispatch({ revision: state.revision, ...target, ...command });
  popup.close();
  render(next, { reset: previousId !== state.activeProjectId });
  if (keyboardTarget) main.querySelector(`[data-action="toggle"][data-id="${CSS.escape(keyboardTarget)}"]`)?.focus();
  if (notice) message(notice);
}
function show(title, content, { submit, onSubmit, remove, wide = false, focus } = {}) {
  operation = onSubmit;
  popup.classList.toggle("wide", wide);
  popup.innerHTML = `<form autocomplete="off">
    <div class="modal-head"><h2 id="dialog-title">${escapeText(title)}</h2>${iconButton("close", "Close", "close")}</div>
    <div class="modal-body">${content}<p id="failure" role="alert"></p></div>
    ${submit ? `<footer>${remove ? iconButton("remove", "Delete", "delete", remove) : ""}
      ${button("close", "Cancel")}<button type="submit" class="primary">${escapeText(submit)}</button></footer>` : ""}
  </form>`;
  if (!popup.open) popup.showModal();
  const target = focus && popup.querySelector(focus);
  (target || popup.querySelector("input,textarea,.modal-body button,button[type=submit]") || popup.querySelector("button")).focus();
  popup.querySelector(".modal-body").scrollTop = 0;
  if (target) target.scrollIntoView({ block: "nearest" });
}

function field(key, label, value, { rows, placeholder = "", required = false, max = 240 } = {}) {
  const options = `name="${key}" placeholder="${escapeText(placeholder)}" maxlength="${max}" ${required ? "required" : ""}`;
  return `<label>${label}${rows ? `<textarea ${options} rows="${rows}">${escapeText(value)}</textarea>` :
    `<input ${options} value="${escapeText(value)}">`}</label>`;
}
function select(key, label, values, value) {
  return `<label>${label}<select name="${key}">${values.map(([id, title]) =>
    `<option value="${escapeText(id)}" ${id === value ? "selected" : ""}>${escapeText(title)}</option>`).join("")}</select></label>`;
}
function editProduct(create) {
  const item = create ? {} : project;
  show(create ? "New product" : "Edit product", `
    ${field("name", "Product name", item.name, { required: true, max: 100, placeholder: "Give your product a name" })}
    ${field("description", "What does it do?", item.description, { rows: 3, max: 12000, placeholder: "What will this help people do?" })}
    ${create ? field("audience", "Who is it for?", "", { rows: 2, max: 20000, placeholder: "Optional · Add this to your brief" }) : ""}
    ${!create && state.projects.length === 1 ? `<p>Create another product before deleting this one.</p>` : ""}`, {
    submit: create ? "Create product" : "Save changes",
    remove: !create && state.projects.length > 1 ? 'data-kind="project"' : "",
    onSubmit: (patch) => save(create ? { type: "createProject", ...patch } : { type: "updateProject", patch },
      create ? "Product created" : "Product updated", "overview"),
  });
}
function products() {
  show("Your products", `<div class="choices">${state.projects.map((item) =>
    `<button data-action="select" data-id="${escapeText(item.id)}" type="button">
      <span class="wrap">${escapeText(item.name)}</span>
      ${item.example ? "<small>Example</small>" : ""}${item.id === project.id ? icon("done") : ""}
    </button>`).join("")}</div>${button("add-product", "New product", "plus", "primary")}`);
}
function editBrief(draft = project.brief, key = "audience") {
  const ideas = rankedIdeas().map((item) => [item.id, item.title]);
  const preview = draft !== project.brief;
  show(preview ? "Review your draft" : "Edit brief", `
    ${preview ? "<p>Change anything you like. Saving replaces the current product brief.</p>" : ""}
    ${ideas.length ? select("ideaId", "Related idea", [["", "Whole product"], ...ideas], draft.ideaId) : ""}
    ${Object.entries(briefFields).map(([fieldKey, [label, placeholder]]) =>
      field(fieldKey, label, draft[fieldKey], { rows: 3, max: 20000, placeholder })).join("")}`, {
    wide: true, submit: "Save brief", focus: `[name="${key}"]`,
    onSubmit: (values) => save({ type: "updateProject", patch: { brief: values } }, "Brief saved", "brief"),
  });
}
function linkedNotes(ids) {
  if (!project.feedback.length) return "";
  const selected = new Set(ids);
  return `<fieldset><legend>Supporting feedback</legend><div class="links">
    ${project.feedback.map((note) => `<label>
      <input type="checkbox" name="feedbackIds" value="${escapeText(note.id)}" ${selected.has(note.id) ? "checked" : ""}>
      <span><strong class="wrap">${escapeText(noteLabel(note))}</strong>
        <span class="wrap">${escapeText(note.text)}</span></span>
    </label>`).join("")}</div></fieldset>`;
}
function recordFields(kind, item) {
  const title = field("title", "Title", item.title, { required: true });
  switch (kind) {
    case "feedback":
      return field("text", "What did they say?", item.text, { rows: 5, max: 12000, required: true }) +
        field("customer", "Customer", item.customer, { max: 160, placeholder: "Name or company (optional)" }) +
        field("source", "Source", item.source, { max: 160, placeholder: "Interview, support, email…" });
    case "ideas":
      return title + field("description", "How would this help?", item.description, { rows: 3, max: 12000 }) +
        select("status", "Status", Object.entries(statuses), item.status || "consider") + linkedNotes(item.feedbackIds);
    case "tasks":
      return title;
    case "experiments":
      return title + [
        ["hypothesis", "What do you think will change?"],
        ["metric", "What will you measure?"],
        ["target", "Target"],
        ["result", "Actual result"],
        ["decision", "What will you do next?"],
      ].map(([name, label]) => field(name, label, item[name], { rows: 2, max: 4000 })).join("");
  }
}
function editRecord(kind, item = {}, next = page) {
  const { id } = item;
  const submit = id ? "Save changes" : `Add ${titles[kind]}`;
  const source = id ? `data-kind="${kind}" data-id="${escapeText(id)}"` : "";
  const related = id && kind === "feedback" ? button("from-note", "Turn into an idea", "ideas", "subtle", source) :
    id && kind === "ideas" ? button("suggest", "Draft a brief", "brief", "subtle", `${source} data-intent="brief"`) : "";
  show(id ? `Edit ${titles[kind]}` : submit, recordFields(kind, item) + related, {
    submit, remove: source, wide: kind === "ideas" || kind === "experiments",
    onSubmit: (patch, fields) => {
      if (kind === "ideas") patch.feedbackIds = fields.getAll("feedbackIds");
      return save({ type: id ? "update" : "add", collection: kind, ...(id ? { id } : {}), patch },
        id ? "Changes saved" : "Added to your product", next);
    },
  });
}
function confirmRemoval(kind, id) {
  const product = kind === "project";
  const title = product ? "product" : titles[kind];
  const item = product ? project : project[kind].find((record) => record.id === id);
  const detail = product ? "All feedback, ideas, briefs, tasks and tests for this product will be deleted from this device." :
    kind === "feedback" ? "This also removes the note from any ideas that link to it." : "";
  show(`Delete ${title}?`, `<strong class="wrap excerpt">${escapeText(item.name || item.text || item.title)}</strong>
    <p>${detail} You can’t undo this.</p>`, {
    submit: `Delete ${title}`, focus: 'footer [data-action="close"]',
    onSubmit: () => save(product ? { type: "deleteProject" } : { type: "delete", collection: kind, id },
      "Deleted", product ? "overview" : page),
  });
}

function search() {
  const entries = [
    { label: "Overview", to: "overview" },
    { label: "Feedback", to: "feedback" },
    { label: "Ideas", to: "ideas" },
    { label: "Product brief", to: "brief" },
    { label: "Launch", to: "launch" },
    ...Object.keys(titles).flatMap((kind) => project[kind].map((item) => ({
      label: item.text || item.title, terms: Object.values(item).join(" "), kind, item,
    }))),
    ...Object.entries(briefFields).map(([key, [label]]) => ({
      label: `${label} · ${project.brief[key]}`, terms: project.brief[key], key,
    })),
  ];
  show("Search this product", `${field("search", "Search", "", { placeholder: "Find a note, idea or task…" })}
    <div class="choices" id="matches"></div>`);
  const input = popup.querySelector("[name=search]");
  function filter() {
    const term = input.value.trim().toLocaleLowerCase();
    const matches = entries.filter((entry) => `${entry.label} ${entry.terms || ""}`.toLocaleLowerCase().includes(term));
    byId("matches").innerHTML = matches.slice(0, 50).map(({ label, to, key, kind, item }) => {
      const attrs = kind ? editAttrs(kind, item) : to ? `data-action="go" data-to="${to}"` :
        `data-action="brief-field" data-key="${key}"`;
      return `<button type="button" ${attrs}><span class="truncate">${escapeText(label)}</span>
        <small>${kind ? titles[kind] : key ? "brief" : "page"}</small></button>`;
    }).join("") || empty("No matches. Try a different word.");
  }
  filter();
  input.addEventListener("input", filter);
}

const prompts = [
  "What should we build next?", "What keeps coming up?", "What’s still open?", "What do the results tell us?",
];
let answer;
function ask() {
  show("Ask expert", `<div class="introduction">${mascot("orbit", 68)}
      <p>Explore ${escapeText(project.name)} with the built-in guide. It uses your notes, ideas and launch plans on this device.</p>
    </div>
    ${field("question", "Your question", "", { required: true, max: 2000, rows: 2, placeholder: "What are customers saying about…" })}
    <div class="choices">${prompts.map((text, index) => button("prompt", text, "ask", "", `data-index="${index}"`)).join("")}</div>`,
  { submit: "Ask expert", onSubmit: ({ question }) => suggest("ask", "", question) });
}
function evidence(ids, caption) {
  const included = new Set(ids);
  const notes = project.feedback.filter((note) => included.has(note.id));
  if (!notes?.length) return "";
  return `<details><summary>${caption || noteCount(notes.length) + " behind this suggestion"}</summary>${notes.map(noteRow).join("")}</details>`;
}
function topic(theme, index, themes) {
  const existing = project.ideas.find((item) => theme.evidenceIds.length && theme.evidenceIds.every((id) => item.feedbackIds.includes(id)));
  const action = existing ? `<button type="button" class="subtle" ${editAttrs("ideas", existing)}>See linked idea${icon("right")}</button>` :
    button("apply-theme", "Turn into an idea", "plus", "subtle", `data-index="${index}"`);
  const count = theme.evidenceIds.length;
  const largest = Math.max(1, ...themes.map((entry) => entry.evidenceIds.length));
  const bar = themes.length > 1 ? `<span class="volume" aria-hidden="true"><i style="width:${100 * count / largest}%"></i></span>` : "";
  return `<section class="topic">
    <div class="topic-head"><h3>${escapeText(theme.title)}</h3>${bar}<strong>${noteCount(count)}</strong></div>
    <p>${escapeText(theme.sample || theme.summary)}</p>
    ${evidence(theme.evidenceIds, count === 1 ? "Read original note" : "Read original notes")}${action}
  </section>`;
}
async function suggest(intent = "ask", id, question = "") {
  const name = experts[intent];
  if (intent === "ideas") {
    intent = "ask";
    question = prompts[0];
  }
  const request = { intent, question };
  if (id) request.opportunityId = id;
  answer = await host.assist(request);
  const result = `<div class="answer" data-testid="answer">
    <div class="introduction">${mascot(name, 65)}
      <div><h3>${escapeText(answer.title)}</h3><p>${escapeText(answer.summary)}</p></div>
    </div>
    ${answer.brief ? button("apply-brief", "Review and edit draft", "brief", "primary") : ""}
    ${answer.themes.map(topic).join("")}
    ${answer.sections.map((section) => `<section>
      <h3>${escapeText(section.heading)}</h3><ul>${section.items.map((text) => `<li>${escapeText(text)}</li>`).join("")}</ul>
    </section>`).join("")}
    ${(answer.tasks || []).map((title, index) => `<div class="suggestion"><span>${escapeText(title)}</span>
      ${project.tasks.some((task) => task.title === title) ? `<small>Added</small>` :
        button("apply-task", "Add task", "plus", "subtle", `data-index="${index}"`)}</div>`).join("")}
    ${answer.themes.length ? "" : evidence(answer.evidenceIds)}
    <p class="disclosure">On-device analysis of ${escapeText(project.name)}. Review suggestions before saving.</p>
    ${button("ask-again", "Ask another question", "ask", "subtle")}
  </div>`;
  show("Ask expert", result, { wide: true });
}
function help() {
  show("Quick guide", `<div class="introduction">${mascot("scout", 64)}
      <p>Try the example, then choose <strong>New product</strong> to start your own. Use the product name in the sidebar to switch.</p>
    </div>
    <ol class="guide">
      <li>Save a customer comment in <strong>Feedback</strong>. Choose <strong>Find patterns</strong> to group related requests.</li>
      <li>Link notes to an idea. Mark the one you want to work on as <strong>Building</strong>.</li>
      <li>Draft a <strong>Product brief</strong>. Review it, edit the plan and copy it to share.</li>
      <li>Use <strong>Launch</strong> to track tasks, set a test target and record the outcome.</li>
    </ol>
    <h3>Where does my work go?</h3>
    <p>ProdSpan saves changes on this device. Use Backups to keep a copy or move your products to another computer.</p>
    <p>Ask expert finds patterns and drafts plans on this device. Teams with a connected workspace can use AI there. Your local products stay separate.</p>`);
}
function backups() {
  show("Backups", `<p>Save a copy of all your products, including customer notes. Store it somewhere private.</p>
    ${button("export", "Save a backup", "download", "primary")}
    <h3>Restore from a backup</h3>
    <p>Choose a ProdSpan backup to add the products as copies. Your current products stay in place.</p>
    ${button("import", "Restore a backup", "upload", "subtle")}`);
}
async function handleAction(node) {
  const { page: toPage, action, id, kind, intent, index, key, to } = node.dataset;
  if (toPage || action === "go") {
    popup.close();
    render(toPage || to);
    return;
  }
  switch (action) {
    case "close": popup.close(); break;
    case "help": help(); break;
    case "backups": backups(); break;
    case "connect": await host.connect(); break;
    case "export":
      if (await host.exportData()) {
        popup.close();
        message("Backup saved");
      }
      break;
    case "import": {
      const restored = await host.importData();
      if (restored) {
        state = restored;
        popup.close();
        render("overview", { reset: true });
        message("Products restored as copies");
      }
      break;
    }
    case "products": products(); break;
    case "select": await save({ type: "selectProject", projectId: id }, "", "overview"); break;
    case "new-product":
    case "add-product": editProduct(true); break;
    case "edit-product": editProduct(false); break;
    case "search": search(); break;
    case "new-feedback": editRecord("feedback"); break;
    case "new-idea": editRecord("ideas"); break;
    case "new-task": editRecord("tasks"); break;
    case "new-experiment": editRecord("experiments"); break;
    case "edit": editRecord(kind, project[kind].find((item) => item.id === id)); break;
    case "remove": confirmRemoval(kind, id); break;
    case "from-note": editRecord("ideas", { feedbackIds: [id] }, "ideas"); break;
    case "edit-brief":
    case "brief-field": editBrief(project.brief, key); break;
    case "copy-design":
      await host.copyDesign();
      message("Design prompt copied. Paste into the AI tool you use.");
      break;
    case "copy-brief": {
      const body = Object.entries(briefFields).filter(([key]) => project.brief[key])
        .map(([key, [label]]) => `${label}\n${project.brief[key]}`).join("\n\n");
      message(await host.copy(`${project.name}\n\n${body}`) ? "Brief copied" : "Couldn’t copy the brief");
      break;
    }
    case "toggle":
      try {
        await save({ type: "update", collection: "tasks", id, patch: { done: node.checked } });
      } catch (error) {
        node.checked = !node.checked;
        throw error;
      }
      break;
    case "ask":
    case "ask-again": ask(); break;
    case "prompt": await suggest("ask", "", prompts[index]); break;
    case "suggest": await suggest(intent, id); break;
    case "apply-brief": editBrief(answer.brief); break;
    case "apply-theme": {
      const theme = answer.themes[index];
      editRecord("ideas", { title: theme.title, description: theme.summary, feedbackIds: theme.evidenceIds }, "ideas");
      break;
    }
    case "apply-task": editRecord("tasks", { title: answer.tasks[index] }, "launch"); break;
  }
}

document.addEventListener("click", (event) => {
  const node = event.target.closest("[data-action],[data-page]");
  if (!node) return;
  if (busy) event.preventDefault();
  else void run(() => handleAction(node));
});
popup.addEventListener("submit", (event) => {
  event.preventDefault();
  const form = event.target;
  const fields = new FormData(form);
  const values = Object.fromEntries([...fields].map(([key, value]) => [key, value.trim()]));
  for (const input of form.querySelectorAll("[required]")) {
    if (values[input.name]) continue;
    byId("failure").textContent = "Enter some text before saving.";
    input.focus();
    return;
  }
  if (form.elements.search) {
    byId("matches").querySelector("button")?.click();
    return;
  }
  if (operation) void run(() => operation(values, fields));
});
popup.addEventListener("input", () => {
  // Changing editors should never discard an unsaved edit to a note or idea.
  for (const control of popup.querySelectorAll('[data-action="from-note"],[data-action="suggest"]')) {
    control.disabled = true;
    control.title = "Save your changes first";
  }
  byId("failure").textContent = "";
});
popup.addEventListener("cancel", (event) => { if (busy) event.preventDefault(); });
document.addEventListener("keydown", (event) => {
  if (busy || popup.open || !project || !(event.ctrlKey || event.metaKey)) return;
  const key = event.key.toLowerCase();
  if (key === "k" || key === "j") {
    event.preventDefault();
    if (key === "k") search();
    else ask();
  }
});

async function start() {
  try {
    state = await host.dispatch({ type: "get" });
    render();
    byId("startup").hidden = true;
    byId("workspace").hidden = false;
    byId("workspace").dataset.testid = "local-ready";
  } catch (error) {
    byId("startup").innerHTML = `<h2>Couldn’t open your products</h2><p>${escapeText(error.message)}</p>
      <button id="retry" class="primary">Try again</button>`;
    byId("retry").addEventListener("click", start);
  }
}
void start();
