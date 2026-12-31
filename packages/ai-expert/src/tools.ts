import { embedding } from "@prodspan/comp-intel";
import { chQuery } from "@prodspan/db";
import { compilePql } from "@prodspan/query-lang";
import { z } from "zod";
import { digest } from "./calculators/duration-model.js";
import { outcomeProof } from "./outcome-proof.js";
import { simulateMarginImpact } from "./calculators/margin-model.js";
import { compareProportions } from "./calculators/stats-engine.js";
import { type Citation, cite } from "./grounding/citation-verifier.js";
import { injected, sanitize } from "./grounding/injection-guard.js";
import { type GrowthSources, growthReply } from "./growth.js";
import { readRepoSpecsViaMcp } from "./runtime/repo.js";
import type { Lens } from "./runtime/skills.js";
import { id, type Row, rows } from "./runtime/store.js";

import { canonical, type ToolName } from "./runtime/tool-catalog.js";

export { type ToolName, toolNames } from "./runtime/tool-catalog.js";
export const Screen = z.object({
  route: z.string().max(400).default("/overview"),
  issue_id: id.nullish(),
  bet_id: id.nullish(),
  opportunity_node_id: id.nullish(),
  surface_id: id.nullish(),
  competitor_id: id.nullish(),
  competitor_diff_id: id.nullish(),
  check_rule_id: id.nullish(),
  market_opportunity_id: id.nullish(),
  pivot_analysis_id: id.nullish(),
  gtm_launch_blueprint_id: id.nullish(),
  pql_query: z.string().max(8192).default(""),
  signal_ids: z.array(id).max(50).default([]),
  time_range: z.object({ from: z.string().max(40), to: z.string().max(40) }).optional(),
});
export type ScreenContext = z.infer<typeof Screen>;
export type Emit = (event: string, data: Row) => void;
export class ToolLedger {
  citations: Citation[] = [];
  trace: Row[] = [];
  tainted = false;
  injection = false;
  private calls = 0;
  private cache = new Map<string, { value: unknown; citations: Citation[] }>();
  constructor(
    private emit: Emit,
    private maxSteps = 12,
  ) {}
  async run<T>(
    name: ToolName,
    label: string,
    read: () => Promise<T>,
    evidence: (value: T) => Citation[],
    args: Row = {},
  ) {
    if (++this.calls > this.maxSteps) throw new Error("BUDGET_EXCEEDED");
    const startedAtMs = Date.now();
    const callId = "call_" + this.calls;
    const meta = { toolName: name, label, callId, sanitizedArgs: args, startedAtMs };
    this.emit("tool_start", meta);
    const dedupKey = digest([name, canonical(args)]);
    const cached = this.cache.get(dedupKey);
    if (cached) {
      const data = {
        ...meta,
        durationMs: 0,
        status: "ok",
        rowsScanned: 0,
        citationIds: cached.citations.map((c) => c.citationId),
        citations: cached.citations,
        dedupCacheHit: true,
        injectionStrippedCount: 0,
        pqlEquivalent: args.pql,
      };
      this.trace.push(data);
      this.emit("tool_result", data);
      return cached.value as T;
    }
    if (
      [
        "search_customer_evidence",
        "get_competitor_diffs",
        "read_repo_specs_via_mcp",
        "mine_unicorn_opportunities",
        "diagnose_traction_and_pivot",
      ].includes(name)
    )
      this.tainted = true;
    try {
      const timeout =
        name === "query_product_signals" ||
        name === "simulate_margin_impact" ||
        args.modality === "qualitative"
          ? 4000
          : name === "read_repo_specs_via_mcp"
            ? 5000
            : name === "forecast_bet_duration"
              ? 500
              : 2500;
      const mutating = [
        "generate_decision_playbook",
        "propose_data_mutation",
        "create_draft_bet_or_spec",
      ].includes(name);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const result = mutating
        ? await read()
        : await Promise.race([
            read(),
            new Promise<never>((_, reject) => {
              timer = setTimeout(() => reject(new Error("TOOL_TIMEOUT")), timeout);
            }),
          ]).finally(() => clearTimeout(timer));
      const all = evidence(result);
      const safe = all.filter((c) => !injected(c.excerpt));
      const stripped = all.length - safe.length;
      if (stripped) this.injection = true;
      this.citations.push(...safe.filter((c) => !this.citations.some((s) => s.citationId === c.citationId)));
      this.cache.set(dedupKey, { value: result, citations: safe });
      const data = {
        ...meta,
        durationMs: Date.now() - startedAtMs,
        status: "ok",
        rowsScanned: Array.isArray(result) ? result.length : safe.length,
        citationIds: safe.map((c) => c.citationId),
        citations: safe,
        dedupCacheHit: false,
        injectionStrippedCount: stripped,
        pqlEquivalent: args.pql,
      };
      this.trace.push(data);
      this.emit("tool_result", data);
      return result;
    } catch (e) {
      const data = {
        ...meta,
        status: e instanceof Error && e.message === "TOOL_TIMEOUT" ? "timeout" : "error",
        durationMs: Date.now() - startedAtMs,
        rowsScanned: 0,
        citationIds: [],
        citations: [],
        dedupCacheHit: false,
        injectionStrippedCount: 0,
      };
      this.trace.push(data);
      this.emit("tool_result", data);
      throw e;
    }
  }
}
// Put the most severe known exposure first. Repeated planning notes must
// not make a higher rating look like the other three.
export function riskSummary(input: unknown) {
  const levels = ["high", "unvalidated", "medium", "low"];
  const entries = Object.entries(z.record(z.unknown()).safeParse(input).data ?? {})
    .flatMap(([key, risk]) => {
      const item = z.object({ rating: z.string(), rationale: z.string().optional() }).safeParse(risk).data;
      return item && levels.includes(item.rating) ? [{ key, ...item }] : [];
    })
    .sort((a, b) => levels.indexOf(a.rating) - levels.indexOf(b.rating));
  return [
    entries.map((r) => r.key + " risk is " + r.rating).join(", "),
    ...new Set(entries.map((r) => r.rationale).filter(Boolean)),
  ]
    .filter(Boolean)
    .join(". ");
}

export async function marginInputs(ws: string, surface?: string | null) {
  const [r] = await chQuery<Row>(
    `SELECT surface_id, surface_slug, count() AS calls, uniqExact(account_id) AS accounts,
      sum(toFloat64(attributed_revenue_usd)) AS revenue,sum(toFloat64(cost_usd)) AS cost,
      avg(input_tokens) AS tokens_in,avg(output_tokens) AS tokens_out,avg(cache_hit_ratio) AS hits,1+avg(retry_count) AS retries
    FROM ai_eval_traces WHERE workspace_id={ws:UUID} AND timestamp>now()-INTERVAL 30 DAY
       AND attributed_revenue_usd>0 ${surface ? "AND surface_id={surface:UUID}" : ""}
    GROUP BY surface_id,surface_slug ORDER BY revenue DESC LIMIT 1`,
    surface ? { ws, surface } : { ws },
  );
  if (!r || !Number(r.accounts) || Number(r.revenue) <= 0) return undefined;
  const retries = Math.min(20, Number(r.retries)),
    tokensIn = Math.max(1, Math.round(Number(r.tokens_in))),
    tokensOut = Math.max(1, Math.round(Number(r.tokens_out)));
  const hits = Math.min(0.98, Number(r.hits));
  const factor = hits === 0 ? 1 : 0.25 + 0.75 * (hits * 0.1 + (1 - hits) * 1.25);
  // Derive a blended effective token rate from recorded cost. A re-run of the
  // baseline reproduces observed gross margin and carries no invented price.
  const rate = (Number(r.cost) * 1e6) / (Number(r.calls) * retries * (tokensIn * factor + tokensOut));
  const input = {
    active_paying_accounts: Number(r.accounts),
    arpu_monthly_usd: Number(r.revenue) / Number(r.accounts),
    requests_per_account_per_month: Number(r.calls) / Number(r.accounts),
    avg_input_tokens: tokensIn,
    avg_output_tokens: tokensOut,
    input_cost_per_1m_tokens_usd: rate,
    output_cost_per_1m_tokens_usd: rate,
    prompt_cache_hit_rate: hits,
    retry_and_agent_step_multiplier: retries,
    payment_processing_fee_pct: 0,
    non_ai_infra_cogs_per_account_usd: 0,
    proposed_overrides: { retry_and_agent_step_multiplier: 1, prompt_cache_hit_rate: Math.max(0.85, hits) },
  };
  return {
    input,
    surfaceId: String(r.surface_id),
    subject: String(r.surface_slug),
    ...simulateMarginImpact(input),
  };
}
async function marginProof(ws: string, screen: ScreenContext, ledger: ToolLedger) {
  return ledger.run(
    "simulate_margin_impact",
    "Model caching and retry costs",
    () => marginInputs(ws, screen.surface_id),
    (m) =>
      m
        ? [
            cite(
              "calc",
              "ai_eval_trace",
              m.evidence_id,
              "/signals?q=type:margin_spike",
              `For ${m.subject}, the cost simulation assumes no retries and ${m.input.proposed_overrides.prompt_cache_hit_rate > m.input.prompt_cache_hit_rate ? "a higher cache hit rate" : "the same cache hit rate"}. Request volume and prices stay fixed. Infrastructure and payment fees are excluded.`,
              [
                {
                  entity: m.subject,
                  label: "gross_margin",
                  unit: "pct",
                  value: m.baseline.gross_margin_pct,
                },
                {
                  entity: m.subject,
                  label: "simulated_cache_hit_rate",
                  unit: "pct",
                  value: m.input.proposed_overrides.prompt_cache_hit_rate * 100,
                },
                {
                  entity: m.subject,
                  label: "projected_margin",
                  unit: "pct",
                  value: m.proposed?.gross_margin_pct ?? 0,
                },
              ],
            ),
          ]
        : [],
  );
}

type Signal = { n: number; accounts: number; firstIssue: string | null; qualitative: number };
async function compareSelection(
  ws: string,
  q: string,
  surface: string | null | undefined,
  lo: number,
  hi: number,
  ledger: ToolLedger,
) {
  const filter = compilePql(q, ws);
  const sql = `WITH fromUnixTimestamp64Milli({lo:Int64}) AS edge
    SELECT countIf(timestamp>=edge) AS present,countIf(timestamp<edge) AS previous,
      countIf(timestamp>=edge AND (${filter.where})) AS selected_now,
      countIf(timestamp<edge AND (${filter.where})) AS selected_before
    FROM product_signals WHERE workspace_id={pws:UUID} AND is_deleted=0
      AND timestamp>=fromUnixTimestamp64Milli({before:Int64}) AND timestamp<fromUnixTimestamp64Milli({hi:Int64})
      ${surface ? "AND surface_id={surface:UUID}" : ""} SETTINGS max_execution_time=4`;
  return ledger.run(
    "query_product_signals",
    "Compare signal share against the previous window",
    async () => {
      const [counts] = await chQuery<Row>(sql, {
        ...filter.params,
        lo,
        hi,
        before: lo - (hi - lo),
        ...(surface ? { surface } : {}),
      });
      if (!counts || !Number(counts.present) || !Number(counts.previous)) return null;
      return compareProportions(
        { n: Number(counts.present), hits: Number(counts.selected_now) },
        { n: Number(counts.previous), hits: Number(counts.selected_before) },
      );
    },
    (result) => {
      if (!result) return [];
      const { current, baseline, p_value, absolute_delta_pp } = result;
      const percent = (n: number) => (n * 100).toFixed(2) + "%";
      const describe = (v: typeof current) =>
        percent(v.rate) + " (95% CI " + percent(v.low) + " to " + percent(v.high) + ")";
      const excerpt =
        "Selected share of signals " +
        describe(current) +
        " versus " +
        describe(baseline) +
        " previously. Two-sided p = " +
        p_value.toPrecision(3) +
        ".";
      const proof = cite(
        "calc",
        "clickhouse_query",
        digest([q, surface, lo, hi, result]),
        "/signals?" +
          new URLSearchParams({ q, from: new Date(lo).toISOString(), to: new Date(hi).toISOString() }),
        excerpt,
        [
          { entity: "Selection", label: "current_share", value: current.rate * 100, unit: "pct" },
          { entity: "Selection", label: "previous_share", value: baseline.rate * 100, unit: "pct" },
          { entity: "Selection", label: "share_change", value: absolute_delta_pp, unit: "pct" },
        ],
      );
      proof.queryRef = {
        pqlQuery: q,
        compiledSqlHash: digest(sql),
        executedAt: new Date().toISOString(),
        rowCount: current.n + baseline.n,
      };
      return [proof];
    },
    { pql: q, from: lo, to: hi, compare: "previous_period" },
  );
}
async function qualitativeSample(ws: string, q: string, lo: number, hi: number, ledger: ToolLedger) {
  const filter = compilePql(q, ws);
  return ledger.run(
    "search_customer_evidence",
    "Check whether feedback is concentrated in a single account",
    async () => {
      const [r] = await chQuery<Row>(
        `SELECT count() AS accounts, sum(quotes) AS total, max(quotes) AS top,
      if(sum(arr)=0,0,2*sum(pos*arr)/(count()*sum(arr))-(count()+1)/count()) AS gini
      FROM (SELECT arr, quotes, row_number() OVER(ORDER BY arr) AS pos FROM (
        SELECT account_id, max(toFloat64(account_arr_usd)) AS arr, count() AS quotes FROM product_signals
        WHERE ${filter.where} AND modality='qualitative' AND account_id!=''
          AND timestamp>=fromUnixTimestamp64Milli({lo:Int64}) AND timestamp<fromUnixTimestamp64Milli({hi:Int64})
        GROUP BY account_id)) SETTINGS max_execution_time=4`,
        { ...filter.params, lo, hi },
      );
      return {
        qualitative: true,
        accounts: Number(r?.accounts ?? 0),
        signals: Number(r?.total ?? 0),
        gini: Number(r?.gini ?? 0),
        maxShare: Number(r?.top ?? 0) / Math.max(Number(r?.total ?? 0), 1),
      };
    },
    (r) =>
      r.signals
        ? [
            cite(
              "calc",
              "clickhouse_query",
              digest([q, lo, hi, r]),
              "/signals?" + new URLSearchParams({ q }),
              "Feedback includes " +
                r.accounts +
                " accounts. Largest contributor supplied " +
                (r.maxShare * 100).toFixed(1) +
                "%.",
              [
                { entity: "Selection", label: "feedback_accounts", value: r.accounts, unit: "count" },
                { entity: "Selection", label: "largest_share", value: r.maxShare * 100, unit: "pct" },
              ],
            ),
          ]
        : [],
    { pql: q, from: lo, to: hi, modality: "qualitative" },
  );
}
function time(value: string | undefined, now: number, fallback: number) {
  if (!value) return fallback;
  if (value === "now") return now;
  const days = value.match(/^(?:now-)?(\d+)d$/);
  const at = days ? now - Number(days[1]) * 86400000 : Date.parse(value);
  return Number.isFinite(at) ? at : fallback;
}
export async function gather(
  ws: string,
  screen: ScreenContext,
  lens: Lens,
  ledger: ToolLedger,
  question: string,
  options: { localOnly?: boolean; sources?: GrowthSources } = {},
) {
  if (
    !screen.surface_id &&
    (screen.issue_id ||
      screen.bet_id ||
      screen.competitor_diff_id ||
      screen.opportunity_node_id ||
      screen.check_rule_id)
  ) {
    const [record] = await rows<{ surface_id: string | null }>(
      ws,
      `SELECT coalesce(
      (SELECT surface_id FROM clustered_issues WHERE id=$1 AND deleted_at IS NULL),
      (SELECT surface_id FROM strategic_bets WHERE id=$2 AND deleted_at IS NULL),
      (SELECT surface_id FROM competitor_diffs WHERE id=$3),
      (SELECT surface_id FROM opportunity_nodes WHERE id=$4 AND deleted_at IS NULL),
      (SELECT surface_id FROM check_rules WHERE id=$5 AND deleted_at IS NULL)) AS surface_id`,
      [
        screen.issue_id,
        screen.bet_id,
        screen.competitor_diff_id,
        screen.opportunity_node_id,
        screen.check_rule_id,
      ],
    );
    if (record?.surface_id) screen = { ...screen, surface_id: record.surface_id };
  }
  const now = Date.now(),
    hi = time(screen.time_range?.to, now, now),
    lo = time(screen.time_range?.from, now, hi - 7 * 86400000);
  const selected = screen.signal_ids.map((id) => "id:" + id).join(" OR ");
  const q = [
    screen.pql_query ? "(" + screen.pql_query + ")" : "",
    screen.issue_id ? "issue:" + screen.issue_id : "",
    screen.surface_id ? "surface_id:" + screen.surface_id : "",
    selected ? "(" + selected + ")" : "",
  ]
    .filter(Boolean)
    .join(" AND ");
  const filter = compilePql(q, ws);
  const sql = `SELECT count() AS n,uniqExactIf(account_id,account_id!='') AS accounts,countIf(modality='qualitative') AS qualitative,
    argMaxIf(issue_id,account_arr_usd,issue_id IS NOT NULL) AS firstIssue FROM product_signals
    WHERE ${filter.where} AND timestamp >= fromUnixTimestamp64Milli({lo:Int64}) AND timestamp < fromUnixTimestamp64Milli({hi:Int64})
    SETTINGS max_result_rows=100,max_execution_time=4`;
  const summary = await ledger.run(
    "query_product_signals",
    "Count signals in the selected window",
    async () => {
      const [stat] = await chQuery<Signal>(sql, { ...filter.params, lo, hi });
      return {
        n: Number(stat?.n ?? 0),
        accounts: Number(stat?.accounts ?? 0),
        firstIssue: stat?.firstIssue,
        qualitative: Number(stat?.qualitative ?? 0),
      };
    },
    (s) => {
      if (!s.n) return [];
      const c = cite(
        "sig",
        "clickhouse_query",
        digest([q, lo, hi]),
        "/signals?" +
          new URLSearchParams({ q, from: new Date(lo).toISOString(), to: new Date(hi).toISOString() }),
        `${s.n} signals across ${s.accounts} accounts`,
        [
          { entity: "Selection", label: "signals", value: s.n, unit: "count" },
          { entity: "Selection", label: "accounts", value: s.accounts, unit: "count" },
        ],
      );
      c.queryRef = {
        pqlQuery: q,
        compiledSqlHash: digest(sql),
        executedAt: new Date().toISOString(),
        rowCount: s.n,
      };
      return [c];
    },
    { pql: q, from: new Date(lo).toISOString(), to: new Date(hi).toISOString() },
  );
  if (lens === "gtm_launch_director") {
    const growth = await growthReply(ws, screen, question, ledger, options.sources ?? {});
    const margin =
      screen.surface_id && /\b(token|cogs|inference|caching)\b/i.test(question)
        ? await marginProof(ws, screen, ledger)
        : undefined;
    if (margin && !growth.warning) {
      growth.text +=
        " Observed AI gross margin for " +
        sanitize(margin.subject) +
        " is " +
        margin.baseline.gross_margin_pct +
        "% [[" +
        margin.evidence_id +
        "]].";
    }
    return {
      growth,
      focusIssue: false,
      summary,
      issues: [] as Row[],
      surfaces: [] as Row[],
      bets: [] as Row[],
      competitors: [] as Row[],
      quotes: [] as Row[],
      specs: [] as Row[],
      sample: undefined,
      comparison: undefined,
      guardrailValidated: false,
      margin,
    };
  }
  const [sample, comparison] = await Promise.all([
    (summary.n > 0 && summary.n === summary.qualitative) ||
    /\b(qualitative|interviews?|customer quotes?|tickets?|representative)\b/i.test(question)
      ? qualitativeSample(ws, q, lo, hi, ledger)
      : undefined,
    /\b(compare|trend|previous period|statistically|confidence interval|significant|versus)\b/i.test(question)
      ? compareSelection(
          ws,
          screen.issue_id || screen.pql_query || selected ? q : "type:friction",
          screen.surface_id,
          lo,
          hi,
          ledger,
        )
      : undefined,
  ]);
  const target = screen.issue_id ?? (q ? summary.firstIssue : null);
  // Keep any explicit scope. Within it, rank a named symptom before general impact.
  const terms = (question.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
    .filter(
      (term) =>
        (term.length >= 3 || /^\d+$/.test(term)) &&
        !/^(what|where|which|when|why|how|our|should|issue|issues|customer|customers|reports?|product|next|first|most|fix|please|show|the|could|are|have|for|with|and|this|that|about|from)$/.test(
          term,
        ),
    )
    .slice(0, 16);
  const [issues, surfaces, bets, competitors, quotes] = await Promise.all([
    ledger.run(
      "search_customer_evidence",
      "Rank customer issues by impact",
      () =>
        rows(
          ws,
          `SELECT i.id,i.title,i.summary,i.issue_kind,i.surface_id,s.slug,s.name AS surface_name,i.signal_count,i.unique_accounts_count,
       r.version_tag AS release_version,
       i.arr_at_risk_usd,i.severity,i.culprit_release_sha,
       e.signal_id AS quote_id, e.excerpt_redacted AS quote
       FROM clustered_issues i LEFT JOIN product_surfaces s ON i.surface_id=s.id
       LEFT JOIN releases r ON i.culprit_release_id=r.id
       LEFT JOIN LATERAL (SELECT l.signal_id,l.excerpt_redacted FROM issue_evidence_links l WHERE l.issue_id=i.id AND l.evidence_stage='qualitative_voice' AND l.signal_id IS NOT NULL ORDER BY l.account_arr_usd DESC,l.signal_timestamp DESC LIMIT 1)e ON true
       WHERE i.deleted_at IS NULL AND ($1::uuid IS NULL OR i.id=$1) AND ($2::uuid IS NULL OR i.surface_id=$2)
       AND ($1::uuid IS NOT NULL OR i.status NOT IN ('resolved','wont_fix')) AND $3::boolean
       ORDER BY CASE WHEN $4::text<>'' THEN ts_rank_cd(to_tsvector('english',i.title||' '||coalesce(s.name,'')),websearch_to_tsquery('english',$4)) ELSE 0 END DESC,
       i.impact_score DESC,i.arr_at_risk_usd DESC LIMIT 5`,
          [target, screen.surface_id, !q || !!target, target ? "" : terms.join(" OR ")],
        ),
      (list) =>
        list.flatMap((i) => {
          const entity = String(i.slug ?? i.title),
            href = "/issues/" + i.id;
          const c = cite(
            "sig",
            "clustered_issue",
            String(i.id),
            href,
            `${i.title} · $${i.arr_at_risk_usd} at risk across ${i.unique_accounts_count} accounts. ${i.summary || ""}`,
            [
              { entity, label: "arr_at_risk_usd", value: Number(i.arr_at_risk_usd), unit: "usd" },
              { entity, label: "accounts", value: Number(i.unique_accounts_count), unit: "count" },
            ],
          );
          return i.quote
            ? [c, cite("cust", "product_signal", String(i.quote_id), href, String(i.quote))]
            : [c];
        }),
    ),
    ledger.run(
      "get_surface_health",
      "Check product health",
      () =>
        rows(
          ws,
          `SELECT id,name,slug,health_status,health_score FROM product_surfaces
       WHERE deleted_at IS NULL AND ($1::uuid IS NULL OR id=$1) ORDER BY health_score ASC NULLS LAST LIMIT 6`,
          [screen.surface_id],
        ),
      (list) =>
        list.map((i) =>
          cite(
            "surf",
            "metric_node",
            String(i.id),
            "/surfaces?drawer=surface:" + i.id,
            `${i.name} · ${i.health_status}`,
          ),
        ),
    ),
    ledger.run(
      "get_ost_and_bets",
      "Find the matched bet and opportunity",
      () =>
        rows(
          ws,
          `SELECT b.*,n.title AS opportunity,n.evidence_summary FROM strategic_bets b
        LEFT JOIN opportunity_nodes n ON b.opportunity_node_id=n.id
        WHERE b.deleted_at IS NULL AND ($1::uuid IS NULL OR b.id=$1) AND ($2::uuid IS NULL OR b.surface_id=$2) AND ($5::uuid IS NULL OR b.opportunity_node_id=$5)
        ORDER BY CASE WHEN $3::text ILIKE '%'||b.title||'%' THEN 0 WHEN $4::text='outcome_auditor' AND b.shipped_at IS NOT NULL THEN 1 ELSE 2 END,
        expected_arr_impact_usd DESC LIMIT 12`,
          [screen.bet_id, screen.surface_id, question, lens, screen.opportunity_node_id],
        ),
      (list) =>
        list.map((i) =>
          cite(
            "bet",
            "decision_log",
            String(i.id),
            "/bets?drawer=bet:" + i.id,
            [
              `${i.title} · ${i.status} · ${i.lno_category}`,
              lens === "cpo_skeptic" ? riskSummary(i.cagan_four_risks) : "",
            ]
              .filter(Boolean)
              .join(". "),
            [
              {
                entity: String(i.title),
                label: "expected_arr",
                value: Number(i.expected_arr_impact_usd),
                unit: "usd",
              },
              ...(lens === "outcome_auditor" ? outcomeProof(i) : []),
            ],
          ),
        ),
    ),
    lens === "competitive_strategist" || screen.competitor_id
      ? ledger.run(
          "get_competitor_diffs",
          "Check churn linked to competitor changes",
          () =>
            rows(
              ws,
              `SELECT d.*,c.name,c.dhm_moat_score,c.greenwald_moat_profile FROM competitor_diffs d
       JOIN competitors c ON c.id=d.competitor_id WHERE c.deleted_at IS NULL AND NOT d.noise_filtered AND ($1::uuid IS NULL OR d.competitor_id=$1)
       AND ($2::uuid IS NULL OR d.id=$2) AND ($4::uuid IS NULL OR d.surface_id=$4 OR $4=ANY(d.affected_surface_ids)) ORDER BY CASE WHEN $3::text ILIKE '%'||c.name||'%' THEN 0 ELSE 1 END,threat_score DESC LIMIT 5`,
              [screen.competitor_id, screen.competitor_diff_id, question, screen.surface_id],
            ),
          (list) =>
            list.map((i) =>
              cite(
                "comp",
                "competitor_diff",
                String(i.id),
                "/competitors?tab=diffs&diff=" + i.id,
                `${i.name} · ${i.title} · ${i.correlated_churn_count} linked churn events. Linked ARR exposure is USD ${i.correlated_arr_exposed_usd}. These observations cannot establish cause or a change in customer satisfaction.`,
                [
                  {
                    entity: String(i.name),
                    label: "linked_churn",
                    value: Number(i.correlated_churn_count),
                    unit: "count",
                  },
                  {
                    entity: String(i.name),
                    label: "arr",
                    value: Number(i.correlated_arr_exposed_usd),
                    unit: "usd",
                  },
                ],
                Math.max(0, Math.floor((now - Number(i.detected_at)) / 86400000)),
              ),
            ),
        )
      : Promise.resolve([] as Row[]),
    /\b(quotes?|reports?|evidence|customers?|interview|feedback|tickets?|said|complain|complaints)\b/i.test(
      question,
    ) &&
    (!q || !!target)
      ? ledger.run(
          "search_customer_evidence",
          "Match redacted feedback and independent accounts",
          () =>
            rows(
              ws,
              `WITH nearest AS MATERIALIZED (
         SELECT source_id,issue_id,account_id,content_redacted,signal_timestamp,1-(embedding <=> $1::vector) AS similarity
         FROM feedback_embeddings WHERE model_name='offline-hash-v1' AND source_kind='product_signal'
         AND ($2::uuid IS NULL OR issue_id=$2) AND ($3::uuid IS NULL OR surface_id=$3)
         AND signal_timestamp>=to_timestamp($4::float/1000) AND signal_timestamp<to_timestamp($5::float/1000)
         AND account_id IS NOT NULL AND account_id<>'' ORDER BY embedding <=> $1::vector LIMIT 40),
       ranked AS (
         SELECT *,similarity+ts_rank_cd(to_tsvector('english',content_redacted),plainto_tsquery('english',$6)) AS score
         FROM nearest WHERE similarity>0.1),
       grouped AS (SELECT DISTINCT ON (account_id) * FROM ranked ORDER BY account_id,score DESC,signal_timestamp DESC)
       SELECT source_id,issue_id,content_redacted,signal_timestamp FROM grouped ORDER BY score DESC LIMIT 4`,
              [
                JSON.stringify(embedding(sanitize(question))),
                target,
                screen.surface_id,
                lo,
                hi,
                sanitize(question),
              ],
            ),
          (list) =>
            list.map((c) =>
              cite(
                "cust",
                "product_signal",
                String(c.source_id),
                c.issue_id ? "/issues/" + c.issue_id : "/signals?q=id:" + c.source_id,
                String(c.content_redacted),
                [],
                Math.max(0, Math.floor((now - Number(c.signal_timestamp)) / 86400000)),
              ),
            ),
          { issue_id: target, surface_id: screen.surface_id, from: lo, to: hi, query_hash: digest(question) },
        )
      : [],
  ]);
  const margin = lens === "unit_economics_cfo" ? await marginProof(ws, screen, ledger) : undefined;
  const subject = issues[0];
  let guardrailValidated = false;
  if (lens === "spec_eval_architect" && subject?.slug) {
    const pql = "surface:" + subject.slug + " type:friction";
    const compiled = compilePql(pql, ws);
    const query = `SELECT count() AS matches FROM product_signals WHERE ${compiled.where}
      AND timestamp>=now()-INTERVAL 30 DAY SETTINGS max_execution_time=4,max_result_rows=1`;
    const matches = await ledger.run(
      "query_product_signals",
      "Verify guardrail instrumentation over 30 days",
      async () => {
        const [a] = await chQuery<Row>(query, compiled.params);
        return Number(a?.matches ?? 0);
      },
      (count) => {
        if (!count) return [];
        const proof = cite(
          "sig",
          "clickhouse_query",
          digest([query, pql, count]),
          "/signals?" + new URLSearchParams({ q: pql, from: "now-30d", to: "now" }),
          subject.slug + " recorded " + count + " friction signals in the validation window.",
          [{ entity: String(subject.slug), unit: "count", value: count, label: "guardrail_signals" }],
        );
        proof.queryRef = {
          pqlQuery: pql,
          compiledSqlHash: digest(query),
          executedAt: new Date().toISOString(),
          rowCount: count,
        };
        return [proof];
      },
      { pql, window: "30d" },
    );
    guardrailValidated = matches > 0;
  }
  const specs =
    lens === "spec_eval_architect"
      ? await ledger.run(
          "read_repo_specs_via_mcp",
          "Inspect linked repository specifications",
          async () => {
            const found = await rows(
              ws,
              `SELECT id,title,content_markdown FROM spec_documents WHERE deleted_at IS NULL AND ($1::uuid IS NULL OR surface_id=$1) ORDER BY updated_at DESC LIMIT 3`,
              [screen.surface_id],
            );
            const file = question.match(/(?:^|\s)([A-Za-z0-9_.@/-]+\.(?:tsx?|jsx?|go|py|rs|md))\b/i)?.[1];
            const code = options.localOnly
              ? null
              : await readRepoSpecsViaMcp(
                  ws,
                  file
                    ? { operation: "read_file", file_path: file }
                    : { operation: "recent_commits", limit: 5 },
                ).catch(() => null);
            if (code) found.unshift({ id: code.content_hash, repo: true, content_markdown: code.content });
            return found;
          },
          (list) =>
            list.map((i) =>
              cite(
                "repo",
                i.repo ? "repo_code_span" : "spec_document",
                String(i.id),
                "/bets",
                String(i.content_markdown).slice(0, 500),
              ),
            ),
        )
      : [];
  return {
    growth: undefined,
    focusIssue:
      !screen.bet_id &&
      !screen.opportunity_node_id &&
      (Boolean(screen.issue_id) ||
        (screen.route !== "/bets" &&
          screen.route !== "/strategy" &&
          !/\b(bets?|roadmap|assumptions?|opportunity cost|product risks?|4 risks|four risks|premortem|kill|viability|scope|feasibility|prioriti[sz]e features?)\b/i.test(
            question,
          ) &&
          !bets.some((b) => question.toLowerCase().includes(String(b.title).toLowerCase())))),
    issues,
    summary,
    surfaces,
    bets,
    competitors,
    margin,
    specs,
    sample,
    comparison,
    quotes,
    guardrailValidated,
  };
}
export type Findings = Awaited<ReturnType<typeof gather>>;
export function safeLabel(v: unknown) {
  const s = sanitize(String(v ?? ""));
  return injected(s) ? "Untrusted text withheld" : s;
}
