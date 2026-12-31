export type Metric = {
  id: string;
  name: string;
  slug: string;
  current_value: number | null;
  previous_value?: number | null;
  delta?: number | null;
  period_delta_pct?: number | null;
  measurement_status?: "live" | "stored" | "insufficient_data";
  target_value: number;
  baseline_value: number;
  unit: string;
  pql_definition: string;
  is_primary: boolean;
};
export type TreeNode = {
  id: string;
  title: string;
  node_kind: string;
  status: string;
  description?: string;
  surface_id?: string;
  surface_ids?: string[];
  north_star_metric_id?: string;
  canvas_position?: { x: number; y: number };
  evidence_summary?: { affected_arr_usd?: number; unique_accounts?: number; confidence_score?: number };
  issue_count?: number;
  arr_at_risk_usd?: number;
  linked_issue_ids?: string[];
};
export type TreeEdge = { id: string; source_node_id: string; target_node_id: string };
export type Graph = { nodes: TreeNode[]; edges: TreeEdge[] };
export type Bet = {
  voi_top_assumption_json?: import("@prodspan/idea-gtm/decisions").Probe | null;
  id: string;
  title: string;
  bet_code: string;
  summary?: string;
  surface_id: string;
  opportunity_node_id?: string;
  confidence_score: number;
  expected_arr_impact_usd: number;
  estimated_effort_days?: number;
  estimated_duration_days: number;
  duration_p50_days: number;
  duration_p90_days: number;
  duration_confidence: number;
  target_ship_date?: string;
  shipped_at?: string;
  created_at?: string;
  shipped_release_id?: string;
  ai_duration_rationale?: string;
  roadmap_horizon: string;
  status: string;
  cagan_four_risks?: Record<string, unknown>;
  hypothesis: unknown;
  opportunity_cost?: Record<string, unknown>;
  lno_category: string;
  outcome_ledger: unknown[];
  north_star_metric_id?: string;
  success_criteria?: unknown[];
  external_links?: unknown[];
};
export const childKinds: Record<string, string[]> = {
  desired_outcome: ["opportunity"],
  opportunity: ["solution", "sub_opportunity"],
  sub_opportunity: ["solution"],
  solution: ["assumption_test"],
};
export function indexGraph(graph: Graph) {
  const children = new Map<string, string[]>(),
    parents = new Map<string, string[]>();
  function add(index: Map<string, string[]>, a: string, b: string) {
    const entries = index.get(a);
    if (entries) entries.push(b);
    else index.set(a, [b]);
  }
  for (const { source_node_id: a, target_node_id: b } of graph.edges) {
    add(children, a, b);
    add(parents, b, a);
  }
  const visit = (start: string, index: Map<string, string[]>) => {
    const seen = new Set<string>(),
      work = [start];
    while (work.length) {
      const n = work.pop();
      if (!n || seen.has(n)) continue;
      seen.add(n);
      work.push(...(index.get(n) ?? []));
    }
    return seen;
  };
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const levels = (collapsed: Set<string>) => {
    const order: { depth: number; node: TreeNode }[] = [];
    const seen = new Set<string>();
    const roots = graph.nodes.filter((n) => !parents.has(n.id));
    const walk = (id: string, depth: number) => {
      const node = byId.get(id);
      if (!node || seen.has(id)) return;
      seen.add(id);
      order.push({ depth, node });
      if (!collapsed.has(id)) for (const child of children.get(id) ?? []) walk(child, depth + 1);
    };
    for (const root of roots) walk(root.id, 1);
    return order;
  };
  return {
    children,
    parents,
    byId,
    levels,
    canConnect: (a: string, b: string) =>
      !!a && !!b && !visit(b, children).has(a) && !children.get(a)?.includes(b),
    canParent: (a: string, b: string) =>
      !!childKinds[byId.get(a)?.node_kind || ""]?.includes(byId.get(b)?.node_kind || ""),
    descendants: (id: string) => visit(id, children),
    lineage: (id: string) => new Set([...visit(id, children), ...visit(id, parents)]),
  };
}
