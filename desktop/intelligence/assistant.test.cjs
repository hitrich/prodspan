const test = require("node:test");
const assert = require("node:assert/strict");
const { assist } = require("./assistant.cjs");
const { exampleProject } = require("../local/example.cjs");

function product(feedback = []) {
  return {
    name: "Cedar",
    description: "",
    feedback: feedback.map(([customer, text], i) => ({ id: "note-" + i, text, customer, source: "" })),
    brief: {},
    ideas: [],
    tasks: [],
    experiments: [],
  };
}

test("first-run feedback breaks into distinct themes with the original note IDs", () => {
  const project = exampleProject();
  const answer = assist(project, { question: "What keeps coming up?" });
  assert.equal(answer.engine, "offline");
  assert.match(answer.themes[0].title, /sign-up/i);
  assert.match(answer.themes[1].title, /version/i);
  assert.match(answer.themes[2].title, /comment/i);
  assert.deepEqual(
    answer.themes.map((item) => item.evidenceIds),
    project.ideas.map((idea) => idea.feedbackIds),
  );
  assert.deepEqual(answer, assist(project, { intent: "themes" }));
});

test("grouping learns shared terms outside the built-in vocabulary and removes duplicate reports", () => {
  const project = product([
    ["Fran", "Could we have dark mode?"],
    ["Fran", "Could we have dark mode?"],
    ["Gus", "Dark mode would help my eyes."],
    ["Hana", "No way to download my archive."],
  ]);
  const { themes } = assist(project, { intent: "themes" });
  assert.equal(themes[0].title, "Dark mode");
  assert.deepEqual(themes[0].evidenceIds, ["note-0", "note-2"]);
  assert.deepEqual(themes[1].evidenceIds, ["note-3"]);
  assert.match(themes[0].summary, /2 notes from 2 people/);
  assert.match(themes[1].summary, /^1 note\./);
});

test("a topic can be found across wording differences and narrowed to one customer", () => {
  const project = product([
    ["Fran", "Everything else works. Downloading invoices is hard."],
    ["Gus", "Why is the export empty?"],
    ["Mélanie", "Signing up on mobile took a while."],
  ]);
  const answer = assist(project, { question: "What are customers saying about exports?" });
  assert.deepEqual(answer.evidenceIds, ["note-0", "note-1"]);
  assert.match(answer.sections[0].items[0], /Downloading invoices is hard/);
  assert.deepEqual(assist(project, { question: "What did Mélanie say about signup?" }).evidenceIds, [
    "note-2",
  ]);
  assert.deepEqual(assist(project, { question: "What did Gus say?" }).evidenceIds, ["note-1"]);
  assert.deepEqual(assist(project, { question: "What did Fran say about sign-up?" }).evidenceIds, []);
  assert.deepEqual(assist(project, { question: "Where is my umbrella?" }).evidenceIds, []);
});

test("the current build takes priority and its draft preserves the owner's audience", () => {
  const project = exampleProject();
  const original = structuredClone(project);
  const idea = project.ideas[0];
  const next = assist(project, { question: "What should we build next?" });
  assert.equal(next.title, idea.title);
  assert.deepEqual(next.evidenceIds, idea.feedbackIds);
  const answer = assist(project, { intent: "brief" });
  assert.equal(answer.brief.ideaId, idea.id);
  assert.equal(answer.brief.audience, original.brief.audience);
  assert.equal(answer.brief.solution, idea.description);
  assert.match(answer.brief.problem, /Mira/);
  assert.equal(Object.keys(answer.brief).length, 7);
  assert.deepEqual(project, original, "a suggestion must never update the project");
});

test("choosing a different idea isolates evidence and excludes a conflicting brief", () => {
  const project = exampleProject();
  const idea = project.ideas[1];
  const answer = assist(project, { intent: "brief", opportunityId: idea.id });
  assert.deepEqual(answer.evidenceIds, idea.feedbackIds);
  assert.equal(answer.brief.ideaId, idea.id);
  assert.match(answer.brief.success, /version/);
  assert.doesNotMatch(JSON.stringify(answer), /Mira|sign-up|between meetings/i);
  assert.throws(() => assist(project, { intent: "brief", opportunityId: "missing" }), /choose another idea/i);
  idea.feedbackIds = [];
  const unlinked = assist(project, { intent: "brief", opportunityId: idea.id });
  assert.deepEqual(unlinked.evidenceIds, []);
  assert.doesNotMatch(unlinked.brief.problem, /Mira|Theo/);
});

test("a project with only notes can produce a concrete test, scoped to its strongest theme", () => {
  const project = product([
    ["Anna", "The export cuts off half the rows."],
    ["Lewis", "Downloaded files do not open."],
    ["Zack", "I want to edit my name."],
  ]);
  project.brief.audience = "Independent researchers";
  const { brief, evidenceIds } = assist(project, { question: "Write a product brief" });
  assert.equal(brief.audience, "Independent researchers");
  assert.equal(brief.ideaId, "");
  assert.match(brief.solution, /export/);
  assert.match(brief.success, /files/);
  assert.deepEqual(evidenceIds, ["note-0", "note-1"]);
  const [theme] = assist(project, { intent: "themes" }).themes;
  project.ideas.push({
    id: "export",
    status: "build",
    title: theme.title,
    description: theme.summary,
    feedbackIds: theme.evidenceIds,
  });
  const draft = assist(project, { intent: "brief" });
  assert.equal(
    draft.brief.solution,
    brief.solution,
    "the proposed change must be separate from the source quote",
  );
});

test("questions about the saved brief retrieve the user's own words", () => {
  const project = exampleProject();
  for (const [question, field] of [
    ["Who is this for?", "audience"],
    ["How do we measure success?", "success"],
    ["What could go wrong?", "risks"],
  ]) {
    const response = assist(project, { question });
    assert.equal(response.sections[0].items[0], project.brief[field]);
    assert.equal(response.brief, undefined);
  }
  assert.equal(assist(project, { question: "Show the current brief" }).sections.length, 6);
  assert.equal(assist(product(), { question: "What are the risks?" }).sections.length, 0);
});

test("launch uses the saved success measure and excludes tasks already accepted", () => {
  const project = exampleProject();
  const { tasks } = assist(project, { question: "Make a launch plan" });
  assert.ok(tasks.length > 2);
  assert.ok(tasks.every((item) => item.length <= 240));
  assert.ok(tasks.some((item) => item.includes(project.brief.success)));
  project.tasks.push({ title: tasks[0], done: true });
  assert.deepEqual(assist(project, { intent: "launch" }).tasks, tasks.slice(1));
  assert.deepEqual(
    assist(project, { question: "What’s still open?" }).sections[0].items,
    project.tasks.filter((item) => !item.done).map((item) => item.title),
  );
});

test("test results distinguish the target from an observation or decision", () => {
  const project = exampleProject();
  const request = { question: "What do the results tell us?" };
  const pending = assist(project, request);
  assert.match(pending.title, /waiting/i);
  assert.match(pending.sections[0].items.join(" "), /Target · 8 of 10/);
  assert.doesNotMatch(pending.sections[0].items.join(" "), /Result ·/);
  project.experiments[0].result = "7 of 10";
  project.experiments[0].decision = "Run a second test";
  const done = assist(project, request);
  assert.match(done.sections[0].items.join(" "), /Result · 7 of 10/);
  assert.match(done.sections[0].items.join(" "), /Run a second test/);
});

test("no project data means no invented evidence, proposals or launch plans", () => {
  for (const intent of ["brief", "themes", "ask", "launch"]) {
    const answer = assist(product(), { intent });
    assert.deepEqual(answer.evidenceIds, []);
    assert.deepEqual(answer.themes, []);
    assert.equal(answer.brief, undefined);
    assert.equal(answer.tasks, undefined);
    assert.match(answer.summary, /add a customer note/i);
  }
  assert.throws(() => assist(product(), { question: "x".repeat(2001) }), /2,000/);
  assert.throws(() => assist(product(), { intent: "delete" }), /supported action/);
});

test("unfamiliar and unusual words remain plain text, and large inputs give a visible limit", () => {
  const project = product(Array.from({ length: 620 }, (_, i) => ["Editor " + i, "Constructor works."]));
  const answer = assist(project, { intent: "brief" });
  assert.match(answer.summary, /600 most recent/);
  assert.equal(answer.evidenceIds.length, 600);
  assert.ok(!answer.evidenceIds.includes("note-619"));
  project.ideas.push({ id: "old", title: "Constructor", feedbackIds: ["note-619"] });
  assert.deepEqual(assist(project, { intent: "brief", opportunityId: "old" }).evidenceIds, ["note-619"]);
});
