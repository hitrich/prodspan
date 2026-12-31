// Shared by the expert and the browser. Slots have no model-supplied arguments.
// The only strings ever passed to OpenUI are generated from this vocabulary.
const specialties = {
  cagan_four_risk: "Risks",
  dhm_scorecard: "Advantage",
  counter_strategy_diff: "Response",
  pricing_margin_simulator: "Margin",
  spec_prd_diff: "ReleaseChecks",
  ost_diagnostic: "Discovery",
  lno_outcome_audit: "Outcomes",
  decision_playbook: "Playbook",
  unicorn_opportunity_card: "BuyerTest",
  gtm_launch_blueprint_card: "Launch",
} as const;

export const answerParts = [
  "Insight",
  "Finding",
  "Impact",
  "Voice",
  "Steps",
  "Schedule",
  "Commitment",
  "Change",
  "Traction",
  ...Object.values(specialties),
] as const;

export type AnswerPart = (typeof answerParts)[number];
type Layout = AnswerPart[];
type Payload = Record<string, unknown>;

export function specialist(payload: Payload) {
  if (payload.mode === "traction") return "Traction";
  const kind = String(payload.cardType);
  return Object.hasOwn(specialties, kind) ? specialties[kind as keyof typeof specialties] : undefined;
}

// Every choice preserves the relevant decision tool. A connected agent can put
// the explanation first or lead with evidence. Local replies omit repetitive prose.
export function answerLayouts(
  payload: Payload,
  {
    generated,
    voice,
    forecast,
    change,
  }: {
    generated: boolean;
    voice?: boolean;
    forecast?: boolean;
    change?: boolean;
  },
): Layout[] {
  const main = specialist(payload);
  let variants: Layout[] = main ? [[main]] : [];
  if (forecast) variants = [["Commitment"], ["Schedule"]];
  else if (payload.issueReview) {
    variants = [
      ["Finding", "Impact", "Steps"],
      ["Finding", "Steps", "Impact"],
    ];
    if (voice) variants.push(["Finding", "Voice", "Steps"]);
  }
  if (change)
    variants = variants.flatMap((parts): Layout[] => [
      ["Change", ...parts],
      [...parts, "Change"],
    ]);
  if (!generated) return variants;
  return variants.flatMap((parts): Layout[] => [
    [...parts, "Insight"],
    ["Insight", ...parts],
  ]);
}

export function openUIProgram(parts: Layout) {
  return "root = Answer([" + parts.map((name) => name + "()").join(", ") + "])";
}

export function matchingLayout(choices: Layout[], proposed: unknown) {
  if (typeof proposed === "string" && proposed.length <= 256) {
    const compact = proposed.replace(/\s/g, "");
    return choices.find((parts) => openUIProgram(parts).replaceAll(" ", "") === compact);
  }
}

// An explicit request fixes the relevant control, while the model still
// chooses where to put the finding relative to that control.
export function layoutsForQuestion(choices: Layout[], question: string) {
  let candidates: Layout[] = [];
  if (
    /\b(quote[s]?|verbatim|feedback|complaints?|customer voice|customers? (say|saying|said))\b/i.test(
      question,
    )
  )
    candidates = choices.filter((parts) => parts.includes("Voice"));
  else if (/\b(typical|median|p50)\b/i.test(question))
    candidates = choices.filter((parts) => parts.includes("Schedule"));
  else if (/\b(next step|first step|do first|start with)\b/i.test(question))
    candidates = choices.filter(
      (parts) => parts.includes("Steps") && parts.indexOf("Steps") < parts.indexOf("Impact"),
    );
  return candidates.length ? candidates : choices;
}

export function chooseLayout(choices: Layout[], proposed: unknown, question = "") {
  const available = layoutsForQuestion(choices, question);
  return matchingLayout(available, proposed) ?? available[0];
}

// Both the model and the evidence drawer follow the same source bindings.
// Some decision cards attach evidence to individual risks instead of the root.
export function answerSourceIds(payload: Payload, text = "") {
  const ids = new Set(text.match(/\bev_[\w-]+/g) ?? []);
  const record = (v: unknown): Payload => (v && typeof v === "object" ? (v as Payload) : {});
  for (const item of [
    payload,
    record(payload.opportunityCost),
    ...Object.values(record(payload.risks)).map(record),
  ]) {
    const list = item.citationIds ?? item.evidenceCitations;
    if (Array.isArray(list)) for (const id of list) if (typeof id === "string") ids.add(id);
  }
  if (typeof payload.calcEvidenceId === "string") ids.add(payload.calcEvidenceId);
  return ids;
}

export function presentationPrompt(choices: Layout[]) {
  if (!choices.length) return "";
  return (
    ' In "ui", copy ONE of these exact strings. Lead with Insight for advice, otherwise lead with the tool.' +
    (choices.some((parts) => parts.includes("Voice"))
      ? " Choose Voice to hear customers, Steps before Impact for a first action."
      : "") +
    (choices.some((parts) => parts.includes("Schedule"))
      ? " Choose Schedule for typical delivery, Commitment for a safe deadline."
      : "") +
    " Options: " +
    choices.map(openUIProgram).join(" | ")
  );
}
