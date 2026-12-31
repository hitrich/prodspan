const { randomUUID } = require("node:crypto");

// Fictional notes for a first run. The project is editable like every other project.
function exampleProject() {
  const now = Date.now();
  const stamp = (hoursAgo) => new Date(now - hoursAgo * 3_600_000).toISOString();
  const record = (hoursAgo, fields) => ({
    id: randomUUID(),
    createdAt: stamp(hoursAgo),
    updatedAt: stamp(hoursAgo),
    ...fields,
  });
  const feedback = [
    record(2, {
      customer: "Mira",
      source: "Client interview",
      text: "I opened the review link on my phone. I just wanted to approve the video, but it asked me to create an account.",
    }),
    record(7, {
      customer: "Theo",
      source: "Support",
      text: "The client replied “looks good” by email. Now I have to ask whether they watched version two or version three.",
    }),
    record(22, {
      customer: "Camille",
      source: "Email",
      text: "Could I tap the video and leave a comment at that exact second? Typing out time codes on my phone takes forever.",
    }),
    record(42, {
      customer: "Sam",
      source: "Support",
      text: "Can clients approve a cut without an account? Two of mine got stuck at sign-up and sent their notes in a text instead.",
    }),
    record(61, {
      customer: "Nina",
      source: "Client interview",
      text: "I had five minutes before my train. I tapped approve on my phone, saw the sign-up form and closed the tab.",
    }),
    record(87, {
      customer: "Ravi",
      source: "Email",
      text: "The new version label helps. I’d also like to see which version the client approved when I open the project.",
    }),
  ];
  const ideas = [
    record(1, {
      title: "Approve a cut without signing up",
      description: "Let invited clients approve the current version from a private link on their phone.",
      status: "build",
      feedbackIds: [feedback[0].id, feedback[3].id, feedback[4].id],
    }),
    record(6, {
      title: "Put the version in the approval receipt",
      description:
        "Show the approved version, client and date in one place so editors know which file to deliver.",
      status: "consider",
      feedbackIds: [feedback[1].id, feedback[5].id],
    }),
    record(21, {
      title: "Pin a comment to a frame",
      description: "Pause playback when clients start typing and attach the current time to the comment.",
      status: "consider",
      feedbackIds: [feedback[2].id],
    }),
  ];
  return {
    ...record(120, {}),
    name: "Cutroom",
    description: "A review space where freelance video editors share rough cuts and get client approval.",
    updatedAt: stamp(0),
    example: true,
    feedback,
    ideas,
    brief: {
      ideaId: ideas[0].id,
      audience: "Busy clients who review video on a phone between meetings.",
      problem:
        "The sign-up screen interrupts approval. Clients leave the page and editors chase replies across texts and email.",
      solution:
        "Open the current cut from a private link. Let the client confirm the version and approve it without an account.",
      scope:
        "Show the version, play the cut, confirm approval and email a receipt. Leave frame comments for a later release.",
      success: "At least 8 of 10 invited clients approve the right version on their phone without help.",
      risks:
        "A forwarded link could reach the wrong person. Let editors revoke access and expire links when a new cut replaces the old one.",
    },
    tasks: [
      record(1, { title: "Invite ten clients to try mobile approval", done: false }),
      record(1, { title: "Check that an expired link cannot approve an old version", done: false }),
      record(1, { title: "Sketch the mobile approval and receipt screens", done: true }),
    ],
    experiments: [
      record(1, {
        title: "Mobile approval pilot",
        hypothesis:
          "Removing sign-up will help clients approve the right version before they leave the review page.",
        metric: "Clients who approve the right version without help",
        target: "8 of 10 clients",
        result: "",
        decision: "",
      }),
    ],
  };
}

module.exports = { exampleProject };
