export const toolNames = [
  "create_draft_bet_or_spec",
  "diagnose_traction_and_pivot",
  "forecast_bet_duration",
  "generate_decision_playbook",
  "generate_gtm_launch_blueprint",
  "get_competitor_diffs",
  "get_ost_and_bets",
  "get_surface_health",
  "mine_unicorn_opportunities",
  "propose_data_mutation",
  "query_product_signals",
  "read_repo_specs_via_mcp",
  "search_customer_evidence",
  "simulate_margin_impact",
] as const;
export type ToolName = (typeof toolNames)[number];

const uuid = { type: "string", format: "uuid" };
const text = { type: "string", minLength: 1, maxLength: 8192 };
const quantity = { type: "number", minimum: 0 };
const inputs: Record<ToolName, Record<string, unknown>> = {
  create_draft_bet_or_spec: { issue_id: uuid, kind: { enum: ["strategic_bet", "spec_document"] } },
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
  propose_data_mutation: {
    entity_type: text,
    entity_id: uuid,
    patch_ops: { type: "array", items: { type: "object" } },
  },
  query_product_signals: { pql: text, from: text, to: text },
  read_repo_specs_via_mcp: {
    operation: { enum: ["list_files", "read_file", "recent_commits", "search_code"] },
    file_path: text,
  },
  search_customer_evidence: { issue_id: uuid, surface_id: uuid, query: text },
  simulate_margin_impact: { hydrate_from_surface_id: uuid },
};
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
