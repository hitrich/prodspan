const assert = require("node:assert/strict");
const test = require("node:test");
const { designPrompt } = require("../src/design.cjs");
const { exampleProject } = require("../local/example.cjs");

test("the design handoff includes only reviewed brief fields and omits blank sections", () => {
  const { brief, feedback } = exampleProject();
  brief.risks = " ";
  const prompt = designPrompt({ ...brief, feedback });
  assert.ok(prompt.includes(brief.solution));
  assert.ok(prompt.includes(brief.success));
  assert.ok(!prompt.includes(brief.ideaId));
  assert.ok(!prompt.includes("What could go wrong"));
  assert.ok(!prompt.includes(feedback[0].text));
  assert.throws(() => designPrompt(Object.fromEntries(Object.keys(brief).map((key) => [key, ""]))), /brief/);
});
