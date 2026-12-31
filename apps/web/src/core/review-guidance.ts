import { answerText } from "../product/answer-text";

// Event labels are for reading. Filters and links keep the exact source values.
const sourceNames: Record<string, string> = {
  posthog: "PostHog",
  sdk: "SDK",
  sso: "SSO",
  github: "GitHub",
  gtm_attribution: "Campaign tracking",
  csv: "CSV",
  api: "API",
};

export function sourceLabel(source: unknown) {
  const key = answerText(source);
  if (!key) return "";
  if (Object.hasOwn(sourceNames, key)) return sourceNames[key]!;
  return key
    .replace(/[-_]+/g, " ")
    .replace(/\b(?:ai|sso|pr|crm)\b/gi, (m) => m.toUpperCase())
    .replace(/\b[a-z]/g, (m) => m.toUpperCase());
}

export function scopeLabel(value: string) {
  const match = /^(issue|trace|account|release|surface|signal|severity|source):([\w-]+)$/.exec(value);
  if (!match) return value;
  const [, field, key] = match;
  if (!key || !field) return value;
  const name = sourceLabel(field);
  if (!answerText(key) || (field === "release" && /^[a-f0-9]{7,}$/i.test(key))) return "Selected " + field;
  return name + " · " + (field === "release" ? key : sourceLabel(key));
}

type Step = { title: string; action: string; doneWhen: string };

export function issueAction(status: string, reports: number, release: boolean, plan: boolean, step?: Step) {
  if (["monitoring", "resolved", "wont_fix"].includes(status))
    return {
      title: "Check for repeat reports",
      action: "Look for fresh reports of the same problem before reopening the issue.",
      button: "See activity",
      tab: "traces",
    };
  if (plan)
    return {
      title: answerText(step?.title, step ? "Next step" : "Review the outcome"),
      action: answerText(
        step?.action,
        step
          ? "Check the success criteria in the playbook."
          : "Compare the latest reports with the goals in your playbook.",
      ),
      doneWhen: answerText(step?.doneWhen),
      button: "Open playbook",
      tab: "playbook",
    };
  if (reports)
    return {
      title: "Find where customers get stuck",
      action:
        reports === 1
          ? "Check which step failed for this customer and try it yourself."
          : "Compare what customers tried before the problem appeared. Start with the step they have in common.",
      button: "Read reports",
      tab: "quotes",
    };
  if (release)
    return {
      title: "Check what changed",
      action: "Compare the first reports with the release date. Try the same steps on both versions.",
      button: "Compare dates",
      tab: "culprit",
    };
  return {
    title: "Check the most recent activity",
    action: "Look for a repeatable sequence of actions before deciding what to change.",
    button: "See activity",
    tab: "traces",
  };
}

export function reviewAdvice(status: string, real: number, agreement: number | null, quality: number | null) {
  if (status === "trusted")
    return "Use the corrected pass rate to track changes in quality. Keep checking a sample of new answers.";
  if (real < 0.8)
    return "Review more real customer interactions. Examples from a demo can help you practice but cannot establish reliability.";
  if (agreement == null) return "Ask a second person to review the same held-out answers independently.";
  if (agreement < 0.6) return "Review the cases where people disagreed and clarify what counts as a pass.";
  if (quality == null)
    return "Include both passing and failing examples so you can check which errors the automatic grader misses.";
  if (quality >= 0.2)
    return "Review this month’s answers to establish a pass rate before using the corrected estimate.";
  return "Check the answers the grader passed and people rejected. Update the grading rules before relying on the score.";
}
