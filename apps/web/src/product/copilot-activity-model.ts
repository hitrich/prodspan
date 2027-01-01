import { answerText } from "./answer-text";
import type { Frame } from "./stream";

export type Lookup = {
  id: string;
  toolName?: string;
  label: string;
  result?: "ok" | "timeout" | "error";
  records?: number;
};

const toolLabels: Record<string, string> = {
  inspect_product_website: "Inspecting product website",
  query_product_signals: "Querying product signals",
  search_customer_evidence: "Searching customer evidence",
  get_surface_health: "Checking surface health",
  get_ost_and_bets: "Reviewing opportunities and bets",
  get_competitor_diffs: "Checking competitor changes",
  read_repo_specs_via_mcp: "Reading local repository specs",
  simulate_margin_impact: "Simulating AI margin impact",
  forecast_bet_duration: "Forecasting bet duration",
  create_draft_bet_or_spec: "Drafting product proposal",
  propose_data_mutation: "Preparing workspace draft",
  generate_decision_playbook: "Building decision playbook",
};

export function toolDisplayLabel(toolName?: unknown, label?: unknown): string {
  const cleanLabel = answerText(label);
  if (cleanLabel) return cleanLabel;
  if (typeof toolName === "string" && toolLabels[toolName]) return toolLabels[toolName]!;
  return "Checking workspace records";
}

export function toolPhaseLabel(frame: Frame): string | undefined {
  if (frame.event !== "tool_start") return undefined;
  const label = toolDisplayLabel(frame.data.toolName, frame.data.label);
  return label.endsWith("…") ? label : label + "…";
}

// Only keep the operation's public label and outcome. Arguments, query previews
// and excerpts stay out of the transcript until the final answer is audited.
export function recordLookup(lookups: Lookup[], { event, data }: Frame): Lookup[] {
  const id = data.callId;
  if (typeof id !== "string" || !id) return lookups;
  const previous = lookups.find((entry) => entry.id === id);
  if (previous?.result || (previous && event === "tool_start")) return lookups;
  const toolName = typeof data.toolName === "string" && data.toolName ? data.toolName : previous?.toolName;
  const entry: Lookup = {
    id,
    toolName,
    label: previous?.label || toolDisplayLabel(toolName, data.label),
  };
  if (event === "tool_result") {
    entry.result = data.status === "ok" || data.status === "timeout" ? data.status : "error";
    if (entry.result === "ok" && Array.isArray(data.citationIds))
      entry.records = new Set(data.citationIds.filter((value) => typeof value === "string" && value)).size;
  }
  return previous ? lookups.map((row) => (row.id === id ? entry : row)) : [...lookups, entry];
}

export function resultLabel(lookup: Lookup): string {
  if (!lookup.result) return "Checking";
  if (lookup.result === "timeout") return "Timed out";
  if (lookup.result === "error") return "Unavailable";
  if (!lookup.records) return "Done";
  return lookup.records + (lookup.records === 1 ? " record" : " records");
}
