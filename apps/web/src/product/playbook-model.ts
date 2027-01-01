import { answerText } from "./answer-text";

type Row = Record<string, unknown>;
const rec = (v: unknown): Row => (v && typeof v === "object" && !Array.isArray(v) ? (v as Row) : {});
const str = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : "");

export const roles = {
  pm_cpo: "Product",
  product_engineer: "Engineering",
  design_research: "Design & research",
  gtm_growth: "Growth",
};
export function planSteps(book: Row, groups: string[] = Object.keys(roles)) {
  const instructions = rec(book.role_instructions_json ?? book.role_instructions ?? book.roleInstructions);
  return groups.flatMap((group) =>
    (Array.isArray(instructions[group]) ? (instructions[group] as unknown[]) : []).map((raw, i) => {
      const step = rec(raw);
      return {
        group,
        code: group + i,
        title: answerText(step.title ?? str(raw), "Step " + (i + 1)),
        action: answerText(step.concrete_action ?? step.concreteAction),
        doneWhen: answerText(step.done_criteria ?? step.doneCriteria),
        hours: str(step.estimated_hours ?? step.estimatedHours),
      };
    }),
  );
}

export function nextPlanStep(book: Row, done: string[]) {
  const priority =
    (book.target_entity_type ?? book.targetEntityType) === "gtm_launch_blueprint"
      ? ["gtm_growth", "pm_cpo", "product_engineer", "design_research"]
      : Object.keys(roles);
  return planSteps(book, priority).find((step) => !done.includes(step.code));
}

const sourceLabels: Record<string, string> = {
  clickhouse_query: "Product activity",
  product_signal: "Customer feedback",
  ai_eval_trace: "AI performance",
  clustered_issue: "Reported issue",
  competitor_snapshot: "Competitor update",
  competitor_diff: "Competitor change",
  capability_cell: "Feature comparison",
  metric_node: "Product metric",
  spec_document: "Product brief",
  decision_log: "Product decision",
  market_opportunity: "Market research",
  pivot_analysis: "Product traction",
  gtm_launch_blueprint: "Launch plan",
  repo_code_span: "Project files",
  product_website: "Product website",
};
const paths: Record<string, string> = {
  signal: "/signals?drawer=signal:",
  product_signal: "/signals?drawer=signal:",
  raw_signal: "/signals?drawer=signal:",
  issue: "/issues/",
  clustered_issue: "/issues/",
  competitor_diff: "/competitors?tab=diffs&diff=",
  strategic_bet: "/bets?drawer=bet:",
  product_surface: "/surfaces?drawer=surface:",
  opportunity_node: "/strategy?drawer=node:",
  market_opportunity: "/radar?opportunityId=",
  pivot_analysis: "/pivot?analysisId=",
  gtm_launch_blueprint: "/launch?blueprintId=",
};
type Source = { heading: string; text: string; href: string; stale: boolean };
// Saved answers use a keyed ledger. Streaming answers can also contain a list of IDs only.
export function readableSources(citations: unknown, safePath: (path: string) => boolean) {
  const obj = rec(citations);
  const entries = Array.isArray(citations)
    ? citations
    : obj.sourceKind || obj.source_kind || obj.excerpt
      ? [obj]
      : Object.values(obj);
  const sources = new Map<string, Source>();
  for (const entry of entries) {
    const e = rec(entry);
    const status = e.verificationStatus ?? e.verification_status;
    if (status === "unverified_stripped") continue;
    const kind = str(e.source_kind ?? e.sourceKind);
    const id = str(e.source_id ?? e.sourceId);
    const path = str(e.source_uri ?? e.sourceUri ?? e.href);
    const fallback = Object.hasOwn(paths, kind) ? paths[kind] : undefined;
    const href = safePath(path)
      ? path
      : fallback && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)
        ? fallback + encodeURIComponent(id)
        : "";
    const label = answerText(kind).replaceAll("_", " ");
    const heading = Object.hasOwn(sourceLabels, kind)
      ? sourceLabels[kind]!
      : label.charAt(0).toUpperCase() + label.slice(1);
    const raw = kind === "repo_code_span" ? "" : (e.excerpt ?? e.excerptRedacted ?? e.excerpt_redacted);
    // Calculated summaries can include internal scoring labels. The idea
    // review already contains every redacted buyer report at this address.
    const title =
      kind === "market_opportunity" && (e.epistemicClass ?? e.epistemic_class) === "deterministic_computation"
        ? answerText(raw).split(" · ")[0]
        : undefined;
    const text =
      [e.label, e.title, title, raw, typeof entry === "string" ? entry : null]
        .map((v) => answerText(v))
        .find((v) => v && !/^(?:ev_\w+|[a-f\d-]{24,}|\{.*\}|\[.*\])$/is.test(v)) ?? "";
    if (!text && (!heading || !href)) continue;
    const stale = status === "stale" || Number(e.stalenessDays ?? e.staleness_days) > 30;
    const group = kind === "market_opportunity" && href;
    const key = group ? "idea:" + href : href + "\n" + text;
    const prior = sources.get(key);
    sources.set(key, {
      heading: group ? "Idea and buyer reports" : heading,
      text: group && prior && !title ? prior.text : text,
      href,
      stale: stale || !!prior?.stale,
    });
  }
  return [...sources.values()];
}
