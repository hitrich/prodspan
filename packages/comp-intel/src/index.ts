import { embedding } from "./embedding.js";

export * from "./embedding.js";

import { createHash } from "node:crypto";
import { readArtifact } from "@prodspan/db";

export { artifact, readArtifact } from "@prodspan/db";

import { chQuery, withWorkspace } from "@prodspan/db";
import { type ApiHooks, COMPETITOR_DIFF_CATEGORY_VALUES, type Principal } from "@prodspan/domain";
import { load } from "cheerio";
import { diffLines } from "diff";
import { z } from "zod";

export * from "./crawler.js";
export * from "./site-index.js";

const hash = (v: Buffer | string) => createHash("sha256").update(v).digest("hex");
function canonicalJson(value: unknown, depth = 0): unknown {
  if (depth > 48) throw new Error("Document nesting limit exceeded");
  if (Array.isArray(value)) return value.map((v) => canonicalJson(v, depth + 1));
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, v]) => [key, canonicalJson(v, depth + 1)]),
  );
}
export function canonicalize(raw: string, kind: string) {
  let content = raw;
  if (/^\s*[\[{]/.test(raw)) {
    const data = JSON.parse(JSON.stringify(canonicalJson(JSON.parse(raw))));
    if (Array.isArray(data) && kind === "github_releases")
      content = data.map((row) => [row.tag_name, row.name, row.body].join("\n")).join("\n");
    else if (data?.paths && typeof data.paths === "object") {
      content = Object.keys(data.paths)
        .sort()
        .flatMap((path) =>
          Object.keys(data.paths[path])
            .sort()
            .map(
              (method) => method.toUpperCase() + " " + path + " " + JSON.stringify(data.paths[path][method]),
            ),
        )
        .join("\n");
    } else content = JSON.stringify(data, null, 2);
  } else if (/<\w/.test(raw)) {
    const $ = load(raw, { xml: kind === "rss" });
    $(
      'script,style,noscript,iframe,form,nav,footer,svg,[hidden],[aria-hidden=true],[style*="display:none"],[style*="display: none"],[style*="visibility:hidden"]',
    ).remove();
    $("h1,h2,h3,h4,li,p,article,td,title,item,description,entry,br,div").after("\n");
    content = $.root().text();
    if (kind === "rss") content = load(content).text();
  }
  const text = content
    .replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff\0]/g, "")
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line && !/^(copyright|©|last updated|accept cookies)/i.test(line))
    .join("\n")
    .slice(0, 200000);
  const prices = [...text.matchAll(/\$(\d+(?:\.\d{1,2})?)(?:\s*\/\s*(mo|year|user))?/g)]
    .slice(0, 50)
    .map((m) => ({ usd: Number(m[1]), unit: m[2] }));
  return { text, content_sha256: hash(text), prices };
}
function pricesByTier(text: string) {
  const prices = new Map<string, { tier: string; price: number; unit: string }>();
  let label = "";
  const occurrences = new Map<string, number>();
  for (const line of text.split("\n")) {
    if (!line.includes("$")) {
      label = line.length <= 80 ? line : "";
      continue;
    }
    for (const m of line.matchAll(
      /\$([0-9]{1,9}(?:\.[0-9]{1,2})?)(?:\s*\/\s*(month|mo|year|yr|user|seat|workspace|credits?))?/gi,
    )) {
      const prefix = line
        .slice(0, m.index)
        .replace(/[:—-]+$/, "")
        .trim();
      const tier = (prefix || label || "Unlabelled tier").slice(0, 80);
      const unit = m[2]?.toLowerCase() ?? "custom";
      const key = tier + "|" + unit;
      const n = (occurrences.get(key) ?? 0) + 1;
      occurrences.set(key, n);
      prices.set(key + "|" + n, { tier, unit, price: Number(m[1]) });
      if (prices.size >= 50) return prices;
    }
  }
  return prices;
}
export function pricingDeltas(before: string, after: string) {
  const old = pricesByTier(before),
    current = pricesByTier(after);
  return [...new Set([...old.keys(), ...current.keys()])].flatMap((key) => {
    const prior = old.get(key)?.price ?? null;
    const next = current.get(key)?.price ?? null;
    if (prior === next) return [];
    const { tier, unit } = current.get(key) ?? old.get(key)!;
    return [
      {
        tier_name: tier,
        currency: "USD",
        old_price_usd: prior,
        new_price_usd: next,
        pct_change: prior && next != null ? Number(((100 * (next - prior)) / prior).toFixed(2)) : null,
        billing_unit: ["seat", "user"].includes(unit)
          ? "seat"
          : unit.startsWith("credit")
            ? "credits"
            : unit === "workspace"
              ? "workspace"
              : "custom",
        gating_change: "none",
        affected_capabilities: [],
      },
    ];
  });
}
export function dhmScore(profile: Record<string, unknown>) {
  const dimensions = [
    profile.delight,
    profile.hard_to_copy ?? profile.hardToCopy,
    profile.margin_enhancing ?? profile.marginEnhancing,
  ].map(Number);
  if (dimensions.every((n) => Number.isFinite(n) && n >= 0 && n <= 5))
    return Math.round((dimensions.reduce((a, b) => a + b, 0) * 100) / 15);
  const score = Number(profile.composite_score);
  return Number.isFinite(score) && score >= 0 && score <= 100 ? score : 50;
}
export function change(previous: string, current: string, kind: string) {
  const changes = diffLines(previous, current, { timeout: 150, maxEditLength: 2048 });
  const additions =
    changes
      ?.filter((v) => v.added)
      .map((v) => v.value.trim())
      .filter(Boolean)
      .join("\n") ?? current;
  const removed =
    changes
      ?.filter((v) => v.removed)
      .map((v) => v.value.trim())
      .filter(Boolean)
      .join("\n") ?? "";
  const noise =
    (!additions && !removed) ||
    (additions.length + removed.length < Math.max(16, previous.length * 0.025) &&
      !/\$|sso|saml|pricing|limit|auth|deprecated|api|release|billing|enterprise/i.test(additions + removed));
  const event_type =
    kind === "pricing"
      ? "PRICING_CHANGE"
      : kind === "docs"
        ? "API_CAPABILITY"
        : kind === "marketing"
          ? "POSITIONING_PIVOT"
          : "NEW_FEATURE";
  return { noise, additions, removed, event_type };
}
export type AccountSignal = {
  account_id: string;
  arr: number;
  lane: number;
  signal_id: string;
  recency?: number;
};
export function threatScore(
  rows: AccountSignal[],
  profile: { icp: number; moat: number; active: boolean; tracked: boolean; ceiling?: number },
) {
  const accounts = new Map<string, AccountSignal>();
  for (const row of rows) {
    if (!row.account_id) continue;
    const prev = accounts.get(row.account_id);
    if (!prev || row.lane > prev.lane || (row.lane === prev.lane && row.arr > prev.arr))
      accounts.set(row.account_id, row);
  }
  const sums = [0, 0, 0, 0],
    counts = [0, 0, 0, 0];
  for (const { lane, arr } of accounts.values()) {
    sums[lane] = sums[lane]! + Number(arr);
    counts[lane] = counts[lane]! + 1;
  }
  const exposure = sums[3]! + 0.65 * sums[2]! + 0.25 * sums[1]!;
  const decayed = [...accounts.values()].reduce((n, r) => n + (r.lane === 1 ? (r.recency ?? 1) : 0), 0);
  const count = counts[3]! + counts[2]! + Math.round(0.5 * decayed);
  const evidence =
    0.6 * Math.min(1, exposure / Math.max(profile.ceiling ?? 100000, 10000)) + 0.4 * Math.min(count / 5, 1);
  const moat = Math.min(1, Math.max(0, (profile.moat * profile.icp) / 10000)),
    overlap = profile.active ? 1 : profile.tracked ? 0.5 : 0.15;
  const score = Number((100 * (0.55 * evidence + 0.25 * overlap + 0.2 * moat)).toFixed(2));
  const classification =
    score >= 60 && (count || profile.active)
      ? "verified_icp_threat"
      : score < 25 && !evidence
        ? "feature_envy_noise"
        : "watch_list";
  return {
    score,
    classification,
    exposure,
    direct: sums[3]! + sums[2]!,
    thematic: sums[1]!,
    count,
    churn: counts[3]!,
    evidence,
    moat,
    overlap,
    cited: [...accounts.values()].slice(0, 50).map((r) => r.signal_id),
  };
}
const extraction = z.object({
  title: z.string().min(1).max(280),
  summary: z.string().max(2000),
  event_type: z.enum(COMPETITOR_DIFF_CATEGORY_VALUES),
  capability_name: z.string().min(1).max(100),
  evidence_quotes: z.array(z.string().min(1).max(500)).min(1).max(5),
});
export type DiffInput = { workspace: string; snapshot: string; previous: string | null };
export async function processDiff(input: DiffInput, hooks: ApiHooks) {
  const { workspace: ws, snapshot, previous } = input;
  const row = await withWorkspace(
    ws,
    async (db) =>
      (
        await db.query(
          `SELECT s.*,src.source_kind,c.slug,c.name,c.icp_overlap_score,c.tracked_surface_ids,c.dhm_moat_score,
    src.created_by AS sponsor, m.role, prev.canonical_md_uri AS previous_key, ARRAY(SELECT id FROM opportunity_nodes WHERE deleted_at IS NULL AND status IN ('active','validated') AND (surface_id=ANY(c.tracked_surface_ids) OR surface_ids && c.tracked_surface_ids) LIMIT 50) AS linked_ost
    FROM competitor_snapshots s JOIN competitors c ON c.id=s.competitor_id AND c.deleted_at IS NULL LEFT JOIN competitor_sources src ON src.id=s.source_id
    LEFT JOIN competitor_snapshots prev ON prev.id=$2 AND prev.competitor_id=s.competitor_id AND prev.source_id IS NOT DISTINCT FROM s.source_id LEFT JOIN workspace_members m ON m.user_id=src.created_by AND m.deleted_at IS NULL
    WHERE s.id=$1 AND NOT EXISTS (SELECT 1 FROM competitor_diffs WHERE curr_snapshot_id=s.id)`,
          [snapshot, previous],
        )
      ).rows[0],
  );
  if (!row) return;
  const current = (await readArtifact(ws, row.canonical_md_uri)).toString();
  const old = row.previous_key ? (await readArtifact(ws, row.previous_key)).toString() : "";
  const delta = change(old, current, row.source_kind);
  const visualOnly =
    delta.noise && Number(row.structured_ast?.visual_ratio) >= 0.05 && !!row.screenshot_webp_uri;
  if (delta.noise && !visualOnly) return;
  let model: z.infer<typeof extraction> | undefined;
  if (hooks.extractChange && delta.additions && row.source_kind !== "docs") {
    try {
      const parsed = extraction.safeParse(await hooks.extractChange(ws, delta.additions.slice(0, 8000)));
      if (parsed.success && parsed.data.evidence_quotes.every((q) => current.includes(q)))
        model = parsed.data;
    } catch {
      /* Fall back to a literal, source-linked diff. */
    }
  }
  const cap = model?.capability_name ?? row.source_kind ?? "manual";
  const key = String(cap)
    .toLowerCase()
    .replace(/[^a-z0-9.-]+/g, "_");
  const vector = JSON.stringify(embedding((delta.additions || delta.removed).slice(0, 1500)));
  const direct = await chQuery<AccountSignal>(
    `SELECT account_id,toFloat64(max(account_arr_usd)) AS arr,
    max(if(is_churn_signal=1,3,2)) AS lane,toString(argMax(signal_id,tuple(is_churn_signal,timestamp))) AS signal_id
    FROM product_signals WHERE workspace_id={ws:UUID} AND is_deleted=0
    AND timestamp>=now()-INTERVAL 90 DAY AND account_id!='' AND has(competitor_mentions,{slug:String})
    AND (is_churn_signal=1 OR signal_type IN ('churn_reason','sales_objection'))
    GROUP BY account_id ORDER BY arr DESC LIMIT 5000`,
    { ws, slug: row.slug },
  );
  const candidates = await withWorkspace(
    ws,
    async (db) =>
      (
        await db.query<{ source_id: string }>(
          `SELECT source_id FROM feedback_embeddings
    WHERE workspace_id=$1 AND source_kind='product_signal' AND model_name='offline-hash-v1' AND signal_timestamp>=now()-interval '90 days'
      AND (1-(embedding <=> $2::vector)) >= 0.78 ORDER BY embedding <=> $2::vector LIMIT 250`,
          [ws, vector],
        )
      ).rows,
  );
  const related = candidates.length
    ? await chQuery<AccountSignal>(
        `SELECT account_id,arr,lane,cited_id AS signal_id,recency FROM (
    SELECT account_id,toFloat64(max(account_arr_usd)) AS arr,
    1 AS lane,toString(argMax(signal_id,timestamp)) AS cited_id,
    max(pow(.5,dateDiff('hour',timestamp,now())/720.0)) AS recency
    FROM product_signals WHERE workspace_id={ws:UUID} AND is_deleted=0
      AND timestamp>=now()-INTERVAL 90 DAY AND account_id!='' AND signal_id IN {ids:Array(UUID)}
      AND NOT has({excluded:Array(String)},account_id) GROUP BY account_id ORDER BY arr DESC LIMIT 250)`,
        { ws, ids: candidates.map((v) => v.source_id), excluded: direct.map((v) => v.account_id) },
      )
    : [];
  const score = threatScore([...direct, ...related], {
    moat: dhmScore(row.dhm_moat_score),
    icp: row.icp_overlap_score,
    active: !!row.linked_ost.length,
    tracked: !!row.tracked_surface_ids.length,
  });
  const summary = visualOnly
    ? "Visual differences across " +
      (100 * Number(row.structured_ast.visual_ratio)).toFixed(1) +
      "% of rendered pixels. Review the snapshots and mask."
    : (model?.summary ?? (delta.additions || "Removed: " + delta.removed).slice(0, 1200));
  const title = model?.title ?? (row.name + " · " + (summary.split("\n")[0] || cap)).slice(0, 280);
  const after = !!delta.additions;
  const source = after ? current : old;
  const quotes = (
    model?.evidence_quotes ?? [(after ? delta.additions : delta.removed).split("\n")[0]?.slice(0, 400)]
  ).flatMap((quote) => {
    if (!quote || !source.includes(quote)) return [];
    const start = source.indexOf(quote);
    return [
      {
        quote,
        verbatim_excerpt: quote,
        verified_exact_match: true,
        side: after ? "after" : "before",
        span_start: start,
        span_end: start + quote.length,
        snapshot_id: after ? snapshot : previous,
      },
    ];
  });
  const prices = row.source_kind === "pricing" ? pricingDeltas(old, current) : [];
  const { diff, cells } = await withWorkspace(ws, async (db) => {
    const diff = (
      await db.query(
        `INSERT INTO competitor_diffs (workspace_id,competitor_id,source_id,surface_id,prev_snapshot_id,curr_snapshot_id,event_type,title,summary,
      extracted_capability_keys,evidence_quotes,classification,threat_score,threat_score_breakdown,correlated_signal_count,correlated_churn_count,correlated_arr_exposed_usd,
      direct_competitor_arr_usd,thematic_overlap_arr_usd,cited_signal_ids,extraction_mode,verification_status,epistemic_class,scored_at,visual_diff_ratio,visual_diff_mask_uri,pricing_deltas,affected_surface_ids,linked_opportunity_ids,embedding,significance_score)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,now(),$24,$25,$26,$27,$28,$29::vector,$30) RETURNING id`,
        [
          ws,
          row.competitor_id,
          row.source_id,
          row.tracked_surface_ids[0],
          previous,
          snapshot,
          visualOnly ? "UX_REDESIGN" : (model?.event_type ?? delta.event_type),
          title,
          summary,
          [key],
          JSON.stringify(quotes),
          score.classification,
          score.score,
          score,
          score.count,
          score.churn,
          score.exposure,
          score.direct,
          score.thematic,
          score.cited,
          model ? "llm_structured" : "deterministic_raw_diff",
          model ? "verified" : "deterministic",
          model ? "ai_synthesis" : "observed_fact",
          row.structured_ast?.visual_ratio,
          row.structured_ast?.mask,
          JSON.stringify(prices),
          row.tracked_surface_ids,
          row.linked_ost,
          vector,
          Math.round(score.score),
        ],
      )
    ).rows[0];
    const cells = (
      await db.query(
        "SELECT * FROM capability_matrix_cells WHERE competitor_id=$1 AND deleted_at IS NULL AND (capability_key=$2 OR lower(capability_name)=lower($3))",
        [row.competitor_id, key, cap],
      )
    ).rows;
    return { diff, cells };
  });
  if (!row.sponsor || !["owner", "product_lead"].includes(row.role)) return;
  const actor: Principal = { workspace_id: ws, user_id: row.sponsor, role: row.role };
  for (const cell of cells) {
    await hooks.propose(actor, {
      entity_type: "capability_matrix_cell",
      entity_id: cell.id,
      tainted_context_warning: true,
      rationale: "Review new public evidence for " + cell.capability_name,
      patch_ops: [
        { op: "replace", path: "/evidence_summary", value: summary },
        { op: "add", path: "/evidence_diff_ids/-", value: diff.id },
        { op: "add", path: "/evidence_snapshot_ids/-", value: snapshot },
      ],
    });
  }
}
