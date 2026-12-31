import { absoluteRange, effectiveQuery, pins, quoteValue } from "../core/url";

function uuid(value?: string | null) {
  return value && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value)
    ? value
    : undefined;
}

export function surfaceFilter(params: URLSearchParams, surfaces?: { slug: string; id: string }[]) {
  const scope = params.get("surfaceId");
  if (scope) return surfaces?.find((s) => s.slug === scope)?.id || scope;
  const q = effectiveQuery(params);
  if (/\b(?:OR|NOT)\b/i.test(q)) return "";
  const slug = /(?:^|[\s(])surface:["']?([\w.-]+)["']?(?:$|[\s)])/i.exec(q)?.[1];
  return surfaces?.find((s) => s.slug === slug)?.id || "";
}

// Resolve references locally. Only the requested ID leaves the browser.
export function betForQuestion(question: string, ids: readonly string[]) {
  const rank = /\b(first|second|third|last|1st|2nd|3rd) (?:strategic )?bet\b/i
    .exec(question)?.[1]
    ?.toLowerCase();
  if (rank === "last") return ids.at(-1);
  if (rank) return ids[rank === "first" || rank === "1st" ? 0 : rank === "second" || rank === "2nd" ? 1 : 2];
  const number = /\bbet (?:number |#)?([1-9]\d{0,2})\b/i.exec(question)?.[1];
  return number ? ids[Number(number) - 1] : undefined;
}

/** Resolve deep-link aliases before sending screen context to the expert. */
export function capture(path: string, params: URLSearchParams, surfaces?: { slug: string; id: string }[]) {
  const [type, id] = (params.get("drawer") || "").split(":");
  const [, , segment] = path.split("/");
  const get = (kind: string, key: string) => (type === kind ? id : params.get(key));
  const surface = get("surface", "surfaceId");
  const surface_id = uuid(surface) || uuid(surfaces?.find((s) => s.slug === surface)?.id);
  const pql = effectiveQuery(params);
  const scope = surface && !surface_id ? "surface:" + quoteValue(surface) : "";
  const signal = type === "signal" ? uuid(id) : undefined;
  const draftTarget = (kind: string) =>
    path === "/launch" && params.get("new") === kind ? uuid(params.get("targetId")) : undefined;
  return {
    route: path,
    pathname: path,
    pql_query: scope && pql ? "(" + pql + ") AND " + scope : scope || pql,
    pinned_filters: pins(params),
    time_range: { ...absoluteRange(params), timezone: params.get("tz") || "UTC" },
    issue_id: uuid(path.startsWith("/issues/") ? segment : get("issue", "issueId")),
    bet_id: draftTarget("strategic_bet") ?? uuid(get("bet", "betId")),
    opportunity_node_id: uuid(get("node", "ostNode")),
    surface_id,
    market_opportunity_id: draftTarget("market_opportunity") ?? uuid(params.get("opportunityId")),
    pivot_analysis_id: draftTarget("pivot_analysis") ?? uuid(params.get("analysisId")),
    gtm_launch_blueprint_id: uuid(params.get("blueprintId")),
    competitor_id: uuid(params.get("competitorId")),
    competitor_diff_id: uuid(get("diff", "diff")),
    check_rule_id: uuid(path.startsWith("/rules/") ? segment : get("rule", "ruleId")),
    signal_ids: signal ? [signal] : [],
    briefing_period: params.get("period") || params.get("thread_id") || undefined,
  };
}
