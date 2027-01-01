import * as compIntel from "@prodspan/comp-intel";
import { chQuery } from "@prodspan/db";
import type { Principal } from "@prodspan/domain";
import { compilePql } from "@prodspan/query-lang";
import { z } from "zod";
import { digest, forecastBetDuration } from "./calculators/duration-model.js";
import { outcomeProof } from "./outcome-proof.js";
import { simulateMarginImpact } from "./calculators/margin-model.js";
import { compareProportions } from "./calculators/stats-engine.js";
import { type Citation, cite } from "./grounding/citation-verifier.js";
import { fence, injected, sanitize } from "./grounding/injection-guard.js";
import { type GrowthSources, growthReply } from "./growth.js";
import { getHistory } from "./playbooks.js";
import {
  localOnly,
  type Router,
  type ToolCallOutput,
  type ToolCallRequest,
  type ToolExecutor,
} from "./runtime/providers.js";
import { readRepoSpecsViaMcp } from "./runtime/repo.js";
import type { Lens } from "./runtime/skills.js";
import { id, providers, type Row, rows } from "./runtime/store.js";
import { ProductWebsiteSnapshotSchema, type ProductWebsiteSnapshot } from "./schemas.js";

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
export type SiteIndexer = (
  url: string,
  options?: { maxPages?: number; totalTimeoutMs?: number; egressProxyUrl?: string; signal?: AbortSignal },
) => Promise<unknown>;

export class ToolLedger {
  citations: Citation[] = [];
  trace: Row[] = [];
  tainted = false;
  injection = false;
  private calls = 0;
  private cache = new Map<string, { value: unknown; citations: Citation[]; extraStripped: number }>();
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
    options?: { timeoutMs?: number; extraStripped?: (value: T) => number },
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
        injectionStrippedCount: cached.extraStripped,
        pqlEquivalent: args.pql,
      };
      this.trace.push(data);
      this.emit("tool_result", data);
      return cached.value as T;
    }
    if (
      [
        "inspect_product_website",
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
        options?.timeoutMs ??
        (name === "inspect_product_website"
          ? 15000
          : name === "query_product_signals" ||
              name === "simulate_margin_impact" ||
              args.modality === "qualitative"
            ? 4000
            : name === "read_repo_specs_via_mcp"
              ? 5000
              : name === "forecast_bet_duration"
                ? 500
                : 2500);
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
      const strippedCitations = all.length - safe.length;
      if (strippedCitations) this.injection = true;
      const extraStripped = Math.max(0, options?.extraStripped?.(result) ?? 0);
      const stripped = strippedCitations + extraStripped;
      this.citations.push(...safe.filter((c) => !this.citations.some((s) => s.citationId === c.citationId)));
      this.cache.set(dedupKey, { value: result, citations: safe, extraStripped });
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
      () => querySurfaces(ws, screen.surface_id, 6),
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
                JSON.stringify(compIntel.embedding(sanitize(question))),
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

const externalCitationToken = /\[\[ev_[\w-]+\]\]|\[ev_[\w-]+\]|\bev_[a-z0-9]+_[a-z0-9_-]{4,}\b/gi;

/**
 * Strips prompt-injection directives, HTML, credentials, emails, URLs, and spoofed
 * citation tokens from untrusted external web/analytics text while preserving clean content.
 */
export function scrubExternalText(raw: string, maxLen = 800): { text: string; strippedCount: number } {
  if (!raw) return { text: "", strippedCount: 0 };
  let strippedCount = 0;
  const segments = raw
    .replace(/\r\n/g, "\n")
    .split(/\n|(?<=[.!?])\s+/)
    .map((part) => part.trim())
    .filter(Boolean);
  const kept: string[] = [];
  for (const part of segments) {
    if (injected(part)) {
      strippedCount++;
      continue;
    }
    const cleaned = sanitize(part).replace(externalCitationToken, "").replace(/\s+/g, " ").trim();
    if (!cleaned) continue;
    if (injected(cleaned)) {
      strippedCount++;
      continue;
    }
    kept.push(cleaned);
  }
  let joined = kept.join(" ").trim();
  if (joined && injected(joined)) {
    strippedCount++;
    joined = "";
  }
  return { text: joined.slice(0, maxLen), strippedCount };
}

function safeHost(rawUrl?: unknown): string {
  if (typeof rawUrl !== "string" || !rawUrl.trim()) return "";
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") return "";
    return parsed.hostname.toLowerCase();
  } catch {
    return "";
  }
}

function safeRoutePath(rawUrlOrPath?: unknown): string {
  if (typeof rawUrlOrPath !== "string" || !rawUrlOrPath.trim()) return "";
  const trimmed = rawUrlOrPath.trim();
  let path = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      path = new URL(trimmed).pathname || "/";
    } catch {
      return "";
    }
  } else {
    path = trimmed.split(/[?#]/)[0] ?? "";
  }
  const clean = sanitize(path).replace(externalCitationToken, "").slice(0, 160);
  return clean && !injected(clean) ? clean : "";
}

export async function querySurfaces(ws: string, surfaceId?: string | null, limit = 6): Promise<Row[]> {
  try {
    return await rows(
      ws,
      `SELECT id,name,slug,description,health_status,health_score,website_url,website_snapshot,website_crawled_at
       FROM product_surfaces
       WHERE deleted_at IS NULL AND ($1::uuid IS NULL OR id=$1)
       ORDER BY health_score ASC NULLS LAST LIMIT $2`,
      [surfaceId ?? null, limit],
    );
  } catch (error) {
    if ((error as { code?: string }).code !== "42703") throw error;
    return rows(
      ws,
      `SELECT id,name,slug,description,health_status,health_score
       FROM product_surfaces
       WHERE deleted_at IS NULL AND ($1::uuid IS NULL OR id=$1)
       ORDER BY health_score ASC NULLS LAST LIMIT $2`,
      [surfaceId ?? null, limit],
    );
  }
}

export type WebsiteInspectionResult = {
  found: boolean;
  surfaceId: string | null;
  surfaceName: string;
  surfaceSlug: string;
  domain: string;
  hasSnapshot: boolean;
  crawledAt: string | null;
  pagesCrawled: number;
  strippedCount: number;
  excerpt: string;
  fencedDigest: string;
  onDemandCrawled: boolean;
  note?: string;
};

export function sanitizeAndFenceWebsiteSnapshot(
  surface: Row,
  rawSnapshot: unknown,
): {
  domain: string;
  crawledAt: string | null;
  pagesCrawled: number;
  strippedCount: number;
  excerpt: string;
  fencedDigest: string;
} {
  const parsed = ProductWebsiteSnapshotSchema.safeParse(rawSnapshot);
  const snap: ProductWebsiteSnapshot | null = parsed.success ? parsed.data : null;
  const domain = safeHost(snap?.origin || snap?.entry_url || surface.website_url);
  const surfaceName = safeLabel(surface.name || surface.slug || "Product");
  const surfaceDesc = scrubExternalText(String(surface.description ?? ""), 240);
  let strippedCount = (snap?.injection_patterns_stripped ?? 0) + surfaceDesc.strippedCount;
  const scrub = (text: string, maxLen = 400) => {
    const out = scrubExternalText(text, maxLen);
    strippedCount += out.strippedCount;
    return out.text;
  };
  const scrubList = (items: string[] | undefined, maxItems: number, maxLen: number) =>
    (items ?? [])
      .slice(0, maxItems)
      .map((item) => scrub(item, maxLen))
      .filter(Boolean);

  if (!snap) {
    const lines = [
      `Surface: ${surfaceName}${domain ? ` (${domain})` : ""}`,
      surfaceDesc.text ? `Description: ${surfaceDesc.text}` : "",
      "Status: No indexed website snapshot yet.",
    ].filter(Boolean);
    const plain = lines.join("\n");
    return {
      domain,
      crawledAt: null,
      pagesCrawled: 0,
      strippedCount,
      excerpt: plain.slice(0, 560),
      fencedDigest: fence(plain),
    };
  }

  const title = scrub(snap.site_title, 180);
  const meta = scrub(snap.meta_description, 300);
  const valueProp = scrub(snap.value_proposition, 400);
  const headings = scrubList(snap.headings, 14, 140);
  const ctas = scrubList(snap.ctas, 10, 80);
  const pricing = scrubList(snap.pricing_cues, 10, 120);
  const routes = (snap.key_routes ?? [])
    .slice(0, 10)
    .map((r) => {
      const p = safeRoutePath(r.path);
      const label = scrub(r.label, 80);
      const kind = scrub(r.kind, 32);
      return p ? `${p}${kind ? ` [${kind}]` : ""}${label ? ` - ${label}` : ""}` : "";
    })
    .filter(Boolean);
  const summary = scrub(snap.summary_excerpt, 1000);
  const pageBlocks = (snap.pages ?? []).slice(0, 5).map((page) => {
    const p = safeRoutePath(page.path || page.url) || "/";
    const pKind = scrub(page.kind, 32);
    const pTitle = scrub(page.title, 140);
    const pHeadings = scrubList(page.headings, 6, 100);
    const pCtas = scrubList(page.ctas, 5, 60);
    const pPricing = scrubList(page.pricing_cues, 5, 100);
    const pText = scrub(page.text_excerpt, 750);
    return [
      `Page ${p}${pKind ? ` (${pKind})` : ""}${pTitle ? `: ${pTitle}` : ""}`,
      pHeadings.length ? `  Headings: ${pHeadings.join(" | ")}` : "",
      pCtas.length ? `  CTAs: ${pCtas.join(" | ")}` : "",
      pPricing.length ? `  Pricing cues: ${pPricing.join(" | ")}` : "",
      pText ? `  Excerpt: ${pText}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  });

  const crawledAt =
    typeof snap.crawled_at === "string"
      ? snap.crawled_at
      : surface.website_crawled_at
        ? new Date(String(surface.website_crawled_at)).toISOString()
        : null;
  const pagesCrawled = snap.pages_crawled || snap.pages.length;

  const lines = [
    `Product Website for ${surfaceName}${domain ? ` (${domain})` : ""}`,
    surfaceDesc.text ? `Surface description: ${surfaceDesc.text}` : "",
    title ? `Title: ${title}` : "",
    meta ? `Meta description: ${meta}` : "",
    valueProp ? `Value proposition: ${valueProp}` : "",
    headings.length ? `Key headings: ${headings.join(" | ")}` : "",
    ctas.length ? `Primary CTAs: ${ctas.join(" | ")}` : "",
    pricing.length ? `Pricing cues: ${pricing.join(" | ")}` : "",
    routes.length ? `Key routes: ${routes.join("; ")}` : "",
    summary ? `Overview: ${summary}` : "",
    pageBlocks.length ? `Indexed pages (${pagesCrawled}):\n${pageBlocks.join("\n")}` : "",
  ].filter(Boolean);

  const digestBody = lines.join("\n").slice(0, 7500);
  const shortParts = [
    `${surfaceName}${domain ? ` (${domain})` : ""}`,
    title,
    valueProp || meta || summary,
    pricing.length ? "Pricing: " + pricing.slice(0, 4).join(", ") : "",
  ].filter(Boolean);
  const excerpt = shortParts.join(" · ").slice(0, 560) || `${surfaceName} website snapshot`;

  return {
    domain,
    crawledAt,
    pagesCrawled,
    strippedCount,
    excerpt: injected(excerpt) ? `${surfaceName} website snapshot` : excerpt,
    fencedDigest: fence(digestBody || `${surfaceName} website snapshot`),
  };
}

function resolveDefaultSiteIndexer(): SiteIndexer | null {
  const fn = (compIntel as Record<string, unknown>).indexProductWebsite;
  return typeof fn === "function" ? (fn as SiteIndexer) : null;
}

export async function inspectProductWebsite(
  ws: string,
  screen: ScreenContext,
  ledger: ToolLedger,
  options: {
    surfaceId?: string | null;
    refreshIfMissing?: boolean;
    interactive?: boolean;
    signal?: AbortSignal;
    siteIndexer?: SiteIndexer;
    surfaces?: Row[];
  } = {},
): Promise<WebsiteInspectionResult> {
  const targetSurfaceId = options.surfaceId ?? screen.surface_id ?? null;
  const refreshIfMissing = options.refreshIfMissing !== false;
  return ledger.run(
    "inspect_product_website",
    "Inspecting product website",
    async (): Promise<WebsiteInspectionResult> => {
      const list =
        options.surfaces?.length &&
        (!targetSurfaceId || options.surfaces.some((s) => s.id === targetSurfaceId))
          ? options.surfaces
          : await querySurfaces(ws, targetSurfaceId, 6);
      const surface =
        (targetSurfaceId ? list.find((s) => s.id === targetSurfaceId) : undefined) ??
        list.find((s) => Boolean(s.website_snapshot)) ??
        list.find((s) => Boolean(s.website_url)) ??
        list[0];
      if (!surface) {
        return {
          found: false,
          surfaceId: null,
          surfaceName: "",
          surfaceSlug: "",
          domain: "",
          hasSnapshot: false,
          crawledAt: null,
          pagesCrawled: 0,
          strippedCount: 0,
          excerpt: "",
          fencedDigest: fence("No product surfaces are configured in this workspace yet."),
          onDemandCrawled: false,
          note: "No product surface configured yet.",
        };
      }
      const rawUrl = typeof surface.website_url === "string" ? surface.website_url.trim() : "";
      let snapshot: unknown = surface.website_snapshot ?? null;
      let onDemandCrawled = false;
      let note: string | undefined;

      if (!snapshot && rawUrl && refreshIfMissing && options.interactive && !localOnly()) {
        const domain = safeHost(rawUrl);
        if (domain) {
          const injectedIndexer = options.siteIndexer;
          const defaultIndexer = resolveDefaultSiteIndexer();
          const allowDefault =
            process.env.PRODSPAN_DESKTOP === "true" || Boolean(process.env.EGRESS_PROXY_URL);
          const indexer = injectedIndexer ?? (allowDefault ? defaultIndexer : null);
          if (indexer) {
            try {
              snapshot = await indexer(rawUrl, {
                maxPages: 3,
                totalTimeoutMs: 12000,
                egressProxyUrl: process.env.EGRESS_PROXY_URL,
                signal: options.signal,
              });
              onDemandCrawled = Boolean(snapshot);
            } catch {
              note = "On-demand read-only website scan was unavailable; using saved surface details.";
            }
          } else {
            note = "Website URL is saved; run Scan website from Surfaces to index public pages.";
          }
        }
      }

      const formatted = sanitizeAndFenceWebsiteSnapshot(surface, snapshot);
      return {
        found: true,
        surfaceId: String(surface.id),
        surfaceName: safeLabel(surface.name),
        surfaceSlug: safeLabel(surface.slug),
        domain: formatted.domain,
        hasSnapshot: Boolean(snapshot),
        crawledAt: formatted.crawledAt,
        pagesCrawled: formatted.pagesCrawled,
        strippedCount: formatted.strippedCount,
        excerpt: formatted.excerpt,
        fencedDigest: formatted.fencedDigest,
        onDemandCrawled,
        note,
      };
    },
    (res) => {
      if (!res.found || !res.surfaceId || (!res.hasSnapshot && !res.domain)) return [];
      const summary = res.excerpt || `${res.surfaceName} website (${res.domain})`;
      return [
        cite(
          "surf",
          "product_website",
          "site:" + res.surfaceId,
          "/surfaces?drawer=surface:" + res.surfaceId,
          summary,
          res.pagesCrawled
            ? [
                {
                  entity: res.surfaceName || "Website",
                  label: "pages_crawled",
                  value: res.pagesCrawled,
                  unit: "count",
                },
              ]
            : [],
        ),
      ];
    },
    { surface_id: targetSurfaceId, refresh_if_missing: refreshIfMissing },
    { timeoutMs: 15000, extraStripped: (res) => res.strippedCount },
  );
}

export type PosthogActivitySummary = {
  hasData: boolean;
  totalEvents: number;
  uniqueAccounts: number;
  origins: string[];
  topEvents: Array<{ event: string; signalType: string; facetType: string; severity: string; count: number }>;
  topRoutes: Array<{ path: string; count: number }>;
  topExceptions: Array<{ type: string; message: string; path: string; count: number }>;
  strippedCount: number;
  fencedSummary: string;
};

/**
 * Summarizes synced PostHog activity over at least 30 days using SQL strictly
 * compatible with both ClickHouse and Desktop SQLite (`desktop-sql.ts`).
 */
export async function summarizePosthogActivity(
  ws: string,
  surfaceId: string | null | undefined,
  lo: number,
  hi: number,
  ledger: ToolLedger,
): Promise<PosthogActivitySummary> {
  const lookbackLo = Math.min(lo, hi - 30 * 86400000);
  const surfaceClause = surfaceId ? "AND surface_id={surface:UUID}" : "";
  const params = { ws, lo: lookbackLo, hi, ...(surfaceId ? { surface: surfaceId } : {}) };
  const eventSql = `SELECT signal_type, facet_type, severity,
    attributes['posthog.event'] AS event_name,
    attributes['posthog.origin'] AS origin,
    count() AS n,
    uniqExactIf(account_id, account_id!='') AS accounts
    FROM product_signals
    WHERE workspace_id={ws:UUID} AND is_deleted=0 AND source='posthog'
      AND timestamp>=fromUnixTimestamp64Milli({lo:Int64}) AND timestamp<fromUnixTimestamp64Milli({hi:Int64})
      ${surfaceClause}
    GROUP BY signal_type, facet_type, severity, event_name, origin
    ORDER BY n DESC LIMIT 15 SETTINGS max_execution_time=4`;
  const detailSql = `SELECT attributes['posthog.url'] AS url,
    attributes['posthog.event'] AS event_name,
    attributes['posthog.exception_type'] AS exception_type,
    attributes['posthog.exception_message'] AS exception_message,
    title, severity, count() AS n
    FROM product_signals
    WHERE workspace_id={ws:UUID} AND is_deleted=0 AND source='posthog'
      AND timestamp>=fromUnixTimestamp64Milli({lo:Int64}) AND timestamp<fromUnixTimestamp64Milli({hi:Int64})
      ${surfaceClause}
    GROUP BY url, event_name, exception_type, exception_message, title, severity
    ORDER BY n DESC LIMIT 15 SETTINGS max_execution_time=4`;

  return ledger.run(
    "query_product_signals",
    "Inspecting PostHog product activity",
    async (): Promise<PosthogActivitySummary> => {
      const [eventRows, detailRows] = await Promise.all([
        chQuery<Row>(eventSql, params).catch(() => [] as Row[]),
        chQuery<Row>(detailSql, params).catch(() => [] as Row[]),
      ]);
      const validEvents = eventRows.filter(
        (r) =>
          Number(r.n) > 0 &&
          (Boolean(String(r.event_name ?? "").trim()) ||
            Boolean(String(r.signal_type ?? "").trim()) ||
            Boolean(String(r.origin ?? "").trim())),
      );
      const validDetails = detailRows.filter(
        (r) =>
          Number(r.n) > 0 &&
          (Boolean(String(r.url ?? "").trim()) ||
            Boolean(String(r.event_name ?? "").trim()) ||
            Boolean(String(r.exception_type ?? "").trim()) ||
            Boolean(String(r.title ?? "").trim())),
      );
      if (!validEvents.length && !validDetails.length) {
        return {
          hasData: false,
          totalEvents: 0,
          uniqueAccounts: 0,
          origins: [],
          topEvents: [],
          topRoutes: [],
          topExceptions: [],
          strippedCount: 0,
          fencedSummary: fence("No synced PostHog events found in the last 30 days."),
        };
      }
      ledger.tainted = true;
      let strippedCount = 0;
      const scrub = (v: unknown, maxLen = 160) => {
        const res = scrubExternalText(String(v ?? ""), maxLen);
        strippedCount += res.strippedCount;
        return res.text;
      };

      const origins = new Set<string>();
      const topEvents: PosthogActivitySummary["topEvents"] = [];
      let totalEvents = 0;
      let uniqueAccounts = 0;
      for (const r of validEvents) {
        const count = Number(r.n) || 0;
        totalEvents += count;
        uniqueAccounts = Math.max(uniqueAccounts, Number(r.accounts) || 0);
        const host = safeHost(r.origin);
        if (host) origins.add(host);
        const event = scrub(r.event_name || r.signal_type, 80);
        if (event) {
          topEvents.push({
            event,
            signalType: scrub(r.signal_type, 40),
            facetType: scrub(r.facet_type, 40),
            severity: scrub(r.severity, 20),
            count,
          });
        }
      }

      const routeCounts = new Map<string, number>();
      const topExceptions: PosthogActivitySummary["topExceptions"] = [];
      for (const r of validDetails) {
        const count = Number(r.n) || 0;
        const route = safeRoutePath(r.url);
        if (route) routeCounts.set(route, (routeCounts.get(route) ?? 0) + count);
        const exType = scrub(r.exception_type, 80);
        const exMsg = scrub(
          r.exception_message || (String(r.event_name) === "$exception" ? r.title : ""),
          180,
        );
        if (exType || exMsg || String(r.event_name) === "$exception") {
          topExceptions.push({
            type: exType || "Exception",
            message: exMsg || "Recorded exception",
            path: route,
            count,
          });
        }
      }
      if (!totalEvents && validDetails.length) {
        totalEvents = validDetails.reduce((acc, r) => acc + (Number(r.n) || 0), 0);
      }
      const topRoutes = [...routeCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 10)
        .map(([path, count]) => ({ path, count }));

      const lines = [
        `PostHog Activity (last 30d): ${totalEvents} events${uniqueAccounts ? ` across ${uniqueAccounts} accounts` : ""}`,
        origins.size ? `Detected app domains: ${[...origins].join(", ")}` : "",
        topEvents.length
          ? `Top events: ${topEvents
              .slice(0, 10)
              .map((e) => `${e.event} (${e.count}, ${e.facetType || e.signalType})`)
              .join("; ")}`
          : "",
        topRoutes.length ? `Top routes: ${topRoutes.map((r) => `${r.path} (${r.count})`).join("; ")}` : "",
        topExceptions.length
          ? `Exceptions: ${topExceptions
              .slice(0, 6)
              .map((e) => `${e.type}: ${e.message}${e.path ? ` on ${e.path}` : ""} (${e.count})`)
              .join("; ")}`
          : "",
      ].filter(Boolean);

      return {
        hasData: true,
        totalEvents,
        uniqueAccounts,
        origins: [...origins],
        topEvents: topEvents.slice(0, 10),
        topRoutes,
        topExceptions: topExceptions.slice(0, 6),
        strippedCount,
        fencedSummary: fence(lines.join("\n").slice(0, 4500)),
      };
    },
    (res) => {
      if (!res.hasData || !res.totalEvents) return [];
      const eventPreview = res.topEvents
        .slice(0, 4)
        .map((e) => `${e.event} (${e.count})`)
        .join(", ");
      const summary = `PostHog synced ${res.totalEvents} events over the last 30 days${res.uniqueAccounts ? ` across ${res.uniqueAccounts} accounts` : ""}${eventPreview ? `: ${eventPreview}` : ""}.`;
      return [
        cite(
          "sig",
          "clickhouse_query",
          digest(["posthog-30d", surfaceId ?? "", res.totalEvents, eventPreview]),
          "/signals?q=source:posthog",
          summary,
          [
            { entity: "PostHog", label: "events", value: res.totalEvents, unit: "count" },
            ...(res.uniqueAccounts
              ? [{ entity: "PostHog", label: "accounts", value: res.uniqueAccounts, unit: "count" as const }]
              : []),
          ],
        ),
      ];
    },
    { source: "posthog", surface_id: surfaceId ?? null, window: "30d" },
    { extraStripped: (res) => res.strippedCount },
  );
}

const allowedProposalEntities = new Set([
  "strategic_bet",
  "spec_document",
  "opportunity_node",
  "clustered_issue",
  "decision_log",
  "check_rule",
  "product_surface",
  "north_star_metric",
  "competitor_diff",
  "capability_matrix_cell",
]);

const blockedPatchPaths = /^\/(?:website_snapshot|website_crawled_at|workspace_id|deleted_at|id)(?:\/|$)/i;

const chatToolArgSchemas = {
  inspect_product_website: z
    .object({ surface_id: id.optional(), refresh_if_missing: z.boolean().optional() })
    .strict(),
  get_surface_health: z.object({ surface_id: id.optional() }).strict(),
  query_product_signals: z
    .object({
      pql: z.string().max(4096).optional(),
      from: z.string().max(40).optional(),
      to: z.string().max(40).optional(),
      source: z.enum(["all", "posthog", "sdk", "feedback"]).optional(),
      include_posthog_summary: z.boolean().optional(),
    })
    .strict(),
  search_customer_evidence: z
    .object({
      issue_id: id.optional(),
      surface_id: id.optional(),
      query: z.string().max(500).optional(),
    })
    .strict(),
  get_ost_and_bets: z
    .object({
      bet_id: id.optional(),
      opportunity_node_id: id.optional(),
      surface_id: id.optional(),
    })
    .strict(),
  get_competitor_diffs: z
    .object({
      competitor_id: id.optional(),
      competitor_diff_id: id.optional(),
      surface_id: id.optional(),
    })
    .strict(),
  read_repo_specs_via_mcp: z
    .object({
      operation: z.enum(["list_files", "read_file", "recent_commits", "search_code"]).optional(),
      file_path: z.string().max(300).optional(),
      query: z.string().max(120).optional(),
      path_prefix: z.string().max(300).optional(),
    })
    .strict(),
  simulate_margin_impact: z.object({ hydrate_from_surface_id: id.optional() }).strict(),
  forecast_bet_duration: z
    .object({
      bet_id: id.optional(),
      surface_id: id.optional(),
      base_scope_story_points_or_eng_days: z.number().positive().max(365).optional(),
      feasibility_risk_level: z.enum(["low", "medium", "high", "unvalidated"]).optional(),
    })
    .strict(),
  create_draft_bet_or_spec: z
    .object({
      issue_id: id.optional(),
      surface_id: id.optional(),
      kind: z.enum(["strategic_bet", "spec_document", "opportunity_node"]),
      title: z.string().trim().min(3).max(200),
      hypothesis: z.string().trim().min(5).max(1500).optional(),
      rationale: z.string().trim().min(5).max(1500).optional(),
    })
    .strict(),
  propose_data_mutation: z
    .object({
      entity_type: z.string().min(1).max(80),
      entity_id: id.optional(),
      title: z.string().trim().min(3).max(200).optional(),
      rationale: z.string().trim().min(5).max(1500).optional(),
      patch_ops: z
        .array(
          z
            .object({
              op: z.enum(["add", "replace", "remove"]),
              path: z.string().startsWith("/").max(200),
              value: z.unknown().optional(),
            })
            .strict(),
        )
        .min(1)
        .max(12),
    })
    .strict(),
};

export type ChatToolDispatcherContext = {
  principal: Principal;
  router: Router;
  threadId: string;
  screen: ScreenContext;
  ledger: ToolLedger;
  allowProposals: boolean;
  interactive: boolean;
  originAgent?: string;
  signal?: AbortSignal;
  siteIndexer?: SiteIndexer;
  onWebsiteInspected?: (res: WebsiteInspectionResult) => void;
  onPosthogSummarized?: (res: PosthogActivitySummary) => void;
  onProposalStaged?: (proposal: Row) => void;
};

/**
 * Builds a bounded, strictly validated tool executor for native multi-turn LLM tool loops.
 * All read tools route through ToolLedger (SSE tracing, dedup cache, timeouts, taint tracking);
 * external text is fenced in untrusted_evidence blocks; mutating tools only stage HITL proposals.
 */
export function createChatToolDispatcher(ctx: ChatToolDispatcherContext): ToolExecutor {
  const { principal, router, threadId, screen, ledger } = ctx;
  const ws = principal.workspace_id;
  let stagedCount = 0;

  const canPropose = () =>
    ctx.allowProposals &&
    principal.role !== "viewer" &&
    !ledger.injection &&
    (!principal.scopes ||
      principal.scopes.includes("mutations:propose") ||
      principal.scopes.includes("admin:all"));

  return async (call: ToolCallRequest): Promise<ToolCallOutput> => {
    const toolName = call.name;
    if (!Object.hasOwn(chatToolArgSchemas, toolName)) {
      return {
        output: JSON.stringify({
          ok: false,
          error: "UNKNOWN_TOOL",
          message: `Tool "${sanitize(toolName).slice(0, 60)}" is not available in this session.`,
        }),
        isError: true,
      };
    }
    const schema = chatToolArgSchemas[toolName as keyof typeof chatToolArgSchemas];
    const parsed = schema.safeParse(call.args);
    if (!parsed.success) {
      return {
        output: JSON.stringify({
          ok: false,
          error: "INVALID_TOOL_ARGS",
          message: parsed.error.issues.map((i) => `${i.path.join(".") || "args"}: ${i.message}`).join("; "),
        }),
        isError: true,
      };
    }

    try {
      switch (toolName) {
        case "inspect_product_website": {
          const args = parsed.data as z.infer<typeof chatToolArgSchemas.inspect_product_website>;
          const res = await inspectProductWebsite(ws, screen, ledger, {
            surfaceId: args.surface_id,
            refreshIfMissing: args.refresh_if_missing,
            interactive: ctx.interactive,
            signal: ctx.signal,
            siteIndexer: ctx.siteIndexer,
          });
          ctx.onWebsiteInspected?.(res);
          const citation = ledger.citations.find((c) => c.sourceId === "site:" + res.surfaceId);
          return {
            output: JSON.stringify({
              ok: true,
              found: res.found,
              surface_id: res.surfaceId,
              surface_name: res.surfaceName,
              domain: res.domain,
              has_snapshot: res.hasSnapshot,
              pages_crawled: res.pagesCrawled,
              crawled_at: res.crawledAt,
              on_demand_crawled: res.onDemandCrawled,
              citation_id: citation?.citationId ?? null,
              note: res.note ?? null,
              content: res.fencedDigest,
            }),
          };
        }

        case "get_surface_health": {
          const args = parsed.data as z.infer<typeof chatToolArgSchemas.get_surface_health>;
          const surfaceId = args.surface_id ?? screen.surface_id ?? null;
          const list = await ledger.run(
            "get_surface_health",
            "Check product health",
            () => querySurfaces(ws, surfaceId, 10),
            (items) =>
              items.map((i) =>
                cite(
                  "surf",
                  "metric_node",
                  String(i.id),
                  "/surfaces?drawer=surface:" + i.id,
                  `${i.name} · ${i.health_status}`,
                ),
              ),
            { surface_id: surfaceId },
          );
          const formatted = list.map((s) => ({
            id: s.id,
            name: safeLabel(s.name),
            slug: safeLabel(s.slug),
            description: scrubExternalText(String(s.description ?? ""), 200).text,
            health_status: s.health_status,
            health_score: s.health_score,
            website_domain: safeHost(s.website_url),
            has_website_snapshot: Boolean(s.website_snapshot),
            website_crawled_at: s.website_crawled_at ?? null,
            citation_id: ledger.citations.find((c) => c.sourceId === String(s.id))?.citationId ?? null,
          }));
          return { output: JSON.stringify({ ok: true, surfaces: fence(JSON.stringify(formatted)) }) };
        }

        case "query_product_signals": {
          const args = parsed.data as z.infer<typeof chatToolArgSchemas.query_product_signals>;
          const now = Date.now();
          const hi = time(args.to ?? screen.time_range?.to, now, now);
          const lo = time(args.from ?? screen.time_range?.from, now, hi - 30 * 86400000);
          const parts = [
            args.pql ? "(" + args.pql + ")" : screen.pql_query ? "(" + screen.pql_query + ")" : "",
            args.source && args.source !== "all" ? "source:" + args.source : "",
            screen.surface_id ? "surface_id:" + screen.surface_id : "",
          ].filter(Boolean);
          const q = parts.join(" AND ");
          let filter: ReturnType<typeof compilePql>;
          try {
            filter = compilePql(q, ws);
          } catch {
            return {
              output: JSON.stringify({
                ok: false,
                error: "INVALID_PQL",
                message: "Invalid PQL query syntax.",
              }),
              isError: true,
            };
          }
          const sql = `SELECT count() AS n,uniqExactIf(account_id,account_id!='') AS accounts,countIf(modality='qualitative') AS qualitative
            FROM product_signals WHERE ${filter.where} AND timestamp >= fromUnixTimestamp64Milli({lo:Int64}) AND timestamp < fromUnixTimestamp64Milli({hi:Int64})
            SETTINGS max_result_rows=100,max_execution_time=4`;
          const summary = await ledger.run(
            "query_product_signals",
            "Querying product signals",
            async () => {
              const [stat] = await chQuery<Signal>(sql, { ...filter.params, lo, hi });
              return {
                n: Number(stat?.n ?? 0),
                accounts: Number(stat?.accounts ?? 0),
                qualitative: Number(stat?.qualitative ?? 0),
              };
            },
            (s) => {
              if (!s.n) return [];
              const c = cite(
                "sig",
                "clickhouse_query",
                digest(["tool-q", q, lo, hi, s.n]),
                "/signals?" +
                  new URLSearchParams({
                    q,
                    from: new Date(lo).toISOString(),
                    to: new Date(hi).toISOString(),
                  }),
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
          const wantPosthog = args.include_posthog_summary !== false || args.source === "posthog";
          const posthog = wantPosthog
            ? await summarizePosthogActivity(ws, screen.surface_id, lo, hi, ledger)
            : null;
          if (posthog?.hasData) ctx.onPosthogSummarized?.(posthog);
          const latestCit = ledger.citations.findLast((c) => c.sourceKind === "clickhouse_query");
          return {
            output: JSON.stringify({
              ok: true,
              signals: summary.n,
              accounts: summary.accounts,
              qualitative: summary.qualitative,
              citation_id: latestCit?.citationId ?? null,
              posthog: posthog ? { has_data: posthog.hasData, summary: posthog.fencedSummary } : null,
            }),
          };
        }

        case "search_customer_evidence": {
          const args = parsed.data as z.infer<typeof chatToolArgSchemas.search_customer_evidence>;
          const issueId = args.issue_id ?? screen.issue_id ?? null;
          const surfaceId = args.surface_id ?? screen.surface_id ?? null;
          const termText = args.query ? sanitize(args.query) : "";
          const terms = (termText.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [])
            .filter((t) => t.length >= 3)
            .slice(0, 10);
          const issues = await ledger.run(
            "search_customer_evidence",
            "Searching customer evidence",
            () =>
              rows(
                ws,
                `SELECT i.id,i.title,i.summary,i.issue_kind,i.surface_id,s.slug,s.name AS surface_name,i.signal_count,i.unique_accounts_count,
                 i.arr_at_risk_usd,i.severity,
                 e.signal_id AS quote_id, e.excerpt_redacted AS quote
                 FROM clustered_issues i LEFT JOIN product_surfaces s ON i.surface_id=s.id
                 LEFT JOIN LATERAL (SELECT l.signal_id,l.excerpt_redacted FROM issue_evidence_links l WHERE l.issue_id=i.id AND l.evidence_stage='qualitative_voice' AND l.signal_id IS NOT NULL ORDER BY l.account_arr_usd DESC,l.signal_timestamp DESC LIMIT 1) e ON true
                 WHERE i.deleted_at IS NULL AND ($1::uuid IS NULL OR i.id=$1) AND ($2::uuid IS NULL OR i.surface_id=$2)
                   AND ($1::uuid IS NOT NULL OR i.status NOT IN ('resolved','wont_fix'))
                 ORDER BY CASE WHEN $3::text<>'' THEN ts_rank_cd(to_tsvector('english',i.title||' '||coalesce(s.name,'')),websearch_to_tsquery('english',$3)) ELSE 0 END DESC,
                 i.impact_score DESC,i.arr_at_risk_usd DESC LIMIT 5`,
                [issueId, surfaceId, issueId ? "" : terms.join(" OR ")],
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
            { issue_id: issueId, surface_id: surfaceId, query_hash: digest(termText) },
          );
          const safeIssues = issues.map((i) => ({
            id: i.id,
            title: safeLabel(i.title),
            summary: scrubExternalText(String(i.summary ?? ""), 240).text,
            accounts: Number(i.unique_accounts_count ?? 0),
            signals: Number(i.signal_count ?? 0),
            arr_at_risk_usd: Number(i.arr_at_risk_usd ?? 0),
            quote: i.quote ? scrubExternalText(String(i.quote), 240).text : null,
            citation_id: ledger.citations.find((c) => c.sourceId === String(i.id))?.citationId ?? null,
          }));
          return { output: JSON.stringify({ ok: true, issues: fence(JSON.stringify(safeIssues)) }) };
        }

        case "get_ost_and_bets": {
          const args = parsed.data as z.infer<typeof chatToolArgSchemas.get_ost_and_bets>;
          const betId = args.bet_id ?? screen.bet_id ?? null;
          const oppId = args.opportunity_node_id ?? screen.opportunity_node_id ?? null;
          const surfaceId = args.surface_id ?? screen.surface_id ?? null;
          const bets = await ledger.run(
            "get_ost_and_bets",
            "Checking opportunities and bets",
            () =>
              rows(
                ws,
                `SELECT b.id,b.title,b.status,b.lno_category,b.expected_arr_impact_usd,b.estimated_effort_days,b.cagan_four_risks,n.title AS opportunity
                 FROM strategic_bets b LEFT JOIN opportunity_nodes n ON b.opportunity_node_id=n.id
                 WHERE b.deleted_at IS NULL AND ($1::uuid IS NULL OR b.id=$1) AND ($2::uuid IS NULL OR b.surface_id=$2) AND ($3::uuid IS NULL OR b.opportunity_node_id=$3)
                 ORDER BY b.expected_arr_impact_usd DESC LIMIT 10`,
                [betId, surfaceId, oppId],
              ),
            (list) =>
              list.map((i) =>
                cite(
                  "bet",
                  "decision_log",
                  String(i.id),
                  "/bets?drawer=bet:" + i.id,
                  [`${i.title} · ${i.status} · ${i.lno_category}`, riskSummary(i.cagan_four_risks)]
                    .filter(Boolean)
                    .join(". "),
                  [
                    {
                      entity: String(i.title),
                      label: "expected_arr",
                      value: Number(i.expected_arr_impact_usd ?? 0),
                      unit: "usd",
                    },
                  ],
                ),
              ),
            { bet_id: betId, opportunity_node_id: oppId, surface_id: surfaceId },
          );
          const safeBets = bets.map((b) => ({
            id: b.id,
            title: safeLabel(b.title),
            status: b.status,
            lno_category: b.lno_category,
            opportunity: b.opportunity ? safeLabel(b.opportunity) : null,
            expected_arr_impact_usd: Number(b.expected_arr_impact_usd ?? 0),
            risks: riskSummary(b.cagan_four_risks),
            citation_id: ledger.citations.find((c) => c.sourceId === String(b.id))?.citationId ?? null,
          }));
          return { output: JSON.stringify({ ok: true, bets: fence(JSON.stringify(safeBets)) }) };
        }

        case "get_competitor_diffs": {
          const args = parsed.data as z.infer<typeof chatToolArgSchemas.get_competitor_diffs>;
          const compId = args.competitor_id ?? screen.competitor_id ?? null;
          const diffId = args.competitor_diff_id ?? screen.competitor_diff_id ?? null;
          const surfaceId = args.surface_id ?? screen.surface_id ?? null;
          const now = Date.now();
          const diffs = await ledger.run(
            "get_competitor_diffs",
            "Checking competitor changes",
            () =>
              rows(
                ws,
                `SELECT d.id,d.competitor_id,d.title,d.summary,d.threat_score,d.correlated_churn_count,d.correlated_arr_exposed_usd,d.detected_at,c.name
                 FROM competitor_diffs d JOIN competitors c ON c.id=d.competitor_id
                 WHERE c.deleted_at IS NULL AND NOT d.noise_filtered AND ($1::uuid IS NULL OR d.competitor_id=$1)
                   AND ($2::uuid IS NULL OR d.id=$2) AND ($3::uuid IS NULL OR d.surface_id=$3 OR $3=ANY(d.affected_surface_ids))
                 ORDER BY d.threat_score DESC LIMIT 5`,
                [compId, diffId, surfaceId],
              ),
            (list) =>
              list.map((i) =>
                cite(
                  "comp",
                  "competitor_diff",
                  String(i.id),
                  "/competitors?tab=diffs&diff=" + i.id,
                  `${i.name} · ${i.title} · ${i.correlated_churn_count} linked churn events. Linked ARR exposure is USD ${i.correlated_arr_exposed_usd}.`,
                  [
                    {
                      entity: String(i.name),
                      label: "linked_churn",
                      value: Number(i.correlated_churn_count ?? 0),
                      unit: "count",
                    },
                    {
                      entity: String(i.name),
                      label: "arr",
                      value: Number(i.correlated_arr_exposed_usd ?? 0),
                      unit: "usd",
                    },
                  ],
                  Math.max(0, Math.floor((now - Number(i.detected_at ?? now)) / 86400000)),
                ),
              ),
            { competitor_id: compId, competitor_diff_id: diffId, surface_id: surfaceId },
          );
          const safeDiffs = diffs.map((d) => ({
            id: d.id,
            competitor: safeLabel(d.name),
            title: safeLabel(d.title),
            summary: scrubExternalText(String(d.summary ?? ""), 240).text,
            threat_score: Number(d.threat_score ?? 0),
            correlated_churn_count: Number(d.correlated_churn_count ?? 0),
            correlated_arr_exposed_usd: Number(d.correlated_arr_exposed_usd ?? 0),
            citation_id: ledger.citations.find((c) => c.sourceId === String(d.id))?.citationId ?? null,
          }));
          return { output: JSON.stringify({ ok: true, diffs: fence(JSON.stringify(safeDiffs)) }) };
        }

        case "read_repo_specs_via_mcp": {
          const args = parsed.data as z.infer<typeof chatToolArgSchemas.read_repo_specs_via_mcp>;
          const specs = await ledger.run(
            "read_repo_specs_via_mcp",
            "Inspecting specs and repository",
            async () => {
              const found = await rows(
                ws,
                `SELECT id,title,content_markdown FROM spec_documents WHERE deleted_at IS NULL AND ($1::uuid IS NULL OR surface_id=$1) ORDER BY updated_at DESC LIMIT 3`,
                [screen.surface_id ?? null],
              );
              if (!localOnly()) {
                const op = args.operation ?? (args.file_path ? "read_file" : "recent_commits");
                const payload =
                  op === "read_file" && args.file_path
                    ? { operation: "read_file" as const, file_path: args.file_path }
                    : op === "search_code" && args.query
                      ? { operation: "search_code" as const, query: args.query }
                      : op === "list_files"
                        ? {
                            operation: "list_files" as const,
                            ...(args.path_prefix ? { path_prefix: args.path_prefix } : {}),
                          }
                        : { operation: "recent_commits" as const, limit: 5 };
                const code = await readRepoSpecsViaMcp(ws, payload).catch(() => null);
                if (code)
                  found.unshift({
                    id: code.content_hash,
                    repo: true,
                    title: op,
                    content_markdown: code.content,
                  });
              }
              return found;
            },
            (list) =>
              list.map((i) =>
                cite(
                  "repo",
                  i.repo ? "repo_code_span" : "spec_document",
                  String(i.id),
                  "/bets",
                  String(i.content_markdown ?? "").slice(0, 500),
                ),
              ),
            { operation: args.operation ?? "recent_commits", file_path: args.file_path ?? null },
          );
          const safeSpecs = specs.map((s) => ({
            id: s.id,
            repo: Boolean(s.repo),
            title: safeLabel(s.title),
            excerpt: scrubExternalText(String(s.content_markdown ?? ""), 800).text,
            citation_id: ledger.citations.find((c) => c.sourceId === String(s.id))?.citationId ?? null,
          }));
          return { output: JSON.stringify({ ok: true, specs: fence(JSON.stringify(safeSpecs)) }) };
        }

        case "simulate_margin_impact": {
          const args = parsed.data as z.infer<typeof chatToolArgSchemas.simulate_margin_impact>;
          const m = await marginProof(
            ws,
            { ...screen, surface_id: args.hydrate_from_surface_id ?? screen.surface_id },
            ledger,
          );
          if (!m)
            return {
              output: JSON.stringify({
                ok: true,
                available: false,
                message: "No AI evaluation traces with attributed revenue recorded yet.",
              }),
            };
          return {
            output: JSON.stringify({
              ok: true,
              available: true,
              citation_id: m.evidence_id,
              subject: safeLabel(m.subject),
              baseline_gross_margin_pct: m.baseline.gross_margin_pct,
              projected_gross_margin_pct: m.proposed?.gross_margin_pct ?? null,
              monthly_savings_usd: m.proposed?.monthly_savings_usd ?? null,
            }),
          };
        }

        case "forecast_bet_duration": {
          const args = parsed.data as z.infer<typeof chatToolArgSchemas.forecast_bet_duration>;
          const betId = args.bet_id ?? screen.bet_id ?? null;
          const surfaceId = args.surface_id ?? screen.surface_id ?? null;
          let effortDays = args.base_scope_story_points_or_eng_days;
          let betTitle = "Proposed bet";
          let riskLevel = args.feasibility_risk_level;
          if (betId && !effortDays) {
            const [b] = await rows(
              ws,
              "SELECT id,title,surface_id,estimated_effort_days,cagan_four_risks FROM strategic_bets WHERE id=$1 AND deleted_at IS NULL",
              [betId],
            );
            if (b) {
              betTitle = safeLabel(b.title);
              effortDays = Number(b.estimated_effort_days ?? 0) || undefined;
              riskLevel =
                riskLevel ??
                (
                  b.cagan_four_risks as {
                    feasibility?: { rating?: "low" | "medium" | "high" | "unvalidated" };
                  }
                )?.feasibility?.rating;
            }
          }
          if (!effortDays || effortDays <= 0) {
            return {
              output: JSON.stringify({
                ok: false,
                error: "MISSING_EFFORT_DAYS",
                message:
                  "Provide base_scope_story_points_or_eng_days (> 0) or a bet_id with estimated effort.",
              }),
              isError: true,
            };
          }
          const estimate = await ledger.run(
            "forecast_bet_duration",
            "Running delivery simulation",
            async () =>
              forecastBetDuration(
                {
                  bet_id: betId ?? undefined,
                  surface_id: surfaceId ?? undefined,
                  base_scope_story_points_or_eng_days: effortDays,
                  feasibility_risk_level: riskLevel,
                },
                await getHistory(ws, surfaceId ?? undefined),
              ),
            (e) => [
              cite(
                "calc",
                "decision_log",
                e.evidence_id,
                betId ? "/bets?drawer=bet:" + betId : "/bets",
                `${betTitle} · P50 ${e.duration_p50_days} days, P90 ${e.duration_p90_days} days.`,
                [
                  { entity: betTitle, label: "p50", unit: "days", value: e.duration_p50_days },
                  { entity: betTitle, label: "p90", unit: "days", value: e.duration_p90_days },
                ],
              ),
            ],
            { bet_id: betId, surface_id: surfaceId, effort_days: effortDays },
          );
          return {
            output: JSON.stringify({
              ok: true,
              citation_id: estimate.evidence_id,
              duration_p50_days: estimate.duration_p50_days,
              duration_p90_days: estimate.duration_p90_days,
              target_ship_date: estimate.target_ship_date,
              historical_sample_size: estimate.historical_sample_size,
            }),
          };
        }

        case "create_draft_bet_or_spec": {
          if (!canPropose()) {
            return {
              output: JSON.stringify({
                ok: false,
                error: "PROPOSAL_DISALLOWED",
                message: "This turn is read-only or lacks mutation proposal permissions.",
              }),
              isError: true,
            };
          }
          if (stagedCount >= 2) {
            return {
              output: JSON.stringify({
                ok: false,
                error: "PROPOSAL_CAP_REACHED",
                message: "Maximum draft proposals for this turn already staged.",
              }),
              isError: true,
            };
          }
          const args = parsed.data as z.infer<typeof chatToolArgSchemas.create_draft_bet_or_spec>;
          const rawCombined = `${args.title} ${args.hypothesis ?? ""} ${args.rationale ?? ""}`;
          if (injected(rawCombined)) {
            return {
              output: JSON.stringify({
                ok: false,
                error: "UNTRUSTED_INSTRUCTIONS",
                message: "Proposal content rejected by instruction guard.",
              }),
              isError: true,
            };
          }
          const title = sanitize(args.title).slice(0, 200);
          const surfaceId = args.surface_id ?? screen.surface_id ?? null;
          const rationale = sanitize(
            args.rationale ?? "Review this draft before applying it to the workspace.",
          ).slice(0, 500);
          const data: Row =
            args.kind === "strategic_bet"
              ? {
                  title,
                  ...(surfaceId ? { surface_id: surfaceId } : {}),
                  hypothesis: {
                    statement: sanitize(args.hypothesis ?? title),
                    evidence_ids: ledger.citations.slice(0, 3).map((c) => c.citationId),
                  },
                }
              : args.kind === "spec_document"
                ? {
                    title,
                    ...(surfaceId ? { surface_id: surfaceId } : {}),
                    ...(args.issue_id ? { linked_issue_ids: [args.issue_id] } : {}),
                    content_markdown: `# ${title}\n\n## Hypothesis\n${sanitize(args.hypothesis ?? rationale)}`,
                  }
                : {
                    title,
                    ...(surfaceId ? { surface_id: surfaceId } : {}),
                    node_kind: "opportunity",
                    description: sanitize(args.hypothesis ?? rationale),
                  };
          const patch_ops = Object.entries(data).map(([k, v]) => ({
            op: "add" as const,
            path: "/" + k,
            value: v,
          }));
          const input = {
            entity_type: args.kind,
            operation: "create",
            title,
            thread_id: threadId,
            patch_ops,
            rationale,
            citations: ledger.citations,
            origin_agent: providers.safeParse(ctx.originAgent).data ?? "custom_mcp",
            tainted_context_warning: ledger.tainted,
            requested_tier: "tier_2_strict_hitl",
          };
          const m = await ledger.run(
            "create_draft_bet_or_spec",
            "Staging draft for human review",
            () => router.hooks.propose(principal, input),
            () => [],
            { kind: args.kind, title },
          );
          stagedCount++;
          const actionType =
            args.kind === "strategic_bet"
              ? "DRAFT_STRATEGIC_BET"
              : args.kind === "spec_document"
                ? "DRAFT_SPEC_PRD"
                : "DRAFT_OST_OPPORTUNITY";
          const proposal: Row = {
            actionId: m.id,
            mutationId: m.id,
            actionType,
            title,
            targetEntityType: args.kind,
            targetEntityId: null,
            autonomyTier: "tier_2_strict_hitl",
            status: "proposed",
            originAgent: m.origin_agent ?? input.origin_agent,
            patchOps: patch_ops,
            diffPreview: String(data.content_markdown ?? data.description ?? title).slice(0, 1800),
            validationSummary: rationale,
            requiresHitlApproval: true,
            rollbackAvailable: false,
            taintedContextWarning: m.tainted_context_warning ?? ledger.tainted,
            contentHash: digest(patch_ops),
            expiresAt: new Date(String(m.expires_at)).toISOString(),
          };
          ctx.onProposalStaged?.(proposal);
          return {
            output: JSON.stringify({
              ok: true,
              status: "proposed_for_human_review",
              action_id: m.id,
              title,
              requires_hitl_approval: true,
            }),
          };
        }

        case "propose_data_mutation": {
          if (!canPropose()) {
            return {
              output: JSON.stringify({
                ok: false,
                error: "PROPOSAL_DISALLOWED",
                message: "This turn is read-only or lacks mutation proposal permissions.",
              }),
              isError: true,
            };
          }
          if (stagedCount >= 2) {
            return {
              output: JSON.stringify({
                ok: false,
                error: "PROPOSAL_CAP_REACHED",
                message: "Maximum proposals for this turn already staged.",
              }),
              isError: true,
            };
          }
          const args = parsed.data as z.infer<typeof chatToolArgSchemas.propose_data_mutation>;
          if (!allowedProposalEntities.has(args.entity_type)) {
            return {
              output: JSON.stringify({
                ok: false,
                error: "FORBIDDEN_ENTITY_TYPE",
                message: "Cannot propose mutations for this entity type.",
              }),
              isError: true,
            };
          }
          if (args.patch_ops.some((op) => blockedPatchPaths.test(op.path))) {
            return {
              output: JSON.stringify({
                ok: false,
                error: "FORBIDDEN_PATCH_PATH",
                message: "Cannot patch protected server-managed fields.",
              }),
              isError: true,
            };
          }
          if (injected(JSON.stringify(args))) {
            return {
              output: JSON.stringify({
                ok: false,
                error: "UNTRUSTED_INSTRUCTIONS",
                message: "Proposal content rejected by instruction guard.",
              }),
              isError: true,
            };
          }
          const title = sanitize(args.title ?? `Update ${args.entity_type.replaceAll("_", " ")}`).slice(
            0,
            200,
          );
          const rationale = sanitize(
            args.rationale ?? "Review this proposed update before applying it.",
          ).slice(0, 500);
          const input = {
            entity_type: args.entity_type,
            entity_id: args.entity_id,
            operation: args.entity_id ? "patch" : "create",
            title,
            thread_id: threadId,
            patch_ops: args.patch_ops,
            rationale,
            citations: ledger.citations,
            origin_agent: providers.safeParse(ctx.originAgent).data ?? "custom_mcp",
            tainted_context_warning: ledger.tainted,
            requested_tier: "tier_2_strict_hitl",
          };
          const m = await ledger.run(
            "propose_data_mutation",
            "Staging update for human review",
            () => router.hooks.propose(principal, input),
            () => [],
            { entity_type: args.entity_type, entity_id: args.entity_id ?? null },
          );
          stagedCount++;
          const proposal: Row = {
            actionId: m.id,
            mutationId: m.id,
            actionType: "DATA_MUTATION_PATCH",
            title,
            targetEntityType: args.entity_type,
            targetEntityId: args.entity_id ?? null,
            autonomyTier: "tier_2_strict_hitl",
            status: "proposed",
            originAgent: m.origin_agent ?? input.origin_agent,
            patchOps: args.patch_ops,
            diffPreview: title.slice(0, 1800),
            validationSummary: rationale,
            requiresHitlApproval: true,
            rollbackAvailable: false,
            taintedContextWarning: m.tainted_context_warning ?? ledger.tainted,
            contentHash: digest(args.patch_ops),
            expiresAt: new Date(String(m.expires_at)).toISOString(),
          };
          ctx.onProposalStaged?.(proposal);
          return {
            output: JSON.stringify({
              ok: true,
              status: "proposed_for_human_review",
              action_id: m.id,
              title,
              requires_hitl_approval: true,
            }),
          };
        }

        default:
          return {
            output: JSON.stringify({ ok: false, error: "UNKNOWN_TOOL", message: "Unsupported tool." }),
            isError: true,
          };
      }
    } catch (error) {
      if (ctx.signal?.aborted || (error as { code?: string }).code === "ABORTED") throw error;
      const isTimeout = error instanceof Error && error.message === "TOOL_TIMEOUT";
      const isBudget = error instanceof Error && error.message === "BUDGET_EXCEEDED";
      return {
        output: JSON.stringify({
          ok: false,
          error: isTimeout ? "TOOL_TIMEOUT" : isBudget ? "BUDGET_EXCEEDED" : "TOOL_ERROR",
          message: isTimeout
            ? "Tool timed out."
            : isBudget
              ? "Tool step budget exceeded. Synthesize your final answer now."
              : "Tool could not complete.",
        }),
        isError: true,
      };
    }
  };
}
