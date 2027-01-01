export const toolNames = [
  "create_draft_bet_or_spec",
  "diagnose_traction_and_pivot",
  "forecast_bet_duration",
  "generate_decision_playbook",
  "generate_gtm_launch_blueprint",
  "get_competitor_diffs",
  "get_ost_and_bets",
  "get_surface_health",
  "inspect_product_website",
  "mine_unicorn_opportunities",
  "propose_data_mutation",
  "query_product_signals",
  "read_repo_specs_via_mcp",
  "search_customer_evidence",
  "simulate_margin_impact",
] as const;
export type ToolName = (typeof toolNames)[number];

export type ToolDefinition = {
  name: ToolName;
  description: string;
  readOnly: boolean;
  parameters: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
    additionalProperties: false;
  };
};

const uuid = { type: "string", format: "uuid" };
const text = { type: "string", minLength: 1, maxLength: 8192 };
const quantity = { type: "number", minimum: 0 };
const inputs: Record<ToolName, Record<string, unknown>> = {
  create_draft_bet_or_spec: {
    issue_id: uuid,
    surface_id: uuid,
    kind: { enum: ["strategic_bet", "spec_document", "opportunity_node"] },
    title: { type: "string", minLength: 3, maxLength: 200 },
    hypothesis: { type: "string", minLength: 5, maxLength: 1500 },
    rationale: { type: "string", minLength: 5, maxLength: 1500 },
  },
  diagnose_traction_and_pivot: {
    surface_id: uuid,
    window_days: { type: "integer", minimum: 30, maximum: 180 },
    include_market_radar_intersections: { type: "boolean" },
  },
  generate_gtm_launch_blueprint: {
    target_entity_type: { enum: ["market_opportunity", "strategic_bet", "pivot_analysis"] },
    target_entity_id: uuid,
    monthly_gtm_budget_usd: quantity,
    preferred_motions: { type: "array", items: text, maxItems: 7 },
    arpu_monthly_usd: quantity,
    gross_margin_pct: { type: "number", maximum: 100 },
    monthly_churn_pct: { ...quantity, maximum: 100 },
    dark_social_multiplier: { type: "number", minimum: 1 },
    viral_k_factor: quantity,
  },
  mine_unicorn_opportunities: {
    domain_focus: text,
    source_kinds: { type: "array", items: text, maxItems: 7 },
    min_pain_count: { type: "integer", minimum: 5, maximum: 50 },
    include_rejected_audit: { type: "boolean" },
    candidate_override: { type: "object" },
  },
  forecast_bet_duration: {
    bet_id: uuid,
    surface_id: uuid,
    base_scope_story_points_or_eng_days: quantity,
    feasibility_risk_level: { enum: ["low", "medium", "high", "unvalidated"] },
  },
  generate_decision_playbook: { target_entity_type: text, target_entity_id: uuid },
  get_competitor_diffs: { competitor_id: uuid, competitor_diff_id: uuid, surface_id: uuid },
  get_ost_and_bets: { bet_id: uuid, opportunity_node_id: uuid, surface_id: uuid },
  get_surface_health: { surface_id: uuid },
  inspect_product_website: {
    surface_id: uuid,
    refresh_if_missing: { type: "boolean" },
  },
  propose_data_mutation: {
    entity_type: text,
    entity_id: uuid,
    title: { type: "string", minLength: 3, maxLength: 200 },
    rationale: { type: "string", minLength: 5, maxLength: 1500 },
    patch_ops: { type: "array", items: { type: "object" } },
  },
  query_product_signals: {
    pql: text,
    from: text,
    to: text,
    source: { enum: ["all", "posthog", "sdk", "feedback"] },
    include_posthog_summary: { type: "boolean" },
  },
  read_repo_specs_via_mcp: {
    operation: { enum: ["list_files", "read_file", "recent_commits", "search_code"] },
    file_path: text,
    query: text,
    path_prefix: text,
  },
  search_customer_evidence: { issue_id: uuid, surface_id: uuid, query: text },
  simulate_margin_impact: { hydrate_from_surface_id: uuid },
};

const descriptions: Record<ToolName, string> = {
  inspect_product_website:
    "Inspect the active product surface's indexed public website pages, positioning, headings, CTAs, pricing cues, and key routes (triggers a safe read-only crawl if a website URL is configured without a snapshot yet).",
  get_surface_health:
    "List workspace product surfaces with their descriptions, health status, health score, configured website URL, and last website crawl timestamp.",
  query_product_signals:
    "Query workspace product signals and PostHog analytics activity (top events, routes, exceptions, custom events, and signal counts) with optional PQL filters and date range.",
  search_customer_evidence:
    "Search clustered customer issues and redacted qualitative customer feedback/quotes by query, issue ID, or surface ID.",
  get_ost_and_bets:
    "Read workspace Opportunity Solution Tree nodes and strategic bets, including risk ratings, status, LNO category, and expected impact.",
  get_competitor_diffs:
    "Read tracked competitor changes, pricing/feature diffs, DHM moat scores, and linked churn/ARR exposure.",
  read_repo_specs_via_mcp:
    "Read workspace specification documents and, when configured, inspect repository files, code search matches, or recent commits via read-only MCP.",
  simulate_margin_impact:
    "Run the deterministic AI unit-economics margin simulator hydrated from a surface's recorded AI evaluation traces.",
  forecast_bet_duration:
    "Run the deterministic Monte Carlo delivery duration forecast (P50/P90 working days) for a strategic bet.",
  create_draft_bet_or_spec:
    "Stage a reviewable human-in-the-loop draft proposal for a strategic bet, spec document, or opportunity node (never mutates workspace data directly).",
  propose_data_mutation:
    "Stage a reviewable human-in-the-loop RFC 6902 patch proposal for an existing workspace entity (never mutates workspace data directly).",
  generate_decision_playbook: "Generate a structured multi-role decision playbook for a workspace entity.",
  diagnose_traction_and_pivot: "Diagnose cohort retention and rank pivot vs. distribution paths.",
  generate_gtm_launch_blueprint: "Model GTM launch economics, channel cadence, and activation bottlenecks.",
  mine_unicorn_opportunities: "Inspect mined market opportunities and independent pain citations.",
};

export const readOnlyToolNames = [
  "inspect_product_website",
  "get_surface_health",
  "query_product_signals",
  "search_customer_evidence",
  "get_ost_and_bets",
  "get_competitor_diffs",
  "read_repo_specs_via_mcp",
  "simulate_margin_impact",
  "forecast_bet_duration",
] as const satisfies readonly ToolName[];

export const proposalToolNames = [
  "create_draft_bet_or_spec",
  "propose_data_mutation",
] as const satisfies readonly ToolName[];

const readOnlySet = new Set<ToolName>(readOnlyToolNames);

export const toolDefinitions: Record<ToolName, ToolDefinition> = Object.fromEntries(
  toolNames.map((name) => [
    name,
    {
      name,
      description: descriptions[name],
      readOnly: readOnlySet.has(name),
      parameters: {
        type: "object",
        properties: inputs[name],
        additionalProperties: false,
      },
    },
  ]),
) as Record<ToolName, ToolDefinition>;

export function chatToolsFor(options: { allowProposals?: boolean } = {}): ToolDefinition[] {
  const names: ToolName[] = [...readOnlyToolNames];
  if (options.allowProposals) names.push(...proposalToolNames);
  return names.map((name) => toolDefinitions[name]);
}

/** Strips JSON Schema keywords rejected by Gemini functionDeclarations while preserving types, descriptions, enums, and nested structures. */
export function geminiParameters(schema: unknown): Record<string, unknown> {
  const clean = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(clean);
    if (!node || typeof node !== "object") return node;
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
      if (
        k === "additionalProperties" ||
        k === "format" ||
        k === "minLength" ||
        k === "maxLength" ||
        k === "maxItems"
      )
        continue;
      out[k] = clean(v);
    }
    return out;
  };
  return clean(schema) as Record<string, unknown>;
}

export const canonical = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(canonical)
    : v !== null && typeof v === "object"
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, canonical((v as Record<string, unknown>)[k])]),
        )
      : v;
const extra = [
  {
    name: "read_scratchpad_slice",
    inputSchema: { type: "object", properties: { id: text, offset: quantity }, additionalProperties: false },
  },
  {
    name: "read_skill_reference",
    inputSchema: { type: "object", properties: { id: text }, additionalProperties: false },
  },
];
const coreTools = new Set([
  "get_surface_health",
  "query_product_signals",
  "get_ost_and_bets",
  "get_competitor_diffs",
  "search_customer_evidence",
]);
const gtm = new Set([
  "generate_gtm_launch_blueprint",
  "diagnose_traction_and_pivot",
  "mine_unicorn_opportunities",
]);
const specs = toolNames.map((name) => ({
  name,
  inputSchema: { type: "object", properties: inputs[name], additionalProperties: false },
}));
export const profiles = Object.freeze({
  profile_core_read: JSON.stringify(canonical(specs.filter((t) => coreTools.has(t.name)))),
  profile_strategy_mutation: JSON.stringify(canonical([...specs.filter((t) => !gtm.has(t.name)), ...extra])),
  profile_full_gtm_radar: JSON.stringify(canonical([...specs, ...extra])),
});
