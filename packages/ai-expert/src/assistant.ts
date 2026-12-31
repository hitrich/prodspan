import { type AssistantId, assistants } from "@prodspan/domain/helpers";
import type { Citation } from "./grounding/citation-verifier.js";

const introductions = {
  forge:
    "Give me a change you’re about to ship. I’ll turn the part that worries you into a test with a clear pass or fail.",
  bloom:
    "I help you find the question worth asking in your next customer interview. What surprised you in the last one?",
  pico: "I follow the money down to a single successful run, including the retries. Which feature should we price out?",
  orbit:
    "I track changes in product health and work out who felt them. Is there a dip or spike you’d like to look at together?",
  ember: "I’ll help you pick what to fix first. Give me two things competing for the same week.",
  wisp: "I look for the moment a competitor’s announcement changes a buyer’s mind. Which rival are you watching?",
  scout:
    "I trace patterns across reports and releases. Give me a hunch and I’ll look for the case that could prove it wrong.",
  regent: "I compare what you expected to happen with what actually happened. Which bet is up for review?",
  val: "I listen for the point where a customer got stuck. Which part of their experience would you like to hear about in their own words?",
  volt: "I design alerts that tell someone what to do next. Which problem needs to wake you up, and which can wait until morning?",
} satisfies Record<AssistantId, string>;

// Only a standalone greeting or identity question is answered locally. Even
// "Hi Scout, why did exports stall?" belongs in the normal evidence pipeline.
export function introduction(id: AssistantId, question: string): string | undefined {
  const name = assistants[id].name;
  const line = question
    .toLowerCase()
    .trim()
    .replace(/[!?.]+$/u, "")
    .replace(/[,!?.\s]+/gu, " ");
  const greeting = /^(?:hi|hello|hey|good (?:morning|afternoon|evening))(?: there)?(?: |$)/u;
  const rest = line.replace(greeting, "").replace(new RegExp("^" + name.toLowerCase() + "(?: |$)"), "");
  if (
    !(greeting.test(line) && !rest) &&
    !/^(?:who are you|what(?: is|['’]s) your name|introduce yourself|tell me about yourself|what do you do|what can you (?:do(?: for me)?|help(?: me)? with)|how can you help(?: me)?)$/u.test(
      rest,
    )
  )
    return undefined;
  return "I’m " + name + ". " + introductions[id];
}

// Only our versioned profile belongs in the trusted prefix. Questions, retrieved
// text and thread history stay in the normal, separately fenced prompt zones.
export function assistantInstructions(id: AssistantId): string {
  const profile = assistants[id];
  return [
    `Answer as ${profile.name}, ProdSpan's ${profile.specialty.toLowerCase()} assistant.`,
    profile.voice,
    profile.expertise,
    "Answer the user's current question directly, using the selected lens. Apply your specialty only where it helps. Skip introductions and signatures.",
    "Follow the workspace rules and citation requirements. Use exact evidence IDs for observations. Begin uncited advice with Recommendation, questions with Question and hypotheses with Hypothesis.",
    "Write for the person deciding what to do next. Start with a direct answer, explain what changed for customers and why, then suggest one specific next step. Omit internal tool names, run status and process narration.",
    "If evidence is insufficient, name the missing information. Never claim to have taken an action.",
  ].join(" ");
}

// Ask for a concrete follow-up suited to the decision the user can see.
const followThrough: Record<AssistantId, string> = {
  forge:
    "For nextStep give a reproducible test in staging using the normal sign-in and security controls. State when to halt the rollout.",
  bloom:
    "For nextStep ask the buyer one open question about their last attempt. Avoid leading questions and proposed solutions.",
  pico: "Describe the retry and cache assumptions together as a simulation. Only prices and traffic are held fixed. Suggest measuring the isolated savings from retries.",
  orbit: "Describe only the observed symptom. For nextStep narrow it to an affected group or release.",
  ember:
    "Lead with the highest recorded risk or blocked task. Revenue at risk is exposure only. Name one way to test the assumption.",
  wisp: "Use one sentence stating only whether any churn is linked to this change. Leave exposure to the card. Never infer satisfaction or impact. Ask what drove a specific buying decision.",
  scout: "For nextStep give a concrete counterexample or check that would disprove the explanation.",
  regent:
    "Missing a target does not mean the metric fell. Describe progress relative to the target. Check that same cohort before investing again.",
  val: "Describe the customer's task in their own words. Ask the customer a direct question about what they did next. Avoid technical diagnoses and jargon.",
  volt: "Describe exactly what the customer saw. Never diagnose the cause of a redirect, delay or other symptom. For nextStep give only the visible failure and the successful recovery. Use exactly: Alert when ...; clear when ... . Never propose thresholds, retries, durations or counts.",
};
export function actionGuidance(id: AssistantId, lens: string, forecast: boolean) {
  if (lens === "gtm_launch_director")
    return "Separate the finding from the proposed experiment. Never imply an experiment has started. Name one customer behavior to observe during the experiment.";
  if (forecast)
    return "Describe what was used to calibrate the simulation. Leave all durations and probabilities to the timeline. Suggest checking the scope or dependencies before promising a date.";
  return assistants[id].lens === lens
    ? followThrough[id]
    : "Suggest a small experiment that tests the decision on the card.";
}

// Retry a failed measurement as an observation. Only project intact sentences
// from the same verified excerpts. The cited original and all chart readings
// remain available to the renderer and the independent verifier.
export function qualitativeSources(citations: Citation[], ids: string[]) {
  return citations.flatMap((c) => {
    if (c.verificationStatus !== "verified" || !ids.includes(c.citationId)) return [];
    const excerpts = c.excerpt.split(/(?<=[.!?])\s+/).filter((s) => !/\p{N}/u.test(s) && /\p{L}/u.test(s));
    return excerpts.length
      ? [{ source: c.citationId, reading: excerpts.join(" ") + " [[" + c.citationId + "]]" }]
      : [];
  });
}

type Turn = {
  question: string;
  lens: string;
  warning: boolean;
  launchStage?: string;
  citations?: readonly Citation[];
};

// Read measurements from a single verified source at a time. Never combine
// counts across scopes, infer conversions from missing data or quote free text.
function reading(id: AssistantId, turn: Turn): string | undefined {
  if (turn.warning) return;
  for (const item of turn.citations ?? []) {
    if (item.verificationStatus !== "verified") continue;
    const from = (entity: string, label: string, unit: "count" | "pct" = "count") =>
      item.authoritativeNumbers.find((n) => n.entity === entity && n.label === label && n.unit === unit)
        ?.value;
    const proof = "[[" + item.citationId + "]]";
    if (turn.lens === "discovery_coach" && item.sourceKind === "clickhouse_query") {
      const signals = from("Selection", "signals");
      const accounts = from("Selection", "accounts");
      const contributors = from("Selection", "feedback_accounts");
      if (id === "scout" && signals && accounts && accounts > 1)
        return `I found ${signals.toLocaleString("en-US")} signals across ${accounts.toLocaleString("en-US")} accounts in this selection ${proof}.`;
      if (contributors && contributors > 1) {
        const count = contributors.toLocaleString("en-US");
        if (id === "val") return `We have feedback from ${count} accounts in this selection ${proof}.`;
        if (id === "bloom")
          return `I’d look for contrasting experiences among the ${count} accounts that shared feedback in this selection ${proof}.`;
      }
    }
    if (
      id === "ember" &&
      turn.lens === "gtm_launch_director" &&
      turn.launchStage === "onboarding_activation" &&
      item.sourceKind === "gtm_launch_blueprint"
    ) {
      const signups = from("Launch", "observed_signups");
      const activated = from("Launch", "observed_activated");
      const rate = from("Launch", "activation", "pct");
      const landing = from("Launch", "visit_to_signup", "pct");
      if (!signups || activated == null || rate == null) continue;
      const comparison =
        landing == null ? "" : ` On the same launch, ${landing}% of visits led to a signup ${proof}.`;
      return (
        `I’d start with onboarding. This launch recorded ${activated.toLocaleString("en-US")} activations from ${signups.toLocaleString("en-US")} signups (${rate}%) ${proof}.` +
        comparison
      );
    }
  }
}

const missing = {
  forge:
    "Can you share a failing input and what the user expected to see? I’d use that pair to build the test.",
  bloom:
    "I’d start with a recent attempt. Can someone walk you through the last time they tried to finish this task?",
  pico: "I’d need usage, billed cost and revenue for the same period. Keep retries separate from completed work.",
  orbit: "Can you compare the same surface in an earlier window with a similar mix of accounts?",
  ember: "I’d hold off on ranking fixes. Who’s blocked today, and which of them has a way around it?",
  wisp: "I’d look for a dated change and a buyer who mentioned it when deciding whether to switch.",
  scout: "Can you widen the window and look for the same symptom in an unrelated account?",
  regent: "Keep the verdict open. Gather the original target and a follow-up reading for the same cohort.",
  val: "Could you bring in feedback from someone who tried this task? I’d like to hear how they describe the obstacle.",
  volt: "Before choosing a threshold, capture a quiet period and a known incident at the same traffic level.",
} satisfies Record<AssistantId, string>;

// In growth views the same helper works on launch evidence instead of assuming
// that the workspace contains its usual issue, signal, model trace or bet.
const growth = {
  forge: "Run the first-use path with a new account. Which failure would make you stop the launch?",
  bloom:
    "Ask a person who left early what they expected to happen next. Compare that with someone who stayed.",
  pico: "Price the channel per activated customer. Include the cost of serving people who leave during the trial.",
  orbit:
    "Compare activation within each channel before and after the change. Does the overall trend hold inside each group?",
  ember:
    "I’d pick the earliest step that blocks a ready buyer. What can you change there before spending more on traffic?",
  wisp: "What would a buyer have to give up to switch? Check the answer with someone still using the alternative.",
  scout:
    "Trace each report to its original buyer. Count retellings of the same complaint together before judging demand.",
  regent:
    "Set the activation target and the date you’ll judge it. Compare channels using cohorts that have had equal time to convert.",
  val: "Ask buyers what they were doing just before they tried the product. Keep their words beside the step where they left.",
  volt: "Watch for a break between visits and activation. Test the alert against a normal traffic burst before turning it on.",
} satisfies Record<AssistantId, string>;

// Local mode keeps the card's actual analysis and its citations intact. The
// question selects a follow-up, never text to repeat. Link the relevant record
// without copying customer prose, interpreting figures or inventing a source.
export function localAnswer(id: AssistantId, text: string, turn: Turn): string {
  const { question, warning, lens, citations = [] } = turn;
  const observation = reading(id, turn);
  function reference(kind: Citation["sourceKind"], metric?: string) {
    const source = citations.find(
      (c) =>
        c.verificationStatus === "verified" &&
        c.sourceKind === kind &&
        (!metric || c.authoritativeNumbers.some((number) => number.label === metric)),
    );
    if (!source || text.includes(`[[${source.citationId}]]`)) return "";
    return ` [[${source.citationId}]]`;
  }
  function followUp() {
    if (warning) return missing[id];
    if (observation && id === "ember")
      return "Test a shorter path to the first successful task. Keep traffic sources comparable and check whether more signups activate without a drop in paid conversion.";
    if (lens === "gtm_launch_director") return growth[id];
    switch (id) {
      case "forge": {
        const issue = reference("clustered_issue");
        return /\b(stop|rollout|rollback|ship|release)\b/i.test(question)
          ? `Replay the failing case${issue} on the release candidate and the previous build. Stop if the failure repeats or the passing control breaks.`
          : `Isolate the smallest failing input${issue}. Change just the suspected condition and write down the expected result for each run.`;
      }
      case "bloom": {
        const report = reference("product_signal");
        return /\b(interview|ask|question|counterexample)\b/i.test(question)
          ? `I’d ask someone who got past the obstacle${report} how they did it. What did they try before that worked?`
          : `Set the requested feature aside for a moment. What was the customer trying to finish${report}, and how did they manage without it?`;
      }
      case "pico": {
        const trace = reference("ai_eval_trace", "gross_margin");
        return /\b(price|pricing|plans?|discounts?)\b/i.test(question)
          ? `Hold usage steady${trace} and vary the plan price. At what price would the heaviest users stop covering their costs?`
          : `I’d hold the unit rate steady${trace} and separate retries from completed runs. Then hold volume steady and compare the rates.`;
      }
      case "orbit": {
        const surface = reference("metric_node");
        return /\b(trend|change[ds]?|shift|window|compare|baseline)\b/i.test(question)
          ? `Compare this surface${surface} across matching weekdays. Does the shift hold when you keep the same accounts in both windows?`
          : `I’d narrow the view to a single surface${surface}. Are the same customers seeing trouble elsewhere in the product?`;
      }
      case "ember": {
        const issue = reference("clustered_issue");
        return /\b(wait|waiting|delay|urgent|urgency|week)\b/i.test(question)
          ? `If people can’t finish the task${issue}, I’d clear that path first. If they have a workaround, what gets worse by waiting?`
          : `I’d weigh the cost of leaving this unresolved${issue} against the work it would displace. Which choice is harder to undo?`;
      }
      case "wisp": {
        const change = reference("competitor_diff");
        return /\b(match|copy|parity|respond|build)\b/i.test(question)
          ? `Before matching the change${change}, ask a buyer to try the same task in both products. Where does the alternative save real work?`
          : `I’d line the change${change} up with the buyer’s timeline. Did they name that capability before deciding to switch?`;
      }
      case "scout": {
        const sample = reference("clickhouse_query", "signals");
        return /\b(releases?|versions?|deployments?|cause|regression)\b/i.test(question)
          ? `Split the signals${sample} by release. Can you find the symptom in an account that never received the change?`
          : `Group the signals${sample} by account and collapse repeated events. Which pattern survives when you exclude the busiest account?`;
      }
      case "regent": {
        const bet = reference("decision_log", "expected_arr");
        return /\b(when|date|reassess|review|window|forecast)\b/i.test(question)
          ? `Check when the full cohort${bet} will reach the agreed review window. Until then, I’d keep the outcome open.`
          : `Return to the original stop condition${bet}. Would the latest reading justify another round of work under that agreement?`;
      }
      case "val": {
        const report = reference("product_signal");
        return /\b(group|themes?|patterns?|feedback)\b/i.test(question)
          ? `I’d sort the feedback${report} by what people were trying to finish. Keep the exceptions visible, especially where someone found a workaround.`
          : `Look for the moment a customer had to change course${report}. In their words, what did they do next?`;
      }
      case "volt": {
        const history = reference("clickhouse_query", "guardrail_signals");
        return /\b(false|noise|noisy|threshold|volume)\b/i.test(question)
          ? `Replay the check${history} against quiet periods and known incidents. If a brief spike would page someone, require a sustained breach and a minimum sample.`
          : `Test the recovery path${history}. If traffic disappears, keep missing data separate from a healthy reading.`;
      }
    }
  }
  return [observation, text, followUp()].filter(Boolean).join("\n\n");
}
