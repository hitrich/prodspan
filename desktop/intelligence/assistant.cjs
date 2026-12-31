const { clusters, excerpt, indexNotes, matchingNotes, quote, support, tidy } = require("./notes.cjs");

const fields = {
  problem: "Problem",
  audience: "Who it helps",
  solution: "Proposed change",
  scope: "First version",
  success: "How to measure it",
  risks: "What to watch",
};

function answer(title, summary, details = {}) {
  return { engine: "offline", title, summary, themes: [], evidenceIds: [], sections: [], ...details };
}

function ids(notes) {
  return notes.map((note) => note.id);
}

function route(question) {
  if (/\b(?:say|saying|said|feedback|notes?|reports?) (?:on|about|from)\b/iu.test(question)) return "ask";
  if (/\b(audience|who (?:is|are) (?:it|this|we) (?:for|helping|building for))\b/iu.test(question))
    return "audience";
  if (/\b(?:success (?:metric|measure|criteria|look)|measure success|our goal)\b/iu.test(question))
    return "success";
  if (/\b(?:risks?|go wrong|watch out for)\b/iu.test(question)) return "risks";
  if (/\b(?:first version|first release|in scope)\b/iu.test(question)) return "scope";
  if (/\b(?:problem are we solving|pain point)\b/iu.test(question)) return "problem";
  if (/\b(?:read|show|summari[sz]e)\b.*\bbrief\b/iu.test(question)) return "saved";
  if (/\b(brief|prd|specification)\b/iu.test(question)) return "brief";
  if (
    /\b(open|left|outstanding|remaining|progress|status|done|unfinished|pending|tasks?|blockers?)\b/iu.test(
      question,
    )
  )
    return "progress";
  if (/\b(results?|experiments?|tests?|tested|pilot|learned|outcomes?)\b/iu.test(question)) return "results";
  if (/\b(launch|rollout|checklist|release plan|how (?:do|can|should) (?:i|we) ship)\b/iu.test(question))
    return "launch";
  if (
    /\b(build next|prioriti[sz]e|priority|focus on|ship next|which idea|recommend|work on next|what['’]s next)\b/iu.test(
      question,
    )
  )
    return "next";
  if (
    !question ||
    /\b(themes?|patterns?|common|recurring|keeps? coming up|repeated|summari[sz]e feedback|customers saying|people asking for)\b/iu.test(
      question,
    )
  )
    return "themes";
  if (
    /^(?:what is|what['’]s|tell me about|summari[sz]e) (?:this |our |my )?(?:product|project)\b/iu.test(
      question,
    )
  )
    return "overview";
  return "ask";
}

function savedBrief(project, field) {
  const brief = project.brief || {};
  const selected = field === "saved" ? Object.keys(fields) : [field];
  const sections = selected
    .filter((key) => tidy(brief[key]))
    .map((key) => ({ heading: fields[key], items: [excerpt(brief[key], 420)] }));
  if (!sections.length)
    return answer(
      "No answer in the brief yet",
      "Draft a product brief or add this detail to the current one.",
    );
  const idea = project.ideas.find((item) => item.id === brief.ideaId);
  return answer(idea?.title || project.name, "From your saved product brief.", {
    sections,
    evidenceIds: idea?.feedbackIds.slice(0, 8) || [],
  });
}

function start() {
  return answer(
    "Start with a real example",
    "Add a customer note or an idea to give this product a starting point.",
    {
      sections: [
        {
          heading: "Try asking a customer",
          items: [
            "What were you trying to do last time?",
            "Where did you get stuck?",
            "How did you get around it?",
          ],
        },
      ],
    },
  );
}

function themes(notes) {
  if (!notes.length) return start();
  const groups = clusters(notes);
  const repeated = groups.filter((group) => group.notes.length > 1);
  return answer(
    repeated.length ? "What keeps coming up" : "Early signals",
    repeated.length
      ? `“${groups[0].title}” comes up in ${groups[0].label}. Check the original notes before choosing a fix.`
      : "Each of these reports stands alone. Look for another person with the same experience before prioritizing it.",
    {
      themes: groups.map((group) => ({
        title: group.title,
        sample: group.sample,
        summary: `${group.label}. ${group.sample}`,
        evidenceIds: ids(group.notes),
      })),
      evidenceIds: ids(groups[0].notes),
    },
  );
}

function search(notes, question) {
  const { results, keys } = matchingNotes(notes, question);
  if (!results.length) {
    return answer(
      "No matching notes",
      "Try a customer’s name, a word from their feedback, or “What keeps coming up?”",
    );
  }
  const shown = results.slice(0, 4);
  return answer("In their own words", `I found ${support(results).label}. These are the closest matches.`, {
    evidenceIds: ids(shown),
    sections: [{ heading: "From your feedback", items: shown.map((note) => quote(note, keys)) }],
  });
}

function progress(tasks) {
  const open = tasks.filter((task) => !task.done);
  if (!tasks.length)
    return answer("No launch tasks yet", "Ask for a launch plan to turn your idea into a checklist.");
  return answer(
    open.length ? `${open.length} ${open.length === 1 ? "task" : "tasks"} still open` : "Checklist complete",
    `${tasks.length - open.length} of ${tasks.length} done. ${open.length ? "Pick one of these to finish next." : "Review the latest test results before releasing."}`,
    {
      sections: [
        {
          heading: open.length ? "Still to do" : "Completed",
          items: (open.length ? open : tasks).slice(0, 8).map((task) => task.title),
        },
      ],
    },
  );
}

function results(experiments) {
  const finished = experiments.filter((test) => tidy(test.result));
  if (!experiments.length)
    return answer(
      "No tests yet",
      "Add a test in Launch. Choose one task for people to try and decide what a good result would look like.",
    );
  const count =
    experiments.length > 1 ? `${finished.length} of ${experiments.length} tests have results. ` : "";
  return answer(
    finished.length ? "What the tests showed" : "Waiting for results",
    count +
      (finished.length
        ? "Compare each result with the target before deciding what to ship."
        : "Record what happened during the test so you can compare it with the target."),
    {
      sections: [...finished, ...experiments.filter((test) => !tidy(test.result))]
        .slice(0, 5)
        .map((test) => ({
          heading: test.title,
          items: [
            test.metric && `Measure · ${excerpt(test.metric)}`,
            test.target && `Target · ${excerpt(test.target)}`,
            test.result && `Result · ${excerpt(test.result)}`,
            test.decision && `Decision · ${excerpt(test.decision)}`,
          ].filter(Boolean),
        })),
    },
  );
}

// Suggestions are experiments to run, never claims about a customer's intent or test outcomes.
function proposal(group, title) {
  const key = group?.key;
  if (key === "signup" && group.shared.includes("approval")) {
    return [
      "Try an approval link that lets an invited reviewer confirm their decision before creating an account.",
      "Count reviewers who approve the right item without help, out of everyone invited.",
      "Check whether a forwarded or expired link lets someone else approve the item.",
    ];
  }
  const options = {
    signup: [
      "Move optional questions until after the first useful action.",
      "Compare completion rates before and after shortening sign-up.",
      "Check that a returning user can still find their account.",
    ],
    login: [
      "Give people a recovery option on the first failed sign-in.",
      "Count people who regain access without help.",
      "Test what happens when the recovery link expires.",
    ],
    version: [
      "Show a clear version label beside the action and repeat it in the confirmation.",
      "Count how often people pick the current version on the first try.",
      "Try opening an old link after a new version goes live.",
    ],
    timestamp: [
      "Let people mark the exact moment without typing a time code.",
      "Count comments that lead a teammate to the intended moment on the first try.",
      "Check whether a later edit moves the marker away from its original meaning.",
    ],
    export: [
      "Offer one sample export with a preview of the file and its contents.",
      "Count files that open correctly in the customer’s usual tool on the first attempt.",
      "Try a large file and check for missing fields or rows.",
    ],
    import: [
      "Preview a sample of the file and flag any rows that need attention before saving.",
      "Compare the number of records added with the number in the original file.",
      "Try importing the same file twice and check for duplicates.",
    ],
    search: [
      "Show a short list of matches with enough detail to tell similar results apart.",
      "Count searches that lead to the right item on the first try.",
      "Check what happens when nothing matches.",
    ],
    payment: [
      "Show the total before payment and give the buyer a clear receipt.",
      "Count successful payments out of all checkout attempts.",
      "Check that retrying a failed payment cannot charge someone twice.",
    ],
    notification: [
      "Let people preview one notification and choose when to receive it.",
      "Count important updates people notice without a reminder.",
      "Check whether a quiet period hides an urgent update.",
    ],
    mobile: [
      "Sketch the shortest path to the main action on a phone.",
      "Count people who finish on their phone without switching devices.",
      "Try the smallest screen with the keyboard open.",
    ],
  };
  return Object.hasOwn(options, key)
    ? options[key]
    : [
        `Prototype one change for “${excerpt(title, 80)}”. Ask someone to repeat the task that prompted the idea.`,
        "Compare how many people finish the task without help using the current version and the prototype.",
        "Watch for people who finish the task but still go back to their old workaround.",
      ];
}

function chooseIdea(project, requested, intent) {
  if (requested) {
    const idea = project.ideas.find((item) => item.id === requested);
    if (!idea) throw Error("This idea is no longer available. Choose another idea and try again.");
    return idea;
  }
  if (!["brief", "launch", "next"].includes(intent)) return undefined;
  if (intent !== "next" && project.brief?.ideaId) {
    const idea = project.ideas.find((item) => item.id === project.brief.ideaId);
    if (idea) return idea;
  }
  // Respect the owner's decision to start building before suggesting a new direction.
  for (const status of ["build", "consider"]) {
    let best;
    for (const idea of project.ideas) {
      if (idea.status === status && (!best || idea.feedbackIds.length > best.feedbackIds.length)) best = idea;
    }
    if (best) return best;
  }
}

function plan(project, idea, notes, intent) {
  const group = clusters(notes, 1)[0];
  const selected = idea ? notes : group?.notes || [];
  const saved = project.brief || {};
  const sameIdea = !saved.ideaId || saved.ideaId === idea?.id;
  const useSaved = intent === "launch" && sameIdea;
  const title =
    idea?.title ||
    group?.title ||
    (project.description || (sameIdea && (saved.problem || saved.solution)) ? project.name : "");
  if (!title) return start();
  const [change, measure, risk] = proposal(group, title);
  const names = [...new Set(selected.map((note) => note.customer).filter(Boolean))].slice(0, 3);
  const invitees = new Intl.ListFormat("en").format(names.map((name) => excerpt(name, 40)));
  const audience =
    (sameIdea && saved.audience) ||
    (names.length
      ? `People who reported this, including ${invitees}.`
      : "People who recently tried this task and had to find a workaround.");
  const summary = selected.length
    ? `${support(selected).label} ${idea ? "linked to this idea" : "on this topic"}. ${group.sample}`
    : "This is a starting point. Link a customer note before deciding what to build.";
  // Turning a theme into an idea prefills its description with evidence. Keep
  // that quote in the problem and give the owner a separate change to try.
  const description = tidy(idea?.description);
  const copiedTheme = group && description === `${group.label}. ${group.sample}`;
  const solution =
    (copiedTheme ? change : description) ||
    idea?.title ||
    (group && change) ||
    (sameIdea && saved.solution) ||
    project.description ||
    change;
  if (intent === "next") {
    return answer(title, summary, {
      evidenceIds: ids(selected),
      sections: [
        {
          heading: idea?.status === "build" ? "Already in progress" : "Try this first",
          items: [excerpt(solution, 420)],
        },
        {
          heading: "How to test it",
          items: [
            invitees
              ? `Invite ${invitees} to try the first version.`
              : "Ask a customer to repeat the task without instructions.",
            measure,
          ],
        },
      ],
    });
  }

  const brief = {
    ideaId: idea?.id || "",
    audience,
    problem: selected.length
      ? summary
      : `Check the need behind “${title}”. Ask what went wrong the last time someone tried it.`,
    solution,
    scope: `Show one path through “${excerpt(title, 100)}”. Include the starting point, the main action and a way to check the result.`,
    success: measure,
    risks: risk,
  };
  if (intent === "brief") {
    return answer(`Brief for ${excerpt(title, 96)}`, "Review these six fields before saving the draft.", {
      evidenceIds: ids(selected),
      sections: Object.entries(fields).map(([field, heading]) => ({
        heading,
        items: [excerpt(brief[field], 420)],
      })),
      brief,
    });
  }

  const planFor = (field) => excerpt((useSaved && saved[field]) || brief[field], 155);
  const topic = `“${excerpt(title, 80)}”`;
  const proposed = [
    `Build a walkthrough. ${planFor("scope")}`,
    invitees
      ? `Invite ${invitees} to try ${topic} without help.`
      : `Recruit testers from this group. ${planFor("audience")}`,
    `Try this before release. ${planFor("risks")}`,
    `Compare your test results with the goal. ${planFor("success")}`,
    `Share a short demo of ${topic} and tell people where to send feedback.`,
    `Review the first week of feedback on ${topic} and decide what to adjust.`,
  ].map((task) => excerpt(task, 240));
  const existing = new Set(project.tasks.map((task) => tidy(task.title).toLowerCase()));
  const tasks = proposed.filter((task) => !existing.has(task.toLowerCase()));
  return answer(
    `Launch plan for ${topic}`,
    tasks.length
      ? "Choose the steps you want to add to your checklist."
      : "These steps are already on your checklist.",
    {
      tasks,
      evidenceIds: ids(selected),
    },
  );
}

function assist(project, request = {}) {
  if (!project) throw Error("Open a product before asking a question.");
  if (!request || typeof request !== "object" || Array.isArray(request))
    throw Error("Choose a question or action.");
  const { intent = "ask", opportunityId, question = "" } = request;
  if (!["ask", "brief", "launch", "themes"].includes(intent)) throw Error("Choose a supported action.");
  if (typeof question !== "string" || question.length > 2000)
    throw Error("Use a question of 2,000 characters or less.");
  const mode = intent === "ask" ? route(tidy(question)) : intent;
  if (mode === "progress") return progress(project.tasks);
  if (mode === "results") return results(project.experiments);
  if (mode === "saved" || Object.hasOwn(fields, mode)) return savedBrief(project, mode);
  if (mode === "overview")
    return answer(
      project.name,
      project.description || "Add a description to explain who this product helps.",
    );
  const idea = chooseIdea(project, opportunityId, mode);
  const { notes, limited } = indexNotes(project.feedback, idea?.feedbackIds);
  let response;
  if (mode === "themes") response = themes(notes);
  else if (mode === "ask") response = search(notes, question);
  else response = plan(project, idea, notes, mode);
  if (limited)
    response.summary += ` Based on excerpts from the ${notes.length} most recent notes in this selection.`;
  return response;
}

module.exports = { assist };
