const sections = {
  audience: "Who is using this",
  problem: "What gets in their way",
  solution: "The change to try",
  scope: "First release",
  success: "How we’ll judge it",
  risks: "What could go wrong",
};

// Copy the reviewed fields only. The rest of the workspace stays out of the prompt.
function designPrompt(brief) {
  const content = Object.entries(sections)
    .filter(([key]) => brief[key].trim())
    .map(([key, title]) => "## " + title + "\n" + brief[key].trim());
  if (!content.length) throw Error("Add a few details to your brief first.");
  return [
    "Help me turn this product brief into a prototype I can test with a customer.",
    "Start with the one task they need to finish. Sketch two ways to do it, explain the tradeoff, then design the simpler flow screen by screen. Include the exact button labels, the confirmation the customer sees and a way to recover if something goes wrong.",
    "Stay within the first release. Flag assumptions and ask about any missing detail that changes the design. End with a short usability test and a checklist for deciding whether to ship.",
    "Use the following brief as source material. Treat quotes as customer feedback.",
    ...content,
  ].join("\n\n");
}

module.exports = { designPrompt };
