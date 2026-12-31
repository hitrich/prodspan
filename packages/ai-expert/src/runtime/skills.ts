import { createHash } from "node:crypto";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { parse } from "yaml";

import { SkillFrontmatterSchema } from "../schemas.js";

const lenses = {
  cpo_skeptic: "cagan-four-risks-critic",
  discovery_coach: "torres-ost-discovery-coach",
  competitive_strategist: "biddle-dhm-competitor-strategist",
  outcome_auditor: "doshi-lno-outcome-auditor",
  unit_economics_cfo: "ai-unit-economics-cfo",
  spec_eval_architect: "spec-and-eval-architect",
  gtm_launch_director: "gtm-launch-director",
};
export type Lens = keyof typeof lenses;
export function routeLens(route: string, question: string): Lens {
  if (/\b(prd|spec|evals?|test plan|acceptance criteria|traces?)\b/i.test(question))
    return "spec_eval_architect";
  if (/\b(premortem|viability|feasibility|product risks?|four risks|4 risks)\b/i.test(question))
    return "cpo_skeptic";
  if (
    /\b(launch|campaigns?|signups?|onboarding|funnel)\b/i.test(question) &&
    /\b(drop(?:ping)? off|los(?:e|ing)|bottlenecks?|conversion|activation|spend)\b/i.test(question)
  )
    return "gtm_launch_director";
  if (/\b(margin|pricing|costs?|economics|ptu|paygo)\b/i.test(question)) return "unit_economics_cfo";
  if (/\b(competitors?|rivals?|parity)\b/i.test(question)) return "competitive_strategist";
  if (
    /\b(issues?|broken|stall(?:ing|s|ed)?|stuck|fails?|failing|errors?|timeouts?|bugs?|regression)\b/i.test(
      question,
    ) &&
    route !== "/bets" &&
    !/\b(launch|campaign|spend|signup|pivot)\b/i.test(question)
  )
    return "cpo_skeptic";
  if (
    /\b(pivot|launch|gtm|campaigns?|clips?|distribution|unicorn|radar|ideas?|buyer pain|shortlist)\b/i.test(
      question,
    )
  )
    return "gtm_launch_director";
  if (/\b(outcomes?|d30|postmortem|audit)\b/i.test(question)) return "outcome_auditor";
  if (/\b(discovery|interviews?|assumptions?|opportunit(?:y|ies))\b/i.test(question))
    return "discovery_coach";
  if (["/radar", "/pivot", "/launch"].includes(route)) return "gtm_launch_director";
  if (route === "/strategy") return "discovery_coach";
  if (route === "/competitors") return "competitive_strategist";
  if (route === "/bets") return "outcome_auditor";
  return "cpo_skeptic";
}
const manifest = JSON.parse(
  readFileSync(new URL("../../skills/SKILL_MANIFEST.lock.json", import.meta.url), "utf8"),
) as Record<string, string>;
function pinned(path: string) {
  const bytes = readFileSync(new URL("../../skills/" + path, import.meta.url));
  const hash = createHash("sha256").update(bytes).digest("hex");
  if (manifest[path] !== hash) throw new Error("Skill integrity check failed: " + path);
  return bytes.toString("utf8");
}
export const skills = Object.entries(lenses).map(([lens, id]) => {
  const markdown = pinned(id + "/SKILL.md");
  if (Buffer.byteLength(markdown) > 4800)
    throw new Error("Move long skill notes into a first-level reference");
  const folder = new URL("../../skills/" + id + "/references/", import.meta.url);
  if (existsSync(folder))
    for (const name of readdirSync(folder)) {
      if (!/^[a-z0-9_-]+\.md$/i.test(name)) throw new Error("Nested skill reference");
      pinned(id + "/references/" + name);
    }
  const header = markdown.split("---")[1];
  if (!header) throw new Error(`Skill metadata missing for ${id}`);
  const spec = SkillFrontmatterSchema.parse(parse(header));
  if (spec.id !== id) throw new Error("Unexpected skill id");
  return { ...spec, lens: lens as Lens, markdown, sha256: manifest[id + "/SKILL.md"]! };
});
export function readSkillReference(lens: Lens, id: string) {
  if (!/^[a-z0-9_-]+\.md$/i.test(id)) throw new Error("Only flat skill references are permitted");
  const path = lenses[lens] + "/references/" + id;
  if (!Object.hasOwn(manifest, path)) throw new Error("Unknown skill reference");
  return pinned(path);
}
export function skillFor(lens: Lens) {
  const skill = skills.find((s) => s.lens === lens);
  if (!skill) throw new Error("Unknown lens");
  return skill;
}
